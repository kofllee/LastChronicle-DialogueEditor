import { useEffect, useMemo, useState } from "react";
import { engine, type Issue } from "./engine";
import { buildSheets } from "./export";
import { type GraphNode, type Project, languagesOf, localizedName, sorted, walk } from "./model";

// Problems found by the export (graph shape) and by the game's own importer, mapped back to nodes and rows.
type NameTarget = { page: "characters" | "concepts"; id: string; field: string };
type EditorIssue = Issue & { node?: string; npc?: string; target?: NameTarget };

export interface Validation {
  byNode: Record<string, string[]>;
  issues: EditorIssue[];
  summary: string;
  pending: boolean;
  failed: boolean;
}

const MESSAGES: [RegExp, string][] = [
  [/flag '(.+?)' is not on sheet '[^']*'/, "Нет флага $1"],
  [/concept '(.+?)' is not on sheet '[^']*'/, "Нет концепта $1"],
  [/tile (.+?) is not on sheet '[^']*'/, "Нет фишки $1"],
  [/^translation '(.+?)': (\d+) of (\d+) texts missing, Russian text will be used$/, "Перевод $1: нет $2 из $3 текстов, вместо них будет русский текст"],
  [/start cell '(\d)' is set twice/, "Клетка старта $1 стоит дважды"],
  [/start cells '1' and '2' must be neighbours/, "Клетки старта 1 и 2 должны стоять рядом"],
  [/start needs both cells '1' and '2'/, "Для старта нужны обе клетки, 1 и 2"],
  [/^empty$/, "Пусто"],
  [/empty value in '(.+?)'/, "Пустое значение в «$1»"],
  [/unknown condition '(.+?)'/, "Непонятное условие «$1»"],
  [/unbalanced parentheses: missing '\)'/, "Не хватает закрывающей скобки"],
  [/unbalanced parentheses: extra '\)'/, "Лишняя закрывающая скобка"],
  [/condition ends with an operator/, "Условие обрывается на && или ||"],
  [/missing condition before '(.+?)'/, "Перед «$1» нет условия"],
  [/unexpected '(.+?)'/, "Лишнее «$1»"],
  [/unknown time of day '(.+?)'/, "Неизвестное время «$1»"],
  [/the other variants already take 100%: this one never plays/, "Остальные ветки уже забрали 100%: эта не сыграет"],
  [/no board rows: the default board is used/, "Нет поля: будет поле 10×4"],
  [/character '(.+)' has no sheet: it has no dialogues/, "У $1 нет диалогов"],
  [/'(.+?)' is not on sheet 'Characters'/, "Нет персонажа $1"],
  [/row (\d+) has (\d+) cells, expected (\d+)/, "В строке $1 поля $2 клеток, нужно $3"],
];

// A row error about a condition belongs to the "if" node that has that condition, not to the lines below it.
function conditionNode(p: Project, npc: string, leaf: string, message: string): string {
  const doc = p.npcs[npc];
  if (!doc) return leaf;
  const parent = new Map<string, GraphNode | null>();
  walk(doc.events, (n, up) => parent.set(n.id, up));
  const name = /'([^']+)'/.exec(message)?.[1] ?? /tile (\S+)/.exec(message)?.[1];
  let fallback: string | null = null;
  for (let id: string | undefined = leaf; id; ) {
    const up = parent.get(id);
    const n = id === leaf ? undefined : findIn(doc.events, id);
    if (n?.kind === "cond") {
      if (name && n.condition.replace(/\s+/g, "").includes(name.replace(/\s+/g, ""))) return n.id;
      fallback ??= n.id;
    }
    id = up?.id;
  }
  return fallback ?? leaf;
}

function findIn(events: GraphNode[], id: string): GraphNode | undefined {
  let found: GraphNode | undefined;
  walk(events, (n) => {
    if (n.id === id) found = n;
  });
  return found;
}

// The first line without a translation into this language, so the warning can lead to it.
function missingTranslation(p: Project, lang: string): { npc: string; node: string } | undefined {
  for (const [npc, doc] of Object.entries(p.npcs)) {
    let node: string | undefined;
    walk(doc.events, (n) => {
      if (!node && n.kind === "lines" && n.lines.some((l) => l.text.trim() && !l.tr[lang]?.trim())) node = n.id;
    });
    if (node) return { npc, node };
  }
}

export const translate = (m: string) => {
  for (const [re, ru] of MESSAGES) if (re.test(m)) return m.replace(re, ru);
  return m;
};

let lastByNode: { json: string; value: Record<string, string[]> } = { json: "{}", value: {} };
let last: { key: string; result: { issues: Issue[]; summary: string } } | null = null;

export function useValidation(p: Project, enabled = true): Validation {
  const built = useMemo(() => buildSheets(p), [p]);
  const key = useMemo(() => JSON.stringify(built.sheets), [built]);
  // The last result is kept between pages: opening a character shows problems at once, without a second render.
  const [result, setResult] = useState<{ issues: Issue[]; summary: string } | null>(() => last?.result ?? null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [pending, setPending] = useState(() => last?.key !== key);

  useEffect(() => {
    if (!enabled) return;
    if (last?.key === key) {
      setResult(last.result);
      setPending(false);
      return;
    }
    setFailedKey(null);
    setPending(true);
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await engine.validate(built.sheets);
        last = { key, result: r };
        if (live) setResult(r);
      } catch (e) {
        console.error("validation", e);
        if (live) {
          setResult(null);
          setFailedKey(key);
        }
      } finally {
        if (live) setPending(false);
      }
    }, 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [built, key, enabled]);

  return useMemo(() => {
    const byNode: Record<string, string[]> = {};
    const add = (id: string | undefined, m: string) => id && (byNode[id] ??= []).push(m);
    for (const x of built.problems) add(x.node, x.message);
    const issues: EditorIssue[] = (result?.issues ?? [])
      // The Player sheet is read by the game only after the starting-tiles import change; the warning is expected.
      .filter((i) => !(i.sheet === "Player" && /sheet is skipped/.test(i.message)))
      .map((i) => {
        const leaf = built.rows[i.sheet]?.[i.row];
        const page = i.sheet === "Characters" ? "characters" : i.sheet === "Concepts" ? "concepts" : null;
        if (page) return { ...i, message: translate(i.message), target: leaf ? { page, id: leaf, field: i.column } : undefined };
        const node = leaf && /Condition/i.test(i.column) ? conditionNode(p, i.sheet, leaf, i.message) : leaf;
        const message = translate(i.message);
        const lang = /^translation '(.+?)'/.exec(i.message)?.[1];
        const missing = lang ? missingTranslation(p, lang) : undefined;
        if (missing) return { ...i, message, ...missing };
        if (node) add(node, message);
        return { ...i, message, node, npc: built.rows[i.sheet] ? i.sheet : undefined };
      });
    for (const x of built.problems)
      issues.unshift({ severity: "error", sheet: x.npc, row: 0, column: "", message: x.message, node: x.node, npc: x.npc });
    const locales = languagesOf(p).filter((lang) => lang !== "ru");
    for (const page of ["characters", "concepts"] as const) {
      const entries = page === "characters" ? sorted(p.characters) : sorted(p.concepts);
      for (const [index, entry] of entries.entries()) {
        if (!entry.name.trim()) continue;
        for (const lang of locales) {
          if (page === "concepts" && lang === "en") continue; // The importer reports the required game ID.
          if (localizedName(entry, lang).trim()) continue;
          const column = "Name_" + lang;
          issues.push({
            severity: "warning", sheet: page === "characters" ? "Characters" : "Concepts", row: index + 2, column,
            message: "«" + entry.name + "»: нет перевода имени (" + lang + ")",
            target: { page, id: entry.id, field: column },
          });
        }
      }
    }
    // Same problems as before keep the same object, so graph nodes do not re-render for nothing.
    const json = JSON.stringify(byNode);
    const stable = json === lastByNode.json ? lastByNode.value : (lastByNode = { json, value: byNode }).value;
    const failed = failedKey === key;
    return { byNode: stable, issues, summary: result?.summary ?? "", pending: pending || (!failed && last?.key !== key), failed };
  }, [built, result, pending, failedKey, p, key]);
}
