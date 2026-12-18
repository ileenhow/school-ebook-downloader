import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { VideoJob } from "../src/shared/video-jobs";

const store: Record<string, unknown> = {};
const runtimeSend = vi.fn();
const nativeDownload = vi.fn();
let onChanged: (delta: chrome.downloads.DownloadDelta) => void;
let api: typeof import("../src/background/video-jobs");
const origin = "chrome-extension://test-extension/";
const sender = { id: "test-extension", url: origin + "offscreen.html" };
const playlist = "https://r1-ndr-private.ykt.cbern.com.cn/video.m3u8";
const invalidate = vi.fn();

beforeEach(async () => {
  vi.resetModules();
  for (const key of Object.keys(store)) delete store[key];
  store.smarteduCredential = { accessToken: "token", macKey: "mac", clockDiff: 0, expiresAt: Date.now() + 60_000 };
  runtimeSend.mockReset().mockResolvedValue({ ok: true });
  nativeDownload.mockReset().mockResolvedValue(88);
  invalidate.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test-extension", getURL: (path: string) => origin + path,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      getContexts: vi.fn(async () => [{}]), sendMessage: runtimeSend
    },
    downloads: {
      onChanged: { addListener: (callback: typeof onChanged) => { onChanged = callback; } },
      download: nativeDownload, search: vi.fn(async () => [{ state: "in_progress" }]), cancel: vi.fn(async () => undefined)
    },
    storage: { session: {
      get: async (keys: string | string[] | null) => keys === null ? { ...store }
        : Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, store[key]])),
      set: async (values: Record<string, unknown>) => { Object.assign(store, values); },
      remove: async (keys: string | string[]) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete store[key]; }
    } }
  });
  api = await import("../src/background/video-jobs");
});
afterEach(() => vi.unstubAllGlobals());

async function start(): Promise<VideoJob> { return api.startVideoJob("video:1", "课程", "课程-360p.ts", playlist); }

describe("persistent video jobs and authorization", () => {
  it("requires a current platform credential to queue and authorize every request and save the result", async () => {
    const job = await start();
    const request = { type: "authorizeVideoRequest" as const, jobId: job.id, url: playlist };
    expect((await api.handleVideoRequest(request, sender, invalidate)).authorization).toContain('MAC id="token"');
    store.smarteduCredential = { accessToken: "token", macKey: "mac", clockDiff: 0, expiresAt: Date.now() - 1 };
    await expect(api.handleVideoRequest(request, sender, invalidate)).rejects.toThrow("登录");
    await expect(start()).rejects.toThrow("登录");
    await expect(api.handleVideoRequest({ type: "saveVideoFile", jobId: job.id, blobUrl: `blob:${origin}file` }, sender, invalidate)).rejects.toThrow("登录");
    expect(nativeDownload).not.toHaveBeenCalled();
  });

  it("rejects page messages requesting signatures and untrusted key/segment URLs", async () => {
    const job = await start();
    const request = { type: "authorizeVideoRequest" as const, jobId: job.id, url: playlist };
    await expect(api.handleVideoRequest(request, { id: sender.id, url: "https://basic.smartedu.cn/syncClassroom" }, invalidate)).rejects.toThrow("已阻止");
    await expect(api.handleVideoRequest({ ...request, url: "https://evil.example/key" }, sender, invalidate)).rejects.toThrow("已阻止");
    await expect(api.handleVideoRequest({ type: "saveVideoFile", jobId: job.id, blobUrl: "blob:https://evil.example/file" }, sender, invalidate)).rejects.toThrow("地址无效");
    expect(nativeDownload).not.toHaveBeenCalled();
  });

  it("checks login for the official independent key service without forwarding account MAC credentials", async () => {
    const job = await start();
    const request = { type: "authorizeVideoRequest" as const, jobId: job.id, url: "https://ndvideo-key.ykt.eduyun.cn/v1/resource_keys/key-123/signs" };
    expect(await api.handleVideoRequest(request, sender, invalidate)).toEqual({ ok: true });
    for (const url of [request.url.replace("https:", "http:"), request.url.replace("eduyun.cn/", "eduyun.cn.evil.example/"), "https://ndvideo-key.ykt.eduyun.cn/other"]) {
      await expect(api.handleVideoRequest({ ...request, url }, sender, invalidate)).rejects.toThrow("已阻止");
    }
    delete store.smarteduCredential;
    await expect(api.handleVideoRequest(request, sender, invalidate)).rejects.toThrow("登录");
  });

  it("persists progress, completes only after native download completes, and releases temporary files", async () => {
    const job = await start();
    await api.handleVideoRequest({ type: "videoProgress", jobId: job.id, progress: { completed: 2, total: 2, bytes: 1234, duration: 6 } }, sender, invalidate);
    await api.handleVideoRequest({ type: "saveVideoFile", jobId: job.id, blobUrl: `blob:${origin}file` }, sender, invalidate);
    expect((store["videoJob:" + job.id] as VideoJob).status).toBe("saving");
    expect(nativeDownload).toHaveBeenCalledWith(expect.objectContaining({ filename: "课程-360p.ts" }));
    onChanged({ id: 88, state: { current: "complete" } });
    await vi.waitFor(() => expect((store["videoJob:" + job.id] as VideoJob).status).toBe("complete"));
    expect(runtimeSend).toHaveBeenCalledWith({ target: "videoOffscreen", type: "releaseVideo", jobId: job.id });
    expect((await api.handleVideoRequest({ type: "getVideoJobs" }, {}, invalidate)).jobs?.[0].bytes).toBe(1234);
  });

  it("cancels queued/active jobs and refuses subsequent signatures or saves", async () => {
    const job = await start();
    await api.cancelAllVideoJobs();
    expect((store["videoJob:" + job.id] as VideoJob).status).toBe("cancelled");
    expect(runtimeSend).toHaveBeenCalledWith({ target: "videoOffscreen", type: "cancelVideo", jobId: job.id });
    await expect(api.handleVideoRequest({ type: "authorizeVideoRequest", jobId: job.id, url: playlist }, sender, invalidate)).rejects.toThrow("取消");
    expect(nativeDownload).not.toHaveBeenCalled();
  });

  it("invalidates authorization on server rejection and recovers jobs whose offscreen context was lost", async () => {
    const job = await start();
    await api.handleVideoRequest({ type: "videoFailed", jobId: job.id, error: "登录失效", authExpired: true }, sender, invalidate);
    expect(invalidate).toHaveBeenCalledOnce();
    expect((store["videoJob:" + job.id] as VideoJob).status).toBe("failed");
    const next = await start();
    vi.mocked(chrome.runtime.getContexts).mockResolvedValue([]);
    const reply = await api.handleVideoRequest({ type: "getVideoJobs" }, {}, invalidate);
    expect(reply.jobs?.find((job) => job.id === next.id)).toEqual(expect.objectContaining({ status: "failed", error: expect.stringContaining("中断") }));
  });

  it("preserves a native save in progress even if its offscreen context has disappeared", async () => {
    const job = await start();
    await api.handleVideoRequest({ type: "saveVideoFile", jobId: job.id, blobUrl: `blob:${origin}file` }, sender, invalidate);
    vi.mocked(chrome.runtime.getContexts).mockResolvedValue([]);
    expect((await api.handleVideoRequest({ type: "getVideoJobs" }, {}, invalidate)).jobs?.[0].status).toBe("saving");
    vi.mocked(chrome.downloads.search).mockResolvedValue([{ state: "complete" }] as chrome.downloads.DownloadItem[]);
    expect((await api.handleVideoRequest({ type: "getVideoJobs" }, {}, invalidate)).jobs?.[0].status).toBe("complete");
  });
});
