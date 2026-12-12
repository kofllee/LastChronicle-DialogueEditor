import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Code2, Columns2, GripVertical, Network, PanelLeftClose, PanelLeftOpen, Play, Plus, X } from "lucide-react";
import { BoardEditor } from "@/components/board";
import { ConditionInput, DialogueCode } from "@/components/code";
import { PageHeader, TileSelect } from "@/components/common";
import { DialogueGraph } from "@/components/graph";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fromText, toText } from "@/lib/dsl";
import { type EventNode, type NpcDoc, type Project, ANY, PLAYER, newNpc, sorted, uid } from "@/lib/model";
import { go, useRoute } from "@/lib/route";
import { useProject, useStore, useDeferredCommit } from "@/lib/store";
import { useValidation } from "@/lib/validation";
import { cn } from "@/lib/utils";

export function NpcPage({ npcId, highlight }: { npcId: string; highlight: string | null }) {
  const p = useProject();
  const { set } = useStore();
  const character = p.characters[npcId];
  const doc = p.npcs[npcId] ?? newNpc(npcId);
  const [view, setView] = useState<View>(() => {
    const v = localStorage.getItem("lc-view");
    return v === "text" || v === "both" ? v : "graph";
  });
  const [split, setSplit] = useStored("lc-split", 0.5);
  // The page paints first and the graph is built on the next frame, so switching characters responds at once.
  const [graphReady, setGraphReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setGraphReady(true)));
    return () => cancelAnimationFrame(id);
  }, []);
  const validation = useValidation(p);
  // Names, tiles and flags only: editing a dialogue keeps this object, so the side panel does not re-render.
  const lite = useMemo<Project>(() => ({ ...p, npcs: {} }), [p.characters, p.concepts, p.tiles, p.flags, p.meta]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useCallback((next: NpcDoc) => set("npcs", npcId, next), [set, npcId]);
  const setEvents = useCallback((events: EventNode[]) => save({ ...(useStore.getState().project.npcs[npcId] ?? newNpc(npcId)), events }), [save, npcId]);
  const setPositions = useCallback((positions: NonNullable<NpcDoc["positions"]>) => save({ ...(useStore.getState().project.npcs[npcId] ?? newNpc(npcId)), positions }), [save, npcId]);
  const player = npcId === PLAYER;
  const [width, setWidth] = useStored("lc-aside-w", 380);
  const [open, setOpen] = useStored("lc-aside-open", true);
  const asideWidth = Math.max(360, width);
  const [sliding, setSliding] = useState(false);
  const slideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Width animates only while opening or closing, so dragging the edge stays immediate.
  const toggleAside = useCallback((next: boolean) => {
    setSliding(true);
    clearTimeout(slideTimer.current);
    slideTimer.current = setTimeout(() => setSliding(false), 320);
    setOpen(next);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const closeAside = useCallback(() => toggleAside(false), [toggleAside]);

  useEffect(() => {
    localStorage.setItem("lc-view", view);
  }, [view]);
  const sideTarget = highlight?.startsWith("aside:");
  useEffect(() => {
    if (sideTarget) { setOpen(true); return; }
    if (highlight === "dialogue-text") { setView((v) => v === "graph" ? "both" : v); return; }
    if (highlight) setView((v) => (v === "text" ? "graph" : v));
  }, [highlight]);

  return (
    <>
      <PageHeader
        title={character?.name || npcId}
      >
        {!player && (
          <>
            <ViewSwitch value={view} onChange={setView} />
            <Button size="sm" variant="outline" onClick={() => go("sim", npcId)}><Play /> Сыграть</Button>
          </>
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        {player && (
          <aside className="relative w-full max-w-2xl shrink-0 space-y-5 overflow-y-auto bg-stone-50 px-4 py-3">
            <NpcAside npcId={npcId} player={player} onClose={closeAside} p={lite} knows={doc.knows} learnable={doc.learnable} boards={doc.boards} problems={validation.byNode} />
          </aside>
        )}
        {!player && (
          // The panel slides: its width animates while the content keeps its own width, so nothing reflows.
          <div
            className={cn("relative shrink-0 overflow-hidden border-r bg-stone-50", sliding && "transition-[width] duration-300 ease-out")}
            style={{ width: open ? asideWidth : 44 }}
          >
            <aside
              inert={!open}
              className={cn("absolute inset-y-0 left-0 space-y-5 overflow-y-auto px-4 py-3 transition-opacity duration-200", open ? "opacity-100" : "pointer-events-none opacity-0")}
              style={{ width: asideWidth }}
            >
              <NpcAside npcId={npcId} player={player} onClose={closeAside} p={lite} knows={doc.knows} learnable={doc.learnable} boards={doc.boards} problems={validation.byNode} />
            </aside>
            <div className={cn("absolute top-3 left-0 flex h-8 w-11 items-center justify-center transition-opacity duration-200", open ? "pointer-events-none opacity-0" : "opacity-100")}>
              <Button size="icon-sm" variant="ghost" onClick={() => toggleAside(true)} aria-label="Показать панель" title="Показать панель: знает, перенимает, поле"><PanelLeftOpen /></Button>
            </div>
          </div>
        )}
        {!player && open && <Resizer width={width} onChange={setWidth} />}
        {!player && (
          <SplitView
            view={view}
            split={split}
            onSplit={setSplit}
            left={graphReady ? <DialogueGraph p={p} doc={doc} onChange={setEvents} onPositions={setPositions} problems={validation.byNode} highlight={sideTarget || highlight === "dialogue-text" ? null : highlight} /> : <div className="size-full bg-[var(--canvas)]" />}
            right={<TextView p={p} doc={doc} onChange={setEvents} problems={validation.byNode} pending={validation.pending} />}
          />
        )}
      </div>
    </>
  );
}

type View = "graph" | "text" | "both";

const VIEWS: { value: View; label: string; short: string; icon: typeof Network; key: string }[] = [
  { value: "graph", label: "Граф", short: "Граф", icon: Network, key: "1" },
  { value: "text", label: "Текст", short: "Текст", icon: Code2, key: "2" },
  { value: "both", label: "Граф и текст", short: "Оба", icon: Columns2, key: "3" },
];

// Segmented control with a sliding highlight, as in editor toolbars; Alt+1/2/3 switch views.
function ViewSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  const index = VIEWS.findIndex((v) => v.value === value);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const v = VIEWS.find((x) => e.code === `Digit${x.key}`);
      if (v) (e.preventDefault(), onChange(v.value));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChange]);
  return (
    <div role="tablist" className="relative grid h-8 grid-cols-3 rounded-md border bg-background p-0.5 shadow-xs">
      <span
        className="absolute inset-y-0.5 left-0.5 w-[calc((100%-0.25rem)/3)] rounded-[5px] bg-accent transition-transform duration-200 ease-out"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {VIEWS.map((v) => (
        <button
          key={v.value}
          role="tab"
          aria-selected={v.value === value}
          title={`${v.label} (Alt+${v.key})`}
          onClick={() => onChange(v.value)}
          className={cn("relative z-10 flex items-center justify-center gap-1.5 px-2.5 text-sm font-medium transition-colors [&_svg]:size-4", v.value === value ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          <v.icon />
          {v.short}
        </button>
      ))}
    </div>
  );
}

// Knows / learns / boards. Memoized: typing in the graph or text changes only the events, not these props.
const NpcAside = memo(function NpcAside({ npcId, player, onClose, p, knows, learnable, boards, problems }: {
  npcId: string; player: boolean; onClose: () => void; p: Project; knows: NpcDoc["knows"]; learnable: NpcDoc["learnable"]; boards: NpcDoc["boards"]; problems: Record<string, string[]>;
}) {
  const { set } = useStore();
  const current = () => useStore.getState().project.npcs[npcId] ?? newNpc(npcId);
  const save = (next: NpcDoc) => set("npcs", npcId, next);
  return (
    <>
          <TileRows
        title={player ? "Стартовые фишки" : "Знает"}
        action={!player && (
          <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Скрыть панель" title="Скрыть панель">
            <PanelLeftClose />
          </Button>
        )}
        p={p}
        rows={knows}
        problems={problems}
        onChange={(knows) => save({ ...current(), knows })}
      />
      {!player && (
        <>
          <TileRows
            title="Перенимает"
            p={p}
            learn
            rows={learnable}
            problems={problems}
            onChange={(learnable) => save({ ...current(), learnable: learnable as NpcDoc["learnable"] })}
          />
          <Section title="Поле" count={boards.length} onAdd={() => save({ ...current(), boards: [...current().boards, { id: uid(), board: "", condition: "" }] })}>
            <Sortable section="Поле" items={boards} problems={problems} onChange={(boards) => save({ ...current(), boards })}
              render={(b) => (
                <>
                  <BoardEditor rowId={`aside:Поле:${b.id}`} p={p} first={p.tiles[knows[0]?.tile ?? ""]} value={b.board} onChange={(board) => save({ ...current(), boards: current().boards.map((x) => (x.id === b.id ? { ...x, board } : x)) })} />
                  <ConditionInput p={p} value={b.condition} onChange={(condition) => save({ ...current(), boards: current().boards.map((x) => (x.id === b.id ? { ...x, condition } : x)) })} />
                </>
              )} />
          </Section>
        </>
      )}
    </>
  );
});

// Graph and text side by side. Switching views slides the panes; a pane stays mounted once shown,
// so coming back to it is instant. The divider is dragged, double click centers it.
function SplitView({ view, split, onSplit, left, right }: { view: View; split: number; onSplit: (v: number) => void; left: React.ReactNode; right: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => ({ left: view !== "text", right: view !== "graph" }));
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    setSeen((s) => ({ left: s.left || view !== "text", right: s.right || view !== "graph" }));
  }, [view]);
  const grow = view === "both" ? split : view === "graph" ? 1 : 0;
  const pane = (g: number) => ({
    flex: `${g} 1 0%`,
    transition: dragging ? "none" : "flex-grow 280ms cubic-bezier(.2,.7,.2,1), opacity 200ms",
    opacity: g === 0 ? 0 : 1,
  });
  return (
    <div ref={box} className="flex min-w-0 flex-1 overflow-hidden">
      <section className="relative min-w-0 overflow-hidden" style={pane(grow)} inert={grow === 0}>{seen.left && left}</section>
      <div
        className={cn("shrink-0 cursor-col-resize border-x bg-stone-100 transition-[width,opacity] duration-200 hover:bg-stone-300", view === "both" ? "w-1.5 opacity-100" : "pointer-events-none w-0 border-0 opacity-0")}
        onDoubleClick={() => onSplit(0.5)}
        onPointerDown={(e) => {
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          setDragging(true);
          const rect = box.current!.getBoundingClientRect();
          const move = (m: PointerEvent) => onSplit(Math.min(0.85, Math.max(0.15, (m.clientX - rect.left) / rect.width)));
          const up = () => {
            setDragging(false);
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", up);
          };
          el.addEventListener("pointermove", move);
          el.addEventListener("pointerup", up);
        }}
      />
      <section className="relative min-w-0 overflow-hidden" style={pane(1 - grow)} inert={grow === 1}>{seen.right && right}</section>
    </div>
  );
}

function useStored<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => JSON.parse(localStorage.getItem(key) ?? "null") ?? initial);
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(v));
  }, [key, v]);
  return [v, setV] as const;
}

// Drag the panel edge to resize; double click resets.
function Resizer({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  return (
    <div
      className="-ml-1 w-2 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-stone-300/60 active:bg-stone-400/60"
      onDoubleClick={() => onChange(380)}
      onPointerDown={(e) => {
        const x0 = e.clientX;
        const w0 = width;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const move = (m: PointerEvent) => onChange(Math.min(760, Math.max(360, w0 + m.clientX - x0)));
        const up = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }}
    />
  );
}

function Section({ title, count, onAdd, action, children }: { title: string; count: number; onAdd: () => void; action?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useStored(`lc-section-${title}`, true);
  const target = useRoute()[2];
  useEffect(() => {
    if (target?.startsWith("aside:" + title + ":")) setOpen(true);
  }, [target, title]);
  return (
    <section data-editor-section={title} className="space-y-2">
      <div className="flex h-8 items-center gap-1">
        <button className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-stone-500 hover:text-stone-800" onClick={() => setOpen(!open)}>
          <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
          {title}
          <span className="ml-1 font-normal tabular-nums text-stone-400">{count}</span>
        </button>
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => (setOpen(true), onAdd())} aria-label={`Добавить: ${title}`}><Plus /></Button>
        {action}
      </div>
      {open && children}
    </section>
  );
}

// Ordered list: the top row is checked first. Rows are dragged by the handle; the rail shows the direction.
// Rows reorder by dragging the grip: the picked row lifts and tilts, the others slide out of its way.
function Sortable<T extends { id: string }>({ section, items, problems, onChange, render }: { section: string; items: T[]; problems: Record<string, string[]>; onChange: (items: T[]) => void; render: (item: T) => React.ReactNode }) {
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; heights: number[]; settling: boolean } | null>(null);
  const start = useRef(0);

  const targetOf = (from: number, dy: number, heights: number[]) => {
    let to = from;
    let moved = dy;
    while (moved > 0 && to < heights.length - 1 && moved > heights[to + 1] / 2) { moved -= heights[to + 1]; to++; }
    while (moved < 0 && to > 0 && -moved > heights[to - 1] / 2) { moved += heights[to - 1]; to--; }
    return to;
  };
  const between = (heights: number[], a: number, b: number) => heights.slice(a, b).reduce((x, y) => x + y, 0);
  // Where the picked row ends up, measured from its own slot.
  const slotOffset = (d: NonNullable<typeof drag>) => (d.to > d.from ? between(d.heights, d.from + 1, d.to + 1) : -between(d.heights, d.to, d.from));
  const shift = (i: number, d: NonNullable<typeof drag>) => {
    const h = d.heights[d.from];
    if (d.from < d.to && i > d.from && i <= d.to) return -h;
    if (d.to < d.from && i >= d.to && i < d.from) return h;
    return 0;
  };

  if (!items.length) return <div className="rounded-lg border border-dashed px-3 py-3 text-center text-xs text-muted-foreground">Пусто</div>;
  return (
    <div className="flex gap-2">
      {items.length > 1 && (
        <div className="flex w-2 shrink-0 flex-col items-center py-3" title="Проверяются сверху вниз: верхняя подходящая строка важнее">
          <div className="w-0.5 flex-1 rounded-full bg-gradient-to-b from-stone-500 to-stone-200" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        {items.map((item, i) => {
          const picked = drag?.from === i;
          const y = drag ? (picked ? (drag.settling ? slotOffset(drag) : drag.dy) : shift(i, drag)) : 0;
          return (
            <div
              key={item.id}
              data-editor-row={`aside:${section}:${item.id}`}
              ref={(el) => { rows.current[i] = el; }}
              className={cn("relative py-1", picked && "z-20")}
              style={{
                transform: y ? `translateY(${y}px)` : undefined,
                transition: picked && !drag?.settling ? "none" : drag ? "transform 180ms cubic-bezier(.2,.8,.2,1)" : "none",
              }}
            >
              <div
                className={cn(
                  "group relative flex gap-2 rounded-lg border bg-card py-2.5 pr-2.5 pl-1.5 shadow-xs transition-[transform,box-shadow] duration-200",
                  picked && !drag?.settling && "-rotate-[1.5deg] scale-[1.03] shadow-xl ring-1 ring-sky-400/40",
                  problems[item.id]?.length && "border-red-300 bg-red-50/40",
                )}
              >
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0 || items.length < 2) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    start.current = e.clientY;
                    setDrag({ from: i, to: i, dy: 0, heights: rows.current.slice(0, items.length).map((r) => r?.offsetHeight ?? 0), settling: false });
                  }}
                  onPointerMove={(e) => {
                    if (!drag || drag.settling) return;
                    const dy = e.clientY - start.current;
                    setDrag({ ...drag, dy, to: targetOf(drag.from, dy, drag.heights) });
                  }}
                  onPointerUp={() => {
                    if (!drag || drag.settling) return;
                    const d = drag;
                    setDrag({ ...d, settling: true });
                    // The row glides into its slot, then the order is written.
                    setTimeout(() => {
                      if (d.to !== d.from) {
                        const next = [...items];
                        const [moved] = next.splice(d.from, 1);
                        next.splice(d.to, 0, moved);
                        onChange(next);
                      }
                      setDrag(null);
                    }, 180);
                  }}
                  className="flex w-6 shrink-0 cursor-grab touch-none flex-col items-center gap-1 pt-0.5 text-stone-400 hover:text-stone-700 active:cursor-grabbing"
                  title="Перетащить"
                >
                  <span className="text-xs font-semibold tabular-nums">{i + 1}</span>
                  <GripVertical className="size-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5 pr-7">
                  {render(item)}
                  {problems[item.id]?.map((m, k) => <div key={k} className="text-xs text-red-700">{m}</div>)}
                </div>
                <Button variant="ghost" size="icon-sm" className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 hover:text-destructive" onClick={() => onChange(items.filter((x) => x.id !== item.id))} aria-label="Удалить"><X /></Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type TileRowData = NpcDoc["knows"][number] & { from?: string };

function TileRows({ title, p, rows, learn, problems, onChange, action }: { title: string; p: Project; rows: TileRowData[]; learn?: boolean; problems: Record<string, string[]>; onChange: (rows: TileRowData[]) => void; action?: React.ReactNode }) {
  const patch = (id: string, v: Partial<TileRowData>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...v } : r)));
  return (
    <Section title={title} count={rows.length} action={action} onAdd={() => onChange([...rows, { id: uid(), tile: "", condition: "", ...(learn ? { from: PLAYER } : {}) }])}>
      <Sortable section={title} items={rows} problems={problems} onChange={onChange}
        render={(r) => (
          <>
            <div className="flex flex-wrap items-center gap-1 pr-6">
              <TileSelect value={r.tile} onChange={(tile) => patch(r.id, { tile })} />
              {learn && (
                <Select value={r.from} onValueChange={(from) => patch(r.id, { from })}>
                  <SelectTrigger size="sm" className="h-7 w-auto border-transparent text-xs text-muted-foreground shadow-none hover:border-input"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PLAYER}>от игрока</SelectItem>
                    <SelectItem value={ANY}>от любого</SelectItem>
                    {sorted(p.characters).filter((c) => c.id !== PLAYER).map((c) => <SelectItem key={c.id} value={c.id}>от {c.name || c.id}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </div>
            <ConditionInput p={p} value={r.condition} onChange={(condition) => patch(r.id, { condition })} />
          </>
        )} />
    </Section>
  );
}

function TextView({ p, doc, onChange, problems, pending }: { p: Project; doc: NpcDoc; onChange: (events: EventNode[]) => void; problems: Record<string, string[]>; pending: boolean }) {
  const [text, setText] = useState(() => toText(p, doc.events));
  const [parse, setParse] = useState(() => fromText(p, text, doc.events));
  const emitted = useRef(doc.events);
  const commit = useDeferredCommit<EventNode[]>(onChange);
  const seenRev = useRef(useStore.getState().rev);

  const rev = useStore((s) => s.rev);
  useEffect(() => {
    if (doc.events === emitted.current && rev === seenRev.current) return;
    const next = toText(p, doc.events);
    // Our own save comes back as a new object with the same content: keep the text as typed
    // (an empty new line or spacing would be lost if it were printed again).
    if (rev === seenRev.current && next === toText(p, emitted.current)) {
      emitted.current = doc.events;
      return;
    }
    seenRev.current = rev;
    emitted.current = doc.events;
    setText(next);
    setParse(fromText(p, next, doc.events));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.events, rev]);

  // Game checks belong to the last saved text: they are shown only when that text is what is in the editor
  // and its check is done; while typing, only syntax errors of the current text are shown.
  const current = parse.diagnostics.length === 0 && !pending;
  const diagnostics = useMemo(() => {
    const out = [...parse.diagnostics];
    if (current) for (const [id, line] of Object.entries(parse.lines)) for (const message of problems[id] ?? []) out.push({ line, message });
    return out;
  }, [parse, problems, current]);

  return (
    <DialogueCode
      p={p}
      value={text}
      diagnostics={diagnostics}
      className="bg-background"
      onChange={(next) => {
        setText(next);
        const r = fromText(p, next, emitted.current);
        setParse(r);
        if (r.diagnostics.length === 0) {
          emitted.current = r.events;
          commit.schedule(r.events);
        }
      }}
    />
  );
}
