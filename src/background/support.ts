import { SUPPORT_PROMPT_KEY } from "../shared/storage";

// A batch can finish several files at once. Only the first completed extension
// download may schedule the prompt, even across service worker restarts.
let recorded = false;
let checking = Promise.resolve();
chrome.downloads.onChanged.addListener(({ id, state }) => {
  if (recorded || state?.current !== "complete") return;
  checking = checking.then(() => checkDownload(id)).catch(console.error);
});

async function checkDownload(id: number): Promise<void> {
  if (recorded) return;
  if ((await chrome.storage.local.get(SUPPORT_PROMPT_KEY))[SUPPORT_PROMPT_KEY]) {
    recorded = true;
    return;
  }
  const [item] = await chrome.downloads.search({ id });
  if (item?.byExtensionId !== chrome.runtime.id) return;

  await chrome.storage.local.set({ [SUPPORT_PROMPT_KEY]: "pending" });
  recorded = true;

  // An open popup observes the storage change. Otherwise only interrupt a
  // platform page, leaving the prompt pending if Chrome cannot open the popup.
  if (!chrome.action.openPopup) return;
  const open = await chrome.runtime.getContexts({ documentUrls: [chrome.runtime.getURL("popup.html")] });
  if (open.length) return;
  const [tab] = await chrome.tabs.query({
    active: true, lastFocusedWindow: true,
    url: ["https://basic.smartedu.cn/tchMaterial*", "https://basic.smartedu.cn/syncClassroom*"]
  });
  if (tab) await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
}
