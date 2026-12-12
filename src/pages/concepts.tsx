import { openMenu } from "@/components/context-menu";
import { setChecker, useChecker } from "@/lib/settings";
import { Copy, ImageOff, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConceptIcon, PageHeader } from "@/components/common";
import { TranslationFields } from "@/components/language-tabs";
import { useRoute } from "@/lib/route";
import { Button } from "@/components/ui/button";
import { backend } from "@/lib/backend";
import { type Concept, LANGUAGE_NAME, conceptGameId, languagesOf, localizedName, nextOrder, sorted, uid, withLocalizedName } from "@/lib/model";
import { useProject, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { AddButton, Cell, duplicates } from "./lists";

// Icons are stored as PNG and imported into the game as textures named by Icon (T_Concept_...).
async function toPng(file: File): Promise<Blob> {
  if (file.type === "image/png") return file;
  const img = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(img.width, img.height);
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

export function ConceptsPage() {
  const { color, mode } = useChecker();
  const themeLabel = mode === "dark" ? "тёмной темы" : "светлой темы";
  const p = useProject();
  const [, target, field] = useRoute();
  const { set, update, remove } = useStore();
  const list = sorted(p.concepts);
  const langs = ["en", ...languagesOf(p).filter((lang) => lang !== "en" && lang !== "ru")];
  const dupNames = duplicates(list.map((c) => c.name));
  const dupIds = duplicates(list.map(conceptGameId));

  const add = () => {
    const id = uid();
    set("concepts", id, { id, name: "", nameEn: "", icon: "", order: nextOrder(p.concepts) });
  };

  return (
    <>
      <PageHeader title="Концепты">
        <label className="relative flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
          <span className="concept-checker size-5 rounded-sm" />
          Фон
          <input type="color" value={color} className="absolute inset-0 size-full cursor-pointer opacity-0"
            aria-label={"Фон " + themeLabel} title={"Фон " + themeLabel}
            onChange={(event) => setChecker(event.target.value)} />
        </label>
        <Button size="icon-sm" variant="ghost" title={"Сбросить фон " + themeLabel}
          aria-label={"Сбросить фон " + themeLabel} onClick={() => setChecker()}><RotateCcw /></Button>
        <AddButton onClick={add}>Концепт</AddButton>
      </PageHeader>
      <div className="flex-1 overflow-auto p-6">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
          {list.map((c) => (
            <ConceptCard
              key={c.id}
              concept={c}
              languages={langs}
              reveal={target === c.id && field?.startsWith("Name_") ? field.slice(5) : undefined}
              dupName={dupNames.has(c.name.trim().toLowerCase())}
              dupId={dupIds.has(conceptGameId(c).toLowerCase())}
              onChange={(change) => update("concepts", c.id, change)}
              onRemove={() => {
                const used = Object.values(p.tiles).filter((t) => t.a === c.id || t.b === c.id).length;
                if (used) return toast.error(`Концепт есть в ${used} фишк${used === 1 ? "е" : "ах"}`);
                remove("concepts", c.id);
              }}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function ConceptCard({ concept: c, languages, reveal, dupName, dupId, onChange, onRemove }: { concept: Concept; languages: string[]; reveal?: string; dupName: boolean; dupId: boolean; onChange: (change: (c: Concept) => Concept) => void; onRemove: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const gameId = conceptGameId(c);

  const upload = async (f?: File) => {
    if (!f || !f.type.startsWith("image/")) return;
    try {
      const key = await backend.uploadImage(gameId || "concept", await toPng(f));
      onChange((current) => ({ ...current, image: key, icon: current.icon || `T_Concept_${conceptGameId(current)}` }));
    } catch (e) {
      toast.error(`Не удалось загрузить: ${(e as Error).message}`);
    }
  };

  return (
    <div
      data-editor-row={c.id}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: "Копировать ID", icon: <Copy />, onSelect: () => navigator.clipboard.writeText(gameId) },
          { label: "Загрузить иконку", icon: <ImageUp />, onSelect: () => file.current?.click() },
          ...(c.image ? [{ label: "Убрать иконку", icon: <ImageOff />, onSelect: () => onChange((current) => ({ ...current, image: "" })) }] : []),
          { label: "Удалить", icon: <Trash2 />, danger: true, onSelect: onRemove },
        ])
      }
      className={cn("group relative flex items-center gap-2.5 rounded-xl border bg-background p-3 pr-9 transition-colors", over && "border-stone-400 bg-stone-50")}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        upload(e.dataTransfer.files[0]);
      }}
    >
      <button className="relative flex shrink-0" onClick={() => file.current?.click()} aria-label="Загрузить иконку">
        <ConceptIcon concept={c} className="size-20 rounded-lg" />
        <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100">
          <ImageUp className="size-5" />
        </span>
      </button>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Cell field="Name" value={c.name} placeholder="Слово" className="h-7 font-medium" invalid={dupName} onChange={(v) => onChange((current) => ({ ...current, name: v }))} />
        <TranslationFields languages={languages} reveal={reveal} value={(lang) => localizedName(c, lang)}>
          {(lang) => (
            <Cell field={"Name_" + lang} label={LANGUAGE_NAME[lang] ?? lang} value={localizedName(c, lang)}
              placeholder={lang === "en" ? "English (ID в игре)" : LANGUAGE_NAME[lang] ?? lang.toUpperCase()}
              invalid={lang === "en" && (dupId || !gameId)} className="h-6 text-xs"
              onChange={(value) => onChange((current) => withLocalizedName(current, lang, value))} />
          )}
        </TranslationFields>
        <Cell field="Icon" mono value={c.icon} placeholder={`T_Concept_${gameId}`} className="h-7 text-xs text-stone-500" onChange={(v) => onChange((current) => ({ ...current, icon: v }))} />
      </div>
      <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 text-stone-400 opacity-0 group-hover:opacity-100 hover:text-destructive" onClick={onRemove} aria-label="Удалить">
        <Trash2 />
      </Button>
    </div>
  );
}
