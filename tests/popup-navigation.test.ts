import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pageUrl = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=course";
let signedIn: boolean;
let websiteSignedIn: boolean;
let send: ReturnType<typeof vi.fn>;
let query: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  signedIn = false;
  websiteSignedIn = true;
  document.body.className = "";
  document.body.innerHTML = '<main id="app"></main>';
  let onStatus: (event: { type: string; hasToken: boolean }) => void;
  send = vi.fn(async (request: { type: string }) => {
    switch (request.type) {
      case "getTokenStatus":
        signedIn = websiteSignedIn;
        return { ok: true, hasToken: signedIn };
      case "openLoginPage":
        if (websiteSignedIn && !signedIn) {
          signedIn = true;
          onStatus({ type: "tokenStatusChanged", hasToken: true });
        }
        return { ok: true, loginPageOpened: !websiteSignedIn };
      case "getCatalog": return { ok: true, books: [{ contentId: "book", title: "语文一年级上册", contentType: "assets_document", stage: "小学" }] };
      case "getBookClassroomEditions": return { ok: true, editions: [] };
      case "getClassroomResources": return { ok: true, title: "当前课程", resources: [] };
      case "clearToken": signedIn = false; return { ok: true };
      default: return { ok: true };
    }
  });
  query = vi.fn(async () => [{ url: pageUrl }]);
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => ({ version: "0.4.1" }), sendMessage: send,
      onMessage: { addListener: (listener: typeof onStatus) => { onStatus = listener; }, removeListener: vi.fn() } },
    tabs: { query }, storage: { onChanged: { addListener: vi.fn() } }
  });
  await import("../src/popup/main");
  await vi.waitFor(() => expect(document.querySelector('[data-filter="stage"]')).not.toBeNull());
});

afterEach(() => { document.body.replaceChildren(); document.body.className = ""; vi.unstubAllGlobals(); });

describe("single textbook entry in popup", () => {
  it("restores the existing website login when the popup has no saved authorization", () => {
    expect(send).toHaveBeenCalledWith({ type: "getTokenStatus" });
    expect(document.querySelector("#tokenStatus")!.textContent).toBe("已登录 · 下载授权已获取");
    expect(document.querySelector("#openLogin")).toBeNull();
    expect(send).not.toHaveBeenCalledWith({ type: "openLoginPage" });
  });

  it("refreshes authorization in place when the website is already signed in", async () => {
    document.querySelector<HTMLButtonElement>("#refreshAuth")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("已获取网站现有登录授权。"));
    expect(document.querySelector("#tokenStatus")!.textContent).toBe("已登录 · 下载授权已获取");
  });

  it("recovers cleared extension authorization directly from an existing website login", async () => {
    document.querySelector<HTMLButtonElement>("#clearToken")!.click();
    await vi.waitFor(() => expect(document.querySelector("#openLogin")).not.toBeNull());
    document.querySelector<HTMLButtonElement>("#openLogin")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("已获取网站现有登录授权。"));
    expect(document.querySelector("#openLogin")).toBeNull();
  });

  it("shows the login-page message when the website has no valid session", async () => {
    websiteSignedIn = false;
    document.querySelector<HTMLButtonElement>("#clearToken")!.click();
    await vi.waitFor(() => expect(document.querySelector("#openLogin")).not.toBeNull());
    document.querySelector<HTMLButtonElement>("#openLogin")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toContain("已打开登录页"));
    expect(document.querySelector("#openLogin")).not.toBeNull();
  });

  it("shows a failed authorization request without claiming the login page opened", async () => {
    send.mockResolvedValueOnce({ ok: false, error: "无法读取网站授权" });
    document.querySelector<HTMLButtonElement>("#refreshAuth")!.click();

    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("无法读取网站授权"));
  });

  it("always opens the textbook list without a module switcher, even on a classroom page", () => {
    expect(document.querySelector("#classroomModule")).toBeNull();
    expect(document.querySelector("#textbookModule")).toBeNull();
    expect(document.querySelector(".module-switch")).toBeNull();
    expect(document.body.textContent).toContain("选择课本");
    expect(query).not.toHaveBeenCalled();
  });

  it("opens classroom resources from a book's more button while retaining the textbook list", async () => {
    const select = document.querySelector<HTMLSelectElement>('[data-filter="stage"]')!;
    select.value = "小学";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector<HTMLButtonElement>(".book-more")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: "getBookClassroomEditions", contentId: "book" }));
    expect(document.body.classList.contains("has-book-classroom")).toBe(true);
    expect(document.querySelector<HTMLElement>("#catalogLayout")!.hidden).toBe(false);
    document.querySelector<HTMLButtonElement>('[aria-label="收起同步课堂"]')!.click();
    expect(document.body.classList.contains("has-book-classroom")).toBe(false);
    expect(select.value).toBe("小学");
  });

  it("preserves the released header and current-page PDF action", async () => {
    expect(document.querySelector(".header h1")!.textContent).toBe("智慧教育平台课本下载助手 v0.4.1");
    expect(document.querySelector("#tokenStatus")!.textContent).toBe("已登录 · 下载授权已获取");
    expect(document.querySelector(".brand-mark")).toBeNull();
    expect(document.querySelector(".utility-menu")).toBeNull();
    expect(document.querySelector(".actions")!.textContent).toContain("下载当前页 PDF");
    document.querySelector<HTMLButtonElement>("#downloadCurrent")!.click();
    await vi.waitFor(() => expect(document.querySelector("#message")!.textContent).toBe("请先切换到智慧教育平台的课本详情页。"));
    expect(send).not.toHaveBeenCalledWith({ type: "getClassroomResources", pageUrl });
    const textbookUrl = "https://basic.smartedu.cn/tchMaterial/detail?contentId=book";
    query.mockResolvedValue([{ url: textbookUrl }]);
    document.querySelector<HTMLButtonElement>("#downloadCurrent")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: "downloadCurrentPage", pageUrl: textbookUrl }));
  });

  it("cleans up expanded resources and restores the released login screen when authorization is cleared", async () => {
    const select = document.querySelector<HTMLSelectElement>('[data-filter="stage"]')!;
    select.value = "小学";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector<HTMLButtonElement>(".book-more")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: "getBookClassroomEditions", contentId: "book" }));
    document.querySelector<HTMLButtonElement>("#clearToken")!.click();
    await vi.waitFor(() => expect(document.querySelector("#openLogin")).not.toBeNull());
    expect(document.querySelector("#bookClassroomPanel")).toBeNull();
    expect(document.body.classList.contains("has-book-classroom")).toBe(false);
    expect(document.querySelector(".login-panel h2")!.textContent).toBe("登录后可下载课本");
    expect(document.querySelector("#openLogin")!.textContent).toBe("前往登录 / 刷新授权");
  });
});
