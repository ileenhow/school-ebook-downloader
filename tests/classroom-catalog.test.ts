import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/classroom-editions.json";
import { fetchBookClassroomEditions, fetchClassroomContents, indexClassroomEditions, matchClassroomEditions, normalizeCourses } from "../src/shared/classroom-catalog";

const index = indexClassroomEditions(fixture.editions);
const newId = "b7062df1-f929-458e-964c-d778f89ca255";
const oldId = "5ce96672-f52f-4c2f-9c3d-016ed1415278";
let stored: Record<string, unknown>;
beforeEach(() => {
  stored = {};
  vi.stubGlobal("chrome", { storage: { local: {
    get: async () => stored, set: async (value: object) => { Object.assign(stored, value); }
  } } });
});
afterEach(() => vi.unstubAllGlobals());

describe("textbook to classroom association", () => {
  it("matches real new/old editions, excluding the five-four school system and the other volume", () => {
    expect(matchClassroomEditions(fixture.book, index).map((item) => [item.id, item.edition]))
      .toEqual([[newId, "new"], [oldId, "old"]]);
  });

  it("does not guess associations from names, missing tags, publishers or special-education categories", () => {
    expect(matchClassroomEditions({ title: fixture.book.title }, index)).toEqual([]);
    for (const dimension of ["zxxbb", "zxxnj", "zxxxk", "zxxcc"]) {
      const book = structuredClone(fixture.book);
      book.tag_list.find((tag) => tag.tag_dimension_id === dimension)!.tag_id = "other";
      expect(matchClassroomEditions(book, index)).toEqual([]);
    }
    expect(matchClassroomEditions({ ...fixture.book, tag_list: [...fixture.book.tag_list,
      { tag_id: "special-school", tag_dimension_id: "zxxlb", tag_name: "特殊学校" }] }, index)).toEqual([]);
  });

  it("uses direct platform associations and includes sibling editions without relabeling unknown editions as old", () => {
    expect(matchClassroomEditions({ teachmeterial_ids: [oldId] }, index).map((item) => item.id)).toEqual([newId, oldId]);
    expect(indexClassroomEditions([{ id: "unknown", title: "未标注版本" }])[0].edition).toBe("unspecified");
  });

  it("caches the compact index across requests and sends no credential headers to metadata endpoints", async () => {
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () =>
      url.includes("tch_material/details") ? fixture.book : url.includes("data_version")
        ? { module_version: 1, urls: "https://s-file-1.ykt.cbern.com.cn/zxx/ndrs/national_lesson/teachingmaterials/part_100.json" }
        : fixture.editions }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchBookClassroomEditions(fixture.book.id)).toHaveLength(2);
    expect(await fetchBookClassroomEditions(fixture.book.id)).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [, options] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(options.credentials).toBe("omit");
      expect(options.headers).toBeUndefined();
    }
  });

  it("rejects invalid IDs before network access and untrusted shard URLs before fetching them", async () => {
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("tch_material/details")
      ? fixture.book : { module_version: 1, urls: ["https://attacker.example/part_100.json"] } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchBookClassroomEditions("../book")).rejects.toThrow("编号无效");
    await expect(fetchClassroomContents("../material")).rejects.toThrow("编号无效");
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fetchBookClassroomEditions(fixture.book.id)).rejects.toThrow("非官方目录");
    expect(fetchMock.mock.calls.some(([url]) => url.includes("attacker"))).toBe(false);
  });

  it("loads chapter order and all resource shards, keeping only courses linked to this edition", async () => {
    const prefix = `https://s-file-2.ykt.cbern.com.cn/zxx/ndrs/national_lesson/teachingmaterials/${newId}/resources/`;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => {
      if (url.includes("/trees/")) return [{ id: "unit", title: "第一单元", child_nodes: [{ id: "chapter", title: "课文" }] }];
      if (url.endsWith("parts.json")) return [prefix + "part_100.json", prefix + "part_101.json"];
      return [{ id: url.endsWith("100.json") ? "lesson" : "song", title: "课文", resource_type_code: url.endsWith("100.json") ? "national_lesson" : "singing",
        chapter_ids: ["unit", "chapter"], teachmeterial_ids: [newId] },
      { id: "wrong", title: "错误版本", resource_type_code: "national_lesson", teachmeterial_ids: [oldId] }];
    } })));
    const contents = await fetchClassroomContents(newId);
    expect(contents.chapters[0].children[0].title).toBe("课文");
    expect(contents.courses.map((course) => course.kind)).toEqual(["课程包", "吟唱"]);
    expect(contents.courses[0].pageUrl).toContain("activityId=lesson");
    expect(contents.courses[1].pageUrl).toContain("contentType=singing");
  });

  it("does not turn partial network failures into incomplete or empty successful lists", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503 })));
    await expect(fetchClassroomContents(newId)).rejects.toThrow("HTTP 503");
    expect(normalizeCourses([{ id: "../invalid", resource_type_code: "national_lesson", teachmeterial_ids: [newId] }], newId)).toEqual([]);
  });
});
