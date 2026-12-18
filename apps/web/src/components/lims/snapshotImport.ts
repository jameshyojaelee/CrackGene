import {
  getBoxDimensions,
  LIMS_SNAPSHOT_VERSION,
  LimsDatabase,
  type LimsSnapshot,
} from "@pstash/lims-core";

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Validate a replacement file without changing how existing local data is loaded. */
export function prepareSnapshotImport(text: string) {
  const snapshot: LimsSnapshot = JSON.parse(text);
  if (snapshot?.version !== LIMS_SNAPSHOT_VERSION) {
    throw new Error("Missing or unsupported LIMS snapshot version.");
  }

  // Check IDs before hydrating Maps, which silently overwrite duplicate keys.
  for (const key of [
    "schemas", "entities", "entityLinks", "locations", "boxes", "containers",
    "ledger", "notebooks", "elnEntries", "assayResults",
  ] as const) {
    const rows = snapshot[key];
    if (!Array.isArray(rows)) throw new Error(`Expected an array for ${key}.`);
    const ids = new Set<string>();
    for (const row of rows) {
      if (typeof row?.id !== "string" || !row.id.trim() || ids.has(row.id)) {
        throw new Error(`Missing or duplicate ID in ${key}.`);
      }
      ids.add(row.id);
    }
  }

  // These fields are used immediately when rendering and filtering workspace tabs.
  for (const schema of snapshot.schemas) {
    if (typeof schema.prefix !== "string" || !Array.isArray(schema.fields)) {
      throw new Error(`Invalid schema ${schema.id}.`);
    }
  }
  for (const entity of snapshot.entities) {
    if (
      typeof entity.registryId !== "string" || typeof entity.name !== "string" ||
      typeof entity.schemaId !== "string" || typeof entity.prefix !== "string" ||
      !entity.fields || typeof entity.fields !== "object" || Array.isArray(entity.fields) ||
      !isStringArray(entity.tags) || !isStringArray(entity.aliases) ||
      (entity.canonicalHash != null && typeof entity.canonicalHash !== "string") ||
      (entity.description != null && typeof entity.description !== "string")
    ) {
      throw new Error(`Invalid registry entry ${entity.id}.`);
    }
  }
  for (const entry of snapshot.elnEntries) {
    if (typeof entry.updatedAt !== "string" || !Array.isArray(entry.blocks)) {
      throw new Error(`Invalid ELN entry ${entry.id}.`);
    }
  }
  for (const box of snapshot.boxes) {
    const size = getBoxDimensions(box.format);
    if (!size || size.rows !== box.rows || size.cols !== box.cols) {
      throw new Error(`Invalid dimensions for box ${box.id}.`);
    }
  }
  for (const container of snapshot.containers) {
    if (
      typeof container.boxId !== "string" || typeof container.well !== "string" ||
      typeof container.barcode !== "string" ||
      typeof container.volumeUl !== "number" || !Number.isFinite(container.volumeUl) ||
      typeof container.lowStockThresholdUl !== "number" || !Number.isFinite(container.lowStockThresholdUl)
    ) {
      throw new Error(`Invalid container ${container.id}.`);
    }
  }

  const database = LimsDatabase.fromSnapshot(snapshot);
  return {
    database,
    serialized: database.toJSON(),
    entities: snapshot.entities.length,
    containers: snapshot.containers.length,
    elnEntries: snapshot.elnEntries.length,
  };
}
