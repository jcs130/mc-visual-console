import Chunks from "prismarine-chunk";
import MinecraftData from "minecraft-data";
import Blocks from "prismarine-block";

const columnKey = (x, z) => `${Math.floor(x / 16) * 16},${Math.floor(z / 16) * 16}`;
const local = value => ((value % 16) + 16) % 16;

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
  }

  ingestColumn(x, z, json) {
    this.columns.set(columnKey(x, z), {
      raw: typeof json === "string" ? json : null,
      parsed: json && typeof json === "object" ? json : null,
      decoded: new Map(),
    });
    this.revision++;
  }

  getParsedColumn(x, z, equivalentRaw = undefined) {
    const column = this.columns.get(columnKey(x, z));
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
    this.revision++;
  }

  removeColumn(x, z) {
    if (this.columns.delete(columnKey(x, z))) this.revision++;
  }

  sectionAt(x, y, z) {
    const column = this.columns.get(columnKey(x, z));
    if (!column) return null;
    const parsed = this.getParsedColumn(x, z);
    if (!parsed || !Array.isArray(parsed.sections)) return null;
    const index = Math.floor((y - parsed.minY) / 16);
    if (index < 0 || index >= parsed.sections.length || parsed.sections[index] == null) return null;
    if (!column.decoded.has(index)) column.decoded.set(index, this.Section.fromJson(parsed.sections[index]));
    return column.decoded.get(index);
  }

  isSolidBlock(x, y, z) {
    const section = this.sectionAt(x, y, z);
    return !!section && this.coverStates[section.get({ x: local(x), y: local(y), z: local(z) })] === 1;
  }

  isOpaqueFullBlock(x, y, z) {
    const section = this.sectionAt(x, y, z);
    return !!section && this.opaqueStates[section.get({ x: local(x), y: local(y), z: local(z) })] === 1;
  }

  blockAt(x, y, z) {
    const section = this.sectionAt(x, y, z);
    return section ? this.Block.fromStateId(section.get({ x: local(x), y: local(y), z: local(z) }), 0) : null;
  }

  setBlockStateId(x, y, z, stateId) {
    this.sectionAt(x, y, z)?.set({ x: local(x), y: local(y), z: local(z) }, stateId);
    this.revision++;
  }

  get diagnostics() {
    let decodedSections = 0;
    for (const column of this.columns.values()) decodedSections += column.decoded.size;
    return { columns: this.columns.size, decodedSections };
  }
}
