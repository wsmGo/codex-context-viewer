import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join, win32 } from 'node:path'
import { tmpdir } from 'node:os'
import { appendFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SessionReader, SessionError, findStateDb, openStateDb, verifiedPath } from '../plugins/context-viewer/sessions.ts'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const home = mkdtempSync(join(tmpdir(), 'context-lens-test-'))
const dir = join(home, 'sessions', '2026', '03', '04')
mkdirSync(dir, { recursive: true })
const path = (key: string) => join(dir, 'rollout-2026-03-04T11-00-00-' + key + '.jsonl')
const meta = (key: string) =>
  JSON.stringify({ type: 'session_meta', payload: { id: key, cwd: 'PRIVATE_PATH' } }) + '\n'
const usage = (count: number) =>
  JSON.stringify({
    timestamp: '2026-03-04T03:01:01Z',
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: { model_context_window: 200000, last_token_usage: { total_tokens: count } },
    },
  }) + '\n'

test('多字节半行和大记录按增量处理，坏行明示，重读不重计，截短从头读', () => {
  const reader = new SessionReader(home)
  const message = Buffer.from(
    JSON.stringify({
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: '文'.repeat(60000) },
    }) + '\n',
  )
  writeFileSync(path(id), Buffer.concat([Buffer.from(meta(id) + usage(30)), message.subarray(0, -6)]))
  const a = reader.read(id)
  assert.equal(a.pending, true)
  assert.equal(a.invalid, 0)
  assert.equal(a.used, 30)
  appendFileSync(path(id), message.subarray(-6))
  appendFileSync(path(id), 'broken\n' + usage(70000))
  const b = reader.read(id)
  assert.equal(b.pending, false)
  assert.equal(b.invalid, 1)
  assert.equal(b.requests.length, 2)
  assert.ok(b.parts.some((p) => p.key === 'conversation' && p.tokens > 45000))
  assert.deepEqual(reader.read(id), b)
  writeFileSync(path(id), meta(id) + usage(42))
  const c = reader.read(id)
  assert.equal(c.used, 42)
  assert.equal(c.requests.length, 1)
  assert.equal(c.invalid, 0)
})

test('拒绝越界路径、冒名日志、符号链接及不存在的会话', () => {
  const reader = new SessionReader(home)
  assert.throws(() => reader.read('../../auth.json'), /UUID/)
  assert.throws(() => reader.read(other), /未找到/)
  writeFileSync(path(other), meta(id) + usage(999))
  assert.throws(() => reader.read(other), /不匹配/)
  const third = id.slice(0, -1) + '3'
  symlinkSync(path(id), path(third))
  assert.throws(() => reader.read(third), /未找到/)
})

test('真实 stdio 协商及面板资源，宿主 ID 优先，未绑定不猜最近会话', () => {
  const rpc = (id: number, method: string, params: object = {}) =>
    JSON.stringify({ jsonrpc: '2.0', id, method, params })
  writeFileSync(path(id), meta(id) + usage(52))
  writeFileSync(path(other), meta(other) + usage(88))
  const input =
    [
      rpc(1, 'initialize', { protocolVersion: '2025-06-18' }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      rpc(2, 'tools/list'),
      rpc(3, 'resources/read', { uri: 'ui://context-lens/panel-v0.1.1.html' }),
      rpc(4, 'tools/call', { name: 'open_context_lens', arguments: {} }),
      rpc(5, 'tools/call', {
        name: 'refresh_context_lens',
        _meta: { thread_id: id },
        arguments: { threadId: other },
      }),
      rpc(6, 'tools/call', { name: 'refresh_context_lens', arguments: { threadId: other } }),
      rpc(7, 'resources/read', { uri: 'file:///private' }),
      rpc(8, 'tools/call', { name: 'open_context_lens', _meta: { threadId: other } }),
      'not-json',
      rpc(9, 'ping'),
    ].join('\n') + '\n'
  const raw = execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../plugins/context-viewer/server.ts', import.meta.url))],
    {
      input,
      encoding: 'utf8',
      env: { ...process.env, CODEX_HOME: home },
      timeout: 10000,
    },
  )
  assert.ok(!raw.includes('PRIVATE_PATH'))
  const responses = raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const [init, tools, page, unbound, host, manual, denied, open, invalid, ping] = responses
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.equal(tools.result.tools[0]._meta['openai/ui'].entrypoints[0].type, 'thread')
  assert.deepEqual(tools.result.tools[1]._meta.ui.visibility, ['app'])
  assert.equal(page.result.contents[0].mimeType, 'text/html;profile=mcp-app')
  assert.match(page.result.contents[0].text, /ui\/initialize/)
  assert.equal(unbound.result.structuredContent.state, 'unbound')
  assert.equal(host.result.structuredContent.used, 52)
  assert.equal(manual.result.structuredContent.used, 88)
  assert.equal(denied.error.code, -32602)
  assert.equal(open.result.structuredContent.used, 88)
  assert.equal(invalid.error.code, -32700)
  assert.deepEqual(ping.result, {})
})

function splitSession() {
  const root = mkdtempSync(join(tmpdir(), 'lens-split-'))
  const folder = join(root, 'sessions', '2026', '04', '01')
  mkdirSync(folder, { recursive: true })
  const base = join(folder, 'rollout-2026-04-01T09-00-00-' + id + '.jsonl')
  const active = join(folder, 'rollout-2026-04-01T11-00-00-' + id + '_' + other + '.jsonl')
  const db = new DatabaseSync(join(root, 'state_5.sqlite'))
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL)')
  const select = (file: string) => db.prepare('INSERT OR REPLACE INTO threads VALUES (?,?)').run(id, file)
  const segment = (prefix: string) =>
    JSON.stringify({
      type: 'session_meta',
      payload: {
        id,
        history_base: {
          thread_id: id,
          end_ordinal_exclusive: prefix.split('\n').length - 1,
          end_byte_offset: Buffer.byteLength(prefix),
        },
      },
    }) + '\n'
  return { root, base, active, db, select, segment }
}

test('索引按数字选最高版本，排除目录、链接和临时文件，只读等待一秒', (t) => {
  const { root, base, active, db, select } = splitSession()
  t.after(() => db.close())
  assert.equal(findStateDb(join(root, 'missing')), undefined)
  assert.equal(findStateDb(join(root, 'sessions')), undefined)
  writeFileSync(base, meta(id) + usage(5))
  writeFileSync(active, meta(id) + usage(6))
  select(base)
  const reader = new SessionReader(root)
  assert.equal(reader.read(id).used, 5)
  const newer = new DatabaseSync(join(root, 'state_6.sqlite'))
  t.after(() => newer.close())
  newer.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL)')
  newer.prepare('INSERT INTO threads VALUES (?,?)').run(id, active)
  assert.equal(reader.read(id).used, 6)
  const ro = openStateDb(root)!
  t.after(() => ro.close())
  assert.equal(ro.prepare('PRAGMA busy_timeout').get()?.timeout, 1000)
  assert.throws(() => ro.exec('CREATE TABLE forbidden(x)'), /readonly/)
  const newest = join(root, 'state_10.sqlite')
  writeFileSync(newest, '')
  mkdirSync(join(root, 'state_11.sqlite'))
  symlinkSync(newest, join(root, 'state_12.sqlite'))
  writeFileSync(join(root, 'state_13.sqlite-wal'), '')
  assert.equal(findStateDb(root), newest)
  assert.throws(() => reader.read(id), SessionError)
})

test('Windows 接受大小写及混合分隔符，拒绝跨盘、越界、回退和错误会话', () => {
  const root = 'C:\\Workspace\\Example\\.codex\\sessions'
  const name = 'rollout-2026-03-04T11-00-00-' + id + '.jsonl'
  const file = 'c:/workspace/Example\\.codex/sessions/2026\\03/04/' + name
  assert.equal(verifiedPath(root, id, file, win32), win32.join(root, '2026', '03', '04', name))
  const share = '\\\\server\\share\\sessions'
  const unc = '//SERVER/share/sessions/2026/03/04/' + name
  assert.equal(verifiedPath(share, id, unc, win32), win32.join(share, '2026', '03', '04', name))
  assert.throws(() => verifiedPath(share, id, unc.replace('share', 'outside'), win32), SessionError)
  for (const invalid of [
    file.replace('c:', 'D:'), file.slice(2), file.replace('sessions', 'sessions-copy'),
    file.replace('2026', 'elsewhere/../2026'), file.replace('2026', '../2026'),
    file.replace(id, other), file.replace('2026', '2026/.'), file + ':stream',
  ]) assert.throws(() => verifiedPath(root, id, invalid, win32), SessionError)
})

test('索引直接指定的日志在打开前必须是普通文件', (t) => {
  const { root, active, db } = splitSession()
  t.after(() => db.close())
  mkdirSync(active)
  assert.throws(() => new SessionReader(root).read(id, { file: active }), /日志文件不可用/)
})

test('缓存后切换日志，旧段只取指定边界，新段持续追加，不混入旧分支', () => {
  const { root, base, active, db, select, segment } = splitSession()
  try {
    const prefix =
      meta(id) +
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: '# AGENTS.md instructions\n规则' },
      }) +
      '\n' +
      usage(120)
    writeFileSync(base, prefix + usage(900))
    select(base)
    const reader = new SessionReader(root)
    assert.equal(reader.read(id).used, 900)
    writeFileSync(active, segment(prefix) + usage(230))
    select(active)
    appendFileSync(base, usage(999))
    const updated = reader.read(id)
    assert.equal(updated.used, 230)
    assert.equal(updated.agents.length, 1)
    assert.deepEqual(
      updated.requests.map((r) => r.used),
      [120, 230],
    )
    appendFileSync(active, usage(340))
    assert.deepEqual(
      reader.read(id).requests.map((r) => r.used),
      [120, 230, 340],
    )
    select(base)
    assert.equal(reader.read(id).used, 999)
  } finally {
    db.close()
  }
})

test('索引越界、指向不同 ID 或链接时拒绝读取，不回退到旧快照', () => {
  const { root, base, active, db, select } = splitSession()
  try {
    const reader = new SessionReader(root)
    writeFileSync(base, meta(id) + usage(12))
    select(path(id))
    assert.throws(() => reader.read(id), /目录|路径/)
    select(active.replace(id, other))
    assert.throws(() => reader.read(id), /路径|标识/)
    symlinkSync(base, active)
    select(active)
    assert.throws(() => reader.read(id), SessionError)
  } finally {
    db.close()
  }
})

test('旧段缺失时标记历史不完整，仍展示活动日志的最新数据', () => {
  const { root, active, db, select, segment } = splitSession()
  try {
    writeFileSync(active, segment(meta(id) + usage(7)) + usage(52))
    select(active)
    const result = new SessionReader(root).read(id)
    assert.equal(result.used, 52)
    assert.equal(result.partialHistory, true)
    assert.equal(result.requests.length, 1)
  } finally {
    db.close()
  }
})

test('聊天调用返回面板和最小用量摘要，不暴露技能、会话 ID 或请求明细', () => {
  const home = mkdtempSync(join(tmpdir(), 'lens-chat-'))
  const folder = join(home, 'sessions', '2026', '04', '01')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'rollout-2026-04-01T11-00-00-' + id + '_' + other + '.jsonl'),
    meta(id) + usage(125),
  )
  const input =
    [
      { method: 'tools/list' },
      {
        method: 'tools/call',
        params: { name: 'show_context_lens', arguments: {}, _meta: { threadId: id } },
      },
      { method: 'tools/call', params: { name: 'show_context_lens', arguments: { threadId: id } } },
    ]
      .map((o, i) => JSON.stringify({ ...o, id: i, jsonrpc: '2.0' }))
      .join('\n') + '\n'
  const raw = execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../plugins/context-viewer/server.ts', import.meta.url))],
    { input, encoding: 'utf8', env: { ...process.env, CODEX_HOME: home } },
  )
  const [list, show, unknown] = raw
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).result)
  const tool = list.tools.find((t: any) => t.name === 'show_context_lens')
  assert.ok(tool?._meta.ui.visibility.includes('model'))
  assert.equal(tool._meta.ui.resourceUri, list.tools[0]._meta.ui.resourceUri)
  assert.equal(show.structuredContent.used, 125)
  assert.equal(show.structuredContent.window, 200000)
  assert.equal(unknown.structuredContent.state, 'unbound')
  assert.doesNotMatch(
    JSON.stringify([show.structuredContent, show.content]),
    /PRIVATE_PATH|skills|requests|threadId|00000000-/,
  )
})
