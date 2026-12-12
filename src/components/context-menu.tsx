import { useEffect, useState } from "react";
import { ClipboardPaste, Copy, Scissors, TextSelect } from "lucide-react";
import { EditorView } from "@codemirror/view";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

// One right-click menu for the whole editor. A component calls openMenu(e, items) in its onContextMenu;
// text fields add cut / copy / paste / select all on top, so the browser's own menu never shows.

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

type State = { x: number; y: number; groups: MenuItem[][] } | null;
let show: (s: State) => void = () => {};

export function openMenu(e: React.MouseEvent | MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  const text = textItems(e.target as HTMLElement);
  show({ x: e.clientX, y: e.clientY, groups: [text, items].filter((g) => g.length) });
}

// Cut / copy / paste for inputs, textareas and code editors under the click.
function textItems(target: HTMLElement | null): MenuItem[] {
  if (!target) return [];
  const cm = target.closest(".cm-editor") as HTMLElement | null;
  if (cm) {
    const view = EditorView.findFromDOM(cm);
    if (!view) return [];
    const sel = () => view.state.selection.main;
    const selected = () => view.state.sliceDoc(sel().from, sel().to);
    return [
      { label: "Вырезать", icon: <Scissors />, disabled: sel().empty, onSelect: () => (navigator.clipboard.writeText(selected()), view.dispatch(view.state.replaceSelection(""))) },
      { label: "Копировать", icon: <Copy />, disabled: sel().empty, onSelect: () => navigator.clipboard.writeText(selected()) },
      { label: "Вставить", icon: <ClipboardPaste />, onSelect: async () => (view.focus(), view.dispatch(view.state.replaceSelection(await navigator.clipboard.readText()))) },
      { label: "Выделить всё", icon: <TextSelect />, onSelect: () => (view.focus(), view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })) },
    ];
  }
  const el = target.closest("input, textarea") as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el || (el instanceof HTMLInputElement && !/^(text|search|url|email|number|)$/.test(el.type))) return [];
  const start = el.selectionStart ?? 0, end = el.selectionEnd ?? 0;
  const put = (text: string) => {
    el.focus();
    el.setSelectionRange(start, end);
    document.execCommand("insertText", false, text); // keeps the field's own undo and fires React's onChange
  };
  return [
    { label: "Вырезать", icon: <Scissors />, disabled: start === end || el.readOnly, onSelect: () => (navigator.clipboard.writeText(el.value.slice(start, end)), put("")) },
    { label: "Копировать", icon: <Copy />, disabled: start === end, onSelect: () => navigator.clipboard.writeText(el.value.slice(start, end)) },
    { label: "Вставить", icon: <ClipboardPaste />, disabled: el.readOnly, onSelect: async () => put(await navigator.clipboard.readText()) },
    { label: "Выделить всё", icon: <TextSelect />, onSelect: () => (el.focus(), el.select()) },
  ];
}

export function ContextMenuHost() {
  const [state, setState] = useState<State>(null);
  useEffect(() => {
    show = setState;
    // Anything without its own menu: text fields get the text menu, the rest keeps no menu at all.
    const onContext = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const items = textItems(e.target as HTMLElement);
      e.preventDefault();
      if (items.length) setState({ x: e.clientX, y: e.clientY, groups: [items] });
    };
    document.addEventListener("contextmenu", onContext);
    return () => document.removeEventListener("contextmenu", onContext);
  }, []);
  return (
    <DropdownMenu open={!!state} onOpenChange={(o) => !o && setState(null)} modal={false}>
      <DropdownMenuTrigger asChild>
        <span className="pointer-events-none fixed size-0" style={{ left: state?.x ?? 0, top: state?.y ?? 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={2} className="min-w-52 [&_[role=menuitem]]:whitespace-nowrap" onCloseAutoFocus={(e) => e.preventDefault()}>
        {state?.groups.map((g, i) => (
          <div key={i}>
            {i > 0 && <DropdownMenuSeparator />}
            {g.map((m, k) => (
              <DropdownMenuItem key={k} variant={m.danger ? "destructive" : "default"} disabled={m.disabled} onSelect={m.onSelect}>
                {m.icon}
                {m.label}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
