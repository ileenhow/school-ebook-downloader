import type { SmartEduCredential } from "./auth-token";

export type SessionCredential = SmartEduCredential & { pendingUntil?: number };

export const SUPPORT_PROMPT_KEY = "firstDownloadSupport";

const CREDENTIAL_KEY = "smarteduCredential";
const CREDENTIAL_UPDATED_AT_KEY = "smarteduCredentialUpdatedAt";
const LEGACY_TOKEN_KEYS = ["smarteduAccessToken", "smarteduAccessTokenUpdatedAt"];

export async function readSession() {
  const result = await chrome.storage.session.get([CREDENTIAL_KEY, CREDENTIAL_UPDATED_AT_KEY]);
  const value = result[CREDENTIAL_KEY];
  const updatedAt = result[CREDENTIAL_UPDATED_AT_KEY];
  const credential = isStoredCredential(value) ? value : undefined;
  const hasToken = !!credential &&
    (credential.expiresAt ?? Infinity) > Date.now() &&
    (credential.pendingUntil ?? Infinity) > Date.now();
  return {
    credential,
    status: { hasToken, updatedAt: typeof updatedAt === "string" ? updatedAt : undefined }
  };
}

export async function requireCredential(): Promise<SmartEduCredential> {
  const { credential, status } = await readSession();
  if (!credential || !status.hasToken) throw new Error("请先登录智慧教育平台并刷新授权后再下载。");
  return credential;
}

export async function saveCredential(credential: SessionCredential): Promise<void> {
  if (!isStoredCredential(credential)) {
    throw new Error("智慧教育平台授权凭据不完整。");
  }

  await chrome.storage.session.set({
    [CREDENTIAL_KEY]: credential,
    [CREDENTIAL_UPDATED_AT_KEY]: new Date().toISOString()
  });
  await chrome.storage.session.remove(LEGACY_TOKEN_KEYS);
}

export async function clearCredential(): Promise<void> {
  await chrome.storage.session.remove([
    CREDENTIAL_KEY,
    CREDENTIAL_UPDATED_AT_KEY,
    ...LEGACY_TOKEN_KEYS
  ]);
}

function isStoredCredential(value: unknown): value is SessionCredential {
  if (!value || typeof value !== "object") {
    return false;
  }

  const credential = value as Partial<SessionCredential>;
  return (
    typeof credential.accessToken === "string" &&
    credential.accessToken.trim().length > 0 &&
    typeof credential.macKey === "string" &&
    credential.macKey.trim().length > 0 &&
    typeof credential.clockDiff === "number" &&
    Number.isFinite(credential.clockDiff) &&
    (credential.expiresAt === undefined || Number.isFinite(credential.expiresAt))
  );
}
