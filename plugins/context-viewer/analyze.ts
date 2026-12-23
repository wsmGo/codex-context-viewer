import { createHash } from 'node:crypto'

// 这里只保留数字、固定分组和短标识。日志正文、命令、路径及加密字段不进入面板。
type Maybe = number | null
type Usage = { input: Maybe; output: Maybe; cached: Maybe; reasoning: Maybe }
type RequestRow = Usage & { index: number; at: number; used: number; delta: Maybe; turn: number }
type Limit = { minutes: number; percent: number; reset: Maybe; at: number }
type Day = { date: string; input: Maybe; output: Maybe; cached: Maybe; requests: number }
type Compaction = { at: number; before: Maybe; after: Maybe }

function count(value: unknown): Maybe {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function usage(raw: any): Usage {
  return {
    input: count(raw?.input_tokens),
    output: count(raw?.output_tokens),
    cached: count(raw?.cached_input_tokens),
    reasoning: count(raw?.reasoning_output_tokens),
  }
}

function identifier(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^[\w][\w.:-]{0,79}$/.test(raw)) return null
  if (/^(?:sk-|gh[pousr]_|github_pat_|xox\w-|AKIA|eyJ)|[a-z\d]{32}/i.test(raw)) return null
  return raw
}

function estimate(text: string): number {
  // 无词表的近似值，中文和代码按 UTF-8 字节数加权。
  return Math.ceil(Buffer.byteLength(text) / 3.5)
}

function visible(content: any): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
}

function accumulate(map: Map<string, number>, name: string, tokens: number) {
  map.set(name, (map.get(name) ?? 0) + tokens)
}

// 最大余数法保证分项之和与已知总量严格一致，避免小项四舍五入后合计偏差。
function allocate(entries: [string, number][], total: number) {
  const sum = entries.reduce((s, [, n]) => s + n, 0)
  if (!sum) return []
  const values = entries.map(([, n]) => (n * total) / sum)
  const rows = entries.map(([name], i) => ({ name, tokens: Math.floor(values[i]) }))
  const remainder = total - rows.reduce((s, entry) => s + entry.tokens, 0)
  const order = values.map((v, i) => ({ i, tail: v % 1 })).sort((a, b) => b.tail - a.tail)
  for (const { i } of order.slice(0, remainder)) rows[i].tokens++
  return rows.sort((a, b) => b.tokens - a.tokens)
}

class Breakdown {
  weights = { conversation: 0, tools: 0, instructions: 0, agents: 0, skills: 0, other: 0 }
  skills = new Map<string, number>()
  agents = new Map<string, number>()
  repeatedRules = 0
  private ruleSignatures = new Set<string>()
  duplicates = 0
  largeTools = 0

  addRules(text: string) {
    // 只在内存中比较已加载规则，不为重复检测保留原文。
    const signature = createHash('sha256').update(text.trim()).digest('hex')
    if (this.ruleSignatures.has(signature)) this.repeatedRules++
    this.ruleSignatures.add(signature)
    let start = 0
    let name = 'AGENTS.md'
    const addSection = (end: number) => {
      const size = estimate(text.slice(start, end))
      this.weights.agents += size
      accumulate(this.agents, name, size)
      start = end
    }

    // 代码围栏里的示例标题仍属于原段，不能把示例正文当成规则名称。
    let fence = ''
    for (const line of text.matchAll(/^(?: {0,3}(```+|~~~+).*|##(?=[ \t]|$)(.*))/gm)) {
      if (line[1]) {
        if (!fence) fence = line[1]
        else if (line[1].startsWith(fence) && line[0].trim() === line[1]) fence = ''
        continue
      }
      if (fence) continue
      addSection(line.index)
      const title = line[2]
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .trimEnd()
        .replace(/(?:^|[ \t])#+$/, '')
        .replace(/!?\[([^\[\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~|`|\*)(.+?)\1/g, '$2')
        .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2')
        .trim()
      name = title ? Array.from(title).slice(0, 40).join('').trimEnd() : 'AGENTS.md'
    }
    addSection(text.length)
  }

  addCatalog(text: string) {
    this.weights.skills += estimate(text)
    // 增量更新会再次列出同名技能，不代表它重复安装。
    const isUpdate = /^\s*## Host skills update\s*$/m.test(text)
    const current = new Set<string>()
    for (const line of text.split('\n')) {
      if (!line.includes('(file:')) continue
      const entry = /^\s*-\s+([\w.:-]{1,80}):\s/.exec(line)
      const name = identifier(entry?.[1])
      if (!name) continue
      if (isUpdate ? current.has(name) : this.skills.has(name)) this.duplicates++
      current.add(name)
      accumulate(this.skills, name, estimate(line))
    }
  }

  add(item: any) {
    if (!item || typeof item.type !== 'string') return
    if (item.type === 'message' || item.type === 'agent_message') {
      const text = visible(item.content)
      const isInstruction = ['developer', 'system', 'user'].includes(item.role)
      if (isInstruction && /^\s*# AGENTS\.md instructions\b/i.test(text)) {
        this.addRules(text)
      } else if (
        isInstruction &&
        (/^\s*<skills_instructions>/.test(text) ||
          (item.role === 'developer' && /### Available skills/i.test(text) && text.includes('(file:')))
      ) {
        this.addCatalog(text)
      } else if (
        item.role === 'developer' ||
        item.role === 'system' ||
        text.startsWith('<environment_context>')
      ) {
        this.weights.instructions += estimate(text)
      } else {
        this.weights.conversation += estimate(text)
      }
    } else if (item.type.endsWith('_call_output')) {
      const size = estimate(visible(item.output))
      this.weights.tools += size
      if (size > 4000) this.largeTools++
    } else if (item.type.endsWith('_call')) {
      this.weights.tools += estimate(visible(item.arguments ?? item.input))
    } else if (item.type === 'additional_tools' && Array.isArray(item.tools)) {
      this.weights.tools += estimate(JSON.stringify(item.tools))
    }
  }

  calibrated(used: Maybe) {
    const weights = { ...this.weights }
    const estimated = Object.values(weights).reduce((sum, n) => sum + n, 0)
    weights.other = Math.max(0, (used ?? 0) - estimated)
    const parts = allocate(Object.entries(weights), used ?? 0).map(({ name, tokens }) => ({
      key: name,
      tokens,
    }))
    const part = (key: string) => parts.find((row) => row.key === key)?.tokens ?? 0
    // 技能目录中的说明和分隔符不归给某个技能。
    const lines = [...this.skills.values()].reduce((sum, n) => sum + n, 0)
    const budget = Math.round(part('skills') * Math.min(1, lines / (weights.skills || 1)))
    return {
      parts,
      skills: allocate([...this.skills], budget),
      agents: allocate([...this.agents], part('agents')),
      duplicates: this.duplicates,
      repeatedRules: this.repeatedRules,
      largeTools: this.largeTools,
    }
  }
}

/** 按 JSONL 顺序消费记录。每个实例只对应一个会话。 */
export class Analyzer {
  private model: string | null = null
  private window: Maybe = null
  private at: Maybe = null
  private used: Maybe = null
  private total = usage(null)
  private limits: Limit[] = []
  private requests: RequestRow[] = []
  private compactions: Compaction[] = []
  private turn = 0
  private turnId: string | null = null
  private base = 0
  private active = new Breakdown()
  private committed = this.active.calibrated(null)
  private previousUsage = ''
  private lastSentAt: Maybe = null
  private ttfbMs: Maybe = null
  private durationMs: Maybe = null
  private running = false
  private days = new Map<string, Day>()

  add(record: any): void {
    const p = record?.payload
    if (!p || typeof p !== 'object') return
    const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN
    if (record.type === 'session_meta') {
      const base = estimate(visible(p.base_instructions?.text ?? p.base_instructions))
      this.active.weights.instructions += base - this.base
      this.base = base
    } else if (record.type === 'response_item') {
      this.active.add(p)
    } else if (
      record.type === 'turn_context' ||
      (record.type === 'event_msg' && p.type === 'task_started')
    ) {
      const id = typeof p.turn_id === 'string' && p.turn_id.length <= 80 ? p.turn_id : null
      if ((id && id !== this.turnId) || (!id && p.type === 'task_started')) {
        this.turn++
        this.turnId = id
      }
      if (p.type === 'task_started') {
        this.running = true
        const trigger = p.turn_attribution?.turn_trigger
        const fromUser =
          !trigger || ['composer', 'edit_user_message', 'user', 'user_message'].includes(trigger)
        if (fromUser && (!p.root_turn_id || id === p.root_turn_id) && Number.isFinite(at))
          this.lastSentAt = at
      }
      this.model = identifier(p.model) ?? this.model
      this.window = count(p.model_context_window) || this.window
    } else if (record.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(p.type)) {
      if (p.turn_id && this.turnId && p.turn_id !== this.turnId) return
      this.running = false
      if (p.type === 'task_complete') {
        this.ttfbMs = count(p.time_to_first_token_ms)
        this.durationMs = count(p.duration_ms)
      }
    } else if (Number.isFinite(at)) {
      if (record.type === 'compacted' || (record.type === 'event_msg' && p.type === 'context_compacted')) {
        this.compact(at, p)
      } else if (record.type === 'token_usage_record') {
        this.model = identifier(p.model) ?? this.model
        this.track(at, p.usage, p.thread_token_usage)
      } else if (record.type === 'event_msg' && p.type === 'token_count') {
        this.window = count(p.info?.model_context_window) || this.window
        this.updateLimits(at, p.rate_limits)
        this.track(at, p.info?.last_token_usage, p.info?.total_token_usage)
      }
    }
  }

  private updateLimits(at: number, rates: any) {
    // 独立模型的额度可能用另一组同名时间窗，不覆盖主账户的快照。
    if (!rates || (rates.limit_id && rates.limit_id !== 'codex')) return
    const limits: Limit[] = []
    for (const window of [rates.primary, rates.secondary]) {
      const minutes = count(window?.window_minutes)
      const percent = window?.used_percent
      if (!minutes || !Number.isFinite(percent) || percent < 0 || percent > 100) continue
      const seconds = count(window.resets_at)
      const reset = seconds !== null && seconds < 8640000000000 ? seconds * 1000 : null
      limits.push({ minutes, percent, reset, at })
    }
    if (limits.length) this.limits = limits
  }

  private track(at: number, last: any, cumulative: any) {
    const used = count(last?.total_tokens)
    if (cumulative && (!last || used !== null)) this.total = usage(cumulative)
    if (used === null) return
    const next = usage(last)

    // 一次请求通常同时出现于 token_usage_record 与 token_count，额度刷新也可能重发旧用量。
    const signature = JSON.stringify([this.total.input, this.total.output, used, next.input, next.output])
    if (signature === this.previousUsage) return
    this.previousUsage = signature
    // 按请求完成时的本地日期累计，不使用跨轮累计值，保留超过 200 条明细之前的用量。
    const t = new Date(at)
    const date = [
      t.getFullYear(),
      String(t.getMonth() + 1).padStart(2, '0'),
      String(t.getDate()).padStart(2, '0'),
    ].join('-')
    const day = this.days.get(date) ?? { date, input: 0, output: 0, cached: 0, requests: 0 }
    // 未记录的字段不能按 0 计算，尤其是缓存命中率。
    for (const k of ['input', 'output', 'cached'] as const) {
      const value = next[k],
        previous = day[k]
      day[k] = value === null || previous === null ? null : previous + value
    }
    day.requests++
    this.days.set(date, day)
    const previous = this.requests.at(-1)
    this.requests.push({
      ...next,
      used,
      at,
      index: (previous?.index ?? 0) + 1,
      turn: this.turn || 1,
      delta: this.used === null ? null : used - this.used,
    })
    if (this.requests.length > 200) this.requests.shift()
    const compact = this.compactions.at(-1)
    if (compact && compact.after === null) compact.after = used
    this.at = at
    this.used = used
    this.committed = this.active.calibrated(used)
  }

  private compact(at: number, payload: any) {
    // 同一压缩可能同时写入 compacted 及 context_compacted。后者不应再次清空替换历史。
    const pending = this.compactions.at(-1)?.after === null
    if (!pending) this.compactions.push({ at, before: this.used, after: null })
    if (pending && !Array.isArray(payload.replacement_history)) return
    this.active = new Breakdown()
    this.active.weights.instructions = this.base
    if (Array.isArray(payload.replacement_history)) {
      for (const item of payload.replacement_history) this.active.add(item)
    } else {
      this.active.weights.conversation += estimate(visible(payload.message))
    }
  }

  snapshot() {
    return {
      model: this.model,
      ttfbMs: this.ttfbMs,
      durationMs: this.durationMs,
      active: this.running,
      lastSentAt: this.lastSentAt,
      days: Array.from(this.days.values(), (d) => ({ ...d })),
      incompleteUsage: Array.from(this.days.values()).some(
        (d) => d.input === null || d.output === null || d.cached === null,
      ),
      at: this.at,
      window: this.window,
      used: this.used,
      total: this.total,
      limits: this.limits,
      ...this.committed,
      requests: this.requests.slice(),
      compactions: this.compactions.map((row) => ({ ...row })),
    }
  }
}
