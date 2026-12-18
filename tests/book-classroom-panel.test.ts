import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookClassroomPanel } from "../src/popup/book-classroom-panel";

let panel: BookClassroomPanel;
let root: HTMLElement;
const book = { contentId: "book", contentType: "assets_document", title: "语文一年级上册" };
const editions = [{ id: "new", title: "新教材", edition: "new" }, { id: "old", title: "旧教材", edition: "old" }];
const contents = (id: string) => ({ chapters: [
  { id: "unit", title: "第一单元", children: [{ id: "chapter", title: "第一课", children: [] }] },
  { id: "empty", title: "第二单元", children: [] }
], courses: [{ id, title: id === "new" ? "新课" : "旧课", kind: "课程包", chapterIds: ["unit", "chapter"],
  pageUrl: `https://basic.smartedu.cn/syncClassroom/classActivity?activityId=${id}` }] });
const send = vi.fn(async (request: unknown): Promise<unknown> => {
  const r = request as { type: string; materialId: string; pageUrl: string };
  switch (r.type) {
    case "getBookClassroomEditions": return { ok: true, editions };
    case "getClassroomContents": return { ok: true, contents: contents(r.materialId) };
    case "getClassroomResources": return { ok: true, title: r.pageUrl.endsWith("new") ? "新课" : "旧课", resources: [{ key: "file", title: "课件", category: "课件", format: "pdf" }] };
    case "downloadClassroomResources": return { ok: true, results: [{ contentId: "file", ok: true }] };
    default: return { ok: true };
  }
});
beforeEach(() => { send.mockClear(); root = document.createElement("section"); document.body.append(root); });
afterEach(() => { panel?.destroy(); document.body.replaceChildren(); });
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === text)!;
async function start(mock = send) {
  panel = new BookClassroomPanel(root, book, mock, true, vi.fn());
  await panel.load();
  await vi.waitFor(() => expect(root.querySelector('[aria-label="课程"]')).not.toBeNull());
}

describe("textbook classroom browser", () => {
  it.each([null, undefined])("handles missing edition replies and recovers on retry (%s)", async (reply) => {
    const mock = vi.fn().mockResolvedValueOnce(reply).mockImplementation(send);
    panel = new BookClassroomPanel(root, book, mock, true, vi.fn());
    await panel.load();
    expect(root.textContent).toContain("关联资料服务未响应");
    expect(root.textContent).not.toContain("Cannot read");
    button("重试").click();
    await vi.waitFor(() => expect(root.querySelector(".classroom-course")?.textContent).toContain("新课"));
  });

  it("handles an empty chapter-directory reply and retries it", async () => {
    let missing = true;
    const mock = vi.fn(async (request: unknown) => {
      if ((request as { type: string }).type === "getClassroomContents" && missing) { missing = false; return null; }
      return send(request);
    });
    panel = new BookClassroomPanel(root, book, mock, true, vi.fn());
    await panel.load();
    await vi.waitFor(() => expect(root.textContent).toContain("课程目录未能读取"));
    button("重试").click();
    await vi.waitFor(() => expect(root.querySelector(".classroom-course")?.textContent).toContain("新课"));
  });

  it("switches new/old materials and reuses the existing selection and download message flow", async () => {
    await start();
    await vi.waitFor(() => expect(root.textContent).toContain("新课"));
    button("旧版资料").click();
    await vi.waitFor(() => expect(root.querySelector(".classroom-course")?.textContent).toContain("旧课"));
    root.querySelector<HTMLButtonElement>("[data-download-selected]")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: "downloadClassroomResources", pageUrl: "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=old", resourceKeys: ["file"]
    })));
    button("新版资料").click();
    await vi.waitFor(() => expect(root.querySelector(".classroom-course")?.textContent).toContain("新课"));
    expect(send.mock.calls.filter(([r]) => (r as {type:string}).type === "getClassroomContents")).toHaveLength(2);
  });

  it("filters chapters and does not show the last course's files in an empty chapter", async () => {
    await start();
    const chapter = root.querySelector<HTMLSelectElement>('[aria-label="章节"]')!;
    chapter.value = "empty";
    chapter.dispatchEvent(new Event("change"));
    expect(root.textContent).toContain("本章节暂无课程资料");
    expect(root.querySelector("[data-download-selected]")).toBeNull();
    chapter.value = "chapter";
    chapter.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(root.querySelector("[data-download-selected]")).not.toBeNull());
  });

  it("discards a slow previous-edition response after switching editions or closing the panel", async () => {
    let finish!: (value: unknown) => void;
    const mock = vi.fn(async (request: unknown) => {
      const r = request as { type: string; materialId: string };
      if (r.type === "getClassroomContents" && r.materialId === "new") return new Promise((resolve) => { finish = resolve; });
      return send(request);
    });
    panel = new BookClassroomPanel(root, book, mock, true, vi.fn());
    await panel.load();
    button("旧版资料").click();
    await vi.waitFor(() => expect(root.querySelector(".classroom-course")?.textContent).toContain("旧课"));
    finish({ ok: true, contents: contents("new") });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelector(".classroom-course")?.textContent).not.toContain("新课");
    panel.destroy();
    expect(root.childElementCount).toBe(0);
  });

  it("shows load errors with retry, and shows no-match and unavailable-edition states honestly", async () => {
    const mock = vi.fn().mockResolvedValueOnce({ ok: false, error: "网络中断" }).mockResolvedValueOnce({ ok: true, editions: [] });
    panel = new BookClassroomPanel(root, book, mock, true, vi.fn());
    await panel.load();
    expect(root.textContent).toContain("网络中断");
    button("重试").click();
    await vi.waitFor(() => expect(root.textContent).toContain("暂未找到"));
    expect(root.querySelector("[data-download-selected]")).toBeNull();
    mock.mockImplementation(send);
    mock.mockResolvedValueOnce({ ok: true, editions: [editions[0]] });
    await panel.load();
    expect(button("旧版资料").disabled).toBe(true);
  });

  it("renders course titles as text and keeps login checks in the reused download panel", async () => {
    const mock = vi.fn(async (request: unknown) => (request as { type: string }).type === "getBookClassroomEditions"
      ? { ok: true, editions } : send(request));
    panel = new BookClassroomPanel(root, { ...book, title: "<img src=x onerror=alert(1)>" }, mock, false, vi.fn());
    await panel.load();
    await vi.waitFor(() => expect(root.querySelector("[data-login]")).not.toBeNull());
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img");
    root.querySelector<HTMLButtonElement>("[data-login]")!.click();
    await vi.waitFor(() => expect(mock).toHaveBeenCalledWith({ type: "openLoginPage" }));
  });
});
