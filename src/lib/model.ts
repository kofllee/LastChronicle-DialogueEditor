// Editor data. Everything is stored as documents (one per entity) and exported to the game's sheet layout
// (see export.ts), which the game's own importer (DialogueImport.cs) reads.

export const PLAYER = "Player";
export const ANY = "Any";

export type Repeat = "Always" | "OncePerCycle" | "Once";

export const EVENTS = ["Start", "TilePlayed", "NpcPlays", "PlayerPlays", "NewTile", "NoMovesNpc", "NoMovesPlayer", "End"] as const;
export type DialogueEvent = (typeof EVENTS)[number];
export const TILE_EVENTS: DialogueEvent[] = ["TilePlayed", "NpcPlays", "PlayerPlays", "NewTile"];

export const EVENT_LABEL: Record<DialogueEvent, string> = {
  Start: "Начало разговора",
  TilePlayed: "Кто-то кладёт фишку",
  NpcPlays: "NPC кладёт фишку",
  PlayerPlays: "Игрок кладёт фишку",
  NewTile: "Игрок получил фишку",
  NoMovesNpc: "У NPC нет ходов",
  NoMovesPlayer: "У игрока нет ходов",
  End: "Конец разговора",
};

export const PHASES = ["morning", "noon", "evening", "night"] as const;
export const PHASE_LABEL: Record<string, string> = { morning: "Утро", noon: "День", evening: "Вечер", night: "Ночь" };

export interface Character {
  id: string; // game ID, e.g. Varen; Player is the Chronicler
  name: string;
  nameEn: string;
  names?: Record<string, string>;
  color: string;
  order: number;
}

export interface Concept {
  id: string; // internal
  name: string; // Russian, shown to the player
  nameEn: string; // English; its CamelCase form is the game concept ID
  names?: Record<string, string>;
  icon: string; // texture asset name in the game, e.g. T_Concept_Moon
  image?: string; // uploaded PNG (storage key)
  order: number;
}

export function localizedName(entity: Character | Concept, language: string): string {
  return language === "en" ? entity.nameEn : entity.names?.[language] ?? "";
}

export function withLocalizedName<T extends Character | Concept>(entity: T, language: string, value: string): T {
  return language === "en" ? { ...entity, nameEn: value } : { ...entity, names: { ...entity.names, [language]: value } };
}

export interface Tile {
  id: string; // internal
  a: string; // concept id
  b: string;
  note: string;
  order: number;
}

export interface Flag {
  id: string;
  name: string;
  description: string;
  initial: boolean;
  order: number;
}

export interface Line {
  id: string;
  speaker: string; // character id, "" = stage direction
  text: string;
  tr: Record<string, string>; // translations by language code (en, de, …); the text above is Russian
}

export type GraphNode = EventNode | CondNode | LinesNode;

interface NodeBase {
  id: string;
  children: Edge[];
}

export interface EventNode extends NodeBase {
  kind: "event";
  event: DialogueEvent;
  tile: string; // tile id or ""
}

export interface CondNode extends NodeBase {
  kind: "cond";
  condition: string;
}

export interface LinesNode extends NodeBase {
  kind: "lines";
  repeat: Repeat;
  lines: Line[];
}

// Children are ordered: the first available wins. When any child has a chance, the children are a pool.
export interface Edge {
  chance: number | null;
  node: GraphNode;
}

export interface TileRow {
  id: string;
  tile: string;
  condition: string;
}

export interface LearnRow extends TileRow {
  from: string; // Player, Any or a character id
}

export interface BoardRow {
  id: string;
  board: string; // rows separated by '/', '.' free, '#' blocked; "" = default 10x4
  condition: string;
}

export interface NpcDoc {
  id: string; // character id; "Player" holds the starting tiles of the Chronicler
  knows: TileRow[];
  learnable: LearnRow[];
  boards: BoardRow[];
  events: EventNode[];
  positions?: Record<string, { x: number; y: number }>; // graph places in free mode, by node id
}

// Project-wide settings kept with the data ("project" is the only id).
export interface Meta {
  id: string;
  languages: string[]; // translation languages, in column order
  text?: string; // "guide": the guide page, in markdown
}

export const DEFAULT_LANGUAGES = ["en"];
export const languagesOf = (p: Project) => p.meta.project?.languages ?? DEFAULT_LANGUAGES;
export const LANGUAGE_NAME: Record<string, string> = { en: "English", de: "Deutsch", fr: "Français", es: "Español", it: "Italiano", pl: "Polski", uk: "Українська", ja: "日本語", zh: "中文", ko: "한국어", pt: "Português", tr: "Türkçe" };

export interface Project {
  meta: Record<string, Meta>;
  characters: Record<string, Character>;
  concepts: Record<string, Concept>;
  tiles: Record<string, Tile>;
  flags: Record<string, Flag>;
  npcs: Record<string, NpcDoc>;
}

export type Kind = keyof Project;

export const emptyProject = (): Project => ({ meta: {}, characters: {}, concepts: {}, tiles: {}, flags: {}, npcs: {} });

// Older data kept one English field per line (textEn); it becomes tr.en.
export function upgradeDoc(kind: string, data: unknown): unknown {
  if (kind !== "npcs" || !data) return data;
  const doc = data as NpcDoc;
  let changed = false;
  const fix = (n: GraphNode): GraphNode => {
    const children = n.children.map((e) => ({ ...e, node: fix(e.node) }));
    if (n.kind !== "lines") return { ...n, children } as GraphNode;
    const lines = n.lines.map((l) => {
      const old = l as Line & { textEn?: string };
      if (old.tr && old.textEn === undefined) return l;
      changed = true;
      const { textEn, ...rest } = old;
      return { ...rest, tr: { ...(old.tr ?? {}), ...(textEn ? { en: textEn } : {}) } };
    });
    return { ...n, lines, children };
  };
  const events = doc.events.map((e) => fix(e) as EventNode);
  return changed ? { ...doc, events } : doc;
}

export const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);

// DialogueImport.IdFromName: "old gate" -> OldGate.
export const idFromName = (name: string) =>
  name
    .trim()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");

export const conceptGameId = (c: Concept) => idFromName(c.nameEn);

export const sorted = <T extends { order: number }>(items: Record<string, T>) =>
  Object.values(items).sort((a, b) => a.order - b.order);

export const nextOrder = (items: Record<string, { order: number }>) =>
  Math.max(0, ...Object.values(items).map((i) => i.order)) + 1;

export const tileGameId = (p: Project, t: Tile) => {
  const a = p.concepts[t.a], b = p.concepts[t.b];
  return a && b ? `${conceptGameId(a)}_${conceptGameId(b)}` : "";
};

export const tileLabel = (p: Project, t: Tile | undefined) => {
  if (!t) return "";
  return `#${p.concepts[t.a]?.name ?? "?"} / #${p.concepts[t.b]?.name ?? "?"}`;
};

export const tileByGameId = (p: Project, gameId: string) => Object.values(p.tiles).find((t) => tileGameId(p, t) === gameId);

export const characterName = (p: Project, id: string) => p.characters[id]?.name || id;

export const newNpc = (id: string): NpcDoc => ({ id, knows: [], learnable: [], boards: [], events: [] });

export const newLines = (): LinesNode => ({ id: uid(), kind: "lines", repeat: "Always", lines: [], children: [] });
export const newCond = (): CondNode => ({ id: uid(), kind: "cond", condition: "", children: [] });
export const newEvent = (event: DialogueEvent = "Start"): EventNode => ({ id: uid(), kind: "event", event, tile: "", children: [] });

export function walk(nodes: GraphNode[], visit: (n: GraphNode, parent: GraphNode | null) => void, parent: GraphNode | null = null) {
  for (const n of nodes) {
    visit(n, parent);
    walk(n.children.map((e) => e.node), visit, n);
  }
}

export function findNode(events: EventNode[], id: string): GraphNode | undefined {
  let found: GraphNode | undefined;
  walk(events, (n) => {
    if (n.id === id) found = n;
  });
  return found;
}

export function findParent(events: EventNode[], id: string): GraphNode | null | undefined {
  let found: GraphNode | null | undefined;
  walk(events, (n, parent) => {
    if (n.id === id) found = parent;
  });
  return found;
}

export const isPool = (n: GraphNode) => n.children.some((e) => e.chance != null);

// Chance of each child as the game plays it: blanks share what is left of 100% (DialogueImport), and the results
// are weights (DialogueScript), so a pool that does not add up to 100 is scaled to its real shares.
export function effectiveChances(n: GraphNode): (number | null)[] {
  if (!isPool(n)) return n.children.map(() => null);
  const given = n.children.reduce((s, e) => s + (e.chance ?? 0), 0);
  const empty = n.children.filter((e) => e.chance == null).length;
  const rest = empty === 0 ? 0 : Math.max(0, 100 - given) / empty;
  const raw = n.children.map((e) => e.chance ?? rest);
  const total = raw.reduce((a, b) => a + b, 0);
  return total > 0 ? raw.map((x) => (x / total) * 100) : raw;
}
