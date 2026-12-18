import {
  readSmartEduCredential,
  type SmartEduCredential
} from "../shared/auth-token";
import type { ExtensionRequest } from "../shared/messages";

const POLL_INTERVAL_MS = 250;
const UNCHANGED_CREDENTIAL_GRACE_ATTEMPTS = 8;
const CAPTURE_FLAG = "__schoolEbookDownloaderAuthCapture";

type AuthWindow = Window &
  typeof globalThis & {
    [CAPTURE_FLAG]?: boolean;
  };

export function startAuthCredentialCapture(): void {
  const authWindow = window as AuthWindow;
  if (authWindow[CAPTURE_FLAG]) {
    return;
  }

  authWindow[CAPTURE_FLAG] = true;
  void captureCredentialWhenAvailable();
}

async function captureCredentialWhenAvailable(): Promise<void> {
  const initialCredential = readSmartEduCredential(localStorage);

  for (let attempt = 0; ; attempt += 1) {
    const credential = readSmartEduCredential(localStorage);

    if (
      credential &&
      (!initialCredential ||
        !credentialsMatch(credential, initialCredential) ||
        attempt >= UNCHANGED_CREDENTIAL_GRACE_ATTEMPTS)
    ) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: "saveCredential",
          credential,
          source: "auth-page"
        } satisfies ExtensionRequest);
        if (response?.ok) return;
      } catch {
        // Retry while the login page remains open.
      }
    }

    await wait(POLL_INTERVAL_MS);
  }
}

function credentialsMatch(left: SmartEduCredential, right: SmartEduCredential): boolean {
  return (
    left.accessToken === right.accessToken &&
    left.macKey === right.macKey &&
    left.clockDiff === right.clockDiff
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}
