import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Redo2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { backend } from "@/lib/backend";
import { type Concept, type Project, type Tile, sorted, tileLabel } from "@/lib/model";
import { useProject, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function useImage(key?: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (key) backend.imageUrl(key).then((u) => live && setUrl(u)).catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  return url;
}

// Only tint transparent monochrome artwork. Never modify the uploaded texture.
const stencilCache = new Map<string, boolean>();
function isStencil(image: HTMLImageElement) {
  const cached = stencilCache.get(image.src);
  if (cached !== undefined) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(image, 0, 0, 64, 64);
  const pixels = ctx.getImageData(0, 0, 64, 64).data;
  let transparent = false, min = 255, max = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 32) { transparent = true; continue; }
    min = Math.min(min, pixels[i], pixels[i + 1], pixels[i + 2]);
    max = Math.max(max, pixels[i], pixels[i + 1], pixels[i + 2]);
  }
  const stencil = transparent && (min >= 225 || max <= 30);
  if (stencilCache.size >= 256) stencilCache.clear();
  stencilCache.set(image.src, stencil);
  return stencil;
}

export function ConceptIcon({ concept, className }: { concept?: Concept; className?: string }) {
  const url = useImage(concept?.image);
  return (
    <span className={cn("inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md concept-icon", className)}>
      {url ? <img key={url} crossOrigin="anonymous" src={url} alt="" className="size-full object-contain p-0.5" draggable={false}
        onLoad={({ currentTarget }) => currentTarget.classList.toggle("concept-stencil", isStencil(currentTarget))} /> : <span className="text-[0.7em] font-semibold">{concept?.name.slice(0, 2) ?? "?"}</span>}
    </span>
  );
}

// A tile as in the game: two square halves, each with its concept icon on top and the name under it.
const TILE_SIZE = {
  sm: { half: "size-11", icon: "size-6", text: "text-[9px]" },
  md: { half: "size-[3.75rem]", icon: "size-8", text: "text-[11px]" },
  lg: { half: "size-[4.75rem]", icon: "size-10", text: "text-xs" },
};

export function TileView({ tile, size = "md", vertical, className }: { tile?: Tile; size?: "sm" | "md" | "lg"; vertical?: boolean; className?: string }) {
  const p = useProject();
  const a = tile && p.concepts[tile.a], b = tile && p.concepts[tile.b];
  const z = TILE_SIZE[size];
  const half = (c?: Concept) => (
    <span className={cn("flex shrink-0 flex-col items-center justify-center gap-1 px-1", z.half)}>
      <ConceptIcon concept={c} className={z.icon} />
      <span className={cn("w-full truncate text-center leading-none font-medium text-[var(--tile-caption)]", z.text)}>{c?.name ?? "?"}</span>
    </span>
  );
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-[var(--tile-border)] tile-checker shadow-[0_1px_0_var(--tile-border)]",
        vertical && "flex-col",
        className,
      )}
    >
      {half(a)}
      <span className={cn("bg-[var(--tile-border)]", vertical ? "h-px w-full" : "w-px self-stretch")} />
      {half(b)}
    </span>
  );
}

export function TileSelect({ value, onChange, placeholder = "Фишка", className }: { value: string; onChange: (id: string) => void; placeholder?: string; className?: string }) {
  const p = useProject();
  const [open, setOpen] = useState(false);
  const tile = p.tiles[value];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className={cn("h-auto justify-start gap-1.5 px-1 py-0.5", className)}>
          {tile ? <TileView tile={tile} /> : <span className="text-muted-foreground">{placeholder}</span>}
          <ChevronsUpDown className="opacity-40" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <TileCommand p={p} value={value} onPick={(id) => { onChange(id); setOpen(false); }} />
      </PopoverContent>
    </Popover>
  );
}

export function TileCommand({ p, value, onPick, exclude = [] }: { p: Project; value?: string; onPick: (id: string) => void; exclude?: string[] }) {
  return (
    <Command>
      <CommandInput placeholder="Поиск" />
      <CommandList>
        <CommandEmpty>Нет фишек</CommandEmpty>
        <CommandGroup>
          {sorted(p.tiles).filter((t) => !exclude.includes(t.id)).map((t) => (
            <CommandItem key={t.id} value={`${tileLabel(p, t)} ${t.id}`} onSelect={() => onPick(t.id)}>
              <TileView tile={t} size="sm" />
              <span className="truncate text-xs">{tileLabel(p, t)}</span>
              {value === t.id && <Check className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function Speaker({ id, className }: { id: string; className?: string }) {
  const p = useProject();
  const c = p.characters[id];
  if (!id) return <span className={cn("text-xs italic text-muted-foreground", className)}>описание</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", className)}>
      <span className="size-2.5 rounded-full" style={{ background: c?.color ?? "#ccc" }} />
      {c?.name || id}
    </span>
  );
}

// Page title bar: optional control before the title, a centered control (view switch) and actions on the right.
export const announce = (verb: string, label: string | null) =>
  toast(label ? `${verb}: ${label}` : verb === "Отменено" ? "Нечего отменять" : "Нечего возвращать", { id: "undo", duration: 2200 });

// Undo / redo sit at the top right of every page.
function UndoRedo() {
  const { undo, redo, canUndo, canRedo } = useStore();
  return (
    <div className="-mr-2 flex items-center gap-0.5 border-l pl-2">
      <Button variant="ghost" size="icon-sm" disabled={!canUndo} onClick={() => announce("Отменено", undo())} title="Отменить (Ctrl+Z)" aria-label="Отменить"><Undo2 /></Button>
      <Button variant="ghost" size="icon-sm" disabled={!canRedo} onClick={() => announce("Возвращено", redo())} title="Повторить (Ctrl+Shift+Z)" aria-label="Повторить"><Redo2 /></Button>
    </div>
  );
}

export function PageHeader({ title, children, leading, center }: { title: string; children?: React.ReactNode; leading?: React.ReactNode; center?: React.ReactNode }) {
  return (
    <header className="relative flex h-14 shrink-0 items-center gap-3 border-b px-6">
      {leading}
      <h1 className="text-base font-semibold">{title}</h1>
      {center && <div className="absolute left-1/2 -translate-x-1/2">{center}</div>}
      <div className="ml-auto flex items-center gap-2">{children}</div>
      <UndoRedo />
    </header>
  );
}
