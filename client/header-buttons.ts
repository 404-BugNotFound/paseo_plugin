import { Platform } from "react-native";
import type { PluginClientContext, PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import {
  isInspectorOverlayOpen,
  subscribeInspectorOverlay,
  toggleInspectorOverlay,
} from "./inspector-overlay";

/** Distinct from the sidebar's PanelRight toggle icon. */
export const INSPECTOR_ICON = "LayoutDashboard";
const HEADER_BUTTON_ID = "enhanced-search-inspector-toggle";

interface Registration {
  unsubscribeLayout: () => void;
  unsubscribeOverlay: () => void;
  remove: () => void;
}

const registrations = new Map<string, Registration>();

function currentAgentId(layout: PluginWorkspaceLayout): string | null {
  const state = layout.get();
  const focused = state.tabs.find((tab) => tab.id === state.focusedTabId);
  if (focused?.panelId === "paseo/agent" && typeof focused.params.agentId === "string") {
    return focused.params.agentId;
  }
  const mainPanes = state.panes.filter((pane) => pane.kind === "main");
  const pane = mainPanes.find((item) => item.id === state.focusedPaneId) ?? mainPanes[0];
  const active = state.tabs.find((tab) => tab.id === pane?.activeTabId);
  if (active?.panelId === "paseo/agent" && typeof active.params.agentId === "string") {
    return active.params.agentId;
  }
  return null;
}

function isInspectorOpen(layout: PluginWorkspaceLayout): boolean {
  const agentId = currentAgentId(layout);
  return agentId !== null && isInspectorOverlayOpen(agentId);
}

function toggleInspector(layout: PluginWorkspaceLayout) {
  const agentId = currentAgentId(layout);
  if (!agentId) return;
  if (!isInspectorOverlayOpen(agentId) && layout.get().explorer.visible) {
    // Overview hides while the Explorer sidebar is open, so collapse it first on an explicit open.
    layout.explorer.hide();
  }
  toggleInspectorOverlay(agentId);
}

export function ensureHeaderButton(client: PluginClientContext, workspaceId: string) {
  if (registrations.has(workspaceId)) return;
  const layout = client.workspaceLayout(workspaceId);
  const sync = () => {
    const open = isInspectorOpen(layout);
    registration.update({
      title: open ? "隐藏会话概览" : "显示会话概览",
      icon: INSPECTOR_ICON,
      behavior: { kind: "action", onPress: () => toggleInspector(layout) },
    });
  };
  const registration = client.addHeaderButton({
    id: HEADER_BUTTON_ID,
    workspaceId,
    button: {
      title: "显示会话概览",
      icon: INSPECTOR_ICON,
      visible: Platform.OS === "web",
      behavior: { kind: "action", onPress: () => toggleInspector(layout) },
    },
  });
  const unsubscribeLayout = layout.subscribe(sync);
  const unsubscribeOverlay = subscribeInspectorOverlay(sync);
  sync();
  registrations.set(workspaceId, {
    unsubscribeLayout,
    unsubscribeOverlay,
    remove: () => {
      registration.remove();
    },
  });
}

export function disposeHeaderButtons() {
  for (const registration of registrations.values()) {
    registration.unsubscribeLayout();
    registration.unsubscribeOverlay();
    registration.remove();
  }
  registrations.clear();
}
