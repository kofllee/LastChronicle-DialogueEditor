import { useEffect, useRef, useState } from "react";
import { Check, Lock, PencilLine, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { DEFAULT_GUIDE } from "@/lib/guide-text";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

// The guide: read by default. Editing is behind a hold-to-unlock button, so readers do not change it by accident.

export function GuidePage() {
  const saved = useStore((s) => s.project.meta.guide?.text);
  const set = useStore((s) => s.set);
  const text = saved ?? DEFAULT_GUIDE;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const scroller = useRef<HTMLDivElement>(null);

  const save = () => {
    set("meta", "guide", { id: "guide", languages: [], text: draft });
    setEditing(false);
  };

  return (
    <>
      <PageHeader title="Гайд">
        {editing ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Отмена</Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(DEFAULT_GUIDE)} title="Вставить исходный текст гайда"><RotateCcw /> Исходный</Button>
            <Button size="sm" onClick={save}><Check /> Сохранить</Button>
          </>
        ) : (
          <HoldToUnlock onUnlock={() => (setDraft(text), setEditing(true))} />
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        {editing && (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="w-1/2 resize-none border-r bg-stone-50 p-6 font-mono text-[13px] leading-relaxed outline-none"
          />
        )}
        <div ref={scroller} className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-5xl gap-10 px-8 py-10">
            <article className="min-w-0 max-w-3xl flex-1">
              <Markdown text={editing ? draft : text} />
            </article>
            {/* Contents: the sections at a glance, a click scrolls to one. */}
            {!editing && (
              <nav className="sticky top-0 hidden w-48 shrink-0 self-start pt-14 xl:block" aria-label="Разделы гайда">
                <div className="mb-2 text-[11px] font-semibold tracking-wide text-stone-400 uppercase">Разделы</div>
                <ul className="space-y-0.5 border-l text-sm">
                  {sections(text).map((title, n) => (
                    <li key={n}>
                      <button className="-ml-px block w-full border-l border-transparent py-1 pl-3 text-left text-stone-500 transition-colors hover:border-stone-400 hover:text-stone-900"
                        onClick={() => scroller.current?.querySelector(`#guide-${n}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                        {title}
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// Hold for a second to start editing; a click alone only explains.
function HoldToUnlock({ onUnlock }: { onUnlock: () => void }) {
  const [progress, setProgress] = useState(0);
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const started = useRef(0);
  const stop = () => {
    clearInterval(timer.current);
    setProgress(0);
  };
  useEffect(() => () => clearInterval(timer.current), []);
  const tick = () => {
    const p = Math.min(1, (performance.now() - started.current) / 1000);
    setProgress(p);
    if (p >= 1) {
      stop();
      onUnlock();
    }
  };
  return (
    <div className="flex items-center gap-2">
      {hint && <span className="text-xs text-muted-foreground">Удерживайте кнопку, чтобы изменить гайд</span>}
      <button
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          setHint(false);
          started.current = performance.now();
          clearInterval(timer.current);
          timer.current = setInterval(tick, 16);
        }}
        onPointerUp={() => {
          if (progress < 0.15) setHint(true);
          stop();
        }}
        onPointerLeave={stop}
        className="relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-lg border bg-background px-3 text-sm text-stone-600 transition-colors select-none hover:text-stone-900"
        title="Удерживайте, чтобы редактировать"
      >
        <span className="absolute inset-y-0 left-0 bg-amber-200/60 dark:bg-amber-300/20" style={{ width: `${progress * 100}%` }} />
        <span className="relative inline-flex items-center gap-1.5">
          {progress > 0 ? <PencilLine className="size-4" /> : <Lock className="size-4" />}
          Редактировать
        </span>
      </button>
    </div>
  );
}

// --- a small markdown reader: headings, paragraphs, lists, tables, code, "> " tips ---

// Section titles (## headings) in order; they get ids guide-0, guide-1, ... in the text.
const sections = (text: string) => text.split("\n").filter((l) => /^##\s/.test(l)).map((l) => l.replace(/^##\s+/, "").replace(/\*\*/g, ""));

function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] != null
      ? <code key={m.index} className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[0.85em] text-stone-800">{m[1]}</code>
      : <strong key={m.index} className="font-semibold text-stone-900">{m[2]}</strong>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Splits a table row on "|" outside `code`.
const cells = (row: string) => {
  const out: string[] = [];
  let cur = "", code = false;
  for (const ch of row.trim().replace(/^\||\|$/g, "")) {
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
};

function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  const k = () => blocks.length;
  let section = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      blocks.push(<pre key={k()} className="my-4 overflow-x-auto rounded-xl border bg-stone-50 px-4 py-3 font-mono text-[13px] leading-relaxed text-stone-800">{body.join("\n")}</pre>);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      blocks.push(
        level === 1 ? <h1 key={k()} className="mb-4 text-3xl font-semibold tracking-tight">{inline(h[2])}</h1>
        : level === 2 ? <h2 key={k()} id={`guide-${section++}`} className="mt-12 mb-3 scroll-mt-6 border-b pb-2 text-xl font-semibold">{inline(h[2])}</h2>
        : <h3 key={k()} className="mt-6 mb-2 text-base font-semibold">{inline(h[2])}</h3>,
      );
      i++;
      continue;
    }
    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        if (!/^\|?\s*-{2,}/.test(lines[i].trim().replace(/^\|/, ""))) rows.push(cells(lines[i]));
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div key={k()} className="my-4 overflow-hidden rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500"><tr>{head.map((c, j) => <th key={j} className="px-3 py-2 font-medium">{inline(c)}</th>)}</tr></thead>
            <tbody>{body.map((r, j) => <tr key={j} className="border-t">{r.map((c, n) => <td key={n} className="px-3 py-2 align-top">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (line.startsWith(">")) {
      const body: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) body.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(
        <aside key={k()} className="my-4 rounded-r-lg border-l-[3px] border-sky-400 bg-sky-50 px-4 py-2.5 text-sm leading-relaxed text-stone-700">
          {inline(body.join(" "))}
        </aside>,
      );
      continue;
    }
    const ordered = /^\d+\.\s/.test(line);
    if (ordered || /^[-*]\s/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\d+\.\s/ : /^[-*]\s/).test(lines[i])) items.push(lines[i++].replace(/^(\d+\.|[-*])\s+/, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={k()} className={cn("my-3 space-y-1.5 pl-6 leading-relaxed text-stone-700", ordered ? "list-decimal" : "list-disc marker:text-stone-400")}>
          {items.map((t, j) => <li key={j}>{inline(t)}</li>)}
        </List>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|```|\||>|[-*]\s|\d+\.\s)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={k()} className="my-3 leading-relaxed text-stone-700">{inline(para.join(" "))}</p>);
  }
  return <>{blocks}</>;
}
