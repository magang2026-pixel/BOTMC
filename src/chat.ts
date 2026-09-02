import type { Client } from 'bedrock-protocol'

import { info, warn, debug } from './logger'

export interface ChatHook {
  onServerMessage: (source: string, message: string) => void
  onBotCommand: (command: string, args: string[]) => void
}

export interface ChatOptions {
  minIntervalMs: number
}

export interface ServerTextPacket {
  type?: string
  message?: string
  source_name?: string
  needs_translation?: boolean
  xuid?: string
  platform_chat_id?: string
  filtered_message?: string
  parameters?: string[]
}

/**
 * Handles chat: receives server messages, sends rate-limited messages, and
 * recognises the documented test commands:
 *   !bot status
 *   !bot stop
 *   !bot move
 * The bot only responds to these explicit commands.
 */
export class ChatController {
  private client: Client | null = null
  private hooks: ChatHook
  private minIntervalMs: number
  private lastSent = 0

  constructor(options: ChatOptions, hooks: ChatHook) {
    this.minIntervalMs = options.minIntervalMs
    this.hooks = hooks
  }

  attach(client: Client): void {
    this.client = client
    client.on('text', (packet: ServerTextPacket) => this.handleText(packet))
  }

  detach(): void {
    this.client = null
  }

  private handleText(packet: ServerTextPacket): void {
    const type = packet.type ?? 'raw'
    const source = packet.source_name ?? ''
    const message = packet.message ?? ''

    if (type === 'chat' && source && message) {
      this.hooks.onServerMessage(source, message)

      if (message.startsWith('!bot ')) {
        const [cmd, ...args] = message.slice(5).trim().split(/\s+/)
        debug(`Received bot command "${cmd}" from ${source}`)
        this.hooks.onBotCommand(cmd, args)
      }
    } else if (type === 'system' && message) {
      info(`[System] ${message}`)
    }
  }

  /**
   * Sends a message to server chat, rate-limited to minIntervalMs between sends.
   * Returns true if sent, false if rate-limited.
   */
  say(message: string): boolean {
    if (!this.client) return false
    const now = Date.now()
    if (now - this.lastSent < this.minIntervalMs) {
      warn(`Chat rate-limited; ignoring "${message}"`)
      return false
    }
    this.lastSent = now
    this.client.queue('text', {
      needs_translation: false,
      category: 'message_only',
      type: 'chat',
      source_name: '',
      message,
      xuid: '',
      platform_chat_id: '',
      has_filtered_message: false,
      filtered_message: undefined,
    })
    return true
  }
}
