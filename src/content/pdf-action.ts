import { icon } from "../shared/icons";

const states = {
  ready: ["download", "下载 PDF"],
  busy: ["spin", "正在解析"],
  success: ["success", "已开始下载"],
  error: ["retry", "重试下载"]
} as const;

export function setPdfAction(button: HTMLButtonElement, state: keyof typeof states, title = ""): void {
  const [symbol, label] = states[state];
  button.classList.add("school-ebook-action");
  button.dataset.state = state;
  button.disabled = state === "busy" || state === "success";
  button.setAttribute("aria-label", title ? `${label} · ${title}` : label);
  button.innerHTML = icon(symbol);
  button.append(label);
  if (state === "success") {
    setTimeout(() => {
      if (button.isConnected) setPdfAction(button, "ready", title);
    }, 1800);
  }
}
