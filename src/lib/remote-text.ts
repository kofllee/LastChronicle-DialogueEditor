import { EditorView } from "@codemirror/view";

export type Mark = { left: number; top: number; width: number; height: number; color: string; outline?: boolean; clipPath?: string };
type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

// Browser inputs have no text nodes. Measure their local text with the same wrapping and scroll.
function mirror(field: HTMLInputElement | HTMLTextAreaElement) {
  const style = getComputedStyle(field);
  const box = field.getBoundingClientRect();
  const copy = document.createElement("div");
  const single = field instanceof HTMLInputElement;
  Object.assign(copy.style, {
    position: "fixed", top: "0", left: "0", visibility: "hidden", pointerEvents: "none",
    boxSizing: "border-box", width: field.clientWidth + "px", padding: style.padding,
    font: style.font, fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight,
    lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, textAlign: style.textAlign,
    direction: style.direction, textTransform: style.textTransform, tabSize: style.tabSize,
    whiteSpace: single ? "pre" : "pre-wrap", overflowWrap: "break-word",
  });
  const text = document.createTextNode(field.value + "\u200b");
  copy.append(text);
  document.body.append(copy);
  const scale = box.width / field.offsetWidth;
  const x = box.left + (field.clientLeft - field.scrollLeft) * scale;
  const y = box.top + (field.clientTop - field.scrollTop + (single ? (field.clientHeight - copy.offsetHeight) / 2 : 0)) * scale;
  const project = (r: Box) => ({ left: x + r.left * scale, right: x + r.right * scale, top: y + r.top * scale, bottom: y + r.bottom * scale });
  return { copy, text, project };
}

export function remoteText(target: HTMLElement, anchor: number, head: number, color: string, marks: Mark[]) {
  const box = target.getBoundingClientRect();
  const clip = (r: Box) => {
    const left = Math.max(box.left, r.left), right = Math.min(box.right, r.right);
    const top = Math.max(box.top, r.top), bottom = Math.min(box.bottom, r.bottom);
    if (right > left && bottom > top) marks.push({ left, top, width: right - left, height: bottom - top, color });
  };
  const from = Math.min(anchor, head), to = Math.max(anchor, head);
  const range = document.createRange();
  const cm = target.matches(".cm-content") ? target : target.querySelector<HTMLElement>(".cm-content");
  const view = cm && EditorView.findFromDOM(cm);
  if (view) {
    for (const span of view.visibleRanges) {
      const a = Math.max(from, span.from), b = Math.min(to, span.to);
      if (a >= b) continue;
      const start = view.domAtPos(a), end = view.domAtPos(b);
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      for (const rect of range.getClientRects()) clip(rect);
    }
    return view.coordsAtPos(Math.min(head, view.state.doc.length));
  }
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const { copy, text, project } = mirror(target);
    try {
      const length = target.value.length;
      range.setStart(text, Math.min(from, length));
      range.setEnd(text, Math.min(to, length));
      for (const rect of range.getClientRects()) clip(project(rect));
      range.setStart(text, Math.min(head, length));
      range.collapse(true);
      return project(range.getBoundingClientRect());
    } finally { copy.remove(); }
  }
  if (target.matches("[data-condition]")) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let caret: DOMRect | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      const local = (n: number) => Math.max(0, Math.min(n - offset, length));
      range.setStart(node, local(from));
      range.setEnd(node, local(to));
      for (const rect of range.getClientRects()) clip(rect);
      if (head >= offset && head <= offset + length) {
        range.setStart(node, local(head));
        range.collapse(true);
        caret = range.getBoundingClientRect();
      }
      offset += length;
    }
    return caret;
  }
  return null;
}
