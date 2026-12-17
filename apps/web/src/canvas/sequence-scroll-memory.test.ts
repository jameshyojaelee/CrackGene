import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllSequenceScrollMemory,
  clearSequenceScrollPosition,
  computeScrollTopForAnchor,
  computeTopScrollAnchor,
  getSequenceScrollPosition,
  resolveMapCommitFocusBp,
  saveSequenceScrollPosition,
} from "./sequence-scroll-memory";

describe("sequence-scroll-memory", () => {
  beforeEach(() => {
    clearAllSequenceScrollMemory();
  });

  it("captures and reconstructs top base anchor across Split <-> Sequence width changes", () => {
    const seqLength = 5400;
    const splitBpr = 50;
    const rowHeight = 120;
    // Split view scrolled to row 24 + half a row => topBp = 1200, fracRow = 0.5
    const splitScrollTop = 24.5 * rowHeight;

    const anchor = computeTopScrollAnchor(splitScrollTop, splitBpr, rowHeight, seqLength);
    expect(anchor.topBp).toBe(1200);
    expect(anchor.fracRow).toBeCloseTo(0.5, 4);

    // Same layout restores exact pixel offset
    const sameScroll = computeScrollTopForAnchor(anchor, splitBpr, rowHeight, seqLength, 600);
    expect(sameScroll).toBeCloseTo(splitScrollTop, 4);

    // Switching to full-width Sequence view (100 bp/row) jumps to row 12 (=1200/100) + 0.5
    const wideScroll = computeScrollTopForAnchor(anchor, 100, rowHeight, seqLength, 600);
    expect(wideScroll).toBeCloseTo(12.5 * rowHeight, 4);

    // Toggling tracks to taller rows (160px) preserves bp 1200 row alignment
    const tallScroll = computeScrollTopForAnchor(anchor, 100, 160, seqLength, 600);
    expect(tallScroll).toBeCloseTo(12.5 * 160, 4);

    // Switching back to narrow pane (40 bp/row) restores row 30 (=1200/40) + 0.5
    const narrowScroll = computeScrollTopForAnchor(anchor, 40, rowHeight, seqLength, 600);
    expect(narrowScroll).toBeCloseTo(30.5 * rowHeight, 4);
  });

  it("handles zero-length constructs and clamps truncated construct restores", () => {
    expect(computeTopScrollAnchor(500, 50, 120, 0)).toEqual({ topBp: 0, fracRow: 0 });
    expect(computeTopScrollAnchor(-40, 50, 120, 2000)).toEqual({ topBp: 0, fracRow: 0 });
    expect(
      computeScrollTopForAnchor({ topBp: 4000, fracRow: 0.3 }, 50, 120, 0, 500),
    ).toBe(0);

    // If construct shrank from 5000 bp to 800 bp (16 rows * 100px = 1600px, viewport 500 => max 1100)
    const clamped = computeScrollTopForAnchor(
      { topBp: 4500, fracRow: 0.4 },
      50,
      100,
      800,
      500,
    );
    expect(clamped).toBe(1100);
  });

  it("persists per-construct scroll anchors with 100-entry LRU eviction", () => {
    saveSequenceScrollPosition("c-1", { topBp: 650, fracRow: 0.25 });
    expect(getSequenceScrollPosition("c-1")).toEqual({ topBp: 650, fracRow: 0.25 });

    clearSequenceScrollPosition("c-1");
    expect(getSequenceScrollPosition("c-1")).toBeNull();

    for (let i = 0; i < 105; i++) {
      saveSequenceScrollPosition(`construct-${i}`, { topBp: i * 50, fracRow: 0 });
    }

    // Oldest 5 entries evicted
    expect(getSequenceScrollPosition("construct-0")).toBeNull();
    expect(getSequenceScrollPosition("construct-4")).toBeNull();
    // Construct 5+ retained
    expect(getSequenceScrollPosition("construct-5")).toEqual({ topBp: 250, fracRow: 0 });
    expect(getSequenceScrollPosition("construct-104")).toEqual({ topBp: 5200, fracRow: 0 });
  });

  it("resolves map drag-commit focus bp accurately across creation and handle resizing", () => {
    const len = 5369;
    expect(resolveMapCommitFocusBp("select", { start: 1200, end: 2100 }, len)).toBe(1200);
    expect(resolveMapCommitFocusBp("create", { start: 400, end: 900 }, len)).toBe(400);
    expect(resolveMapCommitFocusBp("move", { start: 850, end: 1350 }, len)).toBe(850);
    expect(resolveMapCommitFocusBp("resize-start", { start: 300, end: 900 }, len)).toBe(300);
    expect(resolveMapCommitFocusBp("resize-left", { start: 250, end: 900 }, len)).toBe(250);

    // Resizing end/right focuses the dragged end base
    expect(resolveMapCommitFocusBp("resize-end", { start: 300, end: 1850 }, len)).toBe(1849);
    expect(resolveMapCommitFocusBp("resize-right", { start: 300, end: 2400 }, len)).toBe(2399);

    // Circular wrap-around where end === 0 means seqLength
    expect(resolveMapCommitFocusBp("resize-end", { start: 5000, end: 0 }, len)).toBe(len - 1);
    expect(resolveMapCommitFocusBp("resize-right", { start: 5000, end: 0 }, len)).toBe(len - 1);
    expect(resolveMapCommitFocusBp("select", { start: 10, end: 20 }, 0)).toBe(0);
  });
});
