import { createInterface } from 'node:readline'
import { Monitor } from './monitor.ts'
import { isId, SessionError } from '../plugins/context-viewer/sessions.ts'

// 只使用父进程管道，避免在本机暴露网络服务。
const monitor = new Monitor()
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const { pinned } = JSON.parse(line)
    if (pinned !== null && !isId(pinned)) throw new Error('invalid selection')
    const snapshot = monitor.read(pinned)
    process.stdout.write(JSON.stringify({ ...snapshot, pinned }) + '\n')
  } catch (e) {
    process.stdout.write(
      JSON.stringify({
        error:
          e instanceof SessionError ? e.message : '无法读取本地会话，请检查 Codex 的会话索引及文件权限。',
      }) + '\n',
    )
  }
}
