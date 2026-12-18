import { afterEach, describe, expect, it, vi } from "vitest";
import course from "./fixtures/classroom-course.json";
import { fetchClassroomResources, isClassroomUrl, parseClassroomPageUrl } from "../src/shared/classroom";

const pageUrl = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=d90567b2-a8db-40a9-13c8-a7ad4f383e3c&classHourId=lesson_1";

afterEach(() => vi.unstubAllGlobals());

function mockMetadata(data: unknown) {
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => data }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("synchronous classroom resources", () => {
  it("recognizes only official classroom URLs and rejects list pages and unsafe IDs", () => {
    expect(isClassroomUrl(pageUrl)).toBe(true);
    expect(isClassroomUrl(pageUrl.replace("basic.smartedu.cn", "basic.smartedu.cn.attacker.test"))).toBe(false);
    expect(() => parseClassroomPageUrl(pageUrl.replace("https:", "http:"))).toThrow("同步课堂");
    expect(() => parseClassroomPageUrl("https://basic.smartedu.cn/syncClassroom")).toThrow("打开一节课");
    expect(() => parseClassroomPageUrl("https://basic.smartedu.cn/syncClassroom/classActivity?activityId=../other")).toThrow();
    expect(parseClassroomPageUrl("https://basic.smartedu.cn/syncClassroom/prepare/detail?lessonId=lesson-1").collection).toBe("prepare_lesson");
  });

  it("extracts all four PDFs and deduplicates video qualities from the real course package", async () => {
    const fetchMock = mockMetadata(course);
    const result = await fetchClassroomResources(pageUrl);
    expect(result.title).toBe("我是中国人");
    expect(result.resources).toHaveLength(5);
    const files = result.resources.filter((resource) => resource.file);
    expect(files.map((resource) => resource.category)).toEqual(["课件", "教学设计", "学习任务单", "课后练习"]);
    expect(files.every((resource) => resource.format === "pdf" && resource.file?.filename.endsWith(".pdf"))).toBe(true);
    expect(files[0].file?.filename).toBe("我是中国人-第一课时-课件.pdf");
    expect(files[0].file?.downloadUrl).toMatch(/^https:\/\/r1-ndr-private\.ykt\.cbern\.com\.cn\//u);
    expect(result.resources[0].videoQualities).toEqual(["1080p", "720p", "480p", "360p"]);
    expect(result.resources[0].video?.variants).toHaveLength(4);
    expect(result.resources[0].video?.filename).toMatch(/\.ts$/u);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/ndrv2/national_lesson/"), expect.objectContaining({ credentials: "omit" }));
  });

  it("offers both original and PDF files using actual file formats", async () => {
    mockMetadata({ id: "lesson", title: "课件", custom_properties: { format: "pptx" }, ti_items: [
      { ti_file_flag: "source", ti_format: "pptx", ti_storage: "https://r1-ndr-private.ykt.cbern.com.cn/source.pptx" },
      { ti_file_flag: "pdf", ti_format: "pdf", ti_storages: ["https://r2-ndr-private.ykt.cbern.com.cn/preview.pdf"] },
      { ti_file_flag: "thumbnail_1", ti_format: "jpg", ti_storage: "https://r1-ndr.ykt.cbern.com.cn/thumb.jpg" }
    ] });
    const result = await fetchClassroomResources("https://basic.smartedu.cn/syncClassroom/prepare/detail?resourceId=lesson");
    expect(result.resources.map((resource) => resource.file?.filename)).toEqual(["课件.pptx", "课件.pdf"]);
  });

  it("limits results to the selected class hour", async () => {
    mockMetadata({
      ...course,
      resource_structure: { relations: [
        { id: "lesson_1", title: "第一课时", res_ref: ["$.relations.national_course_resource[1]"] },
        { id: "lesson_2", title: "第二课时", res_ref: ["$.relations.national_course_resource[2,3,4]"] }
      ] }
    });
    const result = await fetchClassroomResources(pageUrl.replace("lesson_1", "lesson_2"));
    expect(result.resources).toHaveLength(3);
    expect(result.resources[0].category).toBe("教学设计");
    expect((await fetchClassroomResources(pageUrl.replace("lesson_1", "unknown"))).resources).toEqual([]);
  });

  it("keeps HLS video separate from direct media and ignores encrypted MP4 sources", async () => {
    mockMetadata({ id: "audio", title: "朗读", ti_items: [
      { ti_file_flag: "href", ti_format: "mp3", ti_storage: "https://r1-ndr-private.ykt.cbern.com.cn/reading.mp3" },
      { ti_file_flag: "source", ti_format: "mp4", ti_storage: "https://r1-ndr-private.ykt.cbern.com.cn/encrypted.mp4", custom_properties: { encryption: "drm" } },
      { ti_file_flag: "source", ti_format: "m3u8", ti_storage: "https://r1-ndr-private.ykt.cbern.com.cn/video.m3u8" }
    ] });
    const result = await fetchClassroomResources(pageUrl);
    expect(result.resources).toHaveLength(2);
    expect(result.resources.find((resource) => resource.file)?.file?.filename).toBe("朗读.mp3");
    expect(result.resources.find((resource) => resource.video)?.file).toBeUndefined();
  });

  it("uses special education metadata and returns all thematic course documents", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "course", title: "专题", resource_type_code: "thematic_course" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ["one", "two"].map((id) => ({
        id, title: id, ti_items: [{ ti_is_source_file: true, ti_format: "pdf", ti_storage: `https://r1-ndr-private.ykt.cbern.com.cn/${id}.pdf` }]
      })) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchClassroomResources("https://basic.smartedu.cn/syncClassroom/basicWork/detail?contentId=course&contentType=thematic_course");
    expect(result.resources).toHaveLength(2);
    expect(result.resources.every((resource) => resource.file)).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toContain("/ndrs/special_edu/resources/details/course.json");
  });

  it.each([
    "https://attacker.test/file.pdf", "https://ykt.cbern.com.cn.attacker.test/file.pdf",
    "http://r1-ndr-private.ykt.cbern.com.cn/file.pdf", "https://r1-ndr-private.ykt.cbern.com.cn:8443/file.pdf",
    "https://user:pass@r1-ndr-private.ykt.cbern.com.cn/file.pdf"
  ])("rejects untrusted metadata file URL %s", async (ti_storage) => {
    mockMetadata({ id: "bad", ti_items: [{ ti_is_source_file: true, ti_format: "pdf", ti_storage }] });
    await expect(fetchClassroomResources(pageUrl)).rejects.toThrow("已阻止");
  });

  it("reports HTTP failures without treating them as an empty course", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503 })));
    await expect(fetchClassroomResources(pageUrl)).rejects.toThrow("HTTP 503");
  });
});
