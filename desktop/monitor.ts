import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isId, openStateDb, SessionError, SessionReader } from '../plugins/context-viewer/sessions.ts'

type Report = ReturnType<SessionReader['read']>
type Day = Report['days'][number]
type Thread = { id: string; name: string | null; updated: number; file: string }
type Summary = {
  file: string
  ino: number
  size: number
  mtime: number
  sent: number | null
  limits: Report['limits']
  days: Day[]
  partial: boolean
}

const desktopUser =
  "originator = 'Codex Desktop' AND thread_source = 'user' AND attached_thread_parent_id IS NULL"
const maxThreads = 128

// 用本地日历推移日期，跨夏令时的自然日未必是 24 小时。
function calendar() {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - 6)
  const days = new Map<string, Day>()
  const cursor = new Date(start)
  for (let i = 0; i < 7; i++) {
    const date = [cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    days.set(date, { date, input: 0, output: 0, cached: 0, requests: 0 })
    cursor.setDate(cursor.getDate() + 1)
  }
  return { start: start.getTime(), days }
}

// 索引时间可能比日志追加更晚更新。仅检查已由 SessionReader 审核过的路径。
function unchanged(summary: Summary, row: Thread) {
  if (summary.file !== row.file) return false
  try {
    const stat = lstatSync(summary.file)
    return (
      stat.isFile() &&
      summary.ino === stat.ino &&
      summary.size === stat.size &&
      summary.mtime === stat.mtimeMs
    )
  } catch {
    // 文件轮转或权限变化交由 SessionReader 重新确认，失败计入 skipped。
    return false
  }
}

export class Monitor {
  private reader: SessionReader
  private home: string
  private anchor = process.env.LENS_ANCHOR_THREAD || null
  private summaries = new Map<string, Summary>()

  constructor(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
    this.reader = new SessionReader(home)
    this.home = home
  }

  private list(pinned: string | null, start: number) {
    let db: DatabaseSync | undefined
    try {
      db = openStateDb(this.home)
      if (!db) throw new SessionError('会话索引不可用。')
      // 启动时只定位一次账号。后续即使其他账号产生新消息，也不切换统计范围。
      const anchor = db
        .prepare(
          `
        SELECT id, creator_account_id, creator_user_id FROM threads
        WHERE ${desktopUser} AND ((? IS NULL AND archived = 0) OR id = ?)
        ORDER BY recency_at_ms DESC, id DESC LIMIT 1
      `,
        )
        .get(this.anchor, this.anchor)
      if (!anchor || !isId(anchor.id)) {
        if (this.anchor) throw new SessionError('无法确认当前会话所属账号，请从桌面会话重新启动。')
        return { rows: [], limited: false }
      }
      this.anchor = anchor.id
      // 身份字段缺失的旧日志不能假定属于同一个账号。
      const single = !anchor.creator_account_id || !anchor.creator_user_id
      const rows = db
        .prepare(
          `
        SELECT id, substr(name, 1, 64) AS name,
               updated_at_ms AS updated, rollout_path AS file
        FROM threads WHERE ${desktopUser} AND archived = 0
          AND creator_account_id IS ? AND creator_user_id IS ? AND (? = 0 OR id = ?)
        ORDER BY (id IS ?) DESC, (updated_at_ms >= ?) DESC, recency_at_ms DESC, id DESC LIMIT ?
      `,
        )
        .all(
          anchor.creator_account_id,
          anchor.creator_user_id,
          Number(single),
          anchor.id,
          pinned,
          start,
          maxThreads + 1,
        ) as Thread[]
      const limited = single || (rows.length > maxThreads && rows[maxThreads].updated >= start)
      return { rows: rows.slice(0, maxThreads).filter((row) => isId(row.id)), limited }
    } catch (e) {
      if (e instanceof SessionError) throw e
      throw new SessionError('无法读取桌面会话索引，请检查 Codex 版本与文件权限。')
    } finally {
      db?.close()
    }
  }

  /** 仅由用户发送时间决定自动跟随。写入时间可用于刷新缓存，不能代表正在查看的会话。 */
  read(pinned: string | null = null) {
    if (pinned !== null && !isId(pinned)) throw new SessionError('会话 ID 无效。')
    const { start, days } = calendar()
    // 7 天额度可能在统计图第一个自然日之前写入，仍未到重置时间。
    const scanStart = Math.min(start, Date.now() - 10080 * 60_000)
    const scope = this.list(pinned, scanStart)
    const rows = scope.rows
    const summaries = new Map<string, Summary>()
    let limited = scope.limited
    let skipped = 0
    let latest: string | null = null
    let latestAt = -Infinity
    let latestReport: Report | null = null
    let pinnedReport: Report | null = null
    const sample = (row: Thread) => {
      try {
        const report = this.reader.read(row.id, row)
        const { file, ino, size, mtime } = this.reader.entries.get(row.id)!
        summaries.set(row.id, {
          file,
          ino,
          size,
          mtime,
          sent: report.lastSentAt,
          limits: report.limits,
          days: report.days.filter((day) => days.has(day.date)),
          partial: report.partialHistory || report.invalid > 0 || report.pending,
        })
        return report
      } catch (e) {
        if (!(e instanceof SessionError)) throw e
        summaries.delete(row.id)
        skipped++
        return null
      }
    }
    // 冷启动优先最近候选，大量历史分批处理，避免每五秒从头解析整周日志。
    const until = performance.now() + 250
    let coldReads = 0
    for (const row of rows) {
      if (row.updated < scanStart && row.id !== pinned && latest !== null) continue
      const cached = this.summaries.get(row.id)
      let current: Report | null = null
      if (row.id !== pinned && cached && unchanged(cached, row)) {
        summaries.set(row.id, cached)
      } else {
        if (!cached && coldReads >= 2 && (coldReads >= 12 || performance.now() > until)) {
          limited = true
          continue
        }
        current = sample(row)
        if (!current) continue
        if (!cached) coldReads++
        if (row.id === pinned) pinnedReport = current
      }
      const { sent } = summaries.get(row.id)!
      if (sent !== null && sent > latestAt) {
        latest = row.id
        latestAt = sent
        latestReport = current
      }
    }

    // 固定的会话消失时保持空白，不悄悄改为其他会话。
    const preferred = pinned ?? latest ?? this.anchor
    const picked = rows.find((row) => row.id === preferred)
    const selected = picked?.id ?? null
    let report = pinned ? pinnedReport : latestReport
    if (picked && !report && summaries.has(picked.id)) report = sample(picked)
    this.summaries = summaries
    // 取同一账号、用户下最新的整份额度快照，不拼接不同重置周期的数据。
    let limits: Report['limits'] = []
    for (const summary of summaries.values()) {
      if (summary.partial) limited = true
      const snapshot = summary.limits
      if (
        snapshot.some((q) => q.minutes === 300 || q.minutes === 10080) &&
        (!limits.length || snapshot[0].at > limits[0].at)
      ) {
        limits = snapshot
      }
      for (const sample of summary.days) {
        const target = days.get(sample.date)
        if (!target) continue
        for (const key of ['input', 'output', 'cached'] as const) {
          const value = sample[key],
            total = target[key]
          if (value === null || total === null) {
            limited = true
            target[key] = null
          } else target[key] = total + value
        }
        target.requests += sample.requests
      }
    }
    if (report) report = { ...report, limits }
    const threads = rows.map(({ id, name }) => ({
      id,
      name: name?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || '会话 ' + id.slice(-6),
    }))
    return { threads, selected, report, week: [...days.values()], skipped, limited }
  }
}
