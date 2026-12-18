import { readSmartEduCredential } from "../shared/auth-token";
import { saveCredential } from "../shared/storage";

export async function restoreCredentialFromOpenPages(): Promise<boolean> {
  let tabs: chrome.tabs.Tab[];
  try {
    tabs = await chrome.tabs.query({ url: ["https://basic.smartedu.cn/*", "https://auth.smartedu.cn/*"] });
  } catch {
    return false;
  }

  // Prefer the page the user is viewing, but also support an existing background login tab.
  tabs.sort((left, right) => Number(right.active) - Number(left.active));
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readSmartEduCredential,
        injectImmediately: true
      });
      const credential = results[0]?.result;
      if (!credential) continue;
      await saveCredential(credential);
      return true;
    } catch {
      // Tabs opened before extension installation/reload need no content script or refresh.
      // A tab may close, navigate, or deny storage access; try the next official page.
    }
  }
  return false;
}
