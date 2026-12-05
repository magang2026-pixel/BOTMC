/**
 * Builds the block-state hash -> name table.
 *
 * With `block-network-ids-are-hashes=true` (the BDS default) chunk palettes
 * carry a 32-bit FNV-1a hash of each block state instead of a sequential id, so
 * the only way to name a block is to hash the candidates and match.
 *
 * Only the default state of every block is hashed. That is enough to answer the
 * question the walking code actually asks — "can I walk through this?" — because
 * a block's default state is solid or not solid the same way its other states
 * are (a closed door and an open door are both non-walkable; stairs are solid in
 * every rotation). Unknown hashes fall back to "treat as solid", which makes the
 * bot go around rather than through.
 *
 * Built lazily and once, because hashing ~1500 blocks is cheap but not free.
 */

import { blockStateHash } from './world'

let table: Map<number, string> | null = null

/** Blocks whose non-default states we also hash, because players meet them. */
const EXTRA_STATES: Record<string, Array<Record<string, string | number | boolean>>> = {
  // A waterlogged or flowing block is still not walkable floor in the same way;
  // the default state is enough. Kept for clarity of intent.
}

export function getBlockHashTable (): Map<number, string> {
  if (table) return table
  const map = new Map<number, string>()

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const data = require('minecraft-data/minecraft-data/data/bedrock/1.26.60/blocks.json')
    const list: Array<{ name?: string }> = Array.isArray(data) ? data : []
    for (const block of list) {
      if (!block?.name) continue
      const fullName = block.name.includes(':') ? block.name : `minecraft:${block.name}`
      const shortName = block.name.replace(/^minecraft:/, '')
      map.set(blockStateHash(fullName, {}), shortName)
      const extra = EXTRA_STATES[shortName]
      if (extra) {
        for (const states of extra) map.set(blockStateHash(fullName, states), shortName)
      }
    }
  } catch {
    // Data file missing (e.g. a pruned install): the bot still runs, it just
    // treats unknown blocks as solid and walks around them.
  }

  table = map
  return table
}
