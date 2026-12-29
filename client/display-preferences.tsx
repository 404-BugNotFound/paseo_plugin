import { useQuery } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import {
  usePaseo,
  useProject,
  useProjects,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { UiPreferences } from "../shared/preferences";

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

function SectionLabel({ theme, text }: { theme: SidebarTheme; text: string }) {
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        fontWeight: "500",
        paddingHorizontal: 8,
        paddingTop: 6,
        paddingBottom: 2,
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
  onPress,
}: {
  theme: SidebarTheme;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: 28,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 8,
        borderRadius: 6,
        backgroundColor: selected ? theme.colors.surface2 : undefined,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{label}</Text>
      {selected ? <Icon name="Check" size={12} color={theme.colors.accent} /> : null}
    </Pressable>
  );
}

function CheckRow({
  theme,
  label,
  checked,
  onPress,
}: {
  theme: SidebarTheme;
  label: string;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: 28,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: 6,
      }}
    >
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: checked ? theme.colors.accent : theme.colors.border,
          backgroundColor: checked ? theme.colors.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? <Icon name="Check" size={10} color={theme.colors.accentForeground} /> : null}
      </View>
      <Text
        numberOfLines={1}
        style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1 }}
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
  onToggle,
}: {
  theme: SidebarTheme;
  reference: ProjectRef;
  checked: boolean;
  onToggle: () => void;
}) {
  const displayName = useProject(reference, (project) => project.displayName);
  return (
    <CheckRow
      theme={theme}
      label={displayName ?? reference.id}
      checked={checked}
      onPress={onToggle}
    />
  );
}

export function DisplayPreferencesPanel({
  theme,
  preferences,
  onChange,
  onClose,
}: {
  theme: SidebarTheme;
  preferences: UiPreferences;
  onChange: (patch: Partial<UiPreferences>) => void;
  onClose: () => void;
}) {
  const paseo = usePaseo();
  const projects = useProjects({ orderBy: "displayName" });
  const labelsQuery = useQuery({
    queryKey: ["enhanced-search", "workspace-labels"],
    queryFn: () => paseo.workspaces.labels.list(),
    staleTime: 30_000,
    retry: false,
  });
  const labels = labelsQuery.data?.labels ?? [];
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
        marginHorizontal: 8,
        marginBottom: 8,
        borderRadius: 8,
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
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
          显示偏好
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭显示偏好"
          hitSlop={6}
          onPress={onClose}
        >
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ paddingVertical: 6, gap: 2 }}>
        <SectionLabel theme={theme} text="排序" />
        {SORT_OPTIONS.map((option) => (
          <RadioRow
            key={option.value}
            theme={theme}
            label={option.label}
            selected={preferences.sort === option.value}
            onPress={() => onChange({ sort: option.value })}
          />
        ))}
        <SectionLabel theme={theme} text="分组" />
        {GROUPING_OPTIONS.map((option) => (
          <RadioRow
            key={option.value}
            theme={theme}
            label={option.label}
            selected={preferences.grouping === option.value}
            onPress={() => onChange({ grouping: option.value })}
          />
        ))}
        <SectionLabel theme={theme} text="筛选" />
        <CheckRow
          theme={theme}
          label="显示后台工作区"
          checked={preferences.showBackground}
          onPress={() => onChange({ showBackground: !preferences.showBackground })}
        />
        <CheckRow
          theme={theme}
          label="包含已归档"
          checked={preferences.includeArchived}
          onPress={() => onChange({ includeArchived: !preferences.includeArchived })}
        />
        {projects.length > 0 ? (
          <>
            <SectionLabel theme={theme} text="项目" />
            {projects.map((reference) => (
              <ProjectFilterRow
                key={reference.key}
                theme={theme}
                reference={reference}
                checked={preferences.projectFilters.includes(reference.key)}
                onToggle={() => toggleProject(reference.key)}
              />
            ))}
          </>
        ) : null}
        {labels.length > 0 ? (
          <>
            <SectionLabel theme={theme} text="标签" />
            {labels.map((label) => (
              <CheckRow
                key={label.name}
                theme={theme}
                label={label.name}
                checked={preferences.labelFilters.includes(label.name)}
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
            style={{ marginTop: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: 12 }}>清除筛选</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
