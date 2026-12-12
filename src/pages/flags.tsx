import { Copy, ToggleRight, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common";
import { Switch } from "@/components/ui/switch";
import { type Flag, nextOrder, sorted, uid } from "@/lib/model";
import { useProject, useStore } from "@/lib/store";
import { AddButton, Cell, ListTable, RemoveButton, duplicates } from "./lists";

export function FlagsPage() {
  const p = useProject();
  const { set, update, remove } = useStore();
  const list = sorted(p.flags);
  const dup = duplicates(list.map((f) => f.name));

  const used = (name: string) =>
    Object.values(p.npcs).some((d) => new RegExp(`flag:\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(JSON.stringify(d)));

  const removeFlag = (f: Flag) => {
    if (f.name && used(f.name)) return void toast.error(`Флаг ${f.name} есть в условиях`);
    remove("flags", f.id);
  };

  return (
    <>
      <PageHeader title="Флаги">
        <AddButton onClick={() => {
          const id = uid();
          set("flags", id, { id, name: "", description: "", initial: false, order: nextOrder(p.flags) });
        }}>Флаг</AddButton>
      </PageHeader>
      <ListTable
        id="flags"
        items={list}
        columns={[
          { label: "Флаг", width: 256, sort: (f) => f.name },
          { label: "Что значит", width: 320, sort: (f) => f.description },
          { label: "В начале цикла", width: 150, sort: (f) => f.initial },
        ]}
        menu={(f) => [
          { label: "Копировать имя", icon: <Copy />, onSelect: () => navigator.clipboard.writeText(f.name) },
          { label: f.initial ? "В начале: выключен" : "В начале: включён", icon: <ToggleRight />, onSelect: () => update("flags", f.id, (x) => ({ ...x, initial: !x.initial })) },
          { label: "Удалить", icon: <Trash2 />, danger: true, onSelect: () => removeFlag(f) },
        ]}
        row={(f) => (
          <>
            <td className="pl-2">
              <Cell mono value={f.name} placeholder="GateOpen" invalid={dup.has(f.name.trim().toLowerCase()) || /\s/.test(f.name.trim())}
                onChange={(name) => update("flags", f.id, (x) => ({ ...x, name: name.replace(/\s/g, "") }))} />
            </td>
            <td><Cell value={f.description} placeholder="Описание" onChange={(description) => update("flags", f.id, (x) => ({ ...x, description }))} /></td>
            <td className="px-3">
              <Switch checked={f.initial} onCheckedChange={(initial) => update("flags", f.id, (x) => ({ ...x, initial }))} />
            </td>
            <td><RemoveButton onClick={() => removeFlag(f)} /></td>
          </>
        )}
      />
    </>
  );
}
