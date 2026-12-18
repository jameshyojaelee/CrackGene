import { describe, expect, it } from "vitest";
import { createBaseConstruct, reverseComplement } from "@pstash/bio-core";
import {
  clearSequenceClipboardSnapshot,
  extractSliceWithFeatures,
  getSequenceClipboardSnapshot,
  matchesClipboardSequence,
  remapClipboardFeaturesForInsert,
  setSequenceClipboardSnapshot,
} from "./sequence-clipboard";

function makeSamplePlasmid() {
  return {
    ...createBaseConstruct({
      id: "c-test",
      name: "pTest",
      sequence: "AAAACCCCGGGGTTTTAAAACCCCGGGGTTTT", // 32 bp
      topology: "circular",
      moleculeType: "dsDNA",
    }),
    features: [
      {
        id: "f-prom",
        name: "Promoter",
        type: "promoter" as const,
        segments: [{ start: 2, end: 10 }],
        strand: 1 as const,
        color: "#F59E0B",
        notes: "Strong promoter",
      },
      {
        id: "f-cds",
        name: "Reporter",
        type: "CDS" as const,
        segments: [{ start: 12, end: 22 }],
        strand: -1 as const,
        color: "#6366F1",
        translationTable: 11,
        qualifiers: { product: ["GFP"] },
      },
      {
        id: "f-wrap",
        name: "OriginMarker",
        type: "misc_feature" as const,
        segments: [
          { start: 28, end: 32 },
          { start: 0, end: 4 },
        ],
        strand: 1 as const,
        color: "#14B8A6",
      },
    ],
  };
}

describe("sequence-clipboard", () => {
  it("extracts linear/non-wrapping slices with clipped overlapping features", () => {
    const plasmid = makeSamplePlasmid();
    const snap = extractSliceWithFeatures(plasmid, { start: 4, end: 16 });
    expect(snap).not.toBeNull();
    expect(snap!.sequence).toBe(plasmid.sequence.slice(4, 16));
    expect(snap!.copiedAsRevComp).toBe(false);
    expect(snap!.features).toHaveLength(2);
    expect(snap!.features[0]).toMatchObject({
      name: "Promoter",
      strand: 1,
      segments: [{ start: 0, end: 6 }],
      notes: "Strong promoter",
    });
    expect(snap!.features[1]).toMatchObject({
      name: "Reporter",
      strand: -1,
      segments: [{ start: 8, end: 12 }],
      translationTable: 11,
      qualifiers: { product: ["GFP"] },
    });
  });

  it("handles origin-wrapping circular selection and merges wrapping feature segments", () => {
    const plasmid = makeSamplePlasmid();
    const snap = extractSliceWithFeatures(plasmid, {
      start: 26,
      end: 6,
      wrapsOrigin: true,
    });
    expect(snap).not.toBeNull();
    // 26..32 (6 bp) + 0..6 (6 bp) = 12 bp
    expect(snap!.sequence).toBe(plasmid.sequence.slice(26, 32) + plasmid.sequence.slice(0, 6));
    expect(snap!.features.map((f) => f.name)).toEqual(["OriginMarker", "Promoter"]);
    const originFeat = snap!.features.find((f) => f.name === "OriginMarker")!;
    expect(originFeat.segments).toEqual([{ start: 2, end: 10 }]);
    const promFeat = snap!.features.find((f) => f.name === "Promoter")!;
    expect(promFeat.segments).toEqual([{ start: 8, end: 12 }]);
  });

  it("flips strand and coordinates cleanly on copy revComp and pasteAsRevComp", () => {
    const plasmid = makeSamplePlasmid();
    const snapFwd = extractSliceWithFeatures(plasmid, { start: 2, end: 18 });
    expect(snapFwd).not.toBeNull();

    // Forward copy -> RevComp paste at bp 100
    const revPasted = remapClipboardFeaturesForInsert(
      snapFwd!.features,
      snapFwd!.sequence.length, // 16 bp
      100,
      true,
    );
    // Promoter was [0, 8) +1 -> in 16bp RC becomes [8, 16) -> shifted +100 => [108, 116) -1
    expect(revPasted.find((f) => f.name === "Promoter")).toMatchObject({
      strand: -1,
      segments: [{ start: 108, end: 116 }],
    });
    // Reporter was [10, 16) -1 -> in 16bp RC becomes [0, 6) +1 -> shifted +100 => [100, 106) +1
    expect(revPasted.find((f) => f.name === "Reporter")).toMatchObject({
      strand: 1,
      segments: [{ start: 100, end: 106 }],
    });

    // Copy directly as RevComp -> paste forward at bp 50
    const snapRc = extractSliceWithFeatures(plasmid, { start: 2, end: 18 }, { revComp: true });
    expect(snapRc).not.toBeNull();
    expect(snapRc!.sequence).toBe(reverseComplement(plasmid.sequence.slice(2, 18)));
    const fwdPastedFromRc = remapClipboardFeaturesForInsert(
      snapRc!.features,
      snapRc!.sequence.length,
      50,
      false,
    );
    expect(fwdPastedFromRc.find((f) => f.name === "Promoter")).toMatchObject({
      strand: -1,
      segments: [{ start: 58, end: 66 }],
    });
    expect(fwdPastedFromRc.find((f) => f.name === "Reporter")).toMatchObject({
      strand: 1,
      segments: [{ start: 50, end: 56 }],
    });

    // Unique IDs across repeated pastes
    const secondPaste = remapClipboardFeaturesForInsert(snapFwd!.features, 16, 200, false);
    expect(secondPaste[0].id).not.toBe(revPasted[0].id);
  });

  it("matches clipboard plain text strictly and ignores stale features for external DNA", () => {
    const plasmid = makeSamplePlasmid();
    const snap = extractSliceWithFeatures(plasmid, { start: 0, end: 12 });
    setSequenceClipboardSnapshot(snap);
    expect(getSequenceClipboardSnapshot()).toEqual(snap);

    expect(matchesClipboardSequence(snap, "  aaaaccccgggg \n", "dsDNA")).toBe(true);
    expect(matchesClipboardSequence(snap, ">external\nTTTTGGGGCCCC\n", "dsDNA")).toBe(false);
    expect(matchesClipboardSequence(snap, "aaaaccccgggg", "RNA")).toBe(true);

    clearSequenceClipboardSnapshot();
    expect(getSequenceClipboardSnapshot()).toBeNull();
  });
});
