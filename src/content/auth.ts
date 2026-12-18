import {
  readSmartEduCredential,
  type SmartEduCredential
} from "../shared/auth-token";
import type { ExtensionRequest, ExtensionResponse } from "../shared/messages";

const POLL_INTERVAL_MS = 250;
const UNCHANGED_CREDENTIAL_GRACE_MS = 2000;
const CAPTURE_FLAG = "__schoolEbookDownloaderAuthCapture";

type AuthWindow = Window &
  typeof globalThis & {
    [CAPTURE_FLAG]?: boolean;
  };

export function startAuthCredentialCapture(): (() => void) | undefined {
  const authWindow = window as AuthWindow;
  if (authWindow[CAPTURE_FLAG]) {
    return;
  }

  authWindow[CAPTURE_FLAG] = true;
  const initialCredential = readSmartEduCredential(localStorage);
  const reuseCredentialAfter = Date.now() + UNCHANGED_CREDENTIAL_GRACE_MS;
  const listeners = new AbortController();
  let savedCredential: SmartEduCredential | undefined;
  let saving = false;
  let timer: number | undefined;

  async function captureCredential(): Promise<void> {
    if (saving) return;
    const credential = readSmartEduCredential(localStorage);
    if (
      !credential ||
      (savedCredential && credentialsMatch(credential, savedCredential)) ||
      (initialCredential && credentialsMatch(credential, initialCredential) && Date.now() < reuseCredentialAfter)
    ) return;

    saving = true;
    try {
      const response = await chrome.runtime.sendMessage({
        type: "saveCredential",
        credential,
        source: "auth-page"
      } satisfies ExtensionRequest) as ExtensionResponse | undefined;
      if (response?.ok) savedCredential = credential;
    } catch {
      // Keep watching if the background worker could not save this session yet.
    } finally {
      saving = false;
    }
  }

  function startPolling(): void {
    if (timer !== undefined) return;
    // Login can take minutes, and the SDK writes storage in this same document.
    // Poll from document_start: neither window.load nor storage events are reliable here.
    timer = window.setInterval(() => { void captureCredential(); }, POLL_INTERVAL_MS);
    void captureCredential();
  }

  function stopPolling(): void {
    window.clearInterval(timer);
    timer = undefined;
  }

  window.addEventListener("storage", () => { void captureCredential(); }, { signal: listeners.signal });
  window.addEventListener("focus", () => { void captureCredential(); }, { signal: listeners.signal });
  window.addEventListener("pagehide", () => {
    // Catch a token written just before the login page redirects away.
    void captureCredential();
    stopPolling();
  }, { signal: listeners.signal });
  window.addEventListener("pageshow", startPolling, { signal: listeners.signal });
  startPolling();

  return () => {
    stopPolling();
    listeners.abort();
    delete authWindow[CAPTURE_FLAG];
  };
}

function credentialsMatch(left: SmartEduCredential, right: SmartEduCredential): boolean {
  return (
    left.accessToken === right.accessToken &&
    left.macKey === right.macKey &&
    left.clockDiff === right.clockDiff &&
    left.expiresAt === right.expiresAt
  );
}
