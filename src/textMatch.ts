// PDF.js breaks lines and glyph runs at layout boundaries. Keep exact UTF-16
// offsets so a visual match never alters PDF.js text nodes or the selection.
export function pdfTerm(text: string) {
  return text
    .normalize("NFKC")
    .replace(/[\s\u00ad]/gu, "")
    .toLowerCase();
}
type Character = { run: number; start: number; end: number };
export function matchRuns(runs: string[], queries: string[]) {
  const needles = Array.from(new Set(queries.map(pdfTerm).filter(Boolean)));
  const offsets: Character[] = [];
  let corpus = "";
  for (const [run, value] of runs.entries()) {
    let start = 0;
    for (const glyph of value) {
      const end = start + glyph.length;
      const word = pdfTerm(glyph);
      corpus += word;
      for (let n = 0; n < word.length; n++) offsets.push({ run, start, end });
      start = end;
    }
  }
  const found: { first: Character; last: Character }[] = [];
  for (const needle of needles) {
    let i = corpus.indexOf(needle);
    while (i !== -1 && found.length < 500) {
      found.push({ first: offsets[i], last: offsets[i + needle.length - 1] });
      i = corpus.indexOf(needle, i + needle.length);
    }
  }
  return found.sort(
    (a, b) => a.first.run - b.first.run || a.first.start - b.first.start,
  );
}

export function highlightText(
  host: HTMLElement,
  queries: string[],
  area: HTMLElement | null,
) {
  const layer = host.querySelector(".textLayer");
  if (!layer) return;
  const tree = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (tree.nextNode()) nodes.push(tree.currentNode as Text);
  const matches = matchRuns(
    nodes.map((t) => t.data),
    queries,
  );
  const bounds = host.getBoundingClientRect();
  const markers = document.createElement("div");
  markers.setAttribute("aria-hidden", "true");
  const fragment = document.createDocumentFragment();
  for (const { first, last } of matches) {
    const range = document.createRange();
    range.setStart(nodes[first.run], first.start);
    range.setEnd(nodes[last.run], last.end);
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      const el = document.createElement("i");
      el.className = "mark found";
      Object.assign(el.style, {
        left: rect.left - bounds.left + "px",
        top: rect.top - bounds.top + "px",
        width: rect.width + "px",
        height: rect.height + "px",
      });
      fragment.appendChild(el);
    }
  }
  markers.appendChild(fragment);
  host.appendChild(markers);
  const first = markers.firstElementChild;
  if (first && area) {
    const r = first.getBoundingClientRect(),
      s = area.getBoundingClientRect();
    if (r.top < s.top + 12 || r.bottom > s.bottom - 12)
      area.scrollTop += Math.max(bounds.top - s.top, r.top - s.top - 72);
    if (r.left < s.left || r.right > s.right)
      area.scrollLeft += r.left - s.left - 40;
  }
  return () => markers.remove();
}
