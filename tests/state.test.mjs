import test from 'node:test'
import assert from 'node:assert/strict'
import {createDemo} from '../web/demo.js'
import {project} from '../web/state.js'

function agent(id, extra={}) {
  return { id, name:id, project:'a', projectName:'Sample', source:'local', born:0, session:'root', ...extra }
}
function event(id, ts, kind, extra={}) {
  return { id:[id,ts,kind].join('-'), agent:id, ts, kind, caption:kind, ...extra }
}
function snapshot(events, now=100, health=null, agents=[agent('root')]) {
  return project({agents,events},now,{users:{}},health)
}

test('demo fixtures are deterministic, isolated and support a hundred agents',()=>{
  const data=createDemo(1000)
  assert.deepEqual(data,createDemo(1000))
  assert.ok(data.events.every((e,i)=>e.source==='demo' && e.project==='demo'
    && e.ts>=940 && e.ts<=1600 && (!i || e.ts>=data.events[i-1].ts)))
  assert.equal(new Set(data.events.map(e=>e.id)).size,data.events.length)
  const group=project(data,1000,{}, {connected:[],scanned:1}).groups[0]
  assert.equal(group.stats.total,18)
  assert.equal(group.roster.length,18)
  assert.equal(Object.keys(group.stats.rooms).length,11)
  assert.equal(project(createDemo(1000,100),1000).groups[0].stats.total,100)
  assert.ok(project(data,1012).groups[0].alerts.some(a=>a.title.includes('Platform landing')))
  assert.equal(project(data,947).groups[0].stats.total,2)
})

test('replay is chronological, immutable and isolates distinct projects and future agents',()=>{
  const agents=[agent('root'),agent('root'),agent('a2',{project:'b'}),agent('a3',{born:95})]
  const events=[event('root',90,'turn_completed'),event('root',4,'turn_started'),event('root',4,'turn_started'),
    event('root',95,'turn_started'),event('root',14,'command'),event('unknown',14,'command'),
    event('a2',45,'turn_started'),event('a3',95,'task')]
  const before=structuredClone(events)
  const past=snapshot(events,92,null,agents)
  assert.equal(past.groups.length,2)
  assert.equal(past.index.size,2)
  assert.equal(past.groups[0].id,'b')
  assert.equal(past.groups[1].stats.total,1)
  assert.equal(past.groups[1].stats.turns,1)
  assert.deepEqual(past.groups[1].events.map(e=>e.ts),[4,14,90])
  assert.equal(past.index.get('root').state,'completed')
  assert.equal(snapshot(events,96,null,agents).index.get('root').state,'running')
  assert.deepEqual(events,before)
})

test('completion survives late output, then leaves the floor and remains inspectable',()=>{
  const events=[event('root',4,'turn_started'),event('root',8,'turn_completed'),
    event('root',9,'command'),event('root',12,'usage',{tokens:40})]
  const before=snapshot(events,13).groups[0]
  assert.equal(before.roster.length,1)
  const g=snapshot(events).groups[0]
  assert.equal(g.stats.active,0)
  assert.equal(g.stats.completed,1)
  assert.equal(g.roster.length,0)
  assert.equal(g.agents[0].ts,8)
  assert.equal(g.agents[0].tokens,40)
  assert.equal(g.events.length,3)
  assert.equal(snapshot(events,100,{connected:[]}).index.get('root').state,'completed')
})

test('scanning interruption, removed rollouts and quiet work are distinct from completion',()=>{
  const events=[event('root',10,'turn_started')]
  for(const health of [{connected:[],scanned:12},{connected:['root'],scanned:12}]){
    const g=snapshot(events,health.connected.length?50:13,health).groups[0]
    assert.equal(g.roster.length,0)
    assert.equal(g.stats.disconnected,1)
    assert.equal(g.stats.completed,0)
    assert.equal(g.agents[0].state,'unknown')
  }
  assert.equal(snapshot(events,120,{connected:['root'],scanned:119}).index.get('root').state,'running')
  const quiet=snapshot(events,400,{connected:['root'],scanned:399}).groups[0]
  assert.equal(quiet.agents[0].state,'quiet')
  assert.equal(quiet.alerts.length,0)
  assert.equal(quiet.stats.failed,0)
  assert.equal(quiet.stats.disconnected,0)
})

test('cloud feed children depend on their root feed, not an assumed local path',()=>{
  const child=agent('child',{source:'cloud',parent:'root'})
  const events=[event('child',10,'progress',{state:'running'})]
  const g=snapshot(events,20,{connected:['root']},[child]).groups[0]
  assert.equal(g.stats.active,1)
  assert.equal(g.stats.disconnected,0)
  events.push(event('child',22,'progress',{state:'unknown'}))
  assert.equal(snapshot(events,30,{connected:['root']},[child]).groups[0].stats.active,0)
})

test('latest thread counters win without summing repeated samples or inherited usage',()=>{
  const agents=[agent('root'),agent('child',{parent:'root'})]
  const events=[event('root',5,'usage',{tokens:100}),event('root',7,'usage',{tokens:150}),
    event('child',6,'usage',{tokens:20,scope:'thread'}),event('child',7,'usage',{tokens:25,scope:'thread'}),
    event('child',8,'usage',{tokens:175,scope:'reported',window:500,context:21})]
  const g=snapshot(events,100,null,agents).groups[0]
  assert.equal(g.stats.tokens,175)
  assert.equal(g.stats.reportedTokens,2)
  assert.equal(g.agents.find(a=>a.id==='child').context,21)
  assert.equal(g.events.length,0)
})

test('test retries, failed commands and approval requests are separate from a failed turn',()=>{
  const fail={room:'qa',command:'npm test',test:'hops'}
  const events=[event('root',1,'turn_started'),event('root',4,'test_fail',fail),
    event('root',8,'test_fail',fail),event('root',10,'test_pass',{...fail,test:'climb'}),
    event('root',12,'test_pass',fail),event('root',13,'approval'),event('root',15,'command')]
  const open=snapshot(events,11).groups[0]
  assert.equal(open.stats.failed,0)
  assert.equal(open.stats.errors,1)
  assert.equal(open.stats.rooms.qa.errors,1)
  assert.equal(open.stats.tests,3)
  assert.match(open.alerts[0].title,/2 failures/)
  const ack=snapshot(events,13).groups[0]
  assert.equal(ack.stats.errors,0)
  assert.equal(ack.stats.passed,2)
  assert.equal(ack.stats.approvals,1)
  assert.equal(ack.stats.active,0)
  assert.equal(snapshot(events).groups[0].alerts.length,0)
})

test('shared edits require two confirmed writers and aggregate case-insensitive Windows paths',()=>{
  const agents=[agent('root'),agent('child',{parent:'root'})]
  const events=[event('root',4,'edit',{files:['C:/Work/file.js']}),
    event('child',5,'read',{files:['C:/Work/file.js']}),
    event('child',9,'edit',{files:['c:\\work\\FILE.js']}),
    event('root',12,'edit',{files:['C:/Work/file.js']})]
  assert.equal(snapshot(events,6,null,agents).groups[0].alerts.length,0)
  const g=snapshot(events,20,null,agents).groups[0]
  assert.equal(g.alerts.length,1)
  assert.equal(g.alerts[0].hint,'Potential')
  assert.equal(g.alerts[0].ts,12)
  assert.equal(g.stats.files,1)
  assert.equal(snapshot(events,700,null,agents).groups[0].alerts.length,0)
})

test('wait graph identifies one indirect cycle and clears when the dependency returns',()=>{
  const agents=['aa','bb','cc'].map(id=>agent(id))
  const events=[event('aa',4,'wait',{target:'bb'}),event('bb',7,'wait',{target:'cc'}),
    event('cc',8,'wait',{target:'aa'}),event('cc',10,'turn_completed'),event('bb',12,'command')]
  const g=snapshot(events,9,null,agents).groups[0]
  assert.equal(g.stats.waiting,3)
  assert.equal(g.alerts.length,1)
  assert.equal(g.alerts[0].cycle.length,3)
  assert.equal(g.alerts[0].ids.length,2)
  const joined=snapshot(events,11,null,agents).groups[0]
  assert.equal(joined.stats.waiting,2)
  assert.equal(joined.alerts.length,1)
  assert.match(joined.alerts[0].title,/completed/)
  assert.equal(snapshot(events,12,null,agents).groups[0].alerts.length,0)
})
