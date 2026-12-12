import Chunks from "prismarine-chunk";
import MinecraftData from "minecraft-data";
import Blocks from "prismarine-block";

const columnKey = (x, z) => `${Math.floor(x / 16) * 16},${Math.floor(z / 16) * 16}`;
const local = value => Math.floor(value) & 15;

// Camera collision excludes leaves and glass. Roof visibility uses the streamed
// block shapes, retaining section palettes and decoding only queried sections.
export class RoomCoverCache {
  constructor(version) {
    this.Section = Chunks(version).section;
    const data = MinecraftData(version);
    this.Block = Blocks(version);
    this.coverStates = new Uint8Array(Math.max(...Object.keys(data.blocksByStateId).map(Number)) + 1);
    this.opaqueStates = new Uint8Array(this.coverStates.length);
    for (const [stateId, block] of Object.entries(data.blocksByStateId)) {
      this.coverStates[stateId] = block.boundingBox === "block" && block.name !== "water" && block.name !== "lava" ? 1 : 0;
      const shapeIds = data.blockCollisionShapes?.blocks?.[block.name];
      const shapeId = Array.isArray(shapeIds) ? shapeIds[Number(stateId) - block.minStateId] : shapeIds;
      const shape = data.blockCollisionShapes?.shapes?.[shapeId];
      this.opaqueStates[stateId] = block.transparent === false && block.filterLight === 15
        && shape?.length === 1 && shape[0].every((value, index) => value === (index < 3 ? 0 : 1)) ? 1 : 0;
    }
    this.columns = new Map();
    this.revision = 0;
    this.lastColumn = null;
    this.changes = new Array(64);
  }

  // Most vertical tests and horizontal slices touch the same chunk repeatedly.
  // Cache misses too, but never let them survive replacement or unloading.
  columnAt(x, z) {
    const cx = Math.floor(x / 16) * 16, cz = Math.floor(z / 16) * 16;
    if (cx !== this.lastX || cz !== this.lastZ) {
      this.lastX = cx;
      this.lastZ = cz;
      this.lastColumn = this.columns.get(`${cx},${cz}`);
    }
    return this.lastColumn;
  }

  recordChange(x, z, y) {
    this.revision++;
    this.changes[this.revision % this.changes.length] = { x, z, y };
    if (y === undefined) this.lastX = this.lastZ = this.lastColumn = null;
  }

  // Bounded invalidation history, never a source of geometry. A clear or a
  // burst longer than the history forces fresh reads from the current world.
  changedSince(revision, x, z, radius, minY, maxY) {
    if (!Number.isInteger(revision) || revision > this.revision || this.revision - revision > this.changes.length) return true;
    for (let r = revision + 1; r <= this.revision; r++) {
      const change = this.changes[r % this.changes.length];
      if (!change || change.x === undefined) return true;
      if (change.y === undefined) {
        const cx = Math.floor(change.x / 16) * 16, cz = Math.floor(change.z / 16) * 16;
        if (cx <= x + radius && cx + 15 >= x - radius && cz <= z + radius && cz + 15 >= z - radius) return true;
      } else if (change.y >= minY && change.y <= maxY && Math.abs(change.x - x) <= radius && Math.abs(change.z - z) <= radius) {
        return true;
      }
    }
    return false;
  }

  ingestColumn(x, z, json) {
    this.columns.set(columnKey(x, z), {
      raw: typeof json === "string" ? json : null,
      parsed: json && typeof json === "object" ? json : null,
      decoded: new Map(),
    });
    this.recordChange(x, z);
  }

  getParsedColumn(x, z, equivalentRaw = undefined) {
    const column = this.columnAt(x, z);
    if (!column) return null;
    if (equivalentRaw !== undefined && (typeof equivalentRaw !== "string" || column.raw !== equivalentRaw)) return null;
    if (!column.parsed && column.raw) {
      column.parsed = JSON.parse(column.raw);
      column.raw = null;
    }
    return column.parsed;
  }

  clear() {
    if (!this.columns.size) return;
    this.columns.clear();
    this.recordChange();
  }

  removeColumn(x, z) {
    if (this.columns.delete(columnKey(x, z))) this.recordChange(x, z);
  }

  sectionAt(x, y, z) {
    const column = this.columnAt(x, z);
    if (!column) return null;
    const parsed = column.parsed ?? this.getParsedColumn(x, z);
    if (!parsed || !Array.isArray(parsed.sections)) return null;
    const index = Math.floor((y - parsed.minY) / 16);
    if (index < 0 || index >= parsed.sections.length || parsed.sections[index] == null) return null;
    let section = column.decoded.get(index);
    if (!section) {
      section = this.Section.fromJson(parsed.sections[index]);
      column.decoded.set(index, section);
    }
    return section;
  }

  isSolidBlock(x, y, z) {
    const section = this.sectionAt(x, y, z);
    return !!section && this.coverStates[section.get({ x: local(x), y: local(y), z: local(z) })] === 1;
  }

  opaqueStateId(x, y, z) {
    const section = this.sectionAt(x, y, z);
    if (!section) return null;
    const state = section.get({ x: local(x), y: local(y), z: local(z) });
    return this.opaqueStates[state] === 1 ? state : null;
  }

  isOpaqueFullBlock(x, y, z) {
    return this.opaqueStateId(x, y, z) !== null;
  }

  blockAt(x, y, z) {
    const section = this.sectionAt(x, y, z);
    return section ? this.Block.fromStateId(section.get({ x: local(x), y: local(y), z: local(z) }), 0) : null;
  }

  setBlockStateId(x, y, z, stateId) {
    this.sectionAt(x, y, z)?.set({ x: local(x), y: local(y), z: local(z) }, stateId);
    this.recordChange(x, z, y);
  }

  get diagnostics() {
    let decodedSections = 0;
    for (const column of this.columns.values()) decodedSections += column.decoded.size;
    return { columns: this.columns.size, decodedSections };
  }
}
