/**
 * Thin client for the local 9router gateway (OpenAI-compatible).
 *
 * Kept deliberately small: one function, one timeout, one history buffer.
 * The bot runs on a 1.6 GB box, so nothing here allocates more than it must.
 */

export interface LlmReply {
  ok: boolean
  text: string
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface LlmOptions {
  baseUrl: string
  apiKey: string
  models: string[]
  timeoutMs: number
  maxHistory: number
  systemPrompt: string
}

/** Circular buffer of recent turns, capped by maxHistory messages. */
export class LlmClient {
  private history: ChatMessage[] = []
  private modelIndex = 0
  private readonly opts: LlmOptions

  constructor (opts: LlmOptions) {
    this.opts = opts
  }

  get models (): string[] {
    return this.opts.models
  }

  currentModel (): string {
    return this.opts.models[this.modelIndex] ?? this.opts.models[0] ?? 'China'
  }

  /** Advance to the next configured model. Returns the new current model. */
  nextModel (): string {
    if (this.opts.models.length > 1) {
      this.modelIndex = (this.modelIndex + 1) % this.opts.models.length
    }
    return this.currentModel()
  }

  /** Select a model by index (0-based). Ignored when out of range. */
  setModel (index: number): void {
    if (index >= 0 && index < this.opts.models.length) {
      this.modelIndex = index
    }
  }

  /** Drop conversation memory (used on reconnect and by !bot reset). */
  clear (): void {
    this.history.length = 0
  }

  /**
   * Send one user turn and return the assistant reply. Tries the current model
   * first, then falls back through the remaining models on failure.
   */
  async ask (userText: string): Promise<LlmReply> {
    if (!this.opts.apiKey) {
      return { ok: false, text: 'API key belum diisi (LLM_API_KEY di .env).' }
    }

    const messages = [
      { role: 'system', content: this.opts.systemPrompt },
      ...this.history,
      { role: 'user', content: userText }
    ]

    const count = this.opts.models.length
    let lastError = 'tidak ada model yang menjawab'
    // Remember which model the caller started on, so a full lap of failures
    // leaves the selection where it was instead of drifting every request.
    const startedAt = this.modelIndex

    for (let attempt = 0; attempt < count; attempt++) {
      const model = this.currentModel()
      try {
        const reply = await this.request(model, messages)
        if (reply) {
          this.pushHistory(userText, reply)
          return { ok: true, text: reply }
        }
        lastError = `${model}: balasan kosong`
      } catch (e) {
        lastError = `${model}: ${(e as Error).message}`
      }
      if (count > 1) this.nextModel()
    }

    this.modelIndex = startedAt
    return { ok: false, text: `Gagal menghubungi model (${lastError}).` }
  }

  private pushHistory (userText: string, reply: string): void {
    this.history.push({ role: 'user', content: userText })
    this.history.push({ role: 'assistant', content: reply })
    const cap = Math.max(2, this.opts.maxHistory)
    while (this.history.length > cap) this.history.shift()
  }

  private async request (
    model: string,
    messages: Array<{ role: string, content: string }>
  ): Promise<string | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs)
    try {
      const res = await fetch(`${this.opts.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.opts.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.7
        }),
        signal: controller.signal
      })

      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`HTTP ${res.status} ${body.slice(0, 120)}`)
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string }, finish_reason?: string }>
      }
      const choice = data.choices?.[0]
      const text = choice?.message?.content?.trim()
      if (text && text.length > 0) return text

      // No max_tokens is sent, so the provider decides the length. A truly
      // empty `content` still means the request failed for our purposes: fall
      // through to the next model rather than sending a blank chat line.
      return null
    } finally {
      clearTimeout(timer)
    }
  }
}
