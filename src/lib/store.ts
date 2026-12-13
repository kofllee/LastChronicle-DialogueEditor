import { useCallback, useEffect, useRef } from "react";
import { create } from "zustand";
import { backend, type DocRow, type EditorLocation, type EditorProfile, type Presence } from "./backend";
import { demoProject } from "./demo";
import { type Kind, type Project, emptyProject, upgradeDoc } from "./model";

// Project state shared by all pages. Every change is saved per document after a short pause;
// changes made by other people arrive live (Supabase realtime) unless the same document has unsaved edits.

type Status = "loading" | "saved" | "saving" | "error";

interface State {
  project: Project;
  status: Status;
  error: string;
  user: EditorProfile | null;
  authError: string;
  revoked: boolean; // signed in, but taken off the allowlist since: the page is covered until sign-out
  ready: boolean;
  init(): Promise<void>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  set<K extends Kind>(kind: K, id: string, value: Project[K][string]): void;
  update<K extends Kind>(kind: K, id: string, fn: (v: Project[K][string]) => Project[K][string]): void;
  remove(kind: Kind, id: string): void;
  replaceAll(p: Project): Promise<void>;
  // Undo history of this browser: one step per document change; quick edits to one document merge.
  canUndo: boolean;
  rev: number; // bumped by undo / redo: fields that keep their own text reload it
  canRedo: boolean;
  undo(): string | null;
  redo(): string | null;
  people: Presence[];
  setLocation(location: EditorLocation): void;
  pointAt(pointer?: EditorLocation["pointer"]): void;
  selectGraphNode(page: string, row: string | null): void;
}

// What a step changed, in the words of the pages: "Диалог · Варен", "Флаг GateOpen".
function describe(p: Project, step: Step): string {
  const v = (step.after ?? step.before) as Record<string, unknown> | undefined;
  const what = step.before === undefined ? "добавлено" : step.after === undefined ? "удалено" : "";
  const name = (() => {
    switch (step.kind) {
      case "npcs":
        return `Диалог ${p.characters[step.id]?.name || step.id}`;
      case "meta":
        return step.id === "guide" ? "Гайд" : "Языки";
      case "characters":
        return `Персонаж ${(v?.name as string) || step.id}`;
      case "concepts":
        return `Концепт ${(v?.name as string) ?? ""}`;
      case "flags":
        return `Флаг ${(v?.name as string) ?? ""}`;
      case "tiles": {
        const a = p.concepts[v?.a as string]?.name ?? "?", b = p.concepts[v?.b as string]?.name ?? "?";
        return `Фишка ${a} / ${b}`;
      }
    }
  })();
  return what ? `${name} (${what})` : name;
}

// Typing is kept in the field and written to the project after a short pause (useDeferredCommit);
// undo, redo and leaving the field write it at once.
const deferred = new Map<object, () => void>();
export function flushEdits() {
  const all = [...deferred.values()];
  deferred.clear();
  for (const f of all) f();
}

export function useDeferredCommit<T>(commit: (v: T) => void, delay = 150) {
  const key = useRef({}).current;
  const latest = useRef(commit);
  latest.current = commit;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const f = deferred.get(key);
    deferred.delete(key);
    f?.();
  }, [key]);
  const schedule = useCallback((v: T) => {
    deferred.set(key, () => latest.current(v));
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, delay);
  }, [key, delay, flush]);
  useEffect(() => flush, [flush]);
  return { schedule, flush };
}

type Step = { kind: Kind; id: string; before: unknown; after: unknown; at: number };
const undoStack: Step[] = [];
const redoStack: Step[] = [];
let presence: ReturnType<typeof backend.presence> | null = null;
let currentLocation: EditorLocation = { page: "" };
let graphSelection: { page: string; row: string } | null = null;
let loading: Promise<void> | null = null;
const DEMO_VERSION = "4";

const pending = new Map<string, ReturnType<typeof setTimeout>>();
const dirty = new Set<string>();
let unsubscribe: (() => void) | null = null;

export const useStore = create<State>((set, get) => {
  const save = (kind: Kind, id: string, deleted = false) => {
    const key = `${kind}/${id}`;
    dirty.add(key);
    clearTimeout(pending.get(key));
    set({ status: "saving" });
    pending.set(
      key,
      setTimeout(async () => {
        pending.delete(key);
        try {
          const value = get().project[kind][id];
          if (deleted || value === undefined) await backend.remove(kind, id);
          else await backend.put({ kind, id, data: value });
          if (!pending.has(key) && get().project[kind][id] === value) dirty.delete(key);
          if (dirty.size === 0) set({ status: "saved", error: "" });
        } catch (e) {
          set({ status: "error", error: (e as Error).message });
          checkAccess(); // a refused save is the usual first sign of a removed access
        }
      }, 500),
    );
  };

  const record = (kind: Kind, id: string, after: unknown) => {
    const before = get().project[kind][id];
    const last = undoStack.at(-1);
    const now = Date.now();
    if (last && last.kind === kind && last.id === id && now - last.at < 1000) Object.assign(last, { after, at: now });
    else undoStack.push({ kind, id, before, after, at: now });
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
    set({ canUndo: true, canRedo: false });
  };

  // Writes a document without recording it (undo / redo).
  const write = (kind: Kind, id: string, value: unknown) => {
    set((s) => {
      const items = { ...s.project[kind] } as Record<string, unknown>;
      if (value === undefined) delete items[id];
      else items[id] = value;
      return { project: { ...s.project, [kind]: items }, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, rev: s.rev + 1 };
    });
    save(kind, id, value === undefined);
  };

  const apply = (row: DocRow, deleted: boolean) => {
    if (dirty.has(`${row.kind}/${row.id}`)) return false;
    set((s) => {
      const items = { ...s.project[row.kind] } as Record<string, unknown>;
      if (deleted) delete items[row.id];
      else items[row.id] = upgradeDoc(row.kind, row.data);
      return { project: { ...s.project, [row.kind]: items } };
    });
    return true;
  };

  // Access can be removed while the page is open: checked every minute, on return to the tab and after a failed save.
  let checking = false;
  const checkAccess = async () => {
    if (checking || !get().user || get().revoked) return;
    checking = true;
    try {
      if (!(await backend.hasAccess())) {
        set({ revoked: true });
        presence?.close();
        presence = null;
        unsubscribe?.();
        unsubscribe = null;
      }
    } catch { /* offline: try again later */ } finally {
      checking = false;
    }
  };
  if (backend.mode === "supabase") {
    setInterval(checkAccess, 60_000);
    window.addEventListener("focus", checkAccess);
  }

  const load = async () => {
    set({ status: "loading" });
    try {
      const project = emptyProject();
      for (const row of await backend.loadAll())
        if (row.kind in project) (project[row.kind] as Record<string, unknown>)[row.id] = upgradeDoc(row.kind, row.data);
      // Local mode starts with a demo project so every page has something to show.
      // DEMO_VERSION replaces older local demo data once (an earlier version could be written twice).
      if (backend.mode === "local" && (localStorage.getItem("lc-demo") !== DEMO_VERSION || !Object.values(project.npcs).some((n) => n.events.length > 0))) {
        localStorage.setItem("lc-demo", DEMO_VERSION);
        set({ ready: true });
        await get().replaceAll(demoProject());
      } else set({ project, status: "saved", ready: true });
      const user = get().user;
      if (!user) return;
      presence?.close();
      presence = backend.presence(user, (people) => set({ people }));
      presence.track(currentLocation);
      unsubscribe?.();
      unsubscribe = backend.subscribe(apply);
    } catch (e) {
      set({ status: "error", error: (e as Error).message, ready: true });
    }
  };

  return {
    project: emptyProject(),
    status: "loading",
    error: "",
    user: null,
    authError: "",
    revoked: false,
    ready: false,
    async init() {
      await (loading ??= (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const user = await Promise.race([
            backend.session(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("Проверка входа заняла слишком много времени. Попробуйте ещё раз.")), 8000);
            }),
          ]);
          set({ user });
          if (user) await load();
          else set({ ready: true });
        } catch (e) {
          set({ authError: (e as Error).message, ready: true });
        } finally {
          clearTimeout(timer);
        }
      })());
    },
    signIn: () => backend.signIn(),
    async signOut() {
      await backend.signOut();
      presence?.close();
      presence = null;
      unsubscribe?.();
      unsubscribe = null;
      loading = null;
      set({ user: null, people: [], authError: "", revoked: false, project: emptyProject() });
    },
    canUndo: false,
    rev: 0,
    canRedo: false,
    people: [],
    pointAt(pointer) {
      if (!pointer && !currentLocation.pointer) return;
      currentLocation = { ...currentLocation, pointer };
      presence?.track(currentLocation);
    },
    setLocation(location) {
      if (graphSelection && graphSelection.page !== location.page) graphSelection = null;
      const fallback = !location.row && graphSelection ? { row: graphSelection.row, label: "Выделена нода" } : {};
      currentLocation = { ...location, ...fallback, pointer: currentLocation.page === location.page ? currentLocation.pointer : undefined };
      presence?.track(currentLocation);
    },
    selectGraphNode(page, row) {
      const previous = graphSelection;
      graphSelection = row ? { page, row } : null;
      if (currentLocation.page !== page || (row && currentLocation.row === row)) return;
      if (row) get().setLocation({ page, row, label: "Выделена нода" });
      else if (previous?.row === currentLocation.row) get().setLocation({ page });
    },
    undo() {
      flushEdits();
      const step = undoStack.pop();
      if (!step) return null;
      redoStack.push(step);
      step.at = 0;
      const label = describe(get().project, step);
      write(step.kind, step.id, step.before);
      return label;
    },
    redo() {
      flushEdits();
      const step = redoStack.pop();
      if (!step) return null;
      undoStack.push(step);
      step.at = 0;
      const label = describe(get().project, step);
      write(step.kind, step.id, step.after);
      return label;
    },
    set(kind, id, value) {
      record(kind, id, value);
      set((s) => ({ project: { ...s.project, [kind]: { ...s.project[kind], [id]: value } } }));
      save(kind, id);
    },
    update(kind, id, fn) {
      const current = get().project[kind][id];
      if (current === undefined) return;
      get().set(kind, id, fn(current as Project[typeof kind][string]));
    },
    remove(kind, id) {
      record(kind, id, undefined);
      set((s) => {
        const items = { ...s.project[kind] };
        delete items[id];
        return { project: { ...s.project, [kind]: items } };
      });
      save(kind, id, true);
    },
    async replaceAll(p) {
      undoStack.length = redoStack.length = 0;
      set({ canUndo: false, canRedo: false });
      set({ project: p, status: "saving" });
      try {
        // Everything stored that is not in the new project goes, not only what was loaded.
        for (const row of await backend.loadAll()) if (!(row.id in (p[row.kind] ?? {}))) await backend.remove(row.kind, row.id);
        for (const kind of Object.keys(p) as Kind[])
          for (const [id, data] of Object.entries(p[kind])) await backend.put({ kind, id, data });
        set({ status: "saved" });
      } catch (e) {
        set({ status: "error", error: (e as Error).message });
      }
    },
  };
});

export const useProject = () => useStore((s) => s.project);
if (import.meta.env.DEV) (window as unknown as { lcStore: typeof useStore }).lcStore = useStore;
