import { bookFilterValue, FILTER_KEYS, type BookItem, type CatalogOptions, type FilterKey } from "../shared/catalog";
import { onCatalogUpdated } from "../shared/catalog-cache";
import type {
  BatchDownloadProgressMessage,
  CatalogOptionsResponse,
  CatalogResponse,
  DownloadResourceResponse,
  DownloadResourcesResponse,
  OpenLoginPageResponse,
  TokenStatusChangedMessage,
  TokenStatusResponse
} from "../shared/messages";
import alipaySupportQrUrl from "../assets/alipay-support-qr.png";
import wechatSupportQrUrl from "../assets/wechat-support-qr.png";
import { bookLabel } from "./book-label";
import { BookSelection } from "./selection";
import { BookClassroomPanel } from "./book-classroom-panel";
import { icon } from "../shared/icons";
import { SUPPORT_PROMPT_KEY } from "../shared/storage";
import logo from "./bookmark.svg";
import booksArt from "./books.svg";
import { loadingList, panelState } from "../shared/panel-state";
import "../shared/theme.css";
import "../shared/actions.css";
import "../shared/classroom-panel.css";
import "./styles.css";

const PAGE_SIZE = 30;
const CRITERIA_KEY = "lastBookCriteria";

const FILTER_LABELS: Record<FilterKey, string> = {
  stage: "学段",
  subject: "学科",
  grade: "年级",
  publisher: "版本",
  volume: "册次"
};

let books: BookItem[] = [];
let visibleBooks: BookItem[] = [];
let search = "";
let page = 1;
let booksById = new Map<string, BookItem>();
let filters = createEmptyFilters();
let initialOptions: CatalogOptions | undefined;
let catalogState: "idle" | "loading" | "ready" | "failed" = "idle";
let catalogMeta: Pick<CatalogResponse, "updatedAt" | "fromCache" | "error"> = {};
const selection = new BookSelection();
let batchDownloading = false;
const extensionVersion = chrome.runtime.getManifest().version;
let bookClassroomPanel: BookClassroomPanel | undefined;
let expandedBookId: string | undefined;

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
  <div class="shell">
    <header class="header">
      <img class="logo" src="${logo}" width="37" height="37" alt="">
      <h1><span>智慧教育平台</span><span>课本下载助手</span></h1>
      <a class="star-link" href="https://github.com/ileenhow/school-ebook-downloader"
        target="_blank" rel="noopener noreferrer" title="喜欢这个工具？去 GitHub 点个 Star 吧！"
        aria-label="GitHub Star，在新标签页打开项目主页">
        ${icon("star")}GitHub Star${icon("arrow")}
      </a>
      <details class="account" id="account" hidden>
        <summary title="管理下载授权"><span id="tokenStatus">已登录</span>${icon("chevron")}</summary>
        <div class="popover account-menu">
          <strong>下载授权已获取</strong>
          <p id="authTime"></p>
          <button id="refreshAuth" type="button">${icon("refresh")}刷新授权</button>
          <button id="clearToken" type="button">${icon("exit")}清除授权</button>
        </div>
      </details>
    </header>

    <main id="panel"></main>
    <div class="feedback">
      <span id="feedbackIcon"></span>
      <p class="message" id="message" aria-live="polite"></p>
      <button type="button" class="icon-button" id="dismiss" aria-label="关闭提示">${icon("close")}</button>
    </div>

    <footer class="footer">
      <details class="support">
        <summary>${icon("heart")}联系与支持<span class="version">v${extensionVersion}</span></summary>
        <div class="popover support-content" role="region" aria-label="联系与支持">
          <p class="support-email">
            <strong>${icon("email")}联系开发者</strong>
            <a href="mailto:linc74030@gmail.com">linc74030@gmail.com</a>
            <button type="button" class="icon-button" id="closeSupport" aria-label="关闭联系与支持">${icon("close")}</button>
          </p>
          <h2 class="support-heading">${icon("heart")}打赏支持</h2>
          <p class="support-note">很高兴帮到了你，本工具完全免费而且开源，如果愿意打赏一两瓶可乐钱支持，我更努力维护更新这个工具。</p>
          <div class="payment-options">
            <figure>
              <img data-src="${alipaySupportQrUrl}" alt="支付宝支持开发者二维码" width="144" height="144">
              <figcaption>支付宝</figcaption>
            </figure>
            <figure>
              <img data-src="${wechatSupportQrUrl}" alt="微信支持开发者二维码" width="144" height="144">
              <figcaption>微信</figcaption>
            </figure>
          </div>
        </div>
      </details>
      <button type="button" id="guideRefresh" class="text-button" hidden>${icon("refresh")}刷新目录</button>
      <div id="selectionSlot" hidden>
        <span class="selection-count" id="selectionCount" aria-live="polite"></span>
        <button id="clearSelected" type="button" class="text-button">清空</button>
        <button id="downloadSelected" type="button" class="school-ebook-action">${icon("download")}下载所选</button>
      </div>
    </footer>
  </div>
`;

const account = document.querySelector<HTMLDetailsElement>("#account")!;
const panel = getElement("#panel");
panel.append(panelState("spin", "正在读取授权…"));
const message = getElement("#message");
const feedback = getElement(".feedback");
const support = document.querySelector<HTMLDetailsElement>(".support")!;
let supportPending = false;
const selectionSlot = getElement("#selectionSlot");
const guideRefresh = getButton("#guideRefresh");

getButton("#closeSupport").addEventListener("click", () => {
  support.open = false;
  support.querySelector("summary")?.focus();
});
support.addEventListener("toggle", () => {
  if (!support.open) {
    // Losing the toolbar popup to a PDF tab or save dialog is not a dismissal.
    if (supportPending && !document.hidden) {
      supportPending = false;
      void chrome.storage.local.set({ [SUPPORT_PROMPT_KEY]: "shown" }).catch(console.error);
    }
    return;
  }
  for (const image of support.querySelectorAll<HTMLImageElement>("img[data-src]")) {
    image.src = image.dataset.src!;
    image.removeAttribute("data-src");
  }
});

function showPendingSupport(): void {
  if (!supportPending || document.hidden) return;
  account.open = false;
  support.open = true;
}

chrome.storage.local.onChanged.addListener((changes) => {
  const change = changes[SUPPORT_PROMPT_KEY];
  if (!change) return;
  supportPending = change.newValue === "pending";
  showPendingSupport();
});
document.addEventListener("visibilitychange", showPendingSupport);

document.addEventListener("click", (event) => {
  for (const menu of [support, account]) {
    if (!menu.contains(event.target as Node)) menu.open = false;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing) return;
  const menu = [support, account].find((item) => item.open);
  if (menu) {
    event.preventDefault();
    menu.open = false;
    menu.querySelector("summary")?.focus();
  } else if (bookClassroomPanel && !(event.target instanceof HTMLInputElement && event.target.type === "search" && event.target.value)) {
    event.preventDefault();
    closeBookClassroom(true);
  }
});
getButton("#refreshAuth").addEventListener("click", () => {
  account.open = false;
  void openLoginPage();
});
getButton("#clearToken").addEventListener("click", () => {
  account.open = false;
  void clearSavedToken();
});
getButton("#dismiss").addEventListener("click", () => setMessage(""));
guideRefresh.addEventListener("click", refreshCatalog);
getButton("#clearSelected").addEventListener("click", () => {
  selection.clear();
  updateSelectionControls();
});
getButton("#downloadSelected").addEventListener("click", () => { void downloadSelectedBooks(); });

chrome.runtime.onMessage.addListener((event: TokenStatusChangedMessage) => {
  if (event.type !== "tokenStatusChanged") return;
  if (!event.hasToken) {
    renderLoggedOut();
    setMessage("");
  } else if (panel.querySelector("#openLogin")) {
    renderLoggedIn({ ok: true, ...event });
  } else {
    updateAuthTime(event);
  }
});
requestAnimationFrame(() => {
  void initialize();
});

async function initialize(): Promise<void> {
  setMessage("");

  try {
    const [status] = await Promise.all([getTokenStatus(), restorePopupState().catch(console.error)]);
    if (status.ok && status.hasToken) {
      renderLoggedIn(status);
      return;
    }

    renderLoggedOut();
  } catch (error) {
    renderLoggedOut();
    setMessage(error instanceof Error ? error.message : String(error), "error");
  }
}

async function restorePopupState(): Promise<void> {
  const state = await chrome.storage.local.get<{
    [SUPPORT_PROMPT_KEY]?: string;
    [CRITERIA_KEY]?: Partial<Record<FilterKey | "search", string>>;
  }>([SUPPORT_PROMPT_KEY, CRITERIA_KEY]);
  supportPending = state[SUPPORT_PROMPT_KEY] === "pending";
  showPendingSupport();
  const saved = state[CRITERIA_KEY];
  if (!saved || typeof saved !== "object") return;
  if (typeof saved.search === "string") search = saved.search;
  for (const key of FILTER_KEYS) {
    if (typeof saved[key] === "string") filters[key] = saved[key];
  }
}

function saveCriteria(): void {
  const write = hasCriteria()
    ? chrome.storage.local.set({ [CRITERIA_KEY]: { search, ...filters } })
    : chrome.storage.local.remove(CRITERIA_KEY);
  void write.catch(console.error);
}

function renderLoggedOut(): void {
  closeBookClassroom();
  account.open = false;
  account.hidden = selectionSlot.hidden = guideRefresh.hidden = true;
  guideRefresh.removeAttribute("title");
  books = [];
  visibleBooks = [];
  booksById.clear();
  page = 1;
  initialOptions = undefined;
  catalogState = "idle";
  catalogMeta = {};
  selection.clear();
  batchDownloading = false;
  panel.innerHTML = `
    <section class="login-panel">
      <img src="${booksArt}" width="152" height="86" alt="">
      <h2>登录后下载教材与课堂资源</h2>
      <p>请使用国家中小学智慧教育平台账号登录。<br>如果网站已登录，点击下方按钮即可同步授权。</p>
      <button id="openLogin" class="school-ebook-action" type="button">前往登录 / 刷新授权${icon("arrow")}</button>
    </section>
  `;
  getButton("#openLogin").addEventListener("click", () => { void openLoginPage(); });
}

function updateAuthTime(status: Pick<TokenStatusResponse, "updatedAt">): void {
  getElement("#authTime").textContent = status.updatedAt
    ? `更新于 ${formatDate(status.updatedAt)}`
    : "授权仅在当前浏览器会话内有效";
}

function renderLoggedIn(status: TokenStatusResponse): void {
  account.hidden = false;
  updateAuthTime(status);
  panel.innerHTML = `
    <div class="catalog-layout" id="catalogLayout">
      <section class="catalog" id="catalogPanel" aria-label="选择课本"></section>
      <section class="book-classroom" id="bookClassroomPanel" aria-label="同步课堂资料" hidden></section>
    </div>
  `;
  renderCatalogBrowser();
  if (catalogState === "idle") void loadCatalogOptions();
}

async function loadCatalogOptions(): Promise<void> {
  const catalogPanel = getElement("#catalogPanel");
  try {
    const response = await chrome.runtime.sendMessage({ type: "getCatalogOptions" }) as CatalogOptionsResponse;
    if (!catalogPanel.isConnected || catalogState !== "idle") return;
    if (!response.ok || !response.options) throw new Error(response.error ?? "筛选条件加载失败。");
    initialOptions = response.options;
    updateFilters();
  } catch {
    if (catalogPanel.isConnected && catalogState === "idle") {
      setMessage("筛选条件加载失败，请搜索教材或刷新目录。", "error");
    }
  }
}

function refreshCatalog(): void {
  if (catalogState === "loading") return;
  setMessage("");
  void loadCatalog(true);
  renderBookList();
}

onCatalogUpdated(({ books, updatedAt }) => {
  if (!panel.querySelector("#catalogPanel") || catalogMeta.updatedAt === updatedAt) return;
  applyCatalog(books, { updatedAt, fromCache: false });
  updateFilters();
  renderBookList(true);
});

function applyCatalog(items: BookItem[], meta: typeof catalogMeta): void {
  books = items;
  catalogState = "ready";
  initialOptions = undefined;
  booksById = new Map(books.map((book) => [book.contentId, book]));
  selection.retain(booksById.keys());
  catalogMeta = meta;
  const normalized = normalizeFilters(filters);
  if (FILTER_KEYS.some((key) => normalized[key] !== filters[key])) {
    filters = normalized;
    saveCriteria();
  }
  guideRefresh.title = getButton("#reloadCatalog").title = `刷新目录 · ${formatCatalogMeta()}`;
}

async function loadCatalog(forceRefresh = false): Promise<void> {
  const catalogPanel = getElement("#catalogPanel");
  catalogState = "loading";

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "getCatalog",
      forceRefresh
    })) as CatalogResponse;

    if (!catalogPanel.isConnected) return;
    if (!response.ok) throw new Error(response.error ?? "目录加载失败。");
    // A storage event may have applied the new catalog before the cached reply arrived.
    if (catalogState === "loading") {
      const { updatedAt, fromCache, error } = response;
      applyCatalog(response.books ?? [], { updatedAt, fromCache, error });
      updateCatalogBrowser();
    }
    if (forceRefresh && !hasCriteria() && !response.error) {
      setMessage(response.fromCache ? "教材目录已是最新。" : "教材目录已更新。", "success");
    }
  } catch (error) {
    if (!catalogPanel.isConnected || catalogState !== "loading") return;
    catalogState = "failed";
    catalogMeta = { error: error instanceof Error ? error.message : String(error) };
    updateCatalogBrowser();
  }
}

function renderCatalogBrowser(): void {
  const catalogPanel = getElement("#catalogPanel");
  catalogPanel.innerHTML = `
    <div class="catalog-tools" role="search" aria-label="筛选教材">
      <div class="search-row">
        <label class="search-field">
          ${icon("search")}
          <input type="search" id="bookSearch" aria-label="搜索教材" placeholder="搜索教材名称、年级或出版社"
            autocomplete="off" value="${escapeHtml(search)}">
        </label>
        <button id="resetFilters" class="text-button" type="button" title="重置搜索和筛选">${icon("reset")}重置</button>
      </div>
      <div class="filters">
        ${FILTER_KEYS.map((key) => `
          <label class="filter">
            <select data-filter="${key}" aria-label="${FILTER_LABELS[key]}"></select>
            <span class="filter-placeholder" aria-hidden="true">${FILTER_LABELS[key]}</span>
            ${icon("chevron")}
          </label>
        `).join("")}
      </div>
    </div>
    <div class="notice" hidden>${icon("info")}<span></span></div>
    <div class="catalog-toolbar">
      <label class="select-visible-label">
        <input id="selectVisible" type="checkbox">
        全选本页
      </label>
      <span id="resultSummary" aria-live="polite"></span>
      <button id="reloadCatalog" type="button" class="icon-button" aria-label="刷新目录" title="刷新目录">${icon("refresh")}</button>
      <nav class="pagination" aria-label="教材分页">
        <button id="previousPage" type="button" class="icon-button" aria-label="上一页">${icon("left")}</button>
        <span id="pageNumber"></span>
        <button id="nextPage" type="button" class="icon-button" aria-label="下一页">${icon("right")}</button>
      </nav>
    </div>
    <div class="results" id="results" aria-label="教材列表"></div>
  `;

  catalogPanel.addEventListener("change", handleCatalogChange);
  catalogPanel.addEventListener("click", handleCatalogClick);
  catalogPanel.addEventListener("error", handleCatalogImageError, true);
  const input = catalogPanel.querySelector<HTMLInputElement>("#bookSearch")!;
  input.addEventListener("input", () => {
    search = input.value;
    saveCriteria();
    page = 1;
    setMessage("");
    renderBookList();
  });
  updateCatalogBrowser();
}

function updateCatalogBrowser(): void {
  updateFilters();
  renderBookList();
}

function updateFilters(): void {
  for (const select of panel.querySelectorAll<HTMLSelectElement>("select[data-filter]")) {
    const key = select.dataset.filter as FilterKey;
    select.innerHTML = renderFilterOptions(key);
    select.disabled = select.options.length === 0;
    select.value = filters[key];
    select.title = [FILTER_LABELS[key], filters[key]].filter(Boolean).join(" · ");
    select.classList.toggle("active", Boolean(filters[key]));
  }
}

function hasCriteria(): boolean {
  return Boolean(search.trim()) || FILTER_KEYS.some((key) => filters[key]);
}

function catalogGuide(): HTMLElement {
  const guide = document.createElement("section");
  guide.className = "catalog-guide";
  guide.innerHTML = `
    <img src="${booksArt}" width="152" height="86" alt="">
    <h2>想找哪本教材？</h2>
    <p>输入关键词，或选择上方任一筛选条件</p>
    <div class="search-examples" role="group" aria-label="试试这些搜索">
      <button type="button">一年级 语文</button>
      <button type="button">初中 数学</button>
      <button type="button">高中 英语</button>
    </div>
  `;
  return guide;
}

function renderBookList(preserveView = false): void {
  const filtered = hasCriteria();
  if (filtered && catalogState === "idle") void loadCatalog();
  const ready = catalogState === "ready";
  if (!preserveView || !filtered || !ready) closeBookClassroom();
  const results = getElement("#results");
  const scrollTop = preserveView ? results.scrollTop : 0;
  const notice = getElement(".notice");
  notice.hidden = !catalogMeta.error || (!ready && filtered) || catalogState === "loading";
  notice.querySelector("span")!.textContent = catalogMeta.error ?? "";
  getElement(".catalog-toolbar").hidden = !filtered || !ready;
  if (!filtered || !ready) {
    visibleBooks = [];
    page = 1;
    if (!filtered) {
      results.replaceChildren(catalogGuide());
    } else if (catalogState === "failed") {
      results.replaceChildren(panelState("cloud", "目录加载失败", catalogMeta.error, {
        label: "重试", symbol: "retry", onClick: refreshCatalog
      }));
    } else {
      results.replaceChildren(loadingList("正在加载教材目录…", 5));
    }
    updateSelectionControls();
    return;
  }
  const terms = search.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const matches = books.filter((book) => {
    if (!matchesFilters(book)) return false;
    if (!terms.length) return true;
    const text = [book.title, ...FILTER_KEYS.map((key) => book[key])].join("").replace(/\s/gu, "").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  page = Math.max(1, Math.min(page, pages));
  visibleBooks = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  if (expandedBookId && !visibleBooks.some((book) => book.contentId === expandedBookId)) closeBookClassroom();
  getElement("#resultSummary").textContent = `共 ${matches.length.toLocaleString("zh-CN")} 本`;
  getElement(".select-visible-label").title = `选择本页全部 ${visibleBooks.length} 本教材`;
  getElement("#pageNumber").textContent = `${page} / ${pages}`;
  getButton("#previousPage").disabled = page === 1;
  getButton("#nextPage").disabled = page === pages;
  getElement(".pagination").hidden = pages === 1;
  if (visibleBooks.length) {
    results.innerHTML = renderResults();
  } else if (books.length) {
    results.replaceChildren(panelState("search", "没有找到匹配的教材", "试试其他关键词，或重置筛选条件。", {
      label: "重置筛选", symbol: "reset", onClick: () => getButton("#resetFilters").click()
    }));
  } else {
    results.replaceChildren(panelState("book", "教材目录为空", "请刷新目录后重试。", {
      label: "刷新目录", symbol: "refresh", onClick: refreshCatalog
    }));
  }
  results.scrollTop = scrollTop;
  updateSelectionControls();
}

function clearSearch(): void {
  search = "";
  panel.querySelector<HTMLInputElement>("#bookSearch")!.value = "";
}

function handleCatalogChange(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.dataset.filter) {
    clearSearch();
    filters[target.dataset.filter as FilterKey] = target.value;
    if (catalogState === "ready") filters = normalizeFilters(filters);
    saveCriteria();
    page = 1;
    setMessage("");
    updateCatalogBrowser();
    return;
  }
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "selectVisible") {
    selection.setMany(visibleBooks.map((book) => book.contentId), target.checked);
  } else if (target.dataset.selectContentId) {
    selection.set(target.dataset.selectContentId, target.checked);
  } else return;
  updateSelectionControls();
}

function handleCatalogClick(event: MouseEvent): void {
  const button = event.target instanceof Element ? event.target.closest("button") : null;
  if (!button) return;
  if (button.closest(".search-examples")) {
    const input = panel.querySelector<HTMLInputElement>("#bookSearch")!;
    input.value = button.textContent;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    return;
  }
  switch (button.id) {
    case "reloadCatalog":
      refreshCatalog();
      return;
    case "resetFilters":
      filters = createEmptyFilters();
      clearSearch();
      saveCriteria();
      page = 1;
      setMessage("");
      updateCatalogBrowser();
      return;
    case "previousPage":
    case "nextPage":
      page += button.id === "nextPage" ? 1 : -1;
      renderBookList();
      return;
  }
  const { contentId, moreContentId } = button.dataset;
  const book = booksById.get(contentId || moreContentId || "");
  if (!book) return;
  if (moreContentId) toggleBookClassroom(book, button);
  else void downloadBook(book, button);
}

function closeBookClassroom(restoreFocus = false): void {
  bookClassroomPanel?.destroy();
  bookClassroomPanel = undefined;
  expandedBookId = undefined;
  document.body.classList.remove("has-book-classroom");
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
  expandedBookId = book.contentId;
  button.setAttribute("aria-expanded", "true");
  button.closest(".result")?.classList.add("is-expanded");
  document.body.classList.add("has-book-classroom");
  const root = getElement("#bookClassroomPanel");
  root.hidden = false;
  bookClassroomPanel = new BookClassroomPanel(root, book, (request) => chrome.runtime.sendMessage(request),
    true, () => closeBookClassroom(true));
  root.querySelector<HTMLButtonElement>(".book-classroom-head button")?.focus({ preventScroll: true });
  void bookClassroomPanel.load();
}

function handleCatalogImageError(event: Event): void {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.matches(".book-cover img")) {
    return;
  }

  image.hidden = true;
}

function renderFilterOptions(key: FilterKey): string {
  const selectedValue = filters[key];
  // Keep the saved selection visible while the full catalog loads or needs a retry.
  const values = initialOptions?.[key] ?? getOptionsForWithFilters(key, filters);
  const options = (selectedValue && !values.length ? [selectedValue] : values)
    .map(
      (option) =>
        `<option value="${escapeHtml(option)}" ${option === selectedValue ? "selected" : ""}>${escapeHtml(option)}</option>`
    )
    .join("");

  return selectedValue ? `<option value="">不限</option>${options}` : options;
}

function renderResults(): string {
  return visibleBooks.map((book) => {
    const id = escapeHtml(book.contentId);
    const title = escapeHtml(book.title);
    const label = bookLabel(book);
    const meta = escapeHtml(label.meta);
    const subject = book.subject?.slice(0, 2) || "教材";
    const expanded = book.contentId === expandedBookId;
    return `
      <article class="result${expanded ? " is-expanded" : ""}">
        <label class="book-info" title="${meta ? `${title} · ${meta}` : title}">
          <input type="checkbox" class="book-checkbox" data-select-content-id="${id}" aria-label="选择 ${title}">
          <span class="book-cover" data-tone="${subject.charCodeAt(0) % 5}" aria-hidden="true">
            <span>${escapeHtml(subject)}</span>
            ${book.coverUrl ? `<img src="${escapeHtml(book.coverUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
          </span>
          <span class="result-copy">
            <strong>${escapeHtml(label.title)}</strong>
            <span>${meta}</span>
          </span>
        </label>
        <button type="button" class="download-book" data-content-id="${id}"
          aria-label="下载 ${title} PDF" title="下载教材 PDF">${icon("download")}PDF</button>
        <button type="button" class="book-more" data-more-content-id="${id}"
          aria-label="${title}的同步课堂资料" title="同步课堂资料"
          aria-expanded="${expanded}" aria-controls="bookClassroomPanel">同步课堂${icon("right")}</button>
      </article>
    `;
  }).join("");
}

function updateSelectionControls(): void {
  const catalogPanel = document.querySelector<HTMLElement>("#catalogPanel");
  if (!catalogPanel) return;
  const filtered = hasCriteria();
  const loading = catalogState === "loading";
  selectionSlot.hidden = !selection.size && (!filtered || catalogState !== "ready");
  guideRefresh.hidden = filtered || Boolean(selection.size);
  guideRefresh.disabled = loading;
  if (!guideRefresh.hidden) guideRefresh.innerHTML = loading ? `${icon("spin")}加载中` : `${icon("refresh")}刷新目录`;
  getButton("#resetFilters").disabled = !filtered;
  for (const checkbox of catalogPanel.querySelectorAll<HTMLInputElement>(".book-checkbox")) {
    checkbox.checked = selection.has(checkbox.dataset.selectContentId!);
    checkbox.disabled = batchDownloading;
  }
  const selectedVisible = visibleBooks.filter((book) => selection.has(book.contentId)).length;
  const selectVisible = catalogPanel.querySelector<HTMLInputElement>("#selectVisible")!;
  selectVisible.checked = visibleBooks.length > 0 && selectedVisible === visibleBooks.length;
  selectVisible.indeterminate = selectedVisible > 0 && selectedVisible < visibleBooks.length;
  selectVisible.disabled = batchDownloading || !visibleBooks.length;

  const count = getElement("#selectionCount");
  count.textContent = `已选 ${selection.size} 本`;
  if (filtered && selection.size > selectedVisible) count.dataset.other = `${selection.size - selectedVisible} 本不在本页`;
  else delete count.dataset.other;
  count.title = count.dataset.other ? `含其他页面或筛选条件下的 ${selection.size - selectedVisible} 本` : "";
  getButton("#clearSelected").hidden = !selection.size;
  getButton("#clearSelected").disabled = batchDownloading;
  getButton("#downloadSelected").disabled = loading || batchDownloading || !selection.size;
  const batchButton = getButton("#downloadSelected");
  batchButton.innerHTML = batchDownloading ? icon("spin") : icon("download");
  batchButton.append(batchDownloading ? "处理中…" : "下载所选");
  for (const button of catalogPanel.querySelectorAll<HTMLButtonElement>(".download-book, #reloadCatalog")) {
    button.disabled = batchDownloading || button.hasAttribute("aria-busy");
  }
}

async function downloadBook(book: BookItem, button: HTMLButtonElement): Promise<void> {
  button.setAttribute("aria-busy", "true");
  button.disabled = true;
  button.innerHTML = icon("spin") + "PDF";
  setMessage(`正在解析：${book.title}`, "busy");

  try {
    const response = (await chrome.runtime.sendMessage({
      type: "downloadResource",
      contentId: book.contentId,
      contentType: book.contentType
    })) as DownloadResourceResponse;

    if (!response.ok) {
      throw new Error(response.error ?? "下载失败。");
    }

    setMessage(response.filename ? `已开始下载：${response.filename}` : "已开始下载。", "success");
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error), "error");
  } finally {
    button.innerHTML = icon("download") + "PDF";
    button.removeAttribute("aria-busy");
    button.disabled = batchDownloading;
  }
}

async function downloadSelectedBooks(): Promise<void> {
  const selectedBooks = books.filter((book) => selection.has(book.contentId));
  if (selectedBooks.length === 0 || batchDownloading) {
    return;
  }

  batchDownloading = true;
  updateSelectionControls();
  const jobId = crypto.randomUUID();

  const progressListener = (message: BatchDownloadProgressMessage): void => {
    if (message.type !== "batchDownloadProgress" || message.jobId !== jobId) {
      return;
    }

    setMessage(
      `正在处理 ${message.completed}/${message.total}：已开始 ${message.succeeded} 本，失败 ${message.failed} 本。`,
      "busy", message.total ? message.completed / message.total : 0
    );
  };
  chrome.runtime.onMessage.addListener(progressListener);

  try {
    setMessage(`正在处理 ${selectedBooks.length} 本课本…`, "busy");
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
      setMessage(`已开始下载 ${succeeded.length} 本课本。`, "success");
    } else {
      const firstFailed = books.find((book) => book.contentId === failed[0].contentId);
      setMessage(
        `已开始 ${succeeded.length} 本，失败 ${failed.length} 本。${firstFailed ? `首个失败：${firstFailed.title}` : "失败项已保留，可重试。"}`, "error"
      );
    }
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error), "error");
  } finally {
    chrome.runtime.onMessage.removeListener(progressListener);
    batchDownloading = false;
    updateSelectionControls();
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
      setMessage("已获取网站现有登录授权。", "success");
      return;
    }
    setMessage("已打开登录页。登录完成后重新打开此面板即可使用下载功能。");
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error), "error");
  }
}

async function clearSavedToken(): Promise<void> {
  await chrome.runtime.sendMessage({ type: "clearToken" });
  setMessage("已清除当前会话中的下载授权。");
  renderLoggedOut();
}

function normalizeFilters(nextFilters: Record<FilterKey, string>): Record<FilterKey, string> {
  // A withdrawn edition should not clear a still-valid stage, subject and grade.
  const normalized = createEmptyFilters();
  for (const key of FILTER_KEYS) {
    const value = nextFilters[key];
    if (value && getOptionsForWithFilters(key, normalized).includes(value)) normalized[key] = value;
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
      return !selectedValue || bookFilterValue(book, filterKey) === selectedValue;
    });

    if (!matchesOtherFilters) {
      continue;
    }

    const value = bookFilterValue(book, key);
    if (value && !seen.has(value)) {
      seen.add(value);
      options.push(value);
    }
  }

  return options;
}

function matchesFilters(book: BookItem): boolean {
  return FILTER_KEYS.every((key) => !filters[key] || bookFilterValue(book, key) === filters[key]);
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

function setMessage(text: string, kind: "info" | "busy" | "error" | "success" = "info", progress = 0): void {
  feedback.dataset.kind = kind;
  feedback.style.setProperty("--progress", `${progress * 100}%`);
  getElement("#feedbackIcon").innerHTML = icon(kind === "busy" ? "spin" : kind === "error" ? "alert" : kind);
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
