// Geometry is in CSS pixels. Only measured pages override the estimate.
// Page numbers are one-based, including the sentinel at count + 1.
export const PAGE_GAP = 16;
export const LIVE_LIMIT = 9;
export function pageMap(
  count: number,
  width: number,
  ratios: Map<number, number>,
) {
  const offsets = new Float64Array(count + 2);
  const estimate = ratios.get(1) ?? Math.SQRT2;
  for (let n = 1; n <= count; n++)
    offsets[n + 1] =
      offsets[n] + Math.round(width * (ratios.get(n) ?? estimate)) + PAGE_GAP;
  return offsets;
}
export function pageAt(offsets: Float64Array, top: number) {
  let first = 1,
    last = offsets.length - 2;
  while (first < last) {
    const mid = Math.ceil((first + last) / 2);
    if (offsets[mid] <= top + 0.5) first = mid;
    else last = mid - 1;
  }
  return first;
}
export function windowFor(
  offsets: Float64Array,
  page: number,
  height: number,
  continuous: boolean,
) {
  if (!continuous || height < 1) return [page];
  const last = offsets.length - 2;
  const start = Math.max(1, page - 1);
  // Include a neighbour in each direction but put a hard bound on live
  // canvases even with very short landscape pages.
  const end = Math.min(
    last,
    start + LIVE_LIMIT - 1,
    pageAt(offsets, offsets[page + 1] + height) + 1,
  );
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}
