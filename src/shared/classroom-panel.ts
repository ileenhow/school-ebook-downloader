import { CLASSROOM_URL, parseClassroomPageUrl, type ClassroomResource } from "./classroom";
import { panelState, loadingList } from "./panel-state";
import { icon, type IconName } from "./icons";
import type { ClassroomResourcesResponse, DownloadResourcesResponse } from "./messages";
import { isActiveVideoJob, type VideoJob, type VideoReply } from "./video-jobs";

type SendMessage = (message: unknown) => Promise<unknown>;
type ResourceRow = {
  element: HTMLElement;
  checkbox: HTMLInputElement;
  action: HTMLButtonElement;
  state: HTMLElement;
  progress: HTMLProgressElement;
  quality?: HTMLSelectElement;
};
type FileFeedback = { failed: boolean; text: string };

/** One compact resource list shared by the popup and the on-page panel. */
export class ClassroomPanel {
  readonly #root: HTMLElement;
  readonly #sendMessage: SendMessage;
  #pageUrl = "";
  #hasToken = false;
  #revision = 0;
  #pollRevision = 0;
  #resources: ClassroomResource[] = [];
  #selected = new Set<string>();
  #qualities: Record<string, string> = {};
  #rows = new Map<string, ResourceRow>();
  #feedback = new Map<string, FileFeedback>();
  #jobs = new Map<string, VideoJob>();
  #cancelling = new Set<string>();
  #busy = false;
  #status?: HTMLElement;
  #selectAll?: HTMLInputElement;
  #selectionCount?: HTMLElement;
  #batchButton?: HTMLButtonElement;
  #refreshButton?: HTMLButtonElement;
  #poll?: ReturnType<typeof setTimeout>;

  constructor(root: HTMLElement, sendMessage: SendMessage) {
    this.#root = root;
    this.#sendMessage = sendMessage;
    root.classList.add("classroom-panel");
  }

  async update(pageUrl: string, hasToken: boolean): Promise<void> {
    const changed = this.#pageUrl !== pageUrl;
    this.#hasToken = hasToken;
    if (!changed && this.#pageUrl) { this.#updateControls(); return; }
    this.#pageUrl = pageUrl;
    this.#selected.clear();
    this.#qualities = {};
    this.#feedback.clear();
    this.#jobs.clear();
    await this.refresh();
  }

  destroy(): void {
    this.#revision += 1;
    this.#pollRevision += 1;
    clearTimeout(this.#poll);
    this.#root.replaceChildren();
  }

  async refresh(): Promise<void> {
    clearTimeout(this.#poll);
    const revision = ++this.#revision;
    this.#pollRevision += 1;
    const pageUrl = this.#pageUrl;
    this.#busy = false;
    this.#rows.clear();
    this.#batchButton = undefined;
    this.#selectAll = undefined;
    this.#selectionCount = undefined;
    this.#refreshButton = undefined;
    this.#status = undefined;
    this.#root.replaceChildren(loadingList("正在读取课时资源…"));
    try { parseClassroomPageUrl(pageUrl); }
    catch {
      this.#empty("打开一节课，下载整套资源", "进入同步课堂的课程详情后，这里会显示课时文件。", "打开同步课堂");
      return;
    }
    try {
      const response = await this.#sendMessage({ type: "getClassroomResources", pageUrl }) as ClassroomResourcesResponse;
      if (revision !== this.#revision) return;
      if (!response?.ok) throw new Error(response?.error || "资源服务未响应，请重试；若仍失败，请重新加载扩展。");
      this.#resources = response.resources ?? [];
      const available = new Set(this.#resources.filter((resource) => !resource.unavailableReason).map((resource) => resource.key));
      this.#selected = new Set([...this.#selected].filter((key) => available.has(key)));
      this.#render(response.title || "当前课程");
      if (this.#resources.some((resource) => resource.videoQualities?.length)) void this.#refreshJobs();
    } catch (error) {
      if (revision !== this.#revision) return;
      this.#root.replaceChildren(panelState("cloud", "课时资源读取失败", formatError(error), {
        label: "重试读取", symbol: "retry", onClick: () => { void this.refresh(); }
      }));
    }
  }

  #empty(title: string, description: string, linkText: string): void {
    const empty = panelState("classroom", title, description);
    this.#root.replaceChildren(empty);
    const link = this.#element("a", linkText, empty, "school-ebook-action");
    link.insertAdjacentHTML("beforeend", icon("arrow"));
    link.href = CLASSROOM_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }

  #render(title: string): void {
    this.#root.replaceChildren();
    const header = this.#element("header", "", this.#root, "classroom-heading");
    const course = this.#element("div", "", header, "classroom-course");
    this.#element("h2", title, course);
    const groups = new Map<string, ClassroomResource[]>();
    for (const resource of this.#resources) {
      const hour = resource.title.includes(" · ") ? resource.title.split(" · ")[0] : "";
      const group = groups.get(hour) ?? [];
      group.push(resource);
      groups.set(hour, group);
    }
    const hours = [...groups.keys()].filter(Boolean);
    if (hours.length === 1) this.#element("span", hours[0], course, "classroom-hour");
    this.#refreshButton = this.#iconButton("refresh", "刷新资源", () => { void this.refresh(); }, header);
    this.#refreshButton.dataset.refresh = "true";

    if (!this.#resources.length) {
      this.#root.append(panelState("stack", "这节课暂时没有可下载的资源。"));
      return;
    }
    const toolbar = this.#element("div", "", this.#root, "classroom-toolbar");
    const label = this.#element("label", "", toolbar, "classroom-select-all");
    this.#selectAll = this.#element("input", "", label);
    this.#selectAll.type = "checkbox";
    this.#selectAll.dataset.selectAll = "true";
    this.#selectAll.setAttribute("aria-label", "全选可下载资源");
    label.append("全选");
    this.#selectAll.addEventListener("change", () => {
      this.#selected = new Set(this.#selectAll?.checked ? this.#available().map((resource) => resource.key) : []);
      this.#updateControls();
    });
    this.#element("span", `${this.#resources.length} 项资源`, toolbar, "classroom-resource-count");

    const list = this.#element("div", "", this.#root, "classroom-resources");
    list.setAttribute("role", "list");
    if (groups.size > 1) {
      for (const [hour, resources] of groups) {
        const group = this.#element("section", "", list, "classroom-hour-group");
        group.setAttribute("role", "listitem");
        const heading = this.#element("h3", "", group, "classroom-hour-heading");
        this.#element("span", hour || "其他资源", heading);
        this.#element("span", `${resources.length} 项资源`, heading, "classroom-hour-count");
        const items = this.#element("div", "", group);
        items.setAttribute("role", "list");
        items.setAttribute("aria-label", hour || "其他资源");
        for (const resource of resources) this.#renderResource(resource, items, true);
      }
    } else {
      for (const resource of this.#resources) this.#renderResource(resource, list);
    }

    this.#status = this.#element("p", "", this.#root, "classroom-status");
    this.#status.hidden = true;
    this.#status.setAttribute("role", "status");
    const footer = this.#element("footer", "", this.#root, "classroom-footer");
    this.#selectionCount = this.#element("span", "", footer, "classroom-selection-count");
    this.#batchButton = this.#button("", () => {
      if (!this.#hasToken) { void this.#openLogin(); return; }
      void this.#download(this.#selected.size ? [...this.#selected] : this.#available().map((resource) => resource.key));
    }, footer, "school-ebook-action");
    this.#batchButton.dataset.downloadSelected = "true";
    this.#updateControls();
  }

  #renderResource(resource: ClassroomResource, list: HTMLElement, showHour = false): void {
    const row = this.#element("div", "", list, "classroom-resource");
    row.dataset.resource = resource.key;
    row.setAttribute("role", "listitem");
    const selection = this.#element("label", "", row, "classroom-row-select");
    const checkbox = this.#element("input", "", selection);
    checkbox.type = "checkbox";
    checkbox.dataset.resourceKey = resource.key;
    checkbox.setAttribute("aria-label", `选择 ${resource.title} ${resource.format || resource.category}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) this.#selected.add(resource.key);
      else this.#selected.delete(resource.key);
      this.#updateControls();
    });
    const mark = this.#element("span", "", row, "classroom-file-icon");
    mark.classList.toggle("is-video", Boolean(resource.videoQualities?.length));
    mark.innerHTML = icon(resource.videoQualities?.length ? "video" : "file");
    const copy = this.#element("div", "", row, "classroom-resource-copy");
    const name = this.#element("span", (showHour ? resource.title : resource.title.split(" · ").at(-1)) || resource.category, copy, "classroom-resource-name");
    name.title = resource.title;
    const meta = this.#element("div", "", copy, "classroom-resource-meta");
    this.#element("span", resource.format?.toUpperCase() || resource.category, meta);
    if (resource.size) this.#element("span", formatSize(resource.size), meta, "classroom-file-size");
    const state = this.#element("span", "", copy, "classroom-resource-state");
    state.setAttribute("role", "status");
    state.hidden = true;
    const progress = this.#element("progress", "", copy);
    progress.setAttribute("aria-label", `${resource.title}的下载进度`);
    progress.hidden = true;
    const ref: ResourceRow = {
      element: row, checkbox, state, progress,
      action: this.#iconButton("download", `下载 ${resource.title} ${resource.format?.toUpperCase() || "文件"}`, () => {
        const job = this.#jobs.get(resource.key);
        if (job && isActiveVideoJob(job)) void this.#cancel(job);
        else void this.#download([resource.key]);
      }, row)
    };
    if (resource.videoQualities?.length) {
      const holder = this.#element("span", "", meta, "quality-picker");
      const quality = this.#element("select", "", holder);
      holder.insertAdjacentHTML("beforeend", icon("chevron"));
      quality.dataset.videoQuality = resource.key;
      quality.setAttribute("aria-label", `${resource.title}的视频清晰度`);
      quality.title = "视频保存为 TS，可用支持 TS 的播放器打开";
      for (const value of resource.videoQualities) {
        const option = this.#element("option", value, quality);
        option.value = value;
      }
      const previous = this.#qualities[resource.key];
      quality.value = previous && resource.videoQualities.includes(previous) ? previous : resource.videoQualities[0];
      this.#qualities[resource.key] = quality.value;
      quality.addEventListener("change", () => { this.#qualities[resource.key] = quality.value; });
      ref.quality = quality;
    }
    this.#rows.set(resource.key, ref);
  }

  #available(): ClassroomResource[] {
    return this.#resources.filter((resource) => {
      const job = this.#jobs.get(resource.key);
      return !resource.unavailableReason && !(job && isActiveVideoJob(job));
    });
  }

  #updateControls(): void {
    const available = this.#available();
    const availableKeys = new Set(available.map((resource) => resource.key));
    this.#selected = new Set([...this.#selected].filter((key) => availableKeys.has(key)));
    for (const resource of this.#resources) {
      const ref = this.#rows.get(resource.key);
      if (!ref) continue;
      const job = this.#jobs.get(resource.key);
      const active = Boolean(job && isActiveVideoJob(job));
      const feedback = this.#feedback.get(resource.key);
      ref.checkbox.disabled = this.#busy || !this.#hasToken || !availableKeys.has(resource.key);
      ref.checkbox.checked = this.#selected.has(resource.key);
      ref.element.classList.toggle("is-selected", ref.checkbox.checked);
      ref.element.classList.toggle("is-unavailable", Boolean(resource.unavailableReason));
      ref.element.classList.toggle("is-active", active);
      ref.action.disabled = this.#busy || (active ? this.#cancelling.has(job!.id) : !this.#hasToken || Boolean(resource.unavailableReason));
      const failed = feedback?.failed || job?.status === "failed";
      const action = active ? "取消下载" : failed ? "重试下载" : "下载";
      ref.action.setAttribute("aria-label", `${action} ${resource.title}${active ? "" : ` ${resource.format?.toUpperCase() || "文件"}`}`);
      ref.action.title = active ? "取消下载" : action;
      ref.action.innerHTML = icon(active ? "cancel" : failed ? "retry" : "download");
      if (ref.quality) ref.quality.disabled = this.#busy || !this.#hasToken || active;
      const text = feedback?.failed ? feedback.text : job ? jobStatus(job) : feedback?.text || resource.unavailableReason || "";
      const success = job ? job.status === "complete" : feedback?.failed === false;
      const symbol = feedback?.failed ? "alert" : job ? jobIcons[job.status]
        : feedback ? "success" : "lock";
      ref.state.innerHTML = text ? icon(symbol) : "";
      ref.state.append(text);
      ref.state.hidden = !text;
      ref.state.dataset.tone = failed ? "error" : success ? "success" : "muted";
      ref.progress.hidden = !active || !job?.total;
      if (job?.total) { ref.progress.max = job.total; ref.progress.value = job.completed; }
    }
    if (this.#selectAll) {
      this.#selectAll.disabled = this.#busy || !this.#hasToken || !available.length;
      this.#selectAll.checked = available.length > 0 && available.every((resource) => this.#selected.has(resource.key));
      this.#selectAll.indeterminate = this.#selected.size > 0 && !this.#selectAll.checked;
    }
    if (this.#selectionCount) this.#selectionCount.textContent = !this.#hasToken ? "需要智慧平台登录" : this.#selected.size ? `已选 ${this.#selected.size} 项` : `共 ${available.length} 项可下载`;
    if (this.#refreshButton) this.#refreshButton.disabled = this.#busy;
    if (this.#batchButton) {
      const label = !this.#hasToken ? "登录后下载" : this.#busy ? "正在处理…" : this.#selected.size ? "下载所选" : "下载全部";
      this.#batchButton.innerHTML = icon(!this.#hasToken ? "lock" : this.#busy ? "spin" : "download");
      this.#batchButton.append(this.#root.ownerDocument.createTextNode(label));
      this.#batchButton.disabled = this.#busy || (this.#hasToken && !available.length);
      this.#batchButton.setAttribute("aria-label", !this.#hasToken ? "登录后下载" : this.#selected.size ? `下载所选 ${this.#selected.size} 项资源` : `下载全部 ${available.length} 项资源`);
      this.#batchButton.toggleAttribute("data-login", !this.#hasToken);
    }
  }

  async #download(resourceKeys: string[]): Promise<void> {
    if (this.#busy || !this.#hasToken || !resourceKeys.length) return;
    const revision = this.#revision;
    this.#busy = true;
    this.#setStatus("");
    this.#updateControls();
    try {
      const response = await this.#sendMessage({
        type: "downloadClassroomResources", pageUrl: this.#pageUrl,
        jobId: crypto.randomUUID(), resourceKeys, videoQualities: { ...this.#qualities }
      }) as DownloadResourcesResponse;
      if (revision !== this.#revision) return;
      if (!response?.ok) throw new Error(response?.error || "下载服务未响应，请检查下载列表后重试。");
      const results = response.results ?? [];
      const failed = results.filter((result) => !result.ok);
      for (const result of results) {
        if (result.ok) this.#selected.delete(result.contentId);
        else this.#selected.add(result.contentId);
        this.#feedback.set(result.contentId, {
          failed: !result.ok,
          text: result.ok ? result.videoJobId ? "已加入下载队列" : "已提交下载" : result.error || "下载失败，请重试"
        });
      }
      this.#setStatus(failed.length ? `失败 ${failed.length} 项，保留勾选以便重试。` : "", Boolean(failed.length));
      if (results.some((result) => result.videoJobId)) await this.#refreshJobs();
    } catch (error) {
      if (revision === this.#revision) {
        const text = formatError(error);
        for (const key of resourceKeys) this.#feedback.set(key, { failed: true, text });
        this.#setStatus(text, true);
      }
    } finally {
      if (revision === this.#revision) { this.#busy = false; this.#updateControls(); }
    }
  }

  async #refreshJobs(): Promise<void> {
    clearTimeout(this.#poll);
    const revision = this.#revision;
    const pollRevision = ++this.#pollRevision;
    try {
      const response = await this.#sendMessage({ type: "getVideoJobs" }) as VideoReply;
      if (revision !== this.#revision || pollRevision !== this.#pollRevision || !response?.ok) return;
      this.#jobs.clear();
      for (const job of [...(response.jobs ?? [])].sort((a, b) => b.createdAt - a.createdAt)) {
        if (this.#rows.has(job.resourceKey) && !this.#jobs.has(job.resourceKey)) this.#jobs.set(job.resourceKey, job);
      }
      this.#updateControls();
      if ([...this.#jobs.values()].some(isActiveVideoJob)) this.#poll = setTimeout(() => { void this.#refreshJobs(); }, 2000);
    } catch { /* Keep current progress visible if the worker is temporarily unavailable. */ }
  }

  async #cancel(job: VideoJob): Promise<void> {
    if (this.#cancelling.has(job.id)) return;
    const revision = this.#revision;
    this.#cancelling.add(job.id);
    this.#updateControls();
    try {
      const response = await this.#sendMessage({ type: "cancelVideoJob", jobId: job.id }) as VideoReply;
      if (!response?.ok) throw new Error(response?.error || "取消失败，请重试。");
      if (revision === this.#revision) await this.#refreshJobs();
    } catch (error) { if (revision === this.#revision) this.#setStatus(formatError(error), true); }
    finally { this.#cancelling.delete(job.id); if (revision === this.#revision) this.#updateControls(); }
  }

  async #openLogin(): Promise<void> {
    try { await this.#sendMessage({ type: "openLoginPage" }); }
    catch (error) { this.#setStatus(formatError(error), true); }
  }

  #setStatus(text: string, error = false): void {
    if (!this.#status) return;
    this.#status.innerHTML = text ? icon(error ? "alert" : "info") : "";
    this.#status.append(text);
    this.#status.hidden = !text;
    this.#status.dataset.tone = error ? "error" : "muted";
  }

  #element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, parent: HTMLElement, className = ""): HTMLElementTagNameMap[K] {
    const element = this.#root.ownerDocument.createElement(tag);
    element.textContent = text;
    element.className = className;
    parent.append(element);
    return element;
  }

  #button(text: string, action: () => void, parent: HTMLElement, className = ""): HTMLButtonElement {
    const button = this.#element("button", text, parent, className);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }

  #iconButton(name: IconName, label: string, action: () => void, parent: HTMLElement): HTMLButtonElement {
    const button = this.#button("", action, parent, "classroom-icon-button");
    button.innerHTML = icon(name);
    button.setAttribute("aria-label", label);
    button.title = label;
    return button;
  }
}

const jobIcons: Record<VideoJob["status"], IconName> = {
  queued: "clock", downloading: "download", saving: "spin",
  complete: "success", cancelled: "info", failed: "alert"
};

function jobStatus(job: VideoJob): string {
  switch (job.status) {
    case "queued": return "排队中";
    case "downloading": return `下载中 ${job.total ? Math.floor(job.completed / job.total * 100) : 0}% · ${formatSize(job.bytes) || "准备中"}`;
    case "saving": return "正在保存，请留意浏览器保存窗口";
    case "complete": return "下载完成";
    case "failed": return job.error || "下载失败，请重试";
    case "cancelled": return "已取消";
  }
}

function formatSize(size?: number): string {
  if (!size || size < 0) return "";
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
