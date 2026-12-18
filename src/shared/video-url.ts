import { requireTrustedDownloadUrl } from "./smartedu";

const PLATFORM_KEY_HOST = "ndvideo-key.ykt.eduyun.cn";

export function isPlatformVideoKeyUrl(value: string): boolean {
  const url = new URL(value);
  return url.protocol === "https:" && url.hostname === PLATFORM_KEY_HOST &&
    url.port === "" && !url.username && !url.password &&
    /^\/(?:v\d+\/)?(?:resource_)?keys\/[\w-]+(?:\/signs)?$/u.test(url.pathname);
}

/** The independent key service receives no account authorization header. */
export function requireTrustedVideoRequestUrl(value: string): string {
  if (isPlatformVideoKeyUrl(value)) return new URL(value).href;
  return requireTrustedDownloadUrl(value);
}
