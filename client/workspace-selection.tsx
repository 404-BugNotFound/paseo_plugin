import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePaseo, type WorkspaceRef } from "@getpaseo/plugin/client";

export interface WorkspaceSelectionState {
  readonly active: boolean;
  readonly selected: ReadonlyMap<string, WorkspaceRef>;
  readonly archiving: boolean;
}

export interface WorkspaceSelectionApi {
  readonly state: WorkspaceSelectionState;
  enter(reference: WorkspaceRef): void;
  toggle(reference: WorkspaceRef): void;
  exit(): void;
  archiveSelected(): void;
}

const WorkspaceSelectionContext = createContext<WorkspaceSelectionApi | null>(null);

/** Multi-select mode for the sidebar list, mirroring Paseo's "选择" workspace action. */
export function WorkspaceSelectionProvider({ children }: { children: ReactNode }) {
  const paseo = usePaseo();
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState<ReadonlyMap<string, WorkspaceRef>>(() => new Map());
  const [archiving, setArchiving] = useState(false);
  const archivingRef = useRef(false);

  const enter = useCallback((reference: WorkspaceRef) => {
    setSelected(new Map([[reference.key, reference]]));
    setActive(true);
  }, []);

  const toggle = useCallback((reference: WorkspaceRef) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(reference.key)) {
        next.delete(reference.key);
      } else {
        next.set(reference.key, reference);
      }
      return next;
    });
  }, []);

  const exit = useCallback(() => {
    if (archivingRef.current) return;
    setSelected(new Map());
    setActive(false);
  }, []);

  const archiveSelected = useCallback(() => {
    if (archivingRef.current) return;
    const references = [...selected.values()];
    if (references.length === 0) {
      setActive(false);
      return;
    }
    archivingRef.current = true;
    setArchiving(true);
    void Promise.allSettled(
      references.map((reference) => paseo.workspaces.ref(reference).archive()),
    ).finally(() => {
      archivingRef.current = false;
      setArchiving(false);
      setSelected(new Map());
      setActive(false);
    });
  }, [paseo, selected]);

  const api = useMemo<WorkspaceSelectionApi>(
    () => ({
      state: { active, selected, archiving },
      enter,
      toggle,
      exit,
      archiveSelected,
    }),
    [active, selected, archiving, enter, toggle, exit, archiveSelected],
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
