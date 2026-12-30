import { Pressable, Text, View } from "react-native";
import {
  useProject,
  useProjects,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { UiPreferences } from "../shared/preferences";
import { useWorkspaceLabelCatalog } from "./workspace-labels";

type SidebarTheme = PluginSidebarViewProps["theme"];

const SORT_OPTIONS: readonly { value: UiPreferences["sort"]; label: string }[] = [
  { value: "lastPrompt", label: "最近提示词" },
  { value: "created", label: "创建时间" },
  { value: "status", label: "状态" },
  { value: "statusChange", label: "状态变更" },
];

const GROUPING_OPTIONS: readonly { value: UiPreferences["grouping"]; label: string }[] = [
  { value: "project", label: "项目" },
  { value: "status", label: "状态" },
  { value: "none", label: "不分组" },
];

function SectionLabel({
  theme,
  text,
  compact,
}: {
  theme: SidebarTheme;
  text: string;
  compact?: boolean;
}) {
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: compact ? 12 : 11,
        fontWeight: "500",
        paddingHorizontal: compact ? 10 : 8,
        paddingTop: compact ? 10 : 6,
        paddingBottom: compact ? 4 : 2,
      }}
    >
      {text}
    </Text>
  );
}

function RadioRow({
  theme,
  label,
  selected,
  compact,
  onPress,
}: {
  theme: SidebarTheme;
  label: string;
  selected: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: compact ? 40 : 28,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: compact ? 10 : 8,
        borderRadius: compact ? 8 : 6,
        backgroundColor: selected ? theme.colors.surface2 : undefined,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: compact ? 14 : 12 }}>
        {label}
      </Text>
      {selected ? (
        <Icon name="Check" size={compact ? 15 : 12} color={theme.colors.accent} />
      ) : null}
    </Pressable>
  );
}

function CheckRow({
  theme,
  label,
  checked,
  compact,
  onPress,
}: {
  theme: SidebarTheme;
  label: string;
  checked: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: compact ? 40 : 28,
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 10 : 8,
        paddingHorizontal: compact ? 10 : 8,
        borderRadius: compact ? 8 : 6,
      }}
    >
      <View
        style={{
          width: compact ? 18 : 14,
          height: compact ? 18 : 14,
          borderRadius: compact ? 4 : 3,
          borderWidth: 1,
          borderColor: checked ? theme.colors.accent : theme.colors.border,
          backgroundColor: checked ? theme.colors.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? (
          <Icon
            name="Check"
            size={compact ? 13 : 10}
            color={theme.colors.accentForeground}
          />
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        style={{
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 12,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ProjectFilterRow({
  theme,
  reference,
  checked,
  compact,
  onToggle,
}: {
  theme: SidebarTheme;
  reference: ProjectRef;
  checked: boolean;
  compact?: boolean;
  onToggle: () => void;
}) {
  const displayName = useProject(reference, (project) => project.displayName);
  return (
    <CheckRow
      theme={theme}
      label={displayName ?? reference.id}
      checked={checked}
      compact={compact}
      onPress={onToggle}
    />
  );
}

export function DisplayPreferencesPanel({
  theme,
  preferences,
  onChange,
  onClose,
  compact,
}: {
  theme: SidebarTheme;
  preferences: UiPreferences;
  onChange: (patch: Partial<UiPreferences>) => void;
  onClose: () => void;
  compact?: boolean;
}) {
  const projects = useProjects({ orderBy: "displayName" });
  const labelsQuery = useWorkspaceLabelCatalog();
  const labels = labelsQuery.data ?? [];
  const filtersActive =
    preferences.projectFilters.length > 0 ||
    preferences.labelFilters.length > 0 ||
    preferences.showBackground ||
    preferences.includeArchived;

  const toggleProject = (key: string) => {
    onChange({
      projectFilters: preferences.projectFilters.includes(key)
        ? preferences.projectFilters.filter((item) => item !== key)
        : [...preferences.projectFilters, key],
    });
  };

  const toggleLabel = (name: string) => {
    onChange({
      labelFilters: preferences.labelFilters.includes(name)
        ? preferences.labelFilters.filter((item) => item !== name)
        : [...preferences.labelFilters, name],
    });
  };

  return (
    <View
      style={{
        marginHorizontal: compact ? 16 : 8,
        marginBottom: compact ? 10 : 8,
        borderRadius: compact ? 10 : 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: compact ? 12 : 10,
          paddingVertical: compact ? 12 : 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: compact ? 14 : 12,
            fontWeight: "500",
          }}
        >
          显示偏好
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭显示偏好"
          hitSlop={compact ? 12 : 6}
          onPress={onClose}
        >
          <Icon name="X" size={compact ? 18 : 14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <ScrollView
        style={{ maxHeight: compact ? 360 : 320 }}
        contentContainerStyle={{
          paddingVertical: compact ? 6 : 6,
          paddingHorizontal: compact ? 4 : 0,
          gap: compact ? 2 : 2,
        }}
      >
        <SectionLabel theme={theme} text="排序" compact={compact} />
        {SORT_OPTIONS.map((option) => (
          <RadioRow
            key={option.value}
            theme={theme}
            label={option.label}
            selected={preferences.sort === option.value}
            compact={compact}
            onPress={() => onChange({ sort: option.value })}
          />
        ))}
        <SectionLabel theme={theme} text="分组" compact={compact} />
        {GROUPING_OPTIONS.map((option) => (
          <RadioRow
            key={option.value}
            theme={theme}
            label={option.label}
            selected={preferences.grouping === option.value}
            compact={compact}
            onPress={() => onChange({ grouping: option.value })}
          />
        ))}
        <SectionLabel theme={theme} text="筛选" compact={compact} />
        <CheckRow
          theme={theme}
          label="显示后台工作区"
          checked={preferences.showBackground}
          compact={compact}
          onPress={() => onChange({ showBackground: !preferences.showBackground })}
        />
        <CheckRow
          theme={theme}
          label="包含已归档"
          checked={preferences.includeArchived}
          compact={compact}
          onPress={() => onChange({ includeArchived: !preferences.includeArchived })}
        />
        {projects.length > 0 ? (
          <>
            <SectionLabel theme={theme} text="项目" compact={compact} />
            {projects.map((reference) => (
              <ProjectFilterRow
                key={reference.key}
                theme={theme}
                reference={reference}
                checked={preferences.projectFilters.includes(reference.key)}
                compact={compact}
                onToggle={() => toggleProject(reference.key)}
              />
            ))}
          </>
        ) : null}
        {labels.length > 0 ? (
          <>
            <SectionLabel theme={theme} text="标签" compact={compact} />
            {labels.map((label) => (
              <CheckRow
                key={label.name}
                theme={theme}
                label={label.name}
                checked={preferences.labelFilters.includes(label.name)}
                compact={compact}
                onPress={() => toggleLabel(label.name)}
              />
            ))}
          </>
        ) : null}
        {filtersActive ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清除筛选"
            onPress={() =>
              onChange({
                showBackground: false,
                includeArchived: false,
                projectFilters: [],
                labelFilters: [],
              })
            }
            style={{
              marginTop: 4,
              paddingHorizontal: compact ? 10 : 8,
              paddingVertical: compact ? 10 : 6,
              borderRadius: compact ? 8 : 6,
            }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: compact ? 14 : 12 }}>
              清除筛选
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
