/**
 * Pure scroll-anchor math and per-construct scroll memory for SequenceCanvas.
 *
 * Stores the top visible base coordinate (`topBp`) + fractional row offset rather than
 * raw pixel `scrollTop` so switching between Split view, full-width Sequence view,
 * Map view, or toggling Sequence tracks preserves the exact sequence locus across
 * changes in `basesPerRow` and `rowHeight`.
 */

export interface SequenceScrollAnchor {
  topBp: number;
  fracRow: number;
}

export type MapSelectionCommitMode =
  | "select"
  | "create"
  | "move"
  | "resize-start"
  | "resize-end"
  | "resize-left"
  | "resize-right";

const MAX_MEMORY_ENTRIES = 100;
const sequenceScrollMemory = new Map<string, SequenceScrollAnchor>();

/**
 * Captures the top visible base coordinate and fractional row offset from a scroll offset.
 */
export function computeTopScrollAnchor(
  scrollTop: number,
  basesPerRow: number,
  rowHeight: number,
  seqLength: number,
): SequenceScrollAnchor {
  if (seqLength <= 0 || scrollTop <= 0) {
    return { topBp: 0, fracRow: 0 };
  }
  const safeBpr = Math.max(1, basesPerRow);
  const safeRowH = Math.max(1, rowHeight);
  const floatRow = scrollTop / safeRowH;
  const wholeRow = Math.floor(floatRow);
  const fracRow = Math.max(0, Math.min(0.999, floatRow - wholeRow));
  const topBp = Math.min(seqLength - 1, wholeRow * safeBpr);
  return { topBp, fracRow };
}

/**
 * Reconstructs a clamped pixel `scrollTop` for a saved `SequenceScrollAnchor`
 * inside a potentially resized Sequence pane (`basesPerRow`, `rowHeight`, `viewportHeight`).
 */
export function computeScrollTopForAnchor(
  anchor: SequenceScrollAnchor,
  basesPerRow: number,
  rowHeight: number,
  seqLength: number,
  viewportHeight: number,
): number {
  if (seqLength <= 0) return 0;
  const clampedBp = Math.max(0, Math.min(seqLength - 1, Math.floor(anchor.topBp)));
  const safeBpr = Math.max(1, basesPerRow);
  const safeRowH = Math.max(1, rowHeight);
  const totalRows = Math.ceil(seqLength / safeBpr);
  const maxScroll = Math.max(0, totalRows * safeRowH - Math.max(0, viewportHeight));
  const row = Math.floor(clampedBp / safeBpr);
  const safeFrac = Math.max(0, Math.min(0.999, anchor.fracRow));
  const rawTop = (row + safeFrac) * safeRowH;
  return Math.max(0, Math.min(maxScroll, rawTop));
}

/**
 * Determines which base coordinate Sequence view should focus when a Map drag-selection
 * commits (`pointerup`), following the dragged handle when resizing the 3'/right edge.
 */
export function resolveMapCommitFocusBp(
  mode: MapSelectionCommitMode,
  selection: { start: number; end: number },
  seqLength: number,
): number {
  if (seqLength <= 0) return 0;
  if (mode === "resize-end" || mode === "resize-right") {
    const resolvedEnd = selection.end === 0 ? seqLength : selection.end;
    return Math.max(0, Math.min(seqLength - 1, resolvedEnd - 1));
  }
  return Math.max(0, Math.min(seqLength - 1, selection.start));
}

/**
 * Stores (or refreshes recency of) the saved scroll anchor for a construct, bounded to 100 entries.
 */
export function saveSequenceScrollPosition(
  constructId: string,
  anchor: SequenceScrollAnchor,
): void {
  if (!constructId) return;
  if (sequenceScrollMemory.has(constructId)) {
    sequenceScrollMemory.delete(constructId);
  }
  sequenceScrollMemory.set(constructId, {
    topBp: Math.max(0, Math.floor(anchor.topBp)),
    fracRow: Math.max(0, Math.min(0.999, anchor.fracRow)),
  });
  while (sequenceScrollMemory.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = sequenceScrollMemory.keys().next().value;
    if (oldestKey === undefined) break;
    sequenceScrollMemory.delete(oldestKey);
  }
}

/**
 * Returns the saved scroll anchor for a construct, refreshing its LRU recency.
 */
export function getSequenceScrollPosition(
  constructId: string,
): SequenceScrollAnchor | null {
  const existing = sequenceScrollMemory.get(constructId);
  if (!existing) return null;
  sequenceScrollMemory.delete(constructId);
  sequenceScrollMemory.set(constructId, existing);
  return existing;
}

/**
 * Clears any saved scroll anchor for a single construct (e.g., on delete/close).
 */
export function clearSequenceScrollPosition(constructId: string): void {
  sequenceScrollMemory.delete(constructId);
}

/**
 * Clears all saved scroll anchors (primarily for unit tests).
 */
export function clearAllSequenceScrollMemory(): void {
  sequenceScrollMemory.clear();
}
