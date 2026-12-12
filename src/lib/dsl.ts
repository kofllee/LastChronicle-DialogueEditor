import {
  type Edge, type EventNode, type GraphNode, type LinesNode, type Project, type Repeat,
  EVENTS, newCond, newLines, sorted, tileLabel, uid,
} from "./model";

// Text form of an NPC's dialogue graph. Two spaces of indent per level.
//
//   Start                         event (tile events: "TilePlayed #Свеча / #Ночь")
//     if time=night               condition; its children are indented below
//       Варен: Ночь.              lines: consecutive speech lines form one block
//         en: Night.              translation of the line above
//       > Ветер стихает.          stage direction
//         if flag:GateOpen        continuation: plays after the lines above when the condition holds
//           Варен: Ворота открыты.
//     60% Варен: Привет.          a chance makes the siblings a pool
//     40% @once                   @once / @cycle: plays once / once per cycle (before the lines)
//       ...
//     ---                         starts a new block at the same level

export interface Diagnostic {
  line: number; // 1-based
  message: string;
}

const REPEAT_MARK: Record<Repeat, string> = { Always: "@always", Once: "@once", OncePerCycle: "@cycle" };
const MARK_REPEAT: Record<string, Repeat> = { "@always": "Always", "@once": "Once", "@cycle": "OncePerCycle" };

function speakerToken(p: Project, id: string) {
  const c = p.characters[id];
  if (!c) return id;
  const sameName = Object.values(p.characters).filter((o) => o.name === c.name).length;
  return c.name && sameName === 1 ? c.name : c.id;
}

export function toText(p: Project, events: EventNode[]): string {
  const out: string[] = [];
  const pad = (n: number) => "  ".repeat(n);
  const pct = (e: Edge) => (e.chance != null ? `${Math.round(e.chance * 100) / 100}% ` : "");

  const children = (parent: GraphNode, depth: number) => {
    let prevLines = false;
    for (const e of parent.children) {
      const n = e.node;
      const prefix = pct(e);
      if (n.kind === "cond") {
        out.push(`${pad(depth)}${prefix}if ${n.condition}`.trimEnd());
        children(n, depth + 1);
        prevLines = false;
      } else if (n.kind === "lines") {
        if (prevLines && !prefix) out.push(`${pad(depth)}---`);
        let first = prefix;
        if (n.repeat !== "Always" || n.lines.length === 0) {
          out.push(`${pad(depth)}${first}${REPEAT_MARK[n.repeat]}`);
          first = "";
        }
        for (const l of n.lines) {
          out.push(`${pad(depth)}${first}${l.speaker ? `${speakerToken(p, l.speaker)}: ` : "> "}${l.text}`);
          for (const [lang, t] of Object.entries(l.tr)) if (t) out.push(`${pad(depth + 1)}${lang}: ${t}`);
          first = "";
        }
        children(n, depth + 1);
        prevLines = n.children.length === 0;
      }
    }
  };

  for (const ev of events) {
    out.push(ev.tile ? `${ev.event} ${tileLabel(p, p.tiles[ev.tile])}` : ev.event);
    children(ev, 1);
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

interface Row {
  line: number;
  indent: number;
  text: string;
}

export function fromText(p: Project, text: string, previous: EventNode[]): { events: EventNode[]; diagnostics: Diagnostic[]; lines: Record<string, number> } {
  const diagnostics: Diagnostic[] = [];
  const at = new Map<GraphNode, number>();
  const rows: Row[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const expanded = raw.replace(/\t/g, "  ");
    const body = expanded.trim();
    if (!body || body.startsWith("//")) return;
    rows.push({ line: i + 1, indent: expanded.length - expanded.trimStart().length, text: body });
  });

  const speakers = new Map<string, string>();
  for (const c of sorted(p.characters)) {
    speakers.set(c.id.toLowerCase(), c.id);
    if (c.name) speakers.set(c.name.toLowerCase(), c.id);
  }
  const tiles = new Map<string, string>();
  const norm = (s: string) => s.replace(/\s+/g, "").replace(/ё/g, "е").toLowerCase();
  for (const t of Object.values(p.tiles)) {
    tiles.set(norm(tileLabel(p, t)), t.id);
    const [a, b] = [p.concepts[t.a]?.name, p.concepts[t.b]?.name];
    tiles.set(norm(`#${b} / #${a}`), t.id);
  }

  let i = 0;
  const block = (indent: number): Edge[] => {
    const edges: Edge[] = [];
    let current: LinesNode | null = null;
    while (i < rows.length && rows[i].indent >= indent) {
      const row = rows[i];
      if (row.indent > indent) {
        diagnostics.push({ line: row.line, message: "Лишний отступ" });
        i++;
        continue;
      }
      let body = row.text;
      let chance: number | null = null;
      const m = /^(\d+(?:[.,]\d+)?)\s*%\s*(.*)$/.exec(body);
      if (m) {
        chance = parseFloat(m[1].replace(",", "."));
        body = m[2];
      }
      i++;
      if (body === "---") {
        current = null;
        continue;
      }
      if (body === "if" || body.startsWith("if ")) {
        const node = newCond();
        at.set(node, row.line);
        node.condition = body.slice(2).trim();
        if (i < rows.length && rows[i].indent > indent) node.children = block(rows[i].indent);
        edges.push({ chance, node });
        current = null;
        continue;
      }
      if (body in MARK_REPEAT) {
        current = newLines();
        at.set(current, row.line);
        current.repeat = MARK_REPEAT[body];
        edges.push({ chance, node: current });
        continue;
      }
      let speaker = "", said = "";
      if (body.startsWith(">")) said = body.slice(1).trim();
      else {
        const s = /^([^:]{1,40}):\s*(.*)$/.exec(body);
        if (!s) {
          diagnostics.push({ line: row.line, message: "Ожидается «Имя: текст», «> описание», «if условие» или событие" });
          continue;
        }
        const id = speakers.get(s[1].trim().toLowerCase());
        if (!id) {
          diagnostics.push({ line: row.line, message: `Нет персонажа «${s[1].trim()}»` });
          continue;
        }
        speaker = id;
        said = s[2];
      }
      if (chance != null || !current || current.children.length > 0) {
        current = newLines();
        at.set(current, row.line);
        edges.push({ chance, node: current });
      }
      const line = { id: uid(), speaker, text: said, tr: {} as Record<string, string> };
      current.lines.push(line);
      // Translations follow the line, one per language: "en: …", "de: …".
      let tr: RegExpExecArray | null;
      while (i < rows.length && rows[i].indent > indent && (tr = /^([a-z]{2}(?:-[a-z]{2})?):\s?(.*)$/i.exec(rows[i].text))) {
        line.tr[tr[1].toLowerCase()] = tr[2].trim();
        i++;
      }
      if (i < rows.length && rows[i].indent > indent) current.children = block(rows[i].indent);
    }
    return edges;
  };

  const events: EventNode[] = [];
  while (i < rows.length) {
    const row = rows[i++];
    if (row.indent > 0) {
      diagnostics.push({ line: row.line, message: "Сначала событие: " + EVENTS.join(", ") });
      continue;
    }
    const [name, ...rest] = row.text.split(/\s+/);
    const event = EVENTS.find((e) => e.toLowerCase() === name.toLowerCase());
    if (!event) {
      diagnostics.push({ line: row.line, message: `Неизвестное событие «${name}»` });
      while (i < rows.length && rows[i].indent > 0) i++;
      continue;
    }
    let tile = "";
    if (rest.length) {
      tile = tiles.get(norm(rest.join(" "))) ?? "";
      if (!tile) diagnostics.push({ line: row.line, message: `Нет фишки ${rest.join(" ")}` });
    }
    const node: EventNode = { id: uid(), kind: "event", event, tile, children: [] };
    at.set(node, row.line);
    if (i < rows.length && rows[i].indent > 0) node.children = block(rows[i].indent);
    events.push(node);
  }
  keepIds(events, previous);
  const lines: Record<string, number> = {};
  for (const [n, line] of at) lines[n.id] = line;
  return { events, diagnostics, lines };
}

// Same position and kind keep their ids (selection and references survive text edits).
function keepIds(next: GraphNode[], prev: GraphNode[]) {
  next.forEach((n, k) => {
    const o = prev[k];
    if (!o || o.kind !== n.kind) return;
    n.id = o.id;
    if (n.kind === "lines" && o.kind === "lines") n.lines.forEach((l, j) => o.lines[j] && (l.id = o.lines[j].id));
    keepIds(n.children.map((e) => e.node), o.children.map((e) => e.node));
  });
}
