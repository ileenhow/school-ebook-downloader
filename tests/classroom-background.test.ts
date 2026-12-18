import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import course from "./fixtures/classroom-course.json";
import type { ExtensionRequest, ExtensionResponse, DownloadResourcesResponse } from "../src/shared/messages";

const pageUrl = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=d90567b2-a8db-40a9-13c8-a7ad4f383e3c&classHourId=lesson_1";
let listener: (request: ExtensionRequest, sender: unknown, respond: (response: ExtensionResponse) => void) => boolean;
let credential: unknown;
const download = vi.fn();
const fetchMock = vi.fn();

beforeEach(async () => {
  vi.resetModules();
  download.mockReset().mockResolvedValue(1);
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => course });
  credential = { accessToken: "test-token", macKey: "test-key", clockDiff: 0 };
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("chrome", {
    runtime: { sendMessage: vi.fn().mockResolvedValue(undefined), onMessage: { addListener: (callback: typeof listener) => { listener = callback; } } },
    tabs: { query: async () => [] },
    downloads: { download, onChanged: { addListener: vi.fn() } },
    storage: { session: {
      get: async () => ({ smarteduCredential: credential }),
      remove: async (keys: string[]) => { if (keys.includes("smarteduCredential")) credential = undefined; }
    } }
  });
  await import("../src/background/index");
});

afterEach(() => vi.unstubAllGlobals());

function send(request: ExtensionRequest): Promise<ExtensionResponse> {
  return new Promise((resolve) => { expect(listener(request, {}, resolve)).toBe(true); });
}

const fileKeys = course.relations.national_course_resource.slice(1).map((resource) => `${resource.id}:1`);

describe("classroom background message flow", () => {
  it("lists resources without returning download URLs or starting downloads", async () => {
    const response = await send({ type: "getClassroomResources", pageUrl });
    expect(response.ok).toBe(true);
    expect(JSON.stringify(response)).not.toContain("downloadUrl");
    expect(JSON.stringify(response)).not.toContain(".m3u8");
    expect(JSON.stringify(response)).not.toContain("test-token");
    expect(download).not.toHaveBeenCalled();
  });

  it("deduplicates selections, signs each file URL and returns partial failures", async () => {
    download.mockRejectedValueOnce(new Error("磁盘不可写"));
    const response = await send({
      type: "downloadClassroomResources", pageUrl, jobId: "test",
      resourceKeys: [...fileKeys, fileKeys[0]]
    }) as DownloadResourcesResponse;
    expect(response.ok).toBe(true);
    expect(response.results).toHaveLength(4);
    expect(response.results?.filter((result) => result.ok)).toHaveLength(3);
    expect(response.results?.find((result) => !result.ok)?.error).toBe("磁盘不可写");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledTimes(4);
    for (const [options] of download.mock.calls) {
      expect(options.filename).toMatch(/\.pdf$/u);
      expect(options.headers[0]).toEqual({ name: "X-ND-AUTH", value: expect.stringContaining('MAC id="test-token"') });
    }
  });

  it("requires authorization before resolving selected files", async () => {
    credential = undefined;
    const response = await send({ type: "downloadClassroomResources", pageUrl, jobId: "test", resourceKeys: fileKeys });
    expect(response.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it.each([undefined, { accessToken: "expired", macKey: "key", clockDiff: 0, expiresAt: Date.now() - 1000 }])("blocks every download entry point without a current credential", async (value) => {
    credential = value;
    const requests: ExtensionRequest[] = [
      { type: "downloadCurrentPage", pageUrl: "https://basic.smartedu.cn/tchMaterial/detail?contentId=book" },
      { type: "downloadResource", contentId: "book", contentType: "assets_document" },
      { type: "downloadResources", jobId: "batch", resources: [{ contentId: "book", contentType: "assets_document" }] },
      { type: "downloadClassroomResources", pageUrl, jobId: "classroom", resourceKeys: [course.relations.national_course_resource[0].id + ":video", ...fileKeys] }
    ];
    for (const request of requests) expect(await send(request)).toEqual(expect.objectContaining({ ok: false, error: expect.stringContaining("登录") }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it("rejects a selected file no longer present in the metadata", async () => {
    const response = await send({ type: "downloadClassroomResources", pageUrl, jobId: "test", resourceKeys: ["unknown:0"] }) as DownloadResourcesResponse;
    expect(response.results?.[0]).toEqual(expect.objectContaining({ ok: false, error: expect.stringContaining("资源已更新") }));
    expect(download).not.toHaveBeenCalled();
  });

  it("never sends authorization to an untrusted resource URL", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({
      id: "bad", ti_items: [{ ti_is_source_file: true, ti_format: "pdf", ti_storage: "https://attacker.example/file.pdf" }]
    }) });
    const response = await send({ type: "downloadClassroomResources", pageUrl, jobId: "test", resourceKeys: ["bad:0"] });
    expect(response.ok).toBe(false);
    expect(download).not.toHaveBeenCalled();
  });
});
