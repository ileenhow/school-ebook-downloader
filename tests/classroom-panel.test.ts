import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClassroomPanel } from "../src/shared/classroom-panel";

const pageUrl = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=course";
const resources = [
  { key: "one:0", title: "课件", category: "课件", format: "pdf" },
  { key: "two:0", title: "任务单", category: "任务单", format: "docx" },
  { key: "video:unavailable", title: "视频课程", category: "视频", unavailableReason: "仅提供播放流" }
];
let panel: ClassroomPanel;
let root: HTMLElement;

beforeEach(() => { root = document.createElement("section"); document.body.append(root); });
afterEach(() => { panel?.destroy(); document.body.replaceChildren(); });

describe("classroom download panel", () => {
  it("groups interleaved lesson hours and downloads the selected file from the correct hour", async () => {
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getClassroomResources"
      ? { ok: true, title: "春", resources: [
        { key: "first-pdf", title: "第一课时 · 课件", category: "课件", format: "pdf" },
        { key: "second-pdf", title: "第二课时 · 课件", category: "课件", format: "pdf" },
        { key: "first-task", title: "第一课时 · 学习任务单", category: "学习任务单", format: "pdf" },
        { key: "extra", title: "补充资料", category: "资料", format: "pdf" }
      ] } : { ok: true, results: [{ contentId: "second-pdf", ok: true }] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    const groups = [...root.querySelectorAll(".classroom-hour-group")];
    expect(groups.map((group) => group.querySelector("h3")?.textContent)).toEqual([
      "第一课时2 项资源", "第二课时1 项资源", "其他资源1 项资源"
    ]);
    expect(groups[0].querySelectorAll("[data-resource]")).toHaveLength(2);
    expect(groups[1].querySelector(".classroom-resource-name")?.textContent).toBe("第二课时 · 课件");
    root.querySelector<HTMLInputElement>('[data-resource-key="second-pdf"]')!.click();
    root.querySelector<HTMLButtonElement>("[data-download-selected]")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ resourceKeys: ["second-pdf"] })));
  });

  it("keeps a single lesson hour in the course heading", async () => {
    panel = new ClassroomPanel(root, vi.fn(async () => ({ ok: true, resources: [
      { key: "pdf", title: "第一课时 · 课件", category: "课件", format: "pdf" }
    ] })));
    await panel.update(pageUrl, true);
    expect(root.querySelector(".classroom-hour")?.textContent).toBe("第一课时");
    expect(root.querySelector(".classroom-hour-group")).toBeNull();
    expect(root.querySelector(".classroom-resource-name")?.textContent).toBe("课件");
  });

  it.each([null, undefined])("handles a missing resource reply and recovers after refresh (%s)", async (reply) => {
    const send = vi.fn().mockResolvedValueOnce(reply).mockResolvedValueOnce({ ok: true, resources });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    expect(root.textContent).toContain("资源服务未响应");
    expect(root.textContent).not.toContain("Cannot read");
    await panel.refresh();
    expect(root.querySelector("[data-download-selected]")).not.toBeNull();
  });

  it("retains selection and permits retry after a missing download response", async () => {
    const send = vi.fn().mockResolvedValueOnce({ ok: true, resources }).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: true, results: [{ contentId: "one:0", ok: true }] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.click();
    root.querySelector<HTMLButtonElement>("[data-download-selected]")!.click();
    await vi.waitFor(() => expect(root.textContent).toContain("下载服务未响应"));
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.checked).toBe(true);
    root.querySelector<HTMLButtonElement>("[data-download-selected]")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.checked).toBe(false));
  });

  it("selects only available files, reports partial failure and keeps failed selections", async () => {
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getClassroomResources"
      ? { ok: true, title: "测试课程", resources }
      : { ok: true, results: [{ contentId: "one:0", ok: true }, { contentId: "two:0", ok: false, error: "授权已失效" }] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    root.querySelector<HTMLInputElement>("[data-select-all]")!.click();
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="video:unavailable"]')!.checked).toBe(false);
    const batch = root.querySelector<HTMLButtonElement>("[data-download-selected]")!;
    batch.click();
    await vi.waitFor(() => expect(root.querySelector('.classroom-status')?.textContent).toContain("失败 1 项"));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "downloadClassroomResources", pageUrl, resourceKeys: ["one:0", "two:0"] }));
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.checked).toBe(false);
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="two:0"]')!.checked).toBe(true);
  });

  it("disables downloads when authorization is cleared and restores controls without refetching", async () => {
    const send = vi.fn(async () => ({ ok: true, resources }));
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    await panel.update(pageUrl, false);
    expect([...root.querySelectorAll<HTMLInputElement>("input")].every((input) => input.disabled)).toBe(true);
    expect(root.querySelector("[data-login]")).not.toBeNull();
    await panel.update(pageUrl, true);
    expect(root.querySelector("[data-login]")).toBeNull();
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.disabled).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale response after the page changes", async () => {
    let completeFirst!: (response: unknown) => void;
    const send = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { completeFirst = resolve; }))
      .mockResolvedValueOnce({ ok: true, title: "第二节课", resources: [] });
    panel = new ClassroomPanel(root, send);
    const first = panel.update(pageUrl, true);
    await panel.update(`${pageUrl}2`, true);
    completeFirst({ ok: true, title: "第一节课", resources });
    await first;
    expect(root.textContent).toContain("第二节课");
    expect(root.textContent).not.toContain("第一节课");
  });

  it("renders platform titles as text and avoids network calls on list pages", async () => {
    const send = vi.fn(async () => ({ ok: true, title: "<img src=x onerror=alert(1)>", resources }));
    panel = new ClassroomPanel(root, send);
    await panel.update("https://basic.smartedu.cn/syncClassroom", true);
    expect(send).not.toHaveBeenCalled();
    expect(root.textContent).toContain("打开一节课");
    await panel.update(pageUrl, true);
    expect(root.querySelector("img")).toBeNull();
  });

  it("sends the selected video quality and shows progress and cancellation controls", async () => {
    const job = { id: "video-job", resourceKey: "video:video", title: "视频", filename: "视频-360p.ts", status: "downloading", completed: 2, total: 8, bytes: 1048576, duration: 10, createdAt: 1, updatedAt: 1 };
    let started = false;
    const send = vi.fn(async (request: unknown) => {
      switch ((request as { type: string }).type) {
        case "getClassroomResources": return { ok: true, resources: [{ key: "video:video", title: "视频", category: "视频", format: "ts", videoQualities: ["1080p", "360p"] }] };
        case "downloadClassroomResources": started = true; return { ok: true, results: [{ contentId: "video:video", ok: true, videoJobId: "video-job" }] };
        case "getVideoJobs": return { ok: true, jobs: started ? [job] : [] };
        case "cancelVideoJob": job.status = "cancelled"; return { ok: true };
        default: throw new Error("Unexpected message");
      }
    });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    const quality = root.querySelector<HTMLSelectElement>("select")!;
    quality.value = "360p";
    quality.dispatchEvent(new Event("change"));
    root.querySelector<HTMLButtonElement>('[aria-label="下载 视频 TS"]')!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "downloadClassroomResources", videoQualities: { "video:video": "360p" } })));
    await vi.waitFor(() => expect(root.textContent).toContain("下载中 25%"));
    expect(root.querySelector<HTMLProgressElement>("progress")?.value).toBe(2);
    root.querySelector<HTMLButtonElement>('[aria-label="取消下载 视频"]')!.click();
    await vi.waitFor(() => expect(root.textContent).toContain("已取消"));
    expect(send).toHaveBeenCalledWith({ type: "cancelVideoJob", jobId: "video-job" });
  });

  it("downloads all available resources in one click when none are selected", async () => {
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getClassroomResources"
      ? { ok: true, resources } : { ok: true, results: [{ contentId: "one:0", ok: true }, { contentId: "two:0", ok: true }] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    const button = root.querySelector<HTMLButtonElement>("[data-download-selected]")!;
    expect(button.textContent).toBe("下载全部");
    button.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ resourceKeys: ["one:0", "two:0"] })));
    await vi.waitFor(() => expect(root.textContent).toContain("已提交下载"));
    expect(root.querySelector("[data-resource='one:0']")?.textContent).not.toContain("下载完成");
  });

  it("keeps resource context when signed out and routes the primary action to login", async () => {
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getClassroomResources"
      ? { ok: true, title: "我是中国人", resources } : { ok: true });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, false);
    expect(root.textContent).toContain("我是中国人");
    expect(root.querySelectorAll(".classroom-resource")).toHaveLength(3);
    const login = root.querySelector<HTMLButtonElement>("[data-login]")!;
    expect(login.disabled).toBe(false);
    login.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: "openLoginPage" }));
    expect(send.mock.calls.some(([request]) => (request as { type: string }).type === "downloadClassroomResources")).toBe(false);
  });

  it("retains valid selections and video quality through a metadata refresh", async () => {
    const video = { key: "v:video", title: "视频", category: "视频", format: "ts", videoQualities: ["1080p", "360p"] };
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getVideoJobs"
      ? { ok: true, jobs: [] } : { ok: true, resources: [video, ...resources] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    const quality = root.querySelector<HTMLSelectElement>("select")!;
    quality.value = "360p";
    quality.dispatchEvent(new Event("change"));
    root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.click();
    await panel.refresh();
    expect(root.querySelector<HTMLSelectElement>("select")!.value).toBe("360p");
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="one:0"]')!.checked).toBe(true);
  });

  it("shows only the latest matching video job and prevents duplicate queueing", async () => {
    const video = { key: "v:video", title: "当前视频", category: "视频", format: "ts", videoQualities: ["360p"] };
    const jobs = [
      { resourceKey: "other:video", title: "其他课程", status: "downloading", createdAt: 3 },
      { id: "latest", resourceKey: "v:video", title: "当前视频", status: "downloading", createdAt: 2, completed: 3, total: 10, bytes: 1000000 },
      { resourceKey: "v:video", title: "当前视频旧任务", status: "complete", createdAt: 1 }
    ];
    const send = vi.fn(async (request: unknown) => (request as { type: string }).type === "getVideoJobs"
      ? { ok: true, jobs } : { ok: true, resources: [video, ...resources] });
    panel = new ClassroomPanel(root, send);
    await panel.update(pageUrl, true);
    await vi.waitFor(() => expect(root.textContent).toContain("下载中 30%"));
    expect(root.textContent).not.toContain("其他课程");
    expect(root.querySelectorAll("progress:not([hidden])")).toHaveLength(1);
    expect(root.querySelector<HTMLInputElement>('[data-resource-key="v:video"]')!.disabled).toBe(true);
    root.querySelector<HTMLInputElement>("[data-select-all]")!.click();
    root.querySelector<HTMLButtonElement>("[data-download-selected]")!.click();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ resourceKeys: ["one:0", "two:0"] })));
  });
});
