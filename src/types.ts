export type BotState =
  | 'IDLE'
  | 'WALKING'
  | 'TURNING'
  | 'JUMPING'
  | 'PAUSED'
  | 'DISCONNECTED'
  | 'RECONNECTING'

export interface Position {
  x: number
  y: number
  z: number
}

export interface MovementPhase {
  state: 'WALKING' | 'TURNING' | 'JUMPING' | 'PAUSED'
  durationMs: number
}

/** A single pending move-tick request sent to the server. */
export interface MoveTick {
  /** Sequenced input flags: bit 0 = forward, bit 1 = back, bit 2 = left, bit 3 = right, bit 4 = jump, bit 5 = sneak */
  flags: number
}
