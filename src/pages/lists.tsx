import { useCallback, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ListRestart, MoveHorizontal, Plus, Trash2 } from "lucide-react";
import { type MenuItem, openMenu } from "@/components/context-menu";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

// Shared pieces of the list pages: inline cells that look like text until focused.

export function Cell({ value, onChange, placeholder, className, mono, invalid, field, label }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; mono?: boolean; invalid?: boolean; field?: string; label?: string }) {
  return (
    <input
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      data-editor-field={field}
      aria-label={label}
      aria-invalid={invalid || undefined}
      className={cn(
        "h-8 w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 text-sm outline-none transition-colors placeholder:text-stone-400 hover:border-stone-200 focus:border-stone-300 focus:bg-background aria-invalid:border-red-300 aria-invalid:bg-red-50",
        mono && "font-mono text-[13px]",
        className,
      )}
    />
  );
}

// A note: looks like the other cells (no fill), takes the whole height of its cell (put it in a td with h-px), wraps and grows.
export function NoteCell({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <textarea
      value={value}
      placeholder={placeholder}
      rows={1}
      onChange={(e) => onChange(e.target.value)}
      className="block h-full min-h-8 w-full min-w-56 resize-none rounded-md border border-transparent bg-transparent px-2 py-[5px] text-sm leading-5 outline-none transition-colors [field-sizing:content] placeholder:text-stone-400 hover:border-stone-200 focus:border-stone-300 focus:bg-background"
    />
  );
}

export interface Column<T> {
  label: string;
  width: number; // starting width in px; the last data column takes the rest
  sort?: (item: T) => string | number | boolean;
  hidden?: boolean;
  fixed?: boolean; // not resizable (icon and button columns)
}

export type { MenuItem };

type Sort = { col: number; dir: 1 | -1 } | null;

// A table of a list page: click a header to sort (again to reverse, a third time to reset),
// drag a header edge to resize, right click a header or a row for its menu. Sort and widths are kept per table.
export function ListTable<T extends { id: string }>({ id, columns, items, row, menu }: {
  id: string;
  columns: Column<T>[];
  items: T[];
  row: (item: T) => React.ReactNode;
  menu?: (item: T) => MenuItem[];
}) {
  const [sort, setSort] = useLocal<Sort>(`lc-table-${id}-sort`, null);
  const [widths, setWidths] = useLocal<number[]>(`lc-table-${id}-w`, columns.map((c) => c.width));
  const width = (i: number) => widths[i] ?? columns[i].width;

  const shown = useMemo(() => {
    const key = sort && !columns[sort.col]?.hidden && columns[sort.col]?.sort;
    if (!sort || !key) return items;
    return [...items].sort((x, y) => {
      const a = key(x), b = key(y);
      const r = typeof a === "string" || typeof b === "string" ? String(a).localeCompare(String(b), "ru", { numeric: true }) : Number(a) - Number(b);
      return r * sort.dir;
    });
  }, [items, sort, columns]);

  const cycle = (i: number) =>
    setSort(!sort || sort.col !== i ? { col: i, dir: 1 } : sort.dir === 1 ? { col: i, dir: -1 } : null);

  const resize = (i: number, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const start = e.clientX, from = width(i);
    const move = (m: PointerEvent) => setWidths((w) => columns.map((_, k) => (k === i ? Math.max(48, from + m.clientX - start) : (w[k] ?? columns[k].width))));
    const up = () => (window.removeEventListener("pointermove", move), window.removeEventListener("pointerup", up), (document.body.style.cursor = ""));
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const headerMenu = (i: number): MenuItem[] => [
    ...(columns[i].sort
      ? [
          { label: "По возрастанию", icon: <ArrowUp />, onSelect: () => setSort({ col: i, dir: 1 }) },
          { label: "По убыванию", icon: <ArrowDown />, onSelect: () => setSort({ col: i, dir: -1 }) },
        ]
      : []),
    ...(sort ? [{ label: "Исходный порядок", icon: <ListRestart />, onSelect: () => setSort(null) }] : []),
    { label: "Сбросить ширину столбцов", icon: <MoveHorizontal />, onSelect: () => setWidths(columns.map((c) => c.width)) },
  ];

  const last = columns.reduce((k, c, i) => (c.fixed || c.hidden ? k : i), 0);
  return (
    <div className="flex-1 overflow-auto">
      <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
        <colgroup>
          {columns.map((column, i) => <col key={i} hidden={column.hidden} style={i === last ? undefined : { width: width(i) }} />)}
          <col style={{ width: 48 }} />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background">
          <tr>
            {columns.map((c, i) => (
              <th
                key={i}
                hidden={c.hidden}
                onClick={() => c.sort && cycle(i)}
                onContextMenu={(e) => openMenu(e, headerMenu(i))}
                className={cn("group/th relative border-b px-3 py-2 text-left text-xs font-medium text-stone-500 select-none", c.sort && "cursor-pointer hover:text-stone-800")}
              >
                <span className="inline-flex items-center gap-1">
                  {c.label}
                  {sort?.col === i && (sort.dir === 1 ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />)}
                </span>
                {!c.fixed && i !== last && (
                  <span
                    onPointerDown={(e) => resize(i, e)}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => (e.stopPropagation(), setWidths((w) => columns.map((col, k) => (k === i ? col.width : (w[k] ?? col.width)))))}
                    className="absolute inset-y-1 -right-1 z-10 w-2 cursor-col-resize rounded after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-stone-200 hover:after:w-0.5 hover:after:bg-sky-500"
                    title="Ширина столбца, двойной клик сбрасывает"
                  />
                )}
              </th>
            ))}
            <th className="border-b" />
          </tr>
        </thead>
        <tbody className="[&_td]:truncate [&_td]:border-b [&_td]:border-stone-100 [&_td]:px-1 [&_td]:py-1">
          {shown.map((item) => (
            <tr
              key={item.id}
              data-editor-row={item.id}
              className="group transition-colors hover:bg-stone-50"
              onContextMenu={(e) => menu && openMenu(e, menu(item))}
            >
              {row(item)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function useLocal<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback((next: T | ((old: T) => T)) => setV((old) => {
    const val = typeof next === "function" ? (next as (o: T) => T)(old) : next;
    localStorage.setItem(key, JSON.stringify(val));
    return val;
  }), [key]);
  return [v, set];
}

export function RemoveButton({ onClick, label = "Удалить" }: { onClick: () => void; label?: string }) {
  return (
    <Button variant="ghost" size="icon-sm" className="text-stone-400 opacity-0 group-hover:opacity-100 hover:text-destructive" onClick={onClick} aria-label={label}>
      <Trash2 />
    </Button>
  );
}

export function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <Button size="sm" onClick={onClick}>
      <Plus /> {children}
    </Button>
  );
}

export const duplicates = (values: string[]) => {
  const seen = new Set<string>(), dup = new Set<string>();
  for (const v of values.map((x) => x.trim().toLowerCase()).filter(Boolean)) (seen.has(v) ? dup : seen).add(v);
  return dup;
};
