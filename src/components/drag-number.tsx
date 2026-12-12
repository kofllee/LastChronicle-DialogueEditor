import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

// A number field as in Unreal: drag sideways inside it to change the value, or click and type.
export function DragNumber({ value, onChange, onDone, min = -Infinity, max = Infinity, step = 1, pixelsPerStep = 6, label, suffix = "", className, fillClassName = "bg-stone-100", title }: {
  value: number;
  onChange: (v: number) => void;
  onDone?: (v: number, how: "drag" | "type") => void; // the drag ended or the typed number was entered
  min?: number;
  max?: number;
  step?: number;
  pixelsPerStep?: number;
  label?: string;
  suffix?: string;
  className?: string;
  fillClassName?: string; // color of the filled part (min to value)
  title?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const drag = useRef<{ x: number; v: number; moved: boolean; last: number } | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));

  const commit = () => {
    const n = parseFloat(draft.replace(",", "."));
    if (Number.isFinite(n)) {
      onChange(clamp(n));
      onDone?.(clamp(n), "type");
    }
    setEditing(false);
  };

  return (
    <div
      title={title ?? "Тяните влево или вправо, или нажмите и введите число"}
      className={cn(
        "relative inline-flex h-7 min-w-16 items-center overflow-hidden rounded-md border bg-background text-xs tabular-nums transition-colors select-none",
        !editing && "cursor-ew-resize hover:border-stone-400",
        editing && "border-sky-500 ring-2 ring-sky-500/20",
        className,
      )}
      onPointerDown={(e) => {
        if (editing || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, v: value, moved: false, last: value };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (Math.abs(dx) > 2) d.moved = true;
        if (d.moved) {
          const next = clamp(d.v + Math.round(dx / pixelsPerStep) * step);
          d.last = next;
          if (next !== value) onChange(next);
        }
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          setDraft(String(value));
          setEditing(true);
        } else if (d) onDone?.(d.last, "drag");
      }}
    >
      {/* Fill shows where the value sits between min and max. */}
      {Number.isFinite(min) && Number.isFinite(max) && (
        <span className={cn("pointer-events-none absolute inset-y-0 left-0", fillClassName)} style={{ width: `${((value - min) / (max - min)) * 100}%` }} />
      )}
      {label && <span className="relative pl-2 text-muted-foreground">{label}</span>}
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEditing(false);
            e.stopPropagation();
          }}
          className="relative w-full min-w-0 bg-transparent px-2 text-center outline-none"
        />
      ) : (
        <span className="relative flex-1 px-2 text-center">{value}{suffix}</span>
      )}
    </div>
  );
}
