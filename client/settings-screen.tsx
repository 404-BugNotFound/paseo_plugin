import { useRef } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import {
  serverPreferences,
  uiPreferences,
  type UiPreferences,
} from "../shared/preferences";

type OverviewCardKey = keyof UiPreferences["overviewCards"];

const OVERVIEW_CARD_OPTIONS: readonly {
  key: OverviewCardKey;
  label: string;
  hint: string;
}[] = [
  { key: "overview", label: "概览", hint: "分支、改动、上下文、缓存命中、Token 与费用" },
  { key: "usage", label: "用量", hint: "DeepSeek 余额与 Paseo 用量报告" },
  { key: "subagents", label: "子智能体", hint: "当前会话的子智能体列表" },
  { key: "todos", label: "任务清单", hint: "当前会话最新的任务清单" },
  { key: "mcp", label: "MCP", hint: "当前提供方配置的 MCP 服务及开关" },
];

export function EnhancedSearchSettings() {
  const settings = useSettings(serverPreferences);
  const ui = useSettings(uiPreferences);
  const apiKeyRef = useRef<SettingsInputHandle>(null);
  const baseUrlRef = useRef<SettingsInputHandle>(null);

  const uiStatusLabel =
    ui.status === "loading"
      ? "加载设置…"
      : ui.status === "invalid"
        ? `设置数据无效：${ui.error}`
        : ui.status === "error"
          ? `读取设置失败：${ui.error}`
          : null;

  const overviewSection = (
    <SettingsSection title="概览面板" info="选择右侧概览面板中展示的块，默认全部展示；保存在本设备。">
      <SettingsCard>
        {ui.status === "ready" ? (
          OVERVIEW_CARD_OPTIONS.map((option) => (
            <SettingsSwitch
              key={option.key}
              label={option.label}
              hint={option.hint}
              value={ui.values.overviewCards[option.key]}
              disabled={ui.saving}
              onValueChange={(value) => {
                if (ui.saving) return;
                void ui.save(
                  {
                    ...ui.values,
                    overviewCards: { ...ui.values.overviewCards, [option.key]: value },
                  },
                  ui.revision,
                );
              }}
            />
          ))
        ) : (
          <SettingsRow label={uiStatusLabel ?? "读取设置失败"} />
        )}
        {ui.status === "ready" && ui.saveError ? (
          <SettingsRow label={`保存失败：${ui.saveError}`} />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );

  const defaultOpenSection = (
    <SettingsSection
      title="默认打开方式"
      info="把 Paseo 的全局首选编辑器设为系统文件管理器（Windows 为 Explorer，macOS 为 Finder，Linux 为 Files）。只影响没有单独选过编辑器的项目和新项目；在某个项目里手动选过编辑器的会保留原选择。仅桌面端生效，保存在本设备。"
    >
      <SettingsCard>
        {ui.status === "ready" ? (
          <SettingsSwitch
            label="新项目默认用 Explorer 打开"
            hint="工作区头部「打开」按钮和下拉菜单默认选中 Explorer；已在项目里手动选过编辑器的保持原样。"
            value={ui.values.defaultExplorer}
            disabled={ui.saving}
            onValueChange={(value) => {
              if (ui.saving) return;
              void ui.save(
                { ...ui.values, defaultExplorer: value },
                ui.revision,
              );
            }}
          />
        ) : (
          <SettingsRow label={uiStatusLabel ?? "读取设置失败"} />
        )}
        {ui.status === "ready" && ui.saveError ? (
          <SettingsRow label={`保存失败：${ui.saveError}`} />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );

  if (settings.status !== "ready") {
    const message =
      settings.status === "loading"
        ? "加载设置…"
        : settings.status === "invalid"
          ? `设置数据无效：${settings.error}`
          : `读取设置失败：${settings.error}`;
    return (
      <>
        {overviewSection}
        {defaultOpenSection}
        <SettingsSection title="DeepSeek 余额">
          <SettingsCard>
            <SettingsRow label={message} />
          </SettingsCard>
        </SettingsSection>
      </>
    );
  }

  const save = () => {
    if (settings.saving) return;
    const deepseekApiKey = (apiKeyRef.current?.getText() ?? settings.values.deepseekApiKey).trim();
    const deepseekBaseUrl =
      (baseUrlRef.current?.getText() ?? settings.values.deepseekBaseUrl).trim() ||
      "https://api.deepseek.com";
    void settings.save({ deepseekApiKey, deepseekBaseUrl }, settings.revision);
  };

  return (
    <>
      {overviewSection}
      {defaultOpenSection}
      <SettingsSection
        title="DeepSeek 余额"
        info="用于右侧栏显示 DeepSeek API 余额；留空时回退到环境变量 DEEPSEEK_API_KEY。"
      >
        <SettingsCard>
          <SettingsInput
            ref={apiKeyRef}
            label="DeepSeek API Key"
            hint={settings.saveError ?? "在 platform.deepseek.com 创建，仅保存在本机 daemon 的插件设置中。"}
            initialValue={settings.values.deepseekApiKey}
            onChangeText={() => {}}
            placeholder="sk-..."
            secureTextEntry
            disabled={settings.saving}
          />
          <SettingsInput
            ref={baseUrlRef}
            label="API Base URL"
            initialValue={settings.values.deepseekBaseUrl}
            onChangeText={() => {}}
            placeholder="https://api.deepseek.com"
            disabled={settings.saving}
          />
          <SettingsAction
            label="保存设置"
            actionLabel={settings.saving ? "保存中…" : "保存"}
            onPress={save}
            disabled={settings.saving}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
