// These are read-only projections of the same cursor used by the office.
import {createOffice, rooms, WIDTH, HEIGHT} from './office.js'
import {createPeople} from './people.js'
import {clock, color, failures, provider} from './state.js'

const states = new WeakMap()
const departments = new Map(rooms.map(r => [r.id, r]))
const fmt = n => n.toLocaleString()
const count = (n, what) => fmt(n)+' '+what+(n===1?'':'s')
const byBirth = (a,b) => a.born-b.born || a.id.localeCompare(b.id)
const md = ts => new Date(ts*1000).toLocaleDateString(undefined,{month:'short',day:'numeric'})
const when = ts => md(ts)+' · '+clock(ts)
const put = (n,v) => { if (n.textContent!==String(v)) n.textContent = String(v) }

function element(tag,cls,...children){
  const el = document.createElement(tag)
  if(cls) el.className=cls
  el.append(...children.filter(v=>v!=null))
  return el
}
const row=(cls,...items)=>element('div',cls,...items)
const text=(cls,value)=>element('span',cls,value)
function button(cls,title,fn,...items){
  const b=element('button',cls,...items)
  b.type='button'
  b.title=title
  b.onclick=fn
  return b
}
function badge(value,tint){
  const b=text('v-badge',value)
  b.style.setProperty('--ink',tint||'#a1b5cf')
  return b
}
function face(a){
  // The same renderer and seed as the office, drawn at rest for a directory photo.
  const c=element('canvas','v-portrait')
  c.width=28;c.height=28
  const ctx=c.getContext('2d'),spot=rooms[0].spots[0]
  ctx.translate(14-spot.x,26-spot.y)
  createPeople().draw(ctx,[{...a,room:rooms[0].id,state:'quiet',kind:null}],0,0,{professional:true})
  return c
}
function header(name,title,controls){
  return row('v-header',row('v-title',text('v-label',name),element('h2',null,title)),controls)
}
function toggle(values,initial,select){
  const bar=row('v-toggle')
  for(const [key,value] of values){
    const b=button('',value,()=>{
      for(const el of bar.children)el.setAttribute('aria-pressed',String(el===b))
      select(key)
    },value)
    b.setAttribute('aria-pressed',String(key===initial))
    bar.append(b)
  }
  return bar
}

// A stable DOM lets people click while the feed continues to update.
function makeCampus(s){
  s.summary=row('v-summary')
  s.body=row('v-campus')
  s.office=createOffice()
  s.tiles=new Map()
  return [header('All projects','Campus',s.summary),s.body]
}
function campus(s){
  const {groups}=s
  const all=k=>groups.reduce((n,g)=>n+g.stats[k],0)
  put(s.summary,`${count(groups.length,'office')}   /   ${all('active')} active   /   ${all('approvals')} awaiting input`)
  const ids=new Set(groups.map(g=>g.id))
  for(const [id,t] of s.tiles)if(!ids.has(id)){t.card.remove();s.tiles.delete(id)}
  for(const g of groups){
    let item=s.tiles.get(g.id)
    if(!item){
      const img=element('canvas','v-floor')
      img.width=WIDTH;img.height=HEIGHT
      const top=row('v-tile-head'),bottom=row('v-tile-foot')
      const card=button('v-tile','View '+g.name,()=>s.ui.project(g.id),top,img,bottom)
      s.body.append(card)
      item={card,img,top,bottom}
      s.tiles.set(g.id,item)
    }
    const {card,top,img,bottom}=item
    card.classList.toggle('v-current',s.g?.id===g.id)
    const st=g.stats,e=g.events.at(-1)
    const from=g.agents.find(a=>a.id===e?.agent)
    const key=JSON.stringify([g.name,st.active,st.total,st.waiting,st.errors,st.failed,st.approvals,st.quiet,st.disconnected,e?.id,from?.name,
      g.roster.map(a=>[a.id,a.room,a.appearance,a.kind,a.state])])
    if(key===item.key)continue
    item.key=key
    const active=st.active>0
    const status=st.approvals?'Input requested':active?'Running':st.waiting?'Waiting':
      st.disconnected===st.total?'Disconnected':st.quiet?'Quiet or unknown':'No active turn'
    top.replaceChildren(row('v-cut',text('v-label',provider(g.source)),element('h3','v-ellipsis',g.name)),
      badge(status,st.approvals||st.waiting&&!active?color.waiting:active?color.running:color.quiet))
    const ctx=img.getContext('2d')
    ctx.clearRect(0,0,WIDTH,HEIGHT)
    const time=new Date(s.ui.now*1000).getHours()
    const options={now:s.ui.now,officeName:g.name,hour:time,night:time>=18||time<7,professional:true}
    s.office.draw(ctx,0,st,options)
    createPeople().draw(ctx,g.roster,0,0,options)
    const meta=row('v-tile-meta')
    for(const [value,label] of [[st.active,'Active'],[st.total,'Agents'],[st.errors,'Errors'],[st.approvals,'Input']]){
      meta.append(row('',element('strong','',value),text('v-label',label)))
    }
    const latest=e?`${from?.name||'Agent'} · ${e.caption}`:'No activity recorded'
    bottom.replaceChildren(meta,row('v-tile-action',text('v-ellipsis',latest),text('v-arrow','↗')))
    bottom.title=latest
    card.title=provider(g.source)+' · '+(g.cwd||g.name)+' · Open office'
  }
  if(!groups.length)put(s.summary,'No projects at this time')
}

function makeTree(s){
  const query=element('input','v-input')
  query.type='search'
  query.placeholder='Find an agent, role or model'
  query.setAttribute('aria-label','Filter agents by name, role, ID, model, status or activity')
  s.scope='all';s.query='';s.collapsed=new Set()
  s.nodes=new Map()
  query.oninput=()=>{s.query=query.value.toLowerCase().trim();tree(s)}
  const options=toggle([['all','All'],['floor','On floor'],['alert','Alerts']],s.scope,scope=>{
    s.scope=scope
    tree(s)
  })
  s.summary=row('v-summary')
  s.body=row('v-tree')
  return [header(s.g.name,'Agent hierarchy',row('v-controls',query,options)),s.summary,s.body]
}
function makeNode(s,a){
  const id=a.id
  const main=button('v-node-main',a.id,()=>s.ui.select(id))
  const foot=row('v-node-foot')
  const node=row('v-node',main,foot)
  s.nodes.set(id,{node,main,foot})
  return node
}
function updateNode(s,a,index,n,match,onFloor){
  const ref=s.nodes.get(a.id)
  const {main,node,foot}=ref
  const target=index.get(a.target), parent=index.get(a.parent)
  const closed=s.collapsed.has(a.id)
  node.classList.toggle('v-chosen',a.id===s.selected)
  node.classList.toggle('v-context',!match)
  main.setAttribute('aria-pressed',String(a.id===s.selected))
  const key=JSON.stringify([a.name,a.state,a.kind,a.caption,a.target,a.appearance,a.role,target?.name,parent?.name,n,closed,onFloor])
  if(key===node.dataset.key)return
  node.dataset.key=key
  const dot=badge(a.state,color[a.state])
  const identity=row('v-cut',row('v-name',element('strong','v-ellipsis',a.name),dot),
    text('v-ellipsis v-small',a.role||provider(a.source)))
  if(!ref.face||ref.look!==a.appearance){
    ref.face=face(a)
    ref.look=a.appearance
  }
  main.replaceChildren(row('v-who',ref.face,identity),text('v-ellipsis v-activity',a.caption))
  main.title=a.name+' · '+a.id+'\n'+a.caption+(parent?'\nParent · '+parent.name:'')
  foot.replaceChildren()
  if(n){
    const branch=button('v-link','Expand or collapse direct children',()=>{
      if(s.collapsed.has(a.id))s.collapsed.delete(a.id)
      else s.collapsed.add(a.id)
      tree(s)
    },(closed?'▸ ':'▾ ')+count(n,'report'))
    branch.setAttribute('aria-expanded',String(!closed))
    foot.append(branch)
  }
  if(target&&target!==a){
    const jump=button('v-link v-ellipsis','Inspect '+target.name,()=>s.ui.select(target.id),
      (a.state==='waiting'?'Wait · ':'↗ ')+target.name)
    jump.classList.add('v-target')
    foot.append(jump)
  }
  if(!n&&!target){
    if(parent)foot.append(button('v-link v-ellipsis','Inspect parent '+parent.name,()=>s.ui.select(parent.id),'↑ '+parent.name))
    else foot.append(text('v-ellipsis',departments.get(a.room)?.label||provider(a.source)))
  }
  foot.append(onFloor?button('v-link v-end','Follow '+a.name,()=>s.ui.follow(a.id),'Follow ↗'):
    button('v-link v-end','Replay at '+when(a.ts),()=>s.ui.seek(a.ts),'Replay ↶'))
}

function tree(s){
  const {g}=s
  const index=new Map(g.agents.map(a=>[a.id,a]))
  const onFloor=new Set(g.roster.map(a=>a.id))
  const alerts=new Set(g.alerts.flatMap(note=>note.ids))
  const matches=new Set(),visible=new Set()
  for(const a of g.agents){
    if(s.scope==='floor'&&!onFloor.has(a.id)||s.scope==='alert'&&!alerts.has(a.id))continue
    if(s.query&&![a.name,a.role,a.id,a.state,a.model,a.caption,a.path,a.tool,a.parent,index.get(a.parent)?.name]
      .some(v=>v&&v.toLowerCase().includes(s.query)))continue
    matches.add(a.id)
    // Include the lineage of search results without treating it as a direct match.
    let p=a
    while(p&&!visible.has(p.id)){visible.add(p.id);p=index.get(p.parent)}
  }
  const roots=[],children=new Map()
  for(const a of g.agents.filter(a=>visible.has(a.id)).sort(byBirth)){
    if(!index.has(a.parent)||a.parent===a.id)roots.push(a)
    else {
      if(!children.has(a.parent))children.set(a.parent,[])
      children.get(a.parent).push(a)
    }
  }
  const key=JSON.stringify([[...visible].sort().map(id=>[id,index.get(id).parent]),[...s.collapsed]])
  if(key!==s.key){
    s.key=key
    for(const id of s.nodes.keys())if(!visible.has(id))s.nodes.delete(id)
    const seen=new Set()
    function branch(a){
      if(seen.has(a.id))return null
      seen.add(a.id)
      const node=s.nodes.get(a.id)?.node || makeNode(s,a)
      const list=children.get(a.id)
      if(!list?.length)return node
      const grid=row('v-children')
      for(const child of list){
        const nested=branch(child)
        if(nested)grid.append(nested)
      }
      grid.hidden=s.collapsed.has(a.id)
      return row('v-branch',node,grid)
    }
    const forest=roots.map(a=>branch(a))
    for(const id of visible)if(!seen.has(id))forest.push(branch(index.get(id)))
    s.body.replaceChildren(...forest)
    if(!forest.length)s.body.append(row('v-empty',g.agents.length?'No matching agents':'No agents at this time'))
  }
  for(const id of visible)updateNode(s,index.get(id),index,children.get(id)?.length,matches.has(id),onFloor.has(id))
  if(s.selected!==s.lastSelection){
    s.lastSelection=s.selected
    s.nodes.get(s.selected)?.node.scrollIntoView({block:'nearest'})
  }
  put(s.summary,`${matches.size} of ${count(g.agents.length,'agent')}   /   ${onFloor.size} on floor   /   ${g.stats.waiting} waiting   /   ${g.stats.approvals} awaiting input`)
}

function makeAnalytics(s){
  s.range=s.ui.now-s.g.first<900?0:3600
  s.metric='all'
  const choose=toggle([[900,'15m'],[3600,'1h'],[28800,'8h'],[0,'All']],s.range,r=>{s.range=r;analytics(s)})
  const metric=toggle([['all','Events'],['errors','Errors'],['edit','Edits'],['done','Turns completed']],s.metric,m=>{
    s.metric=m;analytics(s)
  })
  s.summary=row('v-figures')
  s.chart=row('v-chart')
  s.caption=row('v-axis')
  s.description=row('v-summary')
  s.list=row('v-breakdowns')
  return [header(s.g.name,'Activity report',choose),s.summary,
    row('v-block',row('v-header',element('h3','','Activity over time'),metric),s.description,s.chart,s.caption),
    s.list]
}
function ranking(title,values,tint){
  const block=row('v-block',element('h3','',title))
  const top=values[0]?.value
  for(const {label,value,select,col,detail} of values){
    const bar=row('v-bar')
    bar.style.setProperty('--width',(value/top*100)+'%')
    bar.style.setProperty('--ink',col||tint)
    const items=[text('v-ellipsis',label),bar,element('strong','',fmt(value))]
    const item=select?button('v-rank',detail||label,select,...items):row('v-rank',...items)
    if(detail)item.title=detail
    block.append(item)
  }
  if(!values.length)block.append(row('v-empty','No records in this interval'))
  return block
}
function analytics(s){
  const g=s.g,now=s.ui.now
  const events=g.events
  const index=new Map(g.agents.map(a=>[a.id,a]))
  const last=events.at(-1)
  const start=s.range?now-s.range:Math.min(g.first,events[0]?.ts??now)
  const span=Math.max(.001,now-start)
  const key=JSON.stringify([s.metric,s.range,events.length,last?.id,Math.floor(now),g.agents.map(a=>a.name)])
  if(key===s.key)return
  s.key=key
  const bins=Array.from({length:48},()=>({value:0}))
  const rooms=new Map(),names=new Map(),files=new Map(),milestones=[]
  let errors=0,turns=0,tests=0,passed=0,total=0
  const plus=(map,k)=>map.set(k,(map.get(k)||0)+1)
  for(let i=events.length-1;i>=0;i--){
    const e=events[i]
    if(e.ts<start)break
    if(e.ts>now)continue
    const failed=failures.has(e.kind)
    const done=e.kind==='turn_completed'
    if(failed)errors++
    if(done)turns++
    if(['test_pass','test_fail'].includes(e.kind))tests++
    if(e.kind==='test_pass')passed++
    if(e.kind==='edit')for(const f of e.files||[])plus(files,/^[a-z]:[\\/]/i.test(f)?f.toLowerCase().replaceAll('\\','/'):f)
    plus(rooms,e.room||'none')
    plus(names,e.agent)
    if(milestones.length<8&&(failed||done||['spawn','approval','build','test_pass'].includes(e.kind)))milestones.push(e)
    if(s.metric==='all'||s.metric==='errors'&&failed||s.metric==='edit'&&e.kind==='edit'||s.metric==='done'&&done){
      total++
      const bin=bins[Math.min(bins.length-1,Math.floor((e.ts-start)/span*bins.length))]
      bin.value++
      bin.ts=e.ts
    }
  }
  const pair=(n,label,c)=>row('v-figure',badge(label,c),element('strong','',n))
  s.summary.replaceChildren(pair(fmt(turns),'Turns completed','#65eac2'),pair(fmt(files.size),'Files changed','#75c9f8'),
    pair(fmt(errors),'Error events','#ff9387'),pair(tests?fmt(passed)+' / '+fmt(tests):'—','Test commands passed','#c6a3fa'))
  const max=Math.max(0,...bins.map(bin=>bin.value))
  const width=span/bins.length
  const caption=`${fmt(total)} in range   /   Peak ${max} per bar   /   Select a bar to replay`
  put(s.description,caption)
  const tint={all:'#65eac2',edit:'#75c9f8',errors:'#ff9387',done:'#c6a3fa'}
  s.chart.style.setProperty('--ink',tint[s.metric])
  for(const [i,bin] of bins.entries()){
    let b=s.chart.children[i]
    if(!b){
      b=button('v-bin','',()=>s.ui.seek(Number(b.dataset.ts)))
      s.chart.append(b)
      b.onmouseenter=b.onfocus=()=>put(s.description,b.title)
      b.onmouseleave=b.onblur=()=>put(s.description,s.description.dataset.caption)
    }
    b.dataset.ts=bin.ts??''
    b.disabled=!bin.value
    b.title=when(start+i*width)+' – '+when(start+(i+1)*width)+'  ·  '+count(bin.value,'event')
    b.setAttribute('aria-label',b.title)
    b.style.setProperty('--height',bin.value?Math.max(2,100*bin.value/max)+'%':'0%')
    if(b.matches(':hover,:focus'))put(s.description,b.title)
  }
  s.description.dataset.caption=caption
  s.caption.replaceChildren(text('',when(start)),text('',clock(start+span/2)),text('',when(now)))
  const desc=([,a],[,b])=>b-a
  const areas=[...rooms].sort(desc).map(([key,value])=>{
    const room=departments.get(key)
    return {value,label:room?.label||'Unassigned',col:room?.color}
  })
  const agents=[...names].sort(desc).slice(0,8).map(([id,value])=>({
    label:index.get(id)?.name||id,value,select:()=>s.ui.select(id),detail:`Inspect ${index.get(id)?.name||id} · ${id}`
  }))
  const listKey=JSON.stringify([areas,agents,milestones.map(e=>e.id)])
  if(s.listKey===listKey || s.list.matches(':active,:focus-within'))return
  s.listKey=listKey
  const latest=row('v-block',element('h3','','Recent milestones'))
  for(const e of milestones)latest.append(button('v-milestone',when(e.ts)+' · Replay',()=>s.ui.seek(e.ts),
    text('v-label',clock(e.ts)),text('v-ellipsis',(index.get(e.agent)?.name||'Agent')+' · '+e.caption),text('v-arrow','↶')))
  if(!milestones.length)latest.append(row('v-empty','No milestones in this interval'))
  s.list.replaceChildren(ranking('Events by department',areas,'#8296be'),
    ranking('Most active by event count',agents,'#65eac2'),latest)
}

export function renderViews(container,mode,groups,group,selected,ui){
  let s=states.get(container)
  if(!group&&mode!=='campus'){
    states.delete(container)
    container.replaceChildren(row('v-empty','No project at this time'))
    return
  }
  const id=mode==='campus'?mode:mode+'-'+group.id
  const fresh=s?.id!==id||!container.contains(s?.wrap)
  if(fresh){
    s={id,wrap:row('v-wrap')}
    states.set(container,s)
  }
  Object.assign(s,{groups,g:group,selected,ui})
  if(fresh){
    const make=mode==='campus'?makeCampus:mode==='hierarchy'?makeTree:makeAnalytics
    s.wrap.append(...make(s))
    container.replaceChildren(s.wrap)
    container.scrollTop=0
  }
  if(mode==='campus')campus(s)
  else if(mode==='hierarchy')tree(s)
  else analytics(s)
}
