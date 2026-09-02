import * as readline from 'readline'

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'CONNECT' | 'DISCONNECT' | 'MOVE'

const LEVEL_RANK: Record<string, number> = {
  DEBUG: 10,
  INFO: 20,
  MOVE: 20,
  CONNECT: 20,
  DISCONNECT: 20,
  WARN: 30,
  ERROR: 40,
}

let threshold = 20

export function setLogLevel(level: string): void {
  const r = LEVEL_RANK[level.toUpperCase()]
  if (r !== undefined) threshold = r
}

export function isEnabled(level: LogLevel): boolean {
  const r = LEVEL_RANK[level]
  return r !== undefined && r >= threshold
}

function timestamp(): string {
  return new Date().toISOString().replace('T', ' ').replace('Z', '')
}

/**
 * Logs a message to standard output with a tag. Only outputs if the level
 * is at or above the configured threshold. Never logs secrets.
 */
export function log(level: LogLevel, message: string): void {
  if (!LEVEL_RANK[level]) throw new Error(`Unknown log level: ${level}`)
  if (!isEnabled(level)) return
  const line = `[${level}] ${timestamp()} ${message}`
  if (process.stdout.isTTY) {
    // Clear the current input line so output does not corrupt it.
    process.stdout.write('\r\x1b[K' + line + '\n')
  } else {
    process.stdout.write(line + '\n')
  }
}

export const info = (msg: string): void => log('INFO', msg)
export const warn = (msg: string): void => log('WARN', msg)
export const error = (msg: string): void => log('ERROR', msg)
export const connect = (msg: string): void => log('CONNECT', msg)
export const disconnect = (msg: string): void => log('DISCONNECT', msg)
export const move = (msg: string): void => log('MOVE', msg)
export const debug = (msg: string): void => log('DEBUG', msg)

/**
 * Creates a readline interface on stdin/stdout. Every logged line clears the
 * input line and re-prints the prompt afterwards.
 */
export function createConsole(handler: (input: string) => void): readline.Interface {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  rl.setPrompt('> ')
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (trimmed.length > 0) handler(trimmed)
    rl.prompt()
  })
  rl.prompt()
  return rl
}
