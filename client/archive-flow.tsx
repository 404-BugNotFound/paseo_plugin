import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, Text, View } from "react-native";
import {
  usePaseo,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";

type SidebarTheme = PluginSidebarViewProps["theme"];

export interface ArchiveTarget {
  readonly reference: WorkspaceRef;
  readonly name: string;
}

interface ArchiveWarning {
  readonly code?: string;
  readonly params?: Readonly<Record<string, string | number | boolean>>;
  readonly message: string;
  readonly plugin?: { readonly id: string; readonly name: string };
}

/**
 * The daemon's `archive_workspace_response` payload. The SDK type carries only `archivedAt`,
 * `error` and `warnings`; the host also forwards `canceled` and `directoryLeftBehind`.
 */
interface ArchiveOutcome {
  readonly archivedAt?: string | null;
  readonly error?: string | null;
  readonly warnings?: readonly ArchiveWarning[];
  readonly canceled?: boolean;
  readonly directoryLeftBehind?: { readonly path: string; readonly reason?: string } | null;
}

interface ConfirmItem {
  readonly reference: WorkspaceRef;
  readonly name: string;
  readonly reasons: readonly string[];
}

interface ArchiveFlowApi {
  /** Archives the targets, asking for confirmation first when Paseo or a plugin reports warnings. Resolves with how many workspaces were archived. */
  archive(targets: readonly ArchiveTarget[]): Promise<number>;
}

const ArchiveFlowContext = createContext<ArchiveFlowApi | null>(null);

export function useArchiveFlow(): ArchiveFlowApi {
  const flow = useContext(ArchiveFlowContext);
  if (!flow) throw new Error("useArchiveFlow must be used inside ArchiveFlowProvider");
  return flow;
}

function paramNumber(warning: ArchiveWarning, key: string): number | null {
  const value = warning.params?.[key];
  return typeof value === "number" ? value : null;
}

/** Mirrors Paseo's own archive warning wording, in the plugin's language. */
export function describeArchiveWarning(warning: ArchiveWarning): string {
  if (warning.plugin) return `${warning.plugin.name}：${warning.message}`;
  switch (warning.code) {
    case "agents.running": {
      const count = paramNumber(warning, "count");
      if (count === null) return warning.message;
      return `有 ${count} 个正在运行的智能体将被停止（撤销无法恢复已停止的轮次）`;
    }
    case "worktree.uncommitted_changes": {
      const files = paramNumber(warning, "files");
      if (files === null) return warning.message;
      const reason = `有 ${files} 个未提交的文件将被永久删除`;
      const diff: string[] = [];
      const additions = paramNumber(warning, "additions") ?? 0;
      const deletions = paramNumber(warning, "deletions") ?? 0;
      if (additions > 0) diff.push(`新增 ${additions} 行`);
      if (deletions > 0) diff.push(`删除 ${deletions} 行`);
      return diff.length > 0 ? `${reason}（${diff.join("，")}）` : reason;
    }
    case "directory.not_empty": {
      const entries = paramNumber(warning, "entries");
      if (entries === null) return warning.message;
      return `文件夹中的 ${entries} 个项目将被永久删除`;
    }
    case "check_failed":
      return `无法检查此工作区：${warning.message}`;
    default:
      return warning.message;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  if (typeof error === "string" && error.length > 0) return error;
  return "归档失败";
}

/**
 * Paseo blocks an archive when a check warns (running agents, uncommitted work, a non-empty
 * managed folder, a plugin hook). The user confirms the warnings and the archive is retried with
 * `force: true`, which is what Paseo's own sidebar does. Failures are surfaced as toasts instead
 * of being swallowed, so clicking archive never looks like a no-op.
 */
export function ArchiveFlowProvider({
  theme,
  children,
}: {
  theme: SidebarTheme;
  children: ReactNode;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const [pending, setPending] = useState<readonly ConfirmItem[] | null>(null);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const askConfirm = useCallback((items: readonly ConfirmItem[]) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setPending(items);
    });
  }, []);

  const settle = useCallback((confirmed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPending(null);
    resolve?.(confirmed);
  }, []);

  const runArchive = useCallback(
    async (target: ArchiveTarget, force: boolean): Promise<ArchiveOutcome> => {
      const handle = paseo.workspaces.ref(target.reference);
      const result = force ? await handle.archive({ force: true }) : await handle.archive();
      return result as ArchiveOutcome;
    },
    [paseo],
  );

  const performArchive = useCallback(
    async (rawTargets: readonly ArchiveTarget[]): Promise<number> => {
      const targets: ArchiveTarget[] = [];
      const seen = new Set<string>();
      for (const target of rawTargets) {
        if (seen.has(target.reference.key)) continue;
        seen.add(target.reference.key);
        targets.push(target);
      }
      if (targets.length === 0) return 0;

      const attempt = async (list: readonly ArchiveTarget[], force: boolean) => {
        const settled = await Promise.allSettled(
          list.map(async (target) => ({ target, outcome: await runArchive(target, force) })),
        );
        const blocked: ConfirmItem[] = [];
        let archivedCount = 0;
        let errorCount = 0;
        let firstError: string | null = null;
        for (const item of settled) {
          if (item.status === "rejected") {
            errorCount += 1;
            firstError ??= errorMessage(item.reason);
            continue;
          }
          const { target, outcome } = item.value;
          if (outcome.canceled) continue;
          // Blocked archives set both `error` and `warnings`, so warnings are checked first.
          const warnings = outcome.warnings ?? [];
          if (warnings.length > 0) {
            blocked.push({
              reference: target.reference,
              name: target.name,
              reasons: warnings.map(describeArchiveWarning),
            });
            continue;
          }
          if (outcome.error) {
            errorCount += 1;
            firstError ??= outcome.error;
            continue;
          }
          if (!outcome.archivedAt) {
            errorCount += 1;
            continue;
          }
          archivedCount += 1;
          if (outcome.directoryLeftBehind) {
            toast.show(`工作区已归档，但其文件夹仍在磁盘上：${outcome.directoryLeftBehind.path}`, {
              variant: "warning",
              durationMs: 5000,
            });
          }
        }
        return { blocked, archivedCount, errorCount, firstError };
      };

      const report = (
        result: { archivedCount: number; errorCount: number; firstError: string | null },
        fallback: string,
      ) => {
        if (result.archivedCount > 0) {
          const single = targets.length === 1;
          toast.show(
            single || result.archivedCount === 1
              ? "工作区已归档"
              : `已归档 ${result.archivedCount} 个工作区`,
            { variant: "success" },
          );
        }
        if (result.errorCount > 0) {
          const single = targets.length === 1;
          const message =
            result.firstError ??
            (single ? fallback : `有 ${result.errorCount} 个工作区归档失败`);
          toast.error(message);
        }
      };

      let archivedCount = 0;
      const first = await attempt(targets, false);
      report(first, "归档失败");
      archivedCount += first.archivedCount;
      if (first.blocked.length === 0) return archivedCount;

      const confirmed = await askConfirm(first.blocked);
      if (!confirmed) return archivedCount;

      const forced = await attempt(
        first.blocked.map((item) => ({ reference: item.reference, name: item.name })),
        true,
      );
      report(forced, "归档失败");
      archivedCount += forced.archivedCount;
      if (forced.blocked.length > 0) {
        toast.error(forced.blocked[0].reasons[0] ?? "归档失败");
      }
      return archivedCount;
    },
    [askConfirm, runArchive, toast],
  );

  // One archive flow at a time: a second request waits until the first confirmation is settled.
  const archive = useCallback(
    (targets: readonly ArchiveTarget[]): Promise<number> => {
      const next = queueRef.current.then(() => performArchive(targets));
      queueRef.current = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    [performArchive],
  );

  const api = useMemo<ArchiveFlowApi>(() => ({ archive }), [archive]);
  const single = pending !== null && pending.length === 1 ? pending[0] : null;
  const title =
    pending === null
      ? "归档工作区"
      : single !== null
        ? `归档“${single.name}”？`
        : `归档 ${pending.length} 个工作区？`;

  return (
    <ArchiveFlowContext.Provider value={api}>
      {children}
      <Modal
        title={title}
        icon={<Icon name="Archive" size={18} color={theme.colors.statusWarning} />}
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) settle(false);
        }}
      >
        <Modal.Content>
          {pending !== null ? (
            <View style={{ gap: 12 }}>
              {pending.length === 1 ? (
                pending[0].reasons.map((reason, index) => (
                  <Text
                    key={`${index}:${reason}`}
                    style={{
                      color: theme.colors.foreground,
                      fontSize: 13,
                      lineHeight: 20,
                    }}
                  >
                    {reason}
                  </Text>
                ))
              ) : (
                pending.map((item) => (
                  <View key={item.reference.key} style={{ gap: 2 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                        lineHeight: 20,
                      }}
                    >
                      {item.name}
                    </Text>
                    {item.reasons.map((reason, index) => (
                      <Text
                        key={`${index}:${reason}`}
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 13,
                          lineHeight: 20,
                        }}
                      >
                        {reason}
                      </Text>
                    ))}
                  </View>
                ))
              )}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "flex-end",
                  gap: 8,
                  marginTop: 4,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消归档"
                  onPress={() => settle(false)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>取消</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="确认归档"
                  onPress={() => settle(true)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 8,
                    backgroundColor: theme.colors.statusDanger,
                  }}
                >
                  <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "500" }}>归档</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </ArchiveFlowContext.Provider>
  );
}
