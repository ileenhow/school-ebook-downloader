import type { BookItem } from "../shared/catalog";
import type { ClassroomChapter, ClassroomContents, ClassroomEdition } from "../shared/classroom-catalog";
import type { BookClassroomEditionsResponse, ClassroomContentsResponse } from "../shared/messages";
import { ClassroomPanel } from "../shared/classroom-panel";
import { icon } from "../shared/icons";

type Send = (request: unknown) => Promise<unknown>;

/** Browses one textbook's associated editions without leaving the textbook list. */
export class BookClassroomPanel {
  #revision = 0;
  #resources?: ClassroomPanel;
  #editions: ClassroomEdition[] = [];
  #cache = new Map<string, ClassroomContents>();
  #body: HTMLElement;

  constructor(private root: HTMLElement, private book: BookItem, private send: Send,
    private hasToken: boolean, close: () => void) {
    const header = document.createElement("header");
    header.className = "book-classroom-head";
    const copy = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = "同步课堂";
    const subtitle = document.createElement("p");
    subtitle.textContent = book.title;
    subtitle.title = book.title;
    copy.append(title, subtitle);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost small";
    button.innerHTML = icon("close");
    button.setAttribute("aria-label", "收起同步课堂");
    button.title = "收起同步课堂";
    button.addEventListener("click", close);
    header.append(copy, button);
    this.#body = document.createElement("div");
    this.#body.className = "book-classroom-body";
    root.replaceChildren(header, this.#body);
  }

  async load(): Promise<void> {
    const revision = ++this.#revision;
    this.#resources?.destroy();
    this.#status("正在查找关联教材…");
    try {
      const response = await this.send({ type: "getBookClassroomEditions", contentId: this.book.contentId }) as BookClassroomEditionsResponse;
      if (revision !== this.#revision) return;
      if (!response?.ok) throw new Error(response?.error || "关联资料服务未响应，请重新加载扩展后重试。");
      this.#editions = response.editions ?? [];
      if (!this.#editions.length) {
        this.#status("暂未找到同学段、年级、学科、版本和册次的同步课堂资料。");
        return;
      }
      this.#renderEditions(this.#editions[0].edition);
    } catch (error) {
      if (revision === this.#revision) this.#error(error, () => { void this.load(); });
    }
  }

  destroy(): void {
    ++this.#revision;
    this.#resources?.destroy();
    this.root.replaceChildren();
  }

  #renderEditions(edition: ClassroomEdition["edition"]): void {
    this.#resources?.destroy();
    this.#body.replaceChildren();
    const tabs = document.createElement("div");
    tabs.className = "edition-tabs";
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "资料版本");
    const kinds = [["new", "新版资料"], ["old", "旧版资料"], ["unspecified", "其他资料"]] as const;
    for (const [kind, label] of kinds) {
      const available = this.#editions.some((item) => item.edition === kind);
      if (!available && kind === "unspecified") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.disabled = !available;
      button.title = available ? label : `暂无${label}`;
      button.setAttribute("aria-pressed", String(kind === edition));
      button.addEventListener("click", () => this.#renderEditions(kind));
      tabs.append(button);
    }
    this.#body.append(tabs);
    const matches = this.#editions.filter((item) => item.edition === edition);
    const contents = document.createElement("div");
    contents.className = "edition-contents";
    if (matches.length > 1) {
      const select = this.#select("关联教材", this.#body);
      for (const match of matches) select.add(option(match.title, match.id));
      select.value = matches[0].id;
      select.addEventListener("change", () => { void this.#loadContents(select.value, contents); });
    }
    this.#body.append(contents);
    void this.#loadContents(matches[0].id, contents);
  }

  async #loadContents(id: string, root: HTMLElement): Promise<void> {
    const revision = ++this.#revision;
    this.#resources?.destroy();
    root.textContent = "正在读取章节与课程…";
    root.setAttribute("aria-busy", "true");
    try {
      let contents = this.#cache.get(id);
      if (!contents) {
        const response = await this.send({ type: "getClassroomContents", materialId: id }) as ClassroomContentsResponse;
        if (revision !== this.#revision) return;
        if (!response?.ok || !response.contents) throw new Error(response?.error || "课程目录未能读取，请重试；若仍失败，请重新加载扩展。");
        contents = response.contents;
        this.#cache.set(id, contents);
      }
      if (revision !== this.#revision) return;
      root.replaceChildren();
      if (!contents.courses.length) { root.textContent = "此版本暂未提供可下载的课程资料。"; return; }
      const chapter = this.#select("章节", root);
      chapter.add(option("全部章节", ""));
      const addChapters = (nodes: ClassroomChapter[], depth = 0): void => {
        for (const node of nodes) {
          chapter.add(option(`${"　".repeat(depth)}${node.title}`, node.id));
          addChapters(node.children, depth + 1);
        }
      };
      addChapters(contents.chapters);
      chapter.value = "";
      const course = this.#select("课程", root);
      const resourceRoot = document.createElement("section");
      resourceRoot.className = "book-classroom-resources";
      resourceRoot.setAttribute("aria-label", "课程资源下载");
      root.append(resourceRoot);
      const showCourse = (): void => {
        this.#resources?.destroy();
        const item = contents.courses.find((item) => item.id === course.value);
        if (!item) { resourceRoot.textContent = "本章节暂无课程资料。"; return; }
        this.#resources = new ClassroomPanel(resourceRoot, this.send);
        void this.#resources.update(item.pageUrl, this.hasToken);
      };
      const filter = (): void => {
        course.replaceChildren();
        for (const item of contents.courses.filter((item) => !chapter.value || item.chapterIds.includes(chapter.value))) {
          course.add(option(`${item.title} · ${item.kind}`, item.id));
        }
        course.disabled = course.options.length === 0;
        course.selectedIndex = course.options.length ? 0 : -1;
        showCourse();
      };
      chapter.addEventListener("change", filter);
      course.addEventListener("change", showCourse);
      filter();
    } catch (error) {
      if (revision !== this.#revision) return;
      this.#error(error, () => { void this.#loadContents(id, root); }, root);
    } finally {
      if (revision === this.#revision) root.removeAttribute("aria-busy");
    }
  }

  #select(title: string, root: HTMLElement): HTMLSelectElement {
    const label = document.createElement("label");
    label.className = "classroom-directory-filter";
    const caption = document.createElement("span");
    caption.textContent = title;
    const select = document.createElement("select");
    select.setAttribute("aria-label", title);
    label.append(caption, select);
    root.append(label);
    return select;
  }

  #status(text: string): void {
    const status = document.createElement("p");
    status.className = "book-classroom-notice";
    status.setAttribute("role", "status");
    status.textContent = text;
    this.#body.replaceChildren(status);
  }

  #error(error: unknown, retry: () => void, root = this.#body): void {
    const status = document.createElement("p");
    status.className = "book-classroom-notice is-error";
    status.setAttribute("role", "alert");
    status.textContent = error instanceof Error ? error.message : String(error);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary small";
    button.textContent = "重试";
    button.addEventListener("click", retry);
    root.replaceChildren(status, button);
  }
}

function option(title: string, value: string): HTMLOptionElement {
  const element = document.createElement("option");
  element.textContent = title;
  element.value = value;
  return element;
}
