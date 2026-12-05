import { createClient, Client } from 'bedrock-protocol'
import * as dns from 'dns/promises'

import { getConfig } from './config'
import { info, warn, error, connect, disconnect, debug } from './logger'
import { MovementController, sendMovePacket } from './movement'
import { WorldView } from './world'
import { getBlockHashTable } from './blockdata'
import { ChatController, cleanName } from './chat'
import { LlmClient } from './llm'
import { PlayerTracker } from './players'
import { IdleHeartbeat } from './heartbeat'
import { loadSkin } from './skin'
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
  private readonly movement: MovementController
  private readonly chat: ChatController
  private state: BotState = 'IDLE'

  private reconnectAttempt = 0
  private reconnectTimer: NodeJS.Timeout | null = null
  private quitRequested = false
  private movementTimer: NodeJS.Timeout | null = null
  private autoMove: boolean
  private movementActive = false
  /** Decoded blocks near the bot, so it can walk around obstacles. */
  private world!: WorldView
  /** True while a `!bot datang` / `!bot pulang` walk is in progress. */
  private wasWalking = false

  private lastPosition: Position = { x: 0, y: 0, z: 0 }
  private lastYaw = 0
  private lastPitch = 0

  private readonly llm: LlmClient
  private llmBusy = false
  private lastLlmAt = 0

  private readonly players = new PlayerTracker()
  private readonly greetingSentTo = new Map<string, number>()
  private readonly heartbeat: IdleHeartbeat
  private readonly startedAt = Date.now()
  /** Where the bot spawned; `!bot pulang` walks back here. */
  private homeAnchor: Position | null = null

  constructor(callbacks: BotCallbacks) {
    const cfg = getConfig()
    this.callbacks = callbacks
    this.movement = new MovementController({
      tickMs: cfg.tickMs,
      maxBlocks: cfg.walkMaxBlocks,
      walkTimeoutMs: cfg.walkTimeoutMs,
      maxFromSpawn: cfg.walkMaxFromSpawn,
      speed: cfg.walkSpeedBps,
    })
    // Window of decoded blocks around the bot, used to steer around obstacles.
    this.world = new WorldView(12)
    // Chunk palettes carry block-state hashes on this server, so the hash table
    // is needed to turn them into names the walker understands.
    this.world.setHashTable(getBlockHashTable())
    this.movement.setWorldView(this.world)
    this.chat = new ChatController(
      { minIntervalMs: 2000 },
      {
        onServerMessage: (s, m) => this.callbacks.onServerMessage(s, m),
        onBotCommand: (cmd, args, source) => this.handleRemoteCommand(cmd, args, source),
      }
    )
    this.llm = new LlmClient({
      baseUrl: cfg.llmBaseUrl,
      apiKey: cfg.llmApiKey,
      models: cfg.llmModels,
      timeoutMs: cfg.llmTimeoutMs,
      maxHistory: cfg.llmMaxHistory,
      systemPrompt:
        'Kamu adalah AI buatan Xych yang dipasang sebagai bot di Minecraft. ' +
        'Kalau ditanya siapa kamu atau buatan siapa, jawab bahwa kamu AI buatan Xych. ' +
        'Jawab bahasa Indonesia santai, singkat, maksimal 2 kalimat. ' +
        'JANGAN pernah menyebutkan nama server, alamat/IP, port, atau hostname apa pun. ' +
        'Kalau ditanya soal itu, cukup bilang kamu tidak boleh membagikan detail server. ' +
        'Kamu bot uji, bukan manusia.',
    })
    this.autoMove = cfg.autoMove
    this.movement.setEnabled(cfg.autoMove)

    this.heartbeat = new IdleHeartbeat({
      minutes: cfg.idleHeartbeatMinutes,
      blocks: cfg.idleHeartbeatBlocks,
      // The anti-idle nudge must oscillate around wherever the bot currently
      // stands, not around the spawn point. Otherwise a bot parked at an AFK
      // farm gets yanked back to spawn every few minutes.
      send: (pos, tickOffset) => {
        const client = this.client
        if (!client) return
        // Keep the local position in sync so the next nudge starts from here
        // and `!bot pos` reports the truth.
        this.movement.sync(pos, this.lastYaw, this.lastPitch)
        this.lastPosition = { x: pos.x, y: pos.y, z: pos.z }
        sendMovePacket(client, {
          tick: this.movement.getTick() + BigInt(tickOffset),
          position: pos,
          yaw: this.lastYaw,
          pitch: this.lastPitch,
          headYaw: this.lastYaw,
        })
      },
    })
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
      const skin = cfg.skinFile ? loadSkin(cfg.skinFile, cfg.skinArmSize, cfg.skinCapeFile) : null
      if (cfg.skinFile && !skin) {
        warn(`Skin "${cfg.skinFile}" tidak bisa dipakai (harus PNG RGBA 64x64 atau 64x32). Memakai skin default.`)
      } else if (skin) {
        info(`Memakai skin ${skin.SkinImageWidth}x${skin.SkinImageHeight} dari ${cfg.skinFile}`)
      }

      // The signalling origin is normally derived from host+port. Some networks
      // (reverse proxies / port maps) expose /v1/join on a different port than
      // the game port, so let it be overridden explicitly.
      const signallingUrl = process.env.NETHERNET_SIGNALLING_URL || undefined

      client = createClient({
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        offline: cfg.offline,
        viewDistance: getConfig().viewDistance,
        transport: 'nethernet',
        nethernet: {
          signalling: 'http',
          serverKey: process.env.NETHERNET_SERVER_KEY,
          ...(signallingUrl ? { url: signallingUrl } : {}),
        },
        ...(skin ? { skinData: skin } : {}),
      } as any)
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

    client.on('kick', (packet: { reason?: string, message?: string, filtered_message?: string }) => {
      // The disconnect packet carries the machine-readable `reason` alongside a
      // (usually empty) display message. Logging only `message` left every kick
      // looking like "no reason", which hid a server_id_conflict for a while.
      const reason = packet?.reason ?? 'unknown'
      const message = packet?.message || packet?.filtered_message || ''
      warn(`Kicked by server: reason=${reason}${message ? ` message=${message}` : ''}`)
    })

    client.on('join', () => {
      connect(`Handshake complete for ${getConfig().username}`)
      this.setState('PAUSED')
    })

    client.on('start_game', (data) => {
      this.captureSpawn(data as SpawnGameData)
      // The block palette maps runtime ids to names. Without it, decoded chunk
      // indices cannot be turned into block names, so the bot would walk blind.
      const palette = (data as { block_palette?: Array<{ name?: string, runtime_id?: number }> }).block_palette
      if (Array.isArray(palette) && palette.length > 0) {
        this.world.setRuntimePalette(palette)
        info(`Palet blok diterima: ${palette.length} entri`)
      }
    })

    client.on('player_list', (packet) => {
      const joined = this.players.applyPacket(packet as never)
      for (const name of joined) this.maybeGreetPlayer(name)
    })

    // Block data: chunks on spawn, then individual changes. Feeding these into
    // the world view is what lets the bot walk *around* trees and walls instead
    // of bumping into them.
    client.on('level_chunk', (packet: { x?: number, z?: number, payload?: Buffer | Uint8Array, sub_chunk_count?: number }) => {
      if (typeof packet?.x !== 'number' || typeof packet?.z !== 'number') return
      if (!packet.payload) return
      this.world.ingestLevelChunk(packet.x, packet.z, packet.payload, packet.sub_chunk_count)
    })

    client.on('update_block', (packet: { position?: { x?: number, y?: number, z?: number }, block_runtime_id?: number }) => {
      const p = packet?.position
      if (typeof p?.x !== 'number' || typeof p?.y !== 'number' || typeof p?.z !== 'number') return
      if (typeof packet.block_runtime_id !== 'number') return
      this.world.ingestBlockUpdate(p.x, p.y, p.z, packet.block_runtime_id)
    })

    client.on('spawn', () => {
      connect(`Logged in and spawned into the world as ${getConfig().username}`)
      this.reconnectAttempt = 0
      this.chat.attach(client)
      this.setState('IDLE')
      // A fresh spawn means a fresh world: drop stale blocks from last session.
      this.world.clear()
      // Movement must be *armed* as soon as the bot is in game, even when
      // AUTO_MOVE=false. Otherwise `!bot datang` / `!bot pulang` / `!bot lompat`
      // are rejected with "bot belum siap". The demo loop that wanders on its
      // own is still gated separately by `movementActive`.
      this.movement.setEnabled(true)
      if (this.autoMove) {
        this.startMovementLoop()
      }
      if (getConfig().greeting) this.sendGreeting()
      // Anti-idle: remember spawn point and start nudging periodically.
      this.heartbeat.setAnchor(this.getPosition())
      this.heartbeat.start()
      // Remember the spawn point so walk requests can be leashed to it.
      this.movement.setSpawnAnchor(this.getPosition())
      this.homeAnchor = this.getPosition()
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
      if (!this.movementActive) return
      const client = this.client
      if (!client) return
      const fields = this.movement.tick()
      if (fields) {
        sendMovePacket(client, fields)
        // Keep the anchor where the bot actually is, so anti-idle nudges
        // oscillate around the farm instead of the spawn point.
        this.heartbeat.setAnchor(fields.position)
      }
      // Arrived (or gave up): go quiet again so the bot just AFKs here.
      if (this.wasWalking && !this.movement.isWalking) {
        this.wasWalking = false
        this.movementActive = false
        this.setState('IDLE')
        this.heartbeat.setAnchor(this.getPosition())
        this.heartbeat.setPaused(false)
        if (this.client) {
          const p = this.getPosition()
          info(`Bot berhenti di x=${p.x.toFixed(1)} y=${p.y.toFixed(1)} z=${p.z.toFixed(1)} — AFK di sini.`)
        }
      }
    }, cfg.tickMs)
  }

  private greeted = false
  private sendGreeting(): void {
    if (this.greeted) return
    this.greeted = true
    // Greeting must never name the server or expose anything about it.
    this.say(
      `[TEST BOT] Halo, aku ${getConfig().username}, AI buatan Xych yang dipasang sebagai bot uji. Ketik "!bot help" untuk daftar perintah.`
    )
  }

  /**
   * Greet a player who just joined. At most once per player per 10 minutes so a
   * flapping connection cannot turn into chat spam.
   */
  private maybeGreetPlayer (name: string): void {
    const cfg = getConfig()
    if (!cfg.greetPlayers) return
    if (!name || name.toLowerCase() === cfg.username.toLowerCase()) return

    const now = Date.now()
    const last = this.greetingSentTo.get(name.toLowerCase()) ?? 0
    if (now - last < 10 * 60_000) return
    this.greetingSentTo.set(name.toLowerCase(), now)

    // Keep the map from growing forever on a busy server.
    if (this.greetingSentTo.size > 200) {
      const oldest = [...this.greetingSentTo.entries()].sort((a, b) => a[1] - b[1])[0]
      if (oldest) this.greetingSentTo.delete(oldest[0])
    }

    this.reply(`Halo ${name}, aku AI buatan Xych. Ketik "!bot help" kalau butuh bantuan.`)
  }

  /** In-game clock derived from the browser-free local time of the host. */
  private gameClock (): string {
    const d = new Date()
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    const hour = d.getHours()
    const part = hour < 11 ? 'pagi' : hour < 15 ? 'siang' : hour < 18 ? 'sore' : 'malam'
    return `${hh}:${mm} (${part})`
  }

  private uptimeText (): string {
    const ms = Date.now() - this.startedAt
    const mins = Math.floor(ms / 60_000)
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return h > 0 ? `${h} jam ${m} menit` : `${m} menit`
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
    this.movementActive = true
    this.heartbeat.setPaused(true)
    this.movement.setEnabled(true)
    this.movement.start()
    this.setState('WALKING')
  }

  stop(): void {
    this.movementActive = false
    this.heartbeat.setPaused(false)
    this.heartbeat.setAnchor(this.getPosition())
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

  private handleRemoteCommand (cmd: string, argsIn: string[], sourceIn: string): void {
    const c = (cmd ?? '').toLowerCase()
    const args = argsIn
    // Clean once here so every reply, log and permission check downstream sees
    // the plain name instead of "Cihuyy010§r".
    const source = cleanName(sourceIn)

    switch (c) {
      case 'help':
      case 'bantuan':
        this.sendHelp(args[0])
        return
      case 'siapa':
      case 'who':
        this.reply(this.playersText())
        return
      case 'jam':
      case 'time':
        this.reply(`[TEST BOT] Waktu: ${this.gameClock()}`)
        return
      case 'halo':
      case 'hi':
      case 'sapa': {
        const target = args.join(' ').trim()
        if (target.length === 0) {
          this.reply('[TEST BOT] Pemakaian: !bot halo <nama>')
          return
        }
        this.reply(`Halo ${target}, aku AI buatan Xych. Ketik "!bot help" kalau butuh bantuan.`)
        return
      }
      case 'tanya':
      case 'ask':
        void this.handleAsk(args.join(' ').trim(), source)
        return
      case 'reset':
        this.llm.clear()
        this.reply(`[TEST BOT] Memori percakapan dihapus (${source}).`)
        return
      case 'model':
        this.handleModelCommand(args)
        return
    }

    if (!this.isAllowed(source)) {
      this.reply(`[TEST BOT] Maaf ${source}, perintah kontrol dibatasi untuk operator.`)
      return
    }

    switch (c) {
      case 'status': {
        const p = this.getPosition()
        this.reply(
          `[TEST BOT] state=${this.state} pos=(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) ` +
            `model=${this.llm.currentModel()} reconnect=${this.reconnectAttempt}`
        )
        break
      }
      case 'uptime':
        this.reply(`[TEST BOT] Online selama ${this.uptimeText()} • pemain: ${this.players.count()}`)
        break
      case 'ping':
        this.reply(`[TEST BOT] pong (${source})`)
        break
      case 'pos':
      case 'posisi': {
        const p = this.getPosition()
        this.reply(`[TEST BOT] Aku di x=${p.x.toFixed(1)} y=${p.y.toFixed(1)} z=${p.z.toFixed(1)}`)
        break
      }
      // Lets the operator confirm what the bot actually knows about the ground
      // around it, and where that knowledge came from. On this server the
      // answer is "learned by bumping into things", because the server never
      // sends block data — worth seeing at a glance when walking goes wrong.
      case 'blok':
      case 'peta': {
        if (!this.world.ready) {
          this.reply('[TEST BOT] Belum ada data blok. Jalan sedikit dulu supaya aku bisa mengenali sekitar.')
          break
        }
        const p = this.getPosition()
        const bx = Math.floor(p.x)
        const by = Math.floor(p.y)
        const bz = Math.floor(p.z)
        const floor = this.world.isSolidAt(bx, by - 1, bz)
        this.reply(
          `[TEST BOT] ${this.world.size} sel dikenal (${this.world.blockedCount} penghalang) | lantai di bawah: ${
            floor === true ? 'ada' : floor === false ? 'kosong' : 'belum tahu'
          }`
        )
        break
      }
      case 'datang':
      case 'ke': {
        const nums = args.map((a) => Number(a.replace(',', '.')))
        if (nums.length < 3 || nums.slice(0, 3).some((n) => !Number.isFinite(n))) {
          this.reply('[TEST BOT] Pemakaian: !bot datang <x> <y> <z>')
          break
        }
        this.walkTo(nums[0], nums[1], nums[2])
        break
      }
      case 'pulang':
      case 'home':
        this.walkHome()
        break
      case 'lompat':
      case 'jump':
        this.movement.setEnabled(true)
        this.movement.jump()
        this.reply('[TEST BOT] Lompat.')
        break
      case 'stop':
        this.stop()
        this.reply('[TEST BOT] Berhenti bergerak.')
        break
      case 'move':
        this.move()
        this.reply('[TEST BOT] Mulai bergerak.')
        break
      default:
        this.reply('Perintah tidak dikenal. Ketik "!bot help".')
        break
    }
  }

  /**
   * Help is shown as short, grouped pages instead of one long line. Minecraft
   * chat is narrow, so a single 130-character line wrapped into an unreadable
   * block. Lines are queued because `say()` is rate limited: firing them all at
   * once would silently drop all but the first.
   */
  private sendHelp (page?: string): void {
    const pages: Record<string, string[]> = {
      '1': [
        '[TEST BOT] Perintah 1/3 - Info',
        '!bot status | siapa | jam',
        '!bot uptime | ping | pos',
      ],
      '2': [
        '[TEST BOT] Perintah 2/3 - Gerak',
        '!bot move | stop | lompat',
        '!bot datang <x> <y> <z>',
        '!bot pulang',
      ],
      '3': [
        '[TEST BOT] Perintah 3/3 - Obrolan & AI',
        '!bot halo <nama> | tanya <tanya>',
        '!bot reset | model | model next',
        'Ketik: !bot help 2',
      ],
    }

    const key = page && pages[page] ? page : null
    if (key) {
      this.queueLines(pages[key])
      return
    }

    // No page: show the whole thing, grouped, with a short gap between pages.
    const all = [...pages['1'], '', ...pages['2'], '', ...pages['3']]
    this.queueLines(all)
  }

  /** Send several chat lines spaced out so the rate limiter never eats them. */
  private queueLines (lines: string[]): void {
    let i = 0
    const next = (): void => {
      if (i >= lines.length) return
      const line = lines[i]
      if (line.length === 0) {
        i += 1
        setTimeout(next, 200)
        return
      }
      // Only advance the index when the send actually went through, so a
      // rate-limited line is retried instead of being silently dropped.
      if (this.say(line)) {
        i += 1
        setTimeout(next, 2200)
      } else {
        setTimeout(next, 500)
      }
    }
    setTimeout(next, 0)
  }

  /** Walking helpers exposed to the command handler. */
  private walkTo (x: number, y: number, z: number): void {
    const res = this.movement.walkTo({ x, y, z })
    if (res.ok) {
      this.movement.setEnabled(true)
      this.movementActive = true
      this.wasWalking = true
      this.startMovementLoop()
      this.heartbeat.setPaused(true)
      this.reply('[TEST BOT] Jalan ke target...')
      return
    }
    this.reply(`[TEST BOT] Tidak bisa: ${res.reason}`)
  }

  private walkHome (): void {
    const home = this.homeAnchor
    if (!home) {
      this.reply('[TEST BOT] Titik awal belum tercatat.')
      return
    }
    const p = this.getPosition()
    const dist = Math.hypot(home.x - p.x, home.z - p.z)
    if (dist < 0.5) {
      this.reply('[TEST BOT] Sudah di titik awal.')
      return
    }
    const res = this.movement.walkTo(home)
    if (res.ok) {
      this.movement.setEnabled(true)
      this.movementActive = true
      this.wasWalking = true
      this.startMovementLoop()
      this.heartbeat.setPaused(true)
      this.reply(`[TEST BOT] Pulang, ${dist.toFixed(0)} blok lagi.`)
    } else {
      this.reply(`[TEST BOT] Tidak bisa pulang: ${res.reason}`)
    }
  }

  /** Send a chat line, ignoring the rate limiter failures silently. */
  private reply(text: string): void {
    if (!this.say(text)) {
      debug(`Reply dropped (rate-limited or offline): ${text}`)
    }
  }

  /**
   * Operator check. When LLM_ALLOWED_USERS is empty every player may use the
   * bot; otherwise only the listed names (case-insensitive) may.
   */
  private isAllowed (source: string): boolean {
    const allowed = getConfig().llmAllowedUsers
    if (allowed.length === 0) return true
    // Strip formatting codes again here: this check must never depend on the
    // caller having cleaned the name already.
    const s = cleanName(source).toLowerCase()
    return allowed.some((u) => cleanName(u).toLowerCase() === s)
  }

  private playersText (): string {
    const list = this.players.list()
    if (list.length === 0) return '[TEST BOT] Tidak ada data pemain online.'
    const shown = list.slice(0, 20).join(', ')
    const extra = list.length > 20 ? `, dan ${list.length - 20} lainnya` : ''
    return `Pemain online (${list.length}): ${shown}${extra}`
  }

  /**
   * Short snapshot of the current situation, used to make AI answers relevant
   * without ever exposing the server address, world name or other players'
   * chat.
   */
  private gameContext (): string {
    const p = this.getPosition()
    const names = this.players.list().slice(0, 10)
    return [
      'Keadaan saat ini (jangan sebutkan alamat server):',
      `- Waktu: ${this.gameClock()}`,
      `- Pemain online: ${this.players.count()}${names.length ? ` (${names.join(', ')})` : ''}`,
      `- Posisi bot: x=${p.x.toFixed(1)}, y=${p.y.toFixed(1)}, z=${p.z.toFixed(1)}`,
      `- Bot sedang: ${this.state}`,
      `- Bot online selama: ${this.uptimeText()}`,
    ].join('\n')
  }

  private handleModelCommand (args: string[]): void {
    const list = this.llm.models
    const arg = (args[0] ?? '').toLowerCase()

    if (arg === '' || arg === 'list') {
      const names = list.map((m, i) => `${i + 1}=${m}`).join(', ')
      this.reply(`[TEST BOT] model aktif: ${this.llm.currentModel()} | tersedia: ${names}`)
      return
    }
    if (arg === 'next') {
      this.reply(`[TEST BOT] model diganti ke ${this.llm.nextModel()}`)
      return
    }
    const n = Number(arg)
    if (Number.isInteger(n) && n >= 1 && n <= list.length) {
      this.llm.setModel(n - 1)
      this.reply(`[TEST BOT] model diganti ke ${this.llm.currentModel()}`)
      return
    }
    this.reply('[TEST BOT] Pemakaian: !bot model | !bot model next | !bot model <nomor>')
  }

  /**
   * Ask the local 9router model a question and answer in game chat.
   * Guarded by a cooldown and a single in-flight request so a slow provider
   * can never pile up work (or memory) on this small box.
   */
  /**
   * Remove anything that identifies the server (host, IP, port, hostname)
   * from text that is about to be sent to in-game chat. The AI is instructed
   * not to reveal these, but an instruction is not a guarantee, so the output
   * is filtered regardless of what the model produced.
   */
  private scrubServerDetails (text: string): string {
    const cfg = getConfig()
    const host = cfg.host.toLowerCase()
    let out = text

    // Full hostname and the port: always identifying, always removed.
    for (const needle of [host, String(cfg.port)]) {
      if (!needle) continue
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out = out.replace(new RegExp(escaped, 'gi'), '[disembunyikan]')
    }

    const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

    // The bare hostname label (the part before the first dot) only counts as a
    // leak when the sentence is actually about connecting, otherwise talking
    // about the owner by name would be censored too.
    const firstLabel = host.split('.')[0]
    if (firstLabel.length >= 4) {
      out = out.replace(
        new RegExp(`\\b(?:host|hostname|ip|alamat|server|connect|konek|join|masuk|port|domain)\\b[^.!?]*?\\b${escape(firstLabel)}\\b`, 'gi'),
        (m) => m.replace(new RegExp(`\\b${escape(firstLabel)}\\b`, 'i'), '[disembunyikan]')
      )
    }

    // IPv4 addresses (optionally with a port) and host:port pairs.
    out = out.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[disembunyikan]')

    // Any other domain-looking token (e.g. another server's address).
    out = out.replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+){1,}\.(?:me|net|com|org|io|id|xyz|pro|gg|dev|co|uk|info|biz|online|site|fun|world|club|top|vip|asia|tech|store|app)(?::\d+)?\b/gi, '[disembunyikan]')

    // If scrubbing gutted the answer, say so plainly instead of sending junk.
    if (out.split('[disembunyikan]').join('').trim().length < 3) {
      return 'Itu detail server, aku tidak boleh membagikannya.'
    }
    return out
  }

  private async handleAsk (question: string, source: string): Promise<void> {
    if (question.length === 0) {
      this.reply('[TEST BOT] Pemakaian: !bot tanya <pertanyaan>')
      return
    }
    if (this.llmBusy) {
      this.reply('[TEST BOT] Masih memproses pertanyaan sebelumnya, tunggu sebentar.')
      return
    }
    const cfg = getConfig()
    const now = Date.now()
    if (now - this.lastLlmAt < cfg.llmCooldownMs) {
      const wait = Math.ceil((cfg.llmCooldownMs - (now - this.lastLlmAt)) / 1000)
      this.reply(`[TEST BOT] Terlalu cepat, coba lagi dalam ${wait} detik.`)
      return
    }

    this.lastLlmAt = now
    this.llmBusy = true
    warn(`[LLM] ${source}: ${question.slice(0, 120)}`)
    try {
      // Feature #6: give the model the current situation so answers are about
      // *this* session instead of generic Minecraft advice.
      const prompt = cfg.aiGameContext ? `${this.gameContext()}\n\nPertanyaan dari ${source}: ${question}` : question
      const result = await this.llm.ask(prompt)
      // The system prompt already forbids it, but a model can still leak the
      // host/port it was told about elsewhere. Scrub before it reaches chat:
      // this must not depend on the model behaving.
      const safe = this.scrubServerDetails(result.text)
      const text = safe.length > 240 ? `${safe.slice(0, 237)}...` : safe
      warn(`[LLM] reply: ${text.slice(0, 120)}`)
      this.reply(`[${source}] ${text}`)
    } catch (e) {
      error(`[LLM] gagal: ${(e as Error).message}`)
      this.reply(`[TEST BOT] Maaf ${source}, model sedang tidak bisa dihubungi.`)
    } finally {
      this.llmBusy = false
    }
  }

  statusExtra(): Record<string, unknown> {    const cfg = getConfig()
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
