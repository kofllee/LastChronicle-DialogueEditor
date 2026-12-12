import { DragNumber } from "@/components/drag-number";
import { announce } from "@/components/common";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { MousePointer2, BookOpen, Boxes, Eye, EyeOff, Flag, LoaderCircle, LogOut, Monitor, Moon, Camera, Play, Shapes, Sun, Users } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Theme, useSettings } from "@/lib/settings";
import { Toaster } from "@/components/ui/sonner";
import { ContextMenuHost } from "@/components/context-menu";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { editorTarget, focusEditorRow } from "@/lib/editor-focus";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type EditorProfile, type Presence, backend } from "@/lib/backend";
import { useEngineStatus } from "@/lib/engine";
import { LANGUAGE_NAME, PLAYER, languagesOf, sorted } from "@/lib/model";
import { go, href, useRoute } from "@/lib/route";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
const CharactersPage = lazy(() => import("@/pages/characters").then((m) => ({ default: m.CharactersPage })));
const ConceptsPage = lazy(() => import("@/pages/concepts").then((m) => ({ default: m.ConceptsPage })));
const ExportPage = lazy(() => import("@/pages/export").then((m) => ({ default: m.ExportPage })));
const GuidePage = lazy(() => import("@/pages/guide").then((m) => ({ default: m.GuidePage })));
const FlagsPage = lazy(() => import("@/pages/flags").then((m) => ({ default: m.FlagsPage })));
const NpcPage = lazy(() => import("@/pages/npc").then((m) => ({ default: m.NpcPage })));
const SimulatorPage = lazy(() => import("@/pages/simulator").then((m) => ({ default: m.SimulatorPage })));
const TilesPage = lazy(() => import("@/pages/tiles").then((m) => ({ default: m.TilesPage })));

export default function Editor() {
  const theme = useSettings((s) => s.theme);
  return (
    <TooltipProvider delayDuration={300}>
      <Shell />
      <ContextMenuHost />
      <Toaster position="bottom-right" theme={theme} />
    </TooltipProvider>
  );
}

function Avatar({ profile, className }: { profile: EditorProfile; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span title={profile.name} className={cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-semibold uppercase text-white", className)} style={{ background: hue(profile.id) }}>
      {profile.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}
      {profile.avatar && profile.avatar !== failed && (
        <img src={profile.avatar} alt="" referrerPolicy="no-referrer" onError={() => setFailed(profile.avatar)} className="absolute inset-0 size-full object-cover" />
      )}
    </span>
  );
}

function OnlineEditors({ people, project, onJump, showBadges, onShowBadges }: {
  people: Presence[];
  project: Parameters<typeof pageName>[0];
  onJump: (p: Presence) => void;
  showBadges: boolean;
  onShowBadges: (value: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!people.length) return null;
  const location = (p: Presence) => [p.self && "Вы", pageName(project, p.page), p.label, p.reconnecting && "Связь восстанавливается"].filter(Boolean).join(", ");
  const jump = (p: Presence) => { setOpen(false); if (!p.self) onJump(p); };
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-t px-3 py-3" aria-label="Редакторы онлайн">
      {people.slice(0, 3).map((p) => (
        <button key={p.id} type="button" aria-label={p.name + " — " + location(p)} title={p.name + " — " + location(p)} onClick={() => jump(p)}
          className={cn("rounded-full outline-offset-2 hover:ring-2 hover:ring-ring focus-visible:outline focus-visible:outline-ring", p.reconnecting && "opacity-60")}>
          <Avatar profile={p} className="size-7 border border-border" />
        </button>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="icon-sm" className="size-7 rounded-full text-[11px]" aria-label="Все редакторы онлайн">{people.length > 3 ? "+" + (people.length - 3) : <Users className="size-3" />}</Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-72 space-y-0.5 p-1.5">
          {people.map((p) => (
            <button key={p.id} type="button" onClick={() => jump(p)} className="flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-accent focus-visible:bg-accent">
              <Avatar profile={p} className={cn("size-7", p.reconnecting && "opacity-60")} />
              <span className="min-w-0"><span className="block truncate text-sm">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{location(p)}</span></span>
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <Button variant="ghost" size="icon-xs" className="ml-auto size-7 shrink-0 text-muted-foreground"
        aria-label="Плашки редактирования" aria-pressed={showBadges}
        title={showBadges ? "Скрыть плашки редактирования" : "Показать плашки редактирования"}
        onClick={() => onShowBadges(!showBadges)}>
        {showBadges ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
      </Button>
    </div>
  );
}

const hue = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 55% 50%)`;

function NavLink({ to, icon: Icon, label, active, color }: { to: string; icon?: typeof Users; label: string; active: boolean; color?: string }) {
  return (
    <a
      href={to}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900",
        active && "bg-stone-200/80 font-medium text-stone-900",
      )}
    >
      {Icon ? <Icon className="size-4 opacity-70" /> : <span className="ml-1 size-2.5 rounded-full" style={{ background: color }} />}
      <span className="truncate">{label}</span>
    </a>
  );
}

function Shell() {
  const route = useRoute();
  const { project, status, error, user, signOut } = useStore();
  const page = route[0] || "npc";
  const characters = sorted(project.characters);
  const firstNpc = characters.find((c) => c.id !== PLAYER)?.id ?? PLAYER;
  const npc = page === "npc" ? route[1] || firstNpc : "";
  const { undo, redo, setLocation, people } = useStore();
  const main = useRef<HTMLElement>(null);
  const [showBadges, setShowBadges] = useState(() => localStorage.getItem("lc-presence-badges") !== "off");
  const updateBadges = (value: boolean) => {
    localStorage.setItem("lc-presence-badges", value ? "on" : "off");
    setShowBadges(value);
  };
  const pageKey = page === "npc" ? `npc/${npc}` : page;
  useEffect(() => {
    setLocation({ page: pageKey });
    const area = main.current;
    if (!area) return;
    const trackFocus = (event: Event) => {
      if (!(event.target instanceof Element) || (!area.contains(event.target) && !event.target.closest('[role="dialog"][data-editor-row]'))) return;
      const field = event.target.closest<HTMLElement>("input, textarea, select, [contenteditable='true']");
      const element = field ?? event.target;
      const row = element.closest<HTMLElement>("[data-editor-row]");
      const node = page === "npc" ? element.closest<HTMLElement>(".react-flow__node[data-id]") : null;
      const cell = element.closest<HTMLTableCellElement>("td");
      const section = element.closest<HTMLElement>("[data-editor-section]")?.dataset.editorSection;
      const label = section || field?.getAttribute("aria-label") || field?.getAttribute("placeholder") || (cell?.closest("table")?.tHead?.rows[0]?.cells[cell.cellIndex]?.textContent?.trim());
      const rowId = row?.dataset.editorRow ?? node?.dataset.id;
      const fields = node && field ? Array.from(node.querySelectorAll("input, textarea, select, button, [contenteditable='true']")) : [];
      const fieldIndex = field ? fields.indexOf(field) : -1;
      const code = row?.dataset.editorRow === "dialogue-text" ? EditorView.findFromDOM(element as HTMLElement) : null;
      const caret = code?.state.selection.main.head;
      const fieldKey = section ? "aside" : code ? "text" : field?.dataset.editorField ?? (cell ? String(cell.cellIndex) : fieldIndex >= 0 ? "node-" + fieldIndex : undefined);
      setLocation({ page: pageKey, row: rowId, field: fieldKey, caret, label: code ? "Текст · строка " + code.state.doc.lineAt(caret!).number : rowId ? label || (node ? "Выделена нода" : undefined) : undefined, editing: event.type === "input" || event.type === "change" });

    };
    let idle: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const clearPointer = () => {
      cancelAnimationFrame(frame);
      clearTimeout(idle);
      useStore.getState().pointAt();
    };
    const point = (event: PointerEvent) => {
      const row = event.target instanceof Element && event.target.closest<HTMLElement>("[data-editor-row], .react-flow__node[data-id]");
      const grid = event.target instanceof Element && event.target.closest<HTMLElement>("[data-editor-section] .inline-grid");
      if (!row || row.dataset.editorRow === "dialogue-text") { clearPointer(); return; }
      const id = row.dataset.editorRow ?? row.dataset.id;
      if (!id) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = (grid || row).getBoundingClientRect();
        if (!r.width || !r.height) return;
        const x = (event.clientX - r.left) / r.width;
        const y = (event.clientY - r.top) / r.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) return;
        useStore.getState().pointAt({ row: grid ? "grid:" + id : id, x, y });
        clearTimeout(idle);
        idle = setTimeout(clearPointer, 4000);
      });
    };
    const selection = () => {
      const active = document.activeElement;
      if (active && area.contains(active) && active.closest('[data-editor-row="dialogue-text"]'))
        active.dispatchEvent(new Event("editor-caret", { bubbles: true }));
    };
    document.addEventListener("selectionchange", selection);
    area.addEventListener("editor-caret", trackFocus);
    document.addEventListener("pointermove", point, true);
    area.addEventListener("pointerleave", clearPointer);
    document.addEventListener("focusin", trackFocus, true);
    document.addEventListener("pointerdown", trackFocus, true);
    document.addEventListener("input", trackFocus, true);
    document.addEventListener("change", trackFocus, true);
    const leave = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Element && !event.relatedTarget.closest("[role=listbox], [role=dialog], [data-radix-popper-content-wrapper]") && !area.contains(event.relatedTarget)) setLocation({ page: pageKey });
    };
    area.addEventListener("focusout", leave);
    return () => {
      clearPointer();
      document.removeEventListener("selectionchange", selection);
      area.removeEventListener("editor-caret", trackFocus);
      document.removeEventListener("pointermove", point, true);
      area.removeEventListener("pointerleave", clearPointer);
      document.removeEventListener("focusin", trackFocus, true);
      document.removeEventListener("pointerdown", trackFocus, true);
      document.removeEventListener("input", trackFocus, true);
      document.removeEventListener("change", trackFocus, true);
      area.removeEventListener("focusout", leave);
    };
  }, [page, pageKey, setLocation]);

  useEffect(() => {
    if (page === "npc") return route[2] && route[3] ? focusEditorRow(route[2], route[3], true) : undefined;
    if (route[1]) return focusEditorRow(route[1], route[2]);
  }, [page, route]);

  const jumpToEditor = (peer: Presence) => {
    const path = peer.page.split("/");
    if (!["npc", "characters", "concepts", "tiles", "flags", "sim", "export", "guide"].includes(path[0])) return;
    const field = peer.row === "dialogue-text" && peer.caret !== undefined ? "text-" + peer.caret : peer.field;
    const destination = [...path, ...(peer.row ? [peer.row] : []), ...(peer.row && field ? [field] : [])];
    if (peer.row && route.join("/") === destination.join("/")) {
      if (path[0] === "npc") {
        go(...path);
        requestAnimationFrame(() => go(...destination));
      } else focusEditorRow(peer.row, peer.field);
    } else go(...destination);
  };

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y by physical key, so they work on any keyboard layout.
  // Fields bound to the project (graph text, names, conditions outside CodeMirror) use this history too:
  // the browser's own undo is lost when React sets their value. CodeMirror keeps its own history.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : document.body;
      const cm = t.closest<HTMLElement>(".cm-editor");
      if (cm) {
        // CodeMirror reads the letter; on a non-Latin layout it gets "я", so its own history is called here.
        if (/^[a-z]$/i.test(e.key)) return;
        const view = EditorView.findFromDOM(cm);
        const run = e.code === "KeyZ" && !e.shiftKey ? cmUndo : (e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY" ? cmRedo : null;
        if (view && run) {
          run(view);
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (t.closest("[cmdk-root], form")) return;
      if (e.code === "KeyZ" && !e.shiftKey) announce("Отменено", undo());
      else if ((e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY") announce("Возвращено", redo());
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, redo]);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <aside className="flex w-56 shrink-0 flex-col border-r bg-stone-50">
        <div className="flex h-14 items-center gap-2 px-4">
          <img src="./favicon.svg" className="size-6" alt="" />
          <span className="text-sm font-semibold">Last Chronicle</span>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto px-2 pb-4">
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">Диалоги</div>
            {characters.map((c) => (
              <NavLink key={c.id} to={href("npc", c.id)} label={c.id === PLAYER ? `${c.name || c.id}, старт` : c.name || c.id} color={c.color} active={npc === c.id} />
            ))}
          </div>
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">Данные</div>
            <NavLink to={href("characters")} icon={Users} label="Персонажи" active={page === "characters"} />
            <NavLink to={href("concepts")} icon={Shapes} label="Концепты" active={page === "concepts"} />
            <NavLink to={href("tiles")} icon={Boxes} label="Фишки" active={page === "tiles"} />
            <NavLink to={href("flags")} icon={Flag} label="Флаги" active={page === "flags"} />
          </div>
          <div className="space-y-0.5">
            <NavLink to={href("sim")} icon={Play} label="Симулятор" active={page === "sim"} />
            <NavLink to={href("export")} icon={Camera} label="Снимки" active={page === "export"} />
            <NavLink to={href("guide")} icon={BookOpen} label="Гайд" active={page === "guide"} />
          </div>
        </nav>
        <EngineStatus />
        <SettingsPanel />
        <OnlineEditors people={[
          ...(user && (backend.mode === "supabase" || user.email) ? [{ ...user, page: pageKey, self: true }] : []),
          ...people.filter((p) => !p.self && p.page),
        ]} project={project} onJump={jumpToEditor} showBadges={showBadges} onShowBadges={updateBadges} />
        <div className="space-y-2 border-t px-3 py-2.5 text-xs text-stone-500">
          <div className="flex items-center gap-2">
            {user && (backend.mode === "supabase" || user.email) ? (
              <span className="relative shrink-0">
                <Avatar profile={user} className="size-7" />
                <span title={status === "error" ? error : undefined} className={cn("absolute right-0 bottom-0 size-2 rounded-full ring-1 ring-background", status === "saved" ? "bg-emerald-500" : status === "error" ? "bg-red-500" : "animate-pulse bg-amber-400")} />
              </span>
            ) : (
              <span title={status === "error" ? error : undefined} className={cn("size-2 shrink-0 rounded-full", status === "saved" ? "bg-emerald-500" : status === "error" ? "bg-red-500" : "animate-pulse bg-amber-400")} />
            )}
            <span className="min-w-0 flex-1 break-all text-[11px]" title={user?.email ?? user?.name}>{user?.email ?? user?.name}</span>
            {backend.mode === "supabase" && (
              <Button variant="ghost" size="icon-xs" onClick={signOut} aria-label="Выйти"><LogOut /></Button>
            )}
          </div>
        </div>
      </aside>
      <main ref={main} className="flex min-w-0 flex-1 flex-col">
        {showBadges && <EditingBadges peers={people.filter((p) => !p.self)} page={pageKey} />}
        <Suspense fallback={<div className="p-4 text-sm text-muted-foreground" role="status">Загружается раздел…</div>}>
          {page === "characters" && <CharactersPage />}
          {page === "concepts" && <ConceptsPage />}
          {page === "tiles" && <TilesPage />}
          {page === "flags" && <FlagsPage />}
          {page === "npc" && (project.npcs[npc] || project.characters[npc] ? <NpcPage key={npc} npcId={npc} highlight={route[2] || null} /> : <Empty />)}
          {page === "sim" && <SimulatorPage />}
          {page === "export" && <ExportPage />}
          {page === "guide" && <GuidePage />}
        </Suspense>
      </main>
    </div>
  );
}

function EditingBadges({ peers, page }: { peers: Presence[]; page: string }) {
  const key = JSON.stringify(peers.filter((p) => p.page === page && (p.row || p.pointer)));
  const graph = page.startsWith("npc/");
  const [cursors, setCursors] = useState<{ peer: Presence; top: number; left: number; caret?: number }[]>([]);
  const [badges, setBadges] = useState<{ top: number; left: number; peers: Presence[] }[]>([]);
  useEffect(() => {
    const editors = JSON.parse(key) as Presence[];
    if (!editors.length) { setBadges([]); setCursors([]); return; }
    let frame = 0;
    const position = () => {
      const groups = new Map<string, { top: number; left: number; peers: Presence[] }>();
      const points: typeof cursors = [];
      for (const p of editors) {
        const pointer = p.pointer;
        if (!p.reconnecting && pointer && typeof pointer.row === "string" && pointer.x >= 0 && pointer.x <= 1 && pointer.y >= 0 && pointer.y <= 1) {
          const grid = pointer.row.startsWith("grid:");
          const anchor = editorTarget(grid ? pointer.row.slice(5) : pointer.row, undefined, graph);
          const el = grid ? anchor?.querySelector<HTMLElement>(".inline-grid") : anchor;
          if (el && !el.closest("[inert]") && el.getClientRects().length) {
            const r = el.getBoundingClientRect();
            const left = r.left + pointer.x * r.width, top = r.top + pointer.y * r.height;
            if (el.contains(document.elementFromPoint(left, top))) points.push({ peer: p, left, top });
          }
        }
        if (!p.row || (points.at(-1)?.peer === p && (pointer?.row === p.row || pointer?.row === "grid:" + p.row))) continue;
        const row = editorTarget(p.row, undefined, graph);
        const field = editorTarget(p.row, p.field, graph);
        const tab = p.field && row?.querySelector<HTMLElement>('[data-editor-language="' + CSS.escape(p.field) + '"]');
        const target = field !== row && field?.getClientRects().length ? field : tab || row;
        if (!target?.getClientRects().length || target.closest("[inert]")) continue;
        if (document.querySelector('[role="dialog"][data-editor-row]') && !target.closest('[role="dialog"]')) continue;
        let rect: Pick<DOMRect, "top" | "bottom" | "left" | "right"> = target.getBoundingClientRect();
        if (p.row === "dialogue-text" && typeof p.caret === "number") {
          const content = target.querySelector<HTMLElement>(".cm-content");
          const view = content && EditorView.findFromDOM(content);
          const pos = view?.coordsAtPos(Math.max(0, Math.min(p.caret, view.state.doc.length)));
          if (!pos || pos.top < rect.top || pos.bottom > rect.bottom) continue;
          rect = pos;
          points.push({ peer: p, left: pos.left, top: pos.top, caret: pos.bottom - pos.top });
        }
        if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
        const viewport = target.closest("aside, .overflow-auto, .overflow-y-auto, .react-flow")?.getBoundingClientRect();
        if (viewport && (rect.bottom < viewport.top || rect.top > viewport.bottom || rect.right < viewport.left || rect.left > viewport.right)) continue;
        const top = Math.max(viewport?.top ?? 0, Math.round(rect.top - 18));
        const left = Math.min(innerWidth - 120, Math.max(0, Math.round(rect.left)));
        const slot = top + ":" + left;
        const group = groups.get(slot);
        if (group) group.peers.push(p);
        else groups.set(slot, { top, left, peers: [p] });
      }
      setCursors(points);
      setBadges([...groups.values()]);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    position();
    const main = document.querySelector("main");
    const observer = new MutationObserver(schedule);
    if (main) observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    if (editors.some((p) => p.row?.startsWith("aside:Поле:") || p.pointer?.row.startsWith("grid:")))
      observer.observe(document.body, { childList: true });
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [key, graph]);
  return createPortal(<>
    {cursors.map(({ peer, top, left, caret }) => (
      <div key={peer.id + (caret ? "-caret" : "-mouse")} className="pointer-events-none fixed z-[55]" style={{ top, left, color: hue(peer.id) }}>
        {caret ? <div className="w-0.5 bg-current" style={{ height: caret }} /> : <>
          <MousePointer2 className="size-4 fill-current drop-shadow-sm" />
          <span className="ml-3 block max-w-28 truncate rounded px-1.5 text-[10px] text-white" style={{ background: hue(peer.id) }}>{peer.name}</span>
        </>}
      </div>
    ))}
    {badges.map((b) => (
    <div key={b.top + ":" + b.left} className="pointer-events-none fixed z-[55] flex max-w-[min(24rem,80vw)] flex-wrap gap-0.5"
      style={{ top: b.top, left: b.left }}>
      {b.peers.map((p) => (
        <span key={p.id} title={p.name + (p.editing ? " редактирует" : p.label === "Выделена нода" ? ": выделена нода" : " в фокусе")}
          className="max-w-28 truncate rounded px-1.5 py-0.5 text-[10px] font-medium text-white shadow-sm"
          style={{ background: hue(p.id), opacity: p.reconnecting ? 0.55 : 1 }}>{p.name}</span>
      ))}
    </div>
  ))}</>, document.body);
}

function EngineStatus() {
  const { main, workerLoading } = useEngineStatus();
  const loading = main === "loading" || workerLoading;
  if (!loading && main !== "error") return null;
  return (
    <div role={loading ? "status" : "alert"} className="flex items-center gap-2 border-t px-3 py-2 text-xs text-stone-600">
      {loading && <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />}
      {loading ? "Загружается движок .NET…" : "Не удалось загрузить движок .NET"}
    </div>
  );
}

// Settings stand at the bottom of the left column, always visible.
function SettingsPanel() {
  const { scale, theme, patch } = useSettings();
  return (
    <div className="space-y-2.5 border-t px-3 py-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Настройки</div>
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-xs text-stone-500">Масштаб</span>
        <DragNumber value={scale} min={75} max={150} step={5} pixelsPerStep={8} suffix="%" onChange={(v) => patch({ scale: v })} className="flex-1" />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-xs text-stone-500">Тема</span>
        <ToggleGroup type="single" variant="outline" size="sm" className="h-7 flex-1" value={theme} onValueChange={(v) => v && patch({ theme: v as Theme })}>
          <ToggleGroupItem value="light" className="h-7 flex-1" aria-label="Светлая" title="Светлая"><Sun /></ToggleGroupItem>
          <ToggleGroupItem value="dark" className="h-7 flex-1" aria-label="Тёмная" title="Тёмная"><Moon /></ToggleGroupItem>
          <ToggleGroupItem value="system" className="h-7 flex-1" aria-label="Как в системе" title="Как в системе"><Monitor /></ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Languages />
    </div>
  );
}

// Translation languages of the project (shared by everyone): each becomes a Text_<code> column.
function Languages() {
  const p = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const langs = languagesOf(p);
  const [draft, setDraft] = useState("");
  const save = (languages: string[]) => set("meta", "project", { id: "project", languages });
  const add = () => {
    const code = draft.trim().toLowerCase();
    if (/^[a-z]{2}(-[a-z]{2})?$/.test(code) && !langs.includes(code)) save([...langs, code]);
    setDraft("");
  };
  return (
    <div className="space-y-1.5">
      <span className="text-xs text-stone-500">Языки переводов</span>
      <div className="flex flex-wrap gap-1">
        {langs.map((l) => (
          <span key={l} className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs" title={LANGUAGE_NAME[l]}>
            <span className="font-semibold uppercase">{l}</span>
            <button className="text-muted-foreground hover:text-destructive" onClick={() => save(langs.filter((x) => x !== l))} aria-label={`Убрать ${l}`}>×</button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          onBlur={add}
          placeholder="+ код, напр. de"
          className="w-24 rounded-md border border-dashed bg-transparent px-1.5 py-0.5 text-xs outline-none focus:border-solid"
        />
      </div>
    </div>
  );
}

const PAGE_NAMES: Record<string, string> = { characters: "Персонажи", concepts: "Концепты", tiles: "Фишки", flags: "Флаги", sim: "Симулятор", export: "Снимки", guide: "Гайд" };
const pageName = (p: { characters: Record<string, { name: string }> }, page: string) =>
  page.startsWith("npc/") ? p.characters[page.slice(4)]?.name || page.slice(4) : PAGE_NAMES[page] ?? "";

function Empty() {
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
      <a className="underline-offset-4 hover:underline" href={href("characters")}>Добавьте персонажа</a>&nbsp;или&nbsp;
      <a className="underline-offset-4 hover:underline" href={href("export")}>загрузите таблицу</a>
    </div>
  );
}
