import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { isId, SessionError, SessionReader } from './sessions.ts'

const version = '0.1.1'
const uri = 'ui://context-lens/panel-v0.1.1.html'
const mimeType = 'text/html;profile=mcp-app'
const reader = new SessionReader()
const asset = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const page = asset('panel.html')
  .replace('/* THEME */', () => asset('panel.css'))
  .replace('/* PANEL */', () => asset('panel.js'))
  .replace('<!-- LOGO -->', () => asset('icon.svg'))

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}
const tools = [
  {
    name: 'open_context_lens',
    title: 'Context Lens',
    description: '查看本次会话的上下文和用量。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations,
    _meta: {
      ui: { resourceUri: uri, visibility: ['app'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }] },
    },
  },
  {
    name: 'refresh_context_lens',
    title: '刷新会话',
    description: '读取当前面板的本地用量统计。',
    inputSchema: {
      type: 'object',
      properties: { threadId: { type: 'string', maxLength: 36 } },
      additionalProperties: false,
    },
    annotations,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'show_context_lens',
    title: '打开 Context Lens',
    description:
      'Open the Context Lens dashboard for this conversation when the user mentions @Context Lens, including a standalone mention, or asks to view their context window, token usage or quota. 不需要用户提供会话 ID。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations,
    _meta: {
      ui: { resourceUri: uri, visibility: ['model', 'app'] },
      'openai/outputTemplate': uri,
    },
  },
]

function toolResult(data: object, message: string) {
  return { content: [{ type: 'text', text: message }], structuredContent: data }
}

function snapshot(params: any) {
  const meta = params._meta ?? {}
  const host = meta.threadId ?? meta.thread_id
  const manual = params.name === 'refresh_context_lens' ? params.arguments?.threadId : undefined
  const id = isId(host) ? host : manual
  if (!isId(id)) return toolResult({ state: 'unbound' }, '请指定当前会话 ID。')
  try {
    const report = reader.read(id)
    if (params.name === 'show_context_lens') {
      // 聊天只接收汇总。完整数据通过面板专用工具读取，避免将详细历史传给模型。
      const { used, window, at, limits, partialHistory } = report
      const summary =
        used === null || !window
          ? '等待最新用量记录。'
          : '最近一次上下文占用 ' +
            used +
            ' / ' +
            window +
            ' tokens（' +
            ((100 * used) / window).toFixed(1) +
            '%）。'
      return {
        ...toolResult({ state: 'launch', used, window, at, limits, partialHistory }, summary),
        _meta: { 'context-lens/threadId': id },
      }
    }
    return toolResult(
      { state: 'ready', bound: isId(host), threadId: id, ...report },
      '已读取本地用量快照。',
    )
  } catch (e) {
    if (!(e instanceof SessionError)) throw e
    if (params.name === 'show_context_lens')
      return toolResult({ state: 'error', message: e.message }, e.message)
    return toolResult({ state: 'error', bound: isId(host), threadId: id, message: e.message }, e.message)
  }
}

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
function dispatch({ id, method, params = {} }: any) {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
  const invalid = () => failure(id, -32602, 'Invalid params')
  if (id === undefined) return
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        serverInfo: { name: 'context-lens', version },
        capabilities: { tools: {}, resources: {} },
      })
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools })
    case 'tools/call':
      if (!tools.some((t) => t.name === params.name)) return invalid()
      return ok(snapshot(params))
    case 'resources/list':
      return ok({ resources: [{ uri, name: 'Context Lens', mimeType }] })
    case 'resources/templates/list':
      return ok({ resourceTemplates: [] })
    case 'resources/read':
      if (params.uri !== uri) return invalid()
      return ok({
        contents: [
          {
            uri,
            mimeType,
            text: page,
            _meta: {
              ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: false },
              'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'] },
            },
          },
        ],
      })
    default:
      return failure(id, -32601, 'Method not found')
  }
}
function failure(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

// stdio 每行一个 JSON-RPC 帧，错误响应不得携带会话内容或本机路径。
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let message
  let response
  try {
    message = JSON.parse(line)
    response =
      message?.jsonrpc === '2.0' && typeof message.method === 'string'
        ? dispatch(message)
        : failure(null, -32600, 'Invalid Request')
  } catch (e) {
    response =
      e instanceof SyntaxError
        ? failure(null, -32700, 'Parse error')
        : failure(message?.id ?? null, -32603, 'Internal error')
  }
  if (response) process.stdout.write(JSON.stringify(response) + '\n')
}
