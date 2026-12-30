import { useEffect, useRef, useState } from "react";
import {
  useSettings,
  useWorkspaces,
  type PluginClientContext,
  type PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { SidebarFooterIcon } from "@getpaseo/plugin/client/ui";
import { ChatInspectorOverlay } from "./client/chat-inspector-overlay";
import { ChatJumpBridge } from "./client/chat-jump-bridge";
import {
  disposeHeaderButtons,
  ensureHeaderButton,
} from "./client/header-buttons";
import { EnhancedSearchView } from "./client/search-view";
import { EnhancedSearchSettings } from "./client/settings-screen";
import {
  applyDefaultExplorerTarget,
  ensureImageAttachmentPreviews,
  ensureRunningIndicatorAnimation,
} from "./client/web";
import { uiPreferences } from "./shared/preferences";

const VIEW_ID = "enhanced-search";

/**
 * Phone entry: on compact (phone) layouts the icon lives in the More sheet, giving a way back
 * to the enhanced-search view; Paseo draws a "插件" (Plugins) group above the sidebar view when
 * the entry is a header item, so the entry lives in the footer instead. On wide (desktop)
 * layouts the icon is hidden: the sidebar view is already switched through
 * Settings > Sidebar > Sidebar view (or the Command Center item), so the footer strip does not
 * need an extra magnifier that stays highlighted while the view is active. The auto-select
 * effect still runs on every layout because the component itself stays mounted.
 */
function EnhancedSearchFooterEntry({
  client,
  layout,
}: PluginSidebarItemProps & { client: PluginClientContext }) {
  const settings = useSettings(uiPreferences);
  const [active, setActive] = useState(() => client.sidebarView.isActive(VIEW_ID));
  const autoSelectAttempted = useRef(false);
  const workspaces = useWorkspaces();
  const defaultExplorerEnabled =
    settings.status === "ready" ? settings.values.defaultExplorer : null;

  useEffect(() => {
    if (defaultExplorerEnabled === null) return;
    applyDefaultExplorerTarget(defaultExplorerEnabled);
  }, [defaultExplorerEnabled]);

  useEffect(() => {
    const update = () => setActive(client.sidebarView.isActive(VIEW_ID));
    update();
    const unsubscribe = client.sidebarView.subscribe(update);
    return () => {
      void unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    for (const reference of workspaces) ensureHeaderButton(client, reference.id);
  }, [client, workspaces]);

  useEffect(() => {
    if (autoSelectAttempted.current) return;
    if (settings.status !== "ready") return;
    autoSelectAttempted.current = true;
    if (settings.values.autoSelected) return;
    void settings.save({ ...settings.values, autoSelected: true }, settings.revision);
    void client.sidebarView.select(VIEW_ID).catch(() => {});
  }, [client, settings]);

  if (!layout.compact) return null;
  return (
    <SidebarFooterIcon
      icon="Search"
      label="增强搜索"
      active={active}
      onPress={() => {
        void client.sidebarView.select(VIEW_ID).catch(() => {});
      }}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  ensureRunningIndicatorAnimation();
  const cleanups: Array<() => void | Promise<void>> = [];
  cleanups.push(ensureImageAttachmentPreviews());
  cleanups.push(
    client.addSidebarView({
      id: VIEW_ID,
      title: "增强搜索",
      description: "搜索工作区、对话标题和所有对话内容",
      Component: EnhancedSearchView,
    }),
  );
  cleanups.push(
    client.addSidebarFooterIcon({
      id: "enhanced-search-entry",
      title: "增强搜索",
      Component: (props) => <EnhancedSearchFooterEntry {...props} client={client} />,
    }),
  );
  cleanups.push(
    client.addCommandCenterItem({
      id: "enhanced-search-open",
      title: "增强搜索",
      icon: "Search",
      keywords: ["search", "conversation", "message", "搜索", "对话"],
      context: "global",
      async onSelect() {
        await client.sidebarView.select(VIEW_ID);
      },
    }),
  );
  cleanups.push(
    client.addSettingsScreen({
      id: "settings",
      title: "增强搜索",
      icon: "Search",
      Component: EnhancedSearchSettings,
    }),
  );
  cleanups.push(
    client.addChatFooterItem({
      id: "enhanced-search-jump-bridge",
      Component: ChatJumpBridge,
    }),
  );
  cleanups.push(
    client.addChatFooterItem({
      id: "enhanced-search-inspector-overlay",
      Component: (props) => <ChatInspectorOverlay {...props} client={client} />,
    }),
  );
  cleanups.push(() => disposeHeaderButtons());

  void client.paseo.workspaces
    .list({})
    .then((result) => {
      for (const entry of result.entries) ensureHeaderButton(client, entry.id);
    })
    .catch(() => {});

  return () => {
    for (const cleanup of cleanups) void cleanup();
  };
}
