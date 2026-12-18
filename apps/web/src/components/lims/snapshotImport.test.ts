import { describe, expect, it } from "vitest";
import { createDefaultLimsDatabase, LimsDatabase } from "@pstash/lims-core";
import { prepareSnapshotImport } from "./snapshotImport";

const validEntity = {
  id: "ent_1",
  registryId: "OLG-0001",
  schemaId: "schema_olg",
  prefix: "OLG",
  name: "Valid oligo",
  aliases: [],
  status: "registered",
  fields: {},
  author: "tester",
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("LIMS snapshot import", () => {
  it("counts all records being replaced, including archived entries", () => {
    const db = createDefaultLimsDatabase();
    db.archiveEntity(db.listEntities()[0].id);
    const preview = prepareSnapshotImport(db.toJSON());
    expect(preview.entities).toBe(db.listEntities().length);
    expect(preview.containers).toBe(db.listContainers().length);
    expect(preview.elnEntries).toBe(db.listElnEntries().length);
    expect(LimsDatabase.fromJSON(preview.serialized).listEntities()).toEqual(db.listEntities());
  });

  it("allows an intentionally empty workspace", () => {
    const preview = prepareSnapshotImport(new LimsDatabase().toJSON());
    expect(preview).toMatchObject({ entities: 0, containers: 0, elnEntries: 0 });
  });

  it.each([
    [{ version: 999 }, /version/],
    [{ ledger: undefined }, /ledger/],
    [{ entities: [{ id: "a" }, { id: "a" }] }, /duplicate ID/],
    [{ entities: [{ id: "a" }] }, /registry entry/],
    [{ entities: [{ ...validEntity, prefix: undefined }] }, /registry entry/],
    [{ entities: [{ ...validEntity, tags: [123] }] }, /registry entry/],
    [{ entities: [{ ...validEntity, aliases: [null] }] }, /registry entry/],
    [{ elnEntries: [{ id: "b", blocks: null }] }, /ELN entry/],
    [{ boxes: [{ id: "c", format: "9x9", rows: 9, cols: 11 }] }, /dimensions/],
    [{ containers: [{ id: "cnt1" }] }, /container cnt1/],
  ] as const)("rejects a malformed snapshot (%j)", (change, error) => {
    const json = JSON.stringify({ ...new LimsDatabase().toSnapshot(), ...change });
    expect(() => prepareSnapshotImport(json)).toThrow(error);
  });
});
