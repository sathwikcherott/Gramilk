const blockTags = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DIV", "H1", "H2", "H3", "H4", "H5", "H6",
  "LI", "OL", "P", "PRE", "SECTION", "UL"]);

/** Project paragraph boundaries into the text without changing the editor's DOM. */
export function richText(editor: HTMLElement): { text: string; range: (start: number, end: number) => Range | null } {
  const runs: { node: Text; start: number; end: number }[] = [];
  let text = "";
  let blockBreak = false;

  function flushBlockBreak(): void {
    if (blockBreak && text && !text.endsWith("\n")) text += "\n";
    blockBreak = false;
  }

  function visit(node: Node): void {
    if (node instanceof Text && node.length) {
      flushBlockBreak();
      runs.push({ node, start: text.length, end: text.length + node.length });
      text += node.data;
      return;
    }
    if (!(node instanceof HTMLElement) || node.hidden || node.matches("script, style, [contenteditable='false']")) return;
    if (node.tagName === "BR") {
      flushBlockBreak();
      text += "\n";
      return;
    }
    const block = blockTags.has(node.tagName);
    if (block) blockBreak = true;
    node.childNodes.forEach(visit);
    if (block) blockBreak = true;
  }

  editor.childNodes.forEach(visit);
  function range(start: number, end: number): Range | null {
    if (text.slice(start, end).includes("\n")) return null;
    const first = runs.find((run) => start >= run.start && start < run.end) ??
      (start === end ? runs.find((run) => start === run.end) : undefined);
    const last = start === end ? first : runs.find((run) => end > run.start && end <= run.end);
    if (!first || !last) return null;
    // The projected text can omit non-editable content. A replacement must never cross it.
    const result = document.createRange();
    result.setStart(first.node, start - first.start);
    result.setEnd(last.node, end - last.start);
    return result.toString() === text.slice(start, end) &&
      !Array.from(editor.querySelectorAll("[contenteditable='false']")).some((node) => result.intersectsNode(node))
      ? result : null;
  }
  return { text, range };
}
