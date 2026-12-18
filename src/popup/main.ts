import type { BookItem } from "../shared/catalog";
import type {
  BatchDownloadProgressMessage,
  CatalogResponse,
  DownloadCurrentPageResponse,
  DownloadResourceResponse,
  DownloadResourcesResponse,
  OpenLoginPageResponse,
  TokenStatusChangedMessage,
  TokenStatusResponse
} from "../shared/messages";
import alipaySupportQrUrl from "../assets/alipay-support-qr.png";
import wechatSupportQrUrl from "../assets/wechat-support-qr.png";
import { BookSelection } from "./selection";
import { BookClassroomPanel } from "./book-classroom-panel";
import { icon } from "../shared/icons";
import "./styles.css";
import "../shared/classroom-panel.css";

const MAX_RESULTS = 30;
const FILTER_KEYS = ["stage", "subject", "grade", "publisher", "volume"] as const;

type FilterKey = (typeof FILTER_KEYS)[number];

const FILTER_LABELS: Record<FilterKey, string> = {
  stage: "学段",
  subject: "学科",
  grade: "年级",
  publisher: "出版社/版本",
  volume: "册次"
};

let books: BookItem[] = [];
let booksById = new Map<string, BookItem>();
let filters = createEmptyFilters();
let catalogMeta: Pick<CatalogResponse, "updatedAt" | "fromCache" | "error"> = {};
const selection = new BookSelection();
let batchDownloading = false;
const extensionVersion = chrome.runtime.getManifest().version;
let bookClassroomPanel: BookClassroomPanel | undefined;
let expandedBookId: string | undefined;

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
  <section class="shell">
    <header class="header">
      <h1>智慧教育平台课本下载助手 <span class="version">v${extensionVersion}</span></h1>
      <span class="badge" id="tokenStatus">正在读取授权</span>
    </header>

    <main id="panel"><div class="loading">正在读取授权...</div></main>
    <p class="message" id="message" aria-live="polite"></p>

    <footer class="support">
      <details>
        <summary>联系与支持</summary>
        <div class="support-content">
          <p class="support-email">
            <span>联系开发者</span>
            <a href="mailto:linc74030@gmail.com">linc74030@gmail.com</a>
          </p>
          <div class="support-payment">
            <p>如果我的扩展帮到了你，欢迎打赏一瓶肥宅快乐水，不打赏也不影响扩展功能！</p>
            <div class="payment-options">
              <figure class="payment-option">
                <img
                  data-src="${alipaySupportQrUrl}"
                  alt="支付宝支持开发者二维码"
                  width="164"
                  height="162"
                  loading="lazy"
                  decoding="async"
                >
                <figcaption>支付宝</figcaption>
              </figure>
              <figure class="payment-option">
                <img
                  data-src="${wechatSupportQrUrl}"
                  alt="微信支持开发者二维码"
                  width="164"
                  height="165"
                  loading="lazy"
                  decoding="async"
                >
                <figcaption>微信</figcaption>
              </figure>
            </div>
          </div>
        </div>
      </details>
    </footer>
  </section>
`;

const tokenStatus = getElement("#tokenStatus");
const panel = getElement("#panel");
const message = getElement("#message");
const supportDetails = document.querySelector<HTMLDetailsElement>(".support details");

supportDetails?.addEventListener("toggle", loadSupportImages, { once: true });
chrome.runtime.onMessage.addListener((event: TokenStatusChangedMessage) => {
  if (event.type !== "tokenStatusChanged") return;
  if (!event.hasToken) {
    renderLoggedOut();
    setMessage("");
  } else if (panel.querySelector("#openLogin")) {
    renderLoggedIn({ ok: true, ...event });
    void loadCatalog();
  }
});
requestAnimationFrame(() => {
  void initialize();
});

function loadSupportImages(): void {
  if (!supportDetails?.open) {
    return;
  }

  for (const image of supportDetails.querySelectorAll<HTMLImageElement>("img[data-src]")) {
    image.src = image.dataset.src ?? "";
    image.removeAttribute("data-src");
  }
}

async function initialize(): Promise<void> {
  setMessage("");

  try {
    const status = await getTokenStatus();
    if (status.ok && status.hasToken) {
      renderLoggedIn(status);
      await loadCatalog();
      return;
    }

    renderLoggedOut(status);
  } catch (error) {
    tokenStatus.textContent = "异常 · 授权读取失败";
    renderLoggedOutActions();
    setMessage(error instanceof Error ? error.message : String(error));
  }
}

function renderLoggedOut(status?: TokenStatusResponse): void {
  tokenStatus.textContent = "未登录 · 未获取完整授权";
  tokenStatus.title = status?.updatedAt
    ? `上次捕获：${formatDate(status.updatedAt)}`
    : "当前会话没有完整的下载授权";
  books = [];
  booksById.clear();
  filters = createEmptyFilters();
  catalogMeta = {};
  selection.clear();
  batchDownloading = false;
  renderLoggedOutActions();
}

function renderLoggedOutActions(): void {
  closeBookClassroom();
  panel.innerHTML = `
    <section class="login-panel">
      <h2>登录后可下载课本</h2>
      <p>扩展会自动获取网站已有的有效登录授权；尚未登录时，请前往智慧教育平台登录。</p>
      <button id="openLogin" type="button">前往登录 / 刷新授权</button>
    </section>
  `;

  getButton("#openLogin").addEventListener("click", () => {
    void openLoginPage();
  });
}

function renderLoggedIn(status: TokenStatusResponse): void {
  tokenStatus.textContent = "已登录 · 下载授权已获取";
  tokenStatus.title = status.updatedAt
    ? `捕获时间：${formatDate(status.updatedAt)}`
    : "当前会话已捕获完整下载授权";
  panel.innerHTML = `
    <div class="actions">
      <button id="downloadCurrent" type="button">下载当前页 PDF</button>
      <button id="refreshAuth" type="button" class="secondary">刷新授权</button>
      <button id="clearToken" type="button" class="ghost">清除授权</button>
    </div>
    <div class="catalog-layout" id="catalogLayout">
      <section class="catalog" id="catalogPanel">
        <div class="loading">正在加载教材目录...</div>
      </section>
      <section class="book-classroom" id="bookClassroomPanel" aria-label="同步课堂资料" hidden></section>
    </div>
  `;

  getButton("#downloadCurrent").addEventListener("click", () => {
    void downloadCurrentTab();
  });
  getButton("#refreshAuth").addEventListener("click", () => {
    void openLoginPage();
  });
  getButton("#clearToken").addEventListener("click", () => {
    void clearSavedToken();
  });
}

async function loadCatalog(forceRefresh = false): Promise<void> {
  closeBookClassroom();
  const catalogPanel = getElement("#catalogPanel");
  catalogPanel.innerHTML = `<div class="loading">正在加载教材目录...</div>`;

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "getCatalog",
      forceRefresh
    })) as CatalogResponse;

    if (!catalogPanel.isConnected) return;
    if (!response.ok) {
      throw new Error(response.error ?? "目录加载失败。");
    }

    books = response.books ?? [];
    booksById = new Map(books.map((book) => [book.contentId, book]));
    selection.retain(books.map((book) => book.contentId));
    catalogMeta = {
      updatedAt: response.updatedAt,
      fromCache: response.fromCache,
      error: response.error
    };
    filters = normalizeFilters(filters);
    renderCatalogBrowser();
  } catch (error) {
    if (!catalogPanel.isConnected) return;
    renderCatalogError(error instanceof Error ? error.message : String(error));
  }
}

function renderCatalogBrowser(): void {
  closeBookClassroom();
  const catalogPanel = getElement("#catalogPanel");
  const { activeFilterCount, matchedBooks, visibleBooks } = getCatalogView();

  catalogPanel.innerHTML = `
    <div class="catalog-head">
      <div>
        <h2>选择课本</h2>
        <p>${formatCatalogMeta()}</p>
      </div>
      <button id="reloadCatalog" type="button" class="ghost small">刷新目录</button>
    </div>

    ${catalogMeta.error ? `<div class="notice">${escapeHtml(catalogMeta.error)}</div>` : ""}

    <p class="auth-help">
      下载失败时，如遇到“需要授权”等错误，请尝试刷新授权，或清除授权后重新登录；仍有问题可联系开发者。
    </p>

    <div class="filters">
      ${FILTER_KEYS.map(renderFilterSelect).join("")}
    </div>

    <div class="result-summary" id="resultSummary">${renderResultSummary(activeFilterCount, matchedBooks.length)}</div>
    <div id="selectionSlot">${renderSelectionToolbar(activeFilterCount, visibleBooks)}</div>
    <div class="results" id="results">
      ${renderResults(activeFilterCount, visibleBooks, matchedBooks.length)}
    </div>
  `;

  catalogPanel.addEventListener("change", handleCatalogChange);
  catalogPanel.addEventListener("click", handleCatalogClick);
  catalogPanel.addEventListener("error", handleCatalogImageError, true);
  updateSelectionControls(visibleBooks);
}

function updateCatalogBrowser(): void {
  closeBookClassroom();
  const catalogPanel = getElement("#catalogPanel");
  const { activeFilterCount, matchedBooks, visibleBooks } = getCatalogView();

  for (const select of catalogPanel.querySelectorAll<HTMLSelectElement>("select[data-filter]")) {
    const key = select.dataset.filter as FilterKey;
    select.innerHTML = renderFilterOptions(key);
    select.value = filters[key];
  }

  getElement("#resultSummary").textContent = renderResultSummary(
    activeFilterCount,
    matchedBooks.length
  );
  getElement("#selectionSlot").innerHTML = renderSelectionToolbar(
    activeFilterCount,
    visibleBooks
  );
  getElement("#results").innerHTML = renderResults(
    activeFilterCount,
    visibleBooks,
    matchedBooks.length
  );
  updateSelectionControls(visibleBooks);
}

function getCatalogView(): {
  activeFilterCount: number;
  matchedBooks: BookItem[];
  visibleBooks: BookItem[];
} {
  const activeFilterCount = FILTER_KEYS.filter((key) => filters[key]).length;
  const matchedBooks = activeFilterCount > 0
    ? books.filter((book) => matchesFilters(book))
    : [];

  return {
    activeFilterCount,
    matchedBooks,
    visibleBooks: matchedBooks.slice(0, MAX_RESULTS)
  };
}

function handleCatalogChange(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.dataset.filter) {
    const key = target.dataset.filter as FilterKey;
    filters[key] = target.value;
    filters = normalizeFilters(filters);
    setMessage("");
    updateCatalogBrowser();
    return;
  }

  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  const visibleBooks = getCatalogView().visibleBooks;
  if (target.id === "selectVisible") {
    selection.setMany(
      visibleBooks.map((book) => book.contentId),
      target.checked
    );
  } else if (target.dataset.selectContentId) {
    selection.set(target.dataset.selectContentId, target.checked);
  } else {
    return;
  }

  updateSelectionControls(visibleBooks);
}

function handleCatalogClick(event: MouseEvent): void {
  const target = event.target;
  const button = target instanceof Element
    ? target.closest<HTMLButtonElement>("button")
    : undefined;
  if (!button) {
    return;
  }

  const moreId = button.dataset.moreContentId;
  if (moreId) {
    const book = booksById.get(moreId);
    if (book) toggleBookClassroom(book, button);
    return;
  }

  if (button.id === "reloadCatalog") {
    void loadCatalog(true);
    return;
  }

  const visibleBooks = getCatalogView().visibleBooks;
  if (button.id === "clearSelected") {
    selection.clear();
    updateSelectionControls(visibleBooks);
    return;
  }

  if (button.id === "downloadSelected") {
    void downloadSelectedBooks(visibleBooks);
    return;
  }

  const contentId = button.dataset.contentId;
  const book = contentId ? booksById.get(contentId) : undefined;
  if (book) {
    void downloadBook(book, button);
  }
}

function closeBookClassroom(restoreFocus = false): void {
  bookClassroomPanel?.destroy();
  bookClassroomPanel = undefined;
  expandedBookId = undefined;
  document.body.classList.remove("has-book-classroom");
  document.body.style.removeProperty("--textbook-width");
  const root = document.querySelector<HTMLElement>("#bookClassroomPanel");
  if (root) root.hidden = true;
  for (const button of document.querySelectorAll<HTMLButtonElement>('.book-more[aria-expanded="true"]')) {
    button.setAttribute("aria-expanded", "false");
    button.closest(".result")?.classList.remove("is-expanded");
    if (restoreFocus) button.focus();
  }
}

function toggleBookClassroom(book: BookItem, button: HTMLButtonElement): void {
  const wasOpen = expandedBookId === book.contentId;
  closeBookClassroom();
  if (wasOpen) return;
  const textbookWidth = getElement("#catalogPanel").getBoundingClientRect().width;
  if (textbookWidth) document.body.style.setProperty("--textbook-width", `${textbookWidth}px`);
  expandedBookId = book.contentId;
  button.setAttribute("aria-expanded", "true");
  button.closest(".result")?.classList.add("is-expanded");
  document.body.classList.add("has-book-classroom");
  const root = getElement("#bookClassroomPanel");
  root.hidden = false;
  bookClassroomPanel = new BookClassroomPanel(root, book, (request) => chrome.runtime.sendMessage(request),
    true, () => closeBookClassroom(true));
  void bookClassroomPanel.load();
}

function handleCatalogImageError(event: Event): void {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.matches(".book-cover img")) {
    return;
  }

  image.hidden = true;
  image.parentElement?.classList.add("is-missing");
}

function renderCatalogError(error: string): void {
  const catalogPanel = getElement("#catalogPanel");
  catalogPanel.innerHTML = `
    <section class="empty-state">
      <h2>目录加载失败</h2>
      <p>${escapeHtml(error)}</p>
      <button id="retryCatalog" type="button">重试</button>
    </section>
  `;

  getButton("#retryCatalog").addEventListener("click", () => {
    void loadCatalog();
  });
}

function renderFilterSelect(key: FilterKey): string {
  return `
    <label class="filter">
      <span>${FILTER_LABELS[key]}</span>
      <select data-filter="${key}">
        ${renderFilterOptions(key)}
      </select>
    </label>
  `;
}

function renderFilterOptions(key: FilterKey): string {
  const selectedValue = filters[key];
  const options = getOptionsForWithFilters(key, filters)
    .map(
      (option) =>
        `<option value="${escapeHtml(option)}" ${option === selectedValue ? "selected" : ""}>${escapeHtml(option)}</option>`
    )
    .join("");

  return `<option value="">全部</option>${options}`;
}

function renderResultSummary(activeFilterCount: number, total: number): string {
  if (activeFilterCount === 0) {
    return "选择至少一个筛选条件后显示匹配课本。";
  }

  if (total === 0) {
    return "没有找到匹配课本。";
  }

  return total > MAX_RESULTS
    ? `共 ${total} 本，显示前 ${MAX_RESULTS} 本。继续缩小筛选可更快定位。`
    : `共 ${total} 本匹配课本。`;
}

function renderSelectionToolbar(activeFilterCount: number, visibleBooks: BookItem[]): string {
  if (activeFilterCount === 0 && selection.size === 0) {
    return "";
  }

  if (visibleBooks.length === 0 && selection.size === 0) {
    return "";
  }

  return `
    <div class="selection-toolbar" aria-label="批量下载工具栏">
      <label class="select-visible-label">
        <input id="selectVisible" type="checkbox" ${batchDownloading ? "disabled" : ""}>
        <span>全选当前显示</span>
      </label>
      <span class="selection-count" id="selectionCount">已选 ${selection.size} 本</span>
      <div class="selection-actions">
        <button id="clearSelected" type="button" class="ghost small">清除</button>
        <button id="downloadSelected" type="button" class="small">下载所选</button>
      </div>
    </div>
  `;
}

function renderResults(activeFilterCount: number, visibleBooks: BookItem[], total: number): string {
  if (activeFilterCount === 0) {
    return `<div class="empty-state compact">先选择学段、学科或年级。</div>`;
  }

  if (total === 0) {
    return `<div class="empty-state compact">换一组筛选条件试试。</div>`;
  }

  return visibleBooks
    .map(
      (book) => `
        <article class="result">
          <input
            type="checkbox"
            class="book-checkbox"
            data-select-content-id="${escapeHtml(book.contentId)}"
            aria-label="选择 ${escapeHtml(book.title)}"
            ${selection.has(book.contentId) ? "checked" : ""}
            ${batchDownloading ? "disabled" : ""}
          >
          <div class="book-cover ${book.coverUrl ? "" : "is-missing"}">
            ${
              book.coverUrl
                ? `<img src="${escapeHtml(book.coverUrl)}" alt="${escapeHtml(book.title)}封面" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
                : ""
            }
            <span>暂无封面</span>
          </div>
          <div class="result-copy">
            <h3>${escapeHtml(book.title)}</h3>
            <p>${escapeHtml(formatBookMeta(book))}</p>
          </div>
          <div class="book-actions"><button
            type="button"
            class="download-book"
            data-content-id="${escapeHtml(book.contentId)}"
            ${batchDownloading ? "disabled" : ""}
          >
            下载
          </button>
          <button type="button" class="book-more" data-more-content-id="${escapeHtml(book.contentId)}"
            aria-label="更多：${escapeHtml(book.title)}的同步课堂资料" title="同步课堂资料"
            aria-expanded="false" aria-controls="bookClassroomPanel">${icon("more")}</button></div>
        </article>
      `
    )
    .join("");
}

function updateSelectionControls(visibleBooks: BookItem[]): void {
  const catalogPanel = document.querySelector<HTMLElement>("#catalogPanel");
  if (!catalogPanel) {
    return;
  }

  for (const checkbox of catalogPanel.querySelectorAll<HTMLInputElement>("input[data-select-content-id]")) {
    const contentId = checkbox.dataset.selectContentId;
    checkbox.checked = Boolean(contentId && selection.has(contentId));
    checkbox.disabled = batchDownloading;
  }

  const visibleIds = visibleBooks.map((book) => book.contentId);
  const selectedVisible = visibleIds.filter((contentId) => selection.has(contentId)).length;
  const selectVisible = catalogPanel.querySelector<HTMLInputElement>("#selectVisible");
  if (selectVisible) {
    selectVisible.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
    selectVisible.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
    selectVisible.disabled = batchDownloading || visibleIds.length === 0;
  }

  const selectionCount = catalogPanel.querySelector<HTMLElement>("#selectionCount");
  if (selectionCount) {
    selectionCount.textContent = `已选 ${selection.size} 本`;
  }

  const clearButton = catalogPanel.querySelector<HTMLButtonElement>("#clearSelected");
  if (clearButton) {
    clearButton.disabled = batchDownloading || selection.size === 0;
  }

  const downloadButton = catalogPanel.querySelector<HTMLButtonElement>("#downloadSelected");
  if (downloadButton) {
    downloadButton.disabled = batchDownloading || selection.size === 0;
    downloadButton.textContent = batchDownloading ? "处理中..." : `下载所选 (${selection.size})`;
  }

  for (const button of catalogPanel.querySelectorAll<HTMLButtonElement>(".download-book")) {
    button.disabled = batchDownloading;
  }

  for (const select of catalogPanel.querySelectorAll<HTMLSelectElement>("select[data-filter]")) {
    select.disabled = batchDownloading;
  }

  const reloadButton = catalogPanel.querySelector<HTMLButtonElement>("#reloadCatalog");
  if (reloadButton) {
    reloadButton.disabled = batchDownloading;
  }

}

async function downloadCurrentTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.url) {
    setMessage("没有找到当前标签页 URL。");
    return;
  }

  if (!tab.url.startsWith("https://basic.smartedu.cn/tchMaterial/detail")) {
    setMessage("请先切换到智慧教育平台的课本详情页。");
    return;
  }

  const button = getButton("#downloadCurrent");
  button.disabled = true;
  setMessage("正在解析当前页面...");

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "downloadCurrentPage",
      pageUrl: tab.url
    })) as DownloadCurrentPageResponse;

    if (!response.ok) {
      throw new Error(response.error ?? "下载失败。");
    }

    setMessage(response.filename ? `已开始下载：${response.filename}` : "已开始下载。");
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  } finally {
    button.disabled = false;
  }
}

async function downloadBook(book: BookItem, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  setMessage(`正在解析：${book.title}`);

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "downloadResource",
      contentId: book.contentId,
      contentType: book.contentType
    })) as DownloadResourceResponse;

    if (!response.ok) {
      throw new Error(response.error ?? "下载失败。");
    }

    setMessage(response.filename ? `已开始下载：${response.filename}` : "已开始下载。");
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  } finally {
    button.disabled = false;
  }
}

async function downloadSelectedBooks(visibleBooks: BookItem[]): Promise<void> {
  const selectedBooks = books.filter((book) => selection.has(book.contentId));
  if (selectedBooks.length === 0 || batchDownloading) {
    return;
  }

  batchDownloading = true;
  updateSelectionControls(visibleBooks);
  const jobId = crypto.randomUUID();

  const progressListener = (message: BatchDownloadProgressMessage): void => {
    if (message.type !== "batchDownloadProgress" || message.jobId !== jobId) {
      return;
    }

    setMessage(
      `正在处理 ${message.completed}/${message.total}：已开始 ${message.succeeded} 本，失败 ${message.failed} 本。`
    );
  };
  chrome.runtime.onMessage.addListener(progressListener);

  try {
    setMessage(`正在处理 ${selectedBooks.length} 本课本...`);
    const response = (await chrome.runtime.sendMessage({
      type: "downloadResources",
      jobId,
      resources: selectedBooks.map((book) => ({
        contentId: book.contentId,
        contentType: book.contentType
      }))
    })) as DownloadResourcesResponse;

    if (!response.ok) {
      throw new Error(response.error ?? "批量下载失败。");
    }

    const results = response.results ?? [];
    const succeeded = results.filter((result) => result.ok);
    const failed = results.filter((result) => !result.ok);
    selection.deleteMany(succeeded.map((result) => result.contentId));

    if (failed.length === 0) {
      setMessage(`已开始下载 ${succeeded.length} 本课本。`);
    } else {
      const firstFailed = books.find((book) => book.contentId === failed[0].contentId);
      setMessage(
        `已开始 ${succeeded.length} 本，失败 ${failed.length} 本。${firstFailed ? `首个失败：${firstFailed.title}` : "失败项已保留，可重试。"}`
      );
    }
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  } finally {
    chrome.runtime.onMessage.removeListener(progressListener);
    batchDownloading = false;
    if (panel.querySelector("#results")) updateCatalogBrowser();
  }
}

async function getTokenStatus(): Promise<TokenStatusResponse> {
  return (await chrome.runtime.sendMessage({
    type: "getTokenStatus"
  })) as TokenStatusResponse;
}

async function openLoginPage(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({ type: "openLoginPage" }) as OpenLoginPageResponse | undefined;
    if (!response?.ok) throw new Error(response?.error || "读取登录授权失败，请重试。");
    if (response.loginPageOpened === false) {
      setMessage("已获取网站现有登录授权。");
      return;
    }
    setMessage("已打开登录页。登录完成后重新打开此面板即可使用下载功能。");
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error));
  }
}

async function clearSavedToken(): Promise<void> {
  await chrome.runtime.sendMessage({ type: "clearToken" });
  setMessage("已清除当前会话中的下载授权。");
  renderLoggedOut();
}

function normalizeFilters(nextFilters: Record<FilterKey, string>): Record<FilterKey, string> {
  const normalized = { ...nextFilters };
  let changed = true;

  while (changed) {
    changed = false;
    for (const key of FILTER_KEYS) {
      if (!normalized[key]) {
        continue;
      }

      const available = getOptionsForWithFilters(key, normalized);
      if (!available.includes(normalized[key])) {
        normalized[key] = "";
        changed = true;
      }
    }
  }

  return normalized;
}

function getOptionsForWithFilters(
  key: FilterKey,
  scopedFilters: Record<FilterKey, string>
): string[] {
  const seen = new Set<string>();
  const options: string[] = [];

  for (const book of books) {
    const matchesOtherFilters = FILTER_KEYS.every((filterKey) => {
      if (filterKey === key) {
        return true;
      }

      const selectedValue = scopedFilters[filterKey];
      return !selectedValue || getBookFilterValue(book, filterKey) === selectedValue;
    });

    if (!matchesOtherFilters) {
      continue;
    }

    const value = getBookFilterValue(book, key);
    if (value && !seen.has(value)) {
      seen.add(value);
      options.push(value);
    }
  }

  return options;
}

function matchesFilters(book: BookItem): boolean {
  return FILTER_KEYS.every((key) => !filters[key] || getBookFilterValue(book, key) === filters[key]);
}

function getBookFilterValue(book: BookItem, key: FilterKey): string {
  if (key === "volume") {
    return book.volume ?? "其他册次";
  }

  return book[key] ?? "";
}

function formatBookMeta(book: BookItem): string {
  return FILTER_KEYS.map((key) => getBookFilterValue(book, key)).filter(Boolean).join(" / ");
}

function formatCatalogMeta(): string {
  const source = catalogMeta.fromCache ? "本地缓存" : "平台目录";
  const updatedAt = catalogMeta.updatedAt ? `，${formatDate(catalogMeta.updatedAt)}` : "";
  return `${books.length} 本课本，来自${source}${updatedAt}`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN");
}

function createEmptyFilters(): Record<FilterKey, string> {
  return {
    stage: "",
    subject: "",
    grade: "",
    publisher: "",
    volume: ""
  };
}

function getElement(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Missing element: ${selector}`);
  }

  return element;
}

function getButton(selector: string): HTMLButtonElement {
  const element = document.querySelector<HTMLButtonElement>(selector);
  if (!element) {
    throw new Error(`Missing button: ${selector}`);
  }

  return element;
}

function setMessage(text: string): void {
  message.textContent = text;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}
