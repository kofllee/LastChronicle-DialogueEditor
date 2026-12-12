import { EditorView } from "@codemirror/view";

const editable = "input, textarea, select, button, [contenteditable='true']";
export function editorTarget(id: string, field?: string, graph = false): HTMLElement | null {
  const escaped = CSS.escape(id);
  const row = document.querySelector<HTMLElement>('[role="dialog"][data-editor-row="' + escaped + '"]')
    ?? document.querySelector<HTMLElement>('main [data-editor-row="' + escaped + '"]')
    ?? (graph ? document.querySelector<HTMLElement>('main .react-flow__node[data-id="' + escaped + '"]') : null);
  if (!row) return null;
  const input = field ? row.querySelector<HTMLElement>('[data-editor-field="' + CSS.escape(field) + '"]') : null;
  const cell = field !== undefined && /^\d+$/.test(field) && row instanceof HTMLTableRowElement ? row.cells[Number(field)] : null;
  const nodeField = graph && field?.startsWith("node-") ? row.querySelectorAll<HTMLElement>(editable)[Number(field.slice(5))] : null;
  return input ?? nodeField ?? cell?.querySelector<HTMLElement>(editable) ?? cell ?? row;
}

export function focusEditorRow(id: string, field?: string, graph = false) {
  let observer: MutationObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    observer?.disconnect();
    clearTimeout(timer);
  };
  const move = () => {
    const target = editorTarget(id, field, graph);
    if (!target || target.closest("[inert]") || !target.getClientRects().length || (field?.startsWith("Name_") && target.dataset.editorField !== field)) return false;
    if (id === "dialogue-text" && field?.startsWith("text-")) {
      const content = target.querySelector<HTMLElement>(".cm-content");
      const view = content && EditorView.findFromDOM(content);
      if (!view) return false;
      const anchor = Math.max(0, Math.min(view.state.doc.length, parseInt(field.slice(5), 10) || 0));
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
      stop();
      return true;
    }
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!target.matches("input, textarea, select, [tabindex]")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    Object.assign(target.style, { scrollMargin: "1rem" });
    target.animate([{ outline: "2px solid var(--ring)" }, { outline: "2px solid transparent" }], { duration: 1200 });
    stop();
    return true;
  };
  if (!move()) {
    const main = document.querySelector("main");
    if (main) {
      observer = new MutationObserver(move);
      observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "inert", "style"] });
      timer = setTimeout(stop, 2500);
    }
  }
  return stop;
}
