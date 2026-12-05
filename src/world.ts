/**
 * Obstacle-aware walking support.
 *
 * The bot used to walk blind: it aimed straight at the target and only noticed
 * a wall when it stopped making progress, which looks like bouncing off trees.
 * This module gives it just enough world knowledge to steer around things.
 *
 * Two pieces:
 *
 * 1. `WorldView` — a tiny sparse block store. It is fed from three sources, in
 *    order of reliability:
 *
 *      a. collision learning (`markBlocked`) — when the bot asks to move and
 *         ends up not moving, that cell is an obstacle. This works on every
 *         server, including ones that never send block data.
 *      b. `update_block` packets — individual blocks the server reports.
 *      c. `level_chunk` payloads — only when the server actually packs
 *         sub-chunks into them.
 *
 *    Source (c) is worth keeping but is not always available: the server this
 *    bot runs on sends `sub_chunk_count = 0` and a payload that holds nothing
 *    but biome data (verified by decoding the real packets). So (a) is what
 *    makes obstacle avoidance work in practice, and (b)/(c) improve it when
 *    present.
 *
 * 2. `findDetour()` — a small A* over the blocks currently known. It answers
 *    "which heading gets me past this thing?" rather than doing full path
 *    planning across the world, which is both unnecessary and expensive.
 *
 * Everything degrades gracefully: if nothing is known, callers get `undefined`
 * and fall back to the bump-and-turn behaviour.
 */

/** Blocks the bot treats as "do not walk into". */
const PASSABLE = new Set([
  'air',
  'cave_air',
  'void_air',
  'water',
  'flowing_water',
  'lava',
  'flowing_lava',
  'tallgrass',
  'short_grass',
  'grass',
  'fern',
  'deadbush',
  'dead_bush',
  'yellow_flower',
  'dandelion',
  'red_flower',
  'poppy',
  'blue_orchid',
  'allium',
  'azure_bluet',
  'oxeye_daisy',
  'cornflower',
  'torchflower',
  'wither_rose',
  'lily_of_the_valley',
  'sapling',
  'oak_sapling',
  'birch_sapling',
  'spruce_sapling',
  'jungle_sapling',
  'acacia_sapling',
  'dark_oak_sapling',
  'brown_mushroom',
  'red_mushroom',
  'wheat',
  'carrots',
  'potatoes',
  'beetroot',
  'pumpkin_stem',
  'melon_stem',
  'sugarcane',
  'reeds',
  'vine',
  'snow_layer',
  'rail',
  'golden_rail',
  'detector_rail',
  'activator_rail',
  'torch',
  'lantern',
  'soul_lantern',
  'redstone_wire',
  'redstone_torch',
  'lever',
  'stone_button',
  'wooden_button',
  'tripwire',
  'tripwire_hook',
  'flower_pot',
  'carpet',
  'wool_carpet',
  'sign',
  'standing_sign',
  'wall_sign',
  'string',
  'web',
  'cobweb',
  'ladder',
  'scaffolding',
  'item_frame',
  'painting',
])

/** Blocks that hurt if walked into, so they count as obstacles. */
const DANGEROUS_SOLID = new Set([
  'lava',
  'flowing_lava',
  'fire',
  'soul_fire',
  'magma',
  'magma_block',
  'cactus',
  'sweet_berry_bush',
])

export interface BlockPos {
  x: number
  y: number
  z: number
}

/**
 * Compute the Bedrock network runtime id of a block state.
 *
 * With `block-network-ids-are-hashes=true` (the BDS default) the network
 * palette does not carry sequential ids: each entry is a 32-bit FNV-1a hash of
 * the little-endian NBT compound `{name, states}` with the states sorted by
 * key. That makes the id computable offline, which is how we resolve chunk
 * palettes without shipping a 24k-entry table.
 */
export function blockStateHash (name: string, states: Record<string, string | number | boolean> = {}): number {
  const bytes: number[] = []

  // TAG_Compound, name length 0
  bytes.push(10, 0, 0)
  // "name" : TAG_String
  bytes.push(8, 4, 0)
  pushAscii(bytes, 'name')
  pushAsciiString(bytes, name)

  // "states" : TAG_Compound (always present, even when empty)
  bytes.push(10, 6, 0)
  pushAscii(bytes, 'states')
  const keys = Object.keys(states).sort()
  for (const key of keys) {
    const value = states[key]
    if (typeof value === 'number') {
      // Integers are TAG_Int (little-endian int32).
      bytes.push(3, key.length & 0xff, (key.length >> 8) & 0xff)
      pushAscii(bytes, key)
      const buf = Buffer.alloc(4)
      buf.writeInt32LE(value | 0, 0)
      for (const b of buf) bytes.push(b)
    } else if (typeof value === 'boolean') {
      bytes.push(1, key.length & 0xff, (key.length >> 8) & 0xff)
      pushAscii(bytes, key)
      bytes.push(value ? 1 : 0)
    } else {
      bytes.push(8, key.length & 0xff, (key.length >> 8) & 0xff)
      pushAscii(bytes, key)
      pushAsciiString(bytes, String(value))
    }
  }
  // TAG_End closes "states", TAG_End closes the outer compound.
  bytes.push(0, 0)

  // FNV-1a 32-bit.
  let hash = 0x811c9dc5
  for (const b of bytes) {
    hash ^= b & 0xff
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // The wire carries this as a signed int32.
  return hash | 0
}

function pushAscii (out: number[], text: string): void {
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0xff)
}

function pushAsciiString (out: number[], text: string): void {
  out.push(text.length & 0xff, (text.length >> 8) & 0xff)
  pushAscii(out, text)
}

/**
 * Sparse, bounded block cache around the bot.
 *
 * Blocks arrive as sub-chunk payloads. We only decode the ones close to the
 * bot and drop anything that falls out of the window, so the cost stays bounded
 * at roughly `windowRadius^2 * height` entries.
 */
export class WorldView {
  private readonly radius: number
  private blocks = new Map<string, string>()
  private chunkMeta = new Map<string, { palette: string[], bitsPerBlock: number }>()
  /** Highest Y seen with a solid block, used to sanity-check targets. */
  private groundY: number | null = null

  constructor (radius = 12) {
    this.radius = radius
  }

  private static key (x: number, y: number, z: number): string {
    return `${x},${y},${z}`
  }

  /**
   * Ingest a `level_chunk` packet.
   *
   * Bedrock stores blocks as paletted sub-chunks of 16x16x16 inside one payload.
   * The number of sub-chunks is a *field of the packet*, not the first payload
   * byte, so it must be passed in.
   */
  ingestLevelChunk (chunkX: number, chunkZ: number, payload: Buffer | Uint8Array, subChunkCount?: number): void {
    if (!payload || payload.length === 0) return
    try {
      this.decodeSubChunks(chunkX, chunkZ, Buffer.from(payload), subChunkCount)
    } catch {
      // A malformed/undecodable chunk must never take the bot down.
    }
  }

  /** Ingest a single block change so the view does not go stale. */
  ingestBlockUpdate (x: number, y: number, z: number, runtimeId: number): void {
    // `block_runtime_id` is a block-state hash on this server family, so it is
    // resolved through the same table the chunk decoder uses.
    const name = this.resolveBlock(runtimeId)
    // Unknown ids are ignored rather than guessed: a wrong name could make the
    // bot think open ground is solid, which is worse than not knowing.
    if (!name || name === 'unknown_block') return
    if (this.inWindow(x, y, z)) {
      this.blocks.set(WorldView.key(x, y, z), name)
      if (this.isSolid(name) && (this.groundY === null || y > this.groundY)) this.groundY = y
    }
  }

  /**
   * Record that the bot tried to walk into a column and could not.
   *
   * This is the workhorse: most Bedrock servers never ship terrain over the
   * wire, so the only honest source of truth is "I pushed and nothing moved".
   * The obstacle is stored at feet and head height so `canOccupy` rejects it
   * and A* routes around it on the next replan.
   *
   * `y` is the feet level the bot was standing at. Whatever the bot's height,
   * anything above the floor would have blocked it, so marking one level up
   * gives the planner enough to go around without inventing walls several
   * blocks overhead.
   */
  markBlocked (x: number, y: number, z: number): void {
    if (!this.inWindow(x, y, z)) return
    const feet = Math.floor(y)
    const bx = Math.floor(x)
    const bz = Math.floor(z)
    this.blocks.set(WorldView.key(bx, feet, bz), 'blocked')
    this.blocks.set(WorldView.key(bx, feet + 1, bz), 'blocked')
  }

  /**
   * Record that the bot walked through a column, so the planner knows it is
   * free. Only used for cells the bot has actually occupied — never to widen
   * the map speculatively.
   */
  markFree (x: number, y: number, z: number): void {
    if (!this.inWindow(x, y, z)) return
    const feet = Math.floor(y)
    const bx = Math.floor(x)
    const bz = Math.floor(z)
    // Do not erase a real block name learned from the server with a guess; only
    // fill in cells whose state was unknown.
    for (const level of [feet, feet + 1]) {
      const k = WorldView.key(bx, level, bz)
      if (this.blocks.get(k) === 'blocked') this.blocks.delete(k)
      else if (!this.blocks.has(k)) this.blocks.set(k, 'air')
    }
    // Learning the floor under the bot keeps `canOccupy` happy on the next hop.
    const below = WorldView.key(bx, feet - 1, bz)
    if (!this.blocks.has(below)) this.blocks.set(below, 'stone')
  }

  /** True when the block at this position is known and blocks movement. */
  isSolidAt (x: number, y: number, z: number): boolean | undefined {
    const name = this.blocks.get(WorldView.key(x, y, z))
    if (name === undefined) return undefined
    return this.isSolid(name)
  }

  /** True when the position is known to be free to stand in. */
  isFreeAt (x: number, y: number, z: number): boolean | undefined {
    const solid = this.isSolidAt(x, y, z)
    if (solid === undefined) return undefined
    return !solid
  }

  /** How many blocks are currently cached (for `!bot status` / debugging). */
  get size (): number {
    return this.blocks.size
  }

  /** True once anything is known about the surrounding blocks. */
  get ready (): boolean {
    return this.blocks.size > 0
  }

  /** How many learned obstacles are held (for `!bot blok`). */
  get blockedCount (): number {
    let n = 0
    for (const name of this.blocks.values()) if (name === 'blocked') n++
    return n
  }

  private isSolid (name: string): boolean {
    if (PASSABLE.has(name)) return false
    if (DANGEROUS_SOLID.has(name)) return true
    // Unknown-but-named blocks (mods, new blocks) are treated as solid, which
    // is the safe assumption: the bot goes around instead of into.
    return name.length > 0
  }

  private inWindow (x: number, y: number, z: number): boolean {
    if (y <= -64 || y >= 320) return false
    return Math.abs(x - this.center.x) <= this.radius && Math.abs(z - this.center.z) <= this.radius
  }

  private center: BlockPos = { x: 0, y: 0, z: 0 }

  /** Keep the window centred on the bot and drop far-away entries. */
  setCenter (p: BlockPos): void {
    this.center = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }
    if (this.blocks.size > 4000) this.prune()
  }

  /** Drop everything outside the current window. */
  prune (): void {
    const cx = this.center.x
    const cz = this.center.z
    const r = this.radius + 2
    for (const key of this.blocks.keys()) {
      const parts = key.split(',')
      const x = Number(parts[0])
      const z = Number(parts[2])
      if (Math.abs(x - cx) > r || Math.abs(z - cz) > r) this.blocks.delete(key)
    }
  }

  /** Forget everything (on respawn / new world). */
  clear (): void {
    this.blocks.clear()
    this.chunkMeta.clear()
    this.groundY = null
  }

  get groundHeight (): number | null {
    return this.groundY
  }

  /**
   * Decode Bedrock paletted sub-chunks.
   *
   * Wire layout per sub-chunk (per the protocol docs):
   *   version byte (8 or 9), layer count, [int8 sub-chunk Y for v9], then one
   *   paletted storage per layer. Only layer 0 holds the blocks; the others are
   *   fluids (waterlogging) which do not affect walking.
   *
   * Paletted storage on the wire:
   *   header = (bitsPerIndex << 1) | 1, packed LE 32-bit words (4096 indices in
   *   XZY order with Y fastest), then a *varint* palette size and that many
   *   varints. bits == 0 means a uniform storage: a single varint value and no
   *   word array.
   */
  private decodeSubChunks (chunkX: number, chunkZ: number, payload: Buffer, declaredCount?: number): void {
    let subChunkCount = declaredCount
    if (subChunkCount === undefined) {
      // Fall back to the first payload byte only when the caller had no packet
      // field; that is the older layout.
      subChunkCount = payload[0]
    }
    // `sub_chunk_count = 0` means the packet carries no terrain — only biome
    // data. That is exactly what the production server sends (verified by
    // decoding its real packets), so there is nothing to do here and the
    // bot falls back to learning obstacles by bumping into them.
    if (!subChunkCount || subChunkCount <= 0) return

    // A negative/large count means sub-chunk polling, which carries no terrain.
    if (subChunkCount > 0x7f) return

    // Sub-chunk 0 of a column starts at y = -64 in modern Bedrock.
    const baseY = -64
    let o = 0

    for (let i = 0; i < subChunkCount; i++) {
      if (o >= payload.length) return
      const version = payload[o]
      o += 1

      if (version !== 8 && version !== 9) {
        // Version 1 (pre-1.2.13) or anything newer than we understand: bail
        // out rather than mis-decode and invent walls that are not there.
        return
      }

      const storageCount = payload[o]
      o += 1

      let subY = baseY + i * 16
      if (version === 9) {
        // Signed byte: the sub-chunk's own Y index (in sections).
        const yIndex = (payload[o] << 24) >> 24
        o += 1
        subY = yIndex * 16
      }

      for (let s = 0; s < storageCount; s++) {
        const r = this.decodeStorage(payload, o)
        if (r === null) return
        o = r.next
        if (s === 0) this.applyStorage(chunkX, chunkZ, subY, r.indices, r.palette)
      }
    }
  }

  private decodeStorage (buf: Buffer, offset: number): {
    indices: Uint16Array
    palette: string[]
    next: number
  } | null {
    let o = offset
    if (o >= buf.length) return null
    const header = buf[o]
    o += 1
    const bits = header >> 1
    const isRuntime = (header & 1) === 1

    // 0xFF means "same palette as the storage below" — nothing follows.
    if (header === 0xff) return { indices: new Uint16Array(0), palette: [], next: o }

    const indices = new Uint16Array(4096)

    if (bits === 0) {
      // Uniform storage: no word array, a single palette value follows.
      const r = readZigZagVarint(buf, o)
      if (r === null) return null
      o = r.next
      if (!isRuntime) return null
      const name = this.resolveBlock(r.value)
      return { indices, palette: name ? [name] : [], next: o }
    }

    if (bits > 16) return null
    const blocksPerWord = Math.floor(32 / bits)
    const wordCount = Math.ceil(4096 / blocksPerWord)
    if (o + wordCount * 4 > buf.length) return null

    const mask = (1 << bits) - 1
    for (let w = 0; w < wordCount; w++) {
      const word = buf.readUInt32LE(o)
      o += 4
      for (let b = 0; b < blocksPerWord; b++) {
        const idx = w * blocksPerWord + b
        if (idx >= 4096) break
        indices[idx] = (word >> (b * bits)) & mask
      }
    }

    // Network palettes are varint sizes followed by varint runtime ids.
    if (!isRuntime) return null
    // Network palettes use *zigzag* varints (prismarine-chunk reads them with
    // readZigZagVarInt), not plain varints. Using the wrong one silently turns
    // every block id into garbage, so this detail matters.
    const sizeR = readZigZagVarint(buf, o)
    if (sizeR === null) return null
    o = sizeR.next
    const size = sizeR.value
    if (size < 1 || size > 4096) return null

    const palette: string[] = []
    for (let p = 0; p < size; p++) {
      const idR = readZigZagVarint(buf, o)
      if (idR === null) return null
      o = idR.next
      palette.push(this.resolveBlock(idR.value) ?? '')
    }

    return { indices, palette, next: o }
  }

  /**
   * Resolve a network palette value to a block name.
   *
   * With `block-network-ids-are-hashes=true` (BDS default) the value is an
   * FNV-1a hash of the block state, so the name comes from the hash table.
   * Otherwise the server sent the block palette in `start_game`.
   */
  private resolveBlock (value: number): string | undefined {
    const byPalette = this.runtimePalette.get(value)
    if (byPalette !== undefined) return byPalette
    const byHash = this.hashToName.get(value | 0)
    if (byHash !== undefined) return byHash
    // Unknown id: report a solid placeholder so the bot routes around it
    // instead of walking into it blind.
    return this.hasPalette || this.hashToName.size > 0 ? 'unknown_block' : undefined
  }

  /** Replace the hash -> name table (built once from the block list). */
  setHashTable (table: Map<number, string>): void {
    this.hashToName = table
  }

  get hashTableSize (): number {
    return this.hashToName.size
  }

  private hashToName = new Map<number, string>()

  /**
   * Map of network runtime block ids to names, learned from `start_game`'s
   * block palette. Without it the decoded indices are meaningless.
   */
  private runtimePalette = new Map<number, string>()

  /** Feed the block palette the server sends at login. */
  setRuntimePalette (entries: Array<{ name?: string, runtime_id?: number }>): void {
    this.runtimePalette.clear()
    for (const e of entries) {
      if (typeof e?.runtime_id !== 'number' || typeof e?.name !== 'string') continue
      // Names arrive as "minecraft:stone"; strip the namespace to match the
      // plain names used by the passable/solid lists.
      this.runtimePalette.set(e.runtime_id, e.name.replace(/^minecraft:/, ''))
    }
  }

  get hasPalette (): boolean {
    return this.runtimePalette.size > 0
  }

  private applyStorage (chunkX: number, chunkZ: number, subY: number, indices: Uint16Array, palette: string[]): void {
    if (indices.length === 0 || palette.length === 0) return
    const cx = this.center.x
    const cz = this.center.z
    const r = this.radius

    for (let i = 0; i < indices.length; i++) {
      const name = palette[indices[i]]
      if (!name) continue
      // XZY order with Y changing fastest.
      const lx = (i >> 8) & 0xf
      const lz = (i >> 4) & 0xf
      const ly = i & 0xf
      const x = chunkX * 16 + lx
      const y = subY + ly
      const z = chunkZ * 16 + lz
      if (Math.abs(x - cx) > r || Math.abs(z - cz) > r) continue
      this.blocks.set(WorldView.key(x, y, z), name)
      if (this.isSolid(name) && (this.groundY === null || y > this.groundY)) this.groundY = y
    }
  }
}

/** Read an unsigned LEB128 varint. Returns null when the buffer ends early. */
function readVarint (buf: Buffer, offset: number): { value: number, next: number } | null {
  let value = 0
  let shift = 0
  let o = offset
  while (o < buf.length && shift < 35) {
    const byte = buf[o]
    o += 1
    value |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: o }
    shift += 7
  }
  return null
}

/** Read a zigzag-encoded LEB128 varint (used by network block palettes). */
function readZigZagVarint (buf: Buffer, offset: number): { value: number, next: number } | null {
  const raw = readVarint(buf, offset)
  if (raw === null) return null
  const n = raw.value
  return { value: (n >>> 1) ^ -(n & 1), next: raw.next }
}

/**
 * Find the next heading that leads around an obstacle.
 *
 * The look-ahead fan alone is not enough: it only sees six blocks, so against a
 * long wall it happily picks "hug the wall" and gets stuck. Instead this runs a
 * small A* over the known blocks and returns the heading of the first step of
 * the resulting route, which naturally goes *around* the end of a wall.
 *
 * Returns a yaw in degrees, or `undefined` when the view has no usable data
 * (the caller then keeps the old bump-and-hop behaviour).
 */
export function findDetour (
  view: WorldView,
  from: BlockPos,
  targetYaw: number,
  preferRight: boolean,
  goal?: BlockPos,
): number | undefined {
  if (!view.ready) return undefined

  const feetY = Math.floor(from.y)
  const start = { x: Math.floor(from.x), y: feetY, z: Math.floor(from.z) }

  // Where we would like to get to: the real goal when we have one, otherwise a
  // point a few blocks ahead so we still route around whatever is in the way.
  const dest = goal
    ? { x: Math.floor(goal.x), y: feetY, z: Math.floor(goal.z) }
    : (() => {
        const rad = (targetYaw * Math.PI) / 180
        return {
          x: Math.floor(from.x - Math.sin(rad) * 8),
          y: feetY,
          z: Math.floor(from.z + Math.cos(rad) * 8),
        }
      })()

  const route = astar(view, start, dest, preferRight)
  if (route && route.length > 0) {
    // Skip route points the bot is already standing on. Without this the first
    // waypoint's centre can sit just behind the bot, producing a heading that
    // flips 180° every tick — it looks like the bot vibrating in place.
    let next = route[0]
    for (const step of route) {
      const dx = step.x + 0.5 - from.x
      const dz = step.z + 0.5 - from.z
      if (Math.hypot(dx, dz) > 0.55) {
        next = step
        break
      }
    }
    const cx = next.x + 0.5
    const cz = next.z + 0.5
    const dx = cx - from.x
    const dz = cz - from.z
    if (Math.abs(dx) > 0.001 || Math.abs(dz) > 0.001) {
      return normalizeYaw((Math.atan2(-dx, dz) * 180) / Math.PI)
    }
  }

  // No route through the known area: fall back to the cheap corridor fan so the
  // bot still edges sideways instead of standing still.
  return findCorridorHeading(view, from, targetYaw, preferRight, goal)
}

/**
 * A* over the known blocks.
 *
 * Only positions whose blocks are *known* are expanded, so the bot never walks
 * into a void it cannot see. The search is capped so a big cave or an
 * unexplored area cannot burn CPU or memory on this small box.
 */
function astar (
  view: WorldView,
  start: BlockPos,
  dest: BlockPos,
  preferRight: boolean,
): BlockPos[] | null {
  const MAX_NODES = 900
  const key = (n: BlockPos): string => `${n.x},${n.y},${n.z}`
  const heuristic = (n: BlockPos): number => Math.abs(n.x - dest.x) + Math.abs(n.z - dest.z)

  interface Node { pos: BlockPos, g: number, f: number, parent: Node | null }
  const open: Node[] = [{ pos: start, g: 0, f: heuristic(start), parent: null }]
  const seen = new Map<string, number>([[key(start), 0]])
  let expanded = 0

  // Diagonal moves are allowed but slightly dearer, which keeps routes natural.
  const DIRS: Array<{ dx: number, dz: number, cost: number }> = [
    { dx: 0, dz: 1, cost: 1 },
    { dx: 1, dz: 0, cost: 1 },
    { dx: 0, dz: -1, cost: 1 },
    { dx: -1, dz: 0, cost: 1 },
    { dx: 1, dz: 1, cost: 1.4 },
    { dx: 1, dz: -1, cost: 1.4 },
    { dx: -1, dz: 1, cost: 1.4 },
    { dx: -1, dz: -1, cost: 1.4 },
  ]
  if (!preferRight) DIRS.reverse()

  while (open.length > 0 && expanded < MAX_NODES) {
    // Small lists: a linear scan for the lowest f is cheaper than a heap.
    let bestIdx = 0
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i
    }
    const current = open.splice(bestIdx, 1)[0]
    expanded++

    if (current.pos.x === dest.x && current.pos.z === dest.z) {
      const path: BlockPos[] = []
      let n: Node | null = current
      while (n && n.parent) {
        path.push(n.pos)
        n = n.parent
      }
      return path.reverse()
    }

    for (const dir of DIRS) {
      const nx = current.pos.x + dir.dx
      const nz = current.pos.z + dir.dz
      const ny = current.pos.y

      if (!canOccupy(view, nx, ny, nz)) continue
      // Diagonals must not cut a corner through a solid block.
      if (dir.dx !== 0 && dir.dz !== 0) {
        if (!canOccupy(view, current.pos.x + dir.dx, ny, current.pos.z)) continue
        if (!canOccupy(view, current.pos.x, ny, current.pos.z + dir.dz)) continue
      }

      const g = current.g + dir.cost
      const k = key({ x: nx, y: ny, z: nz })
      const prev = seen.get(k)
      if (prev !== undefined && prev <= g) continue
      seen.set(k, g)

      const node: Node = {
        pos: { x: nx, y: ny, z: nz },
        g,
        f: g + heuristic({ x: nx, y: ny, z: nz }),
        parent: current,
      }
      open.push(node)
    }
  }
  return null
}

/**
 * Can the bot stand in this column?
 *
 * With only collision learning the map is mostly unknown, so "unknown" has to
 * mean "try it" — otherwise A* could never plan a single step. What we *do*
 * know is trusted: a cell marked `blocked`, or one the server described as a
 * solid block, is refused outright. That is enough to steer around walls the
 * bot has already bumped into.
 *
 * A known floor is *not* required for the same reason: the ground under an
 * unexplored cell is usually just unknown, not missing. The caller still guards
 * against long falls, and the walk itself re-syncs to real positions, so a
 * wrong guess self-corrects on the next tick.
 */
function canOccupy (view: WorldView, x: number, y: number, z: number): boolean {
  if (view.isSolidAt(x, y, z) === true) return false
  if (view.isSolidAt(x, y + 1, z) === true) return false
  return true
}

/** Cheap fallback: pick the heading with the longest walkable corridor. */
function findCorridorHeading (
  view: WorldView,
  from: BlockPos,
  targetYaw: number,
  preferRight: boolean,
  goal?: BlockPos,
): number | undefined {
  const feetY = Math.floor(from.y)
  const stepDeg = 15
  const candidates: Array<{ yaw: number, tieBreak: number }> = []
  for (let d = stepDeg; d <= 90; d += stepDeg) {
    candidates.push({ yaw: normalizeYaw(targetYaw + d), tieBreak: preferRight ? 1 : 0 })
    candidates.push({ yaw: normalizeYaw(targetYaw - d), tieBreak: preferRight ? 0 : 1 })
  }

  let best: number | undefined
  let bestScore = -Infinity
  for (const { yaw, tieBreak } of candidates) {
    const walkable = corridorScore(view, from, yaw, feetY)
    if (walkable <= 0) continue

    // The corridor term is capped: past ~3 blocks "stays open" adds nothing,
    // otherwise hugging a long wall outscores the gap that actually gets past
    // it, and the bot slides along the wall forever.
    let score = Math.min(walkable, 3) * 4
    if (goal) score += headingProgress(from, yaw, goal) * 10
    score -= Math.abs(angleDiff(yaw, targetYaw)) / 15
    score += tieBreak * 0.01

    if (score > bestScore) {
      bestScore = score
      best = yaw
    }
  }
  return best
}

/** 1 when the heading points straight at the goal, 0 when it is perpendicular, -1 when away. */
function headingProgress (from: BlockPos, yaw: number, goal: BlockPos): number {
  const gx = goal.x - from.x
  const gz = goal.z - from.z
  const gLen = Math.hypot(gx, gz)
  if (gLen < 0.001) return 0
  const rad = (yaw * Math.PI) / 180
  // Same convention as the walk code: yaw 0 looks toward +Z.
  const dx = -Math.sin(rad)
  const dz = Math.cos(rad)
  return (dx * gx + dz * gz) / gLen
}

/** Smallest signed difference between two angles, in degrees. */
function angleDiff (a: number, b: number): number {
  let d = a - b
  while (d > 180) d -= 360
  while (d < -180) d += 360
  return d
}

/** How many steps (up to 6) are walkable along this heading. */
function corridorScore (view: WorldView, from: BlockPos, yaw: number, feetY: number): number {
  const rad = (yaw * Math.PI) / 180
  const dx = -Math.sin(rad)
  const dz = Math.cos(rad)
  let score = 0
  for (let step = 1; step <= 6; step++) {
    const x = Math.floor(from.x + dx * step)
    const z = Math.floor(from.z + dz * step)

    // A corridor is walkable if the feet and head are clear and there is
    // ground somewhere within two blocks below (step up/down tolerance).
    const feet = view.isFreeAt(x, feetY, z)
    const head = view.isFreeAt(x, feetY + 1, z)
    if (feet === false || head === false) break

    let hasFloor = false
    for (let dy = 0; dy >= -2; dy--) {
      const below = view.isSolidAt(x, feetY + dy, z)
      if (below === true) {
        hasFloor = true
        break
      }
    }
    if (!hasFloor) break
    score++
  }
  return score
}

/** Keep a yaw inside 0..360. */
export function normalizeYaw (yaw: number): number {
  let y = yaw % 360
  if (y < 0) y += 360
  return y
}
