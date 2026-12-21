// Local UI fixture: never included in the extension build and never downloads platform files.
import manifest from "../public/manifest.json";
import { catalogOptions } from "../src/shared/catalog";
import type { ClassroomResource } from "../src/shared/classroom";
import type { VideoJob } from "../src/shared/video-jobs";

const mode = new URL(location.href).searchParams.get("mode") || "ready";
let signedIn = mode !== "locked";
let simulateFailure = mode === "failure";
type Listener = (event: { type: string; hasToken: boolean }) => void;
const listeners = new Set<Listener>();
const subjects = [
  ["语文", "人民教育出版社"], ["数学", "北京师范大学出版社"], ["英语", "外语教学与研究出版社"],
  ["科学", "教育科学出版社"], ["道德与法治", "人民教育出版社"], ["音乐", "人民音乐出版社"]
];
const books = ["一", "二", "三", "四", "五", "六", "七", "八", "九"].flatMap((n, i) =>
  ["上册", "下册"].flatMap((volume) => subjects.map(([subject, publisher]) => ({
    contentId: [subject, n, volume].join("-"), contentType: "assets_document",
    title: `${subject} ${n}年级 ${volume}`, grade: `${n}年级`, stage: i < 6 ? "小学" : "初中", subject, publisher, volume
  })))
);
const resources: ClassroomResource[] = [
  { key: "video:video", title: "第一课时 · 视频课程", category: "视频课程", format: "ts", videoQualities: ["1080p", "720p", "480p", "360p"] },
  { key: "courseware:0", title: "第一课时 · 课件", category: "课件", format: "pdf", size: 4818618 },
  { key: "design:0", title: "第一课时 · 教学设计", category: "教学设计", format: "pdf", size: 93719 },
  { key: "task:0", title: "第一课时 · 学习任务单", category: "学习任务单", format: "pdf", size: 67053 },
  { key: "exercise:0", title: "第一课时 · 课后练习", category: "课后练习", format: "pdf", size: 57890 }
];
if (mode === "multi-hour") resources.push(...resources.map((resource) => ({
  ...resource, key: `second-${resource.key}`, title: resource.title.replace("第一课时", "第二课时")
})));
const pageUrl = mode === "empty" ? "https://basic.smartedu.cn/syncClassroom" : mode === "textbooks"
  ? "https://basic.smartedu.cn/tchMaterial" : "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=preview&classHourId=lesson_1";
const jobs: VideoJob[] = [];
function job(): VideoJob {
  return { id: "preview-job", resourceKey: "video:video", title: "第一课时 · 视频课程", filename: "我是中国人-第一课时-视频课程-1080p.ts", status: "downloading", createdAt: Date.now(), updatedAt: Date.now(), completed: 29, total: 70, bytes: 10485760, duration: 290 };
}
if (mode === "progress") jobs.push(job());

Object.defineProperty(globalThis, "chrome", { configurable: true, value: {
  storage: { local: {
    get: async () => ({}), set: async () => {}, remove: async () => {},
    onChanged: { addListener: () => {} }
  } },
  runtime: {
    getManifest: () => manifest,
    onMessage: { addListener: (fn: Listener) => listeners.add(fn), removeListener: (fn: Listener) => listeners.delete(fn) },
    sendMessage: async (request: { type: string; contentId?: string; resources?: { contentId: string }[]; materialId?: string; pageUrl?: string; resourceKeys?: string[]; videoQualities?: Record<string, string> }) => {
      switch (request.type) {
        case "getTokenStatus": return { ok: true, hasToken: signedIn };
        case "getClassroomResources": return { ok: true, title: request.pageUrl?.includes("old-course") ? "天地人" : "我是中国人", resources };
        case "getBookClassroomEditions": return { ok: true, editions: request.contentId !== books[0].contentId ? [] : [
          { id: "new-material", title: "新教材-小学语文统编版一年级上册", edition: "new" },
          { id: "old-material", title: "小学语文统编版一年级上册", edition: "old" }
        ] };
        case "getClassroomContents": {
          const old = request.materialId === "old-material";
          return { ok: true, contents: {
            chapters: [{ id: "unit", title: old ? "第一单元·识字" : "我上学了", children: [{ id: "chapter", title: old ? "天地人" : "我是中国人", children: [] }] }],
            courses: [{ id: old ? "old-course" : "new-course", title: old ? "天地人" : "我是中国人", kind: "课程包", chapterIds: ["unit", "chapter"], pageUrl: `https://basic.smartedu.cn/syncClassroom/classActivity?activityId=${old ? "old-course" : "new-course"}` }]
          } };
        }
        case "getVideoJobs": return { ok: true, jobs };
        case "cancelVideoJob": jobs.forEach((job) => { job.status = "cancelled"; }); return { ok: true };
        case "downloadClassroomResources": {
          if (!signedIn) return { ok: false, error: "请先登录智慧教育平台。" };
          return { ok: true, results: (request.resourceKeys ?? []).map((key) => {
            if (simulateFailure && key === "design:0") {
              simulateFailure = false;
              return { contentId: key, ok: false, error: "资源暂时不可用，请重试" };
            }
            if (key === "video:video") {
              jobs.splice(0, jobs.length, job());
              return { contentId: key, ok: true, videoJobId: jobs[0].id };
            }
            return { contentId: key, ok: true, downloadId: 1 };
          }) };
        }
        case "getCatalogOptions": return { ok: true, options: catalogOptions(books) };
        case "getCatalog": return { ok: true, fromCache: true, updatedAt: new Date().toISOString(), books };
        case "downloadResources":
          return { ok: true, results: request.resources?.map(({ contentId }) => ({ contentId, ok: true })) };
        case "openLoginPage":
        case "clearToken":
          signedIn = request.type === "openLoginPage";
          listeners.forEach((listener) => listener({ type: "tokenStatusChanged", hasToken: signedIn }));
          return { ok: true, loginPageOpened: false };
        default: return { ok: true };
      }
    }
  },
  tabs: { query: async () => [{ id: 1, url: pageUrl }], create: async () => undefined }
} });

if (mode === "floating") {
  document.body.style.cssText = "margin:0;min-height:100vh;background:#f0f4fb;color:#252f43;font:14px system-ui";
  document.getElementById("app")!.innerHTML = '<div style="padding:48px"><p style="color:#616e83;font-size:12px">本地交互预览 · 示例数据</p><h1 style="font-size:28px;margin:28px 0 12px">我是中国人</h1><p>小学 · 一年级 · 语文 · 第一课时</p><div style="height:340px;max-width:720px;margin-top:28px;border:1px solid #dbe3f0;border-radius:12px;background:white;display:grid;place-items:center;color:#8799b3">课程页面</div></div>';
  const { ClassroomPageController } = await import("../src/content/classroom-page");
  const controller = new ClassroomPageController(document, (message) => chrome.runtime.sendMessage(message));
  await controller.update(pageUrl, signedIn);
} else {
  document.body.classList.add("preview");
  await import("../src/popup/main");
  // Open the sample textbook using the real classroom entry.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (mode === "support") {
    document.querySelector<HTMLElement>(".support summary")?.click();
  } else if (!["guide", "locked"].includes(mode)) {
    const stage = document.querySelector<HTMLSelectElement>('[data-filter="stage"]');
    if (stage) { stage.value = "小学"; stage.dispatchEvent(new Event("change", { bubbles: true })); }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (mode !== "textbooks") document.querySelector<HTMLButtonElement>(".book-more")?.click();
    document.querySelector<HTMLButtonElement>(".book-classroom-head button")?.blur();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (mode === "ready") {
      document.querySelector<HTMLInputElement>(".book-checkbox")?.click();
      document.querySelector<HTMLInputElement>('[data-resource-key="video:video"]')?.click();
      document.querySelector<HTMLInputElement>('[data-resource-key="courseware:0"]')?.click();
    }
  }
}

const nav = document.querySelector(".preview-tools nav")!;
for (const [state, label] of [
  ["guide", "查找教材"], ["textbooks", "教材列表"], ["ready", "同步课堂"], ["multi-hour", "多课时"], ["progress", "下载进度"],
  ["failure", "失败重试"], ["locked", "未登录"], ["support", "联系与支持"], ["floating", "网页浮窗"]
]) {
  const link = document.createElement("a");
  link.href = `./preview.html?mode=${state}`;
  link.textContent = label;
  if (state === mode) link.setAttribute("aria-current", "page");
  nav.append(link);
}
if (mode === "failure") document.querySelector<HTMLButtonElement>("[data-download-selected]")?.click();
