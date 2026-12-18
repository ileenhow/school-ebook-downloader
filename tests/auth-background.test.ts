import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionRequest, ExtensionResponse } from "../src/shared/messages";

const tokenKey = "ND_UC_AUTH-app&org&token";
const credential = { accessToken: "website-token", macKey: "website-key", clockDiff: 50, expiresAt: Date.now() + 60_000 };
const query = vi.fn();
const createTab = vi.fn();
const executeScript = vi.fn();
let session: Record<string, unknown>;
let pages: Map<number, { origin: string; storage: Storage }>;
let listener: (request: ExtensionRequest, sender: unknown, respond: (response: ExtensionResponse) => void) => boolean;

function siteStorage(value = credential): Storage {
  const values = { [tokenKey]: JSON.stringify({
    value: JSON.stringify({ access_token: value.accessToken, mac_key: value.macKey, diff: value.clockDiff }),
    expire: value.expiresAt
  }) };
  return Object.defineProperty(values, "getItem", {
    value: (key: keyof typeof values) => values[key] ?? null
  }) as unknown as Storage;
}

beforeEach(async () => {
  vi.resetModules();
  session = {};
  pages = new Map([[1, { origin: "https://basic.smartedu.cn", storage: siteStorage() }]]);
  query.mockReset().mockImplementation(async ({ url }: { url: string[] }) =>
    url.includes("https://basic.smartedu.cn/*") ? [{ id: 1, active: true }] : []);
  createTab.mockReset().mockResolvedValue({ id: 2 });
  executeScript.mockReset().mockImplementation(async ({ target, func }) => {
    const page = pages.get(target.tabId);
    if (!page) throw new Error("tab closed");
    // Chrome serializes injected functions: imports and surrounding variables are unavailable.
    const result = runInNewContext(`(${func.toString()})()`, {
      location: { origin: page.origin }, localStorage: page.storage, Date
    });
    return [{ frameId: 0, result }];
  });
  vi.stubGlobal("chrome", {
    runtime: { onMessage: { addListener: (callback: typeof listener) => { listener = callback; } } },
    tabs: { query, create: createTab, sendMessage: vi.fn() },
    scripting: { executeScript },
    downloads: { onChanged: { addListener: vi.fn() } },
    storage: { session: {
      get: async () => ({ ...session }),
      set: async (values: Record<string, unknown>) => { Object.assign(session, values); },
      remove: async (keys: string[]) => { keys.forEach((key) => { delete session[key]; }); }
    } }
  });
  await import("../src/background/index");
});

afterEach(() => vi.unstubAllGlobals());

function send(request: ExtensionRequest, sender = {}): Promise<ExtensionResponse> {
  return new Promise((resolve) => { expect(listener(request, sender, resolve)).toBe(true); });
}

describe("reuse the website login from the popup", () => {
  it("acquires an existing homepage login without a content script or another login tab", async () => {
    const response = await send({ type: "getTokenStatus", syncFromPages: true });

    expect(response).toEqual(expect.objectContaining({ ok: true, hasToken: true }));
    expect(session.smarteduCredential).toEqual(credential);
    expect(createTab).not.toHaveBeenCalled();
    expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 1 } }));
    expect(JSON.stringify(response)).not.toContain(credential.accessToken);
    expect(JSON.stringify(response)).not.toContain(credential.macKey);
  });

  it("reuses an existing auth page login when the main website has no credential", async () => {
    pages.set(1, { origin: "https://basic.smartedu.cn", storage: siteStorage({ ...credential, expiresAt: Date.now() - 1 }) });
    pages.set(2, { origin: "https://auth.smartedu.cn", storage: siteStorage() });
    query.mockResolvedValue([{ id: 1, active: true }, { id: 2, active: false }]);

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: true }));
    expect(session.smarteduCredential).toEqual(credential);
    expect(executeScript).toHaveBeenCalledTimes(2);
  });

  it("prefers the active website session when multiple tabs contain valid credentials", async () => {
    pages.set(2, { origin: "https://basic.smartedu.cn", storage: siteStorage({ ...credential, accessToken: "older-token" }) });
    query.mockResolvedValue([{ id: 2, active: false }, { id: 1, active: true }]);

    await send({ type: "getTokenStatus", syncFromPages: true });

    expect(session.smarteduCredential).toEqual(credential);
    expect(executeScript).toHaveBeenCalledTimes(1);
  });

  it("continues to another official page when a tab closes during discovery", async () => {
    query.mockResolvedValue([{ id: 99, active: true }, { id: 1, active: false }]);

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: true }));
    expect(session.smarteduCredential).toEqual(credential);
  });

  it("rejects a tab that navigated away from the official login origins", async () => {
    pages.set(1, { origin: "https://attacker.example", storage: siteStorage() });

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: false }));
    expect(session.smarteduCredential).toBeUndefined();
    expect(createTab).not.toHaveBeenCalled();
  });

  it("does not restore expired website credentials", async () => {
    pages.set(1, { origin: "https://basic.smartedu.cn", storage: siteStorage({ ...credential, expiresAt: Date.now() - 1 }) });

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: false }));
    expect(session.smarteduCredential).toBeUndefined();
    expect(createTab).not.toHaveBeenCalled();
  });

  it("keeps the current session when the website tabs are closed", async () => {
    session.smarteduCredential = credential;
    query.mockResolvedValue([]);

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: true }));
    expect(executeScript).not.toHaveBeenCalled();
    expect(createTab).not.toHaveBeenCalled();
  });

  it("does not reuse an expired credential from extension session storage", async () => {
    session.smarteduCredential = { ...credential, expiresAt: Date.now() - 1 };
    query.mockResolvedValue([]);

    expect(await send({ type: "getTokenStatus", syncFromPages: true })).toEqual(expect.objectContaining({ hasToken: false }));
    expect(createTab).not.toHaveBeenCalled();
  });

  it.each(["https://basic.smartedu.cn/tchMaterial", "https://auth.smartedu.cn/uias/login"])("accepts captured authorization from %s", async (url) => {
    expect(await send({ type: "saveCredential", credential, source: "auth-page" }, { url })).toEqual({ ok: true });
    expect(session.smarteduCredential).toEqual(credential);
  });

  it.each([undefined, "https://attacker.example/", "https://auth.smartedu.cn.attacker.example/", "http://auth.smartedu.cn/"])("rejects captured authorization from %s", async (url) => {
    expect(await send({ type: "saveCredential", credential, source: "auth-page" }, { url })).toEqual(expect.objectContaining({ ok: false }));
    expect(session.smarteduCredential).toBeUndefined();
  });

  it("does not scan tabs during routine status requests from content scripts", async () => {
    await send({ type: "getTokenStatus" });

    expect(query).not.toHaveBeenCalled();
    expect(executeScript).not.toHaveBeenCalled();
  });

  it("refreshes authorization directly when the login button finds an existing session", async () => {
    expect(await send({ type: "openLoginPage" })).toEqual({ ok: true, loginPageOpened: false });
    expect(session.smarteduCredential).toEqual(credential);
    expect(createTab).not.toHaveBeenCalled();
  });

  it("opens the login page only after the login button finds no valid website session", async () => {
    pages.clear();

    expect(await send({ type: "openLoginPage" })).toEqual({ ok: true, loginPageOpened: true });
    expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: "https://auth.smartedu.cn/uias/login" });
  });
});
