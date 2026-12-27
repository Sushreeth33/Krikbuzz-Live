import { afterEach, describe, expect, it, vi } from "vitest";

interface HookState {
  refs: Array<{ current: unknown }>;
  effects: Array<{ deps?: unknown[]; cleanup?: void | (() => void) }>;
  states: unknown[];
  cursor: { ref: number; effect: number; state: number };
  pendingEffects: Array<() => void>;
}

const hooks: HookState = {
  refs: [],
  effects: [],
  states: [],
  cursor: { ref: 0, effect: 0, state: 0 },
  pendingEffects: [],
};

function resetHookCursors() {
  hooks.cursor.ref = 0;
  hooks.cursor.effect = 0;
  hooks.cursor.state = 0;
  hooks.pendingEffects = [];
}

function depsChanged(prev?: unknown[], next?: unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return prev.some((v, i) => !Object.is(v, next[i]));
}

function flushEffects() {
  const queue = hooks.pendingEffects.splice(0, hooks.pendingEffects.length);
  for (const fn of queue) fn();
}

function cleanupAllEffects() {
  for (const entry of hooks.effects) {
    if (typeof entry.cleanup === "function") {
      entry.cleanup();
      entry.cleanup = undefined;
    }
  }
  hooks.refs = [];
  hooks.effects = [];
  hooks.states = [];
  resetHookCursors();
}

vi.mock("react", () => ({
  useState: <T,>(initial: T) => {
    const idx = hooks.cursor.state++;
    if (!(idx in hooks.states)) {
      hooks.states[idx] = initial;
    }
    const setter = (value: T | ((prev: T) => T)) => {
      hooks.states[idx] =
        typeof value === "function"
          ? (value as (prev: T) => T)(hooks.states[idx] as T)
          : value;
    };
    return [hooks.states[idx] as T, setter] as const;
  },
  useRef: <T,>(initial: T) => {
    const idx = hooks.cursor.ref++;
    if (!hooks.refs[idx]) {
      hooks.refs[idx] = { current: initial };
    }
    return hooks.refs[idx] as { current: T };
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const idx = hooks.cursor.effect++;
    const prev = hooks.effects[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      hooks.pendingEffects.push(() => {
        if (prev && typeof prev.cleanup === "function") {
          prev.cleanup();
        }
        const cleanup = effect();
        hooks.effects[idx] = { deps, cleanup };
      });
    }
  },
}));

vi.mock("react/jsx-runtime", () => ({
  jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
  jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
  Fragment: Symbol("Fragment"),
}));

vi.mock("react/jsx-dev-runtime", () => ({
  jsxDEV: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
  Fragment: Symbol("Fragment"),
}));

import { AuthModal } from "../src/components/AuthModal";

interface FakeElement {
  id: string;
  focus: () => void;
}

interface VNode {
  type?: unknown;
  props?: {
    id?: string;
    ref?: { current: unknown };
    children?: unknown;
  };
}

function attachInputRefs(node: unknown, map: Record<string, FakeElement>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) attachInputRefs(child, map);
    return;
  }
  const vnode = node as VNode;
  if (vnode.props?.id && vnode.props.ref && map[vnode.props.id]) {
    vnode.props.ref.current = map[vnode.props.id];
  }
  if (vnode.props?.children) {
    attachInputRefs(vnode.props.children, map);
  }
}

describe("AuthModal focus stability", () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;
  const originalHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;

  afterEach(() => {
    cleanupAllEffects();
    vi.useRealTimers();
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).document = originalDocument;
    (globalThis as Record<string, unknown>).HTMLElement = originalHTMLElement;
  });

  it("keeps focus on the password field across parent re-renders with a new inline onClose", () => {
    vi.useFakeTimers();

    class MockHTMLElement {
      id: string;
      constructor(id: string) {
        this.id = id;
      }
      focus() {
        doc.activeElement = this;
      }
    }

    const emailEl = new MockHTMLElement("auth-email");
    const passwordEl = new MockHTMLElement("auth-password");
    const triggerEl = new MockHTMLElement("sign-in-button");
    const emailFocusSpy = vi.spyOn(emailEl, "focus");
    const listeners = new Map<string, Set<(event: { key: string; preventDefault: () => void }) => void>>();

    const doc = {
      activeElement: triggerEl as MockHTMLElement | null,
      addEventListener(type: string, handler: (event: { key: string; preventDefault: () => void }) => void) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(handler);
      },
      removeEventListener(type: string, handler: (event: { key: string; preventDefault: () => void }) => void) {
        listeners.get(type)?.delete(handler);
      },
    };

    const win = {
      setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
    };

    (globalThis as Record<string, unknown>).HTMLElement = MockHTMLElement;
    (globalThis as Record<string, unknown>).document = doc;
    (globalThis as Record<string, unknown>).window = win;

    const firstOnClose = vi.fn();
    const latestOnClose = vi.fn();

    // Initial open render
    resetHookCursors();
    const tree1 = AuthModal({
      open: true,
      onClose: firstOnClose,
      onLogin: async () => {},
      onSignup: async () => {},
    });
    attachInputRefs(tree1, { "auth-email": emailEl, "auth-password": passwordEl });
    flushEffects();
    vi.runAllTimers();

    expect(doc.activeElement).toBe(emailEl);
    expect(emailFocusSpy).toHaveBeenCalledTimes(1);

    // User focuses the password input while modal is open
    passwordEl.focus();
    expect(doc.activeElement).toBe(passwordEl);

    // Parent re-renders (e.g. new ball arrives) passing a fresh inline onClose
    resetHookCursors();
    const tree2 = AuthModal({
      open: true,
      onClose: latestOnClose,
      onLogin: async () => {},
      onSignup: async () => {},
    });
    attachInputRefs(tree2, { "auth-email": emailEl, "auth-password": passwordEl });
    flushEffects();
    vi.runAllTimers();

    // Focus must remain on the password field (email focus not re-triggered)
    expect(doc.activeElement).toBe(passwordEl);
    expect(emailFocusSpy).toHaveBeenCalledTimes(1);

    // Escape must invoke the LATEST onClose stored in the ref
    const keydownHandlers = listeners.get("keydown");
    expect(keydownHandlers?.size).toBe(1);
    const preventDefault = vi.fn();
    for (const handler of keydownHandlers ?? []) {
      handler({ key: "Escape", preventDefault });
    }
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(firstOnClose).not.toHaveBeenCalled();
    expect(latestOnClose).toHaveBeenCalledTimes(1);
  });
});
