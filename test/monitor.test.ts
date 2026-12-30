import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Monitor } from '../desktop/monitor.ts'

const key = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const now = Date.now()
const at = (value: number) => new Date(value).toISOString()
const sent = (time: number, trigger = 'composer') =>
  JSON.stringify({
    type: 'event_msg',
    timestamp: at(time),
    payload: { type: 'task_started', turn_id: String(time), turn_attribution: { turn_trigger: trigger } },
  }) + '\n'
const usage = (time: number, input: number) =>
  JSON.stringify({
    type: 'token_usage_record',
    timestamp: at(time),
    payload: {
      usage: { total_tokens: input + 10, input_tokens: input, output_tokens: 10, cached_input_tokens: 5 },
    },
  }) + '\n'

const quota = (time: number, percent: number, id = 'codex') =>
  JSON.stringify({
    type: 'event_msg',
    timestamp: at(time),
    payload: {
      type: 'token_count',
      rate_limits: {
        limit_id: id,
        primary: { window_minutes: 300, used_percent: percent },
        secondary: { window_minutes: 10080, used_percent: 74 },
      },
    },
  }) + '\n'

function fixture(anchor: string | null = key(1)) {
  const home = mkdtempSync(join(tmpdir(), 'lens-window-'))
  const dir = join(home, 'sessions', '2026', '01', '01')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(home, 'state_5.sqlite'))
  db.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,name TEXT,title TEXT,
    originator TEXT DEFAULT 'Codex Desktop',thread_source TEXT DEFAULT 'user',
    archived INTEGER DEFAULT 0,attached_thread_parent_id TEXT,creator_account_id TEXT DEFAULT 'account',
    creator_user_id TEXT DEFAULT 'person',recency_at_ms INTEGER,updated_at_ms INTEGER,rollout_path TEXT)`)
  const prior = process.env.LENS_ANCHOR_THREAD
  if (anchor === null) delete process.env.LENS_ANCHOR_THREAD
  else process.env.LENS_ANCHOR_THREAD = anchor
  const monitor = new Monitor(home)
  if (prior === undefined) delete process.env.LENS_ANCHOR_THREAD
  else process.env.LENS_ANCHOR_THREAD = prior
  function add(n: number, when: number, body: string | null, name: string | null = null) {
    const file = join(dir, 'rollout-2026-01-01T00-00-00-' + key(n) + '.jsonl')
    db.prepare(
      "INSERT INTO threads(id,name,title,recency_at_ms,updated_at_ms,rollout_path) VALUES (?,?, 'PRIVATE_BODY',?,?,?)",
    ).run(key(n), name, when, when, file)
    if (body !== null)
      writeFileSync(file, JSON.stringify({ type: 'session_meta', payload: { id: key(n) } }) + '\n' + body)
    return file
  }
  return { db, monitor, add, home }
}

test('小窗刷新时选用新出现的 state_6，近七天排除 CLI 的请求与用量', (t) => {
  const { home, db, monitor, add } = fixture()
  t.after(() => db.close())
  add(1, now, sent(now) + usage(now, 60))
  add(2, now, sent(now) + usage(now, 120))
  db.prepare("UPDATE threads SET originator='Codex CLI' WHERE id=?").run(key(2))
  assert.equal(monitor.read().week[6].requests, 1)
  copyFileSync(join(home, 'state_5.sqlite'), join(home, 'state_6.sqlite'))
  add(3, now, sent(now) + usage(now, 240))
  const report = monitor.read()
  assert.deepEqual(report.threads.map((r) => r.id), [key(1)])
  assert.equal(report.week[6].input, 60)
  assert.equal(report.week[6].requests, 1)
})

test('自动跟随按发起消息的时间排序，后台继续运行不抢占，手动选择直到解除', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  const first = add(1, now - 9000, sent(now - 9000) + usage(now - 8500, 12), '项目一')
  add(2, now - 8000, sent(now - 8000) + usage(now - 7000, 20), '项目二')
  assert.equal(monitor.read().selected, key(2))
  appendFileSync(first, sent(now - 5000, 'agent') + usage(now - 4000, 250))
  db.prepare('UPDATE threads SET updated_at_ms=?,recency_at_ms=? WHERE id=?').run(
    now - 4000,
    now - 4000,
    key(1),
  )
  const live = monitor.read()
  assert.equal(live.selected, key(2))
  assert.equal(live.report?.used, 30)
  assert.equal(
    live.week.reduce((sum, day) => sum + (day.input ?? NaN), 0),
    282,
  )
  assert.equal(monitor.read(key(1)).report?.used, 260)
  appendFileSync(first, sent(now - 1200) + usage(now - 1000, 500))
  db.prepare('UPDATE threads SET updated_at_ms=?,recency_at_ms=? WHERE id=?').run(
    now - 1000,
    now - 1000,
    key(1),
  )
  assert.equal(monitor.read(key(2)).selected, key(2))
  assert.equal(monitor.read().report?.used, 510)
  assert.equal(
    monitor.read().week.reduce((sum, d) => sum + d.requests, 0),
    4,
  )
})

test('额度按快照时间跨会话更新，固定会话、后台追加和缓存命中不改变上下文归属', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  add(1, now, sent(now - 3000) + usage(now - 2000, 60) + quota(now - 2000, 18))
  const background = add(2, now - 4000, sent(now - 5000) + usage(now - 4000, 120) + quota(now - 1000, 15))
  const current = monitor.read()
  assert.equal(current.selected, key(1))
  assert.equal(current.report?.used, 70)
  assert.equal(current.report?.at, now - 2000)
  assert.deepEqual(current.report?.limits.map((q) => [q.minutes, q.percent, q.at]), [
    [300, 15, now - 1000],
    [10080, 74, now - 1000],
  ])
  assert.deepEqual(monitor.read(key(1)).report?.limits, current.report?.limits)
  appendFileSync(background, quota(now, 20) + quota(now + 1, 80, 'other'))
  const pinned = monitor.read(key(1))
  assert.equal(pinned.report?.used, 70)
  assert.equal(pinned.report?.limits[0].percent, 20)
  assert.equal(monitor.read(key(2)).report?.used, 130)
  db.prepare('UPDATE threads SET archived=1 WHERE id=?').run(key(2))
  assert.equal(monitor.read().report?.limits[0].percent, 18)
})

test('自然日统计起点之前仍在七天内的额度可用，不把旧请求计入图表', (t) => {
  const noon = new Date(2026, 0, 10, 12).getTime()
  t.mock.timers.enable({ apis: ['Date'], now: noon })
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  const start = new Date(noon)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - 6)
  const before = start.getTime() - 1
  add(1, noon, sent(noon) + usage(noon, 60))
  add(2, before, sent(before) + usage(before, 120) + quota(before, 30))
  const result = monitor.read()
  assert.equal(result.report?.limits[1].at, before)
  assert.equal(result.week.reduce((sum, day) => sum + day.requests, 0), 1)
})

test('跨日统计按本地自然日计算，七天前和未来日期不进入汇总，空白日为零', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const today = day.getTime()
  day.setDate(day.getDate() - 6)
  const start = day.getTime()
  add(
    1,
    now,
    sent(now) +
      usage(start - 1, 10000) +
      usage(start, 22) +
      usage(today - 1, 33) +
      usage(today, 42) +
      usage(today + 48 * 3600000, 50000),
  )
  add(2, now, sent(now - 1) + usage(today, 61))
  const { week, limited, skipped } = monitor.read()
  assert.equal(week.length, 7)
  assert.deepEqual(
    week.map((x) => x.input),
    [22, 0, 0, 0, 0, 33, 103],
  )
  assert.deepEqual(
    week.map((x) => x.requests),
    [1, 0, 0, 0, 0, 1, 2],
  )
  assert.equal(week[6].cached, 10)
  assert.equal(week[6].output, 20)
  assert.equal(limited, false)
  assert.equal(skipped, 0)
})

test('仅当前账号的桌面用户会话参与统计，不输出原始消息和账号，不可固定其他账号', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  add(1, now - 8000, sent(now - 8000) + usage(now, 50))
  const exclusions = [
    "creator_account_id='another'",
    "creator_user_id='other'",
    'archived=1',
    "thread_source='agent'",
    "originator='CLI'",
    "attached_thread_parent_id='parent'",
    'creator_account_id=NULL',
  ]
  exclusions.forEach((field, index) => {
    add(index + 2, now, sent(now) + usage(now, 900) + quota(now, 42), 'PRIVATE_NAME')
    db.prepare('UPDATE threads SET ' + field + ' WHERE id=?').run(key(index + 2))
  })
  const report = monitor.read()
  assert.deepEqual(report.threads, [{ id: key(1), name: '会话 000001' }])
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|account|person/)
  assert.equal(report.week[6].input, 50)
  assert.deepEqual(report.report?.limits, [])
  assert.equal(monitor.read(key(2)).selected, null)
  assert.equal(monitor.read(key(2)).report, null)
  assert.throws(() => monitor.read('../state_5.sqlite'), /ID/)
})

test('无指定锚点时按最近桌面用户确定范围，新账号写入不改变旧窗口', (t) => {
  const { db, monitor, add } = fixture(null)
  t.after(() => db.close())
  assert.equal(monitor.read().selected, null)
  add(1, now - 2000, sent(now - 2000) + usage(now - 1000, 25))
  assert.equal(monitor.read().selected, key(1))
  add(2, now, sent(now) + usage(now, 509))
  db.prepare('UPDATE threads SET creator_account_id=? WHERE id=?').run('other', key(2))
  assert.equal(monitor.read().selected, key(1))
  db.prepare('UPDATE threads SET creator_account_id=NULL WHERE id=?').run(key(1))
  assert.equal(monitor.read().limited, true)
})

test('缺日志和缺用量字段分别提示，不将损坏数据回填到指定会话', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  add(
    1,
    now - 1,
    sent(now - 1) +
      JSON.stringify({
        type: 'token_usage_record',
        timestamp: at(now),
        payload: { usage: { total_tokens: 55 } },
      }) +
      '\n',
  )
  const missing = add(2, now, null)
  const pending = monitor.read(key(2))
  assert.equal(pending.selected, key(2))
  assert.equal(pending.report, null)
  assert.equal(pending.skipped, 1)
  assert.equal(pending.limited, true)
  assert.equal(pending.week[6].input, null)
  assert.equal(pending.week[6].cached, null)
  writeFileSync(
    missing,
    JSON.stringify({ type: 'session_meta', payload: { id: key(2) } }) + '\n' + sent(now) + usage(now, 200),
  )
  const ready = monitor.read(key(2))
  assert.equal(ready.skipped, 0)
  assert.equal(ready.report?.used, 210)
  assert.equal(ready.week[6].input, null)
  assert.equal(ready.week[6].requests, 2)
})

test('未同步索引时按日志追加更新后台统计，新消息仍能切换，首次扫描受限后继续补齐', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  const files = Array.from({ length: 15 }, (_, i) =>
    add(i + 1, now - i * 1000, sent(now - i * 1000) + usage(now, 500)),
  )
  const first = monitor.read()
  assert.equal(first.limited, true)
  assert.equal(first.selected, key(1))
  let loaded = first
  for (let i = 0; loaded.limited && i < 8; i++) loaded = monitor.read()
  assert.equal(loaded.week[6].requests, 15)
  assert.equal(loaded.limited, false)
  appendFileSync(files[10], usage(now, 88))
  assert.equal(monitor.read().selected, key(1))
  appendFileSync(files[10], sent(now + 2000, 'edit_user_message'))
  const latest = monitor.read()
  assert.equal(latest.selected, key(11))
  assert.equal(latest.week[6].input, 7588)
  assert.equal(latest.limited, false)
  db.prepare('UPDATE threads SET archived=1 WHERE id=?').run(key(11))
  const archived = monitor.read(key(11))
  assert.equal(archived.selected, null)
  assert.equal(archived.report, null)
  assert.equal(archived.week[6].input, 7000)
  assert.equal(monitor.read().selected, key(1))
})

test('锚点不存在时拒绝跨账户回退，匿名账号只显示锚点会话', (t) => {
  const { db, monitor, add } = fixture(key(2))
  t.after(() => db.close())
  add(1, now, sent(now) + usage(now, 20))
  assert.throws(() => monitor.read(), /账号/)
  add(2, now - 1, sent(now - 1) + usage(now, 10))
  db.exec('UPDATE threads SET creator_user_id=NULL,creator_account_id=NULL')
  const snapshot = monitor.read()
  assert.equal(snapshot.selected, key(2))
  assert.equal(snapshot.threads.length, 1)
  assert.equal(snapshot.week[6].input, 10)
  assert.equal(snapshot.limited, true)
})

test('批量查询的路径仍校验会话身份，缺失缓存不显示为零，完整输入可累计', (t) => {
  const { db, monitor, add } = fixture()
  t.after(() => db.close())
  const path = add(1, now, sent(now) + usage(now, 50).replace(',"cached_input_tokens":5', ''))
  add(2, now, sent(now) + usage(now, 75))
  add(3, now, sent(now) + usage(now, 1000))
  db.prepare('UPDATE threads SET rollout_path=? WHERE id=?').run(path, key(3))
  const snapshot = monitor.read(key(3))
  assert.equal(snapshot.skipped, 1)
  assert.equal(snapshot.report, null)
  assert.equal(snapshot.week[6].input, 125)
  assert.equal(snapshot.week[6].cached, null)
  assert.equal(snapshot.limited, true)
})
