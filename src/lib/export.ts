import {
  type EventNode, type GraphNode, type Line, type Project, type Repeat,
  PLAYER, characterName, isPool, languagesOf, localizedName, sorted, tileLabel,
} from "./model";

// Builds the sheets the game importer reads (DialogueImport.cs): Characters, Concepts, Tiles, Flags,
// and one sheet per NPC with the tables Dialogues, Knows, Learnable and Boards. The graph is flattened into
// dialogue rows: top rows win, a chance pool becomes an Event row with Variant rows.

export interface ExportProblem {
  npc: string;
  node: string;
  message: string;
}

// Where a cell of the exported sheets came from: sheet -> row -> graph node or table row id.
export type RowSource = Record<string, Record<number, string>>;

export interface ExportResult {
  sheets: Record<string, string>;
  rows: RowSource;
  groups: Record<string, string>; // game group id (Npc_Row) -> lines node id
  problems: ExportProblem[];
}

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csv = (rows: string[][]) => rows.map((r) => r.map(quote).join(",")).join("\n") + "\n";

const strictness: Record<Repeat, number> = { Always: 0, OncePerCycle: 1, Once: 2 };

interface Group {
  conds: string[];
  lines: Line[];
  repeat: Repeat;
  leaf: string;
  chance: number | null;
}

interface Slot {
  pool: boolean;
  groups: Group[];
}

interface Ctx {
  conds: string[];
  lines: Line[];
  repeat: Repeat;
  leaf: string;
}

class Compiler {
  problems: ExportProblem[] = [];
  constructor(private npc: string) {}

  problem(node: string, message: string) {
    this.problems.push({ npc: this.npc, node, message });
  }

  node(n: GraphNode, ctx: Ctx): Slot[] {
    if (n.kind === "cond") {
      const c = n.condition.trim();
      // Conditions of nested nodes are joined with ", " (and); one with || keeps its own brackets.
      const part = c.includes("||") ? `(${c})` : c;
      return this.children(n, c ? { ...ctx, conds: [...ctx.conds, part] } : ctx);
    }
    if (n.kind === "lines") {
      const lines = n.lines.filter((l) => l.text.trim().length > 0);
      if (n.lines.length > lines.length) this.problem(n.id, "Пустая реплика");
      const repeat = strictness[n.repeat] > strictness[ctx.repeat] ? n.repeat : ctx.repeat;
      const next: Ctx = { conds: ctx.conds, lines: [...ctx.lines, ...lines], repeat, leaf: n.id };
      const slots = this.children(n, next);
      // These lines alone are the fallback when no continuation matches. A continuation without its own
      // condition always matches, so then the fallback can never play and is left out.
      const always = slots.some((s) => s.pool || s.groups[0].conds.length === next.conds.length);
      // "Нет реплик" only for a block with no lines at all; empty lines are already reported above.
      if (next.lines.length === 0) { if (n.lines.length === 0) this.problem(n.id, "Нет реплик"); }
      else if (!always) slots.push({ pool: false, groups: [{ ...next, chance: null }] });
      return slots;
    }
    return this.children(n, ctx);
  }

  children(n: GraphNode, ctx: Ctx): Slot[] {
    if (!isPool(n)) return n.children.flatMap((e) => this.node(e.node, ctx));
    const groups: Group[] = [];
    for (const e of n.children) {
      const slots = this.node(e.node, ctx);
      // A variant that gives nothing (empty lines) already has its own problem; this one is only about branching inside.
      if (slots.length === 0) continue;
      if (slots.length > 1 || slots[0].pool) {
        this.problem(e.node.id, "Вариант с шансом это одна цепочка реплик: в игре внутри него не может быть своих условий или развилок. Поставьте условие выше шанса");
        continue;
      }
      groups.push({ ...slots[0].groups[0], chance: e.chance });
    }
    return groups.length ? [{ pool: true, groups }] : [];
  }
}

const pct = (n: number | null) => (n == null ? "" : `${Math.round(n * 100) / 100}%`);

export function buildSheets(p: Project): ExportResult {
  const sheets: Record<string, string> = {};
  const rows: RowSource = {};
  const groups: Record<string, string> = {};
  const problems: ExportProblem[] = [];
  const characters = sorted(p.characters);
  const tl = (id: string) => tileLabel(p, p.tiles[id]);
  const langs = languagesOf(p);

  const concepts = sorted(p.concepts);
  const nameLanguages = ["en", ...langs.filter((lang) => lang !== "en" && lang !== "ru")];
  const translatedColumns = nameLanguages.map((lang) => "Name_" + lang);
  sheets.Characters = csv([["ID", "Name", ...translatedColumns], ...characters.map((c) => [c.id, c.name, ...nameLanguages.map((lang) => localizedName(c, lang))])]);
  sheets.Concepts = csv([["Name", ...translatedColumns, "Icon"], ...concepts.map((c) => [c.name, ...nameLanguages.map((lang) => localizedName(c, lang)), c.icon])]);
  rows.Characters = Object.fromEntries(characters.map((c, i) => [i + 2, c.id]));
  rows.Concepts = Object.fromEntries(concepts.map((c, i) => [i + 2, c.id]));
  sheets.Tiles = csv([
    ["A", "B", "Note"],
    ...sorted(p.tiles).map((t) => [p.concepts[t.a]?.name ?? "", p.concepts[t.b]?.name ?? "", t.note]),
  ]);
  sheets.Flags = csv([
    ["Flag", "Description", "Initial"],
    ...sorted(p.flags).map((f) => [f.name, f.description, f.initial ? "TRUE" : "FALSE"]),
  ]);

  for (const ch of characters) {
    const doc = p.npcs[ch.id];
    if (!doc) continue;
    const out: string[][] = [];
    const src: Record<number, string> = {};
    const add = (r: string[], source?: string) => {
      out.push(r);
      if (source) src[out.length] = source;
    };

    if (ch.id !== PLAYER) {
      const compiler = new Compiler(ch.id);
      add(["Event", "Tile", "Condition", "Repeat", "Chance", "Speaker", "Text", ...langs.map((x) => `Text_${x}`)]);
      const lineRow = (first: string[], l: Line, source: string) =>
        add([...first, l.speaker ? characterName(p, l.speaker) : "", l.text, ...langs.map((x) => l.tr[x] ?? "")], source);
      for (const ev of doc.events) {
        const tile = ev.tile ? tl(ev.tile) : "";
        const slots = compiler.children(ev as EventNode, { conds: [], lines: [], repeat: "Always", leaf: ev.id });
        for (const slot of slots) {
          let [main, ...variants] = slot.groups;
          let prefix: string[] = [];
          if (slot.pool) {
            prefix = commonPrefix(slot.groups.map((g) => g.conds));
            const plain = slot.groups.find((g) => g.conds.length === prefix.length);
            if (plain) [main, ...variants] = [plain, ...slot.groups.filter((g) => g !== plain)];
            else {
              // Every variant has its own condition: a silent 0% row carries the shared part.
              add([ev.event, tile, prefix.join(", "), "", "0%", "", "…", ...langs.map(() => "")], ev.id);
              main = null as unknown as Group;
            }
          }
          if (main) {
            groups[`${ch.id}_${out.length + 1}`] = main.leaf;
            main.lines.forEach((l, i) =>
              lineRow(i === 0 ? [ev.event, tile, (slot.pool ? prefix : main.conds).join(", "), repeatCell(main.repeat), pct(main.chance)] : ["", "", "", "", ""], l, main.leaf),
            );
          }
          for (const v of variants) {
            groups[`${ch.id}_${out.length + 1}`] = v.leaf;
            v.lines.forEach((l, i) =>
              lineRow(i === 0 ? ["Variant", "", v.conds.slice(prefix.length).join(", "), repeatCell(v.repeat), pct(v.chance)] : ["", "", "", "", ""], l, v.leaf),
            );
          }
          add([]);
        }
      }
      problems.push(...compiler.problems);
      add([]);
    }

    add(["Tile", "Condition"]);
    for (const r of doc.knows) add([tl(r.tile), r.condition], r.id);
    add([]);
    if (ch.id !== PLAYER) {
      add(["Tile", "From", "Condition"]);
      for (const r of doc.learnable) add([tl(r.tile), r.from, r.condition], r.id);
      add([]);
      add(["Board", "Condition"]);
      for (const r of doc.boards) add([r.board || "", r.condition], r.id);
    }
    sheets[ch.id] = csv(out);
    rows[ch.id] = src;
  }
  return { sheets, rows, groups, problems };
}

const repeatCell = (r: Repeat) => (r === "Always" ? "" : r);

function commonPrefix(lists: string[][]) {
  const first = lists[0] ?? [];
  let n = 0;
  while (n < first.length && lists.every((l) => l[n] === first[n])) n++;
  return first.slice(0, n);
}
