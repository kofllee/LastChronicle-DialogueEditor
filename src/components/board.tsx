import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, RotateCw, X } from "lucide-react";
import { ConceptIcon } from "@/components/common";
import { DragNumber } from "@/components/drag-number";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Project, Tile } from "@/lib/model";
import { cn } from "@/lib/utils";

// Board text of the game (BoardText): rows separated by '/', '.' free, '#' blocked,
// '1' and '2' the cells of the NPC's first tile (its first and second concept). "" = 10x4 free, first tile in the centre.

type Cell = { x: number; y: number };
export type Start = { a: Cell; b: Cell } | null;

// Same order as the game's TilePlacement.Turns: the second half lies right, down, left, up of the first.
const DIRS: Cell[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

export function parseBoard(text: string) {
  const rows = text.split(/[/\n]/).map((r) => r.trim()).filter(Boolean);
  if (!rows.length) return { cols: 10, rows: 4, cells: Array.from({ length: 4 }, () => Array(10).fill(false) as boolean[]), start: null as Start };
  const cols = Math.max(...rows.map((r) => r.length));
  let a: Cell | null = null, b: Cell | null = null;
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === "1") a = { x, y };
    if (ch === "2") b = { x, y };
  }));
  return {
    cols,
    rows: rows.length,
    cells: rows.map((r) => Array.from({ length: cols }, (_, x) => r[x] === "#")),
    start: (a && b ? { a, b } : null) as Start,
  };
}

const toText = (cells: boolean[][], start: Start) =>
  cells.map((r, y) => r.map((wall, x) =>
    start && start.a.x === x && start.a.y === y ? "1" : start && start.b.x === x && start.b.y === y ? "2" : wall ? "#" : ".").join("")).join("/");

const inside = (cells: boolean[][], c: Cell) => c.y >= 0 && c.y < cells.length && c.x >= 0 && c.x < (cells[0]?.length ?? 0) && !cells[c.y][c.x];
const turnsOf = (s: NonNullable<Start>) => DIRS.findIndex((d) => d.x === s.b.x - s.a.x && d.y === s.b.y - s.a.y);
const at = (a: Cell, turns: number): NonNullable<Start> => ({ a, b: { x: a.x + DIRS[turns].x, y: a.y + DIRS[turns].y } });
const fits = (cells: boolean[][], s: Start) => !!s && inside(cells, s.a) && inside(cells, s.b);

// Where the game puts the first tile when the board does not say: the free place nearest to the centre, lying flat first.
function centre(cells: boolean[][]): Start {
  const rows = cells.length, cols = cells[0]?.length ?? 0;
  let best: Start = null, dist = Infinity;
  for (let t = 0; t < 2; t++)
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const s = at({ x, y }, t);
        if (!fits(cells, s)) continue;
        const dx = x + (t === 0 ? 1 : 0.5) - cols / 2, dy = y + (t === 1 ? 1 : 0.5) - rows / 2;
        if (dx * dx + dy * dy < dist) { best = s; dist = dx * dx + dy * dy; }
      }
  return best;
}

export function BoardEditor({ rowId, value, onChange, p, first }: { rowId: string; value: string; onChange: (v: string) => void; p: Project; first?: Tile }) {
  const [open, setOpen] = useState(false);
  const b = parseBoard(value);
  const shown = b.start ?? centre(b.cells);
  return (
    <div className="space-y-2">
      <SizeControls value={value} onChange={onChange} />
      {/* The preview gets its own well under the sizes; the open button sits inside its corner, away from the row's delete cross. */}
      <div className="group relative flex justify-center rounded-lg border bg-muted/40 px-8 py-2.5">
        <button className="block rounded-md" onClick={() => setOpen(true)} title="Открыть крупно">
          <Grid cells={b.cells} size="0.875rem" start={shown} auto={!b.start} />
        </button>
        <Button variant="ghost" size="icon-xs" className="absolute right-1.5 bottom-1.5 text-muted-foreground opacity-60 group-hover:opacity-100" onClick={() => setOpen(true)} aria-label="Открыть поле крупно" title="Открыть крупно"><Maximize2 /></Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* The dialog hugs the grid: cells as big as the window allows, no empty margins around. */}
        <DialogContent data-editor-row={rowId} data-editor-section="Поле" className="w-fit max-w-[95vw] min-w-[28rem] sm:max-w-[95vw]">
          <DialogHeader>
            <DialogTitle>Поле</DialogTitle>
          </DialogHeader>
          <div className="grid justify-items-center gap-3">
            {/* Zero width so the controls never widen the dialog past the grid. */}
            <div className="flex w-0 min-w-full flex-wrap items-center gap-x-3 gap-y-2">
              <SizeControls value={value} onChange={onChange} />
              <span className="text-xs text-muted-foreground">Клетки: нажмите или проведите, чтобы поставить или убрать стену. Первую фишку NPC тяните как в симуляторе: R или правая кнопка поворачивают, Esc отменяет.</span>
            </div>
            <Grid
              cells={b.cells}
              size={`min(5rem, calc((95vw - 4rem) / ${b.cols}), calc((100vh - 17rem) / ${b.rows}))`}
              start={shown}
              auto={!b.start}
              p={p}
              first={first}
              onChange={(cells) => onChange(toText(cells, b.start && fits(cells, b.start) ? b.start : null))}
              onStart={(s) => onChange(toText(b.cells, s))}
            />
            <div className="flex w-0 min-w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="mr-auto">
                {first ? "Первая фишка: верхняя в «Знает». " : "В «Знает» пока нет фишек. "}
                {b.start ? "Место задано." : "Место не задано: игра ставит её ближе к центру."}
              </span>
              {b.start ? (
                <Button size="xs" variant="outline" onClick={() => onChange(toText(b.cells, null))}><X /> Ставить в центр</Button>
              ) : (
                shown && <Button size="xs" variant="outline" onClick={() => onChange(toText(b.cells, shown))}>Закрепить здесь</Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SizeControls({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const b = parseBoard(value);
  const resize = (cols: number, rows: number) => {
    cols = Math.min(20, Math.max(2, cols));
    rows = Math.min(12, Math.max(1, rows));
    const cells = Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => b.cells[y]?.[x] ?? false));
    onChange(toText(cells, b.start && fits(cells, b.start) ? b.start : null));
  };
  return (
    <span className="flex w-fit items-center gap-1.5">
      <DragNumber label="Ш" value={b.cols} min={2} max={20} onChange={(c) => resize(c, b.rows)} className="w-20" />
      <span className="text-xs text-muted-foreground">×</span>
      <DragNumber label="В" value={b.rows} min={1} max={12} onChange={(r) => resize(b.cols, r)} className="w-20" />
    </span>
  );
}

// Cells; with onChange they are painted by click or drag (the first cell decides wall or free).
// The NPC's first tile lies on top; with onStart it is moved as in the simulator and the game:
// it follows the cursor, R or right click turn it a quarter, the shadow shows where it lands (green fits, red does not), Esc cancels.
type TileDrag = { turns: number; angle: number; x: number; y: number; sx: number; sy: number; active: boolean };

function Grid({ cells, size, start, auto, p, first, onChange, onStart }: {
  cells: boolean[][]; size: string; start: Start; auto: boolean; p?: Project; first?: Tile;
  onChange?: (cells: boolean[][]) => void; onStart?: (s: Start) => void;
}) {
  const paint = useRef<boolean | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<TileDrag | null>(null);
  const [hover, setHover] = useState(false);
  const cols = cells[0]?.length ?? 0, rows = cells.length;

  useEffect(() => {
    const up = () => (paint.current = null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  // Turn around the first cell; if it does not fit, keep turning until it does.
  const rotate = (s: NonNullable<Start>) => {
    for (let k = 1; k <= 4; k++) {
      const next = at(s.a, (turnsOf(s) + k) % 4);
      if (fits(cells, next)) return next;
    }
    return s;
  };

  // Board geometry in pixels: one cell and the gap after it.
  const metrics = () => {
    const r = box.current?.getBoundingClientRect();
    return r ? { r, step: (r.width - 3) / cols } : null;
  };

  // The place under the cursor for this turn: the tile's middle goes to the nearest cell border, as the game's snap.
  const snap = (d: TileDrag): { s: NonNullable<Start>; valid: boolean } | null => {
    const m = metrics();
    if (!m) return null;
    const fx = (d.x - m.r.left) / m.step, fy = (d.y - m.r.top) / m.step;
    if (fx < -0.5 || fy < -0.5 || fx > cols + 0.5 || fy > rows + 0.5) return null;
    const w = d.turns % 2 === 0 ? 2 : 1, h = d.turns % 2 === 0 ? 1 : 2;
    const x0 = Math.min(Math.max(Math.round(fx - w / 2), 0), cols - w);
    const y0 = Math.min(Math.max(Math.round(fy - h / 2), 0), rows - h);
    const s = at({ x: x0 + (d.turns === 2 ? 1 : 0), y: y0 + (d.turns === 3 ? 1 : 0) }, d.turns);
    return { s, valid: fits(cells, s) };
  };
  const shadow = drag?.active ? snap(drag) : null;
  const latest = useRef({ drag, shadow, onStart });
  latest.current = { drag, shadow, onStart };

  useEffect(() => {
    if (!drag) return;
    const turn = () => setDrag((d) => d && d.active ? { ...d, turns: (d.turns + 1) % 4, angle: d.angle + 90 } : d);
    const move = (e: PointerEvent) => setDrag((d) => d && {
      ...d, x: e.clientX, y: e.clientY,
      active: d.active || Math.abs(e.clientX - d.sx) > 4 || Math.abs(e.clientY - d.sy) > 4,
    });
    const up = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const { drag: d, shadow: s, onStart: place } = latest.current;
      setDrag(null);
      if (d?.active && s?.valid) place?.(s.s);
    };
    const down = (e: MouseEvent) => { if (e.button === 2) { e.preventDefault(); turn(); } };
    // Capture on window: Esc cancels the drag and does not reach the dialog, which would close.
    const key = (e: KeyboardEvent) => {
      if (e.code === "KeyR" && !e.repeat) { e.preventDefault(); turn(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDrag(null); }
    };
    const menu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    window.addEventListener("contextmenu", menu);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("contextmenu", menu);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  // R over the tile turns it in place.
  useEffect(() => {
    if (!onStart || drag || !hover || !start) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "KeyR" || e.repeat || (e.target as HTMLElement).closest("input,textarea")) return;
      e.preventDefault();
      onStart(rotate(start));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const set = (x: number, y: number, v: boolean) => {
    if (start && !auto && ((start.a.x === x && start.a.y === y) || (start.b.x === x && start.b.y === y))) return;
    if (cells[y][x] !== v) onChange?.(cells.map((r, yy) => r.map((c, xx) => (xx === x && yy === y ? v : c))));
  };

  const pos = (n: number) => `calc(1px + ${n} * (${size} + 1px))`;
  const span = (n: number) => `calc(${n} * ${size} + ${n - 1}px)`;
  const concept = (id?: string) => (id ? p?.concepts[id] : undefined);
  const named = !!onStart && !!first;

  // One half: icon over name, kept upright (counter-turned by `upright` degrees when the whole tile turns).
  const half = (id: string | undefined, n: number, cell: string, upright = 0) => (
    <span className="pointer-events-none flex flex-col items-center justify-center gap-[0.08em] overflow-hidden transition-[rotate] duration-150 ease-out"
      style={{ width: cell, height: cell, fontSize: `calc(${cell} * 0.17)`, rotate: `${-upright}deg` }}>
      {named ? (
        <>
          <ConceptIcon concept={concept(id)} className="size-[2.6em] rounded-[0.3em]" />
          <span className="max-w-full truncate px-[0.2em] leading-none font-medium text-[var(--tile-fg)]">{concept(id)?.name}</span>
        </>
      ) : (
        <span className={cn("font-semibold leading-none", auto ? "text-sky-600 dark:text-sky-300" : "text-[var(--tile-fg)]", !onStart && "text-[0.0001px]")}>{n}</span>
      )}
    </span>
  );

  // A tile lying on the board at place s.
  const placed = (s: NonNullable<Start>, className: string, rest?: React.HTMLAttributes<HTMLDivElement>, children?: React.ReactNode) => {
    const x0 = Math.min(s.a.x, s.b.x), y0 = Math.min(s.a.y, s.b.y);
    const flat = s.a.y === s.b.y;
    return (
      <div {...rest} className={cn("absolute rounded-[0.35em] border-2", className)}
        style={{ left: pos(x0), top: pos(y0), width: span(flat ? 2 : 1), height: span(flat ? 1 : 2) }}>
        {[{ c: s.a, id: first?.a, n: 1 }, { c: s.b, id: first?.b, n: 2 }].map((h) => (
          <span key={h.n} className="absolute" style={{ left: `calc(${h.c.x - x0} * (${size} + 1px) - 2px)`, top: `calc(${h.c.y - y0} * (${size} + 1px) - 2px)` }}>
            {half(h.id, h.n, size)}
          </span>
        ))}
        {children}
      </div>
    );
  };

  const m = drag?.active ? metrics() : null;
  const cellPx = m ? `${m.step - 1}px` : size;

  return (
    <div ref={box} className="relative inline-grid gap-px rounded-md border border-[var(--board-line)] bg-[var(--board-line)] p-px select-none" style={{ gridTemplateColumns: `repeat(${cols}, ${size})` }}>
      {cells.map((row, y) =>
        row.map((wall, x) => (
          <span
            key={`${x}-${y}`}
            style={{ width: size, height: size }}
            className={cn("transition-colors", wall ? "bg-[var(--board-wall)]" : "bg-[var(--board-free)]", onChange && "cursor-pointer hover:brightness-95")}
            onPointerDown={onChange && ((e) => {
              e.preventDefault();
              paint.current = !wall;
              set(x, y, !wall);
            })}
            onPointerEnter={onChange && (() => paint.current != null && set(x, y, paint.current))}
          />
        )),
      )}
      {start && placed(start,
        cn(
          "transition-[left,top,width,height,opacity] duration-100",
          auto ? "border-dashed border-sky-500/70 bg-sky-400/10" : "border-[var(--tile-border)] bg-[var(--tile)] shadow-md",
          onStart ? "cursor-grab touch-none" : "pointer-events-none",
          drag?.active && "opacity-25",
        ),
        onStart && {
          title: "Первая фишка NPC: тяните, R или правая кнопка поворачивают",
          onPointerEnter: () => setHover(true),
          onPointerLeave: () => setHover(false),
          onContextMenu: (e) => { e.preventDefault(); if (!drag) onStart(rotate(start)); },
          onPointerDown: (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            setDrag({ turns: turnsOf(start), angle: turnsOf(start) * 90, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, active: false });
          },
        },
        onStart && !drag && (
          <button
            className="absolute -top-2.5 -right-2.5 flex size-5 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onStart(rotate(start)); }}
            aria-label="Повернуть первую фишку"
            title="Повернуть (R)"
          >
            <RotateCw className="size-3" />
          </button>
        ),
      )}
      {shadow && placed(shadow.s, cn("pointer-events-none border-[3px] bg-[var(--tile)]", shadow.valid ? "border-emerald-500 opacity-60" : "border-red-500 opacity-35"))}
      {drag?.active && m && createPortal(
        // The tile under the cursor, drawn lying flat and turned as a whole, so a quarter turn animates.
        <div className="pointer-events-none fixed z-[100]" style={{ left: drag.x, top: drag.y }}>
          <div className="-translate-x-1/2 -translate-y-1/2" style={{ width: m.step * 2 - 1, height: m.step - 1 }}>
            <div className="size-full transition-transform duration-150 ease-out" style={{ transform: `rotate(${drag.angle}deg) scale(1.04)` }}>
              <div className={cn("flex size-full rounded-[0.35em] border-2 border-[var(--tile-border)] bg-[var(--tile)] shadow-2xl [&>span]:-m-[2px]", shadow?.valid && "ring-2 ring-emerald-500")}>
                {half(first?.a, 1, cellPx, drag.angle)}
                <span className="w-px shrink-0" />
                {half(first?.b, 2, cellPx, drag.angle)}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
