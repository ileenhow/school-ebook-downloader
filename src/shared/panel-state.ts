import { icon, type IconName } from "./icons";

type StateAction = { label: string; symbol: IconName; onClick: () => void };

export function panelState(symbol: IconName, title: string, hint = "", action?: StateAction): HTMLElement {
  const state = document.createElement("section");
  state.className = "empty-state";
  state.setAttribute("role", symbol === "cloud" ? "alert" : "status");
  state.innerHTML = `<span class="state-art">${icon(symbol)}</span>`;
  const heading = document.createElement("h2");
  heading.textContent = title;
  state.append(heading);
  if (hint) {
    const description = document.createElement("p");
    description.textContent = hint;
    state.append(description);
  }
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "school-ebook-action";
    button.innerHTML = icon(action.symbol);
    button.append(action.label);
    button.addEventListener("click", action.onClick);
    state.append(button);
  }
  return state;
}

export function loadingList(text: string, rows = 3): HTMLElement {
  const loading = document.createElement("div");
  loading.className = "loading-list";
  loading.setAttribute("role", "status");
  const label = document.createElement("p");
  label.innerHTML = icon("spin");
  label.append(text);
  loading.append(label);
  for (let i = 0; i < rows; i++) {
    const row = document.createElement("div");
    row.className = "loading-row";
    row.setAttribute("aria-hidden", "true");
    row.append(document.createElement("span"));
    loading.append(row);
  }
  return loading;
}
