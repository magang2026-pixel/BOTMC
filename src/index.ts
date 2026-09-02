import * as readline from 'readline'

import { loadConfig } from './config'
import { info, warn, error, disconnect, createConsole } from './logger'
import { Bot } from './bot'
import type { BotState } from './types'

const HELP = `
Commands:
  status         Show connection, server and bot state
  move           Start movement (state machine)
  stop           Stop movement (return to IDLE)
  look [deg]     Turn in place by degrees (default 30)
  jump           Perform a single jump
  say <message>  Send a message to server chat (rate-limited)
  reconnect      Force a reconnect now
  quit           Disconnect and exit
  help           Show this help
`.trim()

class App {
  private bot!: Bot
  private rl!: readline.Interface
  private currentState: BotState = 'IDLE'
  private online = false

  start(): void {
    let cfg
    try {
      cfg = loadConfig()
    } catch (e) {
      error((e as Error).message)
      process.exitCode = 1
      return
    }

    info('Minecraft Bedrock TEST BOT starting...')
    info(`Target: ${cfg.host}:${cfg.port} as "${cfg.username}" (offline=${cfg.offline})`)

    this.bot = new Bot({
      onStateChange: (s) => this.onStateChange(s),
      onStatus: (extra) => this.printStatus(extra),
      onServerMessage: (source, message) => this.onServerMessage(source, message),
    })

    this.rl = createConsole((line) => this.handleCommand(line))

    this.bot.connect().catch((e) => {
      error(`Initial connect failed: ${e?.message ?? e}`)
    })

    process.on('SIGINT', () => this.shutdown('SIGINT'))
    process.on('SIGTERM', () => this.shutdown('SIGTERM'))
  }

  private onStateChange(state: BotState): void {
    this.currentState = state
    this.online = state === 'IDLE' || state === 'WALKING' || state === 'TURNING' || state === 'JUMPING' || state === 'PAUSED'
    if (state === 'DISCONNECTED') disconnect('State -> DISCONNECTED')
  }

  private onServerMessage(source: string, message: string): void {
    info(`[Chat] <${source}> ${message}`)
  }

  private printStatus(extra: Record<string, unknown>): void {
    const connection = this.online ? 'CONNECTED' : this.currentState === 'RECONNECTING' ? 'RECONNECTING' : 'DISCONNECTED'
    const lines: string[] = []
    lines.push('----------------------------------------')
    lines.push(`Connection: ${connection}`)
    lines.push(`Host: ${extra['host']}`)
    lines.push(`Port: ${extra['port']}`)
    lines.push(`Username: ${extra['username']}`)
    lines.push(`Protocol: ${extra['protocol'] ?? 'n/a'}`)
    lines.push(`Position: ${this.formatPosition(extra['position'] as { x: number; y: number; z: number } | undefined)}`)
    lines.push(`State: ${this.currentState}`)
    lines.push(`Reconnect: attempt ${extra['reconnectAttempt']}/${extra['reconnectMax']}`)
    lines.push('----------------------------------------')
    for (const line of lines) info(line)
  }

  private formatPosition(p?: { x: number; y: number; z: number }): string {
    if (!p) return 'n/a'
    return `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`
  }

  private handleCommand(line: string): void {
    const [cmd, ...args] = line.split(/\s+/)
    switch (cmd) {
      case 'status':
        this.printStatus(this.bot.statusExtra())
        break
      case 'move':
        this.bot.move()
        info('Move command issued')
        break
      case 'stop':
        this.bot.stop()
        info('Stop command issued')
        break
      case 'look': {
        const deg = args.length > 0 ? Number(args[0]) : 30
        if (Number.isNaN(deg)) {
          warn('Usage: look [degrees]')
        } else {
          this.bot.look(deg)
          info(`Turned ${deg} degrees`)
        }
        break
      }
      case 'jump':
        this.bot.jump()
        info('Jump command issued')
        break
      case 'say':
        if (args.length === 0) {
          warn('Usage: say <message>')
          break
        }
        this.bot.say(args.join(' '))
        break
      case 'reconnect':
        info('Reconnect command issued')
        this.bot.reconnect()
        break
      case 'quit':
        this.shutdown('user quit')
        break
      case 'help':
        info(HELP)
        break
      default:
        warn(`Unknown command: ${cmd}. Type "help" for available commands.`)
    }
  }

  private shuttingDown = false

  private shutdown(reason: string): void {
    if (this.shuttingDown) return
    this.shuttingDown = true
    info(`Shutting down (${reason})...`)
    this.bot.shutdown('graceful shutdown')
    // Close readline on a new tick so an in-flight line event can finish
    // without triggering a "readline was closed" error.
    setImmediate(() => {
      try {
        this.rl.close()
      } catch {
        /* ignore: readline may already be closed */
      }
    })
    // Give the process a moment to flush and then force-exit cleanly.
    setTimeout(() => process.exit(0), 200)
  }
}

function main(): void {
  const app = new App()
  app.start()
}

process.on('unhandledRejection', (reason) => {
  error(`Unhandled promise rejection: ${(reason as Error)?.message ?? reason}`)
})
process.on('uncaughtException', (err) => {
  error(`Uncaught exception: ${err?.message ?? err}`)
})

if (require.main === module) {
  main()
}

export { App }
