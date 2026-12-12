import { openMenu } from "@/components/context-menu";
import { Copy, ImageOff } from "lucide-react";
import { useRef, useState } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConceptIcon, PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { backend } from "@/lib/backend";
import { type Concept, conceptGameId, nextOrder, sorted, uid } from "@/lib/model";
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
  const p = useProject();
  const { set, update, remove } = useStore();
  const list = sorted(p.concepts);
  const dupNames = duplicates(list.map((c) => c.name));
  const dupIds = duplicates(list.map(conceptGameId));

  const add = () => {
    const id = uid();
    set("concepts", id, { id, name: "", nameEn: "", icon: "", order: nextOrder(p.concepts) });
  };

  return (
    <>
      <PageHeader title="Концепты">
        <AddButton onClick={add}>Концепт</AddButton>
      </PageHeader>
      <div className="flex-1 overflow-auto p-6">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
          {list.map((c) => (
            <ConceptCard
              key={c.id}
              concept={c}
              dupName={dupNames.has(c.name.trim().toLowerCase())}
              dupId={dupIds.has(conceptGameId(c).toLowerCase())}
              onChange={(next) => update("concepts", c.id, () => next)}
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

function ConceptCard({ concept: c, dupName, dupId, onChange, onRemove }: { concept: Concept; dupName: boolean; dupId: boolean; onChange: (c: Concept) => void; onRemove: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const gameId = conceptGameId(c);

  const upload = async (f?: File) => {
    if (!f || !f.type.startsWith("image/")) return;
    try {
      const key = await backend.uploadImage(gameId || "concept", await toPng(f));
      onChange({ ...c, image: key, icon: c.icon || `T_Concept_${gameId}` });
    } catch (e) {
      toast.error(`Не удалось загрузить: ${(e as Error).message}`);
    }
  };

  return (
    <div
      onContextMenu={(e) =>
        openMenu(e, [
          { label: "Копировать ID", icon: <Copy />, onSelect: () => navigator.clipboard.writeText(gameId) },
          { label: "Загрузить иконку", icon: <ImageUp />, onSelect: () => file.current?.click() },
          ...(c.image ? [{ label: "Убрать иконку", icon: <ImageOff />, onSelect: () => onChange({ ...c, image: "" }) }] : []),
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
        <Cell value={c.name} placeholder="Слово" className="h-7 font-medium" invalid={dupName} onChange={(v) => onChange({ ...c, name: v })} />
        <Cell value={c.nameEn} placeholder="English (ID в игре)" className="h-7 text-stone-600" invalid={dupId || !gameId} onChange={(v) => onChange({ ...c, nameEn: v })} />
        <Cell mono value={c.icon} placeholder={`T_Concept_${gameId}`} className="h-7 text-xs text-stone-500" onChange={(v) => onChange({ ...c, icon: v })} />
      </div>
      <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 text-stone-400 opacity-0 group-hover:opacity-100 hover:text-destructive" onClick={onRemove} aria-label="Удалить">
        <Trash2 />
      </Button>
    </div>
  );
}
