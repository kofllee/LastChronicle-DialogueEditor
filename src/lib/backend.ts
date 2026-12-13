import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Kind, Project } from "./model";

// Shared storage: Supabase when configured (.env / build), otherwise this browser only (?local).

export interface DocRow {
  kind: Kind;
  id: string;
  data: unknown;
  updated_at?: string;
}

// A snapshot: the whole project at one moment, to come back to or to send to Unreal.
export interface SnapshotRow {
  id: number;
  created_at: string;
  created_by: string;
  name: string;
  summary: string;
  hash: string; // of the exported sheets: equal hashes mean the game gets the same data
}

// What the Unreal project has: the snapshot sent to it and the one its importer last brought in.
export interface UnrealStatus {
  linked: boolean; // false: no Unreal project is reachable from here
  sent: SnapshotRow | null;
  imported: (SnapshotRow & { imported_at: string }) | null;
}

export interface Bundle {
  sheets: Record<string, string>;
  icons: Record<string, string>; // texture name -> base64 PNG
}

export interface Backend {
  mode: "supabase" | "local";
  session(): Promise<EditorProfile | null>;
  hasAccess(): Promise<boolean>; // the signed-in account is still on the allowlist (false only when it surely is not)
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  loadAll(): Promise<DocRow[]>;
  put(row: DocRow): Promise<void>;
  remove(kind: Kind, id: string): Promise<void>;
  subscribe(onChange: (row: DocRow, deleted: boolean) => boolean): () => void;
  uploadImage(name: string, file: Blob): Promise<string>;
  imageUrl(key: string): Promise<string>;
  snapshots(): Promise<SnapshotRow[]>;
  saveSnapshot(row: Pick<SnapshotRow, "name" | "summary" | "hash">, project: Project): Promise<SnapshotRow>;
  snapshotProject(id: number): Promise<Project | null>;
  sendToUnreal(row: SnapshotRow, bundle: Bundle): Promise<void>;
  unrealStatus(): Promise<UnrealStatus>;
  // Who is in the editor now and which page they have open.
  presence(user: EditorProfile, onSync: (people: Presence[]) => void): { track(location: EditorLocation): void; close(): void };
}

export interface EditorProfile {
  id: string;
  name: string;
  email?: string;
  avatar: string | null;
}

export interface EditorLocation {
  page: string;
  row?: string;
  field?: string;
  label?: string;
  editing?: boolean;
  caret?: number;
  anchor?: number;
  pointer?: { row: string; x: number; y: number };
}

export interface Presence extends EditorProfile, EditorLocation {
  reconnecting?: boolean;
  self: boolean;
}

function googleAvatar(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new globalThis.URL(value);
    return url.protocol === "https:" && /^lh\d+\.googleusercontent\.com$/.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined;

function supabaseBackend(sb: SupabaseClient): Backend {
  const versions = new Map<string, string>();
  const docKey = (row: Pick<DocRow, "kind" | "id">) => row.kind + "/" + row.id;
  const urls = new Map<string, { url: string; until: number }>();
  const fail = (e: { message: string } | null) => {
    if (e) throw new Error(e.message);
  };
  return {
    mode: "supabase",
    async session() {
      const { data, error } = await sb.auth.getSession();
      fail(error);
      if (!data.session) return null;
      const profile = await sb.rpc("editor_profile");
      fail(profile.error);
      if (!profile.data) {
        await sb.auth.signOut({ scope: "local" });
        throw new Error("У этого Google-аккаунта нет доступа к редактору.");
      }
      return { ...profile.data, email: data.session.user.email, avatar: googleAvatar(profile.data.avatar) } as EditorProfile;
    },
    async hasAccess() {
      const profile = await sb.rpc("editor_profile");
      return !!profile.error || !!profile.data; // a network error is not a revoked access
    },
    async signIn() {
      const redirectTo = location.origin + location.pathname + location.search;
      const { error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo, queryParams: { prompt: "select_account" } },
      });
      fail(error);
    },
    async signOut() {
      await sb.auth.signOut();
    },
    async loadAll() {
      const rows: DocRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("docs").select("kind,id,data,updated_at").order("kind").order("id").range(from, from + 999);
        fail(error);
        rows.push(...(data as DocRow[]));
        if (!data || data.length < 1000) {
          versions.clear();
          for (const row of rows) versions.set(docKey(row), row.updated_at!);
          return rows;
        }
      }
    },
    async put(row) {
      fail((await sb.from("docs").upsert({ kind: row.kind, id: row.id, data: row.data })).error);
    },
    async remove(kind, id) {
      fail((await sb.from("docs").delete().eq("kind", kind).eq("id", id)).error);
    },
    subscribe(onChange) {
      let stopped = false;
      let checking = false;
      let revision = 0;
      const accept = (row: DocRow, deleted: boolean) => {
        if (stopped) return;
        const key = docKey(row);
        if (!deleted && row.updated_at && versions.get(key) === row.updated_at) return;
        if (!onChange(row, deleted)) return;
        if (deleted) versions.delete(key);
        else if (row.updated_at) versions.set(key, row.updated_at);
      };
      // Postgres Changes does not replay updates missed while disconnected.
      const reconcile = async () => {
        if (checking || stopped || document.hidden) return;
        checking = true;
        const before = revision;
        try {
          const missing = new Set(versions.keys());
          const changed = new Set<string>();
          for (let from = 0; ; from += 1000) {
            const { data, error } = await sb.from("docs").select("kind,id,updated_at").order("kind").order("id").range(from, from + 999);
            if (error) throw error;
            if (stopped || before !== revision) return;
            for (const row of data) {
              missing.delete(docKey(row));
              if (versions.get(docKey(row)) !== row.updated_at) changed.add(row.id);
            }
            if (data.length < 1000) break;
          }
          for (const key of missing) {
            const i = key.indexOf("/");
            accept({ kind: key.slice(0, i) as Kind, id: key.slice(i + 1), data: null }, true);
          }
          const ids = [...changed];
          for (let i = 0; i < ids.length; i += 40) {
            const { data, error } = await sb.from("docs").select("kind,id,data,updated_at").in("id", ids.slice(i, i + 40));
            if (error) throw error;
            if (stopped || before !== revision) return;
            for (const row of data) accept(row as DocRow, false);
          }
        } catch (error) {
          console.warn("docs sync", error);
        } finally {
          checking = false;
        }
      };
      const channel = sb
        .channel("docs")
        .on("postgres_changes", { event: "*", schema: "public", table: "docs" }, (payload) => {
          revision++;
          if (payload.eventType === "DELETE") {
            const old = payload.old as Partial<DocRow>;
            if (old.kind && old.id) accept({ kind: old.kind, id: old.id, data: null }, true);
          } else accept(payload.new as DocRow, false);
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void reconcile();
        });
      const timer = setInterval(reconcile, 10000);
      document.addEventListener("visibilitychange", reconcile);
      window.addEventListener("online", reconcile);
      return () => {
        stopped = true;
        clearInterval(timer);
        document.removeEventListener("visibilitychange", reconcile);
        window.removeEventListener("online", reconcile);
        void sb.removeChannel(channel);
      };
    },
    presence(user, onSync) {
      const createChannel = () => sb.channel("dialogue-editors", { config: { private: true, presence: { key: user.id } } });
      let channel = createChannel();
      let reconnect: ReturnType<typeof setTimeout> | undefined;
      let reconnectDelay = 1000;
      let location: EditorLocation = { page: "" };
      let updatedAt = Date.now();
      let connected = false;
      let latest: Presence[] = [];
      const missing = new Map<string, { peer: Presence; warn: number; expires: number }>();
      let expiry: ReturnType<typeof setTimeout> | undefined;
      let closed = false;
      const emit = () => {
        clearTimeout(expiry);
        const now = Date.now();
        for (const [id, entry] of missing) if (entry.expires <= now) missing.delete(id);
        const people = [...latest, ...Array.from(missing.values(), ({ peer, warn }) =>
          now < warn ? peer : { ...peer, reconnecting: true })];
        // Keep avatars stationary while presence diffs arrive under the pointer.
        onSync(people.sort((a, b) => Number(b.self) - Number(a.self) || a.id.localeCompare(b.id)));
        if (missing.size) expiry = setTimeout(emit, Math.min(...Array.from(missing.values(),
          ({ warn, expires }) => warn > now ? warn : expires)) - now);
      };
      const sync = (next: Presence[]) => {
        if (closed) return;
        const active = new Set(next.map(({ id }) => id));
        for (const peer of latest) {
          if (!peer.self && !active.has(peer.id)) missing.set(peer.id, { peer, warn: Date.now() + 3000, expires: Date.now() + 15_000 });
        }
        for (const id of active) missing.delete(id);
        latest = next;
        emit();
      };
      let pending: ReturnType<typeof setTimeout> | undefined;
      let generation = 0;
      let publishing = false;
      let dirty = false;
      let retry = 0;
      let nextSend = 0;
      const schedule = () => {
        dirty = true;
        if (closed || !connected || publishing || pending !== undefined) return;
        pending = setTimeout(() => {
          pending = undefined;
          void publish();
        }, Math.max(80, nextSend - Date.now()));
      };
      const publish = async () => {
        if (!connected || closed || publishing || !dirty) return;
        const current = generation;
        publishing = true;
        dirty = false;
        nextSend = Date.now() + 350;
        let ok = false;
        try {
          ok = await channel.track({ ...location, updatedAt, name: user.name, avatar: user.avatar }, { timeout: 5000 }) === "ok";
        } catch (error) {
          console.warn("presence", error);
        }
        if (closed || current !== generation) return;
        publishing = false;
        retry = ok ? 0 : Math.min(8000, retry * 2 || 500);
        if (!ok) nextSend = Date.now() + retry;
        if (!ok || dirty) schedule();
      };
      const subscribe = (active: typeof channel) => active
        .on("presence", { event: "sync" }, () => {
          if (closed || active !== channel) return;
          const state = active.presenceState<EditorLocation & { updatedAt?: number; name?: string; avatar?: string }>();
          sync(Object.entries(state).flatMap(([id, metas]) => {
            const meta = metas.reduce<(typeof metas)[number] | undefined>((recent, item) =>
              !recent || (item.updatedAt ?? 0) >= (recent.updatedAt ?? 0) ? item : recent, undefined);
            if (!meta || typeof meta.name !== "string" || typeof meta.page !== "string") return [];
            const { page, row, field, label, editing, caret, anchor, pointer } = meta;
            return [{ id, name: meta.name, avatar: googleAvatar(meta.avatar), page, row, field, label, editing, caret, anchor, pointer, self: id === user.id }];
          }));
        })
        .subscribe((status, error) => {
          if (closed || active !== channel) return;
          clearTimeout(reconnect);
          generation++;
          publishing = false;
          connected = status === "SUBSCRIBED";
          if (connected) {
            retry = nextSend = 0;
            reconnectDelay = 1000;
            schedule();
            return;
          }
          if (error) console.warn("presence", status, error.message);
          sync([]);
          // The SDK retries transient failures itself. CLOSED is terminal.
          if (status === "CLOSED") {
            reconnect = setTimeout(async () => {
              await sb.removeChannel(active);
              if (closed || active !== channel) return;
              channel = createChannel();
              subscribe(channel);
            }, reconnectDelay);
            reconnectDelay = Math.min(15000, reconnectDelay * 2);
          }
        });
      const resume = () => {
        if (document.visibilityState === "visible") schedule();
      };
      document.addEventListener("visibilitychange", resume);
      window.addEventListener("online", resume);
      subscribe(channel);
      return {
        track(next) {
          if (location.page === next.page && location.row === next.row && location.field === next.field &&
              location.label === next.label && location.editing === next.editing && location.pointer === next.pointer && location.caret === next.caret && location.anchor === next.anchor) return;
          if (location.page !== next.page || location.row !== next.row || location.field !== next.field || location.editing !== next.editing) updatedAt = Date.now();
          location = next;
          schedule();
        },
        close() {
          closed = true;
          clearTimeout(reconnect);
          document.removeEventListener("visibilitychange", resume);
          window.removeEventListener("online", resume);
          clearTimeout(expiry);
          clearTimeout(pending);
          void sb.removeChannel(channel);
        },
      };
    },
    async uploadImage(name, file) {
      const key = `${name}-${Date.now()}.png`;
      fail((await sb.storage.from("icons").upload(key, file, { contentType: "image/png", upsert: true })).error);
      return key;
    },
    async imageUrl(key) {
      const cached = urls.get(key);
      if (cached && cached.until > Date.now()) return cached.url;
      const { data, error } = await sb.storage.from("icons").createSignedUrl(key, 3600);
      fail(error);
      urls.set(key, { url: data!.signedUrl, until: Date.now() + 3000_000 });
      return data!.signedUrl;
    },
    async snapshots() {
      const { data, error } = await sb.from("snapshots").select("id,created_at,created_by,name,summary,hash").order("id", { ascending: false }).limit(50);
      fail(error);
      return data as SnapshotRow[];
    },
    async saveSnapshot(row, project) {
      const { data, error } = await sb.from("snapshots").insert({ ...row, project }).select("id,created_at,created_by,name,summary,hash").single();
      fail(error);
      return data as SnapshotRow;
    },
    async snapshotProject(id) {
      const { data, error } = await sb.from("snapshots").select("project").eq("id", id).single();
      fail(error);
      return (data?.project as Project) ?? null;
    },
    async sendToUnreal(row) {
      // The Unreal importer reads the snapshot marked here (see supabase/schema.sql, unreal_link).
      fail((await sb.from("unreal_link").upsert({ id: 1, sent: row.id })).error);
    },
    async unrealStatus() {
      const { data, error } = await sb.from("unreal_status").select("*").maybeSingle();
      fail(error);
      return { linked: true, sent: data?.sent ?? null, imported: data?.imported ?? null };
    },
  };
}

// Snapshots of the local mode live in IndexedDB: with icons inside they outgrow localStorage fast.
function idb<T>(op: "all" | "get" | "put", arg?: unknown): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("lc-editor", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("snapshots", { keyPath: "id" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction("snapshots", op === "put" ? "readwrite" : "readonly").objectStore("snapshots");
      const req = op === "all" ? store.getAll() : op === "get" ? store.get(arg as number) : store.put(arg);
      req.onsuccess = () => resolve(op === "all" ? (req.result as T[]) : req.result ? [req.result as T] : []);
      req.onerror = () => reject(req.error);
    };
  });
}

// Browser-only storage for trying the editor without the shared database.
function localBackend(): Backend {
  const KEY_DOCS = "lc-docs";
  const read = <T>(k: string, d: T): T => JSON.parse(localStorage.getItem(k) ?? "null") ?? d;
  const docs = () => read<Record<string, DocRow>>(KEY_DOCS, {});
  const write = (d: Record<string, DocRow>) => localStorage.setItem(KEY_DOCS, JSON.stringify(d));
  return {
    mode: "local",
    session: async () => ({ id: "local", name: "Локально", avatar: null }),
    hasAccess: async () => true,
    signIn: async () => {},
    signOut: async () => {},
    loadAll: async () => Object.values(docs()),
    async put(row) {
      const d = docs();
      d[`${row.kind}/${row.id}`] = row;
      write(d);
    },
    async remove(kind, id) {
      const d = docs();
      delete d[`${kind}/${id}`];
      write(d);
    },
    subscribe: () => () => {},
    presence: () => ({ track: () => {}, close: () => {} }),
    uploadImage: (_name, file) =>
      new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.readAsDataURL(file);
      }),
    imageUrl: async (key) => key,
    snapshots: async () => (await idb<SnapshotRow & { project?: Project }>("all")).map(({ project: _, ...r }) => r).sort((x, y) => y.id - x.id),
    async saveSnapshot(row, project) {
      const last = (await idb<SnapshotRow>("all")).reduce((m, r) => Math.max(m, r.id), 0);
      const full = { ...row, id: last + 1, created_at: new Date().toISOString(), created_by: "local" };
      await idb("put", { ...full, project });
      return full;
    },
    snapshotProject: async (id) => ((await idb<{ project: Project }>("get", id))[0]?.project ?? null),
    async sendToUnreal(row, bundle) {
      const r = await fetch("/__unreal/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ snapshot: row, bundle }) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Проект Unreal недоступен");
    },
    async unrealStatus() {
      try {
        const r = await fetch("/__unreal/status");
        return r.ok ? ((await r.json()) as UnrealStatus) : { linked: false, sent: null, imported: null };
      } catch {
        return { linked: false, sent: null, imported: null };
      }
    },
  };
}

// The dev server works locally unless ?remote is given; the published site uses Supabase unless ?local.
const params = new URLSearchParams(location.search);
const local = params.has("local") || (import.meta.env.DEV && !params.has("remote")) || !URL || !KEY;
export const backend: Backend = local ? localBackend() : supabaseBackend(createClient(URL!, KEY!, { realtime: { worker: typeof Worker !== "undefined" } }));
