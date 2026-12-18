// The caller supplies an observation snapshot, already clipped to the replay clock.
import {provider} from './state.js'

const views = new WeakMap()
const tabs = ['Overview', 'Live Activity', 'Task', 'Files', 'Changes', 'Terminal',
  'Communications', 'Dependencies', 'Statistics']
const states = ['running', 'waiting', 'approval', 'completed', 'failed', 'interrupted', 'quiet', 'unknown']
const ended = new Set(['completed', 'failed', 'interrupted'])
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
})
const icons = {
  close: 'M5 5l14 14M5 19L19 5',
  follow: 'M4 9a8 8 0 1 1 0 6M1 12h6m10 0h6M12 1v6m0 10v6M11 12h2',
  pin: 'M10 3h10v4h-2v6l3 3H7l3-3V7H8V3h2zm4 13v6',
  tune: 'M3 6h4m4 0h10M3 18h10m4 0h4M3 12h11m4 0h3M7 4h4v4H7zM14 10h4v4h-4zM13 16h4v4h-4z',
  copy: 'M8 8h12v13H8zM4 15V3h12',
  rewind: 'M11 6l-8 6 8 6zM21 6l-8 6 8 6z',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
  agent: 'M8 8V6a4 4 0 0 1 8 0v2a4 4 0 0 1-8 0zM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2z',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', icons[name])
  svg.append(path)
  return svg
}

function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...children.filter(v => v != null))
  return node
}
const box = (cls, ...children) => el('div', cls, ...children)
const note = text => el('p', 'ip-note', text)
const head = text => el('h3', 'ip-heading', text)
const scalar = val => typeof val === 'string' || Number.isFinite(val) ? String(val) : ''
const human = val => scalar(val).replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase())
const number = n => Number.isFinite(n) ? n.toLocaleString() : 'Unavailable'
const paths = e => Array.isArray(e?.files) ? e.files.filter(p => typeof p === 'string' && p) : []
const changed = e => ['edit', 'created', 'file_change_completed'].includes(e.kind) && paths(e).length > 0
const failed = e => ['test_fail', 'turn_failed', 'error', 'build_failed', 'command_failed'].includes(e.kind)
  || (e.state === 'failed' && e.kind !== 'message')
const clock = ts => Number.isFinite(ts) ? timeFormat.format(ts * 1000) : '—'
const nameOf = a => a?.name || a?.role || a?.id || 'Agent'

function button(label, handler, glyph, cls = '') {
  const btn = el('button', 'ip-btn ' + cls, glyph && icon(glyph), label)
  btn.type = 'button'
  btn.addEventListener('click', handler)
  return btn
}

function duration(seconds) {
  if (!Number.isFinite(seconds)) return 'Unavailable'
  const n = Math.max(0, Math.floor(seconds))
  if (n < 60) return n + 's'
  if (n < 3600) return Math.floor(n / 60) + 'm ' + n % 60 + 's'
  return Math.floor(n / 3600) + 'h ' + Math.floor(n / 60) % 60 + 'm'
}

function age(ts, end) {
  if (!Number.isFinite(ts)) return 'Unavailable'
  if (Number.isFinite(end)) return duration(end - ts)
  const node = el('time')
  node.dataset.since = ts
  return node
}

function refreshAges(s) {
  for (const t of s.body.querySelectorAll('time[data-since]')) {
    t.textContent = duration(s.ui.now - Number(t.dataset.since))
  }
}

function fields(...pairs) {
  const dl = el('dl', 'ip-fields')
  for (const [key, val] of pairs) {
    if (val != null && val !== '') dl.append(el('dt', '', key), el('dd', '', val))
  }
  return dl
}

function agent(s, id) {
  const a = s.byId.get(id)
  if (!a) return el('code', 'ip-id', scalar(id) || 'Unknown agent')
  const btn = button(nameOf(a), () => s.ui.select(id), 'agent', 'ip-link')
  btn.title = a.id
  return btn
}

function identifier(id) {
  const text = el('code', 'ip-id', id)
  const copy = button('Copy ID', async () => {
    try {
      await navigator.clipboard.writeText(id)
      copy.textContent = 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(text)
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      copy.textContent = 'ID selected'
    }
    setTimeout(() => copy.replaceChildren(icon('copy'), 'Copy ID'), 1800)
  }, 'copy', 'ip-link')
  return box('ip-identifier', text, copy)
}

// A remote path must never be interpreted as a local file. Allow only ordinary
// absolute local paths or a relative path under an observed working directory.
function localPath(path, owner) {
  if (owner?.source !== 'local') return null
  const absolute = p => /^([a-z]:)?\//i.test(p)
  let p = path.replaceAll('\\', '/')
  if (!absolute(p) && owner?.cwd) {
    p = owner.cwd.replaceAll('\\', '/').replace(/\/$/, '') + '/' + p.replace(/^\.\//, '')
  }
  if (!absolute(p) || p.includes('//') || /[\x00-\x1f\x7f]/.test(p)) return null
  if (p.replace(/^[a-z]:/i, '').includes(':') || p.split('/').some(seg => /^\.+ *$/.test(seg))) return null
  return p
}

function file(s, path, owner = s.a) {
  const p = localPath(path, owner)
  const label = el('span', '', path)
  if (!p) return box('ip-file', icon('file'), label)
  if (s.ui.editor) return button(label, () => s.ui.editor(p), 'file', 'ip-file')
  const link = el('a', 'ip-file', icon('file'), label)
  link.title = 'Open in Visual Studio Code'
  const uri = p.split('/').map((seg, i) =>
    i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg.toWellFormed())).join('/')
  link.href = 'vscode://file' + (p.startsWith('/') ? '' : '/') + uri
  return link
}

function pathKey(s, e, path) {
  const p = localPath(path, s.byId.get(e.agent)) || path
  return /^[a-z]:[\\/]/i.test(p) ? p.toLowerCase().replaceAll('\\', '/') : p
}

function excerpt(label, content) {
  return box('ip-excerpt', head(label), el('pre', '', scalar(content)))
}

function preview(s, e) {
  if (!s.ui.preview || e?.source !== 'local' || !e.id || ['usage', 'model', 'created'].includes(e.kind)) return null
  return button('Preview', () => s.ui.preview(e), 'eye', 'ip-link')
}

function evidence(s, failure) {
  const panel = box('ip-evidence', head('Rewind before failure'))
  const controls = box('ip-row')
  for (const [label, delta] of [['30 sec', 30], ['2 min', 120], ['10 min', 600]]) {
    controls.append(button(label, () => s.ui.seek(failure.ts - delta), 'rewind'))
  }
  panel.append(controls)
  const relevant = new Set(paths(failure).map(p => pathKey(s, failure, p)))
  const edits = []
  let earlierCommand
  for (let i = s.events.indexOf(failure) - 1; i >= 0; i--) {
    const e = s.events[i]
    if (failure.ts - e.ts > 600) break
    if (e.agent === failure.agent && !earlierCommand && ['test', 'command', 'build'].includes(e.kind)) {
      earlierCommand = e
    }
    if (edits.length < 5 && changed(e)) {
      const files = paths(e).filter(p => !relevant.size || relevant.has(pathKey(s, e, p)))
      if (files.length) edits.push({ e, files })
    }
  }
  if (earlierCommand && !failure.command) {
    panel.append(head('Earlier run · ' + clock(earlierCommand.ts)),
      el('pre', '', scalar(earlierCommand.command || earlierCommand.detail || earlierCommand.caption)))
  }
  panel.append(head(relevant.size ? 'Edits to matching paths · prior 10 min' : 'Project edits · prior 10 min'))
  if (!relevant.size) panel.append(note('The failure did not identify any files. These edits may be unrelated.'))
  for (const { e, files } of edits) {
    const entry = box('ip-edit', box('ip-line', agent(s, e.agent),
      button(clock(e.ts), () => s.ui.seek(e.ts), 'rewind', 'ip-link')))
    entry.append(...files.map(p => file(s, p, s.byId.get(e.agent))))
    if (e.diff || e.detail) entry.append(el('pre', '', scalar(e.diff || e.detail)))
    const inspect = preview(s, e)
    if (inspect) entry.append(inspect)
    panel.append(entry)
  }
  if (!edits.length) panel.append(note('No matching edits in the captured interval.'))
  else if (relevant.size) panel.append(note('The paths overlap. The cause is unconfirmed.'))
  panel.append(fields(['Investigating', failure.investigator ? agent(s, failure.investigator) : 'Unreported']))
  return panel
}

function describe(s, e) {
  const desc = box('ip-detail')
  const inspect = preview(s, e)
  desc.append(box('ip-line', inspect, button('Jump to event', () => s.ui.seek(e.ts), 'rewind', 'ip-link')))
  if (e.caption) desc.append(el('p', 'ip-text', e.caption))
  desc.append(fields(
    ['From', e.senderPath || (e.agent !== s.a.id ? agent(s, e.agent) : null)],
    ['To', e.target ? agent(s, e.target) : null],
    ['Test', scalar(e.test)], ['Tool', scalar(e.tool)],
    ['Duration', Number.isFinite(e.duration) ? duration(e.duration) : null],
    ['Source', provider(e.source)], ['Confidence', scalar(e.confidence)]
  ))
  desc.append(...paths(e).map(p => file(s, p, s.byId.get(e.agent))))
  const seen = new Set([e.caption])
  for (const [label, raw] of [
    ['Command', e.command], ['Code changes', e.diff], ['Output', e.output],
    ['Result', e.result], ['Captured detail', e.detail]
  ]) {
    const text = scalar(raw)
    if (text && !seen.has(text)) {
      desc.append(excerpt(label, text))
      seen.add(text)
    }
  }
  if (failed(e)) {
    if (!e.detail && !e.output && !inspect) desc.append(note('Error output unavailable.'))
    desc.append(evidence(s, e))
  }
  return desc
}

function action(s, e, highlight = false) {
  const style = failed(e) ? ' ip-fail' : e.kind === 'test_pass' ? ' ip-pass' : ''
  const row = el('details', 'ip-action' + style + (highlight ? ' ip-highlight' : ''))
  const when = el('time', '', clock(e.ts))
  if (Number.isFinite(e.ts)) when.title = new Date(e.ts * 1000).toLocaleString()
  const line = box('ip-line', el('strong', '', human(e.kind)), when)
  const title = e.caption || e.tool || e.test || e.result || 'View evidence'
  row.append(el('summary', '', line, el('span', 'ip-summary', scalar(title))))
  row.dataset.event = e.id || [e.agent, e.ts, e.kind].join('-')
  const reveal = () => {
    if (row.open && row.childElementCount === 1) row.append(describe(s, e))
  }
  row.addEventListener('toggle', reveal)
  row.open = s.open.has(row.dataset.event)
  reveal()
  return row
}

function feed(s, list, empty) {
  if (!list.length) return note(empty)
  const timeline = box('ip-timeline')
  for (let i = list.length - 1; i >= Math.max(0, list.length - s.limit); i--) {
    timeline.append(action(s, list[i]))
  }
  if (list.length > s.limit) {
    timeline.append(button('Show older events', () => {
      s.limit += 40
      draw(s)
    }, null, 'ip-more'))
  }
  return timeline
}

function overview(s) {
  const { a, own, byId } = s
  const latest = own.at(-1)
  const ageEnd = ended.has(a.state) ? a.ts : undefined
  const view = box('ip-content')
  const status = box('ip-spot',
    el('span', 'ip-kicker', human(a.room) || 'Last action'),
    el('p', 'ip-main', a.caption || latest?.caption || 'No action recorded yet.'),
    box('ip-times', box('', 'Session ', age(a.born, ageEnd)), box('', 'Last activity ', age(a.ts), ' ago')))
  view.append(status)
  const failure = own.findLast(failed)
  if (failure) {
    view.append(head('Latest failure · expand to investigate'), action(s, failure, true))
  }
  const children = [...byId.values()].filter(b => b.parent === a.id)
  const taskEvent = own.findLast(e => e.kind === 'task')
  view.append(head('Assignment'),
    el('p', 'ip-text ip-truncate', a.objective || a.task || taskEvent?.caption || 'No assignment captured.'),
    button('Open task', () => switchTab(s, 2), 'arrow', 'ip-link'),
    head('Agent information'),
    fields(['Role', a.role || 'Unassigned'], ['Model', a.model || 'Unavailable'],
      ['Parent', a.parent ? agent(s, a.parent) : 'None reported'],
      ['Subagents', children.length ? box('ip-agents', ...children.map(c => agent(s, c.id))) : 'None observed'],
      ['Project', a.projectName || a.project], ['Directory', a.cwd ? el('code', '', a.cwd) : 'Unavailable'],
      ['Source', provider(a.source)], ['Agent ID', identifier(a.id)]))
  return view
}

function task(s) {
  const { a, own } = s
  const latest = own.at(-1)
  const assignment = own.find(e => e.kind === 'task')
  const current = own.findLast(e => e.kind === 'task')
  const tool = own.findLast(e => e.tool || e.command)
  const lastFile = own.findLast(e => paths(e).length)
  const result = own.findLast(e => e.kind === 'turn_completed') || own.findLast(e => e.result)
  const view = box('ip-content', head('Original assignment'),
    el('p', 'ip-text', assignment?.detail || a.task || assignment?.caption || 'No assignment captured.'),
    preview(s, assignment),
    head('Latest instructions'), current && current !== assignment ? action(s, current) :
      el('p', 'ip-text', a.objective || 'No later assignment recorded.'),
    head('Latest observed action'), latest ? action(s, latest) : note('No action captured.'),
    fields(['Last tool', tool?.tool], ['Last command', tool?.command ? el('code', '', tool.command) : null],
      ['Last file', lastFile ? file(s, paths(lastFile).at(-1)) : null],
      ['Waiting for', a.state === 'waiting' && a.target ? agent(s, a.target) : null],
      ['Issue', a.state === 'approval' ? 'Needs approval' : a.state === 'failed' ? a.caption || 'Failure' : null]),
    button('See dependencies', () => switchTab(s, 7), 'arrow', 'ip-link'))
  if (result && result !== latest) view.append(head('Latest result'), action(s, result))
  return view
}

function files(s) {
  const seen = new Map()
  for (const e of s.own) {
    for (const p of paths(e)) {
      const key = pathKey(s, e, p)
      const info = seen.get(key) || { path: p, reads: 0, writes: 0, refs: 0 }
      if (e.confidence === 'command reference') info.refs++
      else if (e.kind === 'read') info.reads++
      if (changed(e)) info.writes++
      info.ts = e.ts
      seen.set(key, info)
    }
  }
  if (!seen.size) return note('No file paths were reported for this agent.')
  const view = box('ip-content', head('Observed paths · ' + seen.size))
  for (const info of [...seen.values()].sort((a, b) => b.ts - a.ts)) {
    view.append(box('ip-edit', file(s, info.path),
      box('ip-line ip-meta', info.reads + ' reads · ' + info.writes + ' edits' + (info.refs ? ' · ' + info.refs + ' references' : ''),
        button(clock(info.ts), () => s.ui.seek(info.ts), 'rewind', 'ip-link'))))
  }
  return view
}

function dependencies(s) {
  const { a, own } = s
  const links = [...s.byId.values()]
  const children = links.filter(other => other.parent === a.id)
  const waiting = links.filter(other => other.target === a.id && other.state === 'waiting')
  const group = list => list.length ? box('ip-agents', ...list.map(c => agent(s, c.id))) : 'None observed'
  const view = box('ip-content', head('Reporting lines'),
    fields(['Parent', a.parent ? agent(s, a.parent) : 'None reported'], ['Subagents', group(children)]),
    head('Waiting relationships'),
    fields(['Waiting for', a.state === 'waiting' && a.target ? agent(s, a.target) :
      a.state === 'approval' ? 'Approval' : 'None reported'], ['Waiting on me', group(waiting)]))
  const keys = new Set()
  for (const e of own) for (const p of paths(e)) keys.add(pathKey(s, e, p))
  const shared = new Map()
  for (const e of s.events) {
    if (e.agent === a.id) continue
    for (const p of paths(e)) {
      if (!keys.has(pathKey(s, e, p))) continue
      if (!shared.has(p)) shared.set(p, new Set())
      shared.get(p).add(e.agent)
    }
  }
  view.append(head('Shared paths'))
  if (!shared.size) view.append(note('No overlapping files observed.'))
  else view.append(note('These agents referenced the same files. A dependency is unconfirmed.'))
  for (const [p, ids] of shared) {
    view.append(box('ip-edit', file(s, p), box('ip-agents', ...[...ids].map(id => agent(s, id)))))
  }
  return view
}

function statistics(s) {
  const { a, own } = s
  const edits = new Set()
  let running = 0, waiting = 0, lastState, lastTs
  for (const e of own) {
    if (changed(e)) for (const path of paths(e)) edits.add(pathKey(s, e, path))
    if (lastState === 'running') running += e.ts - lastTs
    if (lastState === 'waiting' || lastState === 'approval') waiting += e.ts - lastTs
    lastState = e.state || lastState
    lastTs = e.ts
  }
  const count = kind => own.filter(e => e.kind === kind).length
  const passed = count('test_pass'), failures = count('test_fail')
  const observed = own.length > 1 && own.some(e => e.state)
  const view = box('ip-content', head('Recorded work'),
    fields(['Completed turns', count('turn_completed')], ['Files changed', edits.size],
      ['Test runs', passed + ' passed · ' + failures + ' failed'],
      ['Error events', own.filter(failed).length], ['Events', own.length]),
    head('Time estimates'),
    fields(['Working', observed ? duration(running) : 'Unavailable'],
      ['Waiting', observed ? duration(waiting) : 'Unavailable']),
    note('Based on the last reported state between recorded actions. Gaps may include idle time.'),
    head('Usage'), fields(['Tokens', number(a.tokens)],
      ['Context', number(a.context) + (a.window ? ' / ' + number(a.window) : '')],
      ['Cost', scalar(a.cost) || 'Unavailable']))
  if (Number.isFinite(a.context) && a.window > 0) {
    const meter = el('progress', 'ip-meter')
    meter.max = a.window
    meter.value = a.context
    meter.setAttribute('aria-label', 'Context used')
    view.append(meter)
  }
  return view
}

function content(s) {
  const { a, own } = s
  switch (tabs[s.tab]) {
    case 'Overview': return overview(s)
    case 'Live Activity': return feed(s, s.events.filter(e => e.agent === a.id || e.target === a.id),
      'No activity captured yet.')
    case 'Task': return task(s)
    case 'Files': return files(s)
    case 'Changes': {
      const edits = own.filter(e => changed(e) || e.kind === 'edit' || e.diff)
      return box('ip-content', edits.length && !edits.some(e => e.diff) ?
        note(edits.some(e => e.source === 'local') && s.ui.preview ?
          'Expand an edit and choose Preview to check for a captured patch.' : 'No patch was provided.') : null,
        feed(s, edits, 'No edits captured.'))
    }
    case 'Terminal': return feed(s, own.filter(e => failed(e) || e.command || e.output ||
      /^(command|test|build)(_|$)/.test(e.kind)), 'No commands, tests or failures captured.')
    case 'Communications': return feed(s, s.events.filter(e =>
      (e.agent === a.id || e.target === a.id) &&
      (e.target || ['communication', 'message', 'spawn', 'wait', 'agent_spawned'].includes(e.kind))),
      'No messages or handoffs captured.')
    case 'Dependencies': return dependencies(s)
    case 'Statistics': return statistics(s)
  }
}

function draw(s, reset = false) {
  const scroll = s.body.scrollTop
  const anchor = !reset && scroll > 0 && [...s.body.querySelectorAll('details')].find(row =>
    row.getBoundingClientRect().bottom > s.body.getBoundingClientRect().top)
  const offset = anchor && anchor.getBoundingClientRect().top
  s.open = new Set([...s.body.querySelectorAll('details[open]')].map(row => row.dataset.event))
  s.body.replaceChildren(content(s))
  refreshAges(s)
  s.body.scrollTop = reset ? s.scroll.get(s.tab) || 0 : scroll
  if (anchor) {
    const replacement = [...s.body.querySelectorAll('details')].find(row => row.dataset.event === anchor.dataset.event)
    if (replacement) s.body.scrollTop += replacement.getBoundingClientRect().top - offset
  }
}

function switchTab(s, index) {
  if (s.tab !== index) s.scroll.set(s.tab, s.body.scrollTop)
  s.tab = index
  s.limit = 40
  for (let i = 0; i < tabs.length; i++) {
    const btn = s.nav.children[i]
    btn.tabIndex = i === index ? 0 : -1
    btn.setAttribute('aria-selected', String(i === index))
  }
  s.body.setAttribute('aria-labelledby', s.nav.children[index].id)
  draw(s, true)
}

function setup(container, s) {
  const close = button(null, () => s.ui.close(), 'close', 'ip-close')
  close.setAttribute('aria-label', 'Close agent inspector')
  s.title = el('h2')
  s.status = el('span', 'ip-state')
  const header = box('ip-header', box('ip-line',
    box('ip-avatar', icon('agent')), box('ip-who', s.title, s.status), close),
    box('ip-row', button('Follow', () => s.ui.follow(s.a.id), 'follow'),
      button('Pin', () => s.ui.pin(s.a.id), 'pin'),
      button('Customize', () => s.ui.customize(s.a.id), 'tune')))
  s.nav = box('ip-nav')
  s.nav.setAttribute('role', 'tablist')
  s.nav.setAttribute('aria-label', 'Agent details')
  s.body = box('ip-body')
  s.body.id = 'ip-panel'
  s.body.setAttribute('role', 'tabpanel')
  s.body.tabIndex = 0
  tabs.forEach((label, index) => {
    const btn = button(label, () => switchTab(s, index))
    btn.setAttribute('role', 'tab')
    btn.id = 'ip-tab-' + index
    btn.setAttribute('aria-controls', s.body.id)
    btn.addEventListener('keydown', event => {
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - 3,
        ArrowDown: index + 3, Home: 0, End: tabs.length - 1 }[event.key]
      if (next == null) return
      event.preventDefault()
      event.stopPropagation()
      const i = (next + tabs.length) % tabs.length
      s.nav.children[i].focus()
      switchTab(s, i)
    })
    s.nav.append(btn)
  })
  container.replaceChildren(box('ip-frame', header, s.nav, s.body))
}

export function renderInspector(container, a, agents, events, ui) {
  let s = views.get(container)
  if (!a) {
    views.delete(container)
    container.replaceChildren()
    return
  }
  const first = !s || s.a.id !== a.id || !container.contains(s.body)
  if (first) {
    s = { scroll: new Map(), tab: 0 }
    views.set(container, s)
    setup(container, s)
  }
  s.ui = ui
  const last = events.at(-1)
  const key = JSON.stringify([a, agents.map(b => [b.id, b.name, b.state, b.parent, b.target]),
    events.length, events[0]?.id, last?.id, last?.ts, last?.state, last?.detail])
  if (!first && s.key === key) {
    refreshAges(s)
    return
  }
  const selection = window.getSelection()
  if (!first && (s.body.matches(':active') || (selection && !selection.isCollapsed &&
      s.body.contains(selection.anchorNode)))) return
  Object.assign(s, { a, key, events, own: events.filter(e => e.agent === a.id && !['usage', 'model'].includes(e.kind)),
    byId: new Map(agents.map(b => [b.id, b])) })
  s.title.textContent = nameOf(a)
  s.title.title = nameOf(a)
  s.status.dataset.state = states.includes(a.state) ? a.state : 'unknown'
  s.status.textContent = [human(s.status.dataset.state), provider(a.source),
    a.role !== provider(a.source) && a.role].filter(Boolean).join(' · ')
  s.status.title = s.status.textContent
  if (first) switchTab(s, 0)
  else draw(s)
}
