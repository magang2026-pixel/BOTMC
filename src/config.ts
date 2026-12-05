import * as path from 'path'
import * as dotenv from 'dotenv'

import { setLogLevel, debug } from './logger'

// Load .env from the project root (two levels up from src/ in dev, dist/ in prod).
dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true })

export interface Config {
  host: string
  port: number
  username: string
  offline: boolean

  reconnectBaseDelayMs: number
  reconnectMaxDelayMs: number
  reconnectMaxAttempts: number

  autoMove: boolean
  tickMs: number
  greeting: boolean
  viewDistance: number

  llmBaseUrl: string
  llmApiKey: string
  llmModels: string[]
  llmTimeoutMs: number
  llmMaxHistory: number
  llmAllowedUsers: string[]
  llmCooldownMs: number

  greetPlayers: boolean
  idleHeartbeatMinutes: number
  idleHeartbeatBlocks: number

  walkMaxBlocks: number
  walkTimeoutMs: number
  walkMaxFromSpawn: number
  walkSpeedBps: number
  aiGameContext: boolean

  skinFile: string
  skinArmSize: 'wide' | 'slim'
  skinCapeFile: string

  logLevel: string
}

let cached: Config | null = null

const issues: string[] = []

function raw (key: string): string | undefined {
  const v = process.env[key]
  return v === undefined || v === '' ? undefined : v
}

function str (key: string, fallback?: string): string {
  const v = raw(key)
  if (v !== undefined) return v
  if (fallback !== undefined) return fallback
  issues.push(`  - ${key}: wajib diisi`)
  return ''
}

function int (key: string, fallback: number, min: number, max: number): number {
  const v = raw(key)
  if (v === undefined) return fallback
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) {
    issues.push(`  - ${key}: harus bilangan bulat ${min}..${max}, dapat "${v}"`)
    return fallback
  }
  return n
}

function num (key: string, fallback: number, min: number, max: number): number {
  const v = raw(key)
  if (v === undefined) return fallback
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) {
    issues.push(`  - ${key}: harus angka ${min}..${max}, dapat "${v}"`)
    return fallback
  }
  return n
}

function bool (key: string, fallback: boolean): boolean {
  const v = raw(key)
  if (v === undefined) return fallback
  if (v === 'true') return true
  if (v === 'false') return false
  issues.push(`  - ${key}: harus "true" atau "false", dapat "${v}"`)
  return fallback
}

function list (key: string): string[] {
  const v = raw(key)
  if (v === undefined) return []
  return v
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/**
 * Reads and validates environment variables. Throws one aggregated error that
 * lists every problem, so a bad .env is fixed in one pass instead of one
 * restart per mistake.
 *
 * Hand-rolled on purpose: this replaced zod purely to keep the bot's resident
 * memory down on a 1.6 GB box.
 */
export function loadConfig(): Config {
  if (cached) return cached
  issues.length = 0

  const cfg: Config = {
    host: str('BEDROCK_HOST', '127.0.0.1'),
    port: int('BEDROCK_PORT', 19132, 1, 65535),
    username: str('BOT_USERNAME', 'XychBot'),
    offline: bool('BEDROCK_OFFLINE', false),

    reconnectBaseDelayMs: int('RECONNECT_BASE_DELAY_MS', 5000, 0, Number.MAX_SAFE_INTEGER),
    reconnectMaxDelayMs: int('RECONNECT_MAX_DELAY_MS', 120000, 0, Number.MAX_SAFE_INTEGER),
    reconnectMaxAttempts: int('RECONNECT_MAX_ATTEMPTS', -1, -1, Number.MAX_SAFE_INTEGER),

    autoMove: bool('AUTO_MOVE', false),
    tickMs: int('TICK_MS', 1000, 20, 5000),
    greeting: bool('GREETING', true),
    viewDistance: int('VIEW_DISTANCE', 0, 0, 32),

    llmBaseUrl: str('LLM_BASE_URL', 'http://127.0.0.1:20128/v1'),
    llmApiKey: str('LLM_API_KEY', ''),
    llmModels: (() => {
      const m = list('LLM_MODELS')
      return m.length > 0 ? m : ['China']
    })(),
    llmTimeoutMs: int('LLM_TIMEOUT_MS', 15000, 1000, 120000),
    llmMaxHistory: int('LLM_MAX_HISTORY', 6, 0, 40),
    llmAllowedUsers: list('LLM_ALLOWED_USERS'),
    llmCooldownMs: int('LLM_COOLDOWN_MS', 3000, 0, 60000),

    greetPlayers: bool('GREET_PLAYERS', true),
    idleHeartbeatMinutes: int('IDLE_HEARTBEAT_MINUTES', 5, 0, 1440),
    idleHeartbeatBlocks: num('IDLE_HEARTBEAT_BLOCKS', 0.2, 0.05, 2),

    walkMaxBlocks: int('WALK_MAX_BLOCKS', 1000, 1, 30000000),
    walkTimeoutMs: int('WALK_TIMEOUT_MS', 60000, 5000, 86400000),
    walkMaxFromSpawn: int('WALK_MAX_FROM_SPAWN', 0, 0, 30000000),
    walkSpeedBps: num('WALK_SPEED_BPS', 0.8, 0.1, 20),
    aiGameContext: bool('AI_GAME_CONTEXT', true),

    skinFile: str('BOT_SKIN_FILE', ''),
    skinArmSize: raw('BOT_SKIN_ARM_SIZE') === 'slim' ? 'slim' : 'wide',
    skinCapeFile: str('BOT_SKIN_CAPE', ''),

    logLevel: str('LOG_LEVEL', 'WARN'),
  }

  if (cfg.port < 1 || cfg.port > 65535) {
    issues.push(`  - BEDROCK_PORT: harus 1..65535, dapat ${cfg.port}`)
  }
  if (cfg.reconnectMaxDelayMs < cfg.reconnectBaseDelayMs) {
    issues.push(
      `  - RECONNECT_MAX_DELAY_MS (${cfg.reconnectMaxDelayMs}) harus >= RECONNECT_BASE_DELAY_MS (${cfg.reconnectBaseDelayMs})`
    )
  }

  if (issues.length > 0) {
    throw new Error(
      `Konfigurasi .env tidak valid:\n${issues.join('\n')}\n` +
        `Lihat .env.example untuk daftar variabel yang didukung.`
    )
  }

  setLogLevel(cfg.logLevel)
  debug(`Loaded config for host=${cfg.host}:${cfg.port} offline=${cfg.offline}`)
  cached = cfg
  return cfg
}

export function getConfig(): Config {
  if (!cached) return loadConfig()
  return cached
}
