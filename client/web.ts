import { openExternalUrl } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import type { MessageJumpRequest } from "./jump";

type DomRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type DomEventInit = {
  bubbles?: boolean;
  cancelable?: boolean;
  button?: number;
  buttons?: number;
  pointerId?: number;
  pointerType?: string;
  isPrimary?: boolean;
  state?: unknown;
};

type DomEvent = {
  preventDefault(): void;
  stopPropagation?(): void;
};

type DomEventConstructor = new (type: string, init?: DomEventInit) => DomEvent;

type DomElement = {
  id?: string;
  style: Record<string, string>;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  parentElement: DomElement | null;
  firstChild?: DomElement | null;
  children?: ArrayLike<DomElement>;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  scrollIntoView(options?: { block?: string; behavior?: string }): void;
  getClientRects(): { length: number };
  getBoundingClientRect(): DomRect;
  getAttribute?(name: string): string | null;
  setAttribute?(name: string, value: string): void;
  removeAttribute?(name: string): void;
  addEventListener?(type: string, listener: (event: DomEvent) => void): void;
  removeEventListener?(type: string, listener: (event: DomEvent) => void): void;
  remove?(): void;
  click?: () => void;
  dispatchEvent?: (event: DomEvent) => boolean;
  textContent?: string;
  innerHTML?: string;
  appendChild?: (child: DomElement) => void;
  insertBefore?: (child: DomElement, reference: DomElement | null) => void;
  removeChild?: (child: DomElement) => void;
};

type DomDocument = {
  body?: DomElement | null;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  createElement?: (tag: string) => DomElement;
};

type DomWindow = {
  innerHeight: number;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  dispatchEvent?: (event: unknown) => boolean;
};

type ComputedStyle = {
  backgroundColor: string;
  borderTopWidth: string;
  backgroundImage?: string;
  borderTopColor?: string;
  visibility?: string;
  display?: string;
  paddingLeft?: string;
  paddingRight?: string;
  maxWidth?: string;
};

type DomResizeObserver = {
  observe(target: DomElement): void;
  disconnect(): void;
};

type DomResizeObserverConstructor = new (callback: () => void) => DomResizeObserver;

type DomMutationObserver = {
  observe(target: DomElement, options: Record<string, unknown>): void;
  disconnect(): void;
};

type DomMutationObserverConstructor = new (callback: () => void) => DomMutationObserver;

type DomStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Tallest the column may grow when expanded (down to the window bottom). */
  fullHeight: number;
  /** Space to reserve on the right side of the conversation window. */
  reserve: number;
}

export function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

type HoverTitleElement = {
  setAttribute?: (name: string, value: string) => void;
  removeAttribute?: (name: string) => void;
};

/**
 * Sets the browser's native hover tooltip (`title`) on a rendered host element so a still-hovered
 * truncated title reveals its full text. No-op outside the web runtime.
 */
export function setHoverTitle(target: unknown, text: string | null | undefined): void {
  if (Platform.OS !== "web") return;
  if (typeof target !== "object" || target === null) return;
  const element = target as HoverTitleElement;
  if (typeof element.setAttribute !== "function") return;
  const value = text?.trim();
  if (value) {
    element.setAttribute("title", value);
  } else {
    element.removeAttribute?.("title");
  }
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}

function isDomDocument(value: unknown): value is DomDocument {
  return (
    typeof value === "object" &&
    value !== null &&
    "querySelector" in value &&
    typeof value.querySelector === "function" &&
    "querySelectorAll" in value &&
    typeof value.querySelectorAll === "function"
  );
}

function getDocument(): DomDocument | null {
  const value: unknown = Reflect.get(globalThis, "document");
  return isDomDocument(value) ? value : null;
}

function isDomWindow(value: unknown): value is DomWindow {
  return (
    typeof value === "object" &&
    value !== null &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function" &&
    "removeEventListener" in value &&
    typeof value.removeEventListener === "function"
  );
}

function getWindow(): DomWindow | null {
  const value: unknown = Reflect.get(globalThis, "window");
  return isDomWindow(value) ? value : null;
}

function getResizeObserver(): DomResizeObserverConstructor | null {
  const value: unknown = Reflect.get(globalThis, "ResizeObserver");
  return typeof value === "function" ? (value as DomResizeObserverConstructor) : null;
}

function getMutationObserver(): DomMutationObserverConstructor | null {
  const value: unknown = Reflect.get(globalThis, "MutationObserver");
  return typeof value === "function" ? (value as DomMutationObserverConstructor) : null;
}

function getLocalStorage(): DomStorage | null {
  let value: unknown;
  try {
    value = Reflect.get(globalThis, "localStorage");
  } catch {
    return null;
  }
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as DomStorage).getItem !== "function" ||
    typeof (value as DomStorage).setItem !== "function" ||
    typeof (value as DomStorage).removeItem !== "function"
  ) {
    return null;
  }
  return value as DomStorage;
}

function getNavigatorUserAgent(): string {
  const value: unknown = Reflect.get(globalThis, "navigator");
  if (typeof value !== "object" || value === null) return "";
  const userAgent = Reflect.get(value, "userAgent");
  return typeof userAgent === "string" ? userAgent : "";
}

function requestFrame(callback: () => void): void {
  const raf: unknown = Reflect.get(globalThis, "requestAnimationFrame");
  if (typeof raf === "function") {
    try {
      Reflect.apply(raf, globalThis, [callback]);
      return;
    } catch {
      // Fall through to the timer.
    }
  }
  setTimeout(callback, 60);
}

function getComputedStyleFn(): ((element: DomElement) => ComputedStyle) | null {
  const value: unknown = Reflect.get(globalThis, "getComputedStyle");
  if (typeof value !== "function") return null;
  return (element: DomElement) =>
    Reflect.apply(value as (element: DomElement) => ComputedStyle, globalThis, [element]);
}

/** Highest ancestor of the composer input (below the chat window root) that draws the input box. */
function findComposerBox(root: DomElement): DomElement | null {
  const editable = root.querySelector('[contenteditable="true"]');
  if (!editable) return null;
  const getStyle = getComputedStyleFn();
  if (!getStyle) return editable;
  let node: DomElement | null = editable;
  let best: DomElement | null = null;
  while (node.parentElement && node.parentElement !== root) {
    const style = getStyle(node);
    const hasBackground =
      style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      style.backgroundColor !== "transparent" &&
      style.backgroundColor !== "";
    const borderWidth = Number.parseFloat(style.borderTopWidth);
    if (hasBackground || borderWidth > 0) best = node;
    node = node.parentElement;
  }
  return best ?? editable;
}

/** Desktop/web only: whether the right sidebar (Explorer) is currently visible. */
export function isExplorerSidebarVisible(): boolean {
  if (Platform.OS !== "web") return false;
  const doc = getDocument();
  if (!doc) return false;
  const sidebar = doc.querySelector('[data-testid="workspace-explorer-sidebar"]');
  if (!sidebar || !isVisible(sidebar)) return false;
  return sidebar.getBoundingClientRect().width > 1;
}

const NEW_WORKSPACE_SCREEN_SELECTORS: Record<string, true> = {
  '[data-testid="new-workspace-header"]': true,
  '[data-testid="new-workspace-project-picker-trigger"]': true,
  '[data-testid="new-workspace-launch-submit"]': true,
};

function hasNewWorkspaceScreen(doc: DomDocument): boolean {
  return Object.keys(NEW_WORKSPACE_SCREEN_SELECTORS).some(
    (selector) => doc.querySelector(selector) !== null,
  );
}

function getEventConstructor(name: string): DomEventConstructor | null {
  const value: unknown = Reflect.get(globalThis, name);
  return typeof value === "function" ? (value as DomEventConstructor) : null;
}

/**
 * RNW Pressable listens to pointer events (and onClick); RNGH tap gestures listen to
 * pointer events only. Dispatch the full sequence so either implementation reacts.
 */
function dispatchPressSequence(element: DomElement): void {
  const Pointer = getEventConstructor("PointerEvent");
  const Mouse = getEventConstructor("MouseEvent");
  const EventCtor = getEventConstructor("Event");
  const PointerOrMouse = Pointer ?? Mouse ?? EventCtor;
  if (PointerOrMouse) {
    const down: DomEventInit = {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
    };
    const up: DomEventInit = { ...down, buttons: 0 };
    element.dispatchEvent?.(new PointerOrMouse("pointerdown", down));
    element.dispatchEvent?.(new PointerOrMouse("mousedown", down));
    element.dispatchEvent?.(new PointerOrMouse("pointerup", up));
    element.dispatchEvent?.(new PointerOrMouse("mouseup", up));
  }
  if (Mouse) {
    element.dispatchEvent?.(
      new Mouse("click", { bubbles: true, cancelable: true, button: 0 }),
    );
  }
  element.click?.();
}

/** Desktop/web only: opens Paseo's own New workspace screen via its sidebar launcher. */
export async function openNewWorkspaceScreen(): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const doc = getDocument();
  if (!doc) return false;
  if (hasNewWorkspaceScreen(doc)) return true;
  const launcher = doc.querySelector('[data-testid="sidebar-global-new-workspace"]');
  if (!launcher) return false;
  dispatchPressSequence(launcher);
  await delay(120);
  if (hasNewWorkspaceScreen(doc)) return true;
  // Fallback: plain DOM click in case pointer events were ignored.
  launcher.click?.();
  await delay(120);
  return hasNewWorkspaceScreen(doc);
}

/**
 * Opens Paseo's own New workspace screen through its internal link router. Works on every
 * platform, including phones, where the DOM helpers above are unavailable. Internal links carry
 * no route params, so the screen falls back to its default project; the user can switch it in the
 * project picker.
 */
export async function openNewWorkspaceRoute(): Promise<boolean> {
  try {
    await openExternalUrl("paseo://new");
    return true;
  } catch {
    return false;
  }
}

export interface NewWorkspaceRouteTarget {
  serverId: string;
  projectId?: string;
  sourceDirectory?: string;
  displayName?: string;
  noProject?: boolean;
}

/**
 * Desktop/web only: navigates Paseo's router to its New workspace screen with the target project
 * (or "No project") preselected, mirroring the URL its own sidebar + button builds.
 */
export async function navigateToNewWorkspace(target: NewWorkspaceRouteTarget): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const win = getWindow();
  const doc = getDocument();
  if (!win || !doc) return false;
  const query: string[] = [];
  const add = (key: string, value: string) => {
    query.push(`${key}=${encodeURIComponent(value)}`);
  };
  if (target.serverId) add("serverId", target.serverId);
  if (target.sourceDirectory) add("dir", target.sourceDirectory);
  if (target.displayName) add("name", target.displayName);
  if (target.projectId) add("projectId", target.projectId);
  if (target.noProject) add("noProject", "1");
  const path = query.length > 0 ? `/new?${query.join("&")}` : "/new";
  const historyValue: unknown = Reflect.get(win, "history");
  if (typeof historyValue !== "object" || historyValue === null) return false;
  const pushState: unknown = Reflect.get(historyValue, "pushState");
  if (typeof pushState !== "function") return false;
  const id = `enhanced-search-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  try {
    Reflect.apply(pushState, historyValue, [{ id }, "", path]);
  } catch {
    return false;
  }
  const PopState = getEventConstructor("PopStateEvent");
  const EventCtor = getEventConstructor("Event");
  const EventWithState = PopState ?? EventCtor;
  if (EventWithState && typeof win.dispatchEvent === "function") {
    try {
      win.dispatchEvent(new EventWithState("popstate", { state: { id } }));
    } catch {
      // The URL already changed; the router may still react on the next tick.
    }
  }
  await delay(180);
  return hasNewWorkspaceScreen(doc);
}

export type NewWorkspaceProjectTarget = { kind: "project"; name: string } | { kind: "noProject" };

function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, "");
}

function findNewWorkspaceProjectOption(
  doc: DomDocument,
  target: NewWorkspaceProjectTarget,
): DomElement | null {
  if (target.kind === "noProject") {
    return doc.querySelector('[data-testid="new-workspace-project-picker-no-project"]');
  }
  const options = Array.from(
    doc.querySelectorAll('[data-testid^="new-workspace-project-picker-option-"]'),
  );
  const wanted = normalizeLabel(target.name);
  if (wanted.length === 0) return null;
  let prefixMatch: DomElement | null = null;
  for (const option of options) {
    const label = normalizeLabel(option.textContent ?? "");
    if (label === wanted) return option;
    if (!prefixMatch && label.startsWith(wanted)) prefixMatch = option;
  }
  return prefixMatch;
}

async function waitForNewWorkspaceProjectOption(
  doc: DomDocument,
  target: NewWorkspaceProjectTarget,
  timeoutMs: number,
): Promise<DomElement | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const option = findNewWorkspaceProjectOption(doc, target);
    if (option) return option;
    if (Date.now() >= deadline) return null;
    await delay(40);
  }
}

/**
 * Desktop/web only: selects a project (or "No project") in the open New workspace screen's
 * project picker so the clicked sidebar group's + button preselects that project.
 */
export async function selectNewWorkspaceProject(
  target: NewWorkspaceProjectTarget,
): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const doc = getDocument();
  if (!doc) return false;
  const trigger = doc.querySelector('[data-testid="new-workspace-project-picker-trigger"]');
  if (!trigger) return false;
  let option = findNewWorkspaceProjectOption(doc, target);
  if (!option) {
    dispatchPressSequence(trigger);
    option = await waitForNewWorkspaceProjectOption(doc, target, 500);
    if (!option) {
      // Fallback: plain DOM click in case pointer events were ignored.
      trigger.click?.();
      option = await waitForNewWorkspaceProjectOption(doc, target, 500);
    }
  }
  if (!option) return false;
  dispatchPressSequence(option);
  await delay(120);
  return true;
}

function visibleChatContainer(doc: DomDocument): DomElement | null {
  const containers = Array.from(doc.querySelectorAll('[data-testid="agent-chat-scroll"]'));
  const visible = containers.filter(isVisible);
  return visible[0] ?? containers[0] ?? null;
}

const OVERLAY_SCROLLBAR_CSS =
  '[data-testid="enhanced-search-overlay"] * { scrollbar-width: none; -ms-overflow-style: none; } ' +
  '[data-testid="enhanced-search-overlay"] *::-webkit-scrollbar { display: none; width: 0; height: 0; }';

let overlayStyleInstalled = false;

/** Desktop/web only: hides scrollbars inside the floating overview column. */
export function ensureOverlayScrollbarHidden(): void {
  if (Platform.OS !== "web" || overlayStyleInstalled) return;
  const doc = getDocument();
  const head = doc?.querySelector("head");
  if (!doc?.createElement || !head?.appendChild) return;
  const style = doc.createElement("style");
  style.textContent = OVERLAY_SCROLLBAR_CSS;
  head.appendChild(style);
  overlayStyleInstalled = true;
}

const SYNCED_LOADER_DOT_COUNT = 6;
const SYNCED_LOADER_DURATION_MS = 950;
/** Mirrors Paseo's SyncedLoader opacity table: rows are steps, columns are dots. */
const SYNCED_LOADER_OPACITY: readonly (readonly number[])[] = [
  [1, 0, 0.78, 0, 0.56, 0.34],
  [0.78, 1, 0.56, 0, 0.34, 0],
  [0.56, 0.78, 0.34, 1, 0, 0],
  [0.34, 0.56, 0, 0.78, 0, 1],
  [0, 0.34, 0, 0.56, 1, 0.78],
  [0, 0, 1, 0.34, 0.78, 0.56],
];

function buildRunningIndicatorCss(): string {
  const blocks: string[] = [];
  for (let dot = 0; dot < SYNCED_LOADER_DOT_COUNT; dot += 1) {
    const frames: string[] = [];
    for (let step = 0; step < SYNCED_LOADER_DOT_COUNT; step += 1) {
      const percent = ((step / SYNCED_LOADER_DOT_COUNT) * 100).toFixed(4).replace(/\.?0+$/, "");
      frames.push(`${percent}% { opacity: ${SYNCED_LOADER_OPACITY[step][dot]}; }`);
    }
    frames.push(`100% { opacity: ${SYNCED_LOADER_OPACITY[0][dot]}; }`);
    blocks.push(`@keyframes ep-synced-loader-dot-${dot} { ${frames.join(" ")} }`);
    blocks.push(
      `[data-testid="turn-working-indicator"] [data-testid="synced-loader-dot"]:nth-child(${dot + 1}) { animation: ep-synced-loader-dot-${dot} ${SYNCED_LOADER_DURATION_MS}ms step-end infinite; }`,
    );
  }
  return blocks.join(" ");
}

/**
 * Desktop/web only: Paseo's running-turn loader rests on a static frame when the OS asks for
 * reduced motion (Windows "Animation effects" off). Re-enable the same 6-dot animation for the
 * turn footer indicator with a CSS animation, which also overrides the inline resting opacity.
 */
export function ensureRunningIndicatorAnimation(): void {
  if (Platform.OS !== "web") return;
  const doc = getDocument();
  const head = doc?.querySelector("head");
  if (!doc?.createElement || !head?.appendChild) return;
  const css = buildRunningIndicatorCss();
  const existing = head.querySelector("#enhanced-search-running-indicator");
  if (existing) {
    existing.textContent = css;
    return;
  }
  const style = doc.createElement("style");
  style.id = "enhanced-search-running-indicator";
  style.textContent = css;
  head.appendChild(style);
}

/** Paseo's localStorage key holding the global fallback preferred-editor target id. */
const PASEO_PREFERRED_EDITOR_KEY = "@paseo:preferred-editor";

/** Paseo's desktop editor target id for the OS file manager (Explorer, Finder, or Files). */
export function fileManagerTargetId(): string {
  const userAgent = getNavigatorUserAgent().toLowerCase();
  if (userAgent.includes("win")) return "explorer";
  if (userAgent.includes("mac")) return "finder";
  return "file-manager";
}

/**
 * Desktop/web only: point Paseo's global preferred-editor fallback at the OS file manager so
 * projects without a stored choice (including every new project) default to Explorer. Projects
 * the user picked an editor for keep their own per-project key and stay untouched.
 */
export function applyDefaultExplorerTarget(enabled: boolean): void {
  if (Platform.OS !== "web") return;
  const storage = getLocalStorage();
  if (!storage) return;
  const target = fileManagerTargetId();
  try {
    if (enabled) {
      if (storage.getItem(PASEO_PREFERRED_EDITOR_KEY) !== target) {
        storage.setItem(PASEO_PREFERRED_EDITOR_KEY, target);
      }
    } else if (storage.getItem(PASEO_PREFERRED_EDITOR_KEY) === target) {
      storage.removeItem(PASEO_PREFERRED_EDITOR_KEY);
    }
  } catch {
    // Storage can be unavailable; leave the preference untouched.
  }
}

const COMPOSER_IMAGE_PILL_TESTID = "composer-image-attachment-pill";
const COMPOSER_ATTACHMENT_TRAY_TESTID = "composer-attachment-tray";
const ATTACHMENT_LINE_TESTID = "attachment-line";
const IMAGE_PREVIEWS_TESTID = "enhanced-search-image-previews";
const IMAGE_PREVIEWS_STYLE_ID = "enhanced-search-image-previews-style";
/** Attribute this plugin puts on native attachment elements it hides in favor of the previews. */
const PREVIEW_HIDDEN_ATTR = "data-ep-preview-hidden";

/** Attachment overlays rendered inside the tray subtree that must not feed the preview strip. */
const ATTACHMENT_LIST_TESTIDS: Record<string, true> = {
  "attachment-list": true,
  "attachment-sheet": true,
  "attachment-lightbox": true,
};

const IMAGE_PREVIEWS_CSS = [
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; width: 100%; max-width: 100%; }`,
  // Collapse the native attachment line without removing it from layout: Paseo measures its
  // width to decide chip overflow, and display:none would report a zero width and churn renders.
  `[${PREVIEW_HIDDEN_ATTR}="line"] { height: 0 !important; min-height: 0 !important; max-height: 0 !important; overflow: hidden !important; padding-top: 0 !important; padding-bottom: 0 !important; margin-top: 0 !important; margin-bottom: 0 !important; border-top-width: 0 !important; border-bottom-width: 0 !important; visibility: hidden !important; pointer-events: none !important; }`,
  `[${PREVIEW_HIDDEN_ATTR}="chip"] { display: none !important; }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview { position: relative; flex: none; width: 84px; height: 84px; }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview-frame { display: block; width: 100%; height: 100%; padding: 0; margin: 0; border: 0; border-radius: 12px; overflow: hidden; background: rgba(127, 127, 127, 0.18); cursor: zoom-in; box-shadow: 0 0 0 1px rgba(127, 127, 127, 0.28), 0 4px 12px rgba(0, 0, 0, 0.22); transition: transform 120ms ease; appearance: none; -webkit-appearance: none; }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview-frame:hover { transform: translateY(-1px); }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview-frame img { display: block; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview-remove { position: absolute; top: -6px; right: -6px; width: 22px; height: 22px; border-radius: 999px; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.62); color: #fff; font: 600 15px/1 system-ui, sans-serif; cursor: pointer; user-select: none; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); }`,
  `[data-testid="${IMAGE_PREVIEWS_TESTID}"] .ep-image-preview-remove:hover { background: rgba(0, 0, 0, 0.82); }`,
].join(" ");

function ensureImagePreviewStyles(doc: DomDocument): void {
  const head = doc.querySelector("head");
  if (!doc.createElement || !head?.appendChild) return;
  const existing = head.querySelector(`#${IMAGE_PREVIEWS_STYLE_ID}`);
  if (existing) {
    existing.textContent = IMAGE_PREVIEWS_CSS;
    return;
  }
  const style = doc.createElement("style");
  style.id = IMAGE_PREVIEWS_STYLE_ID;
  style.textContent = IMAGE_PREVIEWS_CSS;
  head.appendChild(style);
}

interface ComposerPreviewEntry {
  /** Native chip element used to proxy lightbox and remove clicks. */
  chip: DomElement;
  url: string;
  /** Visible native pill to hide; Paseo's overflow census chips are already invisible. */
  hideTarget: DomElement | null;
  line: DomElement;
  /** True when the attachment line holds nothing but these images. */
  onlyImages: boolean;
}

interface ComposerPreviewGroup {
  box: DomElement;
  tray: DomElement;
  entries: ComposerPreviewEntry[];
}

interface MountedPreviewStrip {
  box: DomElement;
  tray: DomElement;
  root: DomElement;
  signature: string;
}

function getTestId(element: DomElement): string | null {
  return element.getAttribute?.("data-testid") ?? null;
}

/** True when an attachment popover or lightbox sits between element and stopAt. */
function isInsideAttachmentOverlay(element: DomElement, stopAt: DomElement | null): boolean {
  let current: DomElement | null = element.parentElement;
  while (current && current !== stopAt) {
    const testId = getTestId(current);
    if (testId && ATTACHMENT_LIST_TESTIDS[testId]) return true;
    current = current.parentElement;
  }
  return false;
}

function hasAriaHiddenAncestor(element: DomElement, stopAt: DomElement): boolean {
  let current: DomElement | null = element.parentElement;
  while (current && current !== stopAt) {
    if ((current.getAttribute?.("aria-hidden") ?? "") === "true") return true;
    current = current.parentElement;
  }
  return false;
}

function hasImageDescendant(element: DomElement): boolean {
  return element.querySelector("img") !== null;
}

/** The composer input box: the nearest ancestor of the tray that draws a background or border. */
function findComposerBoxForTray(tray: DomElement): DomElement | null {
  const getStyle = getComputedStyleFn();
  const parent = tray.parentElement;
  if (!getStyle) return parent;
  let node: DomElement | null = parent;
  for (let depth = 0; node && depth < 6; depth += 1) {
    const style = getStyle(node);
    const hasBackground =
      style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      style.backgroundColor !== "transparent" &&
      style.backgroundColor !== "";
    const borderWidth = Number.parseFloat(style.borderTopWidth ?? "");
    if (hasBackground || borderWidth > 0) return node;
    node = node.parentElement;
  }
  return parent;
}

/** The preview image URL rendered inside Paseo's image attachment pill. */
function previewUrlFromPill(pill: DomElement): string | null {
  for (const image of Array.from(pill.querySelectorAll("img"))) {
    const src = image.getAttribute?.("src")?.trim();
    if (src) return src;
  }
  const getStyle = getComputedStyleFn();
  if (!getStyle) return null;
  for (const node of [pill, ...Array.from(pill.querySelectorAll("*"))]) {
    const match = /url\((["']?)(.*?)\1\)/.exec(getStyle(node).backgroundImage ?? "");
    if (match?.[2]) return match[2];
  }
  return null;
}

function isComposerBoxOnScreen(box: DomElement): boolean {
  if (!isVisible(box)) return false;
  const rect = box.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 20) return false;
  const win = getWindow();
  if (win && (rect.bottom <= 0 || rect.top >= win.innerHeight)) return false;
  return true;
}

/** Visible image pills inside an attachment line (Paseo drops the testID on census chips). */
function visibleImagePillsInLine(line: DomElement): DomElement[] {
  return Array.from(line.querySelectorAll(`[data-testid="${COMPOSER_IMAGE_PILL_TESTID}"]`)).filter(
    (pill) => !hasAriaHiddenAncestor(pill, line),
  );
}

/** Aria-hidden overflow census rows inside an attachment line, outermost only. */
function hiddenChipRowsInLine(line: DomElement): DomElement[] {
  return Array.from(line.querySelectorAll('[aria-hidden="true"]')).filter(
    (row) => !hasAriaHiddenAncestor(row, line),
  );
}

/**
 * True when every attachment chip in the line is an image. Visible pills carry the image
 * testID; when the row overflows, Paseo renders an aria-hidden census row whose chips have no
 * testID, and a summary chip stands in for them.
 */
function lineHasOnlyImages(line: DomElement): boolean {
  const pills = visibleImagePillsInLine(line);
  if (pills.length > 0) {
    const row = pills[0].parentElement;
    const children = row?.children ? Array.from(row.children) : [];
    return (
      children.length > 0 && children.every((child) => getTestId(child) === COMPOSER_IMAGE_PILL_TESTID)
    );
  }
  for (const row of hiddenChipRowsInLine(line)) {
    const children = row.children ? Array.from(row.children) : [];
    if (children.length > 0 && children.every(hasImageDescendant)) return true;
  }
  return false;
}

function collectTrayPreviewGroup(tray: DomElement): ComposerPreviewGroup | null {
  if (isInsideAttachmentOverlay(tray, null)) return null;
  const box = findComposerBoxForTray(tray);
  if (!box || !isComposerBoxOnScreen(box)) return null;
  const lines = Array.from(tray.querySelectorAll(`[data-testid="${ATTACHMENT_LINE_TESTID}"]`)).filter(
    (line) => !isInsideAttachmentOverlay(line, tray),
  );
  const entries: ComposerPreviewEntry[] = [];
  for (const line of lines) {
    const onlyImages = lineHasOnlyImages(line);
    const pills = visibleImagePillsInLine(line);
    if (pills.length > 0) {
      for (const pill of pills) {
        const url = previewUrlFromPill(pill);
        if (url) entries.push({ chip: pill, url, hideTarget: pill, line, onlyImages });
      }
      continue;
    }
    // Overflow: the visible chips are replaced by a summary chip, while the aria-hidden
    // census chips keep the same open and remove handlers, so they proxy our previews.
    for (const row of hiddenChipRowsInLine(line)) {
      const children = row.children ? Array.from(row.children) : [];
      for (const chip of children) {
        if (!hasImageDescendant(chip)) continue;
        const url = previewUrlFromPill(chip);
        if (url) entries.push({ chip, url, hideTarget: null, line, onlyImages });
      }
    }
  }
  if (entries.length === 0) return null;
  return { box, tray, entries };
}

function collectComposerImageGroups(doc: DomDocument): ComposerPreviewGroup[] {
  const trays = Array.from(doc.querySelectorAll(`[data-testid="${COMPOSER_ATTACHMENT_TRAY_TESTID}"]`));
  const groups: ComposerPreviewGroup[] = [];
  for (const tray of trays) {
    const group = collectTrayPreviewGroup(tray);
    if (group) groups.push(group);
  }
  return groups;
}

/** The pill's clickable body (opens Paseo's lightbox) and its remove button. */
function findPillButtons(pill: DomElement): { body: DomElement | null; remove: DomElement | null } {
  let buttons = Array.from(pill.querySelectorAll('[role="button"]'));
  if (buttons.length === 0) {
    buttons = Array.from(pill.querySelectorAll('[tabindex="0"]'));
  }
  if (buttons.length === 0) return { body: pill, remove: null };
  const body = buttons.find((button) => button.querySelector("img")) ?? buttons[0] ?? null;
  const remove = buttons.length > 1 ? buttons.find((button) => button !== body) ?? null : null;
  return { body, remove };
}

function clickCurrentPillBody(box: DomElement, index: number): void {
  const doc = getDocument();
  if (!doc) return;
  const group = collectComposerImageGroups(doc).find((entry) => entry.box === box);
  const chip = group?.entries[index]?.chip;
  if (!chip) return;
  const { body } = findPillButtons(chip);
  if (body) dispatchPressSequence(body);
}

function clickCurrentPillRemove(box: DomElement, index: number): void {
  const doc = getDocument();
  if (!doc) return;
  const group = collectComposerImageGroups(doc).find((entry) => entry.box === box);
  const chip = group?.entries[index]?.chip;
  if (!chip) return;
  const { remove } = findPillButtons(chip);
  if (remove) dispatchPressSequence(remove);
}

function removeElement(element: DomElement): void {
  if (element.remove) {
    element.remove();
    return;
  }
  element.parentElement?.removeChild?.(element);
}

function rebuildPreviewStrip(
  doc: DomDocument,
  mount: MountedPreviewStrip,
  group: ComposerPreviewGroup,
): void {
  const root = mount.root;
  if (root.innerHTML !== undefined) {
    root.innerHTML = "";
  } else {
    while (root.firstChild) root.removeChild?.(root.firstChild);
  }
  const createElement = doc.createElement;
  if (!createElement) return;
  const create = (tag: string) => createElement.call(doc, tag);
  group.entries.forEach((entry, index) => {
    const card = create("div");
    card.setAttribute?.("class", "ep-image-preview");
    const frame = create("button");
    frame.setAttribute?.("type", "button");
    frame.setAttribute?.("class", "ep-image-preview-frame");
    frame.setAttribute?.("aria-label", "打开图片预览");
    const image = create("img");
    image.setAttribute?.("src", entry.url);
    image.setAttribute?.("alt", "");
    image.setAttribute?.("draggable", "false");
    frame.appendChild?.(image);
    card.appendChild?.(frame);
    const remove = create("div");
    remove.setAttribute?.("class", "ep-image-preview-remove");
    remove.setAttribute?.("role", "button");
    remove.setAttribute?.("aria-label", "移除图片附件");
    remove.textContent = "×";
    card.appendChild?.(remove);
    frame.addEventListener?.("click", (event) => {
      event.preventDefault();
      event.stopPropagation?.();
      clickCurrentPillBody(mount.box, index);
    });
    remove.addEventListener?.("click", (event) => {
      event.preventDefault();
      event.stopPropagation?.();
      clickCurrentPillRemove(mount.box, index);
    });
    root.appendChild?.(card);
  });
}

/**
 * Desktop/web only: replaces the composer's small image attachment pills with large thumbnails
 * rendered in flow at the top of the composer input box, so the box grows to contain them.
 * Clicking a thumbnail opens Paseo's own image lightbox; the corner button removes the
 * attachment. Native platforms no-op.
 */
export function ensureImageAttachmentPreviews(): () => void {
  if (Platform.OS !== "web") return () => {};
  const doc = getDocument();
  const body = doc?.body ?? null;
  const createElement = doc?.createElement;
  if (!doc || !body || !createElement || !body.appendChild) return () => {};
  const create = (tag: string) => createElement.call(doc, tag);
  ensureImagePreviewStyles(doc);
  const MutationObserverCtor = getMutationObserver();
  const observerOptions: Record<string, unknown> = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src", "style", "class", "aria-hidden"],
  };
  const mounts: MountedPreviewStrip[] = [];
  let observer: DomMutationObserver | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const schedule = () => {
    if (disposed || pending !== null) return;
    pending = setTimeout(() => {
      pending = null;
      update();
    }, 80);
  };

  const update = () => {
    if (disposed) return;
    const trays = doc.querySelectorAll(`[data-testid="${COMPOSER_ATTACHMENT_TRAY_TESTID}"]`);
    if (trays.length === 0 && mounts.length === 0) return;
    observer?.disconnect();
    try {
      for (const marked of Array.from(doc.querySelectorAll(`[${PREVIEW_HIDDEN_ATTR}]`))) {
        marked.removeAttribute?.(PREVIEW_HIDDEN_ATTR);
      }
      const groups = collectComposerImageGroups(doc);
      for (let index = mounts.length - 1; index >= 0; index -= 1) {
        const mount = mounts[index];
        if (!groups.some((group) => group.box === mount.box && group.tray === mount.tray)) {
          removeElement(mount.root);
          mounts.splice(index, 1);
        }
      }
      for (const group of groups) {
        for (const entry of group.entries) {
          if (entry.onlyImages) {
            entry.line.setAttribute?.(PREVIEW_HIDDEN_ATTR, "line");
          } else if (entry.hideTarget) {
            entry.hideTarget.setAttribute?.(PREVIEW_HIDDEN_ATTR, "chip");
          }
        }
        let mount = mounts.find((entry) => entry.box === group.box && entry.tray === group.tray);
        if (!mount) {
          const root = create("div");
          root.setAttribute?.("data-testid", IMAGE_PREVIEWS_TESTID);
          if (group.tray.insertBefore) {
            group.tray.insertBefore(root, group.tray.firstChild ?? null);
          } else {
            group.tray.appendChild?.(root);
          }
          mount = { box: group.box, tray: group.tray, root, signature: "" };
          mounts.push(mount);
        }
        const signature = group.entries.map((entry) => entry.url).join("\n");
        if (signature !== mount.signature) {
          mount.signature = signature;
          rebuildPreviewStrip(doc, mount, group);
        }
      }
    } finally {
      if (!disposed && MutationObserverCtor) {
        if (!observer) observer = new MutationObserverCtor(schedule);
        observer.observe(body, observerOptions);
      }
    }
  };

  if (MutationObserverCtor) {
    observer = new MutationObserverCtor(schedule);
    observer.observe(body, observerOptions);
  }
  update();

  return () => {
    disposed = true;
    if (pending !== null) {
      clearTimeout(pending);
      pending = null;
    }
    observer?.disconnect();
    for (const marked of Array.from(doc.querySelectorAll(`[${PREVIEW_HIDDEN_ATTR}]`))) {
      marked.removeAttribute?.(PREVIEW_HIDDEN_ATTR);
    }
    for (const mount of mounts) removeElement(mount.root);
    mounts.length = 0;
    const styleElement = doc.querySelector(`#${IMAGE_PREVIEWS_STYLE_ID}`);
    if (styleElement) removeElement(styleElement);
  };
}

/** Desktop/web only: run the listener when Escape is pressed. Native platforms no-op. */
export function subscribeEscapeKey(listener: () => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const win = getWindow();
  if (!win) return () => {};
  const handler = (event: unknown) => {
    if (typeof event !== "object" || event === null) return;
    if (Reflect.get(event, "key") === "Escape") listener();
  };
  win.addEventListener("keydown", handler);
  return () => win.removeEventListener("keydown", handler);
}

/** Desktop/web only: pixels between the element's bottom edge and the window bottom. */
export function viewportSpaceBelow(node: unknown): number | null {
  if (Platform.OS !== "web") return null;
  if (typeof node !== "object" || node === null) return null;
  const getRect = Reflect.get(node, "getBoundingClientRect");
  if (typeof getRect !== "function") return null;
  const win = getWindow();
  if (!win) return null;
  try {
    const rect = Reflect.apply(getRect, node, []) as DomRect;
    return win.innerHeight - rect.bottom;
  } catch {
    return null;
  }
}

function findChatWindowRoot(scroll: DomElement): DomElement | null {
  let node = scroll.parentElement;
  while (node) {
    if (node.querySelector('[contenteditable="true"]')) return node;
    node = node.parentElement;
  }
  return null;
}

/** Narrowest the overview column shrinks to before it hides on a narrow chat window. */
const OVERLAY_COLUMN_MIN_WIDTH = 240;
/** Widest the overview column grows to. */
const OVERLAY_COLUMN_MAX_WIDTH = 340;
/** Gap between the overview column and the chat window's right edge. */
const OVERLAY_COLUMN_RIGHT_MARGIN = 8;
/** Chat content width kept free beside the overview column before it starts to shrink. */
const OVERLAY_MIN_CHAT_CONTENT_WIDTH = 280;

interface ChatColumnMetrics {
  /** Left gutter of the chat column lane, including the chat outline rail inset when active. */
  paddingLeft: number;
  /** Right gutter of the lane when the content column is not capped by its max width. */
  baseGutter: number;
  /** Max width of the centered chat content column; Infinity when the content fills the lane. */
  maxContentWidth: number;
}

function parsePx(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?[0-9]+(?:\.[0-9]+)?)px$/.exec(value.trim());
  if (!match) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The composer input box, or the read-only composer text when the chat cannot be edited. */
function findComposerAnchor(root: DomElement): DomElement | null {
  const box = findComposerBox(root);
  if (box) return box;
  return root.querySelector('[data-testid="composer-readonly-content"]');
}

/** The padded chat column lane that wraps the composer (the outline rail lane when present). */
function findChatColumnLane(root: DomElement, anchor: DomElement | null): DomElement | null {
  if (!anchor) return null;
  const getStyle = getComputedStyleFn();
  let node: DomElement | null = anchor.parentElement;
  let padded: DomElement | null = null;
  while (node && node !== root) {
    if ((node.getAttribute?.("data-chat-rail-lane") ?? "") === "true") return node;
    if (!padded && getStyle) {
      const style = getStyle(node);
      if ((parsePx(style.paddingLeft) ?? 0) > 0 || (parsePx(style.paddingRight) ?? 0) > 0) {
        padded = node;
      }
    }
    node = node.parentElement;
  }
  return padded;
}

/**
 * Desktop/web only: measure the chat column lane's gutters from the rendered DOM. Paseo pads the
 * lane asymmetrically while the chat outline rail is active (the left gutter also holds the rail
 * inset), and its right gutter is a clamp between the base gutter and the left gutter depending on
 * the content max width. Collapsing the lane for a synchronous style read exposes the clamp's
 * lower bound (the base gutter); the collapsed style is restored before the browser paints.
 */
function measureChatColumnMetrics(root: DomElement): ChatColumnMetrics | null {
  const getStyle = getComputedStyleFn();
  if (!getStyle) return null;
  const anchor = findComposerAnchor(root);
  const lane = findChatColumnLane(root, anchor);
  if (!lane) return null;
  const rootWidth = root.getBoundingClientRect().width;
  if (rootWidth <= 0) return null;
  const previousBoxSizing = root.style.boxSizing;
  const previousPaddingRight = root.style.paddingRight;
  root.style.boxSizing = "border-box";
  root.style.paddingRight = `${Math.ceil(rootWidth)}px`;
  const collapsed = getStyle(lane);
  const paddingLeft = parsePx(collapsed.paddingLeft);
  const baseGutter = parsePx(collapsed.paddingRight);
  root.style.boxSizing = previousBoxSizing;
  root.style.paddingRight = previousPaddingRight;
  if (paddingLeft === null || baseGutter === null) return null;
  let maxContentWidth = Number.POSITIVE_INFINITY;
  let node: DomElement | null = anchor?.parentElement ?? null;
  while (node && node !== lane && node !== root) {
    const maxWidth = parsePx(getStyle(node).maxWidth);
    if (maxWidth !== null) {
      maxContentWidth = maxWidth;
      break;
    }
    node = node.parentElement;
  }
  return { paddingLeft, baseGutter, maxContentWidth };
}

/**
 * Desktop/web only: right-hand space to reserve on the conversation window so the chat column sits
 * centered between the left sidebar and the overview column, with equal gaps on both sides. When
 * the lane can center a width-capped content column with symmetric gutters the column inset is
 * enough; otherwise the reserve also compensates for the lane's extra left gutter (outline rail).
 */
function computeOverlayReserve(
  rootWidth: number,
  columnWidth: number,
  metrics: ChatColumnMetrics | null,
): number {
  const columnInset = columnWidth + OVERLAY_COLUMN_RIGHT_MARGIN;
  if (!metrics) return columnInset + 8;
  const { paddingLeft, baseGutter, maxContentWidth } = metrics;
  if (
    Number.isFinite(maxContentWidth) &&
    rootWidth - columnInset >= 2 * paddingLeft + maxContentWidth
  ) {
    return columnInset;
  }
  return columnInset + Math.max(0, paddingLeft - baseGutter);
}

let shiftedRoot: DomElement | null = null;
let previousPaddingRight = "";
let previousBoxSizing = "";

/** Desktop/web only: reserve right-hand space on the conversation window so the chat shifts left. */
export function applyChatOverlayShift(rect: OverlayRect | null): void {
  if (Platform.OS !== "web") return;
  if (!rect) {
    restoreChatShift();
    return;
  }
  const doc = getDocument();
  const scroll = doc ? visibleChatContainer(doc) : null;
  const root = scroll ? findChatWindowRoot(scroll) ?? scroll.parentElement : null;
  if (!root) return;
  if (shiftedRoot && shiftedRoot !== root) restoreChatShift();
  if (shiftedRoot !== root) {
    shiftedRoot = root;
    previousPaddingRight = root.style.paddingRight;
    previousBoxSizing = root.style.boxSizing;
  }
  root.style.boxSizing = "border-box";
  root.style.paddingRight = `${rect.reserve}px`;
}

function restoreChatShift(): void {
  if (!shiftedRoot) return;
  shiftedRoot.style.paddingRight = previousPaddingRight;
  shiftedRoot.style.boxSizing = previousBoxSizing;
  shiftedRoot = null;
  previousPaddingRight = "";
  previousBoxSizing = "";
}

/** Desktop/web only: viewport rect for the overview column on the right side of the chat area. */
export function measureChatOverlayRect(): OverlayRect | null {
  if (Platform.OS !== "web") return null;
  const doc = getDocument();
  if (!doc) return null;
  const container = visibleChatContainer(doc);
  if (!container) return null;
  const root = findChatWindowRoot(container) ?? container.parentElement ?? container;
  const rootRect = root.getBoundingClientRect();
  const scrollRect = container.getBoundingClientRect();
  if (rootRect.width <= 0 || scrollRect.height <= 0) return null;
  const metrics = measureChatColumnMetrics(root);
  // Keep the chat content usable beside the column: shrink the column on narrow chat windows and
  // hide it when even the narrowest column would leave too little room for the chat.
  const paddingLeft = metrics?.paddingLeft ?? 0;
  const fitWidth =
    rootRect.width - OVERLAY_COLUMN_RIGHT_MARGIN - 2 * paddingLeft - OVERLAY_MIN_CHAT_CONTENT_WIDTH;
  const width = Math.min(OVERLAY_COLUMN_MAX_WIDTH, rootRect.width - 24, fitWidth);
  if (width < OVERLAY_COLUMN_MIN_WIDTH) return null;
  const reserve = computeOverlayReserve(rootRect.width, width, metrics);
  const top = scrollRect.top + 8;
  const composerBox = findComposerBox(root);
  const bottomLimit = composerBox
    ? composerBox.getBoundingClientRect().bottom
    : rootRect.bottom - 16;
  const height = Math.max(160, bottomLimit - top);
  const win = getWindow();
  const windowBottom = win ? win.innerHeight : rootRect.bottom;
  const fullHeight = Math.max(height, windowBottom - top - 8);
  return {
    left: Math.round(rootRect.right - width - OVERLAY_COLUMN_RIGHT_MARGIN),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
    fullHeight: Math.round(fullHeight),
    reserve: Math.round(reserve),
  };
}

/** Desktop/web only: fires when the chat area resizes (window, sidebar, Explorer, outline). */
export function subscribeChatLayout(listener: () => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const win = getWindow();
  const doc = getDocument();
  win?.addEventListener("resize", listener);
  const container = doc ? visibleChatContainer(doc) : null;
  const ResizeObserverCtor = getResizeObserver();
  const observers: DomResizeObserver[] = [];
  if (container && ResizeObserverCtor) {
    const observer = new ResizeObserverCtor(listener);
    observer.observe(container);
    observers.push(observer);
    // The composer box resizes when the chat outline rail or the content width setting changes,
    // so the reserved space follows those changes without a window resize.
    const root = findChatWindowRoot(container) ?? container.parentElement ?? container;
    const composerBox = findComposerBox(root);
    if (composerBox && composerBox !== container) {
      const composerObserver = new ResizeObserverCtor(listener);
      composerObserver.observe(composerBox);
      observers.push(composerObserver);
    }
  }
  return () => {
    win?.removeEventListener("resize", listener);
    for (const observer of observers) observer.disconnect();
  };
}

function isVisible(element: DomElement): boolean {
  try {
    return element.getClientRects().length > 0;
  } catch {
    return false;
  }
}

function findMessageElement(root: DomElement, messageId: string | null): DomElement | null {
  if (!messageId) return null;
  try {
    return root.querySelector(`[data-message-id="${cssEscape(messageId)}"]`);
  } catch {
    return null;
  }
}

function scrollAndFlash(element: DomElement) {
  try {
    element.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    // Older webviews may not support options.
  }
  try {
    const previousOutline = element.style.outline;
    const previousRadius = element.style.borderRadius;
    element.style.outline = "2px solid rgba(52, 199, 89, 0.85)";
    element.style.borderRadius = "8px";
    setTimeout(() => {
      element.style.outline = previousOutline;
      element.style.borderRadius = previousRadius;
    }, 2200);
  } catch {
    // Highlight is best-effort.
  }
}

/**
 * Desktop/web only: scroll the visible chat to the target message row, loading older history or
 * clicking the native outline tick when the row is not mounted yet. Native platforms no-op.
 */
export async function scrollChatToMessage(target: MessageJumpRequest): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const doc = getDocument();
  if (!doc) return false;

  const allContainers = Array.from(doc.querySelectorAll('[data-testid="agent-chat-scroll"]'));
  if (allContainers.length === 0) return false;
  const visibleContainers = allContainers.filter(isVisible);
  const roots = visibleContainers.length > 0 ? visibleContainers : allContainers;

  const tryFind = (): DomElement | null => {
    for (const root of roots) {
      const found = findMessageElement(root, target.messageId);
      if (found) return found;
    }
    return null;
  };

  const initial = tryFind();
  if (initial) {
    scrollAndFlash(initial);
    return true;
  }

  if (typeof target.promptSeq === "number") {
    const tick = doc.querySelector(`[data-testid="chat-outline-tick-${target.promptSeq}"]`);
    if (tick?.click) {
      try {
        tick.click();
      } catch {
        // Ignore and fall through to scrolling.
      }
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await delay(80);
        const found = tryFind();
        if (found) {
          scrollAndFlash(found);
          return true;
        }
      }
    }
  }

  const container = roots[0];
  const loadEarlierButton = (): DomElement | null => {
    const slot = doc.querySelector('[data-testid="older-history-slot"]');
    if (!slot) return null;
    return slot.querySelector('[role="button"],button');
  };
  const clickLoadEarlier = (): boolean => {
    const button = loadEarlierButton();
    if (!button?.click) return false;
    try {
      button.click();
      return true;
    } catch {
      return false;
    }
  };

  const step = Math.max(200, Math.floor((container.clientHeight || 600) * 0.8));
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const found = tryFind();
    if (found) {
      scrollAndFlash(found);
      return true;
    }
    const before = container.scrollTop;
    container.scrollTop = Math.max(0, before - step);
    await delay(50);
    if (container.scrollTop === 0 && before === 0) {
      if (clickLoadEarlier()) {
        await delay(450);
        continue;
      }
      if (attempt > 6 && !loadEarlierButton()) break;
    }
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const found = tryFind();
    if (found) {
      scrollAndFlash(found);
      return true;
    }
    const before = container.scrollTop;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    if (before >= max) break;
    container.scrollTop = Math.min(max, before + step);
    await delay(50);
  }
  const final = tryFind();
  if (final) {
    scrollAndFlash(final);
    return true;
  }
  return false;
}
