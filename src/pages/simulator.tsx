import { DragNumber } from "@/components/drag-number";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Pause, ArrowUpRight, Check, ChevronDown, Flag as FlagIcon, Play, RotateCcw, SkipForward, Timer, Sun } from "lucide-react";
import { ConceptIcon, PageHeader, Speaker, TileCommand, TileView } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { engine, type SimLog, type SimMove, type SimPlaced, type SimSetup, type SimState } from "@/lib/engine";
import { buildSheets } from "@/lib/export";
import { languagesOf, EVENT_LABEL, PHASES, PHASE_LABEL, PLAYER, type Project, conceptGameId, sorted, tileByGameId, tileGameId } from "@/lib/model";
import { go, useRoute } from "@/lib/route";
import { useProject } from "@/lib/store";
import { translate } from "@/lib/validation";
import { cn } from "@/lib/utils";

// Plays a conversation with the game's own rules (WebAssembly build of the dialogue code).

const CELL = 96;

// The game keeps its conversation in the engine; the page keeps what it showed, so leaving and coming back resumes it.
// Each engine call can return a placement and several lines together.
// Keep engine snapshots immutable so replay never executes a move twice.
interface Frame { result: SimState; end: number; tiles: number }
interface Playback { frames: Frame[]; index: number; paused: boolean; round: number }
const emptyPlayback: Playback = { frames: [], index: 0, paused: false, round: 0 };

function appendSteps(playback: Playback, result: SimState, reset = false): Playback {
  const frames = reset ? [] : playback.frames.slice();
  const index = frames.length;
  const previous = frames.at(-1)?.result;
  let tiles = previous?.played.length ?? 0;
  for (let i = previous?.log.length ?? 0; i < result.log.length; i++) {
    const entry = result.log[i];
    if (entry.kind === "event") {
      if (entry.event !== "NpcPlays" && entry.event !== "PlayerPlays") continue;
      tiles++;
    }
    frames.push({ result, end: i + 1, tiles });
  }
  // Attach trailing diagnostics to the last visible action.
  if (frames.length === index) frames.push({ result, end: result.log.length, tiles: result.played.length });
  else frames[frames.length - 1].end = result.log.length;
  return { frames, index, paused: reset ? false : playback.paused, round: playback.round + Number(reset) };
}

function visibleState(frame?: Frame): SimState | null {
  if (!frame) return null;
  const { result, end, tiles } = frame;
  if (end === result.log.length) return result;
  const played = result.played.slice(0, tiles);
  const log = result.log.slice(0, end);
  const pending = result.log.slice(end).find((l) => l.kind === "learn")?.tile;
  return {
    ...result, played, log,
    learned: result.learned.filter((id) => id !== pending),
    npcTiles: result.npcTiles.filter((t) => t.id !== pending),
    hand: result.hand.map((h) => ({ ...h, used: played.some((t) => t.id === h.id) })),
  };
}

let saved: { setup: SimSetup; playback: Playback; key: string } | null = null;

// Line texts by their base text, for showing the log in another language without replaying it.
function translations(p: Project, lang: string) {
  const map = new Map<string, string>();
  if (!lang) return map;
  const walk = (x: unknown) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(walk);
    const o = x as Record<string, unknown>;
    if (typeof o.text === "string" && o.tr && typeof o.tr === "object") {
      const t = (o.tr as Record<string, string>)[lang];
      if (t) map.set(o.text, t);
    }
    Object.values(o).forEach(walk);
  };
  walk(p.npcs);
  return map;
}

export function SimulatorPage() {
  const p = useProject();
  const route = useRoute();
  const npcs = sorted(p.characters).filter((c) => c.id !== PLAYER);
  const startTiles = useMemo(() => (p.npcs[PLAYER]?.knows ?? []).flatMap((r) => (p.tiles[r.tile] ? [tileGameId(p, p.tiles[r.tile])] : [])), [p]);
  const [setup, setSetup] = useState<SimSetup>(() => saved?.setup ?? ({
    npc: route[1] || npcs[0]?.id || "",
    phase: "morning",
    cycle: 1,
    flags: sorted(p.flags).filter((f) => f.initial).map((f) => f.name),
    playerTiles: startTiles,
    language: "",
    newCycle: false,
  }));
  // Opened before the project finished loading: fill in the defaults once it is there.
  const filled = useRef(npcs.length > 0);
  useEffect(() => {
    if (filled.current || !npcs[0]) return;
    filled.current = true;
    if (!state) setSetup((s) => ({
      ...s,
      npc: s.npc || npcs[0].id,
      playerTiles: s.playerTiles.length ? s.playerTiles : startTiles,
      flags: s.flags.length ? s.flags : sorted(p.flags).filter((f) => f.initial).map((f) => f.name),
    }));
  }, [npcs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [playback, setPlayback] = useState<Playback>(() => saved?.playback ?? emptyPlayback);
  const { frames, index, paused, round } = playback;
  const state = useMemo(() => visibleState(frames[index]), [frames, index]);
  const replaying = index < frames.length - 1;
  const [lang, setLang] = useState(() => localStorage.getItem("lc-sim-lang") ?? "");
  useEffect(() => localStorage.setItem("lc-sim-lang", lang), [lang]);
  const tr = useMemo(() => translations(p, lang), [p.npcs, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = (text: string) => tr.get(text) ?? text;
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const built = useMemo(() => buildSheets(p), [p]);
  const key = useMemo(() => JSON.stringify(built.sheets), [built]);
  const [startedKey, setStartedKey] = useState(() => saved?.key ?? "");
  useEffect(() => { saved = { setup, playback, key: startedKey }; }, [setup, playback, startedKey]);
  const changed = !!state && startedKey !== key;
  const logEnd = useRef<HTMLDivElement>(null);

  const start = async (s = setup) => {
    setError("");
    setSelected(null);
    setStarting(true);
    try {
      const r = await engine.simStart(built.sheets, { ...s, language: "" });
      setStartedKey(key);
      if (r.issues) {
        setPlayback(emptyPlayback);
        setError(`Сначала исправьте ошибки (${r.issues.length}) на странице «Снимки»`);
        return;
      }
      setPlayback((old) => appendSteps(old, r, true));
    } catch (e) {
      console.error("simulator", e);
      setError("Не удалось запустить симулятор. Попробуйте ещё раз.");
    } finally {
      setStarting(false);
    }
  };

  const conversation = (newCycle: boolean) => {
    if (!state) return start();
    if (replaying || starting) return;
    const next = { ...setup, playerTiles: state.playerKnows, newCycle, cycle: newCycle ? state.cycle + 1 : setup.cycle };
    const r = engine.simConversation(next);
    setSetup({ ...next, newCycle: false, flags: r?.flags ?? next.flags, cycle: r?.cycle ?? next.cycle });
    setSelected(null);
    if (r) setPlayback((old) => appendSteps(old, r, true));
  };

  const [delay, setDelay] = useState(() => {
    const ms = Number(localStorage.getItem("lc-sim-delay") ?? 650);
    return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 5000)) : 650;
  });
  useEffect(() => { localStorage.setItem("lc-sim-delay", String(delay)); }, [delay]);
  const canAdvance = !!state && !state.error && !starting && (replaying || state.turn === "Npc");
  const step = (direction: -1 | 1, manual: boolean) => {
    if (starting || (direction === -1 ? index === 0 : !canAdvance)) return;
    setSelected(null);
    if (direction < 0 || replaying) {
      setPlayback({ ...playback, index: index + direction, paused: manual });
    } else {
      const next = engine.simNpc();
      if (next) setPlayback(appendSteps({ ...playback, paused: manual }, next));
    }
  };
  useEffect(() => {
    if (paused || !canAdvance) return;
    const t = setTimeout(() => step(1, false), delay);
    return () => clearTimeout(t);
    // Only restart the clock on a step or a playback setting change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback, delay, canAdvance]);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [index, round]);

  const play = (m: SimMove, id = selected) => {
    if (!id || replaying || starting || state?.turn !== "Player") return;
    const r = engine.simPlayer(id, { x: m.x, y: m.y, turns: m.turns });
    setSelected(null);
    if (r) setPlayback((old) => appendSteps(old, r));
  };

  // Dragging works as in the game (ChronicleDialogueWidget): the tile follows the cursor,
  // right click or R turns it a quarter, the shadow snaps to a legal place nearby, release places it, Esc cancels.
  const [drag, setDrag] = useState<Drag | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const dragHand = state?.hand.find((h) => h.id === drag?.id);
  const hand = state?.hand.find((h) => h.id === (drag?.active ? drag.id : selected));
  const unit = () => {
    const g = grid.current;
    return g && state ? { rect: g.getBoundingClientRect(), half: (g.getBoundingClientRect().width / (state.columns * CELL + 1)) * (CELL / 2) } : null;
  };
  const snap = (d: Drag): Snap | null => {
    const u = unit();
    if (!u || !state || !dragHand) return null;
    const x = (d.x - u.rect.left) / u.half, y = (d.y - u.rect.top) / u.half;
    if (x < 0 || y < 0 || x > state.columns * 2 || y > state.rows * 2) return null;
    const w = d.turns % 2 === 0 ? 4 : 2, h = d.turns % 2 === 0 ? 2 : 4;
    const dist = (m: SimMove) => (x - m.x - w / 2) ** 2 + (y - m.y - h / 2) ** 2;
    const near = dragHand.moves.filter((m) => m.turns === d.turns && dist(m) <= 1.05).sort((a, b) => dist(a) - dist(b))[0];
    if (near) return { ...near, valid: true };
    const cx = Math.min(Math.max(Math.round(x - w / 2), 0), state.columns * 2 - w);
    const cy = Math.min(Math.max(Math.round(y - h / 2), 0), state.rows * 2 - h);
    return { x: cx, y: cy, turns: d.turns, valid: false };
  };
  const dragSnap = drag?.active ? snap(drag) : null;
  const latest = useRef({ drag, snap: dragSnap, play, selected });
  latest.current = { drag, snap: dragSnap, play, selected };

  useEffect(() => {
    if (!drag) return;
    const rotate = () => setDrag((d) => d && d.active ? { ...d, turns: (d.turns + 1) % 4, angle: d.angle + 90 } : d);
    const move = (e: PointerEvent) => setDrag((d) => d && {
      ...d, x: e.clientX, y: e.clientY,
      active: d.active || Math.abs(e.clientX - d.sx) > 4 || Math.abs(e.clientY - d.sy) > 4,
    });
    const up = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const { drag: d, snap: s, play: place, selected: sel } = latest.current;
      setDrag(null);
      if (!d) return;
      if (!d.active) return setSelected(sel === d.id ? null : d.id);
      if (s?.valid) place(s, d.id);
    };
    const down = (e: MouseEvent) => { if (e.button === 2) { e.preventDefault(); rotate(); } };
    const key = (e: KeyboardEvent) => {
      if (e.code === "KeyR" && !e.repeat) { e.preventDefault(); rotate(); }
      if (e.key === "Escape") setDrag(null);
    };
    const menu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("contextmenu", menu);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("contextmenu", menu);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Симулятор">
        <Select value={setup.npc} onValueChange={(npc) => setSetup((s) => ({ ...s, npc }))}>
          <SelectTrigger size="sm" className="w-40"><SelectValue placeholder="Персонаж" /></SelectTrigger>
          <SelectContent>{npcs.map((c) => <SelectItem key={c.id} value={c.id}><Speaker id={c.id} /></SelectItem>)}</SelectContent>
        </Select>
        <Select value={setup.phase} onValueChange={(phase) => setSetup((s) => ({ ...s, phase }))}>
          <SelectTrigger size="sm" className="w-28"><Sun className="opacity-60" /><SelectValue /></SelectTrigger>
          <SelectContent>{PHASES.map((x) => <SelectItem key={x} value={x}>{PHASE_LABEL[x]}</SelectItem>)}</SelectContent>
        </Select>
        <label className="flex h-8 items-center gap-1.5 rounded-lg border px-2 text-sm">
          <span className="text-muted-foreground">Цикл</span>
          <input type="number" min={1} value={setup.cycle} onChange={(e) => setSetup((s) => ({ ...s, cycle: Math.max(1, +e.target.value || 1) }))} className="w-10 bg-transparent outline-none" />
        </label>
        <FlagsPicker p={p} value={setup.flags} onChange={(flags) => setSetup((s) => ({ ...s, flags }))} />
        <TilesPicker p={p} value={setup.playerTiles} onChange={(playerTiles) => setSetup((s) => ({ ...s, playerTiles }))} />
        <ToggleGroup type="single" variant="outline" size="sm" value={lang || "base"} onValueChange={(v) => v && setLang(v === "base" ? "" : v)} title="Язык реплик: меняется сразу, без перезапуска">
          <ToggleGroupItem value="base" className="px-2.5">RU</ToggleGroupItem>
          {languagesOf(p).map((l) => <ToggleGroupItem key={l} value={l} className="px-2.5">{l.toUpperCase()}</ToggleGroupItem>)}
        </ToggleGroup>
        <div className="flex shrink-0 items-center gap-1.5">
          <Timer className="size-4 text-muted-foreground" aria-label="Пауза между шагами" />
          <DragNumber value={delay} min={0} max={5000} step={50} pixelsPerStep={4} suffix=" мс"
            onChange={setDelay} className="w-20" title="Пауза между шагами. Тяните влево или вправо или нажмите для ввода" />
        </div>
        <Button size="sm" disabled={starting} onClick={() => start()}><Play /> {state ? "Заново" : "Начать"}</Button>
      </PageHeader>

      <div className="flex min-h-0 flex-1">
        <section className="flex min-w-0 flex-1 flex-col bg-[var(--canvas)]">
          {error && <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error} <button className="underline" onClick={() => go("export")}>Открыть</button></div>}
          {changed && (
            <div className="m-4 mb-0 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-300/20 dark:bg-amber-300/10 dark:text-amber-200">
              Диалоги изменились после начала разговора, партия идёт по старой версии.
              <Button size="xs" variant="outline" className="ml-auto" disabled={starting} onClick={() => start()}><RotateCcw /> Начать заново</Button>
            </div>
          )}
          {state?.error && <div className="m-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">{state.error}</div>}
          {state && !state.error && (
            <>
              <div className="flex items-center gap-2 border-b bg-background px-5 py-2.5 text-xs text-stone-500">
                {replaying ? <Badge variant="secondary">Шаг {index + 1}</Badge> : <TurnBadge state={state} />}
                <span className="rounded-md bg-stone-100 px-2 py-0.5">{PHASE_LABEL[state.phase]}, цикл {state.cycle}</span>
                {state.flags.map((f) => <span key={f} className="rounded-md bg-stone-100 px-2 py-0.5 font-mono">{f}</span>)}
                <div className="ml-auto flex gap-1.5">
                  <Button size="xs" variant="outline" disabled={replaying || starting} onClick={() => conversation(false)}><RotateCcw /> Новый разговор</Button>
                  <Button size="xs" variant="outline" disabled={replaying || starting} onClick={() => conversation(true)}><SkipForward /> Новый цикл</Button>
                </div>
              </div>
              <FitBoard>
                <Board key={round} p={p} state={state} grid={grid} moves={hand?.moves ?? []} selected={hand} onPlay={(m) => play(m)} drag={drag?.active ? { turns: drag.turns, snap: dragSnap } : null} />
              </FitBoard>
              {drag?.active && dragHand && (() => {
                const u = unit();
                const half = u?.half ?? CELL / 2;
                return (
                  // The tile under the cursor, always drawn lying flat and turned as a whole, so a quarter turn animates.
                  <div className="pointer-events-none fixed z-50" style={{ left: drag.x, top: drag.y }}>
                    <div className="-translate-x-1/2 -translate-y-1/2" style={{ width: half * 4, height: half * 2 }}>
                      <div className="relative size-full transition-transform duration-150 ease-out" style={{ transform: `rotate(${drag.angle}deg) scale(1.04)` }}>
                        <Piece p={p} half={half} x={0} y={0} turns={0} a={dragHand.a} b={dragHand.b} upright={drag.angle}
                          className={cn("border-[var(--tile-border)] tile-checker shadow-2xl", dragSnap?.valid ? "ring-2 ring-emerald-500" : "")} />
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="border-t bg-background">
                <NpcHand p={p} state={state} />
                <HandRow label="Игрок">
                  {state.hand.map((h) => {
                    const tile = tileByGameId(p, h.id);
                    const can = !replaying && !starting && state.turn === "Player" && !h.used && h.moves.length > 0;
                    return (
                      <button
                        key={h.id}
                        disabled={!can}
                        onPointerDown={(e) => {
                          if (!can || e.button !== 0) return;
                          e.preventDefault();
                          setDrag({ id: h.id, turns: 0, angle: 0, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, active: false });
                        }}
                        onClick={(e) => e.detail === 0 && setSelected(selected === h.id ? null : h.id)}
                        title={can ? "Перетащите на доску, R или правая кнопка поворачивают. Можно просто нажать и выбрать место" : h.used ? "Уже сыграна" : "Некуда положить"}
                        className={cn("shrink-0 touch-none rounded-xl transition-all", selected === h.id && "ring-2 ring-sky-500 ring-offset-2 ring-offset-background", !can && "opacity-35", can && "cursor-grab hover:-translate-y-0.5", drag?.active && drag.id === h.id && "opacity-30")}
                      >
                        <TileView tile={tile} size="lg" />
                      </button>
                    );
                  })}
                  {state.hand.length === 0 && <span className="text-sm text-muted-foreground">У игрока нет фишек</span>}
                </HandRow>
              </div>
            </>
          )}
          {!state && !error && (
            <div className="flex flex-1 items-center justify-center">
              <Button size="lg" disabled={starting} onClick={() => start()}><Play /> Начать разговор</Button>
            </div>
          )}
        </section>

        <aside className="flex w-[24rem] shrink-0 flex-col border-l bg-background">
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {state?.log.map((l, i) => <div key={round + "-" + i} className={cn("sim-entry", l.speaker === PLAYER && "sim-mine")}>
              <LogItem p={p} npc={state.npc} log={l} groups={built.groups} say={say} />
            </div>)}
            {/* While the step timer runs: three dots hop one after another, the last one lands as the next step comes. */}
            {!paused && canAdvance && delay >= 150 && (
              <div key={`${round}-${index}-${state?.log.length}`} className="sim-typing" style={{ "--typing": `${delay}ms` } as React.CSSProperties} aria-label="Следующий шаг">
                <span /><span /><span />
              </div>
            )}
            <div ref={logEnd} />
          </div>
          {state && !state.error && (
            <div className="flex shrink-0 items-center gap-1 border-t px-3 py-2">
              <span className="mr-auto text-xs tabular-nums text-muted-foreground">Шаг {index + 1}</span>
              <Button variant="ghost" size="icon-sm" title="Предыдущий шаг" aria-label="Предыдущий шаг"
                disabled={index === 0 || starting || !!drag} onClick={() => step(-1, true)}><ArrowLeft /></Button>
              <Button variant="outline" size="icon-sm" title={paused ? "Продолжить" : "Пауза"} aria-label={paused ? "Продолжить" : "Пауза"}
                disabled={starting || (!replaying && state.turn === "Finished")} onClick={() => setPlayback({ ...playback, paused: !paused })}>
                {paused ? <Play /> : <Pause />}
              </Button>
              <Button variant="ghost" size="icon-sm" title="Следующий шаг" aria-label="Следующий шаг"
                disabled={!canAdvance || !!drag} onClick={() => step(1, true)}><ArrowRight /></Button>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

// The board grows to fill the free space (and shrinks to fit a narrow window).
function FitBoard({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const o = outer.current!, i = inner.current!;
    const fit = () => {
      const w = i.offsetWidth, h = i.offsetHeight;
      if (w && h) setZoom(Math.min(1.6, (o.clientWidth - 32) / w, (o.clientHeight - 32) / h));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <div ref={inner} style={{ zoom }}>{children}</div>
    </div>
  );
}

function TurnBadge({ state }: { state: SimState }) {
  if (state.turn === "Finished")
    return <Badge variant="secondary">{state.unable ? `Конец: нет ходов у ${state.unable === "Player" ? "игрока" : "NPC"}` : "Конец"}</Badge>;
  return <Badge className={state.turn === "Player" ? "bg-sky-600" : "bg-stone-700"}>{state.turn === "Player" ? "Ход игрока" : "Ход NPC…"}</Badge>;
}

// Coordinates are half-cell units (DialogueBoard): tiles are 4x2 or 2x4; turns 0..3 point the first half right/down/left/up.
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const halves = (x: number, y: number, turns: number) => {
  const fx = x + (turns === 2 ? 3 : 1), fy = y + (turns === 3 ? 3 : 1);
  return [[fx, fy], [fx + DIRS[turns][0] * 2, fy + DIRS[turns][1] * 2]];
};

type Drag = { id: string; turns: number; angle: number; x: number; y: number; sx: number; sy: number; active: boolean };
type Snap = SimMove & { valid: boolean };

// One tile on the board. Each half is a square: icon on top, name under it, kept upright whatever the turn.
function Piece({ p, half, x, y, turns, a, b, className, upright = 0, style, ...rest }: React.HTMLAttributes<HTMLDivElement> & {
  p: Project; half: number; x: number; y: number; turns: number; a: string; b: string; upright?: number;
}) {
  const concept = (gameId: string) => Object.values(p.concepts).find((c) => conceptGameId(c) === gameId);
  const w = turns % 2 === 0 ? 4 : 2, h = turns % 2 === 0 ? 2 : 4;
  const [first, second] = halves(x, y, turns);
  const k = half / (CELL / 2);
  return (
    <div {...rest} className={cn("absolute rounded-xl border", className)} style={{ left: x * half + 3 * k, top: y * half + 3 * k, width: w * half - 6 * k, height: h * half - 6 * k, ...style }}>
      {([[first, a], [second, b]] as const).map(([[cx, cy], c], i) => (
        <span key={i} className="pointer-events-none absolute" style={{ left: (cx - x) * half - 3 * k, top: (cy - y) * half - 3 * k }}>
          <span className="flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1.5 transition-transform duration-150 ease-out"
            style={{ width: CELL - 14, zoom: k, rotate: `${-upright}deg` }}>
            <ConceptIcon concept={concept(c)} className="size-10" />
            <span className="w-full truncate text-center text-xs leading-none font-medium text-[var(--tile-caption)]">{concept(c)?.name}</span>
          </span>
        </span>
      ))}
    </div>
  );
}

function Board({ p, state, grid, moves, selected, onPlay, drag }: {
  p: Project; state: SimState; grid: React.RefObject<HTMLDivElement | null>; moves: SimMove[]; selected?: { a: string; b: string };
  onPlay: (m: SimMove) => void; drag: { turns: number; snap: Snap | null } | null;
}) {
  const blocked = new Set(state.blocked.map(([x, y]) => `${x},${y}`));
  const half = CELL / 2;

  const piece = (key: string, x: number, y: number, turns: number, a: string, b: string, cls: string, extra?: React.HTMLAttributes<HTMLDivElement>) =>
    <Piece key={key} p={p} half={half} x={x} y={y} turns={turns} a={a} b={b} className={cls} {...extra} />;
  return (
    <div className="rounded-2xl border bg-card p-3 shadow-sm">
      <div ref={grid} className="relative overflow-hidden rounded-lg bg-[var(--board-line)]" style={{ width: state.columns * CELL + 1, height: state.rows * CELL + 1 }}>
        {Array.from({ length: state.rows }, (_, y) =>
          Array.from({ length: state.columns }, (_, x) => (
            <div key={`${x},${y}`} className={cn("absolute", blocked.has(`${x},${y}`) ? "bg-[var(--board-wall)]" : "bg-[var(--board-free)]")}
              style={{ left: x * CELL + 1, top: y * CELL + 1, width: CELL - 1, height: CELL - 1 }} />
          )),
        )}
        {state.played.map((t: SimPlaced, i) =>
          piece(`p${i}`, t.x, t.y, t.turns, t.a, t.b, cn("border-[var(--tile-border)] tile-checker shadow-md", t.npc ? "" : "ring-2 ring-sky-500/70 ring-inset",
            "sim-placement", !t.npc && "sim-mine")),
        )}
        {/* While dragging: the places that fit this turn, faintly, and the shadow where the tile would land. */}
        {drag && selected && moves.filter((m) => m.turns === drag.turns).map((m, i) => (
          <div key={`h${i}`} className="pointer-events-none absolute rounded-xl border-2 border-dashed border-emerald-500/50"
            style={{ left: m.x * half + 3, top: m.y * half + 3, width: (m.turns % 2 ? 2 : 4) * half - 6, height: (m.turns % 2 ? 4 : 2) * half - 6 }} />
        ))}
        {drag?.snap && selected &&
          piece("snap", drag.snap.x, drag.snap.y, drag.snap.turns, selected.a, selected.b,
            cn("pointer-events-none border-[3px] tile-checker", drag.snap.valid ? "border-emerald-500 opacity-60" : "border-red-500 opacity-35"))}
        {!drag && selected && moves.map((m, i) =>
          piece(`m${i}`, m.x, m.y, m.turns, selected.a, selected.b,
            "tile-checker cursor-pointer border-2 border-dashed border-sky-500 opacity-45 transition-opacity hover:opacity-100",
            { onClick: () => onPlay(m) }),
        )}
      </div>
    </div>
  );
}

// A row of tiles under a label; scrolls sideways when there are many (the mouse wheel scrolls it too).
function HandRow({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <div className="flex items-center gap-3 border-b px-5 last:border-b-0">
      <span className="w-12 shrink-0 text-xs font-medium text-stone-500">{label}</span>
      <div ref={ref} className="flex min-w-0 flex-1 items-center gap-2.5 overflow-x-auto py-3 pl-2 [scrollbar-width:thin]">{children}</div>
    </div>
  );
}

// NPC tiles in the order the NPC plays them (priority first); the number is that order.
function NpcHand({ p, state }: { p: Project; state: SimState }) {
  if (!state.npcTiles.length) return null;
  return (
    <HandRow label="NPC">
      {state.npcTiles.map((t, i) => (
        <span key={t.id} className={cn("relative shrink-0 rounded-xl", state.learned.includes(t.id) && "ring-2 ring-emerald-400")} title={`Приоритет ${i + 1}`}>
          <TileView tile={tileByGameId(p, t.id)} size="md" />
          <span className="absolute -top-2 -left-2 flex size-5 items-center justify-center rounded-full bg-foreground text-[11px] font-semibold text-background tabular-nums shadow-sm ring-2 ring-background">{i + 1}</span>
        </span>
      ))}
    </HandRow>
  );
}

const STATUS: Record<string, string> = {
  played: "сыграла",
  condition: "условие не выполнено",
  playedOnce: "уже звучала",
  playedCycle: "уже звучала в этом цикле",
  weight0: "шанс 0%",
  lower: "ниже по порядку или не выпал шанс",
};

function LogItem({ p, npc, log, groups, say }: { p: Project; npc: string; log: SimLog; groups: Record<string, string>; say: (t: string) => string }) {
  const [open, setOpen] = useState(false);
  const tile = log.tile ? tileByGameId(p, log.tile) : undefined;
  if (log.kind === "line") {
    const mine = log.speaker === PLAYER;
    if (!log.speaker) return <div className="px-6 text-center text-xs italic text-stone-500">{log.text}</div>;
    return (
      <div className={cn("group flex flex-col gap-0.5", mine && "items-end")}>
        <Speaker id={log.speaker} />
        <div className={cn("flex max-w-[90%] items-center gap-1", mine && "flex-row-reverse")}>
          <div className={cn("rounded-2xl px-3 py-2 text-sm leading-snug select-text", mine ? "rounded-tr-sm bg-sky-100 dark:bg-sky-400/15" : "rounded-tl-sm bg-stone-100")}>
            {say(log.text)}
          </div>
          {log.group && groups[log.group] && <GoToGraph onClick={() => go("npc", npc, groups[log.group!])} />}
        </div>
      </div>
    );
  }
  if (log.kind === "learn")
    return <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-700"><Check className="size-3.5" /> NPC перенял <TileView tile={tile} size="sm" /></div>;
  if (log.kind === "system") return <div className="text-center text-xs text-red-600">{log.text}</div>;
  return (
    <div className="pt-2">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-[11px] font-medium text-stone-400 hover:text-stone-600">
        <span className="h-px flex-1 bg-stone-200" />
        {EVENT_LABEL[log.event as keyof typeof EVENT_LABEL] ?? log.event}
        {tile && <TileView tile={tile} size="sm" />}
        {log.candidates.length > 0 && <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />}
        <span className="h-px flex-1 bg-stone-200" />
      </button>
      {open && (
        <div className="mt-1.5 space-y-1 rounded-lg border bg-stone-50 p-2">
          {log.candidates.map((c) => (
            <div key={c.group} className="group block w-full rounded px-1.5 py-1 text-xs hover:bg-stone-100">
              <span className="flex items-center gap-2">
                <span className={cn("size-1.5 shrink-0 rounded-full", c.status === "played" ? "bg-emerald-500" : "bg-stone-300")} />
                <span className={cn("min-w-0 flex-1 font-medium", c.status === "played" ? "text-emerald-700 dark:text-emerald-400" : "text-stone-600")}>{STATUS[c.status] ?? c.status}</span>
                <span className="shrink-0 tabular-nums text-stone-400">{c.weight / 100}%</span>
                {groups[c.group] && <GoToGraph onClick={() => go("npc", npc, groups[c.group])} />}
              </span>
              {c.condition && <span className="block truncate pl-3.5 font-mono text-stone-400">{translate(c.condition)}</span>}
            </div>
          ))}
          {log.candidates.length === 0 && <div className="text-[11px] text-stone-400">Нет реплик на это событие</div>}
        </div>
      )}
    </div>
  );
}

// Small icon next to a line: opens it in the graph. Shows on hover, so reading stays clean.
function GoToGraph({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} title="Открыть в графе" aria-label="Открыть в графе"
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-stone-400 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-stone-200/70 hover:text-stone-700 focus-visible:opacity-100">
      <ArrowUpRight className="size-3.5" />
    </button>
  );
}

function FlagsPicker({ p, value, onChange }: { p: Project; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline"><FlagIcon /> {value.length}</Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-1 p-2" align="end">
        {sorted(p.flags).map((f) => (
          <label key={f.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-stone-50">
            <Switch checked={value.includes(f.name)} onCheckedChange={(on) => onChange(on ? [...value, f.name] : value.filter((x) => x !== f.name))} />
            <span className="font-mono text-xs">{f.name}</span>
          </label>
        ))}
        {Object.keys(p.flags).length === 0 && <div className="p-2 text-xs text-muted-foreground">Нет флагов</div>}
      </PopoverContent>
    </Popover>
  );
}

function TilesPicker({ p, value, onChange }: { p: Project; value: string[]; onChange: (v: string[]) => void }) {
  const tiles = value.map((id) => tileByGameId(p, id)).filter(Boolean);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">Фишки игрока: {tiles.length}</Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2 p-2" align="end">
        <div className="flex flex-wrap gap-1">
          {tiles.map((t) => (
            <button key={t!.id} onClick={() => onChange(value.filter((x) => x !== tileGameId(p, t!)))} className="rounded-lg hover:opacity-60" aria-label="Убрать">
              <TileView tile={t} size="sm" />
            </button>
          ))}
        </div>
        <div className="rounded-md border">
          <TileCommand p={p} exclude={tiles.map((t) => t!.id)} onPick={(id) => onChange([...value, tileGameId(p, p.tiles[id])])} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
