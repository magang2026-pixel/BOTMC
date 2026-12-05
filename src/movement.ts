import type { Client } from 'bedrock-protocol'

import { move, debug } from './logger'
import type { BotState, Position, MovementPhase } from './types'
import { WorldView, findDetour } from './world'

export interface MovementFields {
  tick: bigint
  position: Position
  yaw: number
  pitch: number
  headYaw: number
}

export interface MovementOptions {
  tickMs: number
  /** Hard cap on how far a single `walkTo` may target, in blocks. */
  maxBlocks: number
  /** Give up on a walk after this long, so a stuck bot stops instead of grinding. */
  walkTimeoutMs: number
  /** Optional limit on distance from the spawn point. */
  maxFromSpawn: number
  /**
   * Walking speed in blocks per second. Defaults to 0.8, which is the pace the
   * bot used to have hard-coded. Raise it for long trips: 3 blocks/second needs
   * a step of 0.375 per tick at TICK_MS=125.
   */
  speed?: number
}

/** Fallback pace when `speed` is not configured, in blocks per second. */
const DEFAULT_SPEED = 0.8

/**
 * How close counts as "arrived". A player stops within half a block of a spot,
 * and demanding the exact coordinate is what used to leave the bot jittering in
 * front of its destination until the walk timed out.
 */
const ARRIVE_RADIUS = 0.45

/** A dash of physical constants a real player has, kept simple on purpose. */
const JUMP_HEIGHT = 0.42
const JUMP_STEP = 0.21

/**
 * Movement controller for the test bot.
 *
 * Two modes coexist:
 *
 * 1. The deterministic demo loop (`start`/`stop`), driven by `phases`. Only runs
 *    when `AUTO_MOVE` is enabled. It walks in a rough circle so movement can be
 *    verified end to end.
 *
 * 2. `walkTo(x, y, z)` — walk toward a coordinate the operator asked for. This
 *    is bounded three ways (distance, time, distance from spawn) so a stuck or
 *    out-of-range request can never send the bot wandering forever.
 *
 * The bot has no world knowledge: it does not receive block data, so it cannot
 * pathfind properly. What it can do is *probe*: when a step fails to make
 * progress it turns, tries a different heading, and hops. That clears small
 * obstacles like a one-block ledge, which is the common case in a flat test
 * world. It is deliberately cheap: no map of the world is stored.
 */
export class MovementController {
  state: BotState = 'IDLE'
  private tickMs: number
  private tickCounter = 0n
  private position: Position = { x: 0, y: 0, z: 0 }
  private yaw = 0
  private pitch = 0
  private headYaw = 0
  private phaseTimer = 0
  private phaseIndex = 0
  private enabled = false

  // --- walkTo state -------------------------------------------------------
  private walkTarget: Position | null = null
  private walkStartedAt = 0
  private walkSpawn: Position | null = null
  private walkTicks = 0
  /** Last position that actually advanced; used to detect being stuck. */
  private lastProgress = { x: 0, z: 0 }
  private stuckTicks = 0
  /** Heading offset applied while trying to get around something. */
  private detourYaw = 0
  private detourTicksLeft = 0
  /** True when `detourYaw` holds an absolute heading from the planner. */
  private detourActive = false
  /** Ticks until the route is planned again. */
  private replanTicks = 0
  /** Optional world view; when present the bot steers around real obstacles. */
  private world: WorldView | null = null
  /** Alternate detour sides so the bot never locks into one direction. */
  private preferRight = true
  private opts: MovementOptions

  /**
   * How far one tick advances, in blocks. Derived from the configured speed and
   * tick interval rather than hard-coded, so `WALK_SPEED_BPS` in `.env` is the
   * single place that decides the pace.
   */
  private readonly step: number

  // --- jump arc state -----------------------------------------------------
  private jumpBaseY: number | null = null
  private jumpRising = true

  private readonly phases: MovementPhase[] = [
    { state: 'WALKING', durationMs: 3000 },
    { state: 'TURNING', durationMs: 700 },
    { state: 'WALKING', durationMs: 2000 },
    { state: 'JUMPING', durationMs: 600 },
    { state: 'TURNING', durationMs: 700 },
    { state: 'PAUSED', durationMs: 1500 },
    { state: 'WALKING', durationMs: 2500 },
  ]

  constructor (options: MovementOptions) {
    this.tickMs = options.tickMs
    this.opts = options
    const speed = options.speed && options.speed > 0 ? options.speed : DEFAULT_SPEED
    const ticksPerSecond = 1000 / Math.max(1, options.tickMs)
    this.step = speed / ticksPerSecond
  }

  /**
   * Give the controller a view of nearby blocks. With it, walking steers around
   * obstacles instead of only noticing them by bumping. Without it the old
   * behaviour still works, so this is safe to leave unset.
   */
  setWorldView (world: WorldView | null): void {
    this.world = world
  }

  /** Mark movement as allowed to start (after spawn). */
  setEnabled (enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      debug('Movement enabled')
      if (this.isAutomotive()) this.start()
    } else {
      this.stop()
      this.walkTarget = null
      this.state = 'IDLE'
    }
  }

  private isAutomotive (): boolean {
    return this.state === 'WALKING' || this.state === 'TURNING' || this.state === 'JUMPING'
  }

  /** Start the deterministic movement sequence from IDLE. */
  start (): void {
    if (!this.enabled) return
    if (this.state !== 'IDLE') return
    this.walkTarget = null
    this.phaseIndex = 0
    this.phaseTimer = 0
    this.advancePhase()
    move('Movement started')
  }

  /**
   * Walk toward a coordinate.
   *
   * Returns `{ ok: true }` when the request was accepted. Rejections carry a
   * short reason the caller can relay to the player, so the bot never silently
   * wanders off or says nothing.
   */
  walkTo (target: Position): { ok: boolean, reason?: string } {
    if (!this.enabled) return { ok: false, reason: 'bot belum siap' }

    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || !Number.isFinite(target.z)) {
      return { ok: false, reason: 'koordinat tidak valid' }
    }

    const here = this.position
    const dist = Math.hypot(target.x - here.x, target.z - here.z)

    if (dist > this.opts.maxBlocks) {
      return { ok: false, reason: `jarak ${dist.toFixed(0)} blok, maksimal ${this.opts.maxBlocks}` }
    }

    // Only horizontal distance matters for the spawn leash: the bot cannot
    // climb, so a tall target is a separate problem.
    if (this.opts.maxFromSpawn > 0 && this.walkSpawn) {
      const fromSpawn = Math.hypot(target.x - this.walkSpawn.x, target.z - this.walkSpawn.z)
      if (fromSpawn > this.opts.maxFromSpawn) {
        return { ok: false, reason: `target ${fromSpawn.toFixed(0)} blok dari titik awal, maksimal ${this.opts.maxFromSpawn}` }
      }
    }

    this.walkTarget = { x: target.x, y: target.y, z: target.z }
    this.walkStartedAt = Date.now()
    this.walkTicks = 0
    this.stuckTicks = 0
    this.detourYaw = 0
    this.detourTicksLeft = 0
    this.jumpBaseY = null
    this.lastProgress = { x: here.x, z: here.z }
    this.state = 'WALKING'
    move(`Walking to ${target.x.toFixed(1)}, ${target.y.toFixed(1)}, ${target.z.toFixed(1)} (${dist.toFixed(1)} blocks)`)
    return { ok: true }
  }

  /** Stop any walk in progress. */
  cancelWalk (): void {
    if (!this.walkTarget) return
    this.walkTarget = null
    this.state = 'IDLE'
    move('Walk cancelled')
  }

  get isWalking (): boolean {
    return this.walkTarget !== null
  }

  /** Distance remaining on the current walk, or null when idle. */
  walkRemaining (): number | null {
    if (!this.walkTarget) return null
    return Math.hypot(this.walkTarget.x - this.position.x, this.walkTarget.z - this.position.z)
  }

  /** Remember where the bot spawned, for the wander leash. */
  setSpawnAnchor (position: Position): void {
    this.walkSpawn = { x: position.x, y: position.y, z: position.z }
  }

  /** Force a single jump regardless of current state. */
  jump (): void {
    if (!this.enabled) return
    // A jump is a short arc handled by stepJumpArc(), independent of the demo
    // phase list. Keeping it out of the phase machine means the arc always
    // completes and the bot returns exactly to the height it left from.
    if (this.jumpBaseY !== null) return
    this.jumpBaseY = this.position.y
    this.jumpRising = true
    move('Jump requested')
  }

  /** Force movement into IDLE (state machine halts). */
  stop (): void {
    if (this.state === 'IDLE' && !this.walkTarget) return
    this.state = 'IDLE'
    this.walkTarget = null
    this.phaseIndex = 0
    this.phaseTimer = 0
    this.jumpBaseY = null
    move('Movement stopped')
  }

  /** Set a specific position and look direction (called on server start_game). */
  sync (position: Position, yaw: number, pitch: number): void {
    this.position = position
    this.yaw = yaw
    this.pitch = pitch
    this.headYaw = yaw
  }

  /** Turn in place by a relative angle (degrees). */
  turn (deltaDeg: number): void {
    this.yaw = this.yaw + deltaDeg
    this.headYaw = this.yaw
    if (this.yaw >= 360) this.yaw -= 360
    if (this.yaw < 0) this.yaw += 360
  }

  private advancePhase (): void {
    const phase = this.phases[this.phaseIndex % this.phases.length]
    this.state = phase.state
    this.phaseTimer = phase.durationMs
    move(`Phase -> ${phase.state} for ${phase.durationMs}ms`)
  }

  private currentPhase (): MovementPhase {
    return this.phases[this.phaseIndex % this.phases.length]
  }

  /**
   * Advance the state machine by one tick. Called every tickMs while in game.
   * Returns the move_player fields to send for this tick, or null when the bot
   * should not send movement for this tick.
   */
  tick (): MovementFields | null {
    if (!this.enabled) {
      this.state = 'IDLE'
      return null
    }

    // A walk request takes priority over the demo loop.
    if (this.walkTarget) return this.tickWalk()

    // A free-standing jump (from `!bot lompat`) must still advance while the
    // bot is otherwise idle, otherwise the arc would freeze mid-air.
    if (this.jumpBaseY !== null && this.state === 'IDLE') {
      const before = this.position.y
      this.stepJumpArc()
      if (this.position.y !== before || this.jumpBaseY !== null) {
        this.tickCounter += 1n
        return this.fields()
      }
    }

    if (this.state === 'IDLE') return null

    // Decrement the current phase's timer.
    this.phaseTimer -= this.tickMs

    // A paused phase simply waits (no movement sent).
    const phase = this.currentPhase()
    if (phase.state === 'PAUSED') {
      if (this.phaseTimer <= 0) {
        this.phaseIndex += 1
        this.advancePhase()
      }
      return null
    }

    if (this.phaseTimer <= 0) {
      this.phaseIndex += 1
      this.advancePhase()
      if (this.currentPhase().state === 'PAUSED') return null
    }

    // Apply state-specific behaviour.
    switch (this.state) {
      case 'WALKING':
        this.moveForward()
        break
      case 'TURNING':
        this.turn(6)
        break
      case 'JUMPING':
        this.stepJumpArc()
        this.moveForward(0.3)
        break
      default:
        return null
    }

    this.tickCounter += 1n
    return this.fields()
  }

  /** One tick of walking toward `walkTarget`. */
  private tickWalk (): MovementFields | null {
    const target = this.walkTarget
    if (!target) return null

    // Time limit: a stuck bot must not walk forever. Wall-clock is the primary
    // guard; the tick cap covers the case where the timer is unreliable (or, in
    // tests, where many ticks pass instantly).
    const maxTicks = Math.ceil(this.opts.walkTimeoutMs / Math.max(1, this.tickMs)) + 50
    if (Date.now() - this.walkStartedAt > this.opts.walkTimeoutMs || this.walkTicks > maxTicks) {
      move('Walk timed out; stopping')
      this.walkTarget = null
      this.state = 'IDLE'
      return null
    }

    const dx = target.x - this.position.x
    const dz = target.z - this.position.z
    const dist = Math.hypot(dx, dz)

    // Close enough? Snap to the target and finish. The threshold is a bit
    // wider than one step because the walk is blocked by the simulator (and by
    // the real server) at block boundaries: insisting on the exact point left
    // the bot oscillating in front of the last block until the timeout. It also
    // has to exceed the step, or a fast bot would jump straight over the target
    // and never register the arrival.
    if (dist <= Math.max(ARRIVE_RADIUS, this.step * 1.5)) {
      this.position.x = target.x
      this.position.z = target.z
      if (Number.isFinite(target.y)) this.position.y = target.y
      this.walkTarget = null
      this.state = 'IDLE'
      this.jumpBaseY = null
      this.detourActive = false
      move('Arrived at target')
      this.tickCounter += 1n
      return this.fields()
    }

    // Point the bot at the target (plus any temporary detour offset).
    const baseYaw = (Math.atan2(-dx, dz) * 180) / Math.PI

    if (this.detourTicksLeft > 0) this.detourTicksLeft -= 1

    // Look ahead before stepping. If the way forward is blocked, pick a heading
    // that is actually walkable instead of walking into the wall first. This is
    // what makes the bot slide around trees, fences and walls smoothly.
    this.applyLookAhead(baseYaw, this.walkTarget)

    // A planned route wins over the straight line. Otherwise fall back to the
    // old offset-based probe.
    this.yaw = this.detourActive
      ? normalizeYaw(this.detourYaw)
      : normalizeYaw(baseYaw + this.detourYaw)
    this.headYaw = this.yaw

    this.stepJumpArc()
    if (this.jumpBaseY === null) this.moveForward()
    else this.moveForward(0.9)

    this.walkTicks += 1

    // ---- stuck detection -------------------------------------------------
    // If the bot is not actually getting closer, it is pushing against
    // something. Turn to a side heading for a bit, then try again. This is the
    // cheap stand-in for pathfinding.
    const moved = Math.hypot(this.position.x - this.lastProgress.x, this.position.z - this.lastProgress.z)
    if (moved < this.step * 0.5) {
      this.stuckTicks += 1
    } else {
      this.stuckTicks = 0
      this.lastProgress = { x: this.position.x, z: this.position.z }
    }

    if (this.stuckTicks >= 3 && this.detourTicksLeft === 0) {
      // Pushing and going nowhere means something solid is in the way. Teach the
      // world view about it so the planner routes around it instead of the bot
      // repeatedly bumping the same wall. This is the only obstacle source that
      // works on servers which never send block data.
      const view = this.world
      if (view) {
        const rad = (this.yaw * Math.PI) / 180
        view.markBlocked(
          this.position.x - Math.sin(rad) * 0.9,
          this.position.y,
          this.position.z + Math.cos(rad) * 0.9,
        )
        view.setCenter(this.position)
        // A new obstacle invalidates the current plan.
        this.detourActive = false
        this.replanTicks = 0
      }

      // Alternate sides so the bot does not lock into one blocked direction.
      this.detourYaw = this.detourYaw === 0 ? 55 : -this.detourYaw
      this.detourTicksLeft = 8
      this.stuckTicks = 0
      // Hop: clears a one-block step in front of the bot.
      if (this.jumpBaseY === null) {
        this.jumpBaseY = this.position.y
        this.jumpRising = true
      }
      move('Obstacle detected; detouring')
    } else if (this.stuckTicks >= 12) {
      move('Stuck; giving up on this target')
      this.walkTarget = null
      this.state = 'IDLE'
      this.jumpBaseY = null
      return null
    }

    this.tickCounter += 1n
    return this.fields()
  }

  /**
   * Decide whether to walk straight or steer around something.
   *
   * Without world data this does nothing and the caller falls back to the
   * bump-and-turn behaviour. With data it:
   *   1. checks the block directly ahead,
   *   2. steps up a one-block ledge automatically (very common: paths, farms),
   *   3. otherwise asks `findDetour` for a heading with a clear corridor.
   */
  private applyLookAhead (baseYaw: number, goal: Position | null): void {
    const view = this.world
    if (!view || !view.ready) return

    view.setCenter(this.position)
    const feetY = Math.floor(this.position.y)

    // The cell just behind the bot is free by definition: it was standing there.
    // Recording this keeps the learned map honest, so a stale "blocked" mark
    // cannot trap the bot after it has already walked past.
    view.markFree(this.position.x, this.position.y, this.position.z)

    // Re-plan periodically rather than when the straight line happens to be
    // blocked. Planning only on blockage left the bot on a stale route once it
    // had sidestepped, which is why it used to slide along long walls.
    this.replanTicks -= 1
    if (this.replanTicks <= 0 || this.detourActive) {
      this.replanTicks = 4
      const plan = goal
        ? findDetour(view, this.position, baseYaw, this.preferRight, goal)
        : undefined
      if (plan !== undefined) {
        this.detourYaw = plan
        this.detourActive = true
      } else {
        this.detourActive = false
      }
    }

    // If the planned heading is gone (route finished), steer for the goal again.
    if (this.detourActive) {
      let offset = this.detourYaw - baseYaw
      while (offset > 180) offset -= 360
      while (offset < -180) offset += 360
      // Practically straight at the target: stop detouring and walk normally.
      if (Math.abs(offset) < 8) {
        this.detourActive = false
      } else {
        return
      }
    }
    const rad = (baseYaw * Math.PI) / 180
    const fx = this.position.x - Math.sin(rad) * 0.9
    const fz = this.position.z + Math.cos(rad) * 0.9
    const bx = Math.floor(fx)
    const bz = Math.floor(fz)

    const aheadFeet = view.isSolidAt(bx, feetY, bz)
    const aheadHead = view.isSolidAt(bx, feetY + 1, bz)
    const aheadAbove = view.isSolidAt(bx, feetY + 2, bz)

    // Unknown blocks: trust the old behaviour rather than inventing a wall.
    if (aheadFeet === undefined || aheadHead === undefined) return

    // Clear path (with floor or a short drop): walk straight.
    if (aheadFeet === false && aheadHead === false) return

    // One-block ledge: step up onto it, which is what a player would do.
    if (aheadFeet === true && aheadHead === false && aheadAbove === false) {
      const ledgeTop = view.isSolidAt(bx, feetY + 1, bz)
      if (ledgeTop === false) {
        this.jumpBaseY = this.position.y
        this.jumpRising = true
        debug('Step-up onto a one-block ledge')
        return
      }
    }

    // Headroom is blocked or the ledge is too tall: route around it now.
    if (goal) {
      const plan = findDetour(view, this.position, baseYaw, this.preferRight, goal)
      if (plan !== undefined) {
        // Absolute heading: baseYaw shifts every tick, so storing an offset
        // made the route rotate with the bot (it circled instead of walking).
        this.detourYaw = plan
        this.detourActive = true
        this.replanTicks = 4
        debug(`Obstacle ahead: following heading ${plan.toFixed(0)}°`)
        return
      }
    }

    // No usable route: fall back to the old bump-and-hop probe.
    this.detourActive = false
    this.detourYaw = this.preferRight ? 55 : -55
    this.detourTicksLeft = 8
    this.preferRight = !this.preferRight
    debug('Obstacle ahead: no route found, probing')
  }

  /**
   * Advance a jump arc by one tick, if one is active. The old implementation
   * only ever added to `y`, so every jump lifted the bot another 0.4 blocks
   * permanently and it drifted into the sky. This rises to a peak and comes
   * back down to the ground it started from.
   */
  private stepJumpArc (): void {
    if (this.jumpBaseY === null) return
    if (this.jumpRising) {
      this.position.y += JUMP_STEP
      if (this.position.y >= this.jumpBaseY + JUMP_HEIGHT) {
        this.position.y = this.jumpBaseY + JUMP_HEIGHT
        this.jumpRising = false
      }
    } else {
      this.position.y -= JUMP_STEP
      if (this.position.y <= this.jumpBaseY) {
        this.position.y = this.jumpBaseY
        this.jumpBaseY = null
        this.jumpRising = true
      }
    }
  }

  private moveForward (scale = 1): void {
    const radians = (this.yaw * Math.PI) / 180
    const dx = -Math.sin(radians) * this.step * scale
    const dz = Math.cos(radians) * this.step * scale
    this.position.x += dx
    this.position.z += dz
  }

  private fields (): MovementFields {
    return {
      tick: this.tickCounter,
      position: { ...this.position },
      yaw: this.yaw,
      pitch: this.pitch,
      headYaw: this.headYaw,
    }
  }

  getPosition (): Position {
    return { ...this.position }
  }

  /** Current move tick counter, used by the idle heartbeat to keep ticks monotonic. */
  getTick (): bigint {
    return this.tickCounter
  }

  getYaw (): number {
    return this.yaw
  }

  getPitch (): number {
    return this.pitch
  }
}

function normalizeYaw (deg: number): number {
  let y = deg % 360
  if (y < 0) y += 360
  return y
}

/**
 * Sends a move_player packet to the server for the given fields.
 */
export function sendMovePacket (client: Client, f: MovementFields): void {
  client.queue('move_player', {
    runtime_id: Number(client.entityId),
    position: { x: f.position.x, y: f.position.y, z: f.position.z },
    pitch: f.pitch,
    yaw: f.yaw,
    head_yaw: f.headYaw,
    mode: 'normal',
    on_ground: f.position.y % 1 === 0,
    ridden_runtime_id: 0,
    teleport: null,
    tick: f.tick,
  })
}
