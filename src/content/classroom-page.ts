import { ClassroomPanel } from "../shared/classroom-panel";
import { icon } from "../shared/icons";
import theme from "../shared/theme.css?inline";
import actions from "../shared/actions.css?inline";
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
      ${theme}
      ${actions}
      ${styles}
      details[open] {
        width: min(380px, calc(100vw - 44px));
        background: var(--paper);
        border-radius: 13px;
        box-shadow: var(--popup-shadow);
        overflow: hidden;
      }
      summary .launcher-chevron { margin-left: auto; }
      details:not([open]) .launcher-chevron { transform: rotate(180deg); }
      details:not([open]) summary { min-height: 38px; filter: drop-shadow(0 4px 8px #10326b1d); }
      details[open] summary.school-ebook-action {
        width: 100%;
        min-height: 44px;
        border-radius: 0;
        background: linear-gradient(105deg, var(--wash), #f3f7ff);
        color: var(--deep);
        box-shadow: none;
        font-size: 12px;
        outline-offset: -3px;
      }
      details[open] summary.school-ebook-action:hover { background: #dce9ff; }
      details > section { max-height: calc(100dvh - 88px); overflow: auto; }
      .classroom-resources { max-height: 344px; }
      .classroom-heading { height: 44px; background: #f9fbff; }
      .classroom-heading h2 { font-size: 15px; }
      .empty-state { min-height: min(265px, calc(100dvh - 140px)); }
    `;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.className = "school-ebook-action";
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
