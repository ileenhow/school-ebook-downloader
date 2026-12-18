import { ClassroomPanel } from "../shared/classroom-panel";
import { icon } from "../shared/icons";
import styles from "../shared/classroom-panel.css?inline";

const ROOT_ID = "school-ebook-downloader-classroom";

export class ClassroomPageController {
  readonly #host: HTMLElement;
  readonly #panel: ClassroomPanel;
  #pageUrl = "";
  #hasToken = false;
  #destroyed = false;

  constructor(document: Document, sendMessage: (message: unknown) => Promise<unknown>) {
    this.#host = document.createElement("div");
    this.#host.id = ROOT_ID;
    const shadow = this.#host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; position: fixed; right: 22px; bottom: 22px; z-index: 2147483647;
        font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }
      * { box-sizing: border-box; }
      details { color: #172b3a; }
      details[open] { width: min(380px, calc(100vw - 32px)); background: white; border: 1px solid #dbe6ef;
        border-radius: 13px; box-shadow: 0 12px 45px #172b3a1c, 0 2px 8px #172b3a0a; }
      summary { display: flex; align-items: center; gap: 9px; min-height: 42px; padding: 10px 15px;
        border-radius: 10px; background: #1565c0; color: white; cursor: pointer; font-weight: 550; list-style: none; }
      summary::-webkit-details-marker { display: none; }
      summary .ui-icon { display: block; width: 17px; height: 17px; }
      summary .launcher-chevron { margin-left: auto; }
      details:not([open]) .launcher-chevron { transform: rotate(180deg); }
      details:not([open]) summary { box-shadow: 0 4px 16px #172b3a20; }
      details[open] summary { min-height: 43px; padding: 11px 16px; border-bottom: 1px solid #edf3f7;
        border-radius: 12px 12px 0 0; background: white; color: #38546b; font-size: 12px; }
      summary:focus-visible { outline: 2px solid #1565c0; outline-offset: 3px; }
      section { --resource-list-height: min(350px, calc(100dvh - 260px)); padding: 15px 16px 13px;
        max-height: calc(100dvh - 110px); overflow: auto; }
      ${styles}
    `;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.innerHTML = `${icon("download")}<span class="launcher-label">资源下载</span><span class="launcher-chevron">${icon("chevron")}</span>`;
    const root = document.createElement("section");
    root.setAttribute("aria-label", "同步课堂资源下载");
    details.append(summary, root);
    shadow.append(style, details);
    document.documentElement.append(this.#host);
    this.#panel = new ClassroomPanel(root, sendMessage);
    details.addEventListener("toggle", () => {
      if (this.#destroyed) return;
      summary.querySelector(".launcher-label")!.textContent = details.open ? "课时资源" : "资源下载";
      if (details.open) void this.#panel.update(this.#pageUrl, this.#hasToken);
    });
  }

  async update(pageUrl: string, hasToken: boolean): Promise<void> {
    const details = this.#host.shadowRoot!.querySelector("details")!;
    this.#pageUrl = pageUrl;
    this.#hasToken = hasToken;
    if (details.open) await this.#panel.update(pageUrl, hasToken);
  }

  destroy(): void {
    this.#destroyed = true;
    this.#panel.destroy();
    this.#host.remove();
  }
}
