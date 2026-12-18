import { runConcurrentBatch } from "./batch";

export type ClassroomEdition = {
  id: string;
  title: string;
  edition: "new" | "old" | "unspecified";
};
export type ClassroomChapter = { id: string; title: string; children: ClassroomChapter[] };
export type ClassroomCourse = { id: string; title: string; kind: string; chapterIds: string[]; pageUrl: string };
export type ClassroomContents = { chapters: ClassroomChapter[]; courses: ClassroomCourse[] };

type Tag = { tag_id?: string; tag_dimension_id?: string; tag_name?: string };
type Metadata = {
  id?: string; title?: string; global_title?: { "zh-CN"?: string }; tag_list?: Tag[];
  teachmeterial_ids?: string[]; chapter_ids?: string[]; resource_type_code?: string;
};
type IndexedEdition = ClassroomEdition & { tags: Record<string, string[]> };
type IndexCache = { version: string; checkedAt: number; editions: IndexedEdition[] };
const BASE = "https://s-file-1.ykt.cbern.com.cn/zxx";
const INDEX_PATH = "/zxx/ndrs/national_lesson/teachingmaterials/";
const CACHE_KEY = "smarteduClassroomIndexV1";
const DIMENSIONS = ["zxxxd", "zxxxk", "zxxbb", "zxxnj", "zxxcc", "zxxlb"];
const REQUIRED = ["zxxxd", "zxxxk", "zxxbb", "zxxcc"];
const safeId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(id);

function requireId(id: string): void {
  if (!safeId(id)) throw new Error("教材编号无效，请刷新列表后重试。");
}

function tagsOf(metadata: Metadata): Record<string, string[]> {
  return Object.fromEntries(DIMENSIONS.map((dimension) => [dimension,
    [...new Set((metadata.tag_list ?? []).filter((tag) => tag.tag_dimension_id === dimension && tag.tag_id)
      .map((tag) => tag.tag_id!))].sort()
  ]));
}

export function indexClassroomEditions(rows: Metadata[]): IndexedEdition[] {
  return rows.filter((row) => safeId(row.id)).map((row) => {
    const label = row.tag_list?.find((tag) => tag.tag_dimension_id === "zxxxjjc");
    return {
      id: row.id!, title: row.title || row.global_title?.["zh-CN"] || "同步课堂教材",
      edition: label?.tag_name === "新教材" || label?.tag_id === "5136342961" ? "new"
        : label?.tag_name === "旧教材" || label?.tag_id === "5136342960" ? "old" : "unspecified",
      tags: tagsOf(row)
    };
  });
}

export function matchClassroomEditions(book: Metadata, index: IndexedEdition[]): ClassroomEdition[] {
  const direct = new Set(book.teachmeterial_ids ?? []);
  const families = [tagsOf(book), ...index.filter((item) => direct.has(item.id)).map((item) => item.tags)];
  const matches = index.filter((item) => direct.has(item.id) || families.some((tags) =>
    REQUIRED.every((key) => tags[key]?.length) && DIMENSIONS.every((key) =>
      JSON.stringify(tags[key] ?? []) === JSON.stringify(item.tags[key] ?? [])
    )
  ));
  const order = { new: 0, old: 1, unspecified: 2 };
  return [...new Map(matches.map((item) => [item.id, item])).values()]
    .sort((a, b) => order[a.edition] - order[b.edition] || a.title.localeCompare(b.title, "zh-CN"))
    .map(({ tags: _tags, ...item }) => item);
}

export async function fetchBookClassroomEditions(contentId: string): Promise<ClassroomEdition[]> {
  requireId(contentId);
  const [book, index] = await Promise.all([
    fetchJson<Metadata>(`${BASE}/ndrv2/resources/tch_material/details/${contentId}.json`),
    fetchEditionIndex()
  ]);
  return matchClassroomEditions(book, index);
}

async function fetchEditionIndex(): Promise<IndexedEdition[]> {
  const stored = (await chrome.storage.local.get(CACHE_KEY))[CACHE_KEY] as IndexCache | undefined;
  const cache = stored && typeof stored.version === "string" && Number.isFinite(stored.checkedAt) &&
    Array.isArray(stored.editions) && stored.editions.every((item) => safeId(item.id) &&
      typeof item.title === "string" && ["new", "old", "unspecified"].includes(item.edition) &&
      item.tags && DIMENSIONS.every((key) => Array.isArray(item.tags[key]) && item.tags[key].every((id) => typeof id === "string")))
    ? stored : undefined;
  if (cache && Date.now() - cache.checkedAt >= 0 && Date.now() - cache.checkedAt < 6 * 60 * 60 * 1000) return cache.editions;
  const version = await fetchJson<{ module_version: string | number; urls: string | string[] }>(
    `${BASE}/ndrs/national_lesson/teachingmaterials/version/data_version.json`
  );
  const current = String(version.module_version);
  const editions = cache?.version === current ? cache.editions : indexClassroomEditions(
    await fetchParts<Metadata>(version.urls, INDEX_PATH)
  );
  await chrome.storage.local.set({ [CACHE_KEY]: { version: current, checkedAt: Date.now(), editions } });
  return editions;
}

export async function fetchClassroomContents(materialId: string): Promise<ClassroomContents> {
  requireId(materialId);
  const [tree, parts] = await Promise.all([
    fetchJson<RawChapter[]>(`${BASE}/ndrv2/national_lesson/trees/${materialId}.json`),
    fetchJson<string[]>(`${BASE}/ndrs/national_lesson/teachingmaterials/${materialId}/resources/parts.json`)
  ]);
  if (!Array.isArray(tree)) throw new Error("平台返回的章节目录格式无效。");
  const rows = await fetchParts<Metadata>(parts, `${INDEX_PATH}${materialId}/resources/`, true);
  return { chapters: normalizeChapters(tree), courses: normalizeCourses(rows, materialId) };
}

type RawChapter = { id?: string; title?: string; child_nodes?: RawChapter[]; custom_properties?: { hidden?: boolean } };
function normalizeChapters(nodes: RawChapter[]): ClassroomChapter[] {
  return nodes.filter((node) => safeId(node.id) && !node.custom_properties?.hidden).map((node) => ({
    id: node.id!, title: node.title || "未命名章节", children: normalizeChapters(node.child_nodes ?? [])
  }));
}

export function normalizeCourses(rows: Metadata[], materialId: string): ClassroomCourse[] {
  const kinds: Record<string, string> = { national_lesson: "课程包", singing: "吟唱", listening: "听力", knowledge_micro_lesson_package: "微课包" };
  const courses = rows.filter((row) => safeId(row.id) && kinds[row.resource_type_code ?? ""] &&
    row.teachmeterial_ids?.includes(materialId)).map((row) => {
    const type = row.resource_type_code!;
    const url = new URL(type === "knowledge_micro_lesson_package"
      ? "https://basic.smartedu.cn/syncClassroom/detail" : "https://basic.smartedu.cn/syncClassroom/classActivity");
    url.searchParams.set(type === "knowledge_micro_lesson_package" ? "resourceId" : "activityId", row.id!);
    url.searchParams.set("contentType", type);
    return { id: row.id!, title: row.title || row.global_title?.["zh-CN"] || "未命名课程", kind: kinds[type],
      chapterIds: (row.chapter_ids ?? []).filter(safeId), pageUrl: url.href };
  });
  return [...new Map(courses.map((course) => [course.id, course])).values()];
}

async function fetchParts<T>(value: string | string[], path: string, allowEmpty = false): Promise<T[]> {
  const urls = Array.isArray(value) ? value : typeof value === "string" ? value.split(",").filter(Boolean) : [];
  if ((!urls.length && !allowEmpty) || urls.length > 100) throw new Error("平台目录分片无效。");
  for (const value of urls) {
    const url = new URL(value);
    const suffix = url.pathname.slice(path.length);
    if (url.protocol !== "https:" || !/^s-file-[1-3]\.ykt\.cbern\.com\.cn$/u.test(url.hostname) ||
      url.port || url.username || url.password || !url.pathname.startsWith(path) || !/^part_\d+\.json$/u.test(suffix) || url.search || url.hash) {
      throw new Error("已阻止非官方目录地址。");
    }
  }
  const results = await runConcurrentBatch([...new Set(urls)], 3, async (url) => {
    const rows = await fetchJson<T[]>(url);
    if (!Array.isArray(rows)) throw new Error("平台返回的资源目录格式无效。");
    return rows;
  });
  return results.flatMap((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`同步课堂目录读取失败：HTTP ${response.status}`);
  return await response.json() as T;
}
