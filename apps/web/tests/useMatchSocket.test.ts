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

function resetCursors() {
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

function cleanupAll() {
  for (const e of hooks.effects) {
    if (typeof e.cleanup === "function") e.cleanup();
  }
  hooks.refs = [];
  hooks.effects = [];
  hooks.states = [];
  resetCursors();
}

vi.mock("react", () => ({
  useState: <T,>(initial: T) => {
    const idx = hooks.cursor.state++;
    if (!(idx in hooks.states)) hooks.states[idx] = initial;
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
    if (!hooks.refs[idx]) hooks.refs[idx] = { current: initial };
    return hooks.refs[idx] as { current: T };
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const idx = hooks.cursor.effect++;
    const prev = hooks.effects[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      hooks.pendingEffects.push(() => {
        if (prev && typeof prev.cleanup === "function") prev.cleanup();
        const cleanup = effect();
        hooks.effects[idx] = { deps, cleanup };
      });
    }
  },
}));

import { useMatchSocket } from "../src/hooks/useMatchSocket";

describe("useMatchSocket match switch cursor reset", () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origWs = (globalThis as Record<string, unknown>).WebSocket;

  afterEach(() => {
    cleanupAll();
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).WebSocket = origWs;
  });

  it("does not restore the previous match's initialSeq when switching matches", () => {
    const openedUrls: string[] = [];

    class FakeWebSocket {
      constructor(public url: string) {
        openedUrls.push(url);
      }
      addEventListener() {}
      close() {}
    }

    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;
    (globalThis as Record<string, unknown>).window = {
      location: { protocol: "http:", host: "localhost:5173" },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };

    // Mount on match "demo" with lastSeq = 42
    resetCursors();
    useMatchSocket({
      matchId: "demo",
      initialSeq: 42,
      enabled: true,
      isOnline: true,
      handlers: {},
    });
    flushEffects();

    // Switch to "sandbox" while stale initialSeq=42 has not changed yet
    resetCursors();
    useMatchSocket({
      matchId: "sandbox",
      initialSeq: 42,
      enabled: true,
      isOnline: true,
      handlers: {},
    });
    flushEffects();

    expect(openedUrls).toHaveLength(2);
    expect(openedUrls[0]).toContain("matchId=demo&since=42");
    expect(openedUrls[1]).toContain("matchId=sandbox&since=0");
  });
});
