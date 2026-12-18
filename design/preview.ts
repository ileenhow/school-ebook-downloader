// Local UI fixture: never included in the extension build and never downloads platform files.
import type { ClassroomResource } from "../src/shared/classroom";
import type { VideoJob } from "../src/shared/video-jobs";

const mode = new URL(location.href).searchParams.get("mode") || "ready";
let signedIn = mode !== "locked";
const onChanged = new Set<(changes: object, area: string) => void>();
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
  runtime: {
    getManifest: () => ({ version: "0.4.0" }),
    onMessage: { addListener: () => undefined, removeListener: () => undefined },
    sendMessage: async (request: { type: string; contentId?: string; materialId?: string; pageUrl?: string; resourceKeys?: string[]; videoQualities?: Record<string, string> }) => {
      switch (request.type) {
        case "getTokenStatus": return { ok: true, hasToken: signedIn };
        case "getClassroomResources": return { ok: true, title: request.pageUrl?.includes("old-course") ? "天地人" : "我是中国人", resources };
        case "getBookClassroomEditions": return { ok: true, editions: request.contentId === "book-2" ? [] : [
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
            if (mode === "failure" && key === "design:0") return { contentId: key, ok: false, error: "资源暂时不可用，请重试" };
            if (key === "video:video") {
              jobs.splice(0, jobs.length, job());
              return { contentId: key, ok: true, videoJobId: jobs[0].id };
            }
            return { contentId: key, ok: true, downloadId: 1 };
          }) };
        }
        case "getCatalog": return { ok: true, fromCache: true, updatedAt: new Date().toISOString(), books: [
          { contentId: "book-1", contentType: "assets_document", title: "语文 一年级 上册", stage: "小学", grade: "一年级", subject: "语文", publisher: "人民教育出版社", volume: "上册" },
          { contentId: "book-2", contentType: "assets_document", title: "语文 一年级 下册", stage: "小学", grade: "一年级", subject: "语文", publisher: "人民教育出版社", volume: "下册" }
        ] };
        case "openLoginPage":
          signedIn = true;
          onChanged.forEach((listener) => listener({ smarteduCredential: { newValue: true } }, "session"));
          return { ok: true };
        case "clearToken":
          signedIn = false;
          onChanged.forEach((listener) => listener({ smarteduCredential: { newValue: undefined } }, "session"));
          return { ok: true };
        default: return { ok: true };
      }
    }
  },
  tabs: { query: async () => [{ id: 1, url: pageUrl }], create: async () => undefined },
  storage: { onChanged: { addListener: (listener: (changes: object, area: string) => void) => onChanged.add(listener) } }
} });

if (mode === "floating") {
  document.body.style.cssText = "margin:0;min-height:100vh;background:#f4f5f1;color:#405045;font:14px system-ui";
  document.getElementById("app")!.innerHTML = '<div style="padding:48px"><p style="color:#829080;font-size:12px">本地交互预览 · 示例数据</p><h1 style="font-size:28px;margin:28px 0 12px">我是中国人</h1><p>小学 · 一年级 · 语文 · 第一课时</p><div style="height:340px;max-width:720px;margin-top:28px;border:1px solid #e2e7dc;border-radius:12px;background:white;display:grid;place-items:center;color:#99a38e">课程页面</div></div>';
  const { ClassroomPageController } = await import("../src/content/classroom-page");
  const controller = new ClassroomPageController(document, (message) => chrome.runtime.sendMessage(message));
  await controller.update(pageUrl, signedIn);
} else {
  await import("../src/popup/main");
  // Preview resources through the same textbook more entry as the real popup.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (!["textbooks", "locked"].includes(mode)) {
    const stage = document.querySelector<HTMLSelectElement>('[data-filter="stage"]');
    if (stage) { stage.value = "小学"; stage.dispatchEvent(new Event("change", { bubbles: true })); }
    document.querySelector<HTMLButtonElement>(".book-more")?.click();
  }
}

const tools = document.createElement("aside");
tools.style.cssText = "position:fixed;top:28px;left:calc(max(460px, 100vw - 320px) + 40px);width:230px;color:#637165;font:13px/1.7 system-ui";
const previewStyle = document.createElement("style");
previewStyle.textContent = "body.has-book-classroom > aside { left: 820px !important; }";
document.head.append(previewStyle);
tools.innerHTML = '<strong style="color:#284636;font-size:18px">UI 与交互预览</strong><p style="margin:10px 0 18px">示例资源，仅演示操作状态，不会下载平台文件。</p><nav style="display:grid;gap:10px">' +
  [["ready", "资源选择"], ["progress", "下载中与取消"], ["locked", "未登录"], ["failure", "失败重试"], ["textbooks", "教材筛选"], ["floating", "页面浮窗"]]
    .map(([state, label]) => `<a style="color:${mode === state ? "#216b5b" : "#7b877d"};text-decoration:none" href="./preview.html?mode=${state}">${label}</a>`).join("") + '</nav>';
document.body.append(tools);
