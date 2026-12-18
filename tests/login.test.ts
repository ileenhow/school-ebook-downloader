import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openWebsiteLogin, watchSession } from "../src/content/auth";
import { readWebsiteSession } from "../src/shared/auth-token";
import type { ExtensionRequest, ExtensionResponse } from "../src/shared/messages";

const resource = { downloadUrl: "https://s-file-1.ykt.cbern.com.cn/test.pdf", filename: "test.pdf" };
const parse = vi.fn(async () => resource);
vi.mock("../src/shared/smartedu", () => ({
  parseSmartEduResource: () => parse(),
  parseSmartEduResourceFromParams: () => parse()
}));

const url = "https://basic.smartedu.cn/tchMaterial";
const auth = { origin: "https://auth.smartedu.cn" };
const token = { accessToken: "test", macKey: "key", clockDiff: 0 };
const tabs = { create: vi.fn(), query: vi.fn(), sendMessage: vi.fn() };
const sendMessage = vi.fn();
const download = vi.fn();
const executeScript = vi.fn(async ({ func }) => [{
  result: runInNewContext(`(${func.toString()})()`, { localStorage, location: new URL(url) })
}]);
let session: Record<string, unknown>;
let listener: (msg: ExtensionRequest, sender: object, reply: (result: ExtensionResponse) => void) => void;
const request = (msg: ExtensionRequest, sender = {}) =>
  new Promise<ExtensionResponse>((resolve) => listener(msg, sender, resolve));
const sync = () => request({ type: "getTokenStatus" });

function login(expire?: number) {
  localStorage.setItem("ND_UC_AUTH-app&org&token", JSON.stringify({
    value: JSON.stringify({ access_token: token.accessToken, mac_key: token.macKey, diff: 0 }), expire
  }));
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  session = {};
  tabs.create.mockResolvedValue({ id: 42 });
  tabs.query.mockResolvedValue([{ id: 1, url }]);
  sendMessage.mockResolvedValue({ ok: true });
  vi.stubGlobal("location", new URL(url));
  vi.stubGlobal("chrome", {
    runtime: { sendMessage, onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } },
    tabs, downloads: { download, onChanged: { addListener: vi.fn() } }, scripting: { executeScript },
    storage: { session: {
      get: async () => ({ ...session }),
      set: async (data: object) => { Object.assign(session, data); },
      remove: async (keys: string[]) => keys.forEach(key => delete session[key])
    } }
  });
  await import("../src/background/index");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("reuses website login and checks the website once per single or batch action", async () => {
  login();
  expect(await sync()).toMatchObject({ hasToken: true });
  expect(await request({ type: "openLoginPage" })).toMatchObject({ loginPageOpened: false });
  expect(tabs.create).not.toHaveBeenCalled();
  executeScript.mockClear();
  await request({ type: "downloadCurrentPage", pageUrl: url + "/detail" });
  expect(executeScript).toHaveBeenCalledTimes(1);
  const resources = ["a", "b", "c"].map(contentId => ({ contentId, contentType: "assets_document" }));
  await request({ type: "downloadResources", jobId: "test", resources });
  expect(executeScript).toHaveBeenCalledTimes(2);
  expect(download).toHaveBeenCalledTimes(4);
});

it("starts login once in the requested tab when credentials have expired", async () => {
  login(Date.now() - 1);
  await request({ type: "openLoginPage" });
  expect(tabs.create).toHaveBeenCalledExactlyOnceWith({ url });
  const status = { type: "getTokenStatus", website: {} } as const;
  const sender = { tab: { id: 42 }, url: url + "?defaultTag=abc" };
  expect(await request(status, { ...sender, tab: { id: 1 } })).not.toHaveProperty("startLogin");
  expect(await request(status, sender)).toMatchObject({ startLogin: true });
  expect(await request(status, sender)).not.toHaveProperty("startLogin");
  const link = document.createElement("a");
  link.textContent = "登录";
  const click = vi.spyOn(link, "click").mockImplementation(() => {});
  vi.spyOn(link, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  openWebsiteLogin();
  document.body.append(link);
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
});

it("waits for a new login, saves it before scanning and confirms it on redirect", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("location", new URL("/uias/login", auth.origin));
  sendMessage.mockImplementation(msg => msg.type === "saveCredential" ? request(msg, auth) : Promise.resolve());
  login(Date.now() + 120_000);
  const stop = watchSession(readWebsiteSession());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sendMessage).not.toHaveBeenCalled();
  localStorage.clear();
  await vi.advanceTimersByTimeAsync(250);
  login();
  await vi.advanceTimersByTimeAsync(250);
  stop();
  expect(session.smarteduCredential).toMatchObject(token);
  localStorage.clear();
  expect(await sync()).toMatchObject({ hasToken: true });
  login();
  await sync();
  expect(session.smarteduCredential).toEqual(token);
});

it("rejects unconfirmed auth after the redirect window even without open tabs", async () => {
  vi.useFakeTimers();
  await request({ type: "saveCredential", credential: token }, auth);
  expect(session.smarteduCredential).toMatchObject(token);
  tabs.query.mockResolvedValue([]);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await sync()).toMatchObject({ hasToken: false });
  expect(session.smarteduCredential).toBeUndefined();
});

it("clears logout before a direct download and notifies both views", async () => {
  login();
  await sync();
  localStorage.clear();
  await request({ type: "downloadCurrentPage", pageUrl: url + "/detail" });
  expect(tabs.query).toHaveBeenCalledWith({ url: "https://basic.smartedu.cn/*" });
  expect(parse).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect(session.smarteduCredential).toBeUndefined();
  const logout = expect.objectContaining({ type: "tokenStatusChanged", hasToken: false });
  expect(sendMessage).toHaveBeenCalledWith(logout);
  expect(tabs.sendMessage).toHaveBeenCalledWith(1, logout);
});

it("rechecks website logout before fetching classroom resources and cancels active video jobs", async () => {
  login();
  await sync();
  const id = crypto.randomUUID();
  const key = "videoJob:" + id;
  session[key] = { id, status: "downloading" };
  Object.assign(chrome.runtime, {
    ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
    getContexts: async () => [{}],
    getURL: (path: string) => "chrome-extension://test/" + path
  });
  localStorage.clear();
  const response = await request({
    type: "downloadClassroomResources", jobId: "course", resourceKeys: ["file"],
    pageUrl: "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=course"
  });
  expect(response).toMatchObject({ ok: false, error: expect.stringContaining("登录") });
  expect(session.smarteduCredential).toBeUndefined();
  expect(session[key]).toMatchObject({ status: "cancelled" });
  expect(sendMessage).toHaveBeenCalledWith({ target: "videoOffscreen", type: "cancelVideo", jobId: id });
  expect(download).not.toHaveBeenCalled();
});

it("checks cached authorization again when logout happens during a batch", async () => {
  login();
  parse.mockImplementationOnce(async () => {
    await request({ type: "clearToken" });
    return resource;
  });
  await request({ type: "downloadResources", jobId: "test", resources: [{ contentId: "a", contentType: "assets_document" }] });
  expect(parse).toHaveBeenCalledOnce();
  expect(download).not.toHaveBeenCalled();
});

it("preserves the session for inaccessible tabs but never past platform expiry", async () => {
  vi.useFakeTimers();
  login(Date.now() + 1000);
  await sync();
  executeScript.mockRejectedValueOnce(new Error("Tab closed"));
  expect(await sync()).toMatchObject({ hasToken: true });
  tabs.query.mockResolvedValue([]);
  expect(await sync()).toMatchObject({ hasToken: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await sync()).toMatchObject({ hasToken: false });
});

it("observes same-tab logout and ignores a late logout for another account", async () => {
  vi.useFakeTimers();
  login();
  await sync();
  const stop = watchSession(readWebsiteSession());
  sendMessage.mockImplementation(msg => msg.type === "clearToken" ? request(msg) : Promise.resolve());
  localStorage.clear();
  await vi.advanceTimersByTimeAsync(1000);
  stop();
  const logout = { type: "clearToken", previousAccessToken: token.accessToken } as const;
  expect(sendMessage).toHaveBeenCalledWith(logout);
  expect(session.smarteduCredential).toBeUndefined();

  const next = { ...token, accessToken: "new-token" };
  await request({ type: "saveCredential", credential: next }, { origin: new URL(url).origin });
  await request(logout);
  expect(session.smarteduCredential).toEqual(next);
});
