import { Pressable, Text, View, type StyleProp, type TextStyle } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { requestMessageJump } from "./jump";
import { useHoverTitleRef } from "./hover-title";
import { COMPACT_LIST_BOTTOM_PADDING } from "./layout";
import type {
  AgentHit,
  ConversationHit,
  SearchResults,
  SnippetHit,
  WorkspaceHit,
} from "./search-engine";
import { highlightSegments, type TextSegment } from "./text";

type SidebarTheme = PluginSidebarViewProps["theme"];

function HighlightedText({
  segments,
  theme,
  style,
  numberOfLines,
  tooltip,
}: {
  segments: TextSegment[];
  theme: SidebarTheme;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  tooltip?: string;
}) {
  const titleHoverRef = useHoverTitleRef(tooltip ?? null);
  return (
    <Text ref={titleHoverRef} style={style} numberOfLines={numberOfLines}>
      {segments.map((segment, index) =>
        segment.match ? (
          <Text key={index} style={{ color: theme.colors.accent, fontWeight: "600" }}>
            {segment.text}
          </Text>
        ) : (
          <Text key={index}>{segment.text}</Text>
        ),
      )}
    </Text>
  );
}

function ArchivedBadge({ theme, compact }: { theme: SidebarTheme; compact?: boolean }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 4,
        paddingHorizontal: compact ? 5 : 4,
        paddingVertical: compact ? 2 : 1,
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: compact ? 11 : 10 }}>
        已归档
      </Text>
    </View>
  );
}

function Section({
  title,
  theme,
  compact,
  children,
}: {
  title: string;
  theme: SidebarTheme;
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <View>
      <Text
        accessibilityRole="header"
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: compact ? 13 : 11,
          paddingHorizontal: 12,
          paddingTop: compact ? 14 : 12,
          paddingBottom: compact ? 6 : 4,
        }}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

function WorkspaceResultRow({
  hit,
  query,
  view,
}: {
  hit: WorkspaceHit;
  query: string;
  view: PluginSidebarViewProps;
}) {
  const { theme } = view;
  const compact = view.layout.compact;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开工作区 ${hit.title}`}
      onPress={() => view.navigation.openWorkspace(hit.ref)}
      style={{
        minHeight: compact ? 44 : 28,
        paddingHorizontal: 12,
        paddingVertical: compact ? 8 : 4,
        justifyContent: "center",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 8 : 6 }}>
        <HighlightedText
          segments={highlightSegments(hit.title, query)}
          theme={theme}
          numberOfLines={1}
          tooltip={hit.title}
          style={{
            flex: 1,
            color: theme.colors.foreground,
            fontSize: compact ? 14 : 12,
            lineHeight: compact ? 20 : 16,
          }}
        />
        {hit.archived ? <ArchivedBadge theme={theme} compact={compact} /> : null}
      </View>
      {hit.subtitle ? (
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: compact ? 12 : 11,
            lineHeight: compact ? 17 : 15,
          }}
        >
          {hit.subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

function AgentResultRow({
  hit,
  query,
  view,
}: {
  hit: AgentHit;
  query: string;
  view: PluginSidebarViewProps;
}) {
  const { theme } = view;
  const compact = view.layout.compact;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开对话 ${hit.title}`}
      onPress={() => view.navigation.openAgent(hit.ref)}
      style={{
        minHeight: compact ? 44 : 28,
        paddingHorizontal: 12,
        paddingVertical: compact ? 8 : 4,
        justifyContent: "center",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 8 : 6 }}>
        <HighlightedText
          segments={highlightSegments(hit.title, query)}
          theme={theme}
          numberOfLines={1}
          tooltip={hit.title}
          style={{
            flex: 1,
            color: theme.colors.foreground,
            fontSize: compact ? 14 : 12,
            lineHeight: compact ? 20 : 16,
          }}
        />
        {hit.archived ? <ArchivedBadge theme={theme} compact={compact} /> : null}
      </View>
      {hit.subtitle ? (
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: compact ? 12 : 11,
            lineHeight: compact ? 17 : 15,
          }}
        >
          {hit.subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

function ConversationResult({
  hit,
  query,
  view,
}: {
  hit: ConversationHit;
  query: string;
  view: PluginSidebarViewProps;
}) {
  const { theme } = view;
  const compact = view.layout.compact;
  const open = () => view.navigation.openAgent(hit.ref);
  const titleHoverRef = useHoverTitleRef(hit.title);
  const jumpTo = (snippet: SnippetHit) => {
    requestMessageJump({
      agentId: hit.agentId,
      messageId: snippet.messageId,
      seq: snippet.seq,
      promptSeq: snippet.promptSeq,
    });
    open();
  };
  const firstSnippet = hit.snippets[0];
  const openGroup = () => {
    if (firstSnippet) jumpTo(firstSnippet);
    else open();
  };
  const shownMatches = hit.snippets.reduce((sum, snippet) => sum + snippet.count, 0);
  return (
    <View style={{ marginBottom: compact ? 6 : 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开对话 ${hit.title}`}
        onPress={openGroup}
        style={{
          minHeight: compact ? 44 : 28,
          paddingHorizontal: 12,
          paddingVertical: compact ? 8 : 4,
          flexDirection: "row",
          alignItems: "center",
          gap: compact ? 8 : 6,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text
            ref={titleHoverRef}
            numberOfLines={1}
            style={{
              color: theme.colors.foreground,
              fontSize: compact ? 14 : 12,
              lineHeight: compact ? 20 : 16,
              fontWeight: "600",
            }}
          >
            {hit.title}
          </Text>
          {hit.subtitle ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: compact ? 12 : 11,
                lineHeight: compact ? 17 : 15,
              }}
            >
              {hit.subtitle}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: theme.colors.accent, fontSize: compact ? 13 : 11 }}>
          {hit.totalMatches} 处
        </Text>
        {hit.archived ? <ArchivedBadge theme={theme} compact={compact} /> : null}
      </Pressable>
      {hit.snippets.map((snippet) => (
        <Pressable
          key={`${snippet.seq}-${snippet.role}`}
          accessibilityRole="button"
          accessibilityLabel={`打开对话 ${hit.title} 中的匹配消息`}
          onPress={() => jumpTo(snippet)}
          style={{
            paddingLeft: compact ? 22 : 20,
            paddingRight: 12,
            paddingVertical: compact ? 8 : 3,
          }}
        >
          <Text
            numberOfLines={3}
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: compact ? 13 : 11,
              lineHeight: compact ? 19 : 15,
            }}
          >
            <Text
              style={{
                color: snippet.role === "user" ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontWeight: "600",
              }}
            >
              {snippet.role === "user" ? "你：" : "助手："}
            </Text>
            {snippet.segments.map((segment, index) =>
              segment.match ? (
                <Text key={index} style={{ color: theme.colors.accent, fontWeight: "600" }}>
                  {segment.text}
                </Text>
              ) : (
                <Text key={index}>{segment.text}</Text>
              ),
            )}
          </Text>
        </Pressable>
      ))}
      {hit.snippets.length === 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`打开对话 ${hit.title} 查看匹配内容`}
          onPress={open}
          style={{
            paddingLeft: compact ? 22 : 20,
            paddingRight: 12,
            paddingVertical: compact ? 8 : 3,
          }}
        >
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: compact ? 13 : 11,
              lineHeight: compact ? 19 : 15,
            }}
          >
            点击打开对话查看匹配内容
          </Text>
        </Pressable>
      ) : null}
      {hit.totalMatches > shownMatches && hit.snippets.length > 0 ? (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: compact ? 12 : 11,
            paddingLeft: compact ? 22 : 20,
            paddingRight: 12,
            paddingVertical: compact ? 4 : 2,
          }}
        >
          还有 {hit.totalMatches - shownMatches} 处匹配
        </Text>
      ) : null}
    </View>
  );
}

export function SearchResultsList({
  view,
  results,
  query,
  searching,
  includeArchived,
}: {
  view: PluginSidebarViewProps;
  results: SearchResults;
  query: string;
  searching: boolean;
  includeArchived: boolean;
}) {
  const { theme } = view;
  const compact = view.layout.compact;
  const contentMatches = results.conversations.reduce(
    (sum, item) => sum + item.totalMatches,
    0,
  );
  const empty =
    results.workspaces.length === 0 &&
    results.agents.length === 0 &&
    results.conversations.length === 0;
  return (
    <ScrollView
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: compact ? COMPACT_LIST_BOTTOM_PADDING : 16 }}
    >
      {empty ? (
        <View style={{ padding: compact ? 24 : 16, alignItems: "center", gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: compact ? 14 : 12 }}>
            未找到匹配结果
          </Text>
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: compact ? 13 : 11,
              lineHeight: compact ? 19 : 15,
              textAlign: "center",
            }}
          >
            {includeArchived
              ? "试试其他关键词"
              : "试试其他关键词，或勾选“包含已归档”搜索归档对话"}
          </Text>
        </View>
      ) : null}
      {results.workspaces.length > 0 ? (
        <Section title={`工作区 · ${results.workspaces.length}`} theme={theme} compact={compact}>
          {results.workspaces.map((hit) => (
            <WorkspaceResultRow key={hit.ref.key} hit={hit} query={query} view={view} />
          ))}
        </Section>
      ) : null}
      {results.agents.length > 0 ? (
        <Section title={`对话标题 · ${results.agents.length}`} theme={theme} compact={compact}>
          {results.agents.map((hit) => (
            <AgentResultRow key={hit.ref.key} hit={hit} query={query} view={view} />
          ))}
        </Section>
      ) : null}
      {results.conversations.length > 0 ? (
        <Section
          title={`对话内容 · ${results.conversations.length} 个对话，${contentMatches} 处匹配`}
          theme={theme}
          compact={compact}
        >
          {results.conversations.map((hit) => (
            <ConversationResult key={hit.ref.key} hit={hit} query={query} view={view} />
          ))}
        </Section>
      ) : null}
      <Text
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: compact ? 12 : 11,
          paddingHorizontal: 12,
          paddingTop: 10,
        }}
      >
        已搜索 {results.searchedAgents} 个对话
        {results.failedAgents > 0 ? `，${results.failedAgents} 个未能搜索` : ""}
      </Text>
      {searching ? (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: compact ? 12 : 11,
            paddingHorizontal: 12,
            paddingTop: 4,
          }}
        >
          正在更新结果…
        </Text>
      ) : null}
    </ScrollView>
  );
}
