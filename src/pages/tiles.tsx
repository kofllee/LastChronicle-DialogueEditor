import { ArrowLeftRight, Copy, CopyPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConceptIcon, PageHeader, TileView } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type Project, type Tile, nextOrder, sorted, tileGameId, uid } from "@/lib/model";
import { useProject, useStore } from "@/lib/store";
import { AddButton, ListTable, NoteCell, RemoveButton } from "./lists";

// Where a tile is used, so it is not deleted by accident.
function usage(p: Project, id: string) {
  let n = 0;
  const count = (text: string) => (text.includes(id) ? 1 : 0);
  for (const doc of Object.values(p.npcs)) {
    n += doc.knows.filter((r) => r.tile === id).length + doc.learnable.filter((r) => r.tile === id).length;
    n += count(JSON.stringify(doc.events));
  }
  return n;
}

export function TilesPage() {
  const p = useProject();
  const { set, update, remove } = useStore();
  const list = sorted(p.tiles);
  const pairs = new Map<string, number>();
  for (const t of list) {
    const k = [t.a, t.b].sort().join("|");
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }

  const add = () => {
    const id = uid();
    set("tiles", id, { id, a: "", b: "", note: "", order: nextOrder(p.tiles) });
  };

  const name = (id: string) => p.concepts[id]?.name ?? "";
  const removeTile = (t: Tile) => {
    const used = usage(p, t.id);
    if (used) return void toast.error(`Фишка используется в диалогах (${used})`);
    remove("tiles", t.id);
  };

  return (
    <>
      <PageHeader title="Фишки">
        <AddButton onClick={add}>Фишка</AddButton>
      </PageHeader>
      <ListTable
        id="tiles"
        items={list}
        columns={[
          { label: "Фишка", width: 270, sort: (t) => `${name(t.a)} ${name(t.b)}` },
          { label: "A", width: 176, sort: (t) => name(t.a) },
          { label: "B", width: 176, sort: (t) => name(t.b) },
          { label: "ID в игре", width: 200, sort: (t) => tileGameId(p, t) },
          { label: "Заметка", width: 240, sort: (t) => t.note },
        ]}
        menu={(t) => [
          { label: "Копировать ID в игре", icon: <Copy />, onSelect: () => navigator.clipboard.writeText(tileGameId(p, t)) },
          { label: "Поменять A и B", icon: <ArrowLeftRight />, onSelect: () => update("tiles", t.id, (x) => ({ ...x, a: x.b, b: x.a })) },
          { label: "Дублировать", icon: <CopyPlus />, onSelect: () => { const id = uid(); set("tiles", id, { ...t, id, order: nextOrder(p.tiles) }); } },
          { label: "Удалить", icon: <Trash2 />, danger: true, onSelect: () => removeTile(t) },
        ]}
        row={(t) => {
          const dup = (pairs.get([t.a, t.b].sort().join("|")) ?? 0) > 1;
          return (
            <>
              <td className="pl-3"><TileView tile={t} /></td>
              <td><ConceptPick p={p} value={t.a} onChange={(a) => update("tiles", t.id, (x) => ({ ...x, a }))} /></td>
              <td><ConceptPick p={p} value={t.b} onChange={(b) => update("tiles", t.id, (x) => ({ ...x, b }))} /></td>
              <td className="px-3 font-mono text-xs text-stone-500" aria-invalid={dup}>
                {tileGameId(p, t)}
                {dup && <span className="ml-2 text-destructive">повтор</span>}
              </td>
              <td className="h-px py-1"><NoteCell value={t.note} placeholder="Заметка" onChange={(note) => update("tiles", t.id, (x: Tile) => ({ ...x, note }))} /></td>
              <td><RemoveButton onClick={() => removeTile(t)} /></td>
            </>
          );
        }}
      />
    </>
  );
}

function ConceptPick({ p, value, onChange }: { p: Project; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const c = p.concepts[value];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="h-9 w-full justify-start gap-2 px-2 font-normal">
          <ConceptIcon concept={c} className="size-6" />
          {c ? c.name : <span className="text-muted-foreground">Концепт</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          <CommandInput placeholder="Поиск" />
          <CommandList>
            <CommandEmpty>Нет концептов</CommandEmpty>
            <CommandGroup>
              {sorted(p.concepts).map((x) => (
                <CommandItem key={x.id} value={`${x.name} ${x.nameEn}`} onSelect={() => (onChange(x.id), setOpen(false))}>
                  <ConceptIcon concept={x} className="size-6" />
                  {x.name}
                  <span className="ml-auto text-xs text-muted-foreground">{x.nameEn}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
