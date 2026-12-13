import { TranslationFields } from "@/components/language-tabs";
import { isDark, useSettings } from "@/lib/settings";
import { InGraph, PopupScale } from "@/lib/popup-scale";
import { useDeferredCommit, useStore } from "@/lib/store";
import { openMenu } from "@/components/context-menu";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, NodeToolbar, Panel, Position, ReactFlow, ReactFlowProvider,
  SelectionMode, getSmoothStepPath, useReactFlow, useViewportStore, type Edge as FlowEdge, type EdgeProps, type Node as FlowNode, type NodeChangeset, type NodeProps,
} from "@xyflow/react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GitBranch, GripVertical, Lock, LockOpen, MessageSquare, Percent, Plus, SplitSquareVertical, Trash2, X } from "lucide-react";
import {
  type CondNode, type DialogueEvent, type EventNode, type GraphNode, type LinesNode, type NpcDoc, type Project, type Repeat,
  EVENTS, EVENT_LABEL, PLAYER, TILE_EVENTS, effectiveChances, isPool, newCond, newEvent, newLines, sorted, uid,
  LANGUAGE_NAME, type Line, languagesOf,

} from "@/lib/model";
import { ROOT, addChild, moveChild, moveChildTo, rebalance, removeNode, setChances, setPool, spread, updateNode, wrapNode } from "@/lib/tree";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConditionInput } from "./code";
import { Speaker, TileSelect } from "./common";
import { DragNumber } from "./drag-number";

// NPC dialogue as a top-down tree: Start -> events -> conditions -> lines. Children are ordered (first available
// wins) or, with chances on their edges, a pool. Positions are computed (tidy tree), nodes are not dragged.

interface Ctx {
  p: Project;
  npc: string;
  problems: Record<string, string[]>;
  highlight: string | null;
  multi: boolean; // several nodes selected: no per-node toolbar, one panel for all
  reorder(parent: string, from: number, to: number): void; // in the free layout every block keeps its place
  free: boolean; // free layout: places are by hand, so left / right arrows would only renumber the branches
  change(fn: (events: EventNode[]) => EventNode[]): void;
}

const GraphCtx = createContext<Ctx>(null!);

type NodeData = { node?: GraphNode; parent: string; index: number; siblings: number };
type Flow = FlowNode<NodeData>;
type Branch = { name: string; chance: number };
type EdgeData = { parent: string; index: number; siblings: number; label: string; pool: boolean; explicit: boolean; branches?: Branch[] };

// A short name of a branch for the chance window: its first line, condition or event.
const branchName = (n: GraphNode) =>
  n.kind === "lines" ? n.lines.find((l) => l.text.trim())?.text.trim() || "Пустые реплики"
  : n.kind === "cond" ? n.condition.trim() || "всегда"
  : EVENT_LABEL[n.event] ?? n.event;

const GAP_X = 36, GAP_Y = 56;
const estimate = (n?: GraphNode) =>
  !n ? { width: 140, height: 40 }
    : n.kind === "event" ? { width: 280, height: 90 }
      : n.kind === "cond" ? { width: 300, height: 70 }
        : { width: 340, height: 70 + n.lines.length * 70 };

// Node data objects are reused while the node itself is unchanged, so memoized node views skip re-rendering
// when only positions move; measured sizes outlive the page, so reopening a character lays out at once.
const dataCache = new Map<string, NodeData>();
const sizeCache = new Map<string, { width: number; height: number }>();
const stableData = (id: string, d: NodeData) => {
  const old = dataCache.get(id);
  if (old && old.node === d.node && old.parent === d.parent && old.index === d.index && old.siblings === d.siblings) return old;
  dataCache.set(id, d);
  return d;
};

function layout(events: EventNode[], sizes: Map<string, { width: number; height: number }>) {
  const nodes: Flow[] = [];
  const edges: FlowEdge<EdgeData>[] = [];
  const size = (id: string, n?: GraphNode) => sizes.get(id) ?? estimate(n);
  const widths = new Map<string, number>();

  const measure = (id: string, n: GraphNode | undefined, kids: GraphNode[]): number => {
    const own = size(id, n).width;
    const sum = kids.reduce((s, k, i) => s + measure(k.id, k, k.children.map((e) => e.node)) + (i ? GAP_X : 0), 0);
    const w = Math.max(own, sum);
    widths.set(id, w);
    return w;
  };

  // Each node stands above its first (highest priority) child: the main line reads straight down.
  const place = (id: string, n: GraphNode | undefined, kids: GraphNode[], x: number, y: number, parent: string, index: number, siblings: number): number => {
    const s = size(id, n);
    const chances = n ? effectiveChances(n) : kids.map(() => null);
    const whole = chances.every((c) => c != null) ? spread(chances as number[]) : null; // whole percents adding to 100
    const pool = n ? isPool(n) : false;
    const branches = kids.length > 1 || pool ? kids.map((k, i) => ({ name: branchName(k), chance: whole?.[i] ?? 0 })) : undefined;
    let cx = x;
    let firstCenter = x + s.width / 2;
    kids.forEach((k, i) => {
      const explicit = n ? n.children[i].chance != null : false;
      const label = pool ? `${whole?.[i] ?? 0}%` : kids.length > 1 ? String(i + 1) : "";
      edges.push({ id: `${id}-${k.id}`, source: id, target: k.id, type: "branch", data: { parent: id, index: i, siblings: kids.length, label, pool, explicit, branches } });
      const c = place(k.id, k, k.children.map((e) => e.node), cx, y + s.height + GAP_Y, id, i, kids.length);
      if (i === 0) firstCenter = c;
      cx += widths.get(k.id)! + GAP_X;
    });
    const center = Math.max(firstCenter, x + s.width / 2);
    nodes.push({ id, type: n?.kind ?? "start", position: { x: center - s.width / 2, y }, data: stableData(id, { node: n, parent, index, siblings }), draggable: false });
    return center;
  };

  measure(ROOT, undefined, events);
  place(ROOT, undefined, events, 0, 0, "", 0, 1);
  return { nodes, edges };
}

type Positions = Record<string, { x: number; y: number }>;
type GraphProps = { p: Project; doc: NpcDoc; onChange: (events: EventNode[]) => void; onPositions: (positions: Positions) => void; problems: Record<string, string[]>; highlight?: string | null };

export function DialogueGraph(props: GraphProps) {
  return (
    <ReactFlowProvider>
      <GraphInner {...props} />
    </ReactFlowProvider>
  );
}

// Strict: the tree lays itself out. Free: nodes stay where they were dragged; the places are kept
// with the dialogue, so switching back and forth keeps them.
type Mode = "strict" | "free";
type Reorder = { id: string; parent: string; from: number; to: number; x: number };
const LIFT = 10; // how far a dragged branch rises above the tree
const GLIDE_MS = 200;

// Positions that glide to their targets (siblings making room for a dragged branch). Nodes in skip follow at once.
function useGlide(targets: Map<string, { x: number; y: number }>, skip: Set<string>, on: boolean) {
  const current = useRef(targets);
  const [shown, setShown] = useState(targets);
  useEffect(() => {
    if (!on) { current.current = targets; setShown(targets); return; }
    const from = new Map(current.current);
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / GLIDE_MS);
      const ease = 1 - (1 - k) ** 3;
      const next = new Map<string, { x: number; y: number }>();
      for (const [id, to] of targets) {
        const f = from.get(id);
        next.set(id, skip.has(id) || !f ? to : { x: f.x + (to.x - f.x) * ease, y: f.y + (to.y - f.y) * ease });
      }
      current.current = next;
      setShown(next);
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [targets, skip, on]);
  return on ? shown : targets;
}
const SNAP_GRID = 12; // half the background dot spacing
const SNAP_ALIGN = 16; // how close a node's middle must come to a linked node's middle to line up with it
const NO_POSITIONS: Positions = {};

function GraphInner({ p, doc, onChange, onPositions, problems, highlight = null }: GraphProps) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem("lc-graph-mode") === "free" ? "free" : "strict"));
  const setMode = (m: Mode) => {
    localStorage.setItem("lc-graph-mode", m);
    setModeState(m);
  };
  const free = mode === "free";
  const freeRef = useRef(free);
  freeRef.current = free;
  const [drag, setDrag] = useState<Positions>({});
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const saved = doc.positions ?? NO_POSITIONS;
  const [sizes, setSizes] = useState(() => new Map(sizeCache));
  const events = useRef(doc.events);
  events.current = doc.events;
  const change = useCallback((fn: (e: EventNode[]) => EventNode[]) => onChange(fn(events.current)), [onChange]);
  // Several nodes can be selected: Shift or Ctrl click adds one, Shift drag on the canvas draws a box.
  const [selection, setSelection] = useState<string[]>([]);
  const selectedId = selection.length === 1 ? selection[0] : null;
  const setSelectedId = useCallback((id: string | null) => setSelection(id ? [id] : []), []);
  const selectGraphNode = useStore((state) => state.selectGraphNode);
  useEffect(() => {
    selectGraphNode("npc/" + doc.id, selectedId);
  }, [doc.id, selectGraphNode, selectedId]);
  const base = useMemo(() => layout(doc.events, sizes), [doc.events, sizes]);
  // Automatic layout: a branch with its whole subtree is lifted and dragged sideways; the tree is laid out
  // with the branch already at its new place, so the siblings make room while dragging.
  const [reorder, setReorder] = useState<Reorder | null>(null);
  const reorderRef = useRef(reorder);
  reorderRef.current = reorder;
  const rFrom = reorder?.from, rTo = reorder?.to, rParent = reorder?.parent;
  const laid = useMemo(
    () => (rParent !== undefined && rFrom !== rTo ? layout(moveChildTo(doc.events, rParent, rFrom!, rTo!), sizes) : base),
    [base, doc.events, sizes, rParent, rFrom, rTo],
  );
  const lifted = useMemo(() => {
    const set = new Set<string>();
    if (!reorder) return set;
    const kids = new Map<string, string[]>();
    for (const e of laid.edges) kids.set(e.source, [...(kids.get(e.source) ?? []), e.target]);
    const walk = (id: string) => { set.add(id); for (const k of kids.get(id) ?? []) walk(k); };
    walk(reorder.id);
    return set;
  }, [laid.edges, reorder?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const targets = useMemo(() => {
    const at = new Map(laid.nodes.map((n) => [n.id, n.position]));
    if (!reorder) return at;
    const me = at.get(reorder.id);
    const dx = me ? reorder.x - me.x : 0;
    for (const id of lifted) { const q = at.get(id)!; at.set(id, { x: q.x + dx, y: q.y - LIFT }); }
    return at;
  }, [laid.nodes, reorder, lifted]);
  const [settling, setSettling] = useState(false);
  const shown = useGlide(targets, lifted, !free && (!!reorder || settling));
  // Nodes are controlled: measured sizes and selection are kept here.
  const nodes = useMemo(
    () => laid.nodes.map((n) => ({
      ...n,
      position: free ? (drag[n.id] ?? saved[n.id] ?? n.position) : (shown.get(n.id) ?? n.position),
      // Automatic layout: a branch is dragged sideways among its siblings to change the order.
      draggable: free || (n.type !== "start" && n.data.siblings > 1),
      selected: selection.includes(n.id),
      measured: sizes.get(n.id),
      className: lifted.has(n.id) ? "graph-lifted" : undefined,
      zIndex: lifted.has(n.id) ? 1000 : undefined,
    })),
    [laid.nodes, selection, sizes, free, drag, saved, shown, lifted],
  );
  const edges = laid.edges;
  // Nodes read the project only for names, tiles and flags: dialogue edits keep the same object,
  // so typing in one node does not re-render every node of the graph.
  const lite = useMemo<Project>(() => ({ ...p, npcs: {} }), [p.characters, p.concepts, p.tiles, p.flags, p.meta]); // eslint-disable-line react-hooks/exhaustive-deps
  // Free layout: blocks that were never moved stand where the tree put them. Before the order changes their
  // places are pinned, so nothing jumps: only the numbers on the lines change.
  const reorderBranches = useCallback((parent: string, from: number, to: number) => {
    if (from === to) return;
    if (freeRef.current) {
      const pinned = Object.fromEntries(nodesRef.current.map((n) => [n.id, positionsRef.current[n.id] ?? n.position]));
      onPositions(pinned);
    }
    change((ev) => moveChildTo(ev, parent, from, to));
  }, [change, onPositions]);
  const multi = selection.length > 1;
  // Esc clears a multiple selection (not while typing in a field).
  useEffect(() => {
    if (!multi) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && !t.closest("input, textarea, [contenteditable=true]")) setSelection([]);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [multi]);
  const ctx = useMemo<Ctx>(() => ({ p: lite, npc: doc.id, problems, change, highlight, multi, free, reorder: reorderBranches }), [lite, doc.id, problems, change, highlight, multi, free, reorderBranches]);
  const flow = useReactFlow();
  const dark = isDark(useSettings((s) => s.theme));

  const positionsRef = useRef(saved);
  positionsRef.current = saved;
  // Snapping while a node is dragged: its middle lines up with a linked node (parent or child) when close,
  // so the connection becomes straight; otherwise it sits on the half-step of the background grid.
  const baseRef = useRef(base);
  baseRef.current = base;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const snap = useCallback((id: string, pos: { x: number; y: number }) => {
    const all = nodesRef.current;
    const size = (n?: (typeof all)[number]) => (n ? sizes.get(n.id) ?? estimate(n.data.node) : { width: 0, height: 0 });
    const me = all.find((n) => n.id === id);
    const w = size(me).width;
    const linked = laid.edges.flatMap((e) => (e.source === id ? [e.target] : e.target === id ? [e.source] : []));
    let best: number | null = null;
    for (const other of linked) {
      const n = all.find((x) => x.id === other);
      if (!n) continue;
      const x = n.position.x + size(n).width / 2 - w / 2;
      if (Math.abs(x - pos.x) <= SNAP_ALIGN && (best === null || Math.abs(x - pos.x) < Math.abs(best - pos.x))) best = x;
    }
    return { x: best ?? Math.round(pos.x / SNAP_GRID) * SNAP_GRID, y: Math.round(pos.y / SNAP_GRID) * SNAP_GRID };
  }, [laid.edges, sizes]);
  const onNodesChange = useCallback((changes: NodeChangeset<Flow>) => {
    const moved = changes.getByType("position");
    if (moved.length && !freeRef.current) {
      // Automatic layout: only one branch moves, sideways; on drop it takes the place among its siblings.
      const c = moved[0];
      // Places are compared in the layout before the drag, so the target does not flicker while siblings move.
      const me = baseRef.current.nodes.find((n) => n.id === c.id);
      if (me && moved.length === 1) {
        if (c.position) {
          const x = c.position.x + (sizes.get(c.id)?.width ?? 0) / 2;
          const others = baseRef.current.nodes.filter((n) => n.id !== c.id && n.data.parent === me.data.parent);
          const to = others.filter((n) => n.position.x + (sizes.get(n.id)?.width ?? 0) / 2 < x).length;
          setReorder({ id: c.id, parent: me.data.parent, from: me.data.index, to, x: c.position.x });
        }
        if (c.dragging === false) {
          const r = reorderRef.current;
          if (r && r.to !== r.from) change((e) => moveChildTo(e, r.parent, r.from, r.to));
          setReorder(null);
          // The dropped subtree glides into its slot.
          setSettling(true);
          setTimeout(() => setSettling(false), GLIDE_MS + 40);
        }
      }
    } else if (moved.length) {
      const live = moved.filter((c) => c.position).map((c) => ({ ...c, position: snap(c.id, c.position!) }));
      if (live.length) setDrag((old) => ({ ...old, ...Object.fromEntries(live.map((c) => [c.id, c.position!])) }));
      if (moved.some((c) => c.dragging === false)) {
        // Drop: the dragged places are written to the dialogue (one undo step).
        const done = { ...dragRef.current, ...Object.fromEntries(live.map((c) => [c.id, c.position!])) };
        onPositions({ ...positionsRef.current, ...done });
        setDrag({});
      }
    }
    const picked = changes.getByType("select");
    if (picked.length) setSelection((old) => {
      const next = new Set(old);
      for (const c of picked) if (c.selected) next.add(c.id); else next.delete(c.id);
      return [...next];
    });
    const dims = changes.getByType("dimensions").filter((c) => c.dimensions);
    if (!dims.length) return;
    setSizes((old) => {
      let next: Map<string, { width: number; height: number }> | null = null;
      for (const c of dims) {
        if (!c.dimensions) continue;
        const prev = old.get(c.id);
        if (prev && Math.abs(prev.width - c.dimensions.width) < 1 && Math.abs(prev.height - c.dimensions.height) < 1) continue;
        next ??= new Map(old);
        next.set(c.id, c.dimensions);
        sizeCache.set(c.id, c.dimensions);
      }
      return next ?? old;
    });
  }, [onPositions, snap, change, sizes]);

  useEffect(() => {
    if (!highlight) return;
    const n = nodes.find((x) => x.id === highlight);
    const s = sizes.get(highlight) ?? estimate(n?.data.node);
    if (n) flow.setCenter(n.position.x + s.width / 2, n.position.y + s.height / 2, { zoom: Math.max(flow.getZoom(), 0.9), duration: 400 });
    // The node is simply selected, so clicking elsewhere clears it like any selection.
    if (n) setSelectedId(highlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight]);

  return (
    <GraphCtx.Provider value={ctx}>
      <ZoomScale>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        nodesDraggable
        nodeDragThreshold={4}
        multiSelectionKeyCode={["Shift", "Control", "Meta"]}
        selectionKeyCode="Shift"
        selectionMode={SelectionMode.Partial}
        nodesConnectable={false}
        edgesFocusable={false}
        elementsSelectable
        elevateEdgesOnSelect={false}
        defaultEdgeOptions={{ selectable: false, zIndex: 0 }}
        minZoom={0.1}
        maxZoom={3}
        defaultViewport={{ x: 32, y: 64, zoom: 0.9 }}
        zoomOnScroll
        panOnDrag
        zoomOnDoubleClick={false}
        selectionOnDrag={false}
        forceColorMode={dark ? "dark" : "light"}
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        className="bg-[var(--canvas)]"
      >
        <Background gap={24} size={1.2} color="var(--graph-dots)" />
        <Controls showInteractive={false} position="bottom-right" />
        <Panel position="top-left" className="!m-3 flex items-center gap-1.5">
          {/* Layout modes named as in Maya (Automatic / Freeform Layout) and Figma (Auto layout / Freeform). */}
          <div role="radiogroup" aria-label="Раскладка узлов" className="flex h-8 items-center rounded-lg border bg-background p-0.5 shadow-sm">
            {([
              ["strict", "Авто", "Автоматическая раскладка: граф сам выстраивается деревом"],
              ["free", "Свободно", "Свободная раскладка: узлы перетаскиваются руками, цепляются за сетку и встают ровно под связанный узел; места сохраняются"],
            ] as const).map(([m, label, hint]) => (
              <button key={m} role="radio" aria-checked={mode === m} title={hint} onClick={() => setMode(m)}
                className={cn("h-full rounded-md px-2.5 text-xs font-medium transition-colors", mode === m ? "bg-stone-100 text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-800")}>
                {label}
              </button>
            ))}
          </div>
          {multi && (
            <div className="flex h-8 items-center gap-1 rounded-lg border bg-background pl-2.5 pr-0.5 text-xs shadow-sm">
              <span className="text-muted-foreground">Выбрано: {selection.length}</span>
              <Button variant="ghost" size="icon-sm" className="hover:text-destructive" aria-label="Удалить выбранные" title="Удалить выбранные"
                onClick={() => { const ids = selection.filter((id) => id !== ROOT); setSelection([]); change((e) => ids.reduce(removeNode, e)); }}><Trash2 /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Снять выделение" title="Снять выделение (Esc)" onClick={() => setSelection([])}><X /></Button>
            </div>
          )}
          {free && Object.keys(saved).length > 0 && (
            <Button size="sm" variant="outline" className="shadow-sm" onClick={() => onPositions({})} title="Сбросить свободную раскладку: все узлы вернутся на места дерева">Сбросить</Button>
          )}
        </Panel>
      </ReactFlow>
      </ZoomScale>
    </GraphCtx.Provider>
  );
}

// --- nodes ------------------------------------------------------------------------

function AddMenu({ parent, event }: { parent: string; event?: boolean }) {
  const { change } = useContext(GraphCtx);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="nodrag absolute -bottom-3 left-1/2 z-10 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border bg-background text-stone-500 shadow-sm transition-colors hover:border-stone-400 hover:text-stone-900" aria-label="Добавить">
          <Plus className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-44">
        {event ? (
          EVENTS.map((e) => (
            <DropdownMenuItem key={e} onSelect={() => change((ev) => [...ev, newEvent(e)])}>{EVENT_LABEL[e]}</DropdownMenuItem>
          ))
        ) : (
          <>
            <DropdownMenuItem onSelect={() => change((ev) => addChild(ev, parent, newCond()))}><GitBranch /> Условие</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => change((ev) => addChild(ev, parent, { ...newLines(), lines: [{ id: uid(), speaker: "", text: "", tr: {} }] }))}><MessageSquare /> Реплики</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Toolbar({ data, wrap }: { data: NodeData; wrap?: boolean }) {
  const { change, free } = useContext(GraphCtx);
  const zoom = useContext(PopupScale);
  const id = data.node!.id;
  return (
    // The toolbar box is placed by xyflow; only its content is zoomed, so it stays above the node at any zoom.
    <NodeToolbar position={Position.Top} offset={8 * zoom}>
      <div style={{ zoom }} className="flex gap-0.5 rounded-lg border bg-background p-0.5 shadow-sm">
      {data.siblings > 1 && !free && (
        <>
          <Button variant="ghost" size="icon-sm" disabled={data.index === 0} onClick={() => change((e) => moveChild(e, data.parent, data.index, -1))} aria-label="Левее"><ArrowLeft /></Button>
          <Button variant="ghost" size="icon-sm" disabled={data.index === data.siblings - 1} onClick={() => change((e) => moveChild(e, data.parent, data.index, 1))} aria-label="Правее"><ArrowRight /></Button>
        </>
      )}
      {wrap && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={() => change((e) => wrapNode(e, id, newCond()))} aria-label="Условие сверху"><SplitSquareVertical /></Button>
          </TooltipTrigger>
          <TooltipContent>Условие сверху</TooltipContent>
        </Tooltip>
      )}
      <Button variant="ghost" size="icon-sm" className="hover:text-destructive" onClick={() => change((e) => removeNode(e, id))} aria-label="Удалить"><Trash2 /></Button>
      </div>
    </NodeToolbar>
  );
}

function Shell({ id, className, children, selected }: { id: string; className?: string; children: React.ReactNode; selected?: boolean }) {
  const { problems, change } = useContext(GraphCtx);
  const list = problems[id] ?? [];
  const menu = (e: React.MouseEvent) =>
    openMenu(e, [
      { label: "Добавить условие ниже", icon: <GitBranch />, onSelect: () => change((ev) => addChild(ev, id, newCond())) },
      { label: "Добавить реплики ниже", icon: <MessageSquare />, onSelect: () => change((ev) => addChild(ev, id, { ...newLines(), lines: [{ id: uid(), speaker: "", text: "", tr: {} }] })) },
      { label: "Обернуть в условие", icon: <SplitSquareVertical />, onSelect: () => change((ev) => wrapNode(ev, id, newCond())) },
      { label: "Удалить", icon: <Trash2 />, danger: true, onSelect: () => change((ev) => removeNode(ev, id)) },
    ]);
  return (
    <div onContextMenu={menu} className={cn("relative rounded-xl border bg-card shadow-sm transition-shadow", list.length && "border-red-400/70 ring-2 ring-red-400/20 dark:border-red-400/40 dark:ring-red-400/10", className, selected && !list.length && "border-sky-500 ring-[3px] ring-sky-500/25 shadow-md dark:border-sky-400 dark:ring-sky-400/20", selected && list.length && "shadow-md ring-[3px] ring-red-400/40")}>
      <Handle type="target" position={Position.Top} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-stone-400" isConnectable={false} />
      {children}
      {list.length > 0 && (
        <div className="rounded-b-xl border-t border-red-200 bg-red-50 px-3 pt-1.5 pb-5 text-[11px] leading-snug text-red-700 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-300">
          {list.map((m, i) => <div key={i}>{m}</div>)}
        </div>
      )}
      <Handle type="source" position={Position.Bottom} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-stone-400" isConnectable={false} />
    </div>
  );
}

const StartView = memo(function StartView() {
  return (
    <div className="relative flex h-10 w-[140px] items-center justify-center gap-2 rounded-full border-2 border-emerald-600 bg-emerald-50 text-sm font-semibold text-emerald-700 shadow-sm dark:border-emerald-400/40 dark:bg-emerald-400/10 dark:text-emerald-300">
      <span className="size-2 rounded-full bg-emerald-600" /> Старт
      <Handle type="source" position={Position.Bottom} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-stone-400" isConnectable={false} />
      <AddMenu parent={ROOT} event />
    </div>
  );
});

const EventView = memo(function EventView({ data, selected }: NodeProps<Flow>) {
  const { multi } = useContext(GraphCtx);
  const { change } = useContext(GraphCtx);
  const n = data.node as EventNode;
  const set = (fn: (x: EventNode) => EventNode) => change((e) => updateNode<EventNode>(e, n.id, fn));
  return (
    <Shell id={n.id} selected={selected} className="w-[280px] border-indigo-200 dark:border-indigo-300/25">
      {selected && !multi && <Toolbar data={data} />}
      <div className="rounded-t-xl bg-indigo-50 px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-indigo-500 dark:bg-indigo-300/10 dark:text-indigo-300">Событие</div>
      <div className="space-y-1.5 px-2 pt-1.5 pb-4">
        <Select value={n.event} onValueChange={(v) => set((x) => ({ ...x, event: v as DialogueEvent, tile: TILE_EVENTS.includes(v as DialogueEvent) ? x.tile : "" }))}>
          <SelectTrigger size="sm" className="nodrag w-full border-transparent font-medium shadow-none hover:border-input"><SelectValue /></SelectTrigger>
          <SelectContent>
            {EVENTS.map((e) => <SelectItem key={e} value={e}>{EVENT_LABEL[e]}</SelectItem>)}
          </SelectContent>
        </Select>
        {TILE_EVENTS.includes(n.event) && (
          <div className="flex items-center gap-1">
            <TileSelect className="nodrag mr-auto" value={n.tile} placeholder="Любая фишка" onChange={(tile) => set((x) => ({ ...x, tile }))} />
            {n.tile && <Button variant="ghost" size="icon-sm" className="nodrag" onClick={() => set((x) => ({ ...x, tile: "" }))} aria-label="Любая фишка"><X /></Button>}
          </div>
        )}
      </div>
      <AddMenu parent={n.id} />
    </Shell>
  );
});

const CondView = memo(function CondView({ data, selected }: NodeProps<Flow>) {
  const { multi } = useContext(GraphCtx);
  const { p, change } = useContext(GraphCtx);
  const n = data.node as CondNode;
  return (
    <Shell id={n.id} selected={selected} className="w-[300px] border-amber-200 dark:border-amber-300/20">
      {selected && !multi && <Toolbar data={data} wrap />}
      <div className="flex items-center gap-2 px-2 pt-2 pb-4">
        <span className="shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200 ring-inset dark:bg-[oklch(0.32_0.06_75)] dark:text-[oklch(0.88_0.12_80)] dark:ring-[oklch(0.45_0.08_75)]">если</span>
        <ConditionInput p={p} value={n.condition} className="flex-1" onChange={(condition) => change((e) => updateNode<CondNode>(e, n.id, (x) => ({ ...x, condition })))} />
      </div>
      <AddMenu parent={n.id} />
    </Shell>
  );
});

const GAP = 8; // space-y-2 between lines

const REPEATS: { value: Repeat; label: string }[] = [
  { value: "Always", label: "Всегда" },
  { value: "OncePerCycle", label: "Раз за цикл" },
  { value: "Once", label: "Один раз" },
];

const LinesView = memo(function LinesView({ data, selected }: NodeProps<Flow>) {
  const { multi } = useContext(GraphCtx);
  const { p, npc, change } = useContext(GraphCtx);
  const n = data.node as LinesNode;
  const set = (fn: (x: LinesNode) => LinesNode) => change((e) => updateNode<LinesNode>(e, n.id, fn));
  const speakers = sorted(p.characters).filter((c) => c.id === npc || c.id === PLAYER).concat(sorted(p.characters).filter((c) => c.id !== npc && c.id !== PLAYER));
  const langs = languagesOf(p);
  // Reordering lines by the grip: the picked line follows the pointer, the others slide aside (as in the side lists).
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const start = useRef({ y: 0, scale: 1 });
  type LineDrag = { from: number; to: number; dy: number; heights: number[]; settling: boolean };
  const [drag, setDragState] = useState<LineDrag | null>(null);
  // Handlers read the ref: a quick flick can send move and up before React re-renders.
  const dragRef = useRef<LineDrag | null>(null);
  const setDrag = (d: LineDrag | null) => { dragRef.current = d; setDragState(d); };
  const targetOf = (from: number, dy: number, heights: number[]) => {
    let to = from, moved = dy;
    while (moved > 0 && to < heights.length - 1 && moved > heights[to + 1] / 2) { moved -= heights[to + 1]; to++; }
    while (moved < 0 && to > 0 && -moved > heights[to - 1] / 2) { moved += heights[to - 1]; to--; }
    return to;
  };
  const between = (h: number[], a: number, b: number) => h.slice(a, b).reduce((x, y) => x + y, 0);
  const slotOffset = (d: NonNullable<typeof drag>) => (d.to > d.from ? between(d.heights, d.from + 1, d.to + 1) : -between(d.heights, d.to, d.from));
  const shift = (i: number, d: NonNullable<typeof drag>) => {
    const h = d.heights[d.from];
    if (d.from < d.to && i > d.from && i <= d.to) return -h;
    if (d.to < d.from && i >= d.to && i < d.from) return h;
    return 0;
  };
  return (
    <Shell id={n.id} selected={selected} className="w-[340px]">
      {selected && !multi && <Toolbar data={data} wrap />}
      <div className="flex items-center justify-between gap-3 px-3 pt-3 pb-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Реплики</span>
        <div role="radiogroup" className="nodrag flex rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200">
          {REPEATS.map((r) => (
            <button
              key={r.value}
              role="radio"
              aria-checked={n.repeat === r.value}
              onClick={() => set((x) => ({ ...x, repeat: r.value as Repeat }))}
              className={cn(
                "h-6 rounded-md px-2.5 text-xs font-medium transition-colors",
                n.repeat === r.value ? "bg-background text-foreground shadow-sm ring-1 ring-stone-300" : "text-stone-500 hover:text-stone-800",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-2 px-3 pt-2 pb-3">
        {n.lines.map((l, i) => {
          const picked = drag?.from === i;
          const y = drag ? (picked ? (drag.settling ? slotOffset(drag) : drag.dy) : shift(i, drag)) : 0;
          return (
          <div key={l.id} ref={(el) => { rows.current[i] = el; }} className={cn("relative", picked && "z-20")}
            style={{ transform: y ? `translateY(${y}px)` : undefined, transition: picked && !drag?.settling ? "none" : drag ? "transform 180ms cubic-bezier(.2,.8,.2,1)" : "none" }}>
          <div className={cn("group/line relative space-y-1 rounded-lg bg-stone-50 px-2.5 py-2 transition-[transform,box-shadow] duration-200",
            picked && !drag?.settling && "-rotate-[1.5deg] scale-[1.03] shadow-xl ring-1 ring-sky-400/40")}>
            <div className="flex items-center gap-1">
              {n.lines.length > 1 && (
                // Grip: drag the line up or down inside the block.
                <span
                  className="nodrag -ml-1 flex h-6 w-3.5 shrink-0 cursor-grab touch-none items-center justify-center text-stone-300 opacity-0 transition-opacity group-hover/line:opacity-100 active:cursor-grabbing"
                  title="Перетащите, чтобы поменять порядок"
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const box = rows.current[i]!;
                    start.current = { y: e.clientY, scale: box.getBoundingClientRect().height / (box.offsetHeight || 1) };
                    setDrag({ from: i, to: i, dy: 0, heights: rows.current.slice(0, n.lines.length).map((r) => (r?.offsetHeight ?? 0) + GAP), settling: false });
                  }}
                  onPointerMove={(e) => {
                    const d = dragRef.current;
                    if (!d || d.settling) return;
                    const dy = (e.clientY - start.current.y) / start.current.scale;
                    setDrag({ ...d, dy, to: targetOf(d.from, dy, d.heights) });
                  }}
                  onPointerUp={(e) => {
                    let d = dragRef.current;
                    if (!d || d.settling) return;
                    const dy = (e.clientY - start.current.y) / start.current.scale;
                    d = { ...d, dy, to: targetOf(d.from, dy, d.heights) };
                    setDrag({ ...d, settling: true });
                    setTimeout(() => {
                      if (d.to !== d.from) set((x) => { const lines = [...x.lines]; const [m] = lines.splice(d.from, 1); lines.splice(d.to, 0, m); return { ...x, lines }; });
                      setDrag(null);
                    }, 180);
                  }}
                >
                  <GripVertical className="size-3.5" />
                </span>
              )}
              <Select value={l.speaker || "_"} onValueChange={(v) => set((x) => ({ ...x, lines: x.lines.map((y) => (y.id === l.id ? { ...y, speaker: v === "_" ? "" : v } : y)) }))}>
                <SelectTrigger size="sm" className="nodrag h-6 border-transparent px-1 shadow-none hover:border-input [&>svg]:hidden">
                  <SelectValue>{<Speaker id={l.speaker} />}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {speakers.map((c) => <SelectItem key={c.id} value={c.id}><Speaker id={c.id} /></SelectItem>)}
                  <SelectItem value="_"><Speaker id="" /></SelectItem>
                </SelectContent>
              </Select>
              <div className="ml-auto flex opacity-0 transition-opacity group-hover/line:opacity-100">
                {n.lines.length > 1 && (
                  <>
                    <Button variant="ghost" size="icon-sm" className="nodrag size-5" aria-label="Выше" title="Выше" disabled={i === 0}
                      onClick={() => set((x) => { const lines = [...x.lines]; [lines[i - 1], lines[i]] = [lines[i], lines[i - 1]]; return { ...x, lines }; })}>
                      <ArrowUp />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className="nodrag size-5" aria-label="Ниже" title="Ниже" disabled={i === n.lines.length - 1}
                      onClick={() => set((x) => { const lines = [...x.lines]; [lines[i + 1], lines[i]] = [lines[i], lines[i + 1]]; return { ...x, lines }; })}>
                      <ArrowDown />
                    </Button>
                  </>
                )}
                <Button variant="ghost" size="icon-sm" className="nodrag size-5 hover:text-destructive" aria-label="Удалить реплику"
                  onClick={() => set((x) => ({ ...x, lines: x.lines.filter((y) => y.id !== l.id) }))}>
                  <X />
                </Button>
              </div>
            </div>
            <AutoText field={"line-" + l.id} value={l.text} placeholder="Текст" className={cn("text-[13px] leading-snug", !l.speaker && "italic text-stone-600")}
              onChange={(text) => set((x) => ({ ...x, lines: x.lines.map((y) => (y.id === l.id ? { ...y, text } : y)) }))} />
            <Translations line={l} langs={langs} onChange={(tr) => set((x) => ({ ...x, lines: x.lines.map((y) => (y.id === l.id ? { ...y, tr } : y)) }))} />
          </div>
          </div>
          );
        })}
        <button
          className="nodrag flex w-full items-center justify-center gap-1 rounded-md py-1 text-xs text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
          onClick={() => set((x) => {
            const last = x.lines[x.lines.length - 1];
            const speaker = !last ? npc : last.speaker === npc ? PLAYER : npc;
            return { ...x, lines: [...x.lines, { id: uid(), speaker, text: "", tr: {} }] };
          })}
        >
          <Plus className="size-3" /> реплика
        </button>
      </div>
      <div className="h-2" />
      <AddMenu parent={n.id} />
    </Shell>
  );
});

// Translations sit under the line as language tags: filled ones are solid, missing ones dashed.
// A tag opens that language for editing; several can be open at once.
function Translations({ line, langs, onChange }: { line: Line; langs: string[]; onChange: (tr: Record<string, string>) => void }) {
  return (
    <TranslationFields languages={langs} value={(lang) => line.tr[lang] ?? ""}>
      {(lang) => <AutoText field={"line-" + line.id + "-" + lang} value={line.tr[lang] ?? ""} placeholder={LANGUAGE_NAME[lang] ?? lang} className="text-xs text-stone-600"
        onChange={(text) => onChange({ ...line.tr, [lang]: text })} />}
    </TranslationFields>
  );
}

// The field keeps its own text while focused: the graph re-renders a moment after each change,
// and taking the value back from it then would move the caret to the end.
function AutoText({ field, value, onChange, placeholder, className }: { field: string; value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  const sent = useRef<string[]>([]);
  // Letters show at once; the project (and the graph layout) updates after a short pause.
  const commit = useDeferredCommit<string>((v) => {
    sent.current.push(v);
    onChange(v);
  });
  useEffect(() => {
    // Our own edits come back late (and maybe several at once): skip them; anything else (undo, another user) is taken.
    const i = sent.current.indexOf(value);
    if (i >= 0) sent.current = sent.current.slice(i + 1);
    else {
      sent.current = [];
      setText(value);
    }
  }, [value]);
  // Undo right after typing: the typed text and its undo land in one render, so value looks unchanged.
  const rev = useStore((s) => s.rev);
  useEffect(() => {
    sent.current = [];
    setText(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);
  useEffect(() => {
    const el = ref.current!;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  return (
    <textarea
      data-editor-field={field}
      ref={ref}
      rows={1}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        commit.schedule(e.target.value);
      }}
      onBlur={commit.flush}
      onKeyDown={(e) => e.stopPropagation()}
      className={cn("nodrag nopan nowheel block w-full cursor-text resize-none overflow-hidden bg-transparent px-1 outline-none select-text placeholder:text-stone-400", className)}
    />
  );
}

// Menus, lists and hints opened from nodes are drawn at the graph's zoom (popup-scale.ts).
// Only open popups read it, so zooming does not re-render the nodes.
function ZoomScale({ children }: { children: React.ReactNode }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  // Hints of code fields read the zoom from a CSS variable, so an open hint follows zooming at once.
  useEffect(() => {
    document.documentElement.style.setProperty("--graph-zoom", String(zoom));
  }, [zoom]);
  return (
    <InGraph.Provider value={true}>
      <PopupScale.Provider value={zoom}>{children}</PopupScale.Provider>
    </InGraph.Provider>
  );
}

const nodeTypes = { start: StartView, event: EventView, cond: CondView, lines: LinesView };

// --- edges ------------------------------------------------------------------------

function BranchEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<FlowEdge<EdgeData>>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10, offset: 16 });
  const d = data!;
  const showLabel = d.label !== "" && d.parent !== ROOT;
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: d.pool ? "var(--color-violet-400, #a78bfa)" : "var(--color-stone-400)", strokeWidth: 1.5 }} />
      {(showLabel || (d.parent !== ROOT && d.siblings > 1)) && (
        <EdgeLabelRenderer>
          <div className="nodrag nopan pointer-events-auto absolute" style={{ transform: `translate(-50%, -50%) translate(${targetX}px, ${targetY - 18}px)` }}>
            <EdgeMenu d={d} />
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function EdgeMenu({ d }: { d: EdgeData }) {
  const { change } = useContext(GraphCtx);
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const run = (fn: (ev: EventNode[]) => EventNode[]) => {
    change(fn);
    setOpen(false);
  };
  // The graph canvas swallows clicks, so the popover would stay: any press outside it closes it.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!content.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [open]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button ref={trigger} className={cn(
          "flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 text-[11px] font-semibold shadow-sm transition-colors",
          d.pool ? "border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100" : "border-stone-300 bg-background text-stone-500 hover:bg-stone-100",
        )}>
          {d.label}
        </button>
      </PopoverTrigger>
      <PopoverContent ref={content} className={cn("space-y-2.5 p-3", d.pool ? "w-80" : "w-72")} align="center">
        {d.pool && d.branches ? (
          <>
            {open && <Chances d={d} branches={d.branches} />}
            <div className="flex gap-1.5">
              <Button variant="outline" size="sm" className="flex-1" onClick={() => run((ev) => setPool(ev, d.parent, true))}>Поровну</Button>
              <Button variant="outline" size="sm" className="flex-1" onClick={() => run((ev) => setPool(ev, d.parent, false))}>По порядку</Button>
            </div>
          </>
        ) : (
          <>
            {open && d.branches && <BranchOrder d={d} branches={d.branches} />}
            <Button variant="outline" size="sm" className="w-full" onClick={() => run((ev) => setPool(ev, d.parent, true))}><Percent /> Шансы поровну</Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

// Order of the branches of one fork, by dragging rows: works in both layouts (in the free one the blocks
// stay where they are, only their numbers change).
function BranchOrder({ d, branches }: { d: EdgeData; branches: Branch[] }) {
  const { reorder } = useContext(GraphCtx);
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; y0: number } | null>(null);
  const order = branches.map((_, i) => i);
  if (drag) { order.splice(drag.from, 1); order.splice(drag.to, 0, drag.from); }
  const rowHeight = () => (list.current?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 28;
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium">Порядок веток</div>
      <div ref={list} className="space-y-0.5">
        {order.map((i, place) => (
          <div key={i}
            onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, to: i, dy: 0, y0: e.clientY }); }}
            onPointerMove={(e) => {
              if (!drag) return;
              const dy = e.clientY - drag.y0;
              const to = Math.max(0, Math.min(branches.length - 1, drag.from + Math.round(dy / rowHeight())));
              setDrag({ ...drag, dy, to });
            }}
            onPointerUp={() => {
              if (drag && drag.to !== drag.from) reorder(d.parent, drag.from, drag.to);
              setDrag(null);
            }}
            style={drag?.from === i ? { transform: `translateY(${drag.dy - (drag.to - drag.from) * rowHeight()}px)` } : undefined}
            className={cn("flex cursor-grab touch-none items-center gap-2 rounded-md border border-transparent px-1.5 py-1 text-xs transition-colors select-none hover:bg-[var(--hover)]",
              i === d.index && "bg-sky-50 dark:bg-sky-400/10",
              drag?.from === i && "relative z-10 cursor-grabbing border-border bg-background shadow-md")}>
            <GripVertical className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="w-3 shrink-0 text-center font-semibold tabular-nums text-muted-foreground">{place + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={branches[i].name}>{branches[i].name}</span>
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">Тяните строку вверх или вниз. Играет первая подходящая ветка.</p>
    </div>
  );
}

const SEGMENT = ["bg-violet-500", "bg-violet-300", "bg-violet-400", "bg-violet-200"];

// All branches of a pool at once. A bar with handles between the shares (dragging one moves only its two neighbours)
// and a number per branch. Branches set in this window keep their value (lock); the others share what is left.
function Chances({ d, branches }: { d: EdgeData; branches: Branch[] }) {
  const { change } = useContext(GraphCtx);
  const [vals, setVals] = useState(() => branches.map((b) => b.chance));
  const base = useRef(vals); // values before the current drag or typing
  const [locked, setLocked] = useState<Set<number>>(() => new Set());
  const bar = useRef<HTMLDivElement>(null);
  const handle = useRef<number | null>(null);

  const commit = (next: number[], lock: number[]) => {
    base.current = next;
    setVals(next);
    setLocked((l) => new Set([...l, ...lock]));
    if (next.some((v, i) => v !== branches[i]?.chance)) change((ev) => setChances(ev, d.parent, next));
  };
  // Handle j sits between branch j and j + 1: the pointer position sets where their shares meet.
  const pair = (j: number, clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const at = ((clientX - r.left) / r.width) * 100;
    const before = base.current.slice(0, j).reduce((a, b) => a + b, 0);
    const both = base.current[j] + base.current[j + 1];
    const a = Math.min(both, Math.max(0, Math.round(at - before)));
    const next = [...base.current];
    next[j] = a;
    next[j + 1] = both - a;
    return next;
  };

  let left = 0;
  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium">Шансы веток</span>
        <span className="text-[11px] text-muted-foreground">всего 100%</span>
      </div>
      <div ref={bar} className="relative flex h-6 overflow-hidden rounded-md border select-none">
        {vals.map((v, i) => (
          <div key={i} className={cn("flex items-center justify-center text-[10px] font-semibold text-white/95", SEGMENT[i % SEGMENT.length], i === d.index && "ring-2 ring-inset ring-violet-800")} style={{ width: `${v}%` }}>
            {v >= 8 ? i + 1 : ""}
          </div>
        ))}
        {vals.slice(0, -1).map((v, j) => {
          left += v;
          return (
            <div
              key={j}
              title="Тяните, чтобы перераспределить между соседними ветками"
              className="absolute inset-y-0 z-10 -ml-1.5 w-3 cursor-ew-resize after:absolute after:inset-y-0.5 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded after:bg-white after:shadow hover:after:w-1"
              style={{ left: `${left}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                handle.current = j;
              }}
              onPointerMove={(e) => { if (handle.current === j) setVals(pair(j, e.clientX)); }}
              onPointerUp={(e) => {
                if (handle.current !== j) return;
                handle.current = null;
                commit(pair(j, e.clientX), [j, j + 1]);
              }}
            />
          );
        })}
      </div>
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {branches.map((b, i) => (
          <div key={i} className={cn("flex items-center gap-2 rounded-md px-1.5 py-1", i === d.index && "bg-violet-50")}>
            <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-sm text-[10px] font-semibold text-white", SEGMENT[i % SEGMENT.length])}>{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-xs" title={b.name}>{b.name}</span>
            <button
              title={locked.has(i) ? "Закреплено: не меняется, когда правите другие. Нажмите, чтобы открепить" : "Нажмите, чтобы закрепить значение"}
              className={cn("shrink-0 rounded p-0.5 transition-colors hover:bg-stone-100", locked.has(i) ? "text-violet-600" : "text-stone-300")}
              onClick={() => setLocked((l) => { const n = new Set(l); if (n.has(i)) n.delete(i); else n.add(i); return n; })}
            >
              {locked.has(i) ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
            </button>
            <DragNumber
              value={vals[i]} min={0} max={100} step={1} pixelsPerStep={3} suffix="%" className="w-16 min-w-16 text-violet-700 hover:border-violet-400 [&>span]:text-inherit" fillClassName="bg-violet-400/30"
              onChange={(v) => setVals(rebalance(base.current, i, v, locked))}
              onDone={(v) => commit(rebalance(base.current, i, v, locked), [i])}
            />
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">Поправленная ветка закрепляется. Разницу забирают или получают незакреплённые, поэтому 50 / 30 / 20 ставится в два шага.</p>
    </div>
  );
}

const edgeTypes = { branch: BranchEdge };
