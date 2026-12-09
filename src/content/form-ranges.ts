const textProperties = [
  "direction", "font", "font-feature-settings", "font-kerning", "font-variation-settings",
  "letter-spacing", "line-height", "tab-size", "text-align", "text-indent", "text-transform",
  "word-break", "word-spacing",
];

/** Native text controls expose selection offsets, but no DOM ranges for their displayed text. */
export function measureFormRanges(
  editor: HTMLInputElement | HTMLTextAreaElement,
  ranges: { start: number; end: number }[],
): DOMRect[][] {
  const style = getComputedStyle(editor);
  const box = editor.getBoundingClientRect();
  const mirror = document.createElement("div");
  mirror.style.all = "initial";
  const singleLine = editor instanceof HTMLInputElement;
  for (const property of textProperties) mirror.style.setProperty(property, style.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: "fixed", visibility: "hidden", pointerEvents: "none", boxSizing: "border-box",
    left: `${box.left + editor.clientLeft}px`, top: `${box.top + editor.clientTop}px`,
    width: `${editor.clientWidth}px`, padding: style.padding, margin: "0", border: "0",
    whiteSpace: singleLine || editor.wrap === "off" ? "pre" : "pre-wrap",
    overflowWrap: singleLine ? "normal" : "break-word",
  });
  if (singleLine) {
    const available = editor.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    mirror.style.lineHeight = `${Math.max(available, 0)}px`;
  }
  const value = document.createTextNode(editor.value);
  mirror.append(value);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    return ranges.map(({ start, end }) => {
      range.setStart(value, start);
      range.setEnd(value, end);
      return Array.from(range.getClientRects(), (rect) =>
        new DOMRect(rect.x - editor.scrollLeft, rect.y - editor.scrollTop, rect.width, rect.height));
    });
  } finally {
    mirror.remove();
  }
}
