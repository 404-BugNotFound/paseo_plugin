import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { usePaseo, useSettings, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  defaultUiPreferences,
  uiPreferences,
  type UiPreferences,
} from "../shared/preferences";
import { DisplayPreferencesPanel } from "./display-preferences";
import { COMPACT_BOTTOM_OVERHANG } from "./layout";
import { searchHost, type SearchResults } from "./search-engine";
import { SearchResultsList } from "./search-results";
import { WorkspaceActivityProvider } from "./workspace-activity";
import { WorkspaceTree } from "./workspace-tree";

type SidebarTheme = PluginSidebarViewProps["theme"];

function summarize(results: SearchResults): string {
  const titleHits = results.workspaces.length + results.agents.length;
  const contentHits = results.conversations.reduce((sum, item) => sum + item.totalMatches, 0);
  if (titleHits === 0 && contentHits === 0) return "无结果";
  const parts: string[] = [];
  if (titleHits > 0) parts.push(`${titleHits} 项标题匹配`);
  if (contentHits > 0) parts.push(`${contentHits} 处内容匹配`);
  return parts.join("，");
}

function SearchStatus({ theme, text }: { theme: SidebarTheme; text: string }) {
  return (
    <View style={{ padding: 16, alignItems: "center" }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, textAlign: "center" }}>
        {text}
      </Text>
    </View>
  );
}

export function EnhancedSearchView(view: PluginSidebarViewProps) {
  const { theme, layout } = view;
  const compact = layout.compact;
  const settings = useSettings(uiPreferences);
  const includeArchived = settings.status === "ready" ? settings.values.includeArchived : false;
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const preferences = settings.status === "ready" ? settings.values : defaultUiPreferences;
  const filtersActive =
    preferences.projectFilters.length > 0 ||
    preferences.labelFilters.length > 0 ||
    preferences.showBackground ||
    preferences.includeArchived;
  const updatePreferences = (patch: Partial<UiPreferences>) => {
    if (settings.status !== "ready" || settings.saving) return;
    void settings.save({ ...settings.values, ...patch }, settings.revision);
  };

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const trimmed = query.trim();
  const hasQuery = trimmed.length > 0;
  const activeQuery = hasQuery ? debouncedQuery : "";
  const paseo = usePaseo();
  const search = useQuery({
    queryKey: ["enhanced-search", activeQuery, includeArchived],
    queryFn: ({ signal }) => searchHost(paseo, activeQuery, includeArchived, signal),
    enabled: activeQuery.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });

  let content: ReactNode;
  if (!hasQuery) {
    content = <WorkspaceTree view={view} />;
  } else if (!activeQuery || (!search.data && search.isPending)) {
    content = <SearchStatus theme={theme} text="搜索中…" />;
  } else if (search.isError && !search.data) {
    const message = search.error instanceof Error ? search.error.message : String(search.error);
    content = <SearchStatus theme={theme} text={`搜索失败：${message}`} />;
  } else if (!search.data) {
    content = <SearchStatus theme={theme} text="搜索中…" />;
  } else {
    content = (
      <SearchResultsList
        view={view}
        results={search.data}
        query={search.data.query}
        searching={search.isFetching}
        includeArchived={includeArchived}
      />
    );
  }

  return (
    <WorkspaceActivityProvider
      activeWorkspaceKey={view.active.workspace?.key ?? null}
      activeAgentKey={view.active.agent?.key ?? null}
    >
      <View
        style={{
          flex: 1,
          marginBottom: compact ? -COMPACT_BOTTOM_OVERHANG : 0,
        }}
      >
        <View
          style={{
            paddingHorizontal: compact ? 16 : 8,
            paddingTop: compact ? 4 : 8,
            paddingBottom: compact ? 10 : 6,
            gap: 6,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: compact ? 8 : 6,
                backgroundColor: compact ? theme.colors.surface2 : theme.colors.surface0,
                borderWidth: 1,
                borderColor:
                  compact && preferencesOpen ? theme.colors.accent : theme.colors.border,
                borderRadius: compact ? 14 : 8,
                paddingLeft: compact ? 14 : 8,
                paddingRight: compact ? 6 : 8,
                minHeight: compact ? 48 : 32,
              }}
            >
              <Icon
                name="Search"
                size={compact ? 18 : 14}
                color={theme.colors.foregroundMuted}
              />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="搜索工作区、对话和消息…"
                placeholderTextColor={theme.colors.foregroundMuted}
                accessibilityLabel="增强搜索"
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                style={{
                  flex: 1,
                  color: theme.colors.foreground,
                  fontSize: compact
                    ? Math.max(16, theme.fontSize?.base ?? 14)
                    : (theme.fontSize?.base ?? 14),
                  paddingVertical: compact ? 8 : 4,
                  outlineWidth: 0,
                }}
              />
              {query.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索"
                  hitSlop={compact ? 10 : 6}
                  onPress={() => setQuery("")}
                >
                  <Icon
                    name="X"
                    size={compact ? 18 : 14}
                    color={theme.colors.foregroundMuted}
                  />
                </Pressable>
              ) : null}
              {compact ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="显示偏好"
                  accessibilityState={{ expanded: preferencesOpen }}
                  onPress={() => setPreferencesOpen((open) => !open)}
                  hitSlop={6}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: preferencesOpen ? theme.colors.surface0 : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name="Filter"
                    size={18}
                    color={
                      preferencesOpen || filtersActive
                        ? theme.colors.accent
                        : theme.colors.foregroundMuted
                    }
                  />
                  {filtersActive ? (
                    <View
                      style={{
                        position: "absolute",
                        top: 6,
                        right: 6,
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor: theme.colors.accent,
                      }}
                    />
                  ) : null}
                </Pressable>
              ) : null}
            </View>
            {compact ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="显示偏好"
                accessibilityState={{ expanded: preferencesOpen }}
                onPress={() => setPreferencesOpen((open) => !open)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: preferencesOpen ? theme.colors.accent : theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="Filter" size={14} color={theme.colors.foregroundMuted} />
                {filtersActive ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 5,
                      right: 5,
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: theme.colors.accent,
                    }}
                  />
                ) : null}
              </Pressable>
            )}
          </View>
          {hasQuery && search.data ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
              <Text
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  color: theme.colors.foregroundMuted,
                  fontSize: compact ? 12 : 11,
                }}
              >
                {search.isFetching ? "更新中…" : summarize(search.data)}
              </Text>
            </View>
          ) : null}
        </View>
        {preferencesOpen ? (
          <DisplayPreferencesPanel
            theme={theme}
            compact={compact}
            preferences={preferences}
            onChange={updatePreferences}
            onClose={() => setPreferencesOpen(false)}
          />
        ) : null}
        {content}
      </View>
    </WorkspaceActivityProvider>
  );
}
