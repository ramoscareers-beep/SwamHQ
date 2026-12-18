import {createScene} from './scene.js'
import {project,clock,elapsed,color,clamp,failures,finished,actionable,leaf,provider} from './state.js'
import {createDemo} from './demo.js'
import {createSound} from './sound.js'
import {renderInspector} from './inspect.js'
import {renderViews} from './views.js'
import {rooms} from './office.js'
import {icon,setup} from './icons.js'

const $=id=>document.getElementById(id)
const node=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n}
const button=(text,fn,cls='action')=>{const b=node('button',cls,text);b.onclick=fn;return b}
const h=text=>node('h3','',text)
const p=text=>node('p','',text)
const wall=()=>Date.now()/1000
const localKey='SwamHQ-1'
let preferences={}
try{preferences=JSON.parse(localStorage.getItem(localKey))||{}}catch{}
const settings={officeName:'SwamHQ',captions:'Normal',speed:1,size:1.12,professional:false,light:'Local time',
  map:false,autoMap:true,edge:false,bubbleSeconds:10,fps:60,users:{},ambient:18,activity:32,notifications:35,alerts:40,music:0,
  ...preferences}
const save=()=>{try{localStorage.setItem(localKey,JSON.stringify(settings))}catch{}}
const real={agents:[],events:[]}
const start=new URLSearchParams(location.search)
let initialTime=Number(start.get('at'))
let source=real, cursor=0,health={},online=false,simulation=false,demoStart=0,ready=false
let mode='office',selected=null,projectId=start.has('project')?null:settings.projectId,live=true,playing=false,now=wall(),from=0,to=0,span=900
let group,groups=[],index=new Map(),panel,links=false,director=false,sound=false,timeout,prevNow=0
let prevProject=null,queued=[],requestId=0,lastRender=0,older=null,loadingHistory=false
const soundbox=createSound()
const ui={select,follow,project:chooseProject,close:clear,seek,customize,preview,pin,
  get now(){return now},mail:showMail,clear:()=>{clear();dismiss()},stopDirector:()=>{director=false},
  zoom(percent,id,room){
    if($('fit').textContent!==percent+'%')$('fit').textContent=percent+'%'
    const caption=director?'Director':id?'Following':room?rooms.find(r=>r.id===room)?.label:'Camera'
    const name=$('camera').querySelector('span')
    if(caption!==name.textContent)name.textContent=caption
  }}
setup()
const scene=createScene($('scene'),ui)
function updateBrand(){
  if(settings.officeName!=='SwamHQ')$('title').textContent=settings.officeName
  else $('title').replaceChildren('Swam',node('span','','HQ'))
}
updateBrand()
const api=async path=>{
  const res=await fetch('/api/'+path,{headers:{'X-SwamHQ':'observer'},cache:'no-store',signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw new Error('Connection unavailable')
  return res.json()
}
function notice(text){
  clearTimeout(timeout);$('notice').hidden=false;$('notice').textContent=text
  timeout=setTimeout(()=>$('notice').hidden=true,3200)
}
function currentEvents(){
  const end=simulation?Math.min(demoStart+600,wall()):wall()
  return source.events.filter(e=>e.project===group?.id && e.ts<=end && actionable(e))
}
async function poll(){
  try{
    const data=await api('events?after='+cursor)
    health=data.health
    online=!!health.scanned && data.now-health.scanned<15 && !health.error
    if(data.reset){
      real.events=data.events
      real.agents=data.agents
      older=data.older||null
    }else if(data.events.length){
      if(data.agents.length)real.agents=data.agents
      // History can arrive after live events during a cold start.
      const last=real.events.at(-1)?.ts||0
      const fresh=data.events.filter(e=>e.ts>=last-2 && e.ts>=data.now-8 && actionable(e))
      if(live&&!simulation)queued.push(...fresh)
      real.events.push(...data.events)
      if(data.events.some(e=>e.ts<last) || data.events.some((e,i)=>i && e.ts<data.events[i-1].ts))
        real.events.sort((a,b)=>a.ts-b.ts)
      if(real.events.length>70000&&live&&!loadingHistory&&!real.extended)cursor=-1
    }
    if(!ready&&initialTime>0&&initialTime<data.now&&real.agents.some(a=>a.born<=initialTime)){
      now=initialTime;initialTime=0;live=false
      if(now<data.now-span)span=0
      scene.clear()
    }
    cursor=cursor===-1?0:data.cursor;ready=true
  }catch{online=false}
  try{if(!simulation&&!playing)render()}finally{setTimeout(poll,document.hidden?4000:1100)}
}
function render(){
  if(live)now=wall()
  const result=project(source,now,settings,!simulation&&live?health:null)
  groups=result.groups;index=result.index
  group=groups.find(g=>g.id===projectId)
  if(!group&&groups.length){
    const wanted=start.get('project')
    group=groups.find(g=>g.id===wanted)||groups.find(g=>g.name.toLowerCase()===wanted?.toLowerCase())||
      groups.find(g=>g.name.toLowerCase()!=='swamhq'&&g.stats.active)||
      groups.find(g=>g.name.toLowerCase()!=='swamhq')||groups[0]
    projectId=group.id
  }
  const sameProject=prevProject===group?.id
  const newEvents=!group||!sameProject?[]:live&&!simulation?queued.filter(e=>e.project===group?.id):
    (playing||live)&&now>prevNow&&now-prevNow<20?group.events.filter(e=>e.ts>prevNow&&e.ts<=now).slice(-80):[]
  queued=[];prevNow=now;prevProject=group?.id
  document.body.classList.toggle('demo',simulation)
  document.body.dataset.state=!live?'replay':simulation?'demo':online?'live':'offline'
  $('monitor').querySelector('strong').textContent=simulation?live?'DEMO · EXIT':'DEMO REPLAY':!live?'REPLAY':online?'LIVE':ready?'OFFLINE':'LINKING'
  const loading=health.pending>0&&!simulation
  $('health').querySelector('span').textContent=loading?'Indexing…':'Sources'
  $('health').title=loading?'Still indexing history. Roster counts are provisional.':'Integration health and data sources'
  $('live').querySelector('span').textContent=simulation?(live?'Exit demo':'Demo now'):!live?'Go live':online?'Live':'Retrying'
  $('projectName').textContent=group?.name||'No projects'
  $('projectProvider').textContent=group?provider(group.source):''
  $('project').title=group?provider(group.source)+' · '+(group.cwd||group.name):'Switch project'
  $('time').textContent=clock(now)
  $('time').title=new Date(now*1000).toLocaleString()
  for(const b of document.querySelectorAll('[data-view]'))b.classList.toggle('active',b.dataset.view===mode)
  $('floor').hidden=mode!=='office';$('views').hidden=mode==='office';$('officeTools').hidden=mode!=='office'
  $('links').classList.toggle('active',links)
  const s=group?.stats||{}
  $('roster').textContent=(s.total||0)+(s.total===1?' agent':' agents')
  const counts=[['running',s.active],['waiting',s.waiting],['completed',s.completed],['interrupted',s.interrupted],['quiet',(s.quiet||0)-(s.unknown||0)],['unknown',s.unknown],['failed',s.failed],['requests',s.approvals]]
  const countKey=JSON.stringify(counts)
  if($('stats').dataset.key!==countKey){
    $('stats').dataset.key=countKey
    $('stats').replaceChildren(...counts.filter(([,n],i)=>i<4||n).map(([k,v])=>{
      const el=node('span');el.append(node('b','',String(v||0)),k);return el
    }))
  }
  $('warnings').classList.toggle('alert',!!group?.alerts.length)
  $('warnings').querySelector('span').textContent='Alerts'+(group?.alerts.length?' '+group.alerts.length:'')
  const roster=group?.roster||[]
  const welcome=!group&&ready
  const showMessage=!ready&&!simulation?'Connecting to the local observer…':
    !online&&!simulation&&live?'Observer disconnected · showing the last snapshot':
    !group?'Waiting for agent activity':
    loading?'Indexing history · counts may change as older events load.':
    !roster.length?s.disconnected===s.total?'Only saved activity is available.':'No agents on the floor.':''
  $('empty').hidden=!showMessage
  $('empty').classList.toggle('welcome',welcome)
  $('emptyStatus').textContent=showMessage
  $('emptyIntro').hidden=$('checkSources').hidden=!welcome
  $('tryDemo').hidden=simulation||!live||!!roster.length||loading
  $('reviewAgents').hidden=!group||!!roster.length||loading
  const employee=index.get(selected)
  $('inspector').hidden=!employee
  if(employee) renderInspector($('inspector'),employee,group.agents,group.events,ui)
  else renderInspector($('inspector'),null)
  if(mode!=='office'&&group)renderViews($('views'),mode,groups,group,selected,ui)
  if(!group)$('views').replaceChildren(p('No recorded sessions available.'))
  scene.update({agents:roster,now,settings,stats:s,selected,links,paused:!live&&!playing,director,
    newEvents:mode==='office'?newEvents:[],alerts:group?.alerts||[]})
  if(sound)soundbox.update(newEvents.map(e=>({...e,pan:scene.pan(e.agent)})),settings)
  if(panel==='members')refreshMembers()
  if(panel==='health')refreshHealth()
  if(panel==='warnings')refreshAlerts()
  timeline()
}
function clear(){selected=null;$('inspector').hidden=true;renderInspector($('inspector'),null)}
function select(id){
  dismiss()
  const a=index.get(id)
  if(!a)return notice('Agent is outside the selected time range.')
  if(a.project!==group.id)chooseProject(a.project)
  selected=id;render()
}
function changeMode(next){
  dismiss()
  if(next!==mode){mode=next;scene.show(mode==='office');$('views').replaceChildren();$('views').scrollTop=0}
  render()
}
function chooseProject(id){
  clear();dismiss();projectId=id
  if(!simulation){settings.projectId=id;save()}
  scene.clear(true);changeMode('office')
}
function follow(id){
  if(!group?.roster.some(a=>a.id===id)){
    notice('Agent is off the floor. Jump to an earlier activity to follow.');return
  }
  changeMode('office');scene.follow(id)
}
function pin(id){
  if(!rooms.some(r=>r.id===id)&&!group?.roster.some(a=>a.id===id))return notice('Agent is off the floor at this time.')
  changeMode('office');scene.pin(id)
}
function demo(count){
  clear();dismiss();scene.clear(true);queued=[];prevProject=null
  simulation=!!count;demoStart=wall()
  source=simulation?createDemo(demoStart,count):real
  projectId=simulation?'demo':settings.projectId
  live=true;playing=false;changeMode('office')
  notice(simulation?'DEMO · Synthetic agents only. Click DEMO to exit.':'Returned to the local observer.')
}
function toggleSound(){
  sound=soundbox.enable(!sound)
  const text=sound?'Mute sound':'Enable sound'
  $('sound').replaceChildren(icon(sound?'audio':'mute'))
  $('sound').title=text;$('sound').setAttribute('aria-label',text)
  $('sound').classList.toggle('active',sound)
  if(sound)soundbox.update([],settings)
}
function full(){
  if(window.pywebview?.api?.fullscreen)return window.pywebview.api.fullscreen()
  const action=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
  action.catch(()=>notice('Fullscreen unavailable in this window.'))
}
function cinema(on){dismiss();clear();$('restore').hidden=!on;document.body.classList.toggle('cinema',on);if(on)changeMode('office')}
function seek(ts){
  if(!group)return
  const min=group.first
  live=false;playing=false;now=clamp(ts,min,wall());prevNow=now
  if(now<wall()-span && span)span=0
  if(index.get(selected)?.born>now)clear()
  dismiss();scene.clear();render()
}
function goLive(){
  if(real.extended && real.events.length>70000){real.extended=false;cursor=0}
  live=true;playing=false;queued=[];prevNow=wall();scene.clear();dismiss();render()
}
function pause(){
  if(!group)return
  if(live){live=false;playing=false;now=wall()}
  else playing=!playing
  render()
}
async function earlier(){
  if(!older||loadingHistory||simulation)return
  loadingHistory=true;dismiss()
  try{
    const before=older
    const chunk=await api('history?before='+encodeURIComponent(before))
    if(before!==older)return notice('The history window moved. Please retry.')
    real.extended=true
    older=chunk.older||null
    real.events=chunk.events.concat(real.events).sort((a,b)=>a.ts-b.ts)
    span=0;render()
    notice(chunk.events.length.toLocaleString()+' earlier records loaded.'+(older?' More history available.':''))
  }catch{notice('Could not load that history page. Refresh the viewer and try again.')}
  finally{loadingHistory=false}
}
let lastStep=performance.now()
setInterval(()=>{
  const current=performance.now(),dt=Math.min((current-lastStep)/1000,1)
  lastStep=current
  if(document.hidden)return
  if(playing){
    now+=dt*Number($('speed').value)
    if(now>=wall())return goLive()
    render()
  }else if(simulation&&live){
    if(wall()-demoStart>=600)return demo(source.agents.length)
    if(current-lastRender>500){lastRender=current;render()}
  }
},180)

function timeline(){
  const iconKey=live||playing?'pause':'play'
  if($('play').dataset.icon!==iconKey){
    $('play').replaceChildren(icon(iconKey));$('play').dataset.icon=iconKey
    const title=iconKey==='play'?'Play recorded activity (Space)':'Pause the viewer (Space)'
    $('play').title=title;$('play').setAttribute('aria-label',title)
  }
  $('range').textContent=span===0?'All':span>=3600?span/3600+' hr':span/60+' min'
  const c=$('marks'),ctx=c.getContext('2d')
  const width=c.clientWidth, height=c.clientHeight
  if(!width||!height)return
  if(c.width!==width||c.height!==height){c.width=width;c.height=height}
  ctx.clearRect(0,0,width,height)
  to=wall()
  from=Math.max(group?.first||to-1,span?to-span:0)
  if(!live)from=Math.min(from,now)
  const full=Math.max(.001,to-from)
  $('scrub').value=clamp((now-from)/full,0,1)*100000
  $('scrub').setAttribute('aria-valuetext',clock(now))
  const bins=new Uint16Array(Math.ceil(width/4)+1),markers=[]
  const records=live?group?.events||[]:currentEvents()
  for(let i=records.length-1;i>=0;i--){
    const e=records[i];if(e.ts<from)break
    const x=Math.floor((e.ts-from)/full*(width-4))
    bins[Math.floor(x/4)]++
    if(failures.has(e.kind)||['created','turn_completed','approval','spawn'].includes(e.kind))
      markers.push([x,failures.has(e.kind)?'#ff8d80':e.kind==='turn_completed'?'#65ecc2':e.kind==='approval'?'#ffcd6a':'#aaa0fa'])
  }
  for(let i=0;i<bins.length;i++){
    const h=bins[i]?Math.min(height-10,Math.ceil(4+Math.log2(bins[i]+1)*4)):2
    ctx.fillStyle=i*4<width*Number($('scrub').value)/100000?'#457984':'#364460'
    ctx.fillRect(i*4,Math.round((height-h)/2),3,h)
  }
  for(const [x,tint] of markers){ctx.fillStyle=tint;ctx.fillRect(x,2,3,4)}
}
$('scrub').oninput=()=>{const value=from+(to-from)*Number($('scrub').value)/100000;seek(value)}
$('scrub').onpointermove=e=>{
  const f=clamp(e.offsetX/e.target.clientWidth,0,1)
  const time=from+f*(to-from)
  $('hint').textContent=(new Date(time*1000)).toLocaleString()
  $('hint').style.left=clamp(f*100,12,88)+'%';$('hint').hidden=false
}
$('scrub').onpointerleave=()=>$('hint').hidden=true

const body=$('panelBody')
function dismiss(){
  panel=null;$('panel').hidden=true;body.replaceChildren()
}
function openPanel(id,title,build){
  if(panel===id){dismiss();return}
  dismiss();panel=id
  $('panel').querySelector('h2').textContent=title
  const anchor=$(id).getBoundingClientRect()
  const low=anchor.top>innerHeight*.7
  const pop=$('panel')
  pop.hidden=false
  Object.assign(pop.style,{left:clamp(anchor.left-8,6,Math.max(6,innerWidth-pop.offsetWidth-8))+'px',top:low?'auto':anchor.bottom+6+'px',bottom:low?innerHeight-anchor.top+8+'px':'auto',maxHeight:(low?anchor.top-15:innerHeight-anchor.bottom-15)+'px'})
  build()
  body.scrollTop=0
}
function modal(title,...items){
  $('modal').querySelector('h2').textContent=title
  $('modalBody').replaceChildren(...items)
  if(!$('modal').open)$('modal').showModal()
}
function option(name,info,badge,fn,tint){
  const b=button('',fn,'option'),copy=node('div','copy')
  copy.append(node('b','',name),node('small','',info))
  const label=node('em','',badge)
  if(tint)label.style.color=tint
  b.title=info;b.append(copy,label)
  return b
}
function row(label,control){
  const el=node('div','row'),l=node('label','',label)
  if(!control.id)control.id='field-'+(++requestId)
  l.htmlFor=control.id
  el.append(l,control);return el
}
function choices(values,current,fn){
  const el=node('select')
  for(const value of values){
    const o=node('option','',String(value));o.value=value;el.append(o)
  }
  el.value=current
  el.onchange=()=>fn(el.value)
  return el
}
function flex(...items){const el=node('div','flex');el.append(...items);return el}
function grid(...items){const el=node('div','grid');el.append(...items);return el}
function projects(){
  openPanel('project','Projects',()=>{
    for(const g of groups){
      const s=g.stats
      const status=s.active?s.active+' running':s.approvals?'Input requested':s.waiting?'Waiting':
        s.disconnected===s.total?'Saved only':s.quiet>s.unknown?'Quiet':s.unknown?'Unknown':'History'
      const info=provider(g.source)+' · '+(g.cwd||s.total+(s.total===1?' agent':' agents'))
      const b=option(g.name,info,status,()=>chooseProject(g.id),s.active?'var(--mint)':'')
      b.classList.toggle('active',g===group);body.append(b)
    }
    if(!groups.length)body.append(p('No projects found yet.'))
    body.append(h('Workspace'),button('Show campus',()=>changeMode('campus')))
  })
}
function members(){
  openPanel('members','Agent directory',()=>{
    const input=node('input');input.type='search';input.id='find';input.placeholder='Name, role, ID, file, parent, model…'
    const status=choices(['All states','On floor','running','waiting','approval','completed','interrupted','failed','quiet','unknown','Has errors'],'All states',refreshMembers)
    const room=choices(['All departments',...rooms.map(r=>r.label)],'All departments',refreshMembers)
    status.id='stateFilter';room.id='roomFilter'
    status.setAttribute('aria-label','Status');room.setAttribute('aria-label','Department')
    const result=node('div');result.id='directory'
    body.append(input,flex(status,room),result)
    input.oninput=refreshMembers;refreshMembers();input.focus()
  })
}
function refreshMembers(){
  const el=$('directory')
  if(!el)return
  const q=$('find').value.trim().toLowerCase(),state=$('stateFilter').value,dept=$('roomFilter').value
  const candidates=group?.agents||[]
  const files=q?new Set((group?.events||[]).filter(e=>e.files?.some(f=>f.toLowerCase().includes(q))).map(e=>e.agent)):null
  const shown=candidates.filter(a=>{
    if(state==='On floor'?!group.roster.includes(a):state==='Has errors'?!a.errors:state!=='All states'&&a.state!==state)return false
    if(dept!=='All departments'&&rooms.find(v=>v.id===a.room)?.label!==dept)return false
    return !q||files.has(a.id)||[a.name,a.role,a.id,a.kind,a.model,a.parent,a.caption,index.get(a.parent)?.name,a.session,a.path,a.tool,a.cwd].join(' ').toLowerCase().includes(q)
  })
  shown.sort((a,b)=>Number(finished.has(a.state))-Number(finished.has(b.state)))
  if(el.matches(':active'))return
  const items=[h(`${shown.length} of ${candidates.length} agents`)]
  for(const a of shown){
    const name=a.name+(a.role?' · '+a.role:'')
    items.push(option(name,a.caption,a.state,()=>select(a.id),color[a.state]))
  }
  el.replaceChildren(...items)
}
function refreshAlerts(){
  if(body.matches(':active')||panel!=='warnings')return
  const alerts=group?.alerts||[]
  const items=[p('Recent failures and possible conflicts. An edit near a failure does not establish its cause.')]
  for(const note of alerts){
    const text=note.ids.map(id=>index.get(id)?.name||'Unknown').join(' + ')
    items.push(option(note.title,text+' · '+elapsed(now-note.ts)+' ago',note.hint,()=>{
      const actions=flex()
      for(const id of note.ids)if(index.has(id))actions.append(button('Inspect '+index.get(id).name,()=>{$('modal').close();select(id)}))
      for(const offset of [30,120,600])actions.append(button('−'+elapsed(offset),()=>{$('modal').close();seek(note.ts-offset)}))
      modal(note.title,p(note.hint+' · '+clock(note.ts)+' · '+text),p(note.text),h('Inspect or rewind'),actions)
    },note.hint==='Potential'?'var(--gold)':'#ff9393'))
  }
  if(!alerts.length)items.push(h('No current alerts'))
  items.push(button('Review recorded errors',()=>jumps('Errors')))
  body.replaceChildren(...items)
}
function refreshHealth(){
  if(body.matches(':active'))return
  const count=(key,label)=> (health[key]||0)+' '+label+(health[key]===1?'':'s')
  const info=[h('Local observer · '+(online?'connected':'unavailable')),
    p((health.scanned?'Last scan '+clock(health.scanned):'Waiting for scan')+' · '+real.events.length.toLocaleString()+' records loaded')]
  if(health.pending)info.push(p('Indexing older activity · '+Math.ceil(health.pending/1048576)+' MB remaining'))
  if(health.error||health.missing||health.invalid)info.push(p(health.error||count('missing','unavailable log')+' · '+count('invalid','skipped record')))
  info.push(h('Codex · '+count('local','local thread log')),
    p(health.available?'Reads local session and subagent logs.':'No local session folder found. Use --sessions to select a folder.'),
    h('Claude Code · '+count('claude','transcript')),
    p('Reads sessions and subagents from the projects folder under ~/.claude or CLAUDE_CONFIG_DIR.'),
    h('Antigravity · '+count('antigravity','transcript')),
    p(count('antigravityFeeds','captured feed')+'. Local app transcripts appear under Local conversations. Hooks or CLI capture can add project and subagent links.'),
    h('Codex Cloud · '+count('cloud','captured feed')),
    p('Existing hosted chats are unavailable here. SwamCapture can collect events from a new cloud CLI run. See the setup guide in the README.'),
    h('Read-only · local storage'),
    p('SwamHQ checks logs about once a second. It never starts a turn or writes to a project. The local journal excludes prompts, reasoning and terminal output. Filtered previews are available only for local Codex logs.'),
    p('Counts reflect files found on the last scan. After five minutes without activity, running agents move off the floor and remain in the directory as quiet.'))
  body.replaceChildren(...info)
}
function healthPanel(){openPanel('health','Integration health',refreshHealth)}
async function preview(e){
  if(e.source!=='local')return
  const box=node('div','', 'Loading filtered excerpt…')
  modal(e.caption,p(clock(e.ts)+' · '+(index.get(e.agent)?.name||'Agent')+' · Local log'),box)
  try{
    const obj=await api('preview?event='+encodeURIComponent(e.id))
    box.replaceChildren()
    for(const [name,value] of Object.entries(obj))box.append(h(name),node('pre','',String(value)))
    if(!Object.keys(obj).length)box.append(p('No safe preview available for this event.'))
  }catch{box.textContent='Preview unavailable. Check the local observer.'}
}
function showMail(d){
  const e=d.event||group.events.find(e=>e.ts===d.ts&&e.agent===d.from)
  const from=index.get(d.from),to=index.get(d.to)
  modal(e?.caption||'Recorded interaction',p((from?.name||'Agent')+' → '+(to?.name||'Agent')+' · '+clock(d.ts)),
    p(e?.detail||'Only the interaction metadata is available.'),
    flex(...[from,to].filter(Boolean).map(a=>button('Inspect '+a.name,()=>{$('modal').close();select(a.id)}))))
}
function customize(id){
  const a=index.get(id);if(!a)return
  const input=node('input');input.type='text';input.value=a.name;input.maxLength=25
  const look=choices(['Original',...Array.from({length:30},(_,i)=>String(i+1))],a.appearance||'Original',()=>{})
  modal('Customize agent',row('Display name',input),row('Outfit and hairstyle',look),p('Only changes the appearance of this agent in your viewer.'),
    flex(button('Save',()=>{settings.users[id]={name:input.value.trim(),look:Number(look.value)||0};save();$('modal').close();render()},'action primary'),
      button('Reset',()=>{delete settings.users[id];save();$('modal').close();render()})))
}
function setting(name,k,type){
  const change=v=>{settings[k]=v;save();updateBrand();if(sound)soundbox.update([],settings);render()}
  if(Array.isArray(type))return row(name,choices(type,settings[k],v=>change(typeof settings[k]==='number'?Number(v):v)))
  const input=node('input');input.type=type
  if(type==='checkbox'){input.checked=settings[k];input.onchange=()=>change(input.checked)}
  else if(type==='range'){input.value=settings[k];input.oninput=()=>change(Number(input.value))}
  else{input.value=settings[k];input.maxLength=18;input.onchange=()=>change(input.value.trim()||'SwamHQ')}
  return row(name,input)
}
function preferencesPanel(){
  openPanel('settings','Preferences',()=>{
    if(window.pywebview?.api?.topmost){
      const top=node('input');top.type='checkbox'
      window.pywebview.api.topmost(null).then(value=>top.checked=value)
      top.onchange=()=>window.pywebview.api.topmost(top.checked)
      body.append(row('Always on top',top))
    }
    body.append(h('Office'),setting('Office name','officeName','text'),setting('Lighting','light',['Local time','Day','Night']),
      setting('Captions','captions',['Minimal','Normal','Detailed','Technical','Cinematic','Hidden']),setting('Bubble duration (s)','bubbleSeconds',[4,7,10,15,30]),
      setting('Character size','size',[.85,1,1.12,1.25,1.5]),setting('Animation speed','speed',[.5,1,1.5,2]),
      setting('Frame limit','fps',[15,24,30,45,60]),setting('Professional mode','professional','checkbox'),setting('Edge scrolling','edge','checkbox'),
      setting('Show minimap','map','checkbox'),setting('Minimap on zoom','autoMap','checkbox'),h('Sound · muted on launch'))
    for(const k of ['ambient','activity','notifications','alerts','music'])body.append(setting(k[0].toUpperCase()+k.slice(1),k,'range'))
    body.append(button(sound?'Mute all':'Enable sound',()=>{toggleSound();dismiss()}),h('Demo mode'),p('Isolated synthetic office. Live recording continues separately.'))
    if(simulation)body.append(button('Exit demo',()=>demo(0),'action primary'))
    else body.append(flex(button('Demo · 18 agents',()=>demo(18),'action warn'),button('Stress test · 100',()=>demo(100),'action warn')))
    body.append(h('Shortcuts'),p('WASD to move · wheel to zoom · 0 to fit · Tab for links · double-click to follow · Space to pause · F for fullscreen · Esc to close.'))
  })
}
function camera(){
  openPanel('camera','Camera',()=>{
    const lead=group?.agents.find(a=>!a.parent)
    body.append(grid(button('Building overview',()=>{scene.reset();dismiss()}),button('Fit employees',()=>{scene.fit();dismiss()}),
      button('Follow lead',()=>{dismiss();if(lead)follow(lead.id)}),button('Cinematic',()=>cinema(true)),
      button(director?'Stop director':'Director mode',()=>{const enable=!director;scene.reset();director=enable;dismiss();render();notice(director?'Director follows significant new events.':'Director off')}),button('Save bookmark',()=>{settings.bookmark=scene.camera;save();notice('Camera bookmark saved.');dismiss()})))
    if(settings.bookmark)body.append(flex(button('Restore bookmark',()=>{scene.restore(settings.bookmark);dismiss()})))
    body.append(h('Departments'))
    for(const r of rooms){
      const b=button(r.label,()=>{scene.room(r.id);dismiss()},'')
      b.style.color=r.color
      body.append(row('',button('Pin',()=>pin(r.id))))
      body.lastChild.firstChild.replaceWith(b)
    }
  })
}
function jumps(category='All events'){
  if(!group)return
  openPanel('jumps','Jump to an event',()=>{
    const list=node('div'),q=node('input')
    q.type='search';q.placeholder='Filter agent, file or tool…'
    const type=choices(['All events','Errors','Completions','New agents','File changes','Messages','Tests'],category,draw)
    const options={'Errors':failures,'Completions':new Set(['turn_completed']),'New agents':new Set(['created']),'File changes':new Set(['edit']),'Messages':new Set(['communication','message','spawn']),'Tests':new Set(['test','test_fail','test_pass'])}
    const records=currentEvents().reverse()
    const lookup=new Map(source.agents.map(a=>[a.id,a.name]))
    let limit=70
    function draw(){
      const results=records.filter(e=>(!options[type.value]||options[type.value].has(e.kind))&&
        [lookup.get(e.agent),e.caption,e.tool,...(e.files||[])].join(' ').toLowerCase().includes(q.value.toLowerCase()))
      list.replaceChildren(h(results.length.toLocaleString()+' events'))
      for(const e of results.slice(0,limit)){
        list.append(option(e.caption,lookup.get(e.agent)+' · '+e.kind.replaceAll('_',' '),clock(e.ts),
          ()=>{seek(e.ts);select(e.agent)},failures.has(e.kind)?'#ff9c9b':''))
      }
      if(results.length>limit)list.append(button('Load more',()=>{limit+=70;draw()}))
    }
    q.oninput=draw;body.append(q,type,list);draw()
  })
}
function range(){
  openPanel('range','Timeline',()=>{
    if(older&&!simulation)body.append(button('Load earlier history',earlier,'action primary'))
    if(!simulation&&group)body.append(button('Copy local replay link',async()=>{
      const url=new URL(location.origin)
      // Project IDs distinguish providers monitoring the same directory.
      url.searchParams.set('project',group.id)
      url.searchParams.set('at',now.toFixed(3))
      try{await navigator.clipboard.writeText(url.href);notice('Local replay link copied.')}
      catch{modal('Local replay link',node('pre','',url.href))}
      dismiss()
    }))
    body.append(h('Visible time range'),grid(...[[300,'5 min'],[900,'15 min'],[3600,'1 hour'],[28800,'8 hours'],[0,'Full session']].map(([n,t])=>button(t,()=>{span=n;dismiss();timeline()}))),
      h('Rewind from here'),flex(...[30,120,600].map(n=>button('−'+elapsed(n),()=>seek(now-n)))),
      button('Jump to session start',()=>{span=0;seek(group?.first||now)}),
      h('Markers'),p('Red · failures   /   Mint · completions   /   Purple · agent creation   /   Amber · input requests'))
  })
}
for(const [id,fn] of Object.entries({
  tryDemo:()=>demo(18),checkSources:healthPanel,reviewAgents:members,
  members,project:projects,settings:preferencesPanel,camera,full,health:healthPanel,monitor:()=>simulation?demo(0):healthPanel(),range,
  sound:toggleSound,play:pause,live:()=>simulation&&live?demo(0):goLive(),back:()=>seek(now-30),jumps:()=>jumps(),
  links:()=>{links=!links;render()},warnings:()=>openPanel('warnings','Alerts',refreshAlerts),plus:()=>scene.zoom(1.25),minus:()=>scene.zoom(.8),
  fit:()=>scene.reset(),restore:()=>cinema(false),closeModal:()=>$('modal').close(),closePanel:dismiss
}))$(id).onclick=()=>{fn();$(id).blur()}
$('modal').onclose=()=>$('modalBody').replaceChildren()
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{changeMode(b.dataset.view);b.blur()}
document.addEventListener('pointerdown',e=>{
  if(panel&&!$('panel').contains(e.target)&&!$(panel).contains(e.target)&&!$('modal').contains(e.target))dismiss()
})
document.addEventListener('keydown',e=>{
  if($('modal').open||e.metaKey||e.ctrlKey||e.altKey)return
  if(e.key==='Escape'){if(panel)dismiss();else if(document.body.classList.contains('cinema'))cinema(false);else clear();return}
  if(e.target.matches('input,select,textarea,button')||e.repeat)return
  if(e.code==='Space'){e.preventDefault();pause()}
  if(e.key==='0')scene.reset()
  if(e.key.toLowerCase()==='f')full()
})
window.addEventListener('resize',()=>{dismiss();timeline()})
window.addEventListener('pagehide',()=>soundbox.close())
render()
poll()
