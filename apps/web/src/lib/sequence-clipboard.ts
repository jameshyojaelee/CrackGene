import {
  type Construct,
  type Feature,
  type FeatureSegment,
  type FeatureType,
  type MoleculeType,
  type Strand,
  cleanPastedDna,
  reverseComplement,
  sliceCircular,
} from "@pstash/bio-core";

export interface ClipboardSelectionRange {
  start: number;
  end: number;
  wrapsOrigin?: boolean;
}

export interface SequenceClipboardFeature {
  name: string;
  type: FeatureType;
  segments: FeatureSegment[];
  strand: Strand;
  color: string;
  notes?: string;
  qualifiers?: Record<string, string[]>;
  translationTable?: number;
  label?: string;
}

export interface SequenceClipboardSnapshot {
  sequence: string;
  moleculeType: MoleculeType;
  copiedAsRevComp: boolean;
  sourceConstructId: string;
  sourceConstructName: string;
  features: SequenceClipboardFeature[];
  copiedAt: number;
}

let activeClipboardSnapshot: SequenceClipboardSnapshot | null = null;

export function setSequenceClipboardSnapshot(
  snapshot: SequenceClipboardSnapshot | null,
): void {
  activeClipboardSnapshot = snapshot;
}

export function getSequenceClipboardSnapshot(): SequenceClipboardSnapshot | null {
  return activeClipboardSnapshot;
}

export function clearSequenceClipboardSnapshot(): void {
  activeClipboardSnapshot = null;
}

function flipStrand(strand: Strand): Strand {
  if (strand === 1) return -1;
  if (strand === -1) return 1;
  return 0;
}

function cloneQualifiers(
  qualifiers?: Record<string, string[]>,
): Record<string, string[]> | undefined {
  if (!qualifiers) return undefined;
  const out: Record<string, string[]> = {};
  for (const [k, vals] of Object.entries(qualifiers)) {
    out[k] = [...vals];
  }
  return out;
}

function expandFeatureSegments(
  segments: readonly FeatureSegment[],
  seqLen: number,
  isCircular: boolean,
): FeatureSegment[] {
  const expanded: FeatureSegment[] = [];
  for (const seg of segments) {
    const s = Math.max(0, Math.min(seqLen, Math.floor(seg.start)));
    const e = Math.max(0, Math.min(seqLen, Math.floor(seg.end)));
    if (seg.start <= seg.end) {
      if (e > s) expanded.push({ start: s, end: e });
    } else if (isCircular) {
      if (s < seqLen) expanded.push({ start: s, end: seqLen });
      if (e > 0) expanded.push({ start: 0, end: e });
    }
  }
  return expanded;
}

function coalesceSegments(segments: readonly FeatureSegment[]): FeatureSegment[] {
  const merged: FeatureSegment[] = [];
  for (const seg of segments) {
    if (seg.end <= seg.start) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.end === seg.start) {
      prev.end = seg.end;
    } else {
      merged.push({ start: seg.start, end: seg.end });
    }
  }
  return merged;
}

function reverseSegments(
  segments: readonly FeatureSegment[],
  sliceLen: number,
): FeatureSegment[] {
  return [...segments]
    .reverse()
    .map((seg) => ({
      start: Math.max(0, sliceLen - seg.end),
      end: Math.min(sliceLen, sliceLen - seg.start),
    }))
    .filter((seg) => seg.end > seg.start);
}

/**
 * Extract a selected nucleic-acid slice alongside every overlapping feature
 * mapped cleanly into `[0, sliceLen)`. Supports circular origin-wrapping slices
 * and optional reverse-complement orientation.
 */
export function extractSliceWithFeatures(
  construct: Construct,
  selection: ClipboardSelectionRange,
  options?: { revComp?: boolean },
): SequenceClipboardSnapshot | null {
  const seqLen = construct.sequence.length;
  if (seqLen === 0 || construct.moleculeType === "protein") return null;

  const isCircular = construct.topology === "circular";
  const isRna = construct.moleculeType === "RNA";
  const regions: Array<{ start: number; end: number; sliceOffset: number }> = [];
  let forwardSlice = "";

  if (!isCircular) {
    const s = Math.max(0, Math.min(seqLen, Math.min(Math.floor(selection.start), Math.floor(selection.end))));
    const e = Math.max(0, Math.min(seqLen, Math.max(Math.floor(selection.start), Math.floor(selection.end))));
    if (e <= s) return null;
    forwardSlice = construct.sequence.slice(s, e);
    regions.push({ start: s, end: e, sliceOffset: 0 });
  } else if (!selection.wrapsOrigin && selection.start === 0 && selection.end === seqLen) {
    forwardSlice = construct.sequence;
    regions.push({ start: 0, end: seqLen, sliceOffset: 0 });
  } else {
    const normStart = ((Math.floor(selection.start) % seqLen) + seqLen) % seqLen;
    const normEnd =
      selection.end === seqLen && !selection.wrapsOrigin
        ? seqLen
        : ((Math.floor(selection.end) % seqLen) + seqLen) % seqLen;
    const wraps = Boolean(selection.wrapsOrigin) || normStart > normEnd;

    if (!wraps) {
      if (normEnd <= normStart) return null;
      forwardSlice = construct.sequence.slice(normStart, normEnd);
      regions.push({ start: normStart, end: normEnd, sliceOffset: 0 });
    } else {
      forwardSlice =
        normStart === normEnd
          ? construct.sequence.slice(normStart) + construct.sequence.slice(0, normEnd)
          : sliceCircular(construct.sequence, normStart, normEnd);
      if (!forwardSlice) return null;
      const tailLen = seqLen - normStart;
      if (tailLen > 0) {
        regions.push({ start: normStart, end: seqLen, sliceOffset: 0 });
      }
      if (normEnd > 0) {
        regions.push({ start: 0, end: normEnd, sliceOffset: tailLen });
      }
    }
  }

  const sliceLen = forwardSlice.length;
  if (sliceLen === 0) return null;

  const copiedAsRevComp = Boolean(options?.revComp);
  const extractedFeatures: SequenceClipboardFeature[] = [];

  for (const feat of construct.features) {
    const expanded = expandFeatureSegments(feat.segments, seqLen, isCircular);
    if (expanded.length === 0) continue;

    const mappedRaw: FeatureSegment[] = [];
    for (const reg of regions) {
      for (const fSeg of expanded) {
        const ovStart = Math.max(fSeg.start, reg.start);
        const ovEnd = Math.min(fSeg.end, reg.end);
        if (ovEnd > ovStart) {
          mappedRaw.push({
            start: reg.sliceOffset + (ovStart - reg.start),
            end: reg.sliceOffset + (ovEnd - reg.start),
          });
        }
      }
    }

    const coalesced = coalesceSegments(mappedRaw);
    if (coalesced.length === 0) continue;

    const finalSegments = copiedAsRevComp
      ? coalesceSegments(reverseSegments(coalesced, sliceLen))
      : coalesced;
    if (finalSegments.length === 0) continue;

    extractedFeatures.push({
      name: feat.name,
      type: feat.type,
      segments: finalSegments,
      strand: copiedAsRevComp ? flipStrand(feat.strand) : feat.strand,
      color: feat.color,
      ...(feat.notes !== undefined ? { notes: feat.notes } : {}),
      ...(feat.qualifiers !== undefined ? { qualifiers: cloneQualifiers(feat.qualifiers) } : {}),
      ...(feat.translationTable !== undefined ? { translationTable: feat.translationTable } : {}),
      ...(feat.label !== undefined ? { label: feat.label } : {}),
    });
  }

  extractedFeatures.sort(
    (a, b) => (a.segments[0]?.start ?? 0) - (b.segments[0]?.start ?? 0),
  );

  const finalSequence = copiedAsRevComp
    ? reverseComplement(forwardSlice, isRna)
    : forwardSlice;

  return {
    sequence: finalSequence,
    moleculeType: construct.moleculeType,
    copiedAsRevComp,
    sourceConstructId: construct.id,
    sourceConstructName: construct.name,
    features: extractedFeatures,
    copiedAt: Date.now(),
  };
}

/**
 * Remap clipboard-carried features to destination insertion coordinates,
 * optionally reverse-complementing relative to the inserted slice, with fresh IDs.
 */
export function remapClipboardFeaturesForInsert(
  features: readonly SequenceClipboardFeature[],
  sliceLen: number,
  insertAt: number,
  pasteAsRevComp: boolean,
  idPrefix = "feat-paste",
): Feature[] {
  if (features.length === 0 || sliceLen <= 0) return [];
  const stamp = Date.now();
  const out: Feature[] = [];

  features.forEach((feat, idx) => {
    const oriented = pasteAsRevComp
      ? coalesceSegments(reverseSegments(feat.segments, sliceLen))
      : feat.segments.map((s) => ({ ...s }));
    const shifted = oriented
      .map((s) => ({
        start: s.start + insertAt,
        end: s.end + insertAt,
      }))
      .filter((s) => s.end > s.start);
    if (shifted.length === 0) return;

    const rand = Math.random().toString(36).slice(2, 6);
    out.push({
      id: `${idPrefix}-${stamp}-${idx}-${rand}`,
      name: feat.name,
      type: feat.type,
      segments: shifted,
      strand: pasteAsRevComp ? flipStrand(feat.strand) : feat.strand,
      color: feat.color,
      ...(feat.notes !== undefined ? { notes: feat.notes } : {}),
      ...(feat.qualifiers !== undefined ? { qualifiers: cloneQualifiers(feat.qualifiers) } : {}),
      ...(feat.translationTable !== undefined ? { translationTable: feat.translationTable } : {}),
      ...(feat.label !== undefined ? { label: feat.label } : {}),
    });
  });

  return out;
}

function normalizeForComparison(seq: string, moleculeType?: MoleculeType): string {
  const upper = seq.toUpperCase();
  if (moleculeType === "RNA") {
    return upper.replace(/T/g, "U");
  }
  return upper.replace(/U/g, "T");
}

/**
 * Verify that clipboard plain text still matches our internal pStash snapshot
 * so external clipboard DNA never accidentally inherits stale features.
 */
export function matchesClipboardSequence(
  snapshot: SequenceClipboardSnapshot | null,
  rawPastedText: string,
  moleculeType?: MoleculeType,
): boolean {
  if (!snapshot || !snapshot.sequence) return false;
  const cleaned = cleanPastedDna(rawPastedText, true).sequence;
  if (!cleaned) return false;
  return (
    normalizeForComparison(cleaned, moleculeType) ===
    normalizeForComparison(snapshot.sequence, moleculeType)
  );
}
