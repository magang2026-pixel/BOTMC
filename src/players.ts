/**
 * Tracks which players are currently online, using the `player_list` packets
 * the server already sends. Kept to a small array of names so the bot's
 * memory footprint stays flat.
 */

export type PlayerListAction = 'add' | 'remove'

export interface PlayerListRecord {
  name?: string
  username?: string
  display_name?: string
  xuid?: string | number | bigint
}

export interface PlayerListPacket {
  records?: Array<{
    type?: PlayerListAction
    name?: string
    username?: string
    display_name?: string
    xuid?: string | number | bigint
  }>
}

const MAX_PLAYERS = 50

export class PlayerTracker {
  private names: string[] = []

  /** Replace the whole list (sent on join by some servers). */
  setAll (names: string[]): void {
    this.names = names.filter((n) => n.length > 0).slice(0, MAX_PLAYERS)
  }

  add (name: string): void {
    if (!name) return
    if (this.names.some((n) => n.toLowerCase() === name.toLowerCase())) return
    if (this.names.length >= MAX_PLAYERS) this.names.shift()
    this.names.push(name)
  }

  remove (name: string): void {
    const i = this.names.findIndex((n) => n.toLowerCase() === name.toLowerCase())
    if (i >= 0) this.names.splice(i, 1)
  }

  clear (): void {
    this.names.length = 0
  }

  list (): string[] {
    return this.names.slice()
  }

  count (): number {
    return this.names.length
  }

  has (name: string): boolean {
    return this.names.some((n) => n.toLowerCase() === name.toLowerCase())
  }

  /**
   * Apply one player_list packet and report who joined. Returns the names that
   * were not in the list before this packet.
   */
  applyPacket (packet: PlayerListPacket): string[] {
    const joined: string[] = []
    for (const rec of packet?.records ?? []) {
      const name = cleanName(rec)
      if (!name) continue
      if (rec.type === 'remove') {
        this.remove(name)
      } else {
        const known = this.has(name)
        this.add(name)
        if (!known) joined.push(name)
      }
    }
    return joined
  }
}

function cleanName (rec: { name?: string, username?: string, display_name?: string }): string {
  const raw = rec?.name ?? rec?.username ?? rec?.display_name ?? ''
  // Server text packets often append formatting codes like "Name§r".
  return String(raw).replace(/§./g, '').trim()
}
