// @vitest-environment happy-dom
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchSession } from "../src/content/auth";
import { readWebsiteSession } from "../src/shared/auth-token";
import { loadExtension } from "./extension";

const site = "https://basic.smartedu.cn/tchMaterial";
const auth = new URL("https://auth.smartedu.cn/uias/login");
let app: Awaited<ReturnType<typeof loadExtension>>;

function login(expire = Date.now() + 120_000) {
  localStorage.setItem("ND_UC_AUTH-app&org&token", JSON.stringify({
    value: JSON.stringify({ access_token: "token", mac_key: "key", diff: 0 }), expire
  }));
}

beforeEach(async () => {
  app = await loadExtension();
  app.tabs.query.mockResolvedValue([{ id: 1, url: site }]);
  // Chrome injects a serialized function without the extension's module scope.
  app.executeScript.mockImplementation(async ({ func }) => [{
    result: runInNewContext(`(${func.toString()})()`, { localStorage, location: new URL(site) })
  }]);
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reuses a valid website session without opening login or exposing the credential", async () => {
  login();
  const status = await app.request({ type: "getTokenStatus" });
  expect(status).toMatchObject({ hasToken: true });
  expect(status).not.toHaveProperty("credential");
  expect(app.session.smarteduCredential).toMatchObject({ accessToken: "token", macKey: "key" });
  expect(await app.request({ type: "openLoginPage" })).toMatchObject({ loginPageOpened: false });
  expect(app.tabs.create).not.toHaveBeenCalled();
});

it("starts login once in the requested tab when the website session expired", async () => {
  login(Date.now() - 1);
  await app.request({ type: "openLoginPage" });
  expect(app.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: site });
  const status = { type: "getTokenStatus", website: {} } as const;
  const sender = { tab: { id: 7 } as chrome.tabs.Tab, url: site };
  expect(await app.request(status, sender)).toMatchObject({ startLogin: true });
  expect(await app.request(status, sender)).not.toHaveProperty("startLogin");
});

it("captures a new login and confirms it on the textbook website after redirect", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("location", auth);
  app.sendMessage.mockImplementation(message => message.type === "saveCredential"
    ? app.request(message, { origin: auth.origin }) : Promise.resolve());
  const stop = watchSession(readWebsiteSession());
  try {
    login();
    await vi.advanceTimersByTimeAsync(250);
    expect(app.session.smarteduCredential).toMatchObject({ accessToken: "token", pendingUntil: expect.any(Number) });
    expect(await app.request({ type: "getTokenStatus" })).toMatchObject({ hasToken: true });
    expect(app.session.smarteduCredential).not.toHaveProperty("pendingUntil");
  } finally {
    stop();
  }
});

it("expires an unconfirmed redirect even if the login tab was closed", async () => {
  vi.useFakeTimers();
  const credential = { accessToken: "token", macKey: "key", clockDiff: 0 };
  await app.request({ type: "saveCredential", credential }, { origin: auth.origin });
  app.tabs.query.mockResolvedValue([]);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await app.request({ type: "getTokenStatus" })).toMatchObject({ hasToken: false });
  expect(app.session.smarteduCredential).toBeUndefined();
});

it("detects website logout before downloading and cancels active videos", async () => {
  login();
  await app.request({ type: "getTokenStatus" });
  const id = crypto.randomUUID();
  app.session["videoJob:" + id] = { id, status: "downloading" };
  localStorage.clear();
  const result = await app.request({ type: "downloadResource", contentId: "book", contentType: "assets_document" });
  expect(result.ok).toBe(false);
  expect(app.session.smarteduCredential).toBeUndefined();
  expect(app.sendMessage).toHaveBeenCalledWith({ target: "videoOffscreen", type: "cancelVideo", jobId: id });
  expect(app.fetch).not.toHaveBeenCalled();
  expect(app.download).not.toHaveBeenCalled();
});
