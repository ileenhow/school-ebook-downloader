import { credentialsMatch, readWebsiteSession, type WebsiteSession } from "../shared/auth-token";
import type { ExtensionRequest } from "../shared/messages";

// Only invoked for the new tab created by an explicit login request. Let
// the website handle SSO, including the return path and any user interaction.
export function openWebsiteLogin(): void {
  const observer = new MutationObserver(check);
  const timeout = window.setTimeout(stop, 15_000);
  function stop() {
    observer.disconnect();
    window.clearTimeout(timeout);
  }
  function check() {
    if (readWebsiteSession()?.credential) return stop();
    const buttons = document.querySelectorAll<HTMLElement>('a, button, [role="link"], [role="button"]');
    for (const button of buttons) {
      if (button.textContent?.trim() === "登录" && button.getClientRects().length) {
        stop();
        button.click();
        return;
      }
    }
  }
  observer.observe(document.body, { childList: true, subtree: true });
  check();
}

export function watchSession(initial: WebsiteSession | undefined): () => void {
  const auth = location.hostname === "auth.smartedu.cn";
  let previous = initial?.credential;
  let pending = false;

  async function check() {
    if (pending) return;
    const snapshot = readWebsiteSession();
    if (!snapshot || credentialsMatch(previous, snapshot.credential)) return;
    const { credential } = snapshot;

    // An auth page can start with stale data. Only a new login is relevant.
    if (!credential && (auth || !previous)) {
      previous = undefined;
      return;
    }
    const message: ExtensionRequest = credential
      ? { type: "saveCredential", credential }
      : { type: "clearToken", previousAccessToken: previous?.accessToken };
    pending = true;
    try {
      const response = await chrome.runtime.sendMessage(message);
      if (response?.ok) {
        previous = credential;
        if (auth) stop();
      }
    } catch {
      if (!chrome.runtime?.id) stop();
    } finally {
      pending = false;
    }
  }

  // Same-document changes have no storage event. Poll only visible login,
  // textbook and classroom pages; other pages sync across tabs, on focus and on navigation.
  const poll = auth || location.pathname.startsWith("/tchMaterial") || location.pathname.startsWith("/syncClassroom");
  const timer = poll ? window.setInterval(() => {
    if (!document.hidden) void check();
  }, auth ? 250 : 1000) : undefined;
  window.addEventListener("storage", check);
  window.addEventListener("focus", check);
  window.addEventListener("pagehide", check);
  function stop() {
    window.clearInterval(timer);
    window.removeEventListener("storage", check);
    window.removeEventListener("focus", check);
    window.removeEventListener("pagehide", check);
  }
  return stop;
}
