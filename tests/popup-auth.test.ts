import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let signedIn: boolean;
let websiteSignedIn: boolean;
let send: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  signedIn = false;
  websiteSignedIn = true;
  document.body.innerHTML = '<main id="app"></main>';
  send = vi.fn(async (request: { type: string; syncFromPages?: boolean }) => {
    switch (request.type) {
      case "getTokenStatus":
        if (request.syncFromPages && websiteSignedIn) signedIn = true;
        return { ok: true, hasToken: signedIn };
      case "openLoginPage":
        if (websiteSignedIn) signedIn = true;
        return { ok: true, loginPageOpened: !websiteSignedIn };
      case "clearToken":
        signedIn = false;
        return { ok: true };
      case "getCatalog":
        return { ok: true, books: [] };
      default:
        return { ok: true };
    }
  });
  vi.stubGlobal("chrome", {
    runtime: {
      getManifest: () => ({ version: "0.4.0" }), sendMessage: send,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() }
    }
  });
});

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

async function openPopup(): Promise<void> {
  await import("../src/popup/main");
  await vi.waitFor(() => expect(document.querySelector("#tokenStatus")!.textContent).not.toBe("正在读取授权"));
}

describe("popup authorization", () => {
  it("uses the website login on first open without requiring the login button", async () => {
    await openPopup();

    expect(send).toHaveBeenCalledWith({ type: "getTokenStatus", syncFromPages: true });
    expect(document.querySelector("#tokenStatus")!.textContent).toBe("已登录 · 下载授权已获取");
    expect(document.querySelector("#openLogin")).toBeNull();
    expect(send).not.toHaveBeenCalledWith({ type: "openLoginPage" });
  });

  it("refreshes existing authorization within the popup", async () => {
    await openPopup();
    document.querySelector<HTMLButtonElement>("#refreshAuth")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("已获取网站现有登录授权。"));
    expect(document.querySelector("#tokenStatus")!.textContent).toBe("已登录 · 下载授权已获取");
  });

  it("recovers cleared extension authorization from the website", async () => {
    await openPopup();
    document.querySelector<HTMLButtonElement>("#clearToken")!.click();
    await vi.waitFor(() => expect(document.querySelector("#openLogin")).not.toBeNull());
    document.querySelector<HTMLButtonElement>("#openLogin")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("已获取网站现有登录授权。"));
    expect(document.querySelector("#openLogin")).toBeNull();
  });

  it("offers login only when no existing authorization is available", async () => {
    websiteSignedIn = false;
    await openPopup();

    expect(document.querySelector("#tokenStatus")!.textContent).toBe("未登录 · 未获取完整授权");
    expect(send).not.toHaveBeenCalledWith({ type: "openLoginPage" });
    document.querySelector<HTMLButtonElement>("#openLogin")!.click();
    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toContain("已打开登录页"));
  });

  it("reports a rejected refresh instead of claiming that login opened", async () => {
    await openPopup();
    send.mockResolvedValueOnce({ ok: false, error: "无法读取网站授权" });
    document.querySelector<HTMLButtonElement>("#refreshAuth")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("无法读取网站授权"));
  });

  it("handles a disconnected background worker during refresh", async () => {
    await openPopup();
    send.mockRejectedValueOnce(new Error("连接中断"));
    document.querySelector<HTMLButtonElement>("#refreshAuth")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("连接中断"));
  });
});
