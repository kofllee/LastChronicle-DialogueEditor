import { useEffect, useState } from "react";
import { Copy, MessageSquareText, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { type Character, type EventNode, type GraphNode, type NpcDoc, PLAYER, newNpc, nextOrder, sorted } from "@/lib/model";
import { href } from "@/lib/route";
import { useProject, useStore } from "@/lib/store";
import { AddButton, Cell, ListTable, RemoveButton, duplicates } from "./lists";

const PALETTE = ["#D5E5FB", "#F8D7D7", "#D6F0D8", "#FCE2CC", "#E8DAF5", "#FCEFC2", "#DCDDF7", "#F8D9E8", "#E3E5E8"];

export function CharactersPage() {
  const p = useProject();
  const { set, update, remove } = useStore();
  const list = sorted(p.characters);
  const dupNames = duplicates(list.map((c) => c.name));

  // The ID is the document key: renaming moves the character and its dialogue.
  const rename = (oldId: string, raw: string) => {
    const id = raw.trim().replace(/[^\p{L}\p{N}_]/gu, "");
    if (!id || id === oldId || p.characters[id] || oldId === PLAYER) return false;
    const c = p.characters[oldId];
    set("characters", id, { ...c, id });
    remove("characters", oldId);
    const doc = p.npcs[oldId];
    if (doc) {
      set("npcs", id, renameSpeaker({ ...doc, id }, oldId, id));
      remove("npcs", oldId);
    }
    for (const other of Object.values(p.npcs))
      if (other.id !== oldId) {
        const next = renameSpeaker(other, oldId, id);
        if (JSON.stringify(next) !== JSON.stringify(other)) set("npcs", other.id, next);
      }
    return true;
  };

  const add = () => {
    let n = list.length;
    while (p.characters[`Npc${n}`]) n++;
    const id = `Npc${n}`;
    set("characters", id, { id, name: "", nameEn: "", color: PALETTE[n % PALETTE.length], order: nextOrder(p.characters) });
    set("npcs", id, newNpc(id));
  };

  const removeCharacter = (c: Character) => {
    remove("characters", c.id);
    remove("npcs", c.id);
    toast(`${c.name || c.id} удалён`);
  };

  return (
    <>
      <PageHeader title="Персонажи">
        <AddButton onClick={add}>Персонаж</AddButton>
      </PageHeader>
      <ListTable
        id="characters"
        items={list}
        columns={[
          { label: "", width: 48, fixed: true },
          { label: "ID", width: 192, sort: (c) => c.id },
          { label: "Имя", width: 240, sort: (c) => c.name },
          { label: "Имя (en)", width: 240, sort: (c) => c.nameEn },
          { label: "", width: 48, fixed: true },
        ]}
        menu={(c) => [
          { label: "Открыть диалоги", icon: <MessageSquareText />, onSelect: () => (location.hash = href("npc", c.id).replace(/^#/, "")) },
          { label: "Копировать ID", icon: <Copy />, onSelect: () => navigator.clipboard.writeText(c.id) },
          ...(c.id !== PLAYER ? [{ label: "Удалить", icon: <Trash2 />, danger: true, onSelect: () => removeCharacter(c) }] : []),
        ]}
        row={(c) => (
          <>
            <td className="pl-3">
              <input type="color" value={c.color} onChange={(e) => update("characters", c.id, (v) => ({ ...v, color: e.target.value }))}
                className="size-6 cursor-pointer rounded-full border-0 bg-transparent p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-stone-300 [&::-webkit-color-swatch-wrapper]:p-0" />
            </td>
            <td>
              {c.id === PLAYER ? <span className="px-2 font-mono text-[13px] text-stone-500">{PLAYER}</span> : (
                <IdCell id={c.id} onCommit={(v) => rename(c.id, v)} />
              )}
            </td>
            <td><Cell value={c.name} placeholder="Имя над репликой" invalid={dupNames.has(c.name.trim().toLowerCase())} onChange={(v) => update("characters", c.id, (x) => ({ ...x, name: v }))} /></td>
            <td><Cell value={c.nameEn} placeholder="Name" onChange={(v) => update("characters", c.id, (x) => ({ ...x, nameEn: v }))} /></td>
            <td>
              <Button variant="ghost" size="icon-sm" asChild aria-label="Диалоги">
                <a href={href("npc", c.id)}><MessageSquareText /></a>
              </Button>
            </td>
            <td>{c.id !== PLAYER && <RemoveButton onClick={() => removeCharacter(c)} />}</td>
          </>
        )}
      />
    </>
  );
}

function renameSpeaker(doc: NpcDoc, from: string, to: string): NpcDoc {
  const node = (n: GraphNode): GraphNode => ({
    ...n,
    ...(n.kind === "lines" ? { lines: n.lines.map((l) => (l.speaker === from ? { ...l, speaker: to } : l)) } : {}),
    children: n.children.map((e) => ({ ...e, node: node(e.node) })),
  }) as GraphNode;
  return {
    ...doc,
    learnable: doc.learnable.map((r) => (r.from === from ? { ...r, from: to } : r)),
    events: doc.events.map((e) => node(e) as EventNode),
  };
}

function IdCell({ id, onCommit }: { id: string; onCommit: (v: string) => boolean }) {
  const [value, setValue] = useState(id);
  useEffect(() => {
    setValue(id);
  }, [id]);
  const commit = () => {
    if (value !== id && !onCommit(value)) setValue(id);
  };
  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className="h-8 w-full rounded-md border border-transparent bg-transparent px-2 font-mono text-[13px] outline-none hover:border-stone-200 focus:border-stone-300 focus:bg-background"
    />
  );
}
