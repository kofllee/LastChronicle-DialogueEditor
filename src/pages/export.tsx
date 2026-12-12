import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUpRight, Camera, CircleCheck, Download, FolderUp, Gamepad2, History, Send, XCircle } from "lucide-react";
import { strToU8, unzipSync, zipSync } from "fflate";
import { toast } from "sonner";
import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { backend, type Bundle, type SnapshotRow, type UnrealStatus } from "@/lib/backend";
import { buildSheets } from "@/lib/export";
import { projectFromSheets } from "@/lib/migrate";
import { type Project, sorted } from "@/lib/model";
import { go } from "@/lib/route";
import { useProject, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useValidation } from "@/lib/validation";

// Export for the game: the sheets the importer reads plus concept icons (PNG, named by the texture).
async function makeBundle(p: Project): Promise<Bundle> {
  const icons: Bundle["icons"] = {};
  for (const c of sorted(p.concepts)) {
    if (!c.image || !c.icon) continue;
    const blob = await (await fetch(await backend.imageUrl(c.image))).blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    icons[c.icon] = btoa(bin);
  }
  return { sheets: buildSheets(p).sheets, icons };
}

function download(bundle: Bundle, name: string) {
  const files: Record<string, Uint8Array> = {};
  for (const [sheet, csv] of Object.entries(bundle.sheets)) files[`${sheet}.csv`] = strToU8("﻿" + csv);
  for (const [icon, b64] of Object.entries(bundle.icons)) files[`Icons/${icon}.png`] = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([zipSync(files)], { type: "application/zip" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const SHEET_PAGE: Record<string, string> = { Characters: "characters", Concepts: "concepts", Tiles: "tiles", Flags: "flags" };
const PAGE_NAME: Record<string, string> = { characters: "Персонажи", concepts: "Концепты", tiles: "Фишки", flags: "Флаги" };

// Hash of what the game would get: two equal hashes mean Unreal and the editor have the same dialogue.
async function hashOf(p: Project) {
  const bytes = new TextEncoder().encode(JSON.stringify(buildSheets(p).sheets));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
// Default snapshot name: the date and time it is saved, e.g. "12 декабря, 13:15".
const stampNow = () => new Date().toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export function ExportPage() {
  const p = useProject();
  const v = useValidation(p);
  const replaceAll = useStore((s) => s.replaceAll);
  const errors = v.issues.filter((i) => i.severity === "error");
  const warnings = v.issues.filter((i) => i.severity === "warning");
  const [snaps, setSnaps] = useState<SnapshotRow[]>([]);
  const [unreal, setUnreal] = useState<UnrealStatus | null>(null);
  const [hash, setHash] = useState("");
  const [name, setName] = useState<string | null>(null); // null: the date, kept current
  const [stamp, setStamp] = useState(stampNow);
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<SnapshotRow | null>(null);

  const refresh = () => {
    backend.snapshots().then(setSnaps).catch((e) => toast.error((e as Error).message));
    backend.unrealStatus().then(setUnreal).catch(() => setUnreal({ linked: false, sent: null, imported: null }));
  };
  useEffect(refresh, []);
  useEffect(() => {
    const t = setInterval(() => setStamp(stampNow()), 15000);
    return () => clearInterval(t);
  }, []);
  // Unreal reports the import on its own time: look again every few seconds while the page is open.
  useEffect(() => {
    const t = setInterval(() => backend.unrealStatus().then(setUnreal).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let live = true;
    hashOf(p).then((h) => live && setHash(h));
    return () => { live = false; };
  }, [p]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try { await f(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); refresh(); }
  };
  const save = () => run(async () => {
    await backend.saveSnapshot({ name: (name ?? "").trim() || stampNow(), summary: v.summary, hash: await hashOf(p) }, p);
    setName(null);
    setStamp(stampNow());
    toast.success("Снимок сохранён");
  });
  const send = (s: SnapshotRow) => run(async () => {
    const project = await backend.snapshotProject(s.id);
    if (!project) throw new Error("Снимок не найден");
    await backend.sendToUnreal(s, await makeBundle(project));
    toast.success("Отправлено. В Unreal: Last Chronicle → Import dialogue");
  });
  const back = (s: SnapshotRow) => run(async () => {
    const project = await backend.snapshotProject(s.id);
    if (!project) throw new Error("Снимок не найден");
    // What is in the editor now is kept as a snapshot first, so going back can itself be undone.
    if (!snaps.some((x) => x.hash === hash))
      await backend.saveSnapshot({ name: `До возврата к «${s.name}»`, summary: v.summary, hash }, p);
    await replaceAll(project);
    toast.success(`Вернулись к «${s.name}»`);
  });

  const imported = unreal?.imported;
  const sent = unreal?.sent;
  const waiting = sent && sent.id !== imported?.id;
  const synced = !!imported && imported.hash === hash;

  return (
    <>
      <PageHeader title="Снимки">
        <ImportSheets />
        <Button size="sm" variant="outline" onClick={async () => download(await makeBundle(p), "LastChronicle-dialogue.zip")}><Download /> .zip</Button>
      </PageHeader>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-8 p-6">
          {/* Unreal: what the game has now, for everyone; only the owner of the Unreal project can change it. */}
          <section className={cn("space-y-1.5 rounded-xl border px-4 py-3", synced ? "border-emerald-300/70 bg-emerald-50/60 dark:border-emerald-400/30 dark:bg-emerald-400/10" : "bg-card")}>
            <div className="flex items-center gap-2 text-sm font-medium">
              {synced ? <CircleCheck className="size-4 text-emerald-600" /> : <Gamepad2 className="size-4 text-muted-foreground" />}
              {!unreal ? "Unreal: проверка…"
                : imported ? <span>В Unreal снимок «{imported.name}»<span className="font-normal text-muted-foreground">, импортирован {when(imported.imported_at)}</span></span>
                : unreal.linked ? "Unreal ещё не импортировал ни одного снимка" : "Нет связи с проектом Unreal"}
            </div>
            {imported && (
              <div className={cn("text-sm", synced ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                {synced ? "Редактор совпадает с тем, что в игре." : "В редакторе есть изменения, которых нет в игре."}
              </div>
            )}
            {waiting && (
              <div className="text-sm text-sky-700 dark:text-sky-300">
                Отправлен снимок «{sent.name}», ждёт импорта. В Unreal: Last Chronicle → Import dialogue.
              </div>
            )}
            {unreal && !unreal.linked && (
              <div className="text-xs text-muted-foreground">Статус пишет импорт в Unreal на компьютере, где лежит проект. Здесь он появится после первого импорта.</div>
            )}
          </section>

          {/* Check: everything the game importer would say. */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm [&>span]:whitespace-nowrap">
              {v.pending ? <span className="text-muted-foreground">Проверка…</span> : v.failed ? (
                <span role="alert" className="text-destructive">Не удалось проверить проект</span>
              ) : errors.length ? (
                <span className="flex items-center gap-1.5 font-medium text-red-700"><XCircle className="size-4" /> Ошибок: {errors.length}</span>
              ) : (
                <span className="flex items-center gap-1.5 font-medium text-emerald-700"><CircleCheck className="size-4" /> Готово к игре</span>
              )}
              {warnings.length > 0 && <span className="flex items-center gap-1.5 text-amber-700"><AlertTriangle className="size-4" /> {warnings.length}</span>}
            </div>
            <div className="text-xs leading-relaxed text-muted-foreground">{v.summary}</div>
            {v.issues.length > 0 && (
              <div className="divide-y rounded-xl border">
                {v.issues.map((i, k) => {
                  // Where the problem is: a node of a dialogue, or the list page of its sheet.
                  const page = SHEET_PAGE[i.sheet];
                  const target = i.target;
                  const open = target ? () => go(target.page, target.id, target.field) : i.npc ? () => go("npc", i.npc!, i.node ?? "") : page ? () => go(page) : undefined;
                  return (
                    <div key={k} className="flex w-full items-start gap-3 px-4 py-2 text-sm">
                      {i.severity === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-red-500" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />}
                      <span className="flex-1">{i.message}</span>
                      <span className="mt-0.5 shrink-0 text-xs text-muted-foreground">{p.characters[i.npc ?? i.sheet]?.name || PAGE_NAME[page ?? ""] || i.sheet}</span>
                      {open && (
                        <Button variant="outline" size="xs" className="-my-0.5 shrink-0" onClick={open} title="Открыть место, где ошибка">
                          Перейти <ArrowUpRight />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Snapshots: save the current state, go back to one, send one to Unreal. */}
          <section className="space-y-3">
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <input value={name ?? stamp} onChange={(e) => setName(e.target.value)} onFocus={(e) => name === null && e.target.select()}
                aria-label="Название снимка" title="Название снимка: по умолчанию дата, можно заменить своим" placeholder={stamp}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus:border-ring" />
              <Button size="sm" type="submit" disabled={busy}><Camera /> Сохранить снимок</Button>
            </form>
            <div className="divide-y rounded-xl border">
              {snaps.map((s) => {
                const current = s.hash === hash;
                const inGame = imported?.id === s.id;
                return (
                  <div key={s.id} className="group flex items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{s.name}</span>
                        {current && <span className="rounded-md bg-sky-100 px-1.5 py-px text-[11px] text-sky-700 dark:bg-sky-400/15 dark:text-sky-300">как сейчас</span>}
                        {inGame && <span className="rounded-md bg-emerald-100 px-1.5 py-px text-[11px] text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">в игре</span>}
                        {!inGame && sent?.id === s.id && <span className="rounded-md bg-amber-100 px-1.5 py-px text-[11px] text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">отправлен</span>}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">{when(s.created_at)}{s.created_by !== "local" ? `, ${s.created_by}` : ""}. {s.summary}</div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button size="xs" variant="ghost" disabled={busy || current} onClick={() => setRestore(s)} title="Сделать этот снимок текущим состоянием редактора"><History /> Вернуться</Button>
                      <Button size="xs" variant="ghost" aria-label="Скачать .zip" title="Скачать .zip"
                        onClick={() => run(async () => { const pr = await backend.snapshotProject(s.id); if (pr) download(await makeBundle(pr), `LastChronicle-dialogue-${s.id}.zip`); })}><Download /></Button>
                      <Button size="xs" variant={current && !inGame ? "default" : "outline"} disabled={busy || !unreal?.linked || inGame}
                        title={unreal?.linked ? "Положить снимок в проект Unreal для импорта" : "Нет связи с проектом Unreal"} onClick={() => send(s)}><Send /> В Unreal</Button>
                    </div>
                  </div>
                );
              })}
              {snaps.length === 0 && <div className="px-4 py-3 text-sm text-muted-foreground">Снимков пока нет. Сохраните первый, чтобы было к чему вернуться.</div>}
            </div>
          </section>
        </div>
      </div>

      <Dialog open={!!restore} onOpenChange={(o) => !o && setRestore(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Вернуться к «{restore?.name}»?</DialogTitle>
            <DialogDescription>
              Все диалоги, фишки, концепты и флаги станут как в этом снимке. То, что сейчас в редакторе, сначала сохранится отдельным снимком, так что к нему можно будет вернуться.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestore(null)}>Отмена</Button>
            <Button onClick={() => { const s = restore!; setRestore(null); back(s); }}><History /> Вернуться</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Loads the old spreadsheet (CSV sheets in a folder or .zip, as the game importer reads them) and replaces all data.
function ImportSheets() {
  const replaceAll = useStore((s) => s.replaceAll);
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ project: Project; summary: string; errors: string[] } | null>(null);

  const read = async (files: FileList | null) => {
    if (!files?.length) return;
    const sheets: Record<string, string> = {};
    const icons: Record<string, Uint8Array> = {};
    for (const f of Array.from(files)) {
      if (f.name.toLowerCase().endsWith(".zip")) {
        for (const [name, data] of Object.entries(unzipSync(new Uint8Array(await f.arrayBuffer())))) {
          const base = name.split("/").pop()!;
          if (base.toLowerCase().endsWith(".csv")) sheets[base.slice(0, -4)] = new TextDecoder().decode(data).replace(/^﻿/, "");
          if (base.toLowerCase().endsWith(".png")) icons[base.slice(0, -4)] = data;
        }
      } else if (f.name.toLowerCase().endsWith(".csv")) sheets[f.name.slice(0, -4)] = (await f.text()).replace(/^﻿/, "");
      else if (f.name.toLowerCase().endsWith(".png")) icons[f.name.slice(0, -4)] = new Uint8Array(await f.arrayBuffer());
    }
    try {
      const { project, parsed } = await projectFromSheets(sheets);
      for (const c of Object.values(project.concepts))
        if (icons[c.icon]) c.image = await backend.uploadImage(c.icon, new Blob([icons[c.icon] as BlobPart], { type: "image/png" }));
      const n = (k: keyof Project) => Object.keys(project[k]).length;
      setPending({
        project,
        summary: `персонажей ${n("characters")}, концептов ${n("concepts")}, фишек ${n("tiles")}, флагов ${n("flags")}, иконок ${Object.values(project.concepts).filter((c) => c.image).length}`,
        errors: parsed.issues.filter((i) => i.severity === "error").map((i) => `[${i.sheet}${i.row ? `, ${i.row}` : ""}] ${i.message}`),
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
    if (input.current) input.current.value = "";
  };

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => input.current?.click()}><FolderUp /> Загрузить таблицу</Button>
      <input ref={input} type="file" multiple accept=".csv,.zip,.png" hidden onChange={(e) => read(e.target.files)} />
      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Заменить все данные?</DialogTitle>
            <DialogDescription>{pending?.summary}</DialogDescription>
          </DialogHeader>
          {pending?.errors.length ? (
            <div className="max-h-48 overflow-y-auto rounded-md bg-red-50 p-2 text-xs text-red-700">
              {pending.errors.map((e, i) => <div key={i}>{e}</div>)}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>Отмена</Button>
            <Button variant="destructive" onClick={async () => {
              await replaceAll(pending!.project);
              setPending(null);
              toast.success("Таблица загружена");
            }}>Заменить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
