import { useDeferredCommit } from "@/lib/store";
import { InGraph } from "@/lib/popup-scale";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { autocompletion, startCompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic as CmDiagnostic, forceLinting, linter, lintGutter } from "@codemirror/lint";
import { Transaction, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder, tooltips } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { basicSetup, minimalSetup } from "codemirror";
import { engine, loadEngine, useEngineStatus } from "@/lib/engine";
import { EVENTS, PHASES, PHASE_LABEL, type Project, sorted, tileLabel } from "@/lib/model";
import { cn } from "@/lib/utils";

// Condition syntax of the game (DialogueConditions.cs) with completion and the game's own check.

const PREFIXES: [string, string][] = [
  ["time=", "время суток"],
  ["flag:", "флаг установлен"],
  ["!flag:", "флаг не установлен"],
  ["knows:", "игрок знает фишку"],
  ["!knows:", "игрок не знает фишку"],
  ["npcKnows:", "персонаж знает фишку"],
  ["cycle>=", "цикл не меньше"],
  ["lastTopic:", "последняя тема"],
];
// Picking a prefix opens the next list (phases, flags, tiles) right away.
const reopen = (view: EditorView) => setTimeout(() => startCompletion(view), 0);

function conditionCompletions(p: Project, ctx: CompletionContext) {
  const before = ctx.state.sliceDoc(0, ctx.pos);
  // The part being typed starts after the last separator: , ; && || or a bracket.
  const sep = /(,|;|&&|\|\||\(|\))(?![^]*(,|;|&&|\|\||\(|\)))/.exec(before);
  const start = sep ? sep.index + sep[0].length : 0;
  const raw = before.slice(start).replace(/^\s*/, "");
  const part = raw.replace(/^!\s*/, "");
  const from = ctx.pos - part.length;
  const values = (prefix: string, items: Completion[]) => ({ from: from + prefix.length, options: items, validFor: /^[^,]*$/ });
  const m = /^(time=|время=|flag:|флаг:|knows:|знает:|npcKnows:|lastTopic:|тема:)(.*)$/i.exec(part);
  if (m) {
    const k = m[1].toLowerCase();
    if (k.startsWith("time") || k.startsWith("время")) {
      const done = m[2].lastIndexOf("|") + 1;
      return { from: from + m[1].length + done, options: PHASES.map((x, i) => ({ label: x, detail: PHASE_LABEL[x], boost: 9 - i, type: "constant" })) };
    }
    if (k.startsWith("flag") || k.startsWith("флаг"))
      return values(m[1], sorted(p.flags).map((f) => ({ label: f.name, detail: f.description, type: "variable" })));
    if (k.startsWith("lasttopic") || k.startsWith("тема"))
      return values(m[1], sorted(p.concepts).map((c) => ({ label: c.nameEn, detail: c.name, type: "constant" })));
    return values(m[1], sorted(p.tiles).map((t) => ({ label: tileLabel(p, t), type: "constant" })));
  }
  const afterSep = /(,|;|&&|\|\||\(|!)\s*$/.test(before);
  if (!ctx.explicit && part.length === 0 && !afterSep && before.trim().length > 0) return null;
  const next = before.trim().length > 0 && !afterSep ? ", " : "";
  const options = PREFIXES.filter(([x]) => !raw.startsWith("!") || !x.startsWith("!")).map(([label, detail], i) => ({
    label,
    detail,
    boost: 99 - i,
    type: "keyword",
    apply: (view: EditorView, _c: Completion, a: number, b: number) => {
      view.dispatch({ changes: { from: a, to: b, insert: next + label }, selection: { anchor: a + next.length + label.length } });
      if (!label.startsWith("cycle")) reopen(view);
    },
  }));
  return { from: ctx.pos - raw.length, options, validFor: /^!?[\w=:>]*$/ };
}

export function conditionProblems(p: Project, text: string): string[] {
  if (!text.trim()) return [];
  const error = engine.checkCondition(text);
  if (error) return [error];
  const flags = new Set(Object.values(p.flags).map((f) => f.name));
  const tiles = new Set(Object.values(p.tiles).map((t) => tileLabel(p, t).replace(/\s+/g, "")));
  const out: string[] = [];
  for (const raw of text.split(/[,;()]|&&|\|\|/)) {
    const part = raw.trim().replace(/^!\s*/, "");
    const f = /^(?:flag|флаг):(.+)$/i.exec(part);
    if (f && !flags.has(f[1].trim())) out.push(`Нет флага ${f[1].trim()}`);
    const k = /^(?:knows|знает|npcKnows):(.+)$/i.exec(part);
    if (k && k[1].includes("/") && !tiles.has(k[1].replace(/\s+/g, ""))) {
      const [a, b] = k[1].split("/").map((s) => s.trim());
      if (!tiles.has(`${b}/${a}`.replace(/\s+/g, ""))) out.push(`Нет фишки ${k[1].trim()}`);
    }
  }
  return out;
}

// One set of token rules for the editor and for the static view shown when the field is not hovered.
const CONDITION_TOKENS: [RegExp, string][] = [
  [/^(?:&&|\|\||[()!])/, "operator"],
  [/^(?:time=|время=|cycle|цикл)/i, "keyword"],
  [/^(?:flag|флаг|knows|знает|npcKnows|lastTopic|тема):/i, "keyword"],
  [/^#[^\s/,]+/, "string"],
  [/^[,;|/]/, "punctuation"],
  [/^(?:>=|<=|!=|==|=|<|>)\s*\d+/, "number"],
];

const conditionLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    for (const [re, type] of CONDITION_TOKENS) if (stream.match(re)) return type;
    stream.next();
    return "variableName";
  },
});

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--hl-kw)" },
  { tag: tags.operator, color: "var(--hl-op)", fontWeight: "600" },
  { tag: tags.string, color: "var(--hl-str)" },
  { tag: tags.number, color: "var(--hl-num)" },
  { tag: tags.variableName, color: "var(--hl-var)" },
  { tag: tags.punctuation, color: "var(--hl-punct)" },
  { tag: tags.comment, color: "var(--hl-punct)", fontStyle: "italic" },
  { tag: tags.heading, color: "var(--hl-head)", fontWeight: "600" },
  { tag: tags.labelName, color: "var(--hl-label)", fontWeight: "600" },
  { tag: tags.meta, color: "var(--hl-meta)" },
  { tag: tags.quote, color: "var(--hl-quote)", fontStyle: "italic" },
]);

function useEditor(make: (onDoc: (s: string) => void) => Extension[], value: string, onChange: (s: string) => void, deps: unknown[]) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: value, extensions: make((s) => change.current(s)) }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      const old = v.state.doc.toString();
      let start = 0, tail = 0;
      while (start < old.length && old[start] === value[start]) start++;
      while (tail < Math.min(old.length, value.length) - start && old[old.length - tail - 1] === value[value.length - tail - 1]) tail++;
      v.dispatch({
        changes: { from: start, to: old.length - tail, insert: value.slice(start, value.length - tail) },
        annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
      });
    }
  }, [value]);
  return [host, view] as const;
}

type ConditionProps = { p: Project; value: string; onChange: (v: string) => void; placeholder?: string; className?: string };

// Shown as highlighted text; the CodeMirror editor is created only while the field is being edited.
// A graph has dozens of these, and creating an editor for each made opening a character slow.
export function ConditionInput(props: ConditionProps) {
  // "hover": the real editor is under the mouse already, so a click places the caret and a drag selects text
  // natively; "edit": it has focus. Without either the field is plain highlighted text (cheap on big graphs).
  const [mode, setMode] = useState<"off" | "hover" | "edit">("off");
  const focus = useRef(false);
  const engineReady = useEngineStatus((s) => s.main === "ready");
  const problems = useMemo(() => (mode !== "off" ? [] : conditionProblems(props.p, props.value)), [mode, props.p, props.value, engineReady]);
  if (mode !== "off")
    return (
      <div data-condition data-editor-field="condition" className={cn("min-w-0", props.className)} onMouseLeave={() => !focus.current && setMode("off")}>
        <ConditionEditor {...props} className="w-full" autoFocus={mode === "edit"} onFocus={() => ((focus.current = true), setMode("edit"))} onDone={() => ((focus.current = false), setMode("off"))} />
      </div>
    );
  return (
    <div
      data-condition data-editor-field="condition" role="textbox"
      tabIndex={0}
      title={problems.join("\n") || undefined}
      onMouseEnter={() => setMode("hover")}
      onFocus={() => setMode("edit")}
      className={cn(
        "nodrag nopan min-w-0 cursor-text truncate rounded-md border bg-background px-1.5 py-[3px] font-mono text-[0.8125rem] leading-[1.4] whitespace-pre",
        problems.length && "border-red-400 underline decoration-red-500 decoration-wavy underline-offset-2",
        props.className,
      )}
    >
      {props.value ? highlightCondition(props.value) : <span className="text-muted-foreground">{props.placeholder ?? "всегда"}</span>}
    </div>
  );
}

const TOKEN_COLOR: Record<string, string> = {
  operator: "var(--hl-op)", keyword: "var(--hl-kw)", string: "var(--hl-str)", punctuation: "var(--hl-punct)", number: "var(--hl-num)", variableName: "var(--hl-var)",
};

// Static colors that match the editor: same tokens, one character of a name at a time merged into runs.
function highlightCondition(text: string) {
  const out: React.ReactNode[] = [];
  let i = 0, run = "", runType = "";
  const flush = () => {
    if (run) out.push(<span key={out.length} style={{ color: TOKEN_COLOR[runType] }}>{run}</span>);
    run = "";
  };
  const push = (t: string, type: string) => {
    if (type !== runType) flush();
    runType = type;
    run += t;
  };
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) { push(space[0], runType); i += space[0].length; continue; }
    const hit = CONDITION_TOKENS.map(([re, type]) => [re.exec(rest), type] as const).find(([m]) => m);
    if (hit) { flush(); push(hit[0]![0], hit[1]); flush(); i += hit[0]![0].length; continue; }
    push(text[i], "variableName");
    i++;
  }
  flush();
  return out;
}

function ConditionEditor({ p, value, onChange, placeholder = "всегда", className, onDone, onFocus, autoFocus }: ConditionProps & { onDone: () => void; onFocus: () => void; autoFocus: boolean }) {
  const commit = useDeferredCommit<string>(onChange);
  const done = useRef(onDone);
  done.current = onDone;
  const focused = useRef(onFocus);
  focused.current = onFocus;
  const project = useRef(p);
  project.current = p;
  const inGraph = useContext(InGraph);
  const editor = useEditor(
    (onDoc) => [
      minimalSetup,
      tooltips({ parent: document.body }),
      // In the graph the hint list follows the zoom (the editor is created again on each hover).
      ...(inGraph ? [EditorView.theme({ ".cm-tooltip > *": { zoom: "var(--graph-zoom, 1)" } })] : []), // the inner list: zoom on the tooltip itself would also multiply its left/top
      EditorState.transactionFilter.of((tr) => (tr.newDoc.lines > 1 ? [] : tr)),
      keymap.of([{ key: "Enter", run: (v) => (v.contentDOM.blur(), true) }]),
      conditionLanguage,
      syntaxHighlighting(highlight),
      cmPlaceholder(placeholder),
      autocompletion({ override: [(ctx) => conditionCompletions(project.current, ctx)], icons: false, activateOnTypingDelay: 0 }),
      // The helper opens as soon as the field is clicked, not only while typing.
      EditorView.domEventHandlers({ focus: (_e, view) => void reopen(view), mousedown: (_e, view) => void (view.hasFocus && reopen(view)) }),
      linter(async (v) => {
        const text = v.state.doc.toString();
        if (text.trim()) await loadEngine().catch(() => undefined);
        return conditionProblems(project.current, text).map((message) => ({ from: 0, to: text.length, severity: "error", message }));
      }, { delay: 300 }),
      EditorView.updateListener.of((u) => u.docChanged && !u.transactions.some((t) => t.annotation(Transaction.remote)) && onDoc(u.state.doc.toString())),
      EditorView.domEventHandlers({ blur: () => (commit.flush(), void setTimeout(() => done.current(), 0)), focus: () => void focused.current() }),
      EditorView.theme({
        "&": { fontSize: "0.8125rem" },
        "&.cm-focused": { outline: "none" },
        ".cm-content": { padding: "3px 0", fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)" },
        ".cm-line": { padding: "0 6px" },
        ".cm-tooltip-autocomplete": { fontSize: "0.8125rem" },
      }),
    ],
    value,
    commit.schedule,
    [],
  );
  const [host, view] = editor;
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (!autoFocus || v.hasFocus) return;
    v.focus();
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    reopen(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  return <div ref={host} className={cn("nodrag nopan nowheel min-w-0 rounded-md border bg-background [&:has(.cm-focused)]:ring-2 [&:has(.cm-focused)]:ring-ring/30", className)} onKeyDown={(e) => e.stopPropagation()} />;
}

// Dialogue text format (dsl.ts).
const dialogueLanguage = StreamLanguage.define<{ start: boolean }>({
  startState: () => ({ start: true }),
  token(stream, state) {
    if (stream.sol()) state.start = true;
    if (stream.eatSpace()) return null;
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (state.start) {
      state.start = false;
      if (stream.column() === 0 && stream.match(/^[A-Za-z]+/)) return "heading";
      if (stream.match(/^\d+(?:[.,]\d+)?\s*%/)) {
        state.start = true;
        return "number";
      }
      if (stream.match(/^---$/)) return "punctuation";
      if (stream.match(/^@\w+/)) return "meta";
      if (stream.match(/^if\b/)) {
        stream.eatSpace();
        return "keyword";
      }
      if (stream.match(/^en:/)) {
        stream.skipToEnd();
        return "quote";
      }
      if (stream.match(/^>/)) {
        stream.skipToEnd();
        return "quote";
      }
      if (stream.match(/^[^:]{1,40}:/)) return "labelName";
    }
    if (stream.match(/^#[^\s/,]+/)) return "string";
    stream.next();
    return null;
  },
});

export interface CodeDiagnostic {
  line: number;
  message: string;
}

export function DialogueCode({ p, value, onChange, diagnostics, className }: { p: Project; value: string; onChange: (v: string) => void; diagnostics: CodeDiagnostic[]; className?: string }) {
  const project = useRef(p);
  project.current = p;
  const diags = useRef(diagnostics);
  diags.current = diagnostics;
  const [host, view] = useEditor(
    (onDoc) => [
      basicSetup,
      tooltips({ parent: document.body }),
      dialogueLanguage,
      syntaxHighlighting(highlight),
      lintGutter(),
      linter((v) =>
        diags.current
          .filter((d) => d.line <= v.state.doc.lines)
          .map<CmDiagnostic>((d) => {
            const line = v.state.doc.line(d.line);
            return { from: line.from, to: line.to, severity: "error", message: d.message };
          }), { delay: 150, needsRefresh: (u) => u.docChanged }),
      autocompletion({
        override: [
          (ctx) => {
            const line = ctx.state.doc.lineAt(ctx.pos);
            const before = line.text.slice(0, ctx.pos - line.from);
            const cond = /^\s*(?:\d+%\s*)?if\s+(.*)$/.exec(before);
            if (cond) {
              const sub = EditorState.create({ doc: cond[1] });
              const r = conditionCompletions(project.current, { state: sub, pos: cond[1].length, explicit: ctx.explicit } as CompletionContext);
              return r ? { ...r, from: ctx.pos - cond[1].length + r.from } : null;
            }
            // Tile events: the tile list right after the event name.
            const tileEvent = /^(TilePlayed|NpcPlays|PlayerPlays|NewTile)\s+(.*)$/.exec(before);
            if (tileEvent)
              return { from: ctx.pos - tileEvent[2].length, options: sorted(project.current.tiles).map((t) => ({ label: tileLabel(project.current, t), type: "constant" })) };
            if (/^\S*$/.test(before) && before.length > 0)
              return { from: line.from, options: EVENTS.map((e) => ({ label: e, type: "keyword" })) };
            const word = /^(\s*(?:\d+%\s*)?)([^:\s]*)$/.exec(before);
            if (word && (word[2].length > 0 || ctx.explicit))
              return {
                from: ctx.pos - word[2].length,
                options: [
                  ...sorted(project.current.characters).map((c) => ({ label: `${c.name || c.id}: `, displayLabel: c.name || c.id, type: "variable" })),
                  ...["if ", "@once", "@cycle", "> "].map((k) => ({ label: k, type: "keyword" })),
                ],
              };
            return null;
          },
        ],
      }),
      EditorView.updateListener.of((u) => u.docChanged && !u.transactions.some((t) => t.annotation(Transaction.remote)) && onDoc(u.state.doc.toString())),
      // Lists open by themselves after "if ", ", ", "time=", "flag:" … and after a tile event name.
      EditorView.updateListener.of((u) => {
        if (!u.docChanged || !u.transactions.some((t) => t.isUserEvent("input.type"))) return;
        const pos = u.state.selection.main.head;
        const line = u.state.doc.lineAt(pos);
        const before = line.text.slice(0, pos - line.from);
        if (/^\s*(?:\d+%\s*)?if\s(.*?)(\s|,\s*|=|:|\|)?$/.test(before) && /(if\s|,\s*|=|:|\|)$/.test(before)) reopen(u.view);
        else if (/^(TilePlayed|NpcPlays|PlayerPlays|NewTile)\s$/.test(before)) reopen(u.view);
      }),
      EditorView.theme({
        "&": { height: "100%", fontSize: "0.8125rem" },
        ".cm-scroller": { fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)", lineHeight: "1.6" },
        ".cm-gutters": { background: "transparent", border: "none" },
      }),
    ],
    value,
    onChange,
    [],
  );
  useEffect(() => {
    if (view.current) forceLinting(view.current);
  }, [diagnostics, view]);
  return <div data-editor-row="dialogue-text" ref={host} className={cn("h-full overflow-hidden", className)} />;
}
