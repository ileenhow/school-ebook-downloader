import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchSession } from "../src/content/auth";
import { readWebsiteSession } from "../src/shared/auth-token";

const tokenKey = "ND_UC_AUTH-app&org&token";
const sendMessage = vi.fn();
let stopCapture: (() => void) | undefined;

function startCapture() {
  stopCapture = watchSession(readWebsiteSession());
}

function writeCredential(accessToken = "session-token", expiresAt = Date.now() + 60_000) {
  localStorage.setItem(tokenKey, JSON.stringify({
    value: JSON.stringify({ access_token: accessToken, mac_key: "session-key", diff: 0 }),
    expire: expiresAt
  }));
  return { accessToken, macKey: "session-key", clockDiff: 0, expiresAt };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  sendMessage.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal("location", new URL("https://auth.smartedu.cn/uias/login"));
  vi.stubGlobal("chrome", { runtime: { id: "test-extension", sendMessage } });
});

afterEach(() => {
  stopCapture?.();
  stopCapture = undefined;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("login page authorization capture", () => {
  it("captures the first login even when the user takes more than ten seconds", async () => {
    startCapture();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sendMessage).not.toHaveBeenCalled();

    const credential = writeCredential();
    await vi.advanceTimersByTimeAsync(250);

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: "saveCredential", credential
    });
  });

  it("captures new authorization before slow page resources finish loading", async () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    startCapture();
    writeCredential();

    await vi.advanceTimersByTimeAsync(250);

    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("reads same-page storage writes without requiring a storage event", async () => {
    startCapture();
    const credential = writeCredential();

    await vi.advanceTimersByTimeAsync(250);
    await vi.advanceTimersByTimeAsync(5000);

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: "saveCredential", credential
    });
  });

  it("waits for new authorization when the login page has a cached session", async () => {
    writeCredential("cached-token");
    startCapture();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sendMessage).not.toHaveBeenCalled();

    const credential = writeCredential("refreshed-token");
    await vi.advanceTimersByTimeAsync(250);

    expect(sendMessage).toHaveBeenLastCalledWith({
      type: "saveCredential", credential
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("updates the saved expiration when the classroom page extends the same credential", async () => {
    vi.stubGlobal("location", new URL("https://basic.smartedu.cn/syncClassroom"));
    startCapture();
    writeCredential();
    await vi.advanceTimersByTimeAsync(1000);
    const credential = writeCredential("session-token", Date.now() + 120_000);
    await vi.advanceTimersByTimeAsync(1000);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: "saveCredential", credential
    });
  });

  it.each([
    ["a rejected message", () => sendMessage.mockRejectedValueOnce(new Error("worker unavailable"))],
    ["a failed save", () => sendMessage.mockResolvedValueOnce({ ok: false })],
    ["a missing response", () => sendMessage.mockResolvedValueOnce(undefined)]
  ])("retries authorization after %s", async (_label, failOnce) => {
    failOnce();
    startCapture();
    writeCredential();
    await vi.advanceTimersByTimeAsync(250);
    await vi.advanceTimersByTimeAsync(250);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("captures authorization on redirect and stops polling after leaving the page", async () => {
    startCapture();
    await vi.advanceTimersByTimeAsync(0);
    const credential = writeCredential();
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: "saveCredential", credential
    });
    writeCredential("later-token");
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("resumes capture when the browser restores the login page from its cache", async () => {
    startCapture();
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event("pageshow"));
    const credential = writeCredential();
    await vi.advanceTimersByTimeAsync(250);

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: "saveCredential", credential
    });
  });

  it("does not send overlapping saves", async () => {
    let finishSave!: (response: { ok: boolean }) => void;
    sendMessage.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
    startCapture();
    writeCredential();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    finishSave({ ok: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
