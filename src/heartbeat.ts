/**
 * Anti-idle heartbeat.
 *
 * BDS resets a player's idle timer on *movement input*, not on chat. A bot that
 * sits perfectly still therefore gets kicked on `player-idle-timeout`.
 *
 * This helper nudges the bot by a fraction of a block and immediately moves it
 * back, alternating between the X and Z axes so the bot never drifts away from
 * where it spawned. Total displacement is a few centimetres and lasts well
 * under a second, so it is essentially invisible to players while still
 * registering as input on the server.
 */

export interface Point {
  x: number
  y: number
  z: number
}

export interface HeartbeatOptions {
  /** Minutes between nudges. 0 disables the heartbeat entirely. */
  minutes: number
  /** How far to nudge, in blocks. */
  blocks: number
  /** Called with each intermediate position that must be sent to the server. */
  send: (position: Point, tickOffset: number) => void
}

export class IdleHeartbeat {
  private opts: HeartbeatOptions
  private timer: NodeJS.Timeout | null = null
  private anchor: Point | null = null
  private axis: 'x' | 'z' = 'x'
  private paused = false

  constructor (opts: HeartbeatOptions) {
    this.opts = opts
  }

  get enabled (): boolean {
    return this.opts.minutes > 0
  }

  /** Remember where the bot should return to. Called after every spawn. */
  setAnchor (position: Point): void {
    this.anchor = { x: position.x, y: position.y, z: position.z }
  }

  /** Suspend nudges while a deliberate movement command is running. */
  setPaused (paused: boolean): void {
    this.paused = paused
  }

  start (): void {
    this.stop()
    if (!this.enabled) return
    const intervalMs = Math.max(30_000, this.opts.minutes * 60_000)
    this.timer = setInterval(() => this.beat(), intervalMs)
    // Never hold the event loop open just for the heartbeat.
    this.timer.unref?.()
  }

  stop (): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** One nudge-and-return cycle. Exposed for tests and manual triggering. */
  beat (): void {
    if (!this.enabled || this.paused || !this.anchor) return
    const a = this.anchor
    const d = this.opts.blocks

    const away: Point = this.axis === 'x'
      ? { x: a.x + d, y: a.y, z: a.z }
      : { x: a.x, y: a.y, z: a.z + d }

    // Away, then straight back. Two packets, ~200 ms apart.
    this.opts.send(away, 1)
    setTimeout(() => {
      this.opts.send({ ...a }, 2)
      this.axis = this.axis === 'x' ? 'z' : 'x'
    }, 200).unref?.()
  }
}
