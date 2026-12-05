import type { Client } from 'bedrock-protocol'

import { info, warn, debug } from './logger'

export interface ChatHook {
  onServerMessage: (source: string, message: string) => void
  onBotCommand: (command: string, args: string[], source: string) => void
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

/**
 * Removes Bedrock formatting codes (e.g. the "§r" suffix BDS adds to player
 * names) and trims whitespace.
 */
export function cleanName (raw: string): string {
  return String(raw ?? '').replace(/§./g, '').trim()
}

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
    // BDS appends formatting codes to player names (e.g. "Cihuyy010§r"). They
    // must be stripped before the name is compared against allowed users,
    // otherwise an operator looks like a stranger and is denied control
    // commands.
    const source = cleanName(packet.source_name ?? '')
    const message = packet.message ?? ''

    if (type === 'chat' && source && message) {
      this.hooks.onServerMessage(source, message)

      // Accept "!bot help" and tolerate "! bot help" from a slipped space.
      const match = /^!\s*bot\s+(.*)$/i.exec(message)
      if (match) {
        const [cmd, ...args] = match[1].trim().split(/\s+/)
        if (cmd) {
          debug(`Received bot command "${cmd}" from ${source}`)
          this.hooks.onBotCommand(cmd, args, source)
        }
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
    // 1.26.60 renamed the text packet fields; the full envelope (xuid,
    // platform_chat_id, has_filtered_message) must be present even when empty,
    // otherwise the server closes the connection without a reason.
    this.client.queue('text', {
      needs_translation: false,
      category: 'authored',
      type: 'chat',
      source_name: '',
      message,
      xuid: '',
      platform_chat_id: '',
      has_filtered_message: false,
    })
    return true
  }
}
