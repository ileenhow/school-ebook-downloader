import { describe, expect, it, vi } from "vitest";
import { cbc, ecb } from "@noble/ciphers/aes.js";
import { platformVideoSign, sequenceIv, transferHlsVideo, VideoHttpError } from "../src/shared/video";

const base = "https://r1-ndr-private.ykt.cbern.com.cn/video/course.m3u8";
const encoder = new TextEncoder();
const key = encoder.encode("1234567890abcdef");

function ts(packets = 1, value = 11): Uint8Array {
  const data = new Uint8Array(packets * 188).fill(value);
  for (let offset = 0; offset < data.length; offset += 188) data[offset] = 0x47;
  return data;
}

function response(value: string | Uint8Array, status = 200): Response {
  return new Response(typeof value === "string" ? value : new Uint8Array(value), { status });
}

function transfer(playlist: string, entries: Record<string, string | Uint8Array | Response> = {}) {
  const output: Uint8Array[] = [];
  const fetch = vi.fn(async (url: string) => {
    const value = url === base ? playlist : entries[url];
    if (value === undefined) throw new Error(`Unexpected URL: ${url}`);
    return value instanceof Response ? value : response(value);
  });
  const onProgress = vi.fn();
  return {
    output, fetch, onProgress,
    run: (signal = new AbortController().signal) => transferHlsVideo(base, {
      signal, fetch, write: async (data) => { output.push(data); }, onProgress
    })
  };
}

describe("HLS video transfer", () => {
  it("decrypts rotating keys and explicit/sequence IVs, preserves query parameters and segment order", async () => {
    const secondKey = new Uint8Array(16).fill(6);
    const playlist = `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:256\n#EXT-X-KEY:METHOD=AES-128,URI="one.key"\n#EXTINF:2,\none.ts?token=a%2Bb\n#EXT-X-KEY:METHOD=AES-128,URI="two.key",IV=0x1234\n#EXTINF:3,\ntwo.ts\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:1,\nthree.ts\n#EXT-X-ENDLIST`;
    const test = transfer(playlist, {
      [new URL("one.key", base).href]: key,
      [new URL("two.key", base).href]: secondKey,
      [new URL("one.ts?token=a%2Bb", base).href]: cbc(key, sequenceIv(256)).encrypt(ts(1, 12)),
      [new URL("two.ts", base).href]: cbc(secondKey, sequenceIv(0x1234)).encrypt(ts(2, 13)),
      [new URL("three.ts", base).href]: ts(3, 14)
    });
    const progress = await test.run();
    expect(test.output).toEqual([ts(1, 12), ts(2, 13), ts(3, 14)]);
    expect(progress).toEqual({ completed: 3, total: 3, bytes: 1128, duration: 6 });
    expect(test.onProgress.mock.calls.at(-1)?.[0]).toEqual(progress);
  });

  it("uses the platform nonce/sign key protocol and caches one key across segments", async () => {
    const keyUrl = "https://ndvideo-key.ykt.eduyun.cn/v1/resource_keys/key-123";
    const nonce = "platform-nonce";
    const sign = platformVideoSign(nonce, "key-123");
    const wrapped = ecb(encoder.encode(sign)).encrypt(key);
    const encodedKey = btoa(String.fromCharCode(...wrapped));
    const test = transfer(`#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="${keyUrl}"\n#EXTINF:2,\n1.ts\n#EXTINF:2,\n2.ts\n#EXT-X-ENDLIST`, {
      [keyUrl + "/signs"]: JSON.stringify({ nonce }),
      [keyUrl + `?nonce=${nonce}&sign=${sign}`]: JSON.stringify({ key: encodedKey }),
      [new URL("1.ts", base).href]: cbc(key, sequenceIv(0)).encrypt(ts()),
      [new URL("2.ts", base).href]: cbc(key, sequenceIv(1)).encrypt(ts())
    });
    await test.run();
    expect(test.output).toEqual([ts(), ts()]);
    expect(test.fetch.mock.calls.filter(([url]) => url.endsWith("/signs"))).toHaveLength(1);
  });

  it.each([401, 403])("stops without writes or anonymous retries when authorization returns HTTP %s", async (status) => {
    const fetch = vi.fn(async () => response("", status));
    const write = vi.fn();
    await expect(transferHlsVideo(base, { fetch, write, signal: new AbortController().signal })).rejects.toBeInstanceOf(VideoHttpError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });
});
