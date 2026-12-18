import {
  fetchCatalogVersion,
  fetchSmartEduCatalog
} from "../shared/catalog";
import {
  CATALOG_CACHE_KEY,
  CATALOG_CACHE_SCHEMA_VERSION,
  LEGACY_CATALOG_CACHE_KEY,
  isCatalogCache,
  type CatalogCache
} from "../shared/catalog-cache";
import { runConcurrentBatch } from "../shared/batch";
import {
  credentialsMatch,
  readWebsiteSession,
  type WebsiteSession
} from "../shared/auth-token";
import { createSmartEduAuthorization } from "../shared/mac-auth";
import type {
  BatchDownloadProgressMessage,
  BatchDownloadResource,
  BatchDownloadResult,
  CatalogResponse,
  DownloadCurrentPageResponse,
  DownloadResourcesResponse,
  ExtensionRequest,
  ExtensionResponse,
  TokenStatusChangedMessage
} from "../shared/messages";
import {
  clearCredential,
  readSession,
  saveCredential,
  type SessionCredential
} from "../shared/storage";
import {
  parseSmartEduResource,
  parseSmartEduResourceFromParams,
  type ParsedSmartEduResource
} from "../shared/smartedu";

const AUTH_REDIRECT_MS = 30_000;
const MATERIAL_URL = "https://basic.smartedu.cn/tchMaterial";
const LOGIN_TAB_KEY = "smarteduLoginTab";
const BATCH_DOWNLOAD_CONCURRENCY = 3;
const LOGIN_REQUIRED = "请先登录智慧教育平台并刷新授权后再下载。";

let memoryCatalog: CatalogCache | undefined;

chrome.runtime.onMessage.addListener((request: ExtensionRequest, sender, sendResponse) => {
  handleRequest(request, sender)
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    });

  return true;
});

async function handleRequest(
  request: ExtensionRequest,
  sender: chrome.runtime.MessageSender
): Promise<ExtensionResponse> {
  switch (request.type) {
    case "downloadCurrentPage":
      return downloadCurrentPage(request.pageUrl);

    case "downloadResource":
      return downloadResource(request.contentId, request.contentType);

    case "downloadResources":
      return downloadResources(request.jobId, request.resources);

    case "saveCredential": {
      const credential = sender.origin === "https://auth.smartedu.cn"
        ? { ...request.credential, pendingUntil: Date.now() + AUTH_REDIRECT_MS }
        : request.credential;
      await enqueueUpdate(async () => updateCredential(await readSession(), credential));
      return { ok: true };
    }

    case "getTokenStatus": {
      const startLogin = await consumeLoginTab(sender);
      const status = await syncWebsite(request.website);
      if (startLogin && !status.hasToken) return { ok: true, ...status, startLogin: true };
      return { ok: true, ...status };
    }

    case "clearToken":
      await enqueueUpdate(async () => {
        const current = await readSession();
        if (!request.previousAccessToken || request.previousAccessToken === current.credential?.accessToken) {
          await updateCredential(current, undefined);
        }
      });
      return { ok: true };

    case "openLoginPage": {
      if ((await syncWebsite()).hasToken) return { ok: true, loginPageOpened: false };
      // Starting at the textbook site lets it set its own return URL. Opening
      // the standalone auth URL instead sends the user to the general portal.
      const tab = await chrome.tabs.create({ url: MATERIAL_URL });
      await chrome.storage.session.set({ [LOGIN_TAB_KEY]: { id: tab.id, createdAt: Date.now() } });
      return { ok: true, loginPageOpened: true };
    }

    case "getCatalog":
      return getCatalog(request.forceRefresh);
  }
}

async function consumeLoginTab(sender: chrome.runtime.MessageSender): Promise<boolean> {
  if (sender.tab?.id === undefined || sender.url?.split(/[?#]/)[0] !== MATERIAL_URL) return false;
  const { [LOGIN_TAB_KEY]: pending } = await chrome.storage.session.get<{
    [LOGIN_TAB_KEY]?: { id: number; createdAt: number };
  }>(LOGIN_TAB_KEY);
  if (pending?.id !== sender.tab.id) return false;
  await chrome.storage.session.remove([LOGIN_TAB_KEY]);
  return Date.now() - pending.createdAt < 60_000;
}

async function downloadResources(
  jobId: string,
  requestedResources: BatchDownloadResource[]
): Promise<DownloadResourcesResponse> {
  try {
    await checkDownloadSession();
  } catch (error) {
    return { ok: false, jobId, error: formatError(error) };
  }

  const resources = dedupeResources(requestedResources);
  let succeeded = 0;
  let failed = 0;
  const settled = await runConcurrentBatch(
    resources,
    BATCH_DOWNLOAD_CONCURRENCY,
    async (resource): Promise<BatchDownloadResult> => {
      const parsed = await parseSmartEduResourceFromParams(
        {
          contentId: resource.contentId,
          contentType: resource.contentType || "assets_document"
        }
      );
      const response = await startDownload(parsed);
      return {
        contentId: resource.contentId,
        ok: true,
        title: response.title,
        filename: response.filename,
        downloadId: response.downloadId
      };
    },
    async ({ completed, total, result }) => {
      if (result.status === "fulfilled") {
        succeeded += 1;
      } else {
        failed += 1;
      }

      const progress: BatchDownloadProgressMessage = {
        type: "batchDownloadProgress",
        jobId,
        completed,
        total,
        succeeded,
        failed
      };
      try {
        await chrome.runtime.sendMessage(progress);
      } catch {
        // The popup may have been closed while the background queue continues.
      }
    }
  );

  const results = settled.map((result, index): BatchDownloadResult => {
    if (result.status === "fulfilled") {
      return result.value;
    }

    return {
      contentId: resources[index].contentId,
      ok: false,
      error: formatError(result.reason)
    };
  });

  return { ok: true, jobId, results };
}

function dedupeResources(resources: BatchDownloadResource[]): BatchDownloadResource[] {
  const seen = new Set<string>();
  return resources.filter((resource) => {
    const contentId = resource.contentId.trim();
    if (!contentId || seen.has(contentId)) {
      return false;
    }

    seen.add(contentId);
    return true;
  });
}

async function downloadCurrentPage(pageUrl: string): Promise<DownloadCurrentPageResponse> {
  await checkDownloadSession();
  const resource = await parseSmartEduResource(pageUrl);
  return startDownload(resource);
}

async function downloadResource(
  contentId: string,
  contentType: string
): Promise<DownloadCurrentPageResponse> {
  await checkDownloadSession();
  const resource = await parseSmartEduResourceFromParams(
    {
      contentId,
      contentType: contentType || "assets_document"
    }
  );

  return startDownload(resource);
}

async function startDownload(
  resource: ParsedSmartEduResource
): Promise<DownloadCurrentPageResponse> {
  // A batch may have lost authorization while its metadata was loading.
  const { credential, status } = await readSession();
  if (!credential || !status.hasToken) throw new Error(LOGIN_REQUIRED);
  const authorization = await createSmartEduAuthorization(resource.downloadUrl, credential);
  const downloadId = await chrome.downloads.download({
    url: resource.downloadUrl,
    filename: resource.filename,
    conflictAction: "uniquify",
    saveAs: false,
    headers: [{ name: "X-ND-AUTH", value: authorization }]
  });

  return {
    ok: true,
    title: resource.title,
    filename: resource.filename,
    downloadId
  };
}

async function checkDownloadSession(): Promise<void> {
  if (!(await syncWebsite()).hasToken) throw new Error(LOGIN_REQUIRED);
}

async function getCatalog(forceRefresh = false): Promise<CatalogResponse> {
  const cached = await readCachedCatalog();
  if (cached && !forceRefresh) {
    return toCatalogResponse(cached, true);
  }

  try {
    const version = await fetchCatalogVersion();

    if (cached?.moduleVersion === version.moduleVersion) {
      memoryCatalog = cached;
      return toCatalogResponse(cached, true);
    }

    const fresh = await fetchSmartEduCatalog(version);
    const nextCache: CatalogCache = {
      ...fresh,
      schemaVersion: CATALOG_CACHE_SCHEMA_VERSION,
      updatedAt: new Date().toISOString()
    };

    await saveCachedCatalog(nextCache);
    return toCatalogResponse(nextCache, false);
  } catch (error) {
    if (cached) {
      return {
        ...toCatalogResponse(cached, true),
        error: `目录接口暂时不可用，已使用本地缓存。${formatError(error)}`
      };
    }

    return {
      ok: false,
      error: formatError(error)
    };
  }
}

async function readCachedCatalog(): Promise<CatalogCache | undefined> {
  if (memoryCatalog) {
    return memoryCatalog;
  }

  const result = await chrome.storage.local.get([CATALOG_CACHE_KEY, LEGACY_CATALOG_CACHE_KEY]);
  if (result[LEGACY_CATALOG_CACHE_KEY] !== undefined) {
    await chrome.storage.local.remove(LEGACY_CATALOG_CACHE_KEY);
  }
  const candidate = result[CATALOG_CACHE_KEY];

  if (isCatalogCache(candidate)) {
    memoryCatalog = candidate;
    return candidate;
  }

  return undefined;
}

async function saveCachedCatalog(cache: CatalogCache): Promise<void> {
  memoryCatalog = cache;
  await chrome.storage.local.set({ [CATALOG_CACHE_KEY]: cache });
}

function toCatalogResponse(cache: CatalogCache, fromCache: boolean): CatalogResponse {
  return {
    ok: true,
    books: cache.books,
    updatedAt: cache.updatedAt,
    fromCache
  };
}

async function notifyMaterialPagesTokenStatus(status: Omit<TokenStatusChangedMessage, "type">): Promise<void> {
  const message: TokenStatusChangedMessage = {
    type: "tokenStatusChanged",
    ...status
  };
  // The popup only receives runtime messages while open.
  void chrome.runtime.sendMessage(message).catch(() => {});
  const tabs = await chrome.tabs.query({
    url: "https://basic.smartedu.cn/tchMaterial*"
  });

  await Promise.all(
    tabs.map(async (tab) => {
      if (!tab.id) {
        return;
      }

      try {
        await chrome.tabs.sendMessage(tab.id, message);
      } catch {
        // The tab may not have the content script yet; static injection covers normal loads.
      }
    })
  );
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Serialize session writes so that a slow tab scan cannot undo a later logout.
let pendingUpdate = Promise.resolve();
function enqueueUpdate<T>(operation: () => Promise<T>): Promise<T> {
  const result = pendingUpdate.then(operation);
  pendingUpdate = result.then(() => {}, () => {});
  return result;
}

async function updateCredential(current: Awaited<ReturnType<typeof readSession>>, next?: SessionCredential) {
  const { credential, status } = current;
  if (credentialsMatch(credential, next) && credential?.pendingUntil === next?.pendingUntil) return status;
  if (next) await saveCredential(next);
  else await clearCredential();
  const updated = await readSession();
  await notifyMaterialPagesTokenStatus(updated.status);
  return updated.status;
}

function syncWebsite(website?: WebsiteSession) {
  return enqueueUpdate(async () => {
    const snapshot = website ?? await readOpenWebsite();
    const current = await readSession();
    // A closed tab is not a logout. Allow a fresh login to finish redirecting.
    if (current.status.hasToken && (!snapshot || (!snapshot.credential && current.credential?.pendingUntil))) {
      return current.status;
    }
    return updateCredential(current, snapshot?.credential);
  });
}

async function readOpenWebsite(): Promise<WebsiteSession | undefined> {
  // The textbook site owns the session. Never restore a token left on the login page.
  const tabs = await chrome.tabs.query({ url: "https://basic.smartedu.cn/*" });
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const [page] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readWebsiteSession
      });
      if (page?.result) return page.result;
    } catch {
      // Closing a tab or blocking injection does not mean the user logged out.
    }
  }
  return undefined;
}
