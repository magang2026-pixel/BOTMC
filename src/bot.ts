import { createClient, Client } from 'bedrock-protocol'
import * as dns from 'dns/promises'

import { getConfig } from './config'
import { info, warn, error, connect, disconnect } from './logger'
import { MovementController, sendMovePacket } from './movement'
import { ChatController } from './chat'
import type { BotState, Position } from './types'

interface ClientOptionsLoose {
  version?: string
  protocolVersion?: number
}

export interface BotCallbacks {
  onStateChange: (state: BotState) => void
  onStatus: (extra: Record<string, unknown>) => void
  onServerMessage: (source: string, message: string) => void
}

interface SpawnGameData {
  position?: Position
  rotation?: { x: number; y: number; z: number }
}

/**
 * Orchestrates the connection to a Bedrock test server: DNS resolve, connect,
 * handshake, join, spawn, movement, chat, and auto-reconnect with exponential
 * backoff. Clearly identifies itself as a test bot.
 */
export class Bot {
  private client: Client | null = null
  private readonly callbacks: BotCallbacks
  private readonly movement = new MovementController({ tickMs: 100 })
  private readonly chat: ChatController
  private state: BotState = 'IDLE'

  private reconnectAttempt = 0
  private reconnectTimer: NodeJS.Timeout | null = null
  private quitRequested = false
  private movementTimer: NodeJS.Timeout | null = null
  private autoMove: boolean

  private lastPosition: Position = { x: 0, y: 0, z: 0 }
  private lastYaw = 0
  private lastPitch = 0

  constructor(callbacks: BotCallbacks) {
    const cfg = getConfig()
    this.callbacks = callbacks
    this.chat = new ChatController(
      { minIntervalMs: 2000 },
      {
        onServerMessage: (s, m) => this.callbacks.onServerMessage(s, m),
        onBotCommand: (cmd, args) => this.handleRemoteCommand(cmd, args),
      }
    )
    this.autoMove = cfg.autoMove
    this.movement.setEnabled(cfg.autoMove)
  }

  private setState(s: BotState): void {
    if (this.state === s) return
    this.state = s
    this.callbacks.onStateChange(s)
  }

  getState(): BotState {
    return this.state
  }

  getClient(): Client | null {
    return this.client
  }

  getPosition(): Position {
    return this.movement.getPosition()
  }

  getVersion(): string | null {
    return ((this.client as unknown as { options?: ClientOptionsLoose } | null)?.options)?.version ?? null
  }

  getProtocol(): number | null {
    return ((this.client as unknown as { options?: ClientOptionsLoose } | null)?.options)?.protocolVersion ?? null
  }

  getHost(): string {
    return getConfig().host
  }

  getPort(): number {
    return getConfig().port
  }

  getUsername(): string {
    return getConfig().username
  }

  /**
   * Resolve the server hostname to an IP (verifies DNS works).
   */
  async resolveHost(host: string, port: number): Promise<string> {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host
    info(`Resolving ${host}...`)
    const { address } = await dns.lookup(host, { all: false })
    info(`Resolved ${host} -> ${address}:${port}`)
    return address
  }

  /**
   * Primary entry point: connect to the configured server.
   */
  async connect(): Promise<void> {
    const cfg = getConfig()
    this.quitRequested = false
    try {
      await this.resolveHost(cfg.host, cfg.port)
    } catch (e) {
      error(`DNS resolution failed for ${cfg.host}: ${(e as Error).message}`)
      throw e
    }
    this.openConnection()
  }

  private openConnection(): void {
    const cfg = getConfig()
    if (this.quitRequested) return

    this.setState('PAUSED')
    disconnect(`Attempting connection to ${cfg.host}:${cfg.port}`)

    let client: Client
    try {
      client = createClient({
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        offline: cfg.offline,
        viewDistance: 6,
      })
    } catch (e) {
      error(`Failed to create client: ${(e as Error).message}`)
      this.scheduleReconnect()
      return
    }

    this.client = client
    this.attachHandlers(client)
    // Movement requires the client to be ready; enable once in game.
    this.movement.setEnabled(false)
  }

  private attachHandlers(client: Client): void {
    client.on('error', (err) => {
      if (this.quitRequested) return
      error(`Connection error: ${err?.message ?? err}`)
      if (this.state !== 'DISCONNECTED') this.handleDisconnect()
    })

    client.on('kick', (packet) => {
      warn(`Kicked by server: ${packet?.message ?? 'no reason'}`)
    })

    client.on('join', () => {
      connect(`Handshake complete for ${getConfig().username}`)
      this.setState('PAUSED')
    })

    client.on('start_game', (data) => {
      this.captureSpawn(data as SpawnGameData)
    })

    client.on('spawn', () => {
      connect(`Logged in and spawned into the world as ${getConfig().username}`)
      this.reconnectAttempt = 0
      this.chat.attach(client)
      this.setState('IDLE')
      if (this.autoMove) this.movement.setEnabled(true)
      this.startMovementLoop()
      this.sendGreeting()
    })

    client.on('close', () => {
      disconnect('Connection closed')
      this.handleDisconnect()
    })
  }

  private captureSpawn(data: SpawnGameData): void {
    if (data?.position) {
      this.lastPosition = { x: data.position.x, y: data.position.y, z: data.position.z }
    }
    const r = data?.rotation
    if (r) {
      this.lastPitch = r.x ?? 0
      this.lastYaw = r.y ?? 0
    }
    this.movement.sync(this.lastPosition, this.lastYaw, this.lastPitch)
  }

  private startMovementLoop(): void {
    if (this.movementTimer) clearInterval(this.movementTimer)
    const cfg = getConfig()
    this.movementTimer = setInterval(() => {
      const client = this.client
      if (!client) return
      const fields = this.movement.tick()
      if (fields) sendMovePacket(client, fields)
    }, cfg.tickMs)
  }

  private sendGreeting(): void {
    this.say(
      `[TEST BOT] Hello from a clearly-identified Minecraft Bedrock test bot (${getConfig().username}). Running protocol tests on this server.`
    )
  }

  private handleDisconnect(): void {
    if (this.quitRequested) return
    this.scheduleReconnect()
  }

  private computeBackoff(attempt: number): number {
    const cfg = getConfig()
    const base = cfg.reconnectBaseDelayMs
    const max = cfg.reconnectMaxDelayMs
    const delay = Math.min(max, base * Math.pow(2, attempt))
    // Deterministic delay for testability (no random jitter).
    return delay
  }

  private scheduleReconnect(): void {
    if (this.quitRequested) return
    this.setState('DISCONNECTED')

    const cfg = getConfig()
    this.clearMovementLoop()
    this.chat.detach()

    if (cfg.reconnectMaxAttempts >= 0 && this.reconnectAttempt >= cfg.reconnectMaxAttempts) {
      error(`Reached maximum reconnect attempts (${cfg.reconnectMaxAttempts}). Giving up.`)
      this.setState('DISCONNECTED')
      return
    }

    this.setState('RECONNECTING')
    const delay = this.computeBackoff(this.reconnectAttempt)
    this.reconnectAttempt += 1
    disconnect(
      `Reconnecting in ${delay}ms (attempt ${this.reconnectAttempt}${cfg.reconnectMaxAttempts >= 0 ? `/${cfg.reconnectMaxAttempts}` : ''})`
    )

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.quitRequested) return
      this.openConnection()
    }, delay)
  }

  private clearMovementLoop(): void {
    if (this.movementTimer) {
      clearInterval(this.movementTimer)
      this.movementTimer = null
    }
  }

  /**
   * Manual reconnect (console command or remote command).
   */
  reconnect(): void {
    if (this.quitRequested) return
    if (this.client) {
      try {
        this.client.close('Manual reconnect')
      } catch {
        /* ignore */
      }
    }
    this.reconnectAttempt = 0
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.openConnection()
  }

  /**
   * Start movement manually.
   */
  move(): void {
    this.movement.setEnabled(true)
    this.movement.start()
    this.setState('WALKING')
  }

  stop(): void {
    this.movement.stop()
    this.setState('IDLE')
  }

  jump(): void {
    this.movement.setEnabled(true)
    this.movement.jump()
    if (this.state === 'IDLE') this.setState('JUMPING')
  }

  look(deltaDeg = 30): void {
    this.movement.turn(deltaDeg)
  }

  say(message: string): boolean {
    return this.chat.say(message)
  }

  private handleRemoteCommand(cmd: string, args: string[]): void {
    void args
    switch (cmd) {
      case 'status':
        this.callbacks.onStatus(this.statusExtra())
        break
      case 'stop':
        this.stop()
        break
      case 'move':
        this.move()
        break
      default:
        break
    }
  }

  statusExtra(): Record<string, unknown> {
    const cfg = getConfig()
    return {
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      offline: cfg.offline,
      version: this.getVersion(),
      protocol: this.getProtocol(),
      position: this.getPosition(),
      reconnectAttempt: this.reconnectAttempt,
      reconnectMax: cfg.reconnectMaxAttempts,
    }
  }

  /**
   * Gracefully disconnect and stop the bot.
   */
  shutdown(reason = 'Shutting down'): void {
    this.quitRequested = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.clearMovementLoop()
    this.movement.stop()
    if (this.client) {
      try {
        this.client.close(reason)
      } catch {
        /* ignore */
      }
      this.client = null
    }
    this.setState('DISCONNECTED')
    disconnect('Bot shutdown complete')
  }

  isQuitRequested(): boolean {
    return this.quitRequested
  }
}
