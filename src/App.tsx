import { DragNumber } from "@/components/drag-number";
import { announce } from "@/components/common";
import { useEffect, useState } from "react";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { BookOpen, Boxes, Flag, LoaderCircle, LogOut, Monitor, Moon, Camera, Play, Shapes, Sun, Users } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Theme, useSettings } from "@/lib/settings";
import { Toaster } from "@/components/ui/sonner";
import { ContextMenuHost } from "@/components/context-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Presence, backend } from "@/lib/backend";
import { useEngineStatus } from "@/lib/engine";
import { LANGUAGE_NAME, PLAYER, languagesOf, sorted } from "@/lib/model";
import { href, useRoute } from "@/lib/route";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { CharactersPage } from "@/pages/characters";
import { ConceptsPage } from "@/pages/concepts";
import { ExportPage } from "@/pages/export";
import { GuidePage } from "@/pages/guide";
import { FlagsPage } from "@/pages/flags";
import { NpcPage } from "@/pages/npc";
import { SimulatorPage } from "@/pages/simulator";
import { TilesPage } from "@/pages/tiles";

export default function App() {
  const { user, ready, init } = useStore();
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    init();
  }, [init]);
  if (!ready && user === null) return <div className="flex h-screen items-center justify-center text-sm text-muted-foreground" role="status">Проверяем вход…</div>;
  return (
    <TooltipProvider delayDuration={300}>
      {user ? <Shell /> : <Login />}
      <ContextMenuHost />
      <Toaster position="bottom-right" theme={theme} />
    </TooltipProvider>
  );
}

// Sign-in without passwords: the email gets a letter with a link and a code; either one signs in.
function Login() {
  const { sendCode, verifyCode } = useStore();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    const e = await fn();
    setError(e ?? "");
    setBusy(false);
    return !e;
  };
  return (
    <div className="flex h-screen items-center justify-center bg-stone-100">
      <form
        className="w-80 space-y-4 rounded-xl border bg-background p-6 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!sent) setSent(await act(() => sendCode(email)));
          else await act(() => verifyCode(email, code));
        }}
      >
        <div className="flex items-center gap-2">
          <img src="./favicon.svg" className="size-7" alt="" />
          <div className="font-semibold">Last Chronicle</div>
        </div>
        {!sent ? (
          <div className="space-y-1.5">
            <Label htmlFor="email">Почта</Label>
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            <p className="text-xs text-muted-foreground">Пароль не нужен: придёт письмо со ссылкой для входа.</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-sm">Письмо ушло на <b>{email}</b>. Нажмите ссылку в нём или введите код из письма.</p>
            <Label htmlFor="code">Код</Label>
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy}>{sent ? "Войти" : "Прислать письмо"}</Button>
        {sent && (
          <button type="button" className="w-full text-xs text-muted-foreground hover:text-foreground" onClick={() => { setSent(false); setCode(""); setError(""); }}>
            Другая почта или новое письмо
          </button>
        )}
      </form>
    </div>
  );
}

// Small initials of the people who have this page open.
function Faces({ people }: { people: Presence[] }) {
  if (!people.length) return null;
  return (
    <span className="ml-auto flex -space-x-1">
      {people.slice(0, 3).map((x) => (
        <span key={x.user} title={x.user} className="flex size-4.5 items-center justify-center rounded-full border border-background text-[11px] font-semibold uppercase text-white" style={{ background: hue(x.user) }}>
          {x.user[0]}
        </span>
      ))}
    </span>
  );
}

const hue = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 55% 50%)`;

function NavLink({ to, icon: Icon, label, active, color, people = [] }: { to: string; icon?: typeof Users; label: string; active: boolean; color?: string; people?: Presence[] }) {
  return (
    <a
      href={to}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900",
        active && "bg-stone-200/80 font-medium text-stone-900",
      )}
    >
      {Icon ? <Icon className="size-4 opacity-70" /> : <span className="ml-1 size-2.5 rounded-full" style={{ background: color }} />}
      <span className="truncate">{label}</span>
      <Faces people={people} />
    </a>
  );
}

function Shell() {
  const route = useRoute();
  const { project, status, error, user, signOut } = useStore();
  const page = route[0] || "npc";
  const characters = sorted(project.characters);
  const firstNpc = characters.find((c) => c.id !== PLAYER)?.id ?? PLAYER;
  const npc = page === "npc" ? route[1] || firstNpc : "";
  const { undo, redo, setPage, people } = useStore();
  const pageKey = page === "npc" ? `npc/${npc}` : page;
  useEffect(() => setPage(pageKey), [pageKey, setPage]);

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y by physical key, so they work on any keyboard layout.
  // Fields bound to the project (graph text, names, conditions outside CodeMirror) use this history too:
  // the browser's own undo is lost when React sets their value. CodeMirror keeps its own history.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : document.body;
      const cm = t.closest<HTMLElement>(".cm-editor");
      if (cm) {
        // CodeMirror reads the letter; on a non-Latin layout it gets "я", so its own history is called here.
        if (/^[a-z]$/i.test(e.key)) return;
        const view = EditorView.findFromDOM(cm);
        const run = e.code === "KeyZ" && !e.shiftKey ? cmUndo : (e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY" ? cmRedo : null;
        if (view && run) {
          run(view);
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (t.closest("[cmdk-root], form")) return;
      if (e.code === "KeyZ" && !e.shiftKey) announce("Отменено", undo());
      else if ((e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY") announce("Возвращено", redo());
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, redo]);
  const here = (key: string) => people.filter((x) => !x.self && x.page === key);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <aside className="flex w-56 shrink-0 flex-col border-r bg-stone-50">
        <div className="flex h-14 items-center gap-2 px-4">
          <img src="./favicon.svg" className="size-6" alt="" />
          <span className="text-sm font-semibold">Last Chronicle</span>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto px-2 pb-4">
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">Диалоги</div>
            {characters.map((c) => (
              <NavLink key={c.id} to={href("npc", c.id)} label={c.id === PLAYER ? `${c.name || c.id}, старт` : c.name || c.id} color={c.color} active={npc === c.id} people={here(`npc/${c.id}`)} />
            ))}
          </div>
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">Данные</div>
            <NavLink to={href("characters")} icon={Users} label="Персонажи" active={page === "characters"} people={here("characters")} />
            <NavLink to={href("concepts")} icon={Shapes} label="Концепты" active={page === "concepts"} people={here("concepts")} />
            <NavLink to={href("tiles")} icon={Boxes} label="Фишки" active={page === "tiles"} people={here("tiles")} />
            <NavLink to={href("flags")} icon={Flag} label="Флаги" active={page === "flags"} people={here("flags")} />
          </div>
          <div className="space-y-0.5">
            <NavLink to={href("sim")} icon={Play} label="Симулятор" active={page === "sim"} people={here("sim")} />
            <NavLink to={href("export")} icon={Camera} label="Снимки" active={page === "export"} people={here("export")} />
            <NavLink to={href("guide")} icon={BookOpen} label="Гайд" active={page === "guide"} people={here("guide")} />
          </div>
        </nav>
        {people.filter((x) => !x.self).length > 0 && (
          <div className="space-y-1 border-t px-3 py-2 text-xs text-stone-500">
            {people.filter((x) => !x.self).map((x) => (
              <div key={x.user} className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-full" style={{ background: hue(x.user) }} />
                <span className="truncate">{x.user.split("@")[0]}</span>
                <span className="ml-auto shrink-0 text-stone-400">{pageName(project, x.page)}</span>
              </div>
            ))}
          </div>
        )}
        <EngineStatus />
        <SettingsPanel />
        <div className="flex items-center gap-2 border-t px-3 py-2.5 text-xs text-stone-500">
          <span
            title={status === "error" ? error : undefined}
            className={cn("size-2 shrink-0 rounded-full", status === "saved" ? "bg-emerald-500" : status === "error" ? "bg-red-500" : "animate-pulse bg-amber-400")}
          />
          <span className="truncate">{backend.mode === "local" ? "Локально" : user}</span>
          {backend.mode === "supabase" && (
            <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label="Выйти">
              <LogOut />
            </Button>
          )}
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {page === "characters" && <CharactersPage />}
        {page === "concepts" && <ConceptsPage />}
        {page === "tiles" && <TilesPage />}
        {page === "flags" && <FlagsPage />}
        {page === "npc" && (project.npcs[npc] || project.characters[npc] ? <NpcPage key={npc} npcId={npc} highlight={route[2] || null} /> : <Empty />)}
        {page === "sim" && <SimulatorPage />}
        {page === "export" && <ExportPage />}
        {page === "guide" && <GuidePage />}
      </main>
    </div>
  );
}

function EngineStatus() {
  const { main, workerLoading } = useEngineStatus();
  const loading = main === "loading" || workerLoading;
  if (!loading && main !== "error") return null;
  return (
    <div role={loading ? "status" : "alert"} className="flex items-center gap-2 border-t px-3 py-2 text-xs text-stone-600">
      {loading && <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />}
      {loading ? "Загружается движок .NET…" : "Не удалось загрузить движок .NET"}
    </div>
  );
}

// Settings stand at the bottom of the left column, always visible.
function SettingsPanel() {
  const { scale, theme, patch } = useSettings();
  return (
    <div className="space-y-2.5 border-t px-3 py-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Настройки</div>
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-xs text-stone-500">Масштаб</span>
        <DragNumber value={scale} min={75} max={150} step={5} pixelsPerStep={8} suffix="%" onChange={(v) => patch({ scale: v })} className="flex-1" />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-xs text-stone-500">Тема</span>
        <ToggleGroup type="single" variant="outline" size="sm" className="h-7 flex-1" value={theme} onValueChange={(v) => v && patch({ theme: v as Theme })}>
          <ToggleGroupItem value="light" className="h-7 flex-1" aria-label="Светлая" title="Светлая"><Sun /></ToggleGroupItem>
          <ToggleGroupItem value="dark" className="h-7 flex-1" aria-label="Тёмная" title="Тёмная"><Moon /></ToggleGroupItem>
          <ToggleGroupItem value="system" className="h-7 flex-1" aria-label="Как в системе" title="Как в системе"><Monitor /></ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Languages />
    </div>
  );
}

// Translation languages of the project (shared by everyone): each becomes a Text_<code> column.
function Languages() {
  const p = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const langs = languagesOf(p);
  const [draft, setDraft] = useState("");
  const save = (languages: string[]) => set("meta", "project", { id: "project", languages });
  const add = () => {
    const code = draft.trim().toLowerCase();
    if (/^[a-z]{2}(-[a-z]{2})?$/.test(code) && !langs.includes(code)) save([...langs, code]);
    setDraft("");
  };
  return (
    <div className="space-y-1.5">
      <span className="text-xs text-stone-500">Языки переводов</span>
      <div className="flex flex-wrap gap-1">
        {langs.map((l) => (
          <span key={l} className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs" title={LANGUAGE_NAME[l]}>
            <span className="font-semibold uppercase">{l}</span>
            <button className="text-muted-foreground hover:text-destructive" onClick={() => save(langs.filter((x) => x !== l))} aria-label={`Убрать ${l}`}>×</button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          onBlur={add}
          placeholder="+ код, напр. de"
          className="w-24 rounded-md border border-dashed bg-transparent px-1.5 py-0.5 text-xs outline-none focus:border-solid"
        />
      </div>
    </div>
  );
}

const PAGE_NAMES: Record<string, string> = { characters: "Персонажи", concepts: "Концепты", tiles: "Фишки", flags: "Флаги", sim: "Симулятор", export: "Снимки", guide: "Гайд" };
const pageName = (p: { characters: Record<string, { name: string }> }, page: string) =>
  page.startsWith("npc/") ? p.characters[page.slice(4)]?.name || page.slice(4) : PAGE_NAMES[page] ?? "";

function Empty() {
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
      <a className="underline-offset-4 hover:underline" href={href("characters")}>Добавьте персонажа</a>&nbsp;или&nbsp;
      <a className="underline-offset-4 hover:underline" href={href("export")}>загрузите таблицу</a>
    </div>
  );
}
