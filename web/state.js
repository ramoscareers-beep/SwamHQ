// Pure projection. Every status, relationship and statistic comes from a record
// no later than the requested cursor. The renderer never mutates this model.
export const failures = new Set(['error','turn_failed','test_fail'])
export const finished = new Set(['completed','failed','interrupted'])
export const actionable = e => e.kind !== 'usage' && e.kind !== 'model'
export const leaf = path => path.split(/[\\/]/).pop()
export const clock = n => new Date(n*1000).toLocaleTimeString('en-GB',{hour12:false})
export const elapsed = n => n < 60 ? Math.floor(Math.max(n,0))+'s' : n < 3600 ? Math.floor(n/60)+'m' : Math.floor(n/3600)+'h '+Math.floor(n/60%60)+'m'
export const short = (s,n) => (s||'').length>n ? s.slice(0,n-1)+'…' : s||''
export const clamp = (v,a,b) => Math.min(b,Math.max(a,v))
export const color = {running:'#65eac2',approval:'#ffbe65',waiting:'#ffc771',failed:'#ff817d',completed:'#aebffa',unknown:'#a5afc4',quiet:'#a2aecb',interrupted:'#e59f9e'}
const providers = {local:'Codex', cloud:'Codex Cloud', claude:'Claude Code', antigravity:'Antigravity', demo:'Demo'}
export const provider = source => providers[source] || 'Unknown source'

const lifecycle = new Map([
  ['turn_started','running'], ['turn_completed','completed'], ['turn_failed','failed'],
  ['interrupted','interrupted'], ['approval','approval'], ['wait','waiting']
])
const grouped = new Set(['edit','read','command'])
const quietAfter = 300, alertWindow = 600
const countable = n => Number.isSafeInteger(n) && n>=0

// Imported history can arrive after live events even on the same poll.
// Preserve the source order for ties, especially turn boundaries.
function ordered(events) {
  for (let i=1;i<events.length;i++) {
    if (events[i].ts<events[i-1].ts) return [...events].sort((a,b)=>a.ts-b.ts)
  }
  return events
}

function groupFor(a) {
  return {
    id:a.project, source:a.source, name:a.projectName, cwd:a.cwd, agents:[], events:[], first:a.born, alerts:[], edits:new Map(),
    stats:{active:0,total:0,completed:0,waiting:0,approvals:0,failed:0,quiet:0,unknown:0,interrupted:0,
      disconnected:0,errors:0,tests:0,passed:0,rooms:{},tokens:0,reportedTokens:0,turns:0,files:0}
  }
}

function recordEdit(g,e,now,shared) {
  for (const path of e.files || []) {
    const key=/^[a-z]:[\\/]/i.test(path) ? path.toLowerCase().replaceAll('\\','/') : path
    const last=g.edits.get(key)
    if (last && e.ts-last.ts<180 && last.agent!==e.agent && now-e.ts<alertWindow) {
      // Collapse bursts to the latest evidence for a file and pair.
      const ids=[last.agent,e.agent]
      const pair=[...ids].sort().join('/')
      const alertKey=g.id+'\0'+key+'\0'+pair
      const alert=shared.get(alertKey) || {}
      if (!shared.has(alertKey)) {
        g.alerts.push(alert)
        shared.set(alertKey,alert)
      }
      Object.assign(alert,{
        title:'Shared edit · '+leaf(path), hint:'Potential', ids, ts:e.ts, since:last.ts, files:[path],
        text:'Two confirmed patches touched '+leaf(path)+' within '+elapsed(e.ts-last.ts)+'. Review both changes for overlap. The cause of any failure is unconfirmed.'
      })
    }
    g.edits.set(key,e)
  }
}

function observeUsage(a,e) {
  // These are cumulative counters. Prefer an explicit per-thread reading
  // over an unscoped total, even when a usage/limits notification follows it.
  if (countable(e.tokens) && (e.scope==='thread' || a.tokenScope!=='thread')) {
    if (a.tokens!==e.tokens && !finished.has(a.state)) a.last=e.ts
    a.tokens=e.tokens
    a.tokenScope=e.scope || 'reported'
  }
  if (countable(e.context)) a.context=e.context
  if (countable(e.window) && e.window) a.window=e.window
}

function failureKey(e) {
  // Sanitized terminal labels often omit script arguments. Do not treat a
  // generic 'Terminal' label alone as proof that two commands were identical.
  if (e.test) return 'test/'+e.test
  if (!e.command || e.command==='Terminal') return ''
  return e.command+'\0'+(e.files || []).join('\0')
}

function applyEvent(a,e,g,now,shared) {
  if (e.model) a.model=e.model
  if (e.kind==='usage') observeUsage(a,e)
  if (!actionable(e)) return
  g.events.push(e)
  const s=g.stats
  if (e.kind==='turn_completed') s.turns++
  if (e.kind==='test_pass' || e.kind==='test_fail') s.tests++
  if (e.kind==='test_pass') s.passed++
  if (e.kind==='edit') recordEdit(g,e,now,shared)

  const state=e.state || lifecycle.get(e.kind)
  // Output from an earlier command may arrive after a terminal record.
  // Keep it in the evidence feed without putting the agent back on the floor.
  if (finished.has(a.state) && !state) return
  if (e.kind==='turn_started' || finished.has(a.state) && state==='running') {
    a.task='';a.attempts=0;a.unresolved=false;a.turn=e.ts;a.failedTool=''
  }
  if (e.kind==='task') a.task=e.detail || a.task
  if (failures.has(e.kind) || state==='failed') {
    const key=failureKey(e)
    a.errors++
    a.attempts = key && a.failedTool===key ? a.attempts+1 : 1
    a.unresolved=e
    a.failedTool=key
  } else if (a.unresolved && (e.kind==='test_pass' || e.result==='Exit 0')) {
    const key=failureKey(e)
    if ((key && key===a.failedTool) || (e.kind==='test_pass' && a.unresolved.kind==='test_fail' && !key && !a.failedTool)) {
      a.unresolved=false;a.attempts=0;a.failedTool=''
    }
  }
  if (state) a.state=state
  else if (e.kind!=='created' && e.kind!=='progress' && e.kind!=='error') a.state='running'
  if (e.room) a.room=e.room
  a.count = a.kind===e.kind && e.ts-a.ts<=10 && grouped.has(e.kind) ? a.count+1 : 1
  a.ts=a.last=e.ts
  a.kind=e.kind
  a.target=e.target
  a.caption=e.caption || e.kind
  a.tool=e.tool
  if (a.count>1) a.caption+=' ×'+a.count
}

// A wait graph has one outgoing edge per observed target. Walk each chain
// once, including indirect cycles. Keep the overlay link to an actual edge.
function dependencies(g,index) {
  const done=new Set()
  for (const start of g.agents) {
    if (start.state!=='waiting' || !start.target || done.has(start.id)) continue
    const path=new Map()
    let a=start
    while (a?.state==='waiting' && a.target && !done.has(a.id)) {
      const next=index.get(a.target)
      if (!next || next.project!==g.id || next.id===a.id) break
      if (next.state==='completed') {
        g.alerts.push({ids:[a.id,next.id],title:'Waiting on a completed agent',ts:Math.max(a.ts,next.ts),
          hint:'Potential',text:'The last wait targets an agent with a completed turn. Check the handoff in the original session.'})
        break
      }
      path.set(a.id,a)
      if (path.has(next.id)) {
        const cycle=[...path.values()].slice([...path.keys()].indexOf(next.id))
        g.alerts.push({ids:[a.id,next.id],cycle:cycle.map(v=>v.id),title:'Possible circular wait',
          ts:Math.max(...cycle.map(v=>v.ts)),hint:'Potential',
          text:cycle.map(v=>v.name).join(' → ')+' → '+next.name+'. Review the recorded wait targets and current replies in the original session.'})
        break
      }
      a=next
    }
    for (const id of path.keys()) done.add(id)
    done.add(start.id)
  }
}

function finalize(a,g,now,connected,scanStale,index) {
  const s=g.stats
  const tracked = a.source==='cloud'?a.session:a.id
  a.disconnected = a.source!=='demo' && (scanStale || !!connected && !connected.has(tracked))
  if (a.disconnected) s.disconnected++
  if (!finished.has(a.state)) {
    if (a.disconnected) {
      a.state='unknown';a.caption='Source unavailable';a.target=null
    } else if (now-a.last>quietAfter && a.state==='running') {
      a.state='quiet';a.caption='No recent events';a.target=null
    }
  }
  if (a.target && index.has(a.target)) a.caption+=' · '+index.get(a.target).name
  if (a.state==='running') s.active++
  if (a.state==='completed') s.completed++
  if (a.state==='failed') s.failed++
  if (a.state==='interrupted') s.interrupted++
  if (a.state==='unknown') s.unknown++
  if (a.state==='quiet' || a.state==='unknown') s.quiet++
  if (a.state==='waiting') s.waiting++
  const r=s.rooms[a.room]??={active:0,errors:0}
  if (a.state==='running') r.active++
  if (countable(a.tokens)) {s.tokens+=a.tokens;s.reportedTokens++}
  if (a.state==='approval') {
    s.approvals++
    g.alerts.push({ids:[a.id],title:'Input requested',hint:'Recorded',ts:a.ts,
      text:'A request for input was recorded. Check the original session for its current status.'})
  }
  if (a.unresolved && now-a.unresolved.ts<alertWindow && !['completed','interrupted'].includes(a.state)) {
    const e=a.unresolved
    s.errors++
    const room=s.rooms[e.room||a.room]??={active:0,errors:0}
    room.errors++
    const advice=e.result?.startsWith('Exit ') ? 'Inspect the terminal record. A nonzero exit can also mean a search found no match.' : 'Check the captured event in the agent activity feed.'
    g.alerts.push({ids:[a.id],title:(a.attempts>1?a.attempts+' failures · ':'')+(e.caption||'Failure recorded'),
      ts:e.ts,hint:'Recorded',text:[e.command,e.result,e.output,advice].filter(Boolean).join(' · ')})
  }
}

export function project(data,now,settings={},health) {
  const index=new Map(), groups=new Map(), shared=new Map()
  const connected=health?.connected ? new Set(health.connected) : null
  const stale=Number.isFinite(health?.scanned) && now-health.scanned>15
  for (const item of data.agents) {
    if (item.born>now || index.has(item.id)) continue
    const custom=settings.users?.[item.id] || {}
    const a={...item, name:custom.name || item.name, appearance:custom.look || 0,
      state:'unknown', ts:item.born, room:item.parent?'lobby':'lead', caption:'No activity recorded',
      kind:'created', errors:0, attempts:0, last:item.born, task:item.task || '', count:0}
    index.set(item.id,a)
    if (!groups.has(a.project)) groups.set(a.project,groupFor(a))
    const g=groups.get(a.project)
    g.first=Math.min(g.first,a.born)
    g.agents.push(a)
  }
  const seen=new Set()
  for (const e of ordered(data.events)) {
    if (e.ts>now) break
    const a=index.get(e.agent)
    if (!a || e.project && e.project!==a.project || e.source && e.source!==a.source) continue
    if (e.id) {
      if (seen.has(e.id)) continue
      seen.add(e.id)
    }
    applyEvent(a,e,groups.get(a.project),now,shared)
  }
  for (const g of groups.values()) {
    // A child log can arrive first and use a separate working directory.
    const lead=g.agents.find(a=>!a.parent && a.cwd)
    if(lead){g.name=lead.projectName;g.cwd=lead.cwd}
    g.agents.sort((a,b)=>b.last-a.last)
    g.stats.total=g.agents.length
    g.stats.files=g.edits.size
    for (const a of g.agents) finalize(a,g,now,connected,stale,index)
    dependencies(g,index)
    g.alerts.sort((a,b)=>b.ts-a.ts)
    g.last=g.agents[0].last
    // Retained logs can cover months. Keep quiet agents in history and the
    // directory without placing every past session in the live office.
    g.roster=g.agents.filter(a=>!a.disconnected && a.state!=='quiet' && (finished.has(a.state) ? now-a.ts<12 :
      a.state==='unknown' ? now-a.ts<30 : true))
  }
  return {groups:[...groups.values()].sort((a,b)=>b.stats.active-a.stats.active||b.last-a.last),index}
}
