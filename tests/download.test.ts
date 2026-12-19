import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DownloadResourcesResponse, ExtensionRequest } from "../src/shared/messages";
import { loadExtension } from "./extension";

const book = { contentId: "book", contentType: "assets_document" };
const detail = "https://basic.smartedu.cn/tchMaterial/detail?contentId=book";
const course = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=lesson";
const base = "https://r1-ndr-private.ykt.cbern.com.cn";
const pdf = { ti_is_source_file: true, ti_format: "pdf", ti_storage: base + "/book.pdf" };
const credential = { accessToken: "token", macKey: "key", clockDiff: 0 };
const classroom = {
  type: "downloadClassroomResources", pageUrl: course, jobId: "lesson", resourceKeys: ["video:video"]
} satisfies ExtensionRequest;
let app: Awaited<ReturnType<typeof loadExtension>>;

beforeEach(async () => {
  app = await loadExtension();
  app.session.smarteduCredential = credential;
});
afterEach(() => vi.unstubAllGlobals());

it.each(["missing", "expired"])("blocks all download entry points when login is %s", async status => {
  app.session.smarteduCredential = status === "missing" ? undefined : { ...credential, expiresAt: Date.now() - 1 };
  const requests: ExtensionRequest[] = [
    { type: "downloadCurrentPage", pageUrl: detail },
    { type: "downloadResource", ...book },
    { type: "downloadResources", jobId: "batch", resources: [book] },
    classroom
  ];
  for (const request of requests) {
    expect(await app.request(request)).toMatchObject({ ok: false, error: expect.stringContaining("登录") });
  }
  expect(app.fetch).not.toHaveBeenCalled();
  expect(app.download).not.toHaveBeenCalled();
});

it("downloads a signed textbook PDF from its detail page", async () => {
  app.fetch.mockResolvedValue(Response.json({ title: "数学", ti_items: [pdf] }));
  const result = await app.request({ type: "downloadCurrentPage", pageUrl: detail });
  expect(result).toMatchObject({ ok: true, downloadId: 42 });
  expect(app.download).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    url: pdf.ti_storage, filename: "数学.pdf",
    headers: [{ name: "X-ND-AUTH", value: expect.stringContaining('MAC id="token"') }]
  }));
});

it("deduplicates a batch and downloads the valid book even when another URL is untrusted", async () => {
  app.fetch.mockImplementation(async url => Response.json({
    ti_items: [String(url).endsWith("/bad.json") ? { ...pdf, ti_storage: "https://evil.example/file.pdf" } : pdf]
  }));
  const result = await app.request({
    type: "downloadResources", jobId: "batch", resources: [{ ...book, contentId: "bad" }, book, book]
  });
  expect(result).toMatchObject({ results: [{ contentId: "bad", ok: false }, { contentId: "book", ok: true }] });
  expect(app.download).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: pdf.ti_storage }));
});

it("stops a download if authorization is cleared while resolving metadata", async () => {
  app.fetch.mockImplementation(async () => {
    await app.request({ type: "clearToken" });
    return Response.json({ ti_items: [pdf] });
  });
  expect(await app.request({ type: "downloadResource", ...book })).toMatchObject({ ok: false });
  expect(app.fetch).toHaveBeenCalledOnce();
  expect(app.download).not.toHaveBeenCalled();
});

async function startLessonVideo(resourceKeys = classroom.resourceKeys) {
  app.fetch.mockResolvedValue(Response.json({
    title: "课程", relations: { national_course_resource: [
      { id: "slides", title: "课件", ti_items: [pdf] },
      { id: "video", title: "视频", ti_items: [
        { ti_format: "m3u8", ti_storage: base + "/1920x1080.m3u8" },
        { ti_format: "m3u8", ti_storage: base + "/640x360.m3u8" }
      ] }
    ] }
  }));
  const { results } = await app.request({
    ...classroom, resourceKeys, videoQualities: { "video:video": "360p" }
  }) as DownloadResourcesResponse;
  const jobId = results?.find(result => result.contentId === "video:video")?.videoJobId;
  if (!jobId) throw new Error("Expected the requested lesson video to be queued");
  return jobId;
}

it("saves the course PDF and the selected video quality, then releases the temporary file", async () => {
  const jobId = await startLessonVideo(["slides:0", "video:video"]);
  expect(app.download).toHaveBeenCalledWith(expect.objectContaining({ filename: "课程-课件.pdf", url: pdf.ti_storage }));
  expect(app.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    type: "runVideo", jobId, playlistUrl: base + "/640x360.m3u8"
  }));
  const blobUrl = "blob:chrome-extension://test/video";
  expect(await app.request({ type: "saveVideoFile", jobId, blobUrl }, app.offscreen)).toMatchObject({ ok: true });
  expect(app.download).toHaveBeenCalledWith(expect.objectContaining({ filename: "课程-视频-360p.ts", url: blobUrl }));
  app.onChanged({ id: 42, state: { current: "complete" } });
  await vi.waitFor(() => expect(app.sendMessage).toHaveBeenCalledWith({ target: "videoOffscreen", type: "releaseVideo", jobId }));
});

it("restricts video authorization to the extension and keeps credentials off the separate key service", async () => {
  const jobId = await startLessonVideo();
  const request = { type: "authorizeVideoRequest", jobId, url: base + "/video.ts" } as const;
  expect(await app.request(request, app.offscreen)).toMatchObject({ authorization: expect.stringContaining('MAC id="token"') });
  expect(await app.request(request, { id: app.offscreen.id, url: course })).toMatchObject({ ok: false });
  expect(await app.request({ ...request, url: "https://evil.example/video.ts" }, app.offscreen)).toMatchObject({ ok: false });
  const key = { ...request, url: "https://ndvideo-key.ykt.eduyun.cn/v1/resource_keys/course/signs" };
  expect(await app.request(key, app.offscreen)).toEqual({ ok: true });
});

it("blocks further video requests and saving if login expires after queueing", async () => {
  const jobId = await startLessonVideo();
  app.session.smarteduCredential = { ...credential, expiresAt: Date.now() - 1 };
  const url = base + "/video.ts";
  const blobUrl = "blob:chrome-extension://test/video";
  expect(await app.request({ type: "authorizeVideoRequest", jobId, url }, app.offscreen)).toMatchObject({ ok: false });
  expect(await app.request({ type: "saveVideoFile", jobId, blobUrl }, app.offscreen)).toMatchObject({ ok: false });
  expect(app.download).not.toHaveBeenCalled();
});

it("invalidates the session when the video server rejects authorization", async () => {
  const jobId = await startLessonVideo();
  await app.request({ type: "videoFailed", jobId, error: "HTTP 403", authExpired: true }, app.offscreen);
  expect(app.session.smarteduCredential).toBeUndefined();
  expect(app.session["videoJob:" + jobId]).toMatchObject({ status: "failed" });
});
