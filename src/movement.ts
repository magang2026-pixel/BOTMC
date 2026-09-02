import type { Client } from 'bedrock-protocol'

import { move, debug } from './logger'
import type { BotState, Position, MovementPhase } from './types'

export interface MovementFields {
  tick: bigint
  position: Position
  yaw: number
  pitch: number
  headYaw: number
}

export interface MovementOptions {
  tickMs: number
}

/**
 * Deterministic TEST movement state machine.
 *
 * States: IDLE, WALKING, TURNING, JUMPING, PAUSED.
 * The bot performs gentle, regular movement purely to verify that movement
 * packets are accepted and world interaction works. It does NOT try to mimic
 * a human or hide the fact that it is a bot.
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

  private readonly phases: MovementPhase[] = [
    { state: 'WALKING', durationMs: 3000 },
    { state: 'TURNING', durationMs: 700 },
    { state: 'WALKING', durationMs: 2000 },
    { state: 'JUMPING', durationMs: 600 },
    { state: 'TURNING', durationMs: 700 },
    { state: 'PAUSED', durationMs: 1500 },
    { state: 'WALKING', durationMs: 2500 },
  ]

  constructor(options: MovementOptions) {
    this.tickMs = options.tickMs
  }

  /** Mark movement as allowed to start (after spawn). */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      debug('Movement enabled')
      if (this.isAutomotive()) this.start()
    } else {
      this.stop()
      this.state = 'IDLE'
    }
  }

  private isAutomotive(): boolean {
    return this.state === 'WALKING' || this.state === 'TURNING' || this.state === 'JUMPING'
  }

  /** Start the deterministic movement sequence from IDLE. */
  start(): void {
    if (!this.enabled) return
    if (this.state !== 'IDLE') return
    this.phaseIndex = 0
    this.phaseTimer = 0
    this.advancePhase()
    move('Movement started')
  }

  /** Force a single jump regardless of current state. */
  jump(): void {
    if (!this.enabled) return
    for (let i = 0; i < 3; i += 1) this.position.y += 0.2
    move(`Jump performed at y=${this.position.y.toFixed(2)}`)
  }

  /** Force movement into IDLE (state machine halts). */
  stop(): void {
    if (this.state === 'IDLE') return
    this.state = 'IDLE'
    this.phaseIndex = 0
    this.phaseTimer = 0
    move('Movement stopped')
  }

  /** Set a specific position and look direction (called on server start_game). */
  sync(position: Position, yaw: number, pitch: number): void {
    this.position = position
    this.yaw = yaw
    this.pitch = pitch
    this.headYaw = yaw
  }

  /** Turn in place by a relative angle (degrees). */
  turn(deltaDeg: number): void {
    this.yaw = this.yaw + deltaDeg
    this.headYaw = this.yaw
    if (this.yaw >= 360) this.yaw -= 360
    if (this.yaw < 0) this.yaw += 360
  }

  private advancePhase(): void {
    const phase = this.phases[this.phaseIndex % this.phases.length]
    this.state = phase.state
    this.phaseTimer = phase.durationMs
    move(`Phase -> ${phase.state} for ${phase.durationMs}ms`)
  }

  private currentPhase(): MovementPhase {
    return this.phases[this.phaseIndex % this.phases.length]
  }

  /**
   * Advance the state machine by one tick. Called every tickMs while in game.
   * Returns the move_player fields to send for this tick, or null when the bot
   * should not send movement for this tick.
   */
  tick(): MovementFields | null {
    if (!this.enabled) {
      this.state = 'IDLE'
      return null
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
        this.position.y += 0.4
        this.moveForward(0.3)
        break
      default:
        return null
    }

    this.tickCounter += 1n
    return this.fields()
  }

  private moveForward(scale = 1): void {
    const radians = (this.yaw * Math.PI) / 180
    const dx = -Math.sin(radians) * 0.1 * scale
    const dz = Math.cos(radians) * 0.1 * scale
    this.position.x += dx
    this.position.z += dz
  }

  private fields(): MovementFields {
    return {
      tick: this.tickCounter,
      position: { ...this.position },
      yaw: this.yaw,
      pitch: this.pitch,
      headYaw: this.headYaw,
    }
  }

  getPosition(): Position {
    return { ...this.position }
  }

  getYaw(): number {
    return this.yaw
  }

  getPitch(): number {
    return this.pitch
  }
}

/**
 * Sends a move_player packet to the server for the given fields.
 */
export function sendMovePacket(client: Client, f: MovementFields): void {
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
