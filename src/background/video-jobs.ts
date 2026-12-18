import { createSmartEduAuthorization } from "../shared/mac-auth";
import { requireCredential } from "../shared/storage";
import { requireTrustedDownloadUrl } from "../shared/smartedu";
import { isPlatformVideoKeyUrl, requireTrustedVideoRequestUrl } from "../shared/video-url";
import { isActiveVideoJob, type VideoJob, type VideoReply, type VideoRequest, type OffscreenRequest } from "../shared/video-jobs";

const PREFIX = "videoJob:";
const OFFSCREEN_PATH = "offscreen.html";
// Locks coordinate concurrent events; all job data lives in session storage.
let creating: Promise<void> | undefined;
let changing = Promise.resolve();

async function change<T>(action: () => Promise<T>): Promise<T> {
  const previous = changing;
  let unlock!: () => void;
  changing = new Promise((resolve) => { unlock = resolve; });
  await previous;
  try { return await action(); } finally { unlock(); }
}

async function jobs(): Promise<VideoJob[]> {
  const values = await chrome.storage.session.get(null);
  return Object.entries(values).filter(([key]) => key.startsWith(PREFIX))
    .map(([, value]) => value as VideoJob).sort((a, b) => b.createdAt - a.createdAt);
}

async function readJob(id: string): Promise<VideoJob> {
  if (!/^[\da-f-]{36}$/u.test(id)) throw new Error("视频任务编号无效。");
  const value = (await chrome.storage.session.get(PREFIX + id))[PREFIX + id] as VideoJob | undefined;
  if (!value) throw new Error("视频任务已结束或不存在。");
  return value;
}

async function update(id: string, patch: Partial<VideoJob>): Promise<void> {
  await change(async () => {
    const job = await readJob(id);
    if (!isActiveVideoJob(job)) return;
    await chrome.storage.session.set({ [PREFIX + id]: { ...job, ...patch, updatedAt: Date.now() } });
  });
}

async function hasOffscreen(): Promise<boolean> {
  return (await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
  })).length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!creating) creating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: "下载课程视频分片，在本地临时文件中合并后保存视频。"
  });
  try { await creating; } finally { creating = undefined; }
}

async function offscreen(message: OffscreenRequest): Promise<void> {
  const response = await chrome.runtime.sendMessage(message) as VideoReply;
  if (!response?.ok) throw new Error(response?.error || "视频处理页面未就绪，请重试。");
}

export async function startVideoJob(resourceKey: string, title: string, filename: string, url: string): Promise<VideoJob> {
  await requireCredential();
  requireTrustedDownloadUrl(url);
  if (!await hasOffscreen()) await recoverInterruptedJobs();
  await ensureOffscreen();
  await requireCredential();
  const job = await change(async () => {
    const existing = await jobs();
    if (existing.filter(isActiveVideoJob).length >= 8) throw new Error("最多同时排队 8 个视频，请等待当前任务完成。");
    if (existing.some((job) => isActiveVideoJob(job) && job.resourceKey === resourceKey && job.filename === filename)) {
      throw new Error("该视频已在下载队列中。");
    }
    await chrome.storage.session.remove(existing.filter((job) => !isActiveVideoJob(job)).slice(9).map((job) => PREFIX + job.id));
    const next: VideoJob = {
      id: crypto.randomUUID(), resourceKey, title, filename, status: "queued",
      completed: 0, total: 0, bytes: 0, duration: 0, createdAt: Date.now(), updatedAt: Date.now()
    };
    await chrome.storage.session.set({ [PREFIX + next.id]: next });
    return next;
  });
  try { await offscreen({ target: "videoOffscreen", type: "runVideo", jobId: job.id, playlistUrl: url }); }
  catch (error) {
    await update(job.id, { status: "failed", error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  return job;
}

async function cancelJob(job: VideoJob): Promise<void> {
  if (!isActiveVideoJob(job)) return;
  await update(job.id, { status: "cancelled" });
  if (job.downloadId !== undefined) await chrome.downloads.cancel(job.downloadId).catch(() => undefined);
  if (await hasOffscreen()) await offscreen({ target: "videoOffscreen", type: "cancelVideo", jobId: job.id }).catch(() => undefined);
}

export async function cancelAllVideoJobs(): Promise<void> {
  for (const job of await jobs()) await cancelJob(job);
}

export function isVideoRequest(request: { type?: string }): request is VideoRequest {
  return ["getVideoJobs", "cancelVideoJob", "authorizeVideoRequest", "videoProgress", "videoFailed", "saveVideoFile"].includes(request?.type || "");
}

async function recoverInterruptedJobs(): Promise<void> {
  for (const job of (await jobs()).filter(isActiveVideoJob)) {
    if (job.status === "saving" && job.downloadId !== undefined) {
      const [item] = await chrome.downloads.search({ id: job.downloadId });
      if (item?.state === "in_progress") continue;
      if (item) {
        await finishDownload(job.downloadId, item.state === "complete", item.error);
        continue;
      }
    }
    await update(job.id, { status: "failed", error: "视频处理已中断，请重新下载。" });
  }
}

export async function handleVideoRequest(request: VideoRequest, sender: chrome.runtime.MessageSender, invalidateAuth: () => Promise<void>): Promise<VideoReply> {
  if (request.type === "getVideoJobs") {
    const current = await jobs();
    if (current.some(isActiveVideoJob) && !await hasOffscreen()) {
      await recoverInterruptedJobs();
      return { ok: true, jobs: await jobs() };
    }
    return { ok: true, jobs: current };
  }
  if (request.type === "cancelVideoJob") {
    await cancelJob(await readJob(request.jobId));
    return { ok: true };
  }
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL(OFFSCREEN_PATH)) {
    throw new Error("已阻止非视频处理页面的内部请求。");
  }
  const job = await readJob(request.jobId);
  if (!isActiveVideoJob(job)) throw new Error("视频任务已取消或结束。");
  switch (request.type) {
    case "authorizeVideoRequest": {
      const credential = await requireCredential();
      const url = requireTrustedVideoRequestUrl(request.url);
      if (isPlatformVideoKeyUrl(url)) return { ok: true };
      return { ok: true, authorization: await createSmartEduAuthorization(url, credential) };
    }
    case "videoProgress": {
      const { completed, total, bytes, duration } = request.progress;
      if (![completed, total, bytes, duration].every((value) => Number.isFinite(value) && value >= 0) || completed > total) throw new Error("视频进度无效。");
      await update(job.id, { completed, total, bytes, duration, status: "downloading" });
      return { ok: true };
    }
    case "videoFailed":
      await update(job.id, { status: "failed", error: String(request.error).slice(0, 500) });
      if (request.authExpired) await invalidateAuth();
      return { ok: true };
    case "saveVideoFile": {
      await requireCredential();
      if (!request.blobUrl.startsWith(`blob:${chrome.runtime.getURL("")}`)) throw new Error("视频临时文件地址无效。");
      await update(job.id, { status: "saving" });
      const downloadId = await chrome.downloads.download({ url: request.blobUrl, filename: job.filename, conflictAction: "uniquify", saveAs: false });
      // A cancellation may have raced with the native download request.
      if (!isActiveVideoJob(await readJob(job.id))) {
        await chrome.downloads.cancel(downloadId).catch(() => undefined);
        throw new Error("视频任务已取消。");
      }
      await update(job.id, { downloadId });
      const [item] = await chrome.downloads.search({ id: downloadId });
      if (item?.state !== "in_progress") await finishDownload(downloadId, item?.state === "complete", item?.error);
      return { ok: true };
    }
  }
}

async function finishDownload(downloadId: number, complete: boolean, error?: string): Promise<void> {
  const job = (await jobs()).find((job) => job.downloadId === downloadId && isActiveVideoJob(job));
  if (!job) return;
  await update(job.id, { status: complete ? "complete" : "failed", error: complete ? undefined : `保存视频失败：${error || "下载中断"}` });
  if (await hasOffscreen()) await offscreen({ target: "videoOffscreen", type: "releaseVideo", jobId: job.id }).catch(() => undefined);
}

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
    void finishDownload(delta.id, delta.state.current === "complete", delta.error?.current).catch(console.error);
  }
});
