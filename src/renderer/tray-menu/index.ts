// src/renderer/tray-menu/index.ts
import type { ReceiptBridge, TrayMenuPayload } from "../../shared/ipc-types";

function renderTrayMenu(payload: TrayMenuPayload): void {
  document.documentElement.dataset.theme = payload.theme;
  document.documentElement.dataset.paper = payload.paperTheme;

  const badge = document.getElementById("trayPendingBadge");
  if (badge) {
    badge.textContent = `待办 ${payload.pendingCount}`;
    badge.classList.toggle("empty", payload.pendingCount === 0);
  }

  const list = document.getElementById("trayMenuList");
  if (!list) {
    return;
  }
  list.replaceChildren();

  const bridge: ReceiptBridge | undefined = window.receiptBridge;

  for (const item of payload.items) {
    if (item.id === "toggle-mailbox") {
      continue;
    }
    if (item.type === "separator") {
      const hr = document.createElement("hr");
      hr.className = "tray-menu-sep";
      list.appendChild(hr);
      continue;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.danger ? "tray-menu-item danger" : "tray-menu-item";
    btn.setAttribute("role", item.type === "checkbox" ? "menuitemcheckbox" : "menuitem");
    if (item.type === "checkbox") {
      btn.setAttribute("aria-checked", item.checked ? "true" : "false");
    }
    if (item.enabled === false) {
      btn.disabled = true;
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "tray-menu-item-label";
    labelSpan.textContent = item.label ?? "";
    labelSpan.title = item.label ?? "";
    btn.appendChild(labelSpan);

    if (item.type === "checkbox") {
      const checkSpan = document.createElement("span");
      checkSpan.className = item.checked
        ? "tray-menu-check checked"
        : "tray-menu-check";
      checkSpan.textContent = item.checked ? "✓" : "";
      checkSpan.setAttribute("aria-hidden", "true");
      btn.appendChild(checkSpan);
    }

    if (item.id && item.enabled !== false) {
      const actionId = item.id;
      btn.addEventListener("click", () => {
        bridge?.send("tray-menu:action", { id: actionId });
      });
    }

    list.appendChild(btn);
  }
}

function mountTrayMenuWindow(): void {
  const bridge: ReceiptBridge | undefined = window.receiptBridge;
  if (!bridge) {
    return;
  }

  bridge.on("tray-menu:data", (payload) => {
    renderTrayMenu(payload);
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      bridge.send("tray-menu:close", undefined);
    }
  });
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  mountTrayMenuWindow();
}
