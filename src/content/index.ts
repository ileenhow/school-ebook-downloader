import { icon } from "../shared/icons";
import theme from "../shared/theme.css?inline";
import actions from "../shared/actions.css?inline";
import { setPdfAction } from "./pdf-action";
import type {
  DownloadCurrentPageResponse,
  TokenStatusChangedMessage,
  TokenStatusResponse
} from "../shared/messages";
import { CatalogPageController } from "./catalog-page";
import { onCatalogUpdated } from "../shared/catalog-cache";
import { readWebsiteSession } from "../shared/auth-token";
import { openWebsiteLogin, watchSession } from "./auth";
import { ClassroomPageController } from "./classroom-page";
import { isClassroomUrl } from "../shared/classroom";

(() => {
const website = readWebsiteSession();
watchSession(website);
if (location.hostname !== "basic.smartedu.cn") return;
if (!location.pathname.startsWith("/tchMaterial") && !isClassroomUrl(location.href)) return;

const ROOT_ID = "school-ebook-downloader-root";
const LISTENER_FLAG = "__schoolEbookDownloaderTokenListener";
const DETAIL_PATH = "/tchMaterial/detail";
const CATALOG_PATHS = new Set(["/tchMaterial", "/tchMaterial/", "/tchMaterial/dzjc/catalog"]);

type ContentWindow = Window &
  typeof globalThis & {
    [LISTENER_FLAG]?: boolean;
  };

type PanelElements = {
  shadow: ShadowRoot;
};

let catalogPageController: CatalogPageController | undefined;
let classroomPageController: ClassroomPageController | undefined;
let currentHasToken = false;
let lastPageUrl = window.location.href;

// React navigation can change both the route and the selected lesson without a reload.
const routeObserver = new MutationObserver(checkPageUrl);
routeObserver.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener("popstate", checkPageUrl);

function checkPageUrl(): void {
  if (lastPageUrl !== window.location.href) {
    lastPageUrl = window.location.href;
    renderForCurrentPage(currentHasToken);
  }
}

void renderFromTokenStatus();

const contentWindow = window as ContentWindow;
if (!contentWindow[LISTENER_FLAG]) {
  contentWindow[LISTENER_FLAG] = true;
  onCatalogUpdated(({ books }) => catalogPageController?.updateCatalog(books));
  chrome.runtime.onMessage.addListener((message: TokenStatusChangedMessage) => {
    if (message.type === "tokenStatusChanged") {
      renderForCurrentPage(message.hasToken);
    }
  });
}

async function renderFromTokenStatus(): Promise<void> {
  try {
    const status = (await chrome.runtime.sendMessage({
      type: "getTokenStatus",
      website
    })) as TokenStatusResponse;

    if (status.startLogin) openWebsiteLogin();
    renderForCurrentPage(status.ok && status.hasToken);
  } catch {
    renderForCurrentPage(false);
  }
}

function renderForCurrentPage(hasToken: boolean): void {
  currentHasToken = hasToken;
  if (isClassroomUrl(window.location.href)) {
    catalogPageController?.destroy();
    catalogPageController = undefined;
    removeDetailPanel();
    classroomPageController ??= new ClassroomPageController(document, (message) =>
      chrome.runtime.sendMessage(message)
    );
    void classroomPageController.update(window.location.href, hasToken);
    return;
  }
  classroomPageController?.destroy();
  classroomPageController = undefined;
  if (window.location.pathname === DETAIL_PATH) {
    catalogPageController?.destroy();
    catalogPageController = undefined;
    renderPanel(hasToken);
    return;
  }

  removeDetailPanel();
  if (!CATALOG_PATHS.has(window.location.pathname)) {
    catalogPageController?.destroy();
    catalogPageController = undefined;
    return;
  }

  if (!catalogPageController) {
    catalogPageController = new CatalogPageController(document, (message) =>
      chrome.runtime.sendMessage(message)
    );
    void catalogPageController.start(hasToken);
    return;
  }

  void catalogPageController.setHasToken(hasToken);
}

function renderPanel(hasToken: boolean): void {
  const { shadow } = ensureRoot();
  shadow.innerHTML = `
    <style>
      ${theme}
      ${actions}
      .panel {
        display: grid;
        gap: 10px;
        width: min(210px, calc(100vw - 44px));
        padding: 14px;
        border-radius: 13px;
        background: var(--paper);
        box-shadow: var(--popup-shadow);
      }
      strong, .status { display: flex; align-items: center; gap: 6px; line-height: 1.6; }
      strong { font-size: 14px; }
      .status { color: var(--subtle); font-size: 12px; overflow-wrap: anywhere; }
      [data-state="error"] + .status { color: var(--error); }
    </style>
    <section class="panel" aria-label="课本下载助手">
      ${
        hasToken
          ? `
            <button id="downloadButton" type="button"></button>
            <span class="status" id="statusText" role="status">已登录，可下载当前课本。</span>
          `
          : `
            <strong>${icon("lock")}登录后可下载</strong>
            <span class="status" id="statusText" role="status">请先登录智慧教育平台，再下载当前课本 PDF。</span>
            <button id="loginButton" type="button" class="school-ebook-action">前往登录${icon("arrow")}</button>
          `
      }
    </section>
  `;

  const downloadButton = shadow.querySelector<HTMLButtonElement>("#downloadButton");
  const loginButton = shadow.querySelector<HTMLButtonElement>("#loginButton");
  const statusText = shadow.querySelector<HTMLElement>("#statusText");

  if (downloadButton && statusText) {
    setPdfAction(downloadButton, "ready");
    downloadButton.addEventListener("click", () => { void downloadCurrentPage(downloadButton, statusText); });
  }

  loginButton?.addEventListener("click", () => {
    void chrome.runtime.sendMessage({ type: "openLoginPage" });
  });
}

function ensureRoot(): PanelElements {
  const existing = document.getElementById(ROOT_ID);
  if (existing?.shadowRoot) {
    return { shadow: existing.shadowRoot };
  }

  const host = document.createElement("div");
  host.id = ROOT_ID;
  const shadow = host.attachShadow({ mode: "open" });
  document.documentElement.append(host);

  return { shadow };
}

function removeDetailPanel(): void {
  document.getElementById(ROOT_ID)?.remove();
}

async function downloadCurrentPage(
  button: HTMLButtonElement,
  status: HTMLElement
): Promise<void> {
  setPdfAction(button, "busy");
  status.textContent = "正在读取教材文件…";

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "downloadCurrentPage",
      pageUrl: window.location.href
    })) as DownloadCurrentPageResponse;

    if (!response.ok) {
      throw new Error(response.error ?? "下载失败。");
    }

    setPdfAction(button, "success");
    status.textContent = response.filename ? `已开始下载：${response.filename}` : "已开始下载";
  } catch (error) {
    setPdfAction(button, "error");
    status.innerHTML = icon("alert");
    status.append(error instanceof Error ? error.message : String(error));
  }
}
})();
