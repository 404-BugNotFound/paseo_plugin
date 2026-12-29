import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { WorkspaceRef } from "@getpaseo/plugin/client";

export interface WorkspaceSelectionEntry {
  readonly reference: WorkspaceRef;
  readonly name: string;
}

export interface WorkspaceSelectionState {
  readonly active: boolean;
  readonly selected: ReadonlyMap<string, WorkspaceSelectionEntry>;
}

export interface WorkspaceSelectionApi {
  readonly state: WorkspaceSelectionState;
  enter(reference: WorkspaceRef, name: string): void;
  toggle(reference: WorkspaceRef, name: string): void;
  exit(): void;
}

const WorkspaceSelectionContext = createContext<WorkspaceSelectionApi | null>(null);

/** Multi-select mode for the sidebar list, mirroring Paseo's "选择" workspace action. */
export function WorkspaceSelectionProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState<ReadonlyMap<string, WorkspaceSelectionEntry>>(
    () => new Map(),
  );

  const enter = useCallback((reference: WorkspaceRef, name: string) => {
    setSelected(new Map([[reference.key, { reference, name }]]));
    setActive(true);
  }, []);

  const toggle = useCallback((reference: WorkspaceRef, name: string) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(reference.key)) {
        next.delete(reference.key);
      } else {
        next.set(reference.key, { reference, name });
      }
      return next;
    });
  }, []);

  const exit = useCallback(() => {
    setSelected(new Map());
    setActive(false);
  }, []);

  const api = useMemo<WorkspaceSelectionApi>(
    () => ({
      state: { active, selected },
      enter,
      toggle,
      exit,
    }),
    [active, selected, enter, toggle, exit],
  );

  return (
    <WorkspaceSelectionContext.Provider value={api}>{children}</WorkspaceSelectionContext.Provider>
  );
}

export function useWorkspaceSelection(): WorkspaceSelectionApi {
  const context = useContext(WorkspaceSelectionContext);
  if (!context) {
    throw new Error("useWorkspaceSelection must be used inside WorkspaceSelectionProvider");
  }
  return context;
}
