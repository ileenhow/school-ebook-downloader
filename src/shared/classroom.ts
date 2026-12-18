import {
  requireTrustedDownloadUrl,
  sanitizeFilename,
  type ParsedSmartEduResource
} from "./smartedu";

export const CLASSROOM_URL = "https://basic.smartedu.cn/syncClassroom";

export type ClassroomResource = {
  key: string;
  title: string;
  category: string;
  format?: string;
  size?: number;
  unavailableReason?: string;
  videoQualities?: string[];
};

export type ResolvedClassroomResource = ClassroomResource & {
  file?: ParsedSmartEduResource;
  video?: { variants: { quality: string; url: string }[]; filename: string };
};

type ResourceItem = {
  ti_file_flag?: string;
  ti_is_source_file?: boolean;
  ti_format?: string;
  ti_size?: number;
  ti_storage?: string;
  ti_storages?: string[];
  custom_properties?: { encryption?: string };
};

type ResourceDetails = {
  id?: string;
  title?: string;
  name?: string;
  global_title?: { "zh-CN"?: string };
  resource_type_code?: string;
  resource_type_code_name?: string;
  ti_items?: ResourceItem[];
  relations?: Record<string, ResourceDetails[]>;
  custom_properties?: { alias_name?: string; original_title?: string };
  resource_structure?: { relations?: ResourceNode[] };
};

type ResourceNode = {
  id?: string;
  title?: string;
  res_ref?: string[];
  child_nodes?: ResourceNode[];
};

type ClassroomSource = { contentId: string; collection: string; classHourId?: string };

const METADATA_BASE = "https://s-file-1.ykt.cbern.com.cn/zxx";
const PRIVATE_BASE = "https://r1-ndr-private.ykt.cbern.com.cn";
const DIRECT_FORMATS = new Set([
  "pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "zip", "rar", "7z",
  "mp4", "webm", "mp3", "wav", "m4a", "ogg", "flac", "txt", "epub"
]);
const CATEGORIES: Record<string, string> = {
  micro_lesson_video: "视频课程", assets_video: "视频", assets_audio: "音频",
  coursewares: "课件", lesson_plandesign: "教学设计", learning_task: "学习任务单",
  after_class_exercise: "课后练习", assets_document: "文档"
};

export function isClassroomUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://basic.smartedu.cn" &&
      (url.pathname === "/syncClassroom" || url.pathname.startsWith("/syncClassroom/"));
  } catch {
    return false;
  }
}

export function parseClassroomPageUrl(pageUrl: string): ClassroomSource {
  if (!isClassroomUrl(pageUrl)) {
    throw new Error("请打开智慧教育平台的同步课堂页面。");
  }
  const url = new URL(pageUrl);
  const params = url.searchParams;
  let contentId: string | null = null;
  let collection = "";

  switch (url.pathname) {
    case "/syncClassroom/classActivity":
      contentId = params.get("activityId");
      collection = ["singing", "listening"].includes(params.get("contentType") || "")
        ? params.get("contentType")! : "national_lesson";
      break;
    case "/syncClassroom/prepare/detail":
      if (params.has("regionId") || params.has("schoolId")) {
        throw new Error("暂不支持地方频道资源，请打开国家平台的课程资源。");
      }
      contentId = params.get("lessonId") || params.get("resourceId");
      collection = params.get("lessonId") ? "prepare_lesson" :
        params.get("resourceType") === "knowledge_micro_lesson_package"
          ? "knowledge_micro_lesson_package" : "prepare_sub_type";
      break;
    case "/syncClassroom/detail":
      contentId = params.get("resourceId") || params.get("contentId");
      collection = params.get("resourceType") || params.get("contentType") || "";
      if (!["singing", "listening", "knowledge_micro_lesson_package", "thematic_course"].includes(collection)) {
        throw new Error("暂不支持这类课程详情，请打开课程包或备课资源详情页。");
      }
      break;
    case "/syncClassroom/basicWork/detail":
      contentId = params.get("contentId");
      collection = "special_edu";
      break;
  }

  if (!contentId || !/^[a-zA-Z0-9_-]{1,128}$/u.test(contentId)) {
    throw new Error("请先在同步课堂中打开一节课或一份备课资源，再读取资源。");
  }
  return { contentId, collection, classHourId: params.get("classHourId") || undefined };
}

export async function fetchClassroomResources(pageUrl: string): Promise<{
  title: string;
  resources: ResolvedClassroomResource[];
}> {
  const source = parseClassroomPageUrl(pageUrl);
  const special = ["special_edu", "thematic_course"].includes(source.collection);
  const endpoint = special
    ? `${METADATA_BASE}/ndrs/special_edu/resources/details/${source.contentId}.json`
    : `${METADATA_BASE}/ndrv2/${source.collection}/resources/details/${source.contentId}.json`;
  const details = await fetchJson<ResourceDetails>(endpoint);
  const title = getTitle(details) || source.contentId;
  const resources: ResolvedClassroomResource[] = [];
  const seen = new Set<string>();

  function collect(resource: ResourceDetails, prefix: string): void {
    const resourceId = resource.id || prefix;
    if (seen.has(resourceId)) return;
    seen.add(resourceId);
    const items = resource.ti_items ?? [];
    const category = resource.custom_properties?.alias_name ||
      CATEGORIES[resource.resource_type_code ?? ""] || resource.resource_type_code_name || "资源";
    const resourceTitle = getTitle(resource) || category;
    const label = [prefix, resourceTitle].filter(Boolean).join(" · ");
    let added = false;
    const seenFiles = new Set<string>();

    const variants = new Map<string, { quality: string; url: string }>();
    for (const item of items.filter((item) => item.ti_format === "m3u8")) {
      const storage = item.ti_storage || item.ti_storages?.find(Boolean);
      if (!storage) continue;
      const url = requireTrustedDownloadUrl(storage.replace("cs_path:${ref-path}", PRIVATE_BASE));
      const height = new URL(url).pathname.match(/\d+x(\d+)/u)?.[1];
      const quality = height ? `${height}p` : item.ti_file_flag || "默认";
      if (!variants.has(quality)) variants.set(quality, { quality, url });
    }
    if (variants.size) {
      const choices = [...variants.values()].sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0));
      resources.push({
        key: `${resourceId}:video`, title: label, category, format: "ts",
        videoQualities: choices.map((variant) => variant.quality),
        video: { variants: choices, filename: `${sanitizeFilename([title, prefix, resourceTitle === title ? "" : resourceTitle].filter(Boolean).join("-"))}.ts` }
      });
      added = true;
    }

    for (const [index, item] of items.entries()) {
      const isSource = item.ti_is_source_file || item.ti_file_flag === "source";
      const isPdf = item.ti_file_flag === "pdf" || item.ti_format === "pdf";
      const isDirectMedia = item.ti_file_flag === "href" &&
        ["mp4", "webm", "mp3", "wav", "m4a", "ogg", "flac"].includes(item.ti_format || "");
      if ((!isSource && !isPdf && !isDirectMedia) || item.custom_properties?.encryption === "drm") continue;
      const storage = item.ti_storage || item.ti_storages?.find(Boolean);
      if (!storage) continue;
      const downloadUrl = requireTrustedDownloadUrl(storage.replace("cs_path:${ref-path}", PRIVATE_BASE));
      // Determine the format from the file itself, never from the original document's format.
      const extension = new URL(downloadUrl).pathname.match(/\.([a-z0-9]+)$/iu)?.[1]?.toLowerCase();
      const format = item.ti_format?.toLowerCase() || extension;
      if (!format || !DIRECT_FORMATS.has(format) || seenFiles.has(downloadUrl)) continue;
      seenFiles.add(downloadUrl);
      const filename = `${sanitizeFilename([title, prefix, resourceTitle === title ? "" : resourceTitle].filter(Boolean).join("-"))}.${format}`;
      resources.push({
        key: `${resourceId}:${index}`, title: label, category, format,
        size: item.ti_size,
        file: { title: label, downloadUrl, filename }
      });
      added = true;
    }

    const children = Object.entries(resource.relations ?? {});
    if (!added && children.length === 0) {
      resources.push({
        key: `${resourceId}:unavailable`, title: label, category,
        unavailableReason: items.some((item) => item.ti_format === "m3u8")
          ? "仅提供加密或分段播放流，暂不支持下载"
          : "平台未提供可直接下载的文件"
      });
    }
    for (const [, childrenInRelation] of children) {
      for (const child of childrenInRelation) collect(child, prefix);
    }
  }

  const nodes = details.resource_structure?.relations;
  if (nodes?.length) {
    const visit = (node: ResourceNode, parentSelected = false): void => {
      if (source.classHourId && node.id !== source.classHourId && !parentSelected) {
        for (const child of node.child_nodes ?? []) visit(child);
        return;
      }
      for (const reference of node.res_ref ?? []) {
        // Only the platform's relation/index syntax is supported; never execute JSONPath as code.
        const match = reference.match(/^\$\.relations\.([\w-]+)\[(\*|\d+(?:,\d+)*)\]$/u);
        if (!match) continue;
        const related = details.relations?.[match[1]] ?? [];
        const selected = match[2] === "*" ? related : match[2].split(",").flatMap((index) =>
          related[Number(index)] ? [related[Number(index)]] : []
        );
        for (const resource of selected) collect(resource, node.title || "");
      }
      for (const child of node.child_nodes ?? []) visit(child, true);
    };
    for (const node of nodes) visit(node);
  } else {
    collect(details, "");
  }

  if (special && details.resource_type_code === "thematic_course") {
    const related = await fetchJson<ResourceDetails[]>(
      `${METADATA_BASE}/ndrs/special_edu/thematic_course/${source.contentId}/resources/list.json`
    );
    // The course container itself is not a downloadable resource.
    const containerIndex = resources.findIndex((resource) => resource.key === `${source.contentId}:unavailable`);
    if (containerIndex >= 0) resources.splice(containerIndex, 1);
    for (const resource of related) collect(resource, "");
  }
  return { title, resources };
}

function getTitle(resource: ResourceDetails): string | undefined {
  return resource.title || resource.name || resource.global_title?.["zh-CN"];
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`平台资源请求失败：HTTP ${response.status}`);
  return await response.json() as T;
}
