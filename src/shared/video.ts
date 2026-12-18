import { cbc, ecb } from "@noble/ciphers/aes.js";
import { md5 } from "@noble/hashes/legacy.js";
import { requireTrustedDownloadUrl } from "./smartedu";
import { isPlatformVideoKeyUrl, requireTrustedVideoRequestUrl } from "./video-url";

type HlsKey = { uri: string; iv?: Uint8Array };
export type HlsSegment = { url: string; sequence: number; duration: number; key?: HlsKey };
export type HlsPlaylist = {
  variants: { url: string; bandwidth: number }[];
  segments: HlsSegment[];
  ended: boolean;
};
export type VideoProgress = { completed: number; total: number; bytes: number; duration: number };
export type VideoTransferOptions = {
  signal: AbortSignal;
  fetch: (url: string, signal: AbortSignal) => Promise<Response>;
  write: (data: Uint8Array) => Promise<void>;
  onProgress?: (progress: VideoProgress) => Promise<void> | void;
};

const MAX_SEGMENT_BYTES = 32 * 1024 * 1024;
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const encoder = new TextEncoder();

export class VideoHttpError extends Error {
  constructor(readonly status: number) {
    super(status === 401 || status === 403
      ? "智慧平台登录授权已失效，请重新登录后重试。"
      : `视频资源请求失败：HTTP ${status}`);
  }
}

function attributes(line: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of line.matchAll(/(?:^|,)([A-Z0-9-]+)=("[^"]*"|[^,]*)/gu)) {
    result[match[1]] = match[2].replace(/^"|"$/gu, "");
  }
  return result;
}

function resolveUrl(value: string, base: string): string {
  return requireTrustedDownloadUrl(new URL(value, base).href);
}

export function parseHlsPlaylist(text: string, baseUrl: string): HlsPlaylist {
  if (!text.trimStart().startsWith("#EXTM3U")) throw new Error("平台未返回有效的视频播放列表。");
  const result: HlsPlaylist = { variants: [], segments: [], ended: false };
  let sequence = 0;
  let key: HlsKey | undefined;
  let duration = 0;
  let bandwidth: number | undefined;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      sequence = Number(line.slice(line.indexOf(":") + 1));
      if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error("视频分片序号无效。");
    } else if (line.startsWith("#EXT-X-KEY:")) {
      const attr = attributes(line.slice(line.indexOf(":") + 1));
      if (attr.METHOD === "NONE") { key = undefined; continue; }
      if (attr.METHOD !== "AES-128" || (attr.KEYFORMAT && attr.KEYFORMAT !== "identity")) {
        throw new Error("暂不支持该视频加密方式；当前支持普通视频和 AES-128 HLS。");
      }
      if (!attr.URI) throw new Error("视频播放列表缺少密钥地址。");
      key = { uri: requireTrustedVideoRequestUrl(new URL(attr.URI, baseUrl).href) };
      if (attr.IV) {
        const hex = attr.IV.replace(/^0x/iu, "");
        if (!/^[\da-f]{1,32}$/iu.test(hex)) throw new Error("视频初始化向量无效。");
        key.iv = Uint8Array.from(hex.padStart(32, "0").match(/../gu)!, (pair) => parseInt(pair, 16));
      }
    } else if (line.startsWith("#EXT-X-STREAM-INF:")) {
      bandwidth = Number(attributes(line.slice(line.indexOf(":") + 1)).BANDWIDTH) || 0;
    } else if (line.startsWith("#EXT-X-MEDIA:")) {
      const attr = attributes(line.slice(line.indexOf(":") + 1));
      if (attr.TYPE === "AUDIO" && attr.URI) throw new Error("暂不支持音视频分离的播放列表。");
    } else if (/^#EXT-X-(?:MAP|BYTERANGE|I-FRAMES-ONLY|DISCONTINUITY)(?::|$)/u.test(line)) {
      throw new Error("暂不支持该视频分片封装，请选择其他清晰度或课程。");
    } else if (line.startsWith("#EXTINF:")) {
      duration = Number(line.slice(8).split(",")[0]);
      if (!Number.isFinite(duration) || duration <= 0) throw new Error("视频分片时长无效。");
    } else if (line === "#EXT-X-ENDLIST") {
      result.ended = true;
    } else if (!line.startsWith("#")) {
      const url = resolveUrl(line, baseUrl);
      if (bandwidth !== undefined) {
        result.variants.push({ url, bandwidth });
        bandwidth = undefined;
      } else {
        if (!duration) throw new Error("播放列表中存在无效的视频分片。");
        result.segments.push({ url, sequence: sequence++, key, duration });
        duration = 0;
        if (result.segments.length > 10_000) throw new Error("视频分片过多，暂不支持此视频。");
      }
    }
  }
  return result;
}

export function sequenceIv(sequence: number): Uint8Array {
  const iv = new Uint8Array(16);
  let remaining = BigInt(sequence);
  for (let index = 15; index >= 0; index -= 1) {
    iv[index] = Number(remaining & 255n);
    remaining >>= 8n;
  }
  return iv;
}

export function unwrapPlatformVideoKey(nonce: string, keyId: string, wrappedKey: string): Uint8Array {
  const sign = platformVideoSign(nonce, keyId);
  const ciphertext = Uint8Array.from(atob(wrappedKey), (char) => char.charCodeAt(0));
  const key = ecb(encoder.encode(sign)).decrypt(ciphertext);
  if (key.length !== 16) throw new Error("平台视频密钥格式不受支持。");
  return key;
}

export function platformVideoSign(nonce: string, keyId: string): string {
  // Compatibility with the platform's existing key protocol, not a new authentication scheme.
  return Array.from(md5(encoder.encode(nonce + keyId)), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

async function readBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.ok) throw new VideoHttpError(response.status);
  if (Number(response.headers.get("content-length")) > limit) throw new Error("视频资源超过单次处理大小限制。");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("视频资源响应为空。");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error("视频资源超过单次处理大小限制。");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
  return data;
}

function assertTs(data: Uint8Array): void {
  if (data.length < 188 || data.length % 188 !== 0) throw new Error("视频分片完整性校验失败。");
  for (let index = 0; index < data.length; index += 188) {
    if (data[index] !== 0x47) throw new Error("视频解密或格式校验失败，未保存不完整的视频。");
  }
}

export async function transferHlsVideo(playlistUrl: string, options: VideoTransferOptions): Promise<VideoProgress> {
  const stop = new AbortController();
  const signal = AbortSignal.any([options.signal, stop.signal]);
  const keys = new Map<string, Promise<Uint8Array>>();
  const progress: VideoProgress = { completed: 0, total: 0, bytes: 0, duration: 0 };

  async function request(url: string, limit: number): Promise<Uint8Array> {
    requireTrustedVideoRequestUrl(url);
    for (let attempt = 0; ; attempt += 1) {
      signal.throwIfAborted();
      try {
        const response = await options.fetch(url, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
        return await readBytes(response, limit);
      } catch (error) {
        const retryable = error instanceof VideoHttpError ? error.status >= 500 : error instanceof TypeError || error instanceof DOMException;
        if (signal.aborted || attempt >= 2 || !retryable) throw error;
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, 300 * 2 ** attempt);
          signal.addEventListener("abort", onAbort, { once: true });
        });
      }
    }
  }

  async function loadKey(uri: string): Promise<Uint8Array> {
    const url = new URL(uri);
    if (!isPlatformVideoKeyUrl(uri) && !/\/(?:resource_)?keys\//u.test(url.pathname)) {
      const data = await request(uri, 4096);
      if (data.length !== 16) throw new Error("视频密钥响应无效。");
      return data;
    }
    const keyId = decodeURIComponent(url.pathname.split("/").at(-1)!);
    const signs = new URL(url);
    signs.pathname += "/signs";
    const { nonce } = JSON.parse(new TextDecoder().decode(await request(signs.href, 4096))) as { nonce?: unknown };
    if (typeof nonce !== "string" || nonce.length > 1024) throw new Error("平台视频密钥授权响应无效。");
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("sign", platformVideoSign(nonce, keyId));
    const { key } = JSON.parse(new TextDecoder().decode(await request(url.href, 4096))) as { key?: unknown };
    if (typeof key !== "string") throw new Error("平台没有返回视频播放密钥。");
    return unwrapPlatformVideoKey(nonce, keyId, key);
  }

  try {
    let url = requireTrustedDownloadUrl(playlistUrl);
    let playlist: HlsPlaylist | undefined;
    for (let depth = 0; depth < 4; depth += 1) {
      playlist = parseHlsPlaylist(new TextDecoder().decode(await request(url, 512 * 1024)), url);
      if (playlist.segments.length) break;
      const best = playlist.variants.sort((a, b) => b.bandwidth - a.bandwidth)[0];
      if (!best) throw new Error("播放列表中没有视频分片。");
      url = best.url;
    }
    if (!playlist?.segments.length || !playlist.ended) throw new Error("当前仅支持已结束的点播视频。");
    progress.total = playlist.segments.length;
    await options.onProgress?.({ ...progress });
    for (let start = 0; start < playlist.segments.length; start += 3) {
      const batch = await Promise.all(playlist.segments.slice(start, start + 3).map(async (segment) => {
        let key: Uint8Array | undefined;
        if (segment.key) {
          if (!keys.has(segment.key.uri)) keys.set(segment.key.uri, loadKey(segment.key.uri));
          key = await keys.get(segment.key.uri)!;
        }
        const encrypted = await request(segment.url, MAX_SEGMENT_BYTES);
        let data: Uint8Array = encrypted;
        if (key) {
          data = cbc(key, segment.key!.iv || sequenceIv(segment.sequence), { disablePadding: true }).decrypt(encrypted);
          const padding = data.at(-1)!;
          if (padding >= 1 && padding <= 16 && (data.length - padding) % 188 === 0 && data.slice(-padding).every((byte) => byte === padding)) data = data.subarray(0, data.length - padding);
        }
        assertTs(data);
        return { data, duration: segment.duration };
      }));
      for (const { data, duration } of batch) {
        signal.throwIfAborted();
        if (progress.bytes + data.length > MAX_VIDEO_BYTES) throw new Error("当前版本单个视频最多支持 2 GB。");
        await options.write(data);
        progress.bytes += data.length;
        progress.duration += duration;
        progress.completed += 1;
        await options.onProgress?.({ ...progress });
      }
    }
    return progress;
  } finally {
    stop.abort();
  }
}
