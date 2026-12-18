import {
  type Construct,
  type CutSite,
  reverseComplement,
  searchMotif,
  translateDna,
} from "@pstash/bio-core";

export type FindMode = "dna" | "protein" | "feature";

export type FindMaxMismatches = 0 | 1 | 2 | 3;

export interface FindMatch {
  start: number;
  end: number;
  wrapsOrigin?: boolean;
  label: string;
}

const IUPAC_MAP: Record<string, string> = {
  A: "A",
  C: "C",
  G: "G",
  T: "T",
  U: "T",
  R: "[AG]",
  Y: "[CT]",
  S: "[GC]",
  W: "[AT]",
  K: "[GT]",
  M: "[AC]",
  B: "[CGT]",
  D: "[AGT]",
  H: "[ACT]",
  V: "[ACG]",
  N: "[ACGTN]",
};

function buildDnaRegex(motif: string, useIupac: boolean): RegExp | null {
  const clean = motif.toUpperCase().replace(/[^ACGTURYSWKMBDHVN]/g, "");
  if (clean.length < 3) return null;
  const pattern = useIupac
    ? clean
        .split("")
        .map((ch) => IUPAC_MAP[ch] ?? ch)
        .join("")
    : clean.replace(/U/g, "T");
  try {
    return new RegExp(pattern, "g");
  } catch {
    return null;
  }
}

export function searchConstructMatches(
  construct: Construct,
  cutSites: CutSite[],
  rawQuery: string,
  mode: FindMode,
  includeRevComp: boolean,
  useIupac: boolean,
  maxMismatches: FindMaxMismatches = 0,
): FindMatch[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const seqLen = construct.sequence.length;
  if (seqLen === 0) return [];

  // Single coordinate goto (e.g. `1420`) works in every mode
  const singleBpMatch = q.match(/^(\d+)$/);
  if (singleBpMatch) {
    const bp1 = Math.max(1, Math.min(seqLen, Number(singleBpMatch[1])));
    return [
      {
        start: bp1 - 1,
        end: bp1,
        wrapsOrigin: false,
        label: `bp ${bp1}`,
      },
    ];
  }

  // Range coordinate goto (e.g. `1200..1850`) works in every mode
  const rangeMatch = q.match(/^(\d+)\s*(?:\.\.|-|:)\s*(\d+)$/);
  if (rangeMatch) {
    const s = Math.max(1, Math.min(seqLen, Number(rangeMatch[1])));
    const e = Math.max(1, Math.min(seqLen, Number(rangeMatch[2])));
    return [
      {
        start: s - 1,
        end: e,
        wrapsOrigin: construct.topology === "circular" && s > e,
        label: `bp ${s}..${e}`,
      },
    ];
  }

  const hits: FindMatch[] = [];
  const seenKeys = new Set<string>();

  if (mode === "feature") {
    const lower = q.toLowerCase();
    for (const f of construct.features) {
      if (
        f.name.toLowerCase().includes(lower) ||
        f.type.toLowerCase().includes(lower)
      ) {
        const seg = f.segments[0];
        const endSeg = f.segments[f.segments.length - 1];
        if (!seg || !endSeg) continue;
        const hasWrappingSeg = f.segments.some((sg) => sg.start > sg.end);
        const key = `f:${seg.start}:${endSeg.end}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          hits.push({
            start: seg.start,
            end: endSeg.end,
            wrapsOrigin:
              construct.topology === "circular" &&
              (hasWrappingSeg || endSeg.end < seg.start),
            label: `${f.name} (${f.type})`,
          });
        }
      }
    }
    for (const s of cutSites) {
      if (
        s.enzymeName.toLowerCase().includes(lower) ||
        s.recognitionSeq.toLowerCase().includes(lower)
      ) {
        const key = `e:${s.recognitionStart}:${s.recognitionEnd}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          hits.push({
            start: s.recognitionStart,
            end: s.recognitionEnd,
            wrapsOrigin: s.recognitionStart > s.recognitionEnd,
            label: `${s.enzymeName} @ bp ${s.topCut + 1}`,
          });
        }
      }
    }
    return hits.slice(0, 200);
  }

  if (mode === "protein") {
    const peptide = q.toUpperCase().replace(/[^ACDEFGHIKLMNPQRSTVWY*]/g, "");
    if (peptide.length < 2) return [];
    const upperSeq = construct.sequence.toUpperCase();
    // Forward frames 0, 1, 2
    for (let frame = 0; frame < 3; frame++) {
      const aa = translateDna(upperSeq, { frame: frame as 0 | 1 | 2 });
      let idx = aa.indexOf(peptide);
      while (idx !== -1 && hits.length < 150) {
        const start = frame + idx * 3;
        const end = Math.min(seqLen, start + peptide.length * 3);
        const key = `+${start}:${end}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          hits.push({ start, end, wrapsOrigin: false, label: `Frame +${frame + 1}` });
        }
        idx = aa.indexOf(peptide, idx + 1);
      }
    }
    // Reverse frames if RevComp enabled
    if (includeRevComp) {
      const rc = reverseComplement(upperSeq);
      for (let frame = 0; frame < 3; frame++) {
        const aa = translateDna(rc, { frame: frame as 0 | 1 | 2 });
        let idx = aa.indexOf(peptide);
        while (idx !== -1 && hits.length < 150) {
          const rcStart = frame + idx * 3;
          const rcEnd = rcStart + peptide.length * 3;
          const start = Math.max(0, seqLen - rcEnd);
          const end = Math.min(seqLen, seqLen - rcStart);
          const key = `-${start}:${end}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            hits.push({ start, end, wrapsOrigin: false, label: `Frame -${frame + 1}` });
          }
          idx = aa.indexOf(peptide, idx + 1);
        }
      }
    }
    return hits;
  }

  // DNA search (>=3 bp, circular wrap-around aware, optional mismatch tolerance)
  const cleanMotif = q.toUpperCase().replace(/[^ACGTURYSWKMBDHVN]/g, "");
  if (cleanMotif.length < 3) return [];

  if (maxMismatches > 0) {
    if (cleanMotif.length < 4 || cleanMotif.length <= maxMismatches) {
      return [];
    }
    if (!useIupac && /[^ACGTU]/.test(cleanMotif)) {
      return [];
    }
    const normalizedQuery = cleanMotif.replace(/U/g, "T");
    const motifMatches = searchMotif(construct, normalizedQuery, {
      mode: "iupac",
      strand: includeRevComp ? "both" : 1,
      maxMismatches,
    });
    for (const m of motifMatches) {
      const strandTag = m.strand === 1 ? "+" : "− (RC)";
      const key = `${m.start}:${m.end}:${strandTag}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const mmSuffix =
        m.mismatches && m.mismatches > 0 ? ` (${m.mismatches} mm)` : "";
      hits.push({
        start: m.start,
        end: m.end,
        wrapsOrigin: m.wrapsOrigin,
        label: `${strandTag} bp ${m.start + 1}${mmSuffix}`,
      });
    }
    hits.sort((a, b) => a.start - b.start);
    return hits.slice(0, 250);
  }

  const upperSeq = construct.sequence.toUpperCase();
  const isCircular = construct.topology === "circular";
  const searchSpace =
    isCircular && cleanMotif.length > 1
      ? upperSeq + upperSeq.slice(0, Math.min(seqLen, cleanMotif.length - 1))
      : upperSeq;

  const scanStrand = (motif: string, strandTag: string) => {
    const regex = buildDnaRegex(motif, useIupac);
    if (!regex) return;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(searchSpace)) !== null && hits.length < 250) {
      const start = m.index;
      if (start >= seqLen) break;
      const rawEnd = start + m[0].length;
      const wraps = isCircular && rawEnd > seqLen;
      const end = wraps ? rawEnd - seqLen : rawEnd;
      const key = `${start}:${end}:${strandTag}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        hits.push({
          start,
          end,
          wrapsOrigin: wraps,
          label: `${strandTag} bp ${start + 1}`,
        });
      }
      // Advance by 1 to catch overlapping motifs
      regex.lastIndex = m.index + 1;
    }
  };

  scanStrand(cleanMotif, "+");
  if (includeRevComp) {
    const rcMotif = reverseComplement(cleanMotif);
    if (rcMotif !== cleanMotif) {
      scanStrand(rcMotif, "− (RC)");
    }
  }

  hits.sort((a, b) => a.start - b.start);
  return hits;
}
