export type SmartEduCredential = {
  accessToken: string;
  macKey: string;
  clockDiff: number;
  expiresAt?: number;
};

// Keep this function self-contained: scripting.executeScript serializes it into an existing page.
export function readSmartEduCredential(storage?: Storage): SmartEduCredential | undefined {
  try {
    if (!storage) {
      if (!["https://basic.smartedu.cn", "https://auth.smartedu.cn"].includes(location.origin)) return undefined;
      storage = localStorage;
    }
    const keys = Object.keys(storage).filter((key) => /^ND_UC_AUTH-[^&]+&[^&]+&token$/u.test(key));
    for (const key of keys) {
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;

        const entry = JSON.parse(raw) as { value?: unknown; expire?: unknown };
        if (typeof entry.value !== "string") continue;

        const expiresAt = Number(entry.expire);
        if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) continue;

        const value = JSON.parse(entry.value) as Record<string, unknown>;
        const accessToken = readString(value.access_token);
        const macKey = readString(value.mac_key);
        const clockDiff = Number(value.diff);
        if (!accessToken || !macKey || !Number.isFinite(clockDiff)) continue;

        return { accessToken, macKey, clockDiff, ...(Number.isFinite(expiresAt) ? { expiresAt } : {}) };
      } catch {
        // An old SDK entry must not hide another valid login session.
      }
    }
  } catch {
    // Site storage may be unavailable while the tab is navigating.
  }

  function readString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value : undefined;
  }
}
