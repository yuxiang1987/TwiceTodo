// src/preload/index.ts
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { IpcEventMap, IpcInvokeMap, IpcSendMap, ReceiptBridge } from "../shared/ipc-types";

export const ALLOWED_INVOKE = new Set<keyof IpcInvokeMap>([
  "store:get-snapshot",
  "ticket:create",
  "ticket:update-status",
  "ticket:update-meta",
  "ticket:toggle-task-line",
  "ticket:delete",
  "ticket:undo-staging",
  "ticket:begin-edit",
  "ticket:update",
  "draft:save",
  "settings:update",
  "mailbox:save-dock",
  "demo:trigger-due",
  "hotkey:get-status",
  "hotkey:retry",
  "system:open-accessibility-settings",
  "storage:get-info",
  "storage:pick-dir",
  "storage:reset-dir",
  "storage:open-dir",
  "obsidian:pick-dir",
  "obsidian:sync-now",
  "obsidian:open-dir",
  "launcher:pick-app",
  "launcher:replace-app",
  "launcher:remove-app",
  "launcher:launch",
  "launcher:list-installed",
  "launcher:add-installed",
  "launcher:replace-installed",
]);

export const ALLOWED_SEND = new Set<keyof IpcSendMap>([
  "window:set-mouse-ignore",
  "window:notify-collapsed",
  "session:close",
  "session:forward-key-visual",
  "session:virtual-key-press",
  "mailbox:drag-move",
  "mailbox:toggle-pin",
  "mailbox:set-roll-tab",
  "mailbox:set-roll-open",
  "staging:set-paused",
  "staging:dismiss",
  "settings:open",
  "settings:close",
  "fx:flight-done",
  "tray-menu:action",
  "tray-menu:close",
]);

export const ALLOWED_EVENTS = new Set<keyof IpcEventMap>([
  "store:broadcast",
  "session:visibility",
  "session:key-visual",
  "session:virtual-key",
  "mailbox:command",
  "ticket:due-alert",
  "fx:play-flight",
  "hotkey:status-changed",
  "tray-menu:data",
]);

export interface MinimalIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  send(channel: string, ...args: unknown[]): void;
  on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): unknown;
  removeListener(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): unknown;
}

/**
 * 构造编译期 + 运行期双白名单冻结桥接对象，严禁将裸 ipcRenderer 暴露给渲染进程。
 */
export function createReceiptBridge(ipc: MinimalIpcRenderer): ReceiptBridge {
  const bridge: ReceiptBridge = {
    invoke<K extends keyof IpcInvokeMap>(
      channel: K,
      payload: IpcInvokeMap[K]["req"]
    ): Promise<IpcInvokeMap[K]["res"]> {
      if (!ALLOWED_INVOKE.has(channel)) {
        return Promise.reject(
          new Error(`[Security] Blocked unauthorized invoke channel: ${String(channel)}`)
        );
      }
      return ipc.invoke(channel, payload) as Promise<IpcInvokeMap[K]["res"]>;
    },
    send<K extends keyof IpcSendMap>(channel: K, payload: IpcSendMap[K]): void {
      if (!ALLOWED_SEND.has(channel)) {
        console.error(`[Security] Blocked unauthorized send channel: ${String(channel)}`);
        return;
      }
      ipc.send(channel, payload);
    },
    on<K extends keyof IpcEventMap>(
      channel: K,
      handler: (payload: IpcEventMap[K]) => void
    ): () => void {
      if (!ALLOWED_EVENTS.has(channel)) {
        throw new Error(`[Security] Blocked unauthorized event channel: ${String(channel)}`);
      }
      const wrapped = (_ev: IpcRendererEvent, data: unknown) => {
        handler(data as IpcEventMap[K]);
      };
      ipc.on(channel, wrapped);
      return () => {
        ipc.removeListener(channel, wrapped);
      };
    },
  };

  return Object.freeze(bridge);
}

if (
  typeof contextBridge !== "undefined" &&
  contextBridge !== null &&
  typeof contextBridge.exposeInMainWorld === "function" &&
  typeof ipcRenderer !== "undefined" &&
  ipcRenderer !== null
) {
  const bridge = createReceiptBridge(ipcRenderer);
  contextBridge.exposeInMainWorld("receiptBridge", bridge);
}
