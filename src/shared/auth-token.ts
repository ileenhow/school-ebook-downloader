export type SmartEduCredential = {
  accessToken: string;
  macKey: string;
  clockDiff: number;
  expiresAt?: number;
};

export type WebsiteSession = { credential?: SmartEduCredential };

// An empty snapshot means logged out. An unavailable page gives no evidence of logout.
export function readWebsiteSession(storage?: Storage): WebsiteSession | undefined {
  // executeScript serializes this function, so its helpers must stay inside it.
  const AUTH_TOKEN_KEY_PATTERN = /^ND_UC_AUTH-[^&]+&[^&]+&token$/u;
  try {
    if (!storage) {
      if (!["https://basic.smartedu.cn", "https://auth.smartedu.cn"].includes(location.origin)) return undefined;
      storage = localStorage;
    }
    for (const key of Object.keys(storage)) {
      if (!AUTH_TOKEN_KEY_PATTERN.test(key)) continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      try {
        const entry = JSON.parse(raw);
        const expiresAt = Number(entry.expire);
        if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) continue;
        const value = JSON.parse(entry.value);
        const accessToken = readString(value.access_token);
        const macKey = readString(value.mac_key);
        const clockDiff = Number(value.diff);
        if (accessToken && macKey && Number.isFinite(clockDiff)) {
          const credential: SmartEduCredential = { accessToken, macKey, clockDiff };
          if (Number.isFinite(expiresAt)) credential.expiresAt = expiresAt;
          return { credential };
        }
      } catch {
        // Another app or organization may still have a valid entry.
      }
    }
    return {};
  } catch {
    return undefined;
  }

  function readString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value : undefined;
  }
}

export function credentialsMatch(left?: SmartEduCredential, right?: SmartEduCredential): boolean {
  return left?.accessToken === right?.accessToken &&
    left?.macKey === right?.macKey && left?.clockDiff === right?.clockDiff &&
    left?.expiresAt === right?.expiresAt;
}
