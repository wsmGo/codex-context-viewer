import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs'
import path, { join, relative, resolve, sep, win32 } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { Analyzer } from './analyze.ts'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && uuid.test(value)
}

export class SessionError extends Error {}
function missing(e: unknown) {
  return (e as NodeJS.ErrnoException)?.code === 'ENOENT'
}

// 新版同一会话可能有独立的续写段，后缀不是会话 ID。
function matches(name: string, id: string) {
  const match = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-([a-f0-9-]+)(?:_([a-f0-9-]+))?\.jsonl$/i.exec(
    name,
  )
  return match && match[1] === id && (!match[2] || isId(match[2]))
}

// 桌面端批量查询与插件单条查询都必须校验目录和会话标识。
export function verifiedPath(root: string, id: string, file: unknown, paths = path) {
  const windows = paths === win32
  const invalid = () => new SessionError('会话索引路径不匹配，已停止读取。')
  if (typeof file !== 'string' || !paths.isAbsolute(file)) throw invalid()
  if (windows) {
    // 允许盘符和 UNC 路径，不让规范化掩盖回退、设备路径或备用数据流。
    if (
      !/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/.?])/i.test(file) ||
      /(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(file) ||
      file.slice(2).includes(':')
    ) throw invalid()
  } else if (paths.resolve(file) !== file) throw invalid()
  const local = paths.relative(root, file).split(paths.sep).join('/')
  const name = paths.basename(file)
  const sameId = windows ? matches(name.toLowerCase(), id.toLowerCase()) : matches(name, id)
  if (!/^\d{4}\/\d{2}\/\d{2}\/[^/]+$/.test(local) || !sameId) throw invalid()
  return paths.join(root, local)
}

function openLog(file: string) {
  if (!lstatSync(file).isFile()) throw new SessionError('日志文件不可用。')
  return openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
}

export function findStateDb(home: string): string | undefined {
  let latest: string | undefined
  let version = -1n
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      const match = /^state_(\d+)\.sqlite$/.exec(entry.name)
      if (!entry.isFile() || !match) continue
      const candidate = BigInt(match[1])
      if (candidate <= version) continue
      version = candidate
      latest = join(home, entry.name)
    }
  } catch (error) {
    if (!missing(error)) throw error
  }
  return latest
}

export function openStateDb(home: string) {
  const index = findStateDb(home)
  if (!index) return
  const db = new DatabaseSync(index, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 1000')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// 每次刷新重查活动路径，不能把缓存里的旧日志当作当前分支。
function indexedFile(root: string, id: string) {
  const db = openStateDb(join(root, '..'))
  if (!db) return
  try {
    const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(id)
    if (!row) return
    return verifiedPath(root, id, row.rollout_path)
  } finally {
    db.close()
  }
}

// 只遍历日期目录。归档、符号链接和任意传入路径都不参与读取。
function locate(dir: string, id: string, level = 0, original = false): string | undefined {
  try {
    if (!lstatSync(dir).isDirectory()) return
    const entries = readdirSync(dir, { withFileTypes: true })
    if (level === 3) {
      const candidates = entries
        .filter(
          (e) => e.isFile() && matches(e.name, id) && (!original || e.name.endsWith('-' + id + '.jsonl')),
        )
        .map((e) => e.name)
        .sort()
        .reverse()
      if (candidates.length) return join(dir, candidates[0])
      return
    }
    const date = level ? /^\d{2}$/ : /^\d{4}$/
    for (const child of entries
      .filter((e) => e.isDirectory() && date.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse()) {
      const result = locate(join(dir, child), id, level + 1, original)
      if (result) return result
    }
  } catch (e) {
    if (!missing(e)) throw e
  }
}

function fresh(file: string, ino: number, birth: number) {
  return {
    file,
    ino,
    birth,
    offset: 0,
    size: 0,
    mtime: 0,
    invalid: 0,
    lines: 0,
    partialHistory: false,
    verified: false,
    analyzer: new Analyzer(),
  }
}
type Entry = ReturnType<typeof fresh>

// 仅保存分析状态。半行在下一次从原位置重读，避免在 UTF-8 字符中间切断。
function ingest(entry: Entry, fd: number, id: string, root: string, original = false) {
  const chunk = Buffer.allocUnsafe(128 * 1024)
  let pos = entry.offset
  let pieces: Buffer[] = []
  while (pos < entry.size) {
    const n = readSync(fd, chunk, 0, Math.min(chunk.length, entry.size - pos), pos)
    if (!n) throw new SessionError('日志正在重写，请刷新。')
    let start = 0
    while (start < n) {
      const end = chunk.subarray(0, n).indexOf(10, start)
      if (end === -1) {
        pieces.push(Buffer.from(chunk.subarray(start, n)))
        break
      }
      const tail = chunk.subarray(start, end)
      const line = (pieces.length ? Buffer.concat([...pieces, tail]) : tail).toString('utf8')
      pieces = []
      entry.lines++
      entry.offset = pos + end + 1
      start = end + 1
      if (!line.trim()) continue
      let row
      try {
        row = JSON.parse(line)
      } catch {
        if (!entry.verified) throw new SessionError('日志头不完整，无法确认会话。')
        entry.invalid++
        continue
      }
      if (!entry.verified) {
        if (row?.type !== 'session_meta' || (row.payload?.id ?? row.payload?.session_id) !== id)
          throw new SessionError('日志标识不匹配，已停止读取。')
        entry.verified = true
        const boundary = row.payload?.history_base
        if (boundary) {
          const prefix =
            !original && boundary.thread_id === id
              ? inheritedPrefix(
                  root,
                  id,
                  entry.file,
                  boundary.end_byte_offset,
                  boundary.end_ordinal_exclusive,
                )
              : null
          if (prefix) {
            entry.analyzer = prefix.analyzer
            entry.invalid += prefix.invalid
          } else entry.partialHistory = true
        }
      }
      if (row?.payload && typeof row.payload === 'object') entry.analyzer.add(row)
      else entry.invalid++
    }
    pos += n
    if (pos - entry.offset > 32 * 1024 * 1024) throw new SessionError('单条日志超过 32 MiB，已停止分析。')
  }
}

// 只接回可验证的同会话原始段。分叉后的旧尾部不能重复计入新会话。
function inheritedPrefix(root: string, id: string, active: string, bytes: number, lines: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(lines) || lines <= 0) return
  const file = locate(root, id, 0, true)
  if (!file || file === active) return
  const fd = openLog(file)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size < bytes) return
    const prefix = fresh(file, stat.ino, stat.birthtimeMs)
    prefix.size = bytes
    ingest(prefix, fd, id, root, true)
    if (prefix.verified && !prefix.partialHistory && prefix.offset === bytes && prefix.lines === lines)
      return prefix
  } finally {
    closeSync(fd)
  }
}

export class SessionReader {
  root: string
  entries = new Map<string, Entry>()
  constructor(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
    this.root = resolve(home, 'sessions')
  }

  read(id: string, indexed?: { file: string }) {
    if (!isId(id)) throw new SessionError('请输入完整的会话 UUID。')
    let entry = this.entries.get(id)
    try {
      const file = indexed
        ? verifiedPath(this.root, id, indexed.file)
        : (indexedFile(this.root, id) ?? locate(this.root, id))
      if (!file) throw new SessionError('未找到该会话的本地日志，请确认会话 ID 或等待首次写入。')
      // 目录和日志文件本身均不能是符号链接。
      let dir = this.root
      for (const segment of ['', ...relative(this.root, file).split(sep).slice(0, 3)]) {
        dir = join(dir, segment)
        if (!lstatSync(dir).isDirectory()) throw new SessionError('日志目录不可用。')
      }
      const fd = openLog(file)
      try {
        const stat = fstatSync(fd)
        if (!stat.isFile()) throw new SessionError('日志文件不可用。')
        if (
          !entry ||
          entry.file !== file ||
          entry.ino !== stat.ino ||
          entry.birth !== stat.birthtimeMs ||
          stat.size < entry.size ||
          (stat.size === entry.size && stat.mtimeMs !== entry.mtime)
        )
          entry = fresh(file, stat.ino, stat.birthtimeMs)
        entry.size = stat.size
        entry.mtime = stat.mtimeMs
        if (entry.offset < stat.size) ingest(entry, fd, id, this.root)
        if (!entry.verified) throw new SessionError('等待会话日志写入。')
        this.entries.delete(id)
        this.entries.set(id, entry)
        if (this.entries.size > 6) this.entries.delete(this.entries.keys().next().value!)
        return {
          ...entry.analyzer.snapshot(),
          invalid: entry.invalid,
          partialHistory: entry.partialHistory,
          pending: entry.offset < stat.size,
        }
      } finally {
        closeSync(fd)
      }
    } catch (e) {
      this.entries.delete(id)
      if (e instanceof SessionError) throw e
      if (missing(e)) throw new SessionError('会话日志已移动，请重新刷新。')
      throw new SessionError('无法分析会话，请检查日志权限及 Codex 版本。')
    }
  }
}
