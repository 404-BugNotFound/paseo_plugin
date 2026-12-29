import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Platform,
  Pressable,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from "react-native";
import {
  useWorkspaceLayout,
  type PluginChatFooterItemProps,
  type PluginClientContext,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { InspectorContent } from "./inspector-panel";
import {
  isInspectorOverlayOpen,
  subscribeInspectorOverlay,
} from "./inspector-overlay";
import {
  applyChatOverlayShift,
  ensureOverlayScrollbarHidden,
  isExplorerSidebarVisible,
  measureChatOverlayRect,
  subscribeChatLayout,
  type OverlayRect,
} from "./web";

/** React Native Web accepts CSS `fixed`; React Native's ViewStyle type omits it. */
const FIXED_POSITION = "fixed" as unknown as ViewStyle["position"];

export function ChatInspectorOverlay(
  props: PluginChatFooterItemProps & { client: PluginClientContext },
) {
  const { workspaceId } = props;
  if (!workspaceId) return <ChatInspectorOverlayBody {...props} explorerVisible={false} />;
  return <ChatInspectorOverlayWithLayout {...props} workspaceId={workspaceId} />;
}

function ChatInspectorOverlayWithLayout(
  props: PluginChatFooterItemProps & { client: PluginClientContext; workspaceId: string },
) {
  const explorerVisible = useWorkspaceLayout(props.workspaceId, (state) => state.explorer.visible);
  return <ChatInspectorOverlayBody {...props} explorerVisible={explorerVisible} />;
}

function ChatInspectorOverlayBody({
  agentId,
  workspaceId,
  theme,
  layout,
  client,
  explorerVisible,
}: PluginChatFooterItemProps & { client: PluginClientContext; explorerVisible: boolean }) {
  const open = useSyncExternalStore(
    subscribeInspectorOverlay,
    () => isInspectorOverlayOpen(agentId),
    () => false,
  );
  const [rect, setRect] = useState<OverlayRect | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const [atBottom, setAtBottom] = useState(false);

  useEffect(() => {
    setExpanded(false);
    setContentHeight(0);
    setAtBottom(false);
  }, [open, agentId]);

  useEffect(() => {
    if (!open || Platform.OS !== "web") {
      setRect(null);
      return;
    }
    ensureOverlayScrollbarHidden();
    const update = () => {
      // Hide while the right sidebar (Explorer) is open; return when it closes.
      // A closed overview stays closed because `open` itself is untouched.
      if (explorerVisible || isExplorerSidebarVisible()) {
        applyChatOverlayShift(null);
        setRect(null);
        return;
      }
      const next = measureChatOverlayRect();
      applyChatOverlayShift(next);
      setRect(next);
    };
    update();
    const unsubscribe = subscribeChatLayout(update);
    return () => {
      unsubscribe();
      applyChatOverlayShift(null);
    };
  }, [open, explorerVisible]);

  if (!open || Platform.OS !== "web" || !workspaceId || !rect) return null;

  const overflowing = contentHeight > rect.height + 1;
  const expandedHeight = Math.max(rect.height, Math.min(contentHeight, rect.fullHeight));
  const panelHeight = expanded ? expandedHeight : rect.height;
  const canScroll = expanded && contentHeight > panelHeight + 1;
  const showMore = overflowing && !expanded;
  const showScrollHint = canScroll && !atBottom;

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    setAtBottom(contentOffset.y + layoutMeasurement.height >= contentSize.height - 8);
  };

  const columnStyle: ViewStyle = {
    position: FIXED_POSITION,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: panelHeight,
    zIndex: 30,
    overflow: "hidden",
  };

  const pillStyle: ViewStyle = {
    position: "absolute",
    bottom: 8,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.appearance === "dark" ? theme.colors.surface2 : theme.colors.surface0,
  };

  return (
    <View testID="enhanced-search-overlay" style={columnStyle}>
      <InspectorContent
        theme={theme}
        compact={layout.compact}
        workspaceId={workspaceId}
        agentId={agentId}
        client={client}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        onScroll={handleScroll}
      />
      {showMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="查看更多"
          onPress={() => setExpanded(true)}
          style={pillStyle}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>查看更多</Text>
          <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
      {showScrollHint ? (
        <View pointerEvents="none" style={[pillStyle, { opacity: 0.9 }]}>
          <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            向下滑动查看更多
          </Text>
        </View>
      ) : null}
    </View>
  );
}
