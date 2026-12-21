import actionStyles from "../shared/actions.css?inline";
import { setPdfAction } from "./pdf-action";
import type { BookItem } from "../shared/catalog";
import type {
  CatalogResponse,
  DownloadResourceResponse
} from "../shared/messages";

const CARD_SELECTOR = 'li[class*="index-module_items_"]';
const CONTENT_SELECTOR = '[class*="index-module_content_"]';
const COVER_IMAGE_SELECTOR = '[class*="index-module_cover_wrapper_"] img';
const BUTTON_CLASS = "school-ebook-downloader-card-button";
const STYLE_ID = "school-ebook-downloader-card-style";
const SCAN_DELAY_MS = 80;

type SendRuntimeMessage = (message: unknown) => Promise<unknown>;

export class CatalogPageController {
  readonly #document: Document;
  readonly #sendMessage: SendRuntimeMessage;
  #booksById = new Map<string, BookItem>();
  #catalogPromise: Promise<void> | undefined;
  #hasToken = false;
  #observer: MutationObserver | undefined;
  #scanTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(document: Document, sendMessage: SendRuntimeMessage) {
    this.#document = document;
    this.#sendMessage = sendMessage;
  }

  async start(hasToken: boolean): Promise<void> {
    this.#observePage();
    await this.setHasToken(hasToken);
  }

  async setHasToken(hasToken: boolean): Promise<void> {
    this.#hasToken = hasToken;
    if (!hasToken) {
      this.#removeButtons();
      return;
    }

    try {
      await this.#ensureCatalog();
      this.scanNow();
    } catch (error) {
      console.warn("课本下载助手无法加载教材目录：", error);
    }
  }

  updateCatalog(books: BookItem[]): void {
    this.#booksById = new Map(books.map((book) => [book.contentId, book]));
    // Buttons capture the old book's title and download type, even if its ID is unchanged.
    this.#removeButtons();
    this.scanNow();
  }

  scanNow(): void {
    if (!this.#hasToken || this.#booksById.size === 0) {
      return;
    }

    this.#ensureStyle();
    for (const card of this.#document.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
      const existingButton = card.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`);
      const book = this.#findBookForCard(card);
      if (!book) {
        existingButton?.remove();
        continue;
      }

      if (existingButton?.dataset.contentId === book.contentId) {
        continue;
      }

      existingButton?.remove();
      this.#injectButton(card, book);
    }
  }

  destroy(): void {
    this.#hasToken = false;
    this.#observer?.disconnect();
    this.#observer = undefined;
    if (this.#scanTimer !== undefined) {
      clearTimeout(this.#scanTimer);
      this.#scanTimer = undefined;
    }
    this.#removeButtons();
  }

  async #ensureCatalog(): Promise<void> {
    if (this.#booksById.size > 0) {
      return;
    }

    this.#catalogPromise ??= this.#loadCatalog();
    try {
      await this.#catalogPromise;
    } catch (error) {
      this.#catalogPromise = undefined;
      throw error;
    }
  }

  async #loadCatalog(): Promise<void> {
    const response = (await this.#sendMessage({ type: "getCatalog" })) as CatalogResponse;
    // A storage update may already have delivered a newer directory.
    if (this.#booksById.size) return;
    if (!response.ok) {
      throw new Error(response.error ?? "教材目录加载失败。");
    }

    this.#booksById = new Map((response.books ?? []).map((book) => [book.contentId, book]));
  }

  #observePage(): void {
    if (this.#observer) {
      return;
    }

    const MutationObserverConstructor = this.#document.defaultView?.MutationObserver;
    if (!MutationObserverConstructor) {
      return;
    }

    this.#observer = new MutationObserverConstructor(() => {
      if (!this.#hasToken || this.#scanTimer !== undefined) {
        return;
      }

      this.#scanTimer = setTimeout(() => {
        this.#scanTimer = undefined;
        this.scanNow();
      }, SCAN_DELAY_MS);
    });
    this.#observer.observe(this.#document.documentElement, { childList: true, subtree: true });
  }

  #findBookForCard(card: HTMLElement): BookItem | undefined {
    const images = [
      ...card.querySelectorAll<HTMLImageElement>(COVER_IMAGE_SELECTOR),
      ...card.querySelectorAll<HTMLImageElement>("img")
    ];

    for (const image of images) {
      const contentId = extractContentIdFromCoverUrl(image.currentSrc || image.src);
      const book = contentId ? this.#booksById.get(contentId) : undefined;
      if (book) {
        return book;
      }
    }

    return undefined;
  }

  #injectButton(card: HTMLElement, book: BookItem): void {
    const button = this.#document.createElement("button");
    button.type = "button";
    button.className = BUTTON_CLASS;
    button.dataset.contentId = book.contentId;
    setPdfAction(button, "ready", book.title);

    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.#downloadBook(button, book);
    });

    const content = card.querySelector<HTMLElement>(CONTENT_SELECTOR) ?? card;
    content.append(button);
  }

  async #downloadBook(button: HTMLButtonElement, book: BookItem): Promise<void> {
    if (!this.#hasToken) {
      button.remove();
      return;
    }

    setPdfAction(button, "busy", book.title);
    button.removeAttribute("title");

    try {
      const response = (await this.#sendMessage({
        type: "downloadResource",
        contentId: book.contentId,
        contentType: book.contentType
      })) as DownloadResourceResponse;

      if (!response.ok) {
        throw new Error(response.error ?? "下载失败。");
      }

      setPdfAction(button, "success", book.title);
    } catch (error) {
      setPdfAction(button, "error", book.title);
      button.title = error instanceof Error ? error.message : String(error);
    }
  }

  #ensureStyle(): void {
    if (this.#document.getElementById(STYLE_ID)) {
      return;
    }

    const style = this.#document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      ${actionStyles}
      button.${BUTTON_CLASS} {
        width: 116px;
        max-width: 100%;
        margin-top: 12px;
        padding-inline: 11px;
      }
      button.${BUTTON_CLASS}[data-state="ready"] {
        background: #e8effd;
        color: #1554cb;
      }
      button.${BUTTON_CLASS}[data-state="ready"]:hover {
        background: #dce9ff;
        color: #1244af;
      }
    `;
    this.#document.documentElement.append(style);
  }

  #removeButtons(): void {
    for (const button of this.#document.querySelectorAll(`.${BUTTON_CLASS}`)) {
      button.remove();
    }
  }
}

export function extractContentIdFromCoverUrl(value: string): string | undefined {
  if (!value) {
    return undefined;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  const match = url.pathname.match(/\/assets\/([^/]+)\.t\//u);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}
