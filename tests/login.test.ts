import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startAuthCredentialCapture } from "../src/content/auth";
import type { ExtensionRequest, ExtensionResponse } from "../src/shared/messages";

const credential = { accessToken: "test-token", macKey: "test-key", clockDiff: 0 };
const sendMessage = vi.fn();
const createTab = vi.fn();
let session: Record<string, unknown>;
let listener: (request: ExtensionRequest, sender: object, respond: (response: ExtensionResponse) => void) => boolean;

function writeCredential(expire = Date.now() + 60_000) {
  localStorage.setItem("ND_UC_AUTH-app&org&token", JSON.stringify({
    value: JSON.stringify({ access_token: credential.accessToken, mac_key: credential.macKey, diff: 0 }), expire
  }));
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  Reflect.deleteProperty(window, "__schoolEbookDownloaderAuthCapture");
  session = {};
  sendMessage.mockReset().mockResolvedValue({ ok: true });
  createTab.mockReset();
  vi.stubGlobal("chrome", {
    runtime: { sendMessage, onMessage: { addListener: (callback: typeof listener) => { listener = callback; } } },
    tabs: { query: async () => [{ id: 1 }], create: createTab, sendMessage: vi.fn() },
    scripting: { executeScript: async ({ func }: { func: () => unknown }) => [{
      result: runInNewContext(`(${func.toString()})()`, {
        localStorage, location: { origin: "https://basic.smartedu.cn" }
      })
    }] },
    storage: { session: {
      get: async () => session,
      set: async (values: object) => { Object.assign(session, values); },
      remove: async () => undefined
    } }
  });
});

afterEach(() => {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "__schoolEbookDownloaderAuthCapture");
});

it("captures the first login even after waiting a minute", async () => {
  vi.useFakeTimers();
  startAuthCredentialCapture();
  await vi.advanceTimersByTimeAsync(60_000);
  writeCredential();
  await vi.advanceTimersByTimeAsync(250);

  expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: "saveCredential", credential, source: "auth-page" });
});

it.each([true, false])("reuses only a valid website login (valid: %s)", async (valid) => {
  writeCredential(Date.now() + (valid ? 60_000 : -1));
  await import("../src/background/index");
  const request = (message: ExtensionRequest) => new Promise<ExtensionResponse>((resolve) => listener(message, {}, resolve));

  expect(await request({ type: "getTokenStatus", syncFromPages: true })).toMatchObject({ ok: true, hasToken: valid });
  expect(await request({ type: "openLoginPage" })).toEqual({ ok: true, loginPageOpened: !valid });
  if (valid) {
    expect(session.smarteduCredential).toEqual(credential);
    expect(createTab).not.toHaveBeenCalled();
  } else {
    expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: "https://auth.smartedu.cn/uias/login" });
  }
});
