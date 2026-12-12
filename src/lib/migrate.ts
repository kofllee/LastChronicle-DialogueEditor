import { engine, type Parsed } from "./engine";
import {
  type CondNode, type DialogueEvent, type Edge, type EventNode, type LinesNode, type Project, type Repeat,
  PLAYER, emptyProject, newNpc, uid,
} from "./model";

function translationColumns(csv: string | undefined, key: string, base: string): string[] {
  if (!csv) return [];
  const header = parseCsv(csv).find((row) => row.some((value) => value.trim().toLowerCase() === key));
  const pattern = new RegExp("^" + base + "[ _]([a-z]{2}(?:-[a-z]{2,4})?)$", "i");
  return (header ?? []).flatMap((value) => {
    const lang = pattern.exec(value.trim())?.[1].toLowerCase();
    return lang && lang !== "ru" ? [lang] : [];
  });
}

function importedNames(values: Record<string, string> | undefined, languages: string[]) {
  return Object.fromEntries(languages.flatMap((lang) => {
    const value = values?.["Name_" + lang];
    return value ? [[lang, value]] : [];
  }));
}

// Loads the old narrative spreadsheet (CSV sheets, as the game importer reads them) into the editor.
// The game's importer parses it (engine.parse), then dialogue groups are turned back into graphs.

const PALETTE = ["#D5E5FB", "#F8D7D7", "#D6F0D8", "#FCE2CC", "#E8DAF5", "#FCEFC2", "#DCDDF7", "#F8D9E8", "#E3E5E8"];

// Extra columns the importer does not keep (descriptions, notes, colors).
function extraColumns(csv: string | undefined, key: string, columns: string[]) {
  const result = new Map<string, Record<string, string>>();
  if (!csv) return result;
  const rows = parseCsv(csv);
  const norm = (s: string) => s.trim().toLowerCase();
  const header = rows.findIndex((r) => r.map(norm).includes(norm(key)));
  if (header < 0) return result;
  const columnsInFile = rows[header].map((value) => norm(value).replace(/^name (?=[a-z]{2}(?:-[a-z]{2,4})?$)/, "name_"));
  const idx = (c: string) => columnsInFile.indexOf(norm(c));
  for (const r of rows.slice(header + 1)) {
    if (r.every((v) => !v.trim())) break;
    const k = r[idx(key)]?.trim();
    if (k) result.set(k, Object.fromEntries(columns.map((c) => [c, idx(c) >= 0 ? (r[idx(c)] ?? "").trim() : ""])));
  }
  return result;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export async function projectFromSheets(sheets: Record<string, string>): Promise<{ project: Project; parsed: Parsed }> {
  // The game ignores the Player sheet. It stores the simulator's starting hand.
  const { [PLAYER]: hand, ...gameSheets } = sheets;
  const parsed = await engine.parse(gameSheets);
  const p = emptyProject();

  const characterLanguages = translationColumns(sheets.Characters, "id", "Name").filter((lang) => lang !== "en");
  const conceptLanguages = translationColumns(sheets.Concepts, "name", "Name").filter((lang) => lang !== "en");
  const languages = [...new Set(["en", ...characterLanguages, ...conceptLanguages,
    ...parsed.npcs.flatMap(({ id }) => translationColumns(sheets[id], "text", "Text")),
  ])];
  p.meta.project = { id: "project", languages };
  const chars = extraColumns(sheets.Characters, "ID", ["Color", ...characterLanguages.map((lang) => "Name_" + lang)]);
  const concepts = extraColumns(sheets.Concepts, "Name", conceptLanguages.map((lang) => "Name_" + lang));
  parsed.npcs.forEach((n, i) => {
    p.characters[n.id] = { id: n.id, name: n.name, nameEn: n.nameEn, names: importedNames(chars.get(n.id), characterLanguages), color: chars.get(n.id)?.Color || PALETTE[i % PALETTE.length], order: i };
    p.npcs[n.id] = newNpc(n.id);
  });

  const conceptByGameId = new Map<string, string>();
  parsed.concepts.forEach((c, i) => {
    const id = uid();
    conceptByGameId.set(c.id, id);
    p.concepts[id] = { id, name: c.name, nameEn: c.nameEn, names: importedNames(concepts.get(c.name), conceptLanguages), icon: c.icon, order: i };
  });

  const notes = extraColumns(sheets.Tiles, "A", ["B", "Note"]);
  const tileByGameId = new Map<string, string>();
  parsed.tiles.forEach((t, i) => {
    const id = uid();
    tileByGameId.set(t.id, id);
    const a = p.concepts[conceptByGameId.get(t.a)!], b = p.concepts[conceptByGameId.get(t.b)!];
    const note = [...notes.entries()].find(([k, v]) => k === a?.name && v.B === b?.name)?.[1].Note ?? "";
    p.tiles[id] = { id, a: conceptByGameId.get(t.a) ?? "", b: conceptByGameId.get(t.b) ?? "", note, order: i };
  });

  const flagInfo = extraColumns(sheets.Flags, "Flag", ["Description"]);
  parsed.flags.forEach((f, i) => {
    const id = uid();
    p.flags[id] = { id, name: f.name, description: flagInfo.get(f.name)?.Description ?? "", initial: f.initial, order: i };
  });

  // Conditions keep the game syntax; tile IDs are shown as #Concept / #Concept.
  const label = (tileGameId: string) => {
    const t = p.tiles[tileByGameId.get(tileGameId) ?? ""];
    return t ? `#${p.concepts[t.a]?.name} / #${p.concepts[t.b]?.name}` : tileGameId;
  };
  const cond = (c: string) => c.replace(/(knows|npcKnows):([\p{L}\p{N}]+_[\p{L}\p{N}]+)/gu, (_, k, id) => `${k}:${label(id)}`);
  const byPriority = <T extends { priority: number }>(rows: T[]) => [...rows].sort((a, b) => b.priority - a.priority);

  if (hand && p.npcs[PLAYER]) {
    const entries = parseCsv(hand);
    const header = entries.findIndex((r) => r[0]?.trim().toLowerCase() === "tile");
    const keys = new Map([...tileByGameId.keys()].map((id) => [label(id), id]));
    if (header >= 0) for (const [index, cells] of entries.entries()) {
      if (index <= header || !cells[0]?.trim()) continue;
      const key = cells[0].trim();
      const tile = tileByGameId.get(keys.get(key) ?? key);
      if (tile) p.npcs[PLAYER].knows.push({ id: uid(), tile, condition: cells[1]?.trim() ?? "" });
      else parsed.issues.push({ severity: "error", sheet: PLAYER, row: index + 1, column: "Tile", message: "Неизвестная фишка: " + key });
    }
  }
  for (const r of byPriority(parsed.knows))
    p.npcs[r.npc]?.knows.push({ id: uid(), tile: tileByGameId.get(r.value) ?? "", condition: cond(r.condition) });
  for (const r of byPriority(parsed.learnable))
    p.npcs[r.npc]?.learnable.push({ id: uid(), tile: tileByGameId.get(r.value) ?? "", from: r.from, condition: cond(r.condition) });
  for (const r of byPriority(parsed.boards))
    p.npcs[r.npc]?.boards.push({ id: uid(), board: r.value, condition: cond(r.condition) });

  // Triggers of one priority form one sheet entry: an Event row and its Variant rows (a chance pool).
  for (const npc of Object.keys(p.npcs)) {
    if (npc === PLAYER) continue;
    const triggers = parsed.triggers.filter((t) => t.npc === npc);
    const priorities = [...new Set(triggers.map((t) => t.priority))].sort((a, b) => b - a);
    for (const priority of priorities) {
      const set = triggers.filter((t) => t.priority === priority);
      const main = set[0];
      const ev: EventNode = { id: uid(), kind: "event", event: main.event as DialogueEvent, tile: main.tile ? tileByGameId.get(main.tile) ?? "" : "", children: [] };
      const lines = (group: string): LinesNode => ({
        id: uid(), kind: "lines", repeat: "Always", children: [],
        lines: parsed.lines.filter((l) => l.group === group).sort((a, b) => a.step - b.step)
          .map((l) => ({ id: uid(), speaker: l.speaker, text: l.text, tr: { ...l.tr } })),
      });
      const wrap = (condition: string, node: LinesNode): LinesNode | CondNode =>
        condition ? { id: uid(), kind: "cond", condition: cond(condition), children: [{ chance: null, node }] } : node;

      if (set.length === 1) {
        const l = { ...lines(main.group), repeat: main.repeat as Repeat };
        ev.children.push({ chance: null, node: wrap(main.condition, l) });
      } else {
        const pool: Edge[] = set.map((t) => {
          const own = t === main ? "" : t.condition.slice(main.condition.length).replace(/^,\s*/, "");
          const l = { ...lines(t.group), repeat: t.repeat as Repeat };
          return { chance: t.weight / 100, node: wrap(own, l) };
        });
        // A pool always gets its own condition node (empty = always), so it stays a pool next to ordered siblings.
        ev.children.push({ chance: null, node: { id: uid(), kind: "cond", condition: cond(main.condition), children: pool } });
      }
      // Consecutive rows of the same event and tile become one event node: order (priority) is kept.
      const last = p.npcs[npc].events.at(-1);
      if (last && last.event === ev.event && last.tile === ev.tile) last.children.push(...ev.children);
      else p.npcs[npc].events.push(ev);
    }
  }
  return { project: p, parsed };
}
