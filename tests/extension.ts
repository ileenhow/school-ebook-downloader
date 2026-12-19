import { vi } from "vitest";
import type { ExtensionRequest, ExtensionResponse } from "../src/shared/messages";
import type { VideoReply, VideoRequest } from "../src/shared/video-jobs";

type Request = ExtensionRequest | VideoRequest;
type Reply = ExtensionResponse | VideoReply;
type Listener = (request: Request, sender: chrome.runtime.MessageSender, reply: (response: Reply) => void) => void;

// Exercise the real background message handler with isolated Chrome APIs and no network access.
export async function loadExtension() {
  vi.resetModules();
  const session: Record<string, unknown> = {};
  const origin = "chrome-extension://test/";
  const offscreen = { id: "test", url: origin + "offscreen.html" };
  let listener: Listener;
  type DownloadListener = (delta: chrome.downloads.DownloadDelta) => void;
  const downloadListeners: DownloadListener[] = [];
  const onChanged: DownloadListener = delta => downloadListeners.forEach(listener => listener(delta));
  const fetch = vi.fn<typeof globalThis.fetch>();
  const download = vi.fn().mockResolvedValue(42);
  const sendMessage = vi.fn().mockResolvedValue({ ok: true });
  const executeScript = vi.fn();
  const tabs = { query: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 7 }), sendMessage: vi.fn() };
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("chrome", {
    runtime: {
      id: offscreen.id, getURL: (path: string) => origin + path,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" }, getContexts: async () => [{}],
      sendMessage, onMessage: { addListener: (fn: Listener) => { listener = fn; } }
    },
    tabs, scripting: { executeScript },
    downloads: {
      download, search: async () => [{ state: "in_progress" }],
      onChanged: { addListener: (fn: DownloadListener) => downloadListeners.push(fn) }
    },
    storage: { local: { get: async () => ({}) }, session: {
      get: async () => ({ ...session }),
      set: async (data: object) => { Object.assign(session, data); },
      remove: async (keys: string[]) => keys.forEach(key => delete session[key])
    } }
  });
  await import("../src/background/index");

  const request = (message: Request, sender: chrome.runtime.MessageSender = {}) =>
    new Promise<Reply>(resolve => listener(message, sender, resolve));
  return { request, session, tabs, executeScript, sendMessage, fetch, download, offscreen, onChanged };
}
