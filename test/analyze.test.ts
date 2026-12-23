import test from 'node:test'
import assert from 'node:assert/strict'
import { Analyzer } from '../plugins/context-viewer/analyze.ts'

const epoch = Date.UTC(2026, 1, 2)
const row = (type: string, payload: object, ms = 0) => ({
  type,
  payload,
  timestamp: new Date(epoch + ms).toISOString(),
})
const usage = (input: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
  cached_input_tokens: Math.floor(input / 2),
  reasoning_output_tokens: Math.floor(output / 2),
})
const count = (input: number, output = 0, ms = 0) =>
  row(
    'event_msg',
    {
      type: 'token_count',
      info: {
        last_token_usage: usage(input, output),
        total_token_usage: usage(input, output),
        model_context_window: 10000,
      },
    },
    ms,
  )
const message = (role: string, text: string) =>
  row('response_item', { type: 'message', role, content: [{ type: 'input_text', text }] })

test('不完整行与缺失数据不能伪造零值，零值统计本身有效', () => {
  const a = new Analyzer()
  for (const invalid of [
    null,
    {},
    { payload: 4 },
    row('event_msg', { type: 'token_count', info: null }),
    { ...count(100), timestamp: 'invalid' },
    count(-2),
    count(3.1),
  ])
    a.add(invalid)
  assert.equal(a.snapshot().at, null)
  assert.equal(a.snapshot().used, null)
  assert.deepEqual(a.snapshot().requests, [])
  assert.equal(a.snapshot().total.output, null)
  a.add(row('event_msg', { type: 'token_count', info: { total_token_usage: usage(70, 30) } }))
  assert.equal(a.snapshot().total.input, 70)
  assert.equal(a.snapshot().requests.length, 0)
  a.add(row('event_msg', { type: 'token_count', info: { last_token_usage: { total_tokens: 0 } } }))
  assert.equal(a.snapshot().used, 0)
  assert.equal(a.snapshot().requests[0].input, null)
  assert.equal(a.snapshot().requests[0].cached, null)
})

test('同一请求的两种日志与额度刷新合并，后来的工具结果归入下一次请求', () => {
  const a = new Analyzer()
  a.add(row('event_msg', { type: 'task_started', turn_id: 'first' }))
  a.add(row('turn_context', { model: 'gpt-test', turn_id: 'first' }))
  a.add(row('token_usage_record', { usage: usage(900, 100), thread_token_usage: usage(900, 100) }))
  a.add(
    row('response_item', {
      type: 'custom_tool_call_output',
      output: [{ type: 'input_text', text: 'X'.repeat(14001) }],
    }),
  )
  a.add(count(900, 100, 1))
  a.add(count(900, 100, 2))
  const first = a.snapshot()
  assert.equal(first.at, epoch)
  assert.equal(first.window, 10000)
  assert.equal(first.requests.length, 1)
  assert.equal(first.largeTools, 0)
  a.add(
    row(
      'token_usage_record',
      {
        usage: usage(900, 100),
        thread_token_usage: usage(1800, 200),
      },
      3,
    ),
  )
  a.add(row('turn_context', { turn_id: 'second' }))
  a.add(
    row(
      'token_usage_record',
      {
        usage: usage(4800, 200),
        thread_token_usage: usage(6600, 400),
      },
      4,
    ),
  )
  const next = a.snapshot()
  assert.equal(next.model, 'gpt-test')
  assert.deepEqual(
    next.requests.map((r) => [r.turn, r.delta]),
    [
      [1, null],
      [1, 0],
      [2, 4000],
    ],
  )
  assert.deepEqual(next.total, { input: 6600, output: 400, cached: 3300, reasoning: 200 })
  assert.equal(next.used, 5000)
  assert.equal(next.parts.find((p) => p.key === 'tools')?.tokens, 4001)
  assert.equal(next.largeTools, 1)
})

test('额度可独立刷新，按分钟识别窗口，忽略其他模型与越界数据', () => {
  const a = new Analyzer()
  const quota = (percent: number, id: string, ms = 0) =>
    row(
      'event_msg',
      {
        type: 'token_count',
        info: null,
        rate_limits: {
          limit_id: id,
          primary: { used_percent: percent, window_minutes: 300, resets_at: epoch / 1000 + 120 },
          secondary: { used_percent: 100, window_minutes: 10080 },
        },
      },
      ms,
    )
  a.add(quota(16, 'codex'))
  a.add(quota(0, 'codex', 1))
  a.add(quota(78, 'other'))
  assert.deepEqual(a.snapshot().limits, [
    { minutes: 300, percent: 0, reset: epoch + 120000, at: epoch + 1 },
    { minutes: 10080, percent: 100, reset: null, at: epoch + 1 },
  ])
  assert.equal(a.snapshot().used, null)
  a.add(quota(105, 'codex', 2))
  assert.equal(a.snapshot().limits.length, 1)
  assert.equal(a.snapshot().limits[0].minutes, 10080)
})

test('规则只识别行首二级标题，清理控制字符、空标题和链接，按 Unicode 字符截断', () => {
  const a = new Analyzer()
  const long = '测'.repeat(39) + '🌐'
  const body = [
    '# AGENTS.md instructions', '前言', '### 章节', ' ## 缩进', '##无空格',
    '## \u0000 [工具](https://example.org)\u202e ', '内容',
    '## ' + long + '多余', '内容', '##   ', '正文', '## 工具', '更多',
    '## _测试_ `npm`', '## ###',
    '~~~md', '## 代码示例', '~~~',
  ].join('\r\n')
  a.add(message('user', body))
  a.add(count(500, 10))
  assert.deepEqual(a.snapshot().agents.map((r) => r.name).sort(), ['AGENTS.md', '工具', '测试 npm', long].sort())
})

test('规则分段、目录更新、重复条目与上下文占比均按同一用量校准', () => {
  const a = new Analyzer()
  a.add(row('session_meta', { base_instructions: { text: 'B'.repeat(4000) } }))
  a.add(
    message(
      'user',
      [
        '# AGENTS.md instructions',
        '## 构建说明',
        '规则'.repeat(300),
        '### 子标题',
        '##  **代码规范**  ##',
        '个人'.repeat(100),
        '## 测试步骤',
        '开发'.repeat(50),
      ].join('\n'),
    ),
  )
  a.add(
    message(
      'developer',
      [
        '<skills_instructions>',
        '### Available skills',
        '  - tools:read: x (file: r2/read/SKILL.md)',
        '- tools:read: y (file: r3/read/SKILL.md)',
        '  - tools:write: z (file: r3/write/SKILL.md)',
      ].join('\n'),
    ),
  )
  a.add(
    message(
      'developer',
      '<skills_instructions>\n## Host skills update\n- tools:write: y (file: r4/write/SKILL.md)',
    ),
  )
  a.add(message('user', '问题'))
  a.add(row('response_item', { type: 'function_call_output', output: 'R'.repeat(14000) }))
  a.add(count(550, 21))
  const s = a.snapshot()
  assert.deepEqual(
    s.agents.map((row) => row.name).sort(),
    ['AGENTS.md', '构建说明', '代码规范', '测试步骤'].sort(),
  )
  assert.equal(s.duplicates, 1)
  assert.equal(s.largeTools, 0)
  assert.deepEqual(s.skills.map((row) => row.name).sort(), ['tools:read', 'tools:write'])
  assert.equal(
    s.parts.reduce((n, p) => n + p.tokens, 0),
    571,
  )
  assert.equal(
    s.parts.find((p) => p.key === 'agents')?.tokens,
    s.agents.reduce((n, p) => n + p.tokens, 0),
  )
  assert.equal(s.parts.find((p) => p.key === 'other')?.tokens, 0)
})

test('压缩双记录只计一次，替代历史覆盖旧文本，快照保留前后数值', () => {
  const a = new Analyzer()
  a.add(message('user', '# AGENTS.md instructions\n旧规则'))
  a.add(count(5000))
  a.add(row('compacted', { replacement_history: [message('user', '摘要').payload] }, 1))
  a.add(row('event_msg', { type: 'context_compacted' }, 2))
  const during = a.snapshot()
  assert.deepEqual(during.compactions, [{ at: epoch + 1, before: 5000, after: null }])
  a.add(count(180, 20, 3))
  const s = a.snapshot()
  assert.deepEqual(s.agents, [])
  assert.equal(s.parts.find((row) => row.key === 'conversation')?.tokens, 2)
  assert.equal(s.compactions[0].after, 200)
  assert.equal(during.compactions[0].after, null)
  assert.equal(s.requests[1].delta, -4800)
})

test('只保留最近 200 次请求，索引与相邻增量不回绕', () => {
  const a = new Analyzer()
  for (let i = 1; i <= 240; i++) a.add(count(i, 10, i))
  const { requests } = a.snapshot()
  assert.equal(requests.length, 200)
  assert.equal(requests[0].index, 41)
  assert.equal(requests[0].delta, 1)
  assert.equal(requests[199].index, 240)
})

test('快照剔除正文、路径、未知字段与疑似密钥的标识符', () => {
  const a = new Analyzer()
  const marker = 'PRIVATE_MARKER'
  a.add(row('turn_context', { model: '/path/' + marker, cwd: marker }))
  a.add(message('developer', '<skills_instructions>\n- sk-' + marker + ': text (file: /' + marker + ')'))
  a.add(message('user', marker))
  a.add(row('response_item', { type: 'function_call', arguments: marker }))
  a.add(row('response_item', { type: 'reasoning', encrypted_content: marker }))
  a.add(count(500))
  assert.equal(JSON.stringify(a.snapshot()).includes(marker), false)
  assert.equal(a.snapshot().model, null)
  assert.equal(a.snapshot().skills.length, 0)
})

test('只将完全相同的规则计为重复，压缩后以新历史为准', () => {
  const a = new Analyzer()
  for (const body of ['alpha', 'beta', 'alpha']) a.add(message('user', '# AGENTS.md instructions\n' + body))
  a.add(count(500))
  assert.equal(a.snapshot().repeatedRules, 1)
  a.add(row('compacted', { replacement_history: [] }, 1))
  a.add(count(200, 0, 2))
  assert.equal(a.snapshot().repeatedRules, 0)
})

test('最近手动发送不随工具、自动任务和子任务改变，延迟取最近完成的整轮', () => {
  const a = new Analyzer()
  a.add(
    row('event_msg', {
      type: 'task_started',
      turn_id: 'u',
      root_turn_id: 'u',
      turn_attribution: { turn_trigger: 'composer' },
    }),
  )
  a.add(row('event_msg', { type: 'task_complete', turn_id: 'earlier', time_to_first_token_ms: 5 }, 1))
  assert.equal(a.snapshot().active, true)
  a.add(
    row(
      'event_msg',
      { type: 'task_complete', turn_id: 'u', duration_ms: 2800, time_to_first_token_ms: 444 },
      2,
    ),
  )
  assert.equal(a.snapshot().active, false)
  a.add(
    row(
      'event_msg',
      { type: 'task_started', turn_id: 'auto', turn_attribution: { turn_trigger: 'automation' } },
      3,
    ),
  )
  a.add(row('event_msg', { type: 'task_started', turn_id: 'other', root_turn_id: 'u' }, 4))
  a.add(count(310, 20, 5))
  const s = a.snapshot()
  assert.equal(s.lastSentAt, epoch)
  assert.equal(s.ttfbMs, 444)
  assert.equal(s.durationMs, 2800)
  a.add(row('event_msg', { type: 'turn_aborted', turn_id: 'other' }, 6))
  assert.equal(a.snapshot().active, false)
  a.add(
    row(
      'event_msg',
      { type: 'task_started', turn_id: 'e', turn_attribution: { turn_trigger: 'edit_user_message' } },
      7,
    ),
  )
  a.add(row('event_msg', { type: 'task_complete', turn_id: 'e' }, 8))
  assert.equal(a.snapshot().lastSentAt, epoch + 7)
  assert.equal(a.snapshot().ttfbMs, null)
})

test('自然日用量双记录去重、跨月分桶，保留超过 200 条的历史', () => {
  const a = new Analyzer()
  const midnight = new Date(2026, 2, 1).getTime()
  a.add(count(100, 11, midnight - epoch - 1))
  a.add(count(100, 11, midnight - epoch))
  for (let i = 1; i <= 210; i++) a.add(count(i, 2, midnight - epoch + i))
  const s = a.snapshot()
  assert.equal(s.requests.length, 200)
  assert.deepEqual(s.days[0], { date: '2026-02-28', input: 100, output: 11, cached: 50, requests: 1 })
  assert.equal(s.days[1].date, '2026-03-01')
  assert.equal(s.days[1].input, 22155)
  assert.equal(s.days[1].output, 420)
  assert.equal(s.days[1].requests, 210)
  assert.equal(s.incompleteUsage, false)
})
