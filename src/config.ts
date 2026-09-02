import * as path from 'path'
import * as dotenv from 'dotenv'
import { z } from 'zod'

import { setLogLevel, debug } from './logger'

// Load .env from the project root (two levels up from src/ in dev, dist/ in prod).
dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true })

const envSchema = z.object({
  BEDROCK_HOST: z.string().min(1, 'BEDROCK_HOST is required').default('127.0.0.1'),
  BEDROCK_PORT: z.coerce.number().int().min(1).max(65535).default(19132),
  BOT_USERNAME: z.string().min(1).default('EverpeakTestBot'),
  BEDROCK_OFFLINE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  RECONNECT_BASE_DELAY_MS: z.coerce.number().int().min(0).default(2000),
  RECONNECT_MAX_DELAY_MS: z.coerce.number().int().min(0).default(30000),
  RECONNECT_MAX_ATTEMPTS: z.coerce.number().int().min(-1).default(10),

  AUTO_MOVE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  TICK_MS: z.coerce.number().int().min(20).max(5000).default(100),

  LOG_LEVEL: z.string().default('INFO'),
})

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

  logLevel: string
}

let cached: Config | null = null

/**
 * Validates environment variables and returns a typed config.
 * Throws a descriptive ZodError on invalid configuration.
 */
export function loadConfig(): Config {
  if (cached) return cached

  const parsed = envSchema.safeParse(process.env)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n')
    throw new Error(
      `Invalid environment configuration. Fix the following:\n${issues}\n` +
        `Refer to .env.example for supported variables.`
    )
  }

  const e = parsed.data
  const cfg: Config = {
    host: e.BEDROCK_HOST,
    port: e.BEDROCK_PORT,
    username: e.BOT_USERNAME,
    offline: e.BEDROCK_OFFLINE,
    reconnectBaseDelayMs: e.RECONNECT_BASE_DELAY_MS,
    reconnectMaxDelayMs: e.RECONNECT_MAX_DELAY_MS,
    reconnectMaxAttempts: e.RECONNECT_MAX_ATTEMPTS,
    autoMove: e.AUTO_MOVE,
    tickMs: e.TICK_MS,
    logLevel: e.LOG_LEVEL,
  }

  if (cfg.reconnectMaxDelayMs < cfg.reconnectBaseDelayMs) {
    throw new Error(
      `RECONNECT_MAX_DELAY_MS (${cfg.reconnectMaxDelayMs}) must be >= RECONNECT_BASE_DELAY_MS (${cfg.reconnectBaseDelayMs}).`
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
