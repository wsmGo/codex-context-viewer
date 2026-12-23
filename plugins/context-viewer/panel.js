'use strict'
// 面板通过宿主的 MCP Apps 桥收取统计信息，不开放 HTTP 端口。
const $ = (id) => document.getElementById(id)
const main = $('main')
const number = (n) => (Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) : '—')
const pct = (n) => (Number.isFinite(n) ? number(n) + '%' : '—')
const ratio = (a, b) => (a != null && b > 0 ? (a / b) * 100 : null)
const stamp = (t, day = false) =>
  t == null
    ? '—'
    : new Date(t).toLocaleString('zh-CN', {
        ...(day ? { month: '2-digit', day: '2-digit' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
const escapeText = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const keys = {
  tools: ['工具', '#78a0f8'],
  conversation: ['对话', '#50d6b2'],
  agents: ['规则', '#f4bb6c'],
  skills: ['技能', '#ee98a5'],
  instructions: ['指令', '#bba5f6'],
  other: ['其他', '#acbbc8'],
}
const label = (key) => keys[key][0]
const dot = (key) => '<i class="dot" style="background:' + keys[key][1] + '"></i>'
let tab = 'overview',
  data = null,
  refreshMs = 10000,
  paused = false,
  theme = 'auto',
  hostTheme,
  threshold = 80
let selected = '',
  bound = false,
  error = '',
  connected = false,
  pending = false,
  generation = 0
const demo = window.contextLensDemo
const row = (a, b, cls = '') => '<div class="row ' + cls + '">' + a + b + '</div>'
const head = (title, extra = '') => row('<h2>' + title + '</h2>', extra)
const link = (title, to) => '<button class="link" data-tab="' + to + '">' + title + ' ›</button>'
const metric = (title, val) => '<div><small>' + title + '</small><b>' + val + '</b></div>'
const alertBox = (msg) => '<p class="alert">' + msg + '</p>'
const partList = () => data.parts.filter((p) => p.tokens > 0 && Object.hasOwn(keys, p.key))

function countdown(reset) {
  if (!reset) return '重置时间未知'
  const mins = Math.ceil((reset - Date.now()) / 60000)
  if (mins <= 0) return '已到重置时间，等待新快照'
  const days = Math.floor(mins / 1440),
    hours = Math.floor((mins % 1440) / 60)
  return (
    (days ? days + ' 天 ' : '') +
    (hours ? hours + ' 小时 ' : '') +
    (mins % 60 || !hours ? (mins % 60) + ' 分钟' : '') +
    '后重置'
  )
}
function quotas() {
  const limits = data.limits
  return (
    head('账户额度', '<span class="chip">会话快照</span>') +
    (limits.length
      ? limits
          .map((q) => {
            const hours = q.minutes / 60,
              width = 100 - q.percent,
              expired = q.reset != null && q.reset <= Date.now()
            const name =
              hours % 24 === 0
                ? hours / 24 + ' 天'
                : hours >= 1
                  ? number(hours) + ' 小时'
                  : q.minutes + ' 分钟'
            return (
              '<div class="limit">' +
              row('<b>' + name + '</b>', '<b>' + (expired ? '待更新' : pct(width) + ' 剩余') + '</b>') +
              '<div class="track"><i style="width:' +
              (expired ? 0 : width) +
              '%;background:var(' +
              (width < 15 ? '--warn' : hours >= 24 ? '--blue' : '--gauge') +
              ')"></i></div>' +
              row(
                '<small>' + countdown(q.reset) + '</small>',
                '<small>' + stamp(q.reset, true) + '</small>',
              ) +
              '</div>'
            )
          })
          .join('') +
        '<p>快照时间 ' +
        stamp(limits[0].at, true) +
        '</p>'
      : '<p>此会话尚未记录账户额度。</p>')
  )
}

function overview() {
  const { used, window: capacity, model, total, compactions } = data
  const percent = ratio(used, capacity),
    high = percent != null && percent >= threshold
  const parts = partList()
  const gauge =
    '<div class="ring"><svg viewBox="0 0 112 112" aria-hidden="true">' +
    '<circle cx="56" cy="56" r="53" fill="none" pathLength="100" stroke="var(--muted)" stroke-opacity=".45" stroke-width="3" stroke-dasharray=".32 1.68"/>' +
    '<g fill="none" stroke-width="8"><circle cx="56" cy="56" r="45" stroke="var(--line)"/>' +
    '<circle cx="56" cy="56" r="45" stroke="var(' +
    (high ? '--warn' : '--gauge') +
    ')" pathLength="100" stroke-linecap="round" transform="rotate(-90 56 56)" stroke-dasharray="' +
    Math.min(percent || 0, 100) +
    ' 100" opacity="' +
    (percent ? 1 : 0) +
    '"/></g></svg>' +
    '<div><strong>' +
    pct(percent) +
    '</strong><small>已占用</small></div></div>'
  return (
    '<section><div class="hero">' +
    gauge +
    '<div><div class="model">' +
    escapeText(model || '模型未知') +
    '</div>' +
    '<div class="big">' +
    number(used) +
    ' <small>/ ' +
    number(capacity) +
    '</small></div>' +
    '<small>' +
    (percent == null ? '等待上下文数据' : '剩余 ' + number(Math.max(0, capacity - used)) + ' tokens') +
    '</small></div></div>' +
    (high ? alertBox('占用已达 ' + pct(percent) + '，建议在压缩前保存关键结论。') : '') +
    '</section><section id="quota">' +
    quotas() +
    '</section><section>' +
    head('上下文构成', link('估算明细', 'context')) +
    (parts.length
      ? '<div class="stack">' +
        parts
          .map((p) => '<i style="flex:' + p.tokens + ';background:' + keys[p.key][1] + '"></i>')
          .join('') +
        '</div><div class="legend">' +
        parts
          .map((p) =>
            row(
              '<span>' + dot(p.key) + label(p.key) + '</span>',
              '<span>' + pct(ratio(p.tokens, used)) + '</span>',
            ),
          )
          .join('') +
        '</div>'
      : '<p>等待首个完整用量记录。</p>') +
    '</section><section>' +
    head('会话累计', link('请求明细', 'requests')) +
    '<div class="metrics">' +
    metric('输入 tokens', number(total.input)) +
    metric('输出 tokens', number(total.output)) +
    metric('缓存命中', pct(ratio(total.cached, total.input))) +
    metric('推理 tokens', number(total.reasoning)) +
    metric('请求次数', number(data.requests.at(-1)?.index ?? 0)) +
    metric('压缩次数', number(compactions.length)) +
    '</div></section>'
  )
}

// 按权重递归二分，狭小区域仅显示颜色，完整读数保留在下方列表。
function tree(items, w, h) {
  if (items.length === 1) {
    const { key, tokens } = items[0]
    return (
      '<div class="cell" style="flex:1;--color:' +
      keys[key][1] +
      '"><span>' +
      (w > 40 && h > 20 ? label(key) : '') +
      '</span>' +
      (w > 65 && h > 47 ? '<b>' + pct(ratio(tokens, data.used)) + '</b>' : '') +
      '</div>'
    )
  }
  const sum = items.reduce((s, p) => s + p.tokens, 0)
  let i = 1,
    n = items[0].tokens
  while (i < items.length - 1 && n + items[i].tokens / 2 < sum / 2) n += items[i++].tokens
  const wide = w > h
  function box(group, weight) {
    return (
      '<div style="flex:' +
      weight +
      ';display:flex;min-width:0;min-height:0">' +
      tree(group, wide ? w * weight : w, wide ? h : h * weight) +
      '</div>'
    )
  }
  return (
    '<div style="display:flex;gap:3px;flex:1;min-width:0;min-height:0;flex-direction:' +
    (wide ? 'row' : 'column') +
    '">' +
    box(items.slice(0, i), n / sum) +
    box(items.slice(i), 1 - n / sum) +
    '</div>'
  )
}
function ranking(items, title) {
  return (
    '<section>' +
    head(title, '<small>估算 tokens</small>') +
    (items.length
      ? items
          .map((s) =>
            row(
              '<span>' + escapeText(s.name) + '</span>',
              '<span class="num">' + number(s.tokens) + '</span>',
              'line',
            ),
          )
          .join('')
      : '<p>日志中未识别到条目。</p>') +
    '</section>'
  )
}
function breakdown() {
  const parts = partList()
  return (
    '<section>' +
    head('上下文分布', '<span class="chip">估算</span>') +
    (parts.length
      ? '<div class="map" aria-hidden="true">' +
        tree(parts, main.clientWidth, 165) +
        '</div>' +
        parts
          .map((p) =>
            row(
              '<span>' +
                dot(p.key) +
                ({
                  agents: 'AGENTS.md',
                  tools: '工具定义、调用和返回',
                  skills: '技能目录',
                  other: '未归类',
                  instructions: '系统与开发指令',
                }[p.key] || label(p.key)) +
                '</span>',
              '<span class="num">' + number(p.tokens) + ' · ' + pct(ratio(p.tokens, data.used)) + '</span>',
              'line',
            ),
          )
          .join('')
      : '') +
    '<p>按日志中的可见文本字节数估算，分项合计以最近请求用量为准。隐藏内容、图片和压缩会影响精度。</p></section>' +
    '<section>' +
    head('用量提醒') +
    '<p>相同规则重复出现 ' +
    number(data.repeatedRules) +
    ' 次，同名技能重复出现 ' +
    number(data.duplicates) +
    ' 次，超过约 4,000 tokens 的工具返回有 ' +
    number(data.largeTools) +
    ' 条。</p>' +
    (data.repeatedRules ? alertBox('检查是否多次载入了完全相同的 AGENTS.md。') : '') +
    (data.duplicates ? alertBox('检查技能目录是否重复载入。同名记录也可能来自目录更新。') : '') +
    (data.largeTools ? alertBox('可以限制命令输出行数，或只读取相关代码段。') : '') +
    '</section>' +
    ranking(data.agents, 'AGENTS.md 分段') +
    ranking(data.skills, '技能目录占用')
  )
}

function history() {
  const rows = data.requests,
    points = rows.slice(-40)
  const peak = Math.max(1, ...points.map((p) => p.used))
  const coords = points.map((p, i) => [
    5 + (i * 290) / Math.max(1, points.length - 1),
    79 - (p.used / peak) * 70,
  ])
  return (
    '<section>' +
    head('上下文变化', '<small>最近 ' + points.length + ' 次请求</small>') +
    (points.length
      ? '<svg class="trend" viewBox="0 0 300 86" preserveAspectRatio="none" role="img" aria-label="最近请求上下文趋势">' +
        '<polygon fill="var(--gauge)" opacity=".12" points="5,86 ' +
        coords.join(' ') +
        ' ' +
        coords.at(-1)[0] +
        ',86"/>' +
        '<polyline stroke="var(--gauge)" fill="none" stroke-width="2" points="' +
        coords.join(' ') +
        '"/>' +
        '<circle cx="' +
        coords.at(-1)[0] +
        '" cy="' +
        coords.at(-1)[1] +
        '" r="3.5" fill="var(--accent)"/></svg>' +
        row('<small>峰值 ' + number(peak) + '</small>', '<small>当前 ' + number(data.used) + '</small>')
      : '<p>尚无完整请求。</p>') +
    '</section>' +
    '<section>' +
    head('压缩记录', '<small>压缩前 → 下次请求</small>') +
    (data.compactions.length
      ? data.compactions
          .slice()
          .reverse()
          .map((c) =>
            row(
              '<small>' + stamp(c.at, true) + '</small>',
              '<span>' + number(c.before) + ' → ' + number(c.after) + '</span>',
              'line',
            ),
          )
          .join('')
      : '<p>本次会话尚未记录压缩。</p>') +
    '</section><section>' +
    head('请求明细', '<small>最近 ' + rows.length + ' 次</small>') +
    rows
      .slice()
      .reverse()
      .map(
        (r) =>
          '<details id="req-' +
          r.index +
          '"><summary><b>#' +
          r.index +
          '</b> 第 ' +
          r.turn +
          ' 轮<small>' +
          stamp(r.at) +
          '</small><b>' +
          number(r.used) +
          '</b></summary>' +
          '<div class="metrics">' +
          metric('输入', number(r.input)) +
          metric('输出', number(r.output)) +
          metric('推理', number(r.reasoning)) +
          metric('上下文变化', (r.delta > 0 ? '+' : '') + number(r.delta)) +
          metric('缓存输入', number(r.cached)) +
          metric('缓存命中', pct(ratio(r.cached, r.input))) +
          '</div></details>',
      )
      .join('') +
    '</section>'
  )
}

function setting(id, title, options, val) {
  return (
    '<label class="row line">' +
    title +
    '<select id="' +
    id +
    '">' +
    options
      .map(
        ([value, name]) =>
          '<option value="' + value + '" ' + (value === val ? 'selected' : '') + '>' + name + '</option>',
      )
      .join('') +
    '</select></label>'
  )
}
function binding() {
  return '<section><form id="bind"><label for="uuid">当前会话 ID</label><input id="uuid" placeholder="粘贴完整 UUID" maxlength="36" autocomplete="off" required pattern="[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"><button class="action">读取会话</button></form><p>宿主未指定会话时可手动填写。可从会话菜单复制 ID。不会自动读取其他最近会话。</p></section>'
}
function settings() {
  return (
    '<section>' +
    head('面板偏好') +
    setting(
      'theme',
      '外观',
      [
        ['auto', '跟随宿主'],
        ['light', '浅色'],
        ['dark', '深色'],
      ],
      theme,
    ) +
    setting(
      'interval',
      '自动刷新',
      [
        [5000, '5 秒'],
        [10000, '10 秒'],
        [30000, '30 秒'],
      ],
      refreshMs,
    ) +
    setting(
      'threshold',
      '占用提醒',
      [
        [70, '70%'],
        [80, '80%'],
        [90, '90%'],
      ],
      threshold,
    ) +
    '<p>设置仅在本次面板打开期间生效。提醒阈值由你指定，实际压缩时机由 Codex 决定。</p></section>' +
    '<section>' +
    head('数据来源') +
    '<p>只读本地会话索引与日志。额度来自该会话最近一次快照，可能滞后。缓存输入已计入输入，推理已计入输出。</p>' +
    '<p>每轮对话可能包含多次请求。仅展示最近 200 次的明细。上下文占用取最近一次请求的总 tokens。</p></section>' +
    (demo || bound ? '' : binding())
  )
}
function render() {
  const focused = document.activeElement?.closest('details')?.id
  const open = Array.from(main.querySelectorAll('details[open]'), (d) => d.id)
  main.innerHTML =
    tab === 'settings'
      ? settings()
      : data
        ? { overview, context: breakdown, requests: history }[tab]()
        : error
          ? bound
            ? '<section><p>请检查会话状态并点击右上角刷新。</p></section>'
            : binding()
          : '<div class="loading">正在连接本地会话…</div>'
  for (const id of open) if ($(id)) $(id).open = true
  if (focused) $(focused)?.querySelector('summary')?.focus({ preventScroll: true })
  const warnings = [error]
  if (data?.partialHistory) warnings.push('无法完整核对旧记录。请求明细和分类仅包含当前日志段。')
  if (data?.invalid) warnings.push('已跳过 ' + data.invalid + ' 条异常记录，统计可能不完整。')
  if (data?.pending) warnings.push('正在等待日志行写入完成。')
  if (data?.compactions.at(-1)?.after === null)
    warnings.push('已压缩，当前显示上次请求。等待下一次用量记录。')
  $('notice').textContent = warnings.filter(Boolean).join(' ')
  $('tag').textContent = demo ? '演示' : selected ? '· ' + selected.slice(-6) : ''
  $('time').textContent = data?.at ? '最近请求 ' + stamp(data.at, true) : ''
  controls()
}
function controls() {
  $('pause').title = paused ? '恢复自动刷新' : '暂停自动刷新'
  $('pause').setAttribute('aria-label', $('pause').title)
  $('pause')
    .querySelector('path')
    .setAttribute('d', paused ? 'M6 4l9 6-9 6z' : 'M7 5v10M13 5v10')
  $('refresh').disabled = pending
  $('status').classList.toggle('idle', paused || !!error)
  $('status').textContent = error
    ? '等待连接'
    : pending
      ? '刷新中…'
      : paused
        ? '刷新已暂停'
        : (demo ? '模拟数据' : '本地只读') + ' · ' + refreshMs / 1000 + ' 秒刷新'
}
function applyTheme() {
  document.documentElement.dataset.theme = theme === 'auto' ? hostTheme || 'auto' : theme
}
function show(next) {
  tab = next
  document.querySelectorAll('nav button').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  })
  render()
  window.scrollTo(0, 0)
}
document.addEventListener('click', (event) => {
  const b = event.target.closest('button')
  if (b?.dataset.tab) show(b.dataset.tab)
})
main.addEventListener('change', ({ target }) => {
  if (target.id === 'theme') {
    theme = target.value
    applyTheme()
  }
  if (target.id === 'threshold') threshold = Number(target.value)
  if (target.id === 'interval') {
    refreshMs = Number(target.value)
    schedule()
    controls()
  }
})
main.addEventListener('submit', (e) => {
  e.preventDefault()
  selected = $('uuid').value.toLowerCase()
  data = null
  error = ''
  generation++
  pending = false
  show('overview')
  refresh()
})
$('refresh').onclick = () => refresh()
$('pause').onclick = () => {
  paused = !paused
  controls()
  schedule()
  if (!paused) refresh()
}

let seq = 0,
  timer
const calls = new Map()
function notify(method, params = {}) {
  parent.postMessage({ jsonrpc: '2.0', method, params }, '*')
}
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timeout = setTimeout(() => {
      calls.delete(id)
      reject(new Error('timeout'))
    }, 12000)
    calls.set(id, (msg) => {
      clearTimeout(timeout)
      msg.error ? reject(new Error('host')) : resolve(msg.result)
    })
    parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
  })
}
function accept(result) {
  const next = result?.structuredContent
  const previous = data,
    previousError = error
  const previousBinding = bound
  bound = !!next?.bound
  if (next?.state === 'ready') {
    data = next
    selected = data.threadId
    error = ''
  } else {
    data = null
    selected = next?.threadId || ''
    error =
      next?.message ||
      (next?.state === 'unbound' ? '未收到会话 ID，请手动指定。' : '宿主未返回可用数据，请重新打开面板。')
  }
  if (tab === 'settings' && main.querySelector('select') && previousBinding === bound) {
    $('tag').textContent = demo ? '演示' : selected ? '· ' + selected.slice(-6) : ''
    $('time').textContent = data?.at ? '最近请求 ' + stamp(data.at, true) : ''
    $('notice').textContent = error
    controls()
  } else if (!previous || previousError || error || JSON.stringify(previous) !== JSON.stringify(data))
    render()
}
function schedule() {
  clearTimeout(timer)
  if (!paused && !document.hidden && (data || bound)) timer = setTimeout(() => refresh(), refreshMs)
}
async function refresh() {
  if (pending) return
  pending = true
  controls()
  const current = generation
  try {
    if (demo) {
      accept({ structuredContent: demo })
      return
    }
    if (!connected) {
      await connect()
      return
    }
    const result = await rpc('tools/call', {
      name: 'refresh_context_lens',
      arguments: selected ? { threadId: selected } : {},
    })
    if (current === generation) {
      if (result?.isError) throw new Error('tool')
      accept(result)
    }
  } catch {
    if (current === generation) {
      error = '连接失败，请刷新或重新打开面板。' + (data ? '下方为上次快照。' : '')
      $('notice').textContent = error
      if (!data) render()
    }
  } finally {
    if (current === generation) {
      pending = false
      controls()
      schedule()
    }
  }
}
window.addEventListener('message', (event) => {
  const msg = event.data
  if (demo || parent === window || event.source !== parent || msg?.jsonrpc !== '2.0') return
  if (!msg.method && calls.has(msg.id)) {
    calls.get(msg.id)(msg)
    calls.delete(msg.id)
    return
  }
  if (msg.method === 'ui/notifications/tool-result') {
    generation++
    pending = false
    if (msg.params?.structuredContent?.state === 'launch') {
      // 聊天入口的汇总可能来自上次打开时，必须重新读取活动日志。
      selected = msg.params._meta?.['context-lens/threadId'] || ''
      data = null
      error = ''
      bound = false
      render()
      refresh()
      return
    }
    accept(msg.params)
    controls()
    schedule()
  }
  if (msg.method === 'ui/notifications/host-context-changed') {
    hostTheme = msg.params?.theme ?? hostTheme
    applyTheme()
  }
  if (msg.method === 'ui/resource-teardown') {
    paused = true
    clearTimeout(timer)
    parent.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*')
  }
})
async function connect() {
  const init = await rpc('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'Context Lens', version: '0.1.1' },
    appCapabilities: {},
  })
  hostTheme = init.hostContext?.theme
  applyTheme()
  connected = true
  notify('ui/notifications/initialized')
  // 一些宿主只挂载视图而不推送初始工具结果。
  const initial = generation
  setTimeout(() => {
    if (generation === initial && !data) refresh()
  }, 1200)
}
document.addEventListener('visibilitychange', () => {
  schedule()
  if (!paused && !document.hidden && (data || bound)) refresh()
})
setInterval(() => {
  if ($('quota') && data) $('quota').innerHTML = quotas()
}, 15000)
refresh()
