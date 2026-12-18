import { transferHlsVideo, VideoHttpError } from "../shared/video";
import type { OffscreenRequest, VideoReply, VideoRequest } from "../shared/video-jobs";

type Task = { id: string; url: string; stop: AbortController };
const tasks = new Map<string, Task>();
const files = new Map<string, string>();
const queue: Task[] = [];
let running = false;

async function send(request: VideoRequest): Promise<VideoReply> {
  const reply = await chrome.runtime.sendMessage(request) as VideoReply;
  if (!reply?.ok) throw new Error(reply?.error || "视频任务已中断。");
  return reply;
}

async function release(id: string): Promise<void> {
  const url = files.get(id);
  if (url) URL.revokeObjectURL(url);
  files.delete(id);
  const directory = await navigator.storage.getDirectory();
  await directory.removeEntry(`smartedu-video-${id}.ts`).catch(() => undefined);
}

async function run(task: Task): Promise<void> {
  const directory = await navigator.storage.getDirectory();
  const file = await directory.getFileHandle(`smartedu-video-${task.id}.ts`, { create: true });
  const writer = await file.createWritable();
  let closed = false;
  try {
    await transferHlsVideo(task.url, {
      signal: task.stop.signal,
      fetch: async (url, signal) => {
        const { authorization } = await send({ type: "authorizeVideoRequest", jobId: task.id, url });
        signal.throwIfAborted();
        return await fetch(url, { headers: authorization ? { "X-ND-AUTH": authorization } : {}, credentials: "omit", redirect: "error", signal });
      },
      write: async (data) => { await writer.write(new Uint8Array(data)); },
      onProgress: async (progress) => { await send({ type: "videoProgress", jobId: task.id, progress }); }
    });
    task.stop.signal.throwIfAborted();
    await writer.close();
    closed = true;
    const video = await file.getFile();
    // OPFS files have an empty MIME type; Chrome otherwise rewrites .ts to .txt.
    const blobUrl = URL.createObjectURL(video.slice(0, video.size, "video/mp2t"));
    files.set(task.id, blobUrl);
    await send({ type: "saveVideoFile", jobId: task.id, blobUrl });
  } catch (error) {
    if (!closed) await writer.abort().catch(() => undefined);
    await release(task.id);
    if (!task.stop.signal.aborted) {
      await send({
        type: "videoFailed", jobId: task.id,
        error: error instanceof Error ? error.message : String(error),
        authExpired: error instanceof VideoHttpError && [401, 403].includes(error.status)
      }).catch(() => undefined);
    }
  }
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await ready;
    while (queue.length) {
      const task = queue.shift()!;
      if (!task.stop.signal.aborted) {
        try { await run(task); }
        catch (error) {
          await release(task.id).catch(() => undefined);
          await send({ type: "videoFailed", jobId: task.id, error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
        }
      }
      tasks.delete(task.id);
    }
  } finally { running = false; }
}

chrome.runtime.onMessage.addListener((request: OffscreenRequest, sender, respond) => {
  if (request?.target !== "videoOffscreen" || sender.id !== chrome.runtime.id) return false;
  void (async () => {
    try {
      if (request.type === "runVideo") {
        if (!tasks.has(request.jobId)) {
          const task = { id: request.jobId, url: request.playlistUrl, stop: new AbortController() };
          tasks.set(task.id, task);
          queue.push(task);
          void drain();
        }
      } else {
        if (request.type === "cancelVideo") tasks.get(request.jobId)?.stop.abort();
        // A running task removes its temporary file after aborting its writer.
        if (request.type === "releaseVideo" || !tasks.has(request.jobId)) await release(request.jobId);
      }
      respond({ ok: true });
    } catch (error) { respond({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
  })();
  return true;
});

// Offscreen contexts do not survive a browser restart. Remove their abandoned temporary files.
const ready = (async () => {
  const directory = await navigator.storage.getDirectory();
  const entries = directory as FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };
  for await (const name of entries.keys()) {
    if (/^smartedu-video-[\da-f-]{36}\.ts$/u.test(name)) await directory.removeEntry(name).catch(() => undefined);
  }
})().catch(console.error);
