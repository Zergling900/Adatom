import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  pageAt,
  pageMap,
  windowFor,
  LIVE_LIMIT,
  PAGE_GAP,
} from "../src/pdfFlow.ts";
test("mixed aspect ratios use actual page offsets at zoom, including the last page", () => {
  for (const width of [130, 470, 2800]) {
    const offsets = pageMap(
      4,
      width,
      new Map([
        [1, 1.5],
        [2, 0.5],
        [4, 1],
      ]),
    );
    assert.equal(offsets[2], width * 1.5 + PAGE_GAP);
    assert.equal(offsets[3], width * 2 + 2 * PAGE_GAP);
    for (let n = 1; n <= 4; n++) {
      assert.equal(pageAt(offsets, offsets[n]), n);
      assert.equal(pageAt(offsets, offsets[n + 1] - 1), n);
    }
    assert.equal(pageAt(offsets, -10), 1);
    assert.equal(pageAt(offsets, offsets[5] + 800), 4);
  }
});
test("long documents draw a bounded set of neighbours, single page draws exactly one", () => {
  const offsets = pageMap(10000, 900, new Map());
  for (const page of [1, 2, 4500, 9999, 10000]) {
    const visible = windowFor(offsets, page, 1280, true);
    assert(visible.length > 1 && visible.length <= LIVE_LIMIT);
    assert(visible.includes(page));
    assert(visible.includes(page < 10000 ? page + 1 : page - 1));
    assert.deepEqual(windowFor(offsets, page, 1280, false), [page]);
    assert.equal(pageAt(offsets, offsets[page] + 100), page);
  }
  assert.equal(
    windowFor(pageMap(100, 300, new Map([[1, 0.1]])), 31, 5000, true).length,
    LIVE_LIMIT,
  );
});
