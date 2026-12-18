// An entirely synthetic, deterministic rehearsal of a miniature game studio.
// No network, journal or local session inputs. The viewer selects this feed explicitly.
const jobs = [
  ['Iris', 'Producer', 'lead', 'Plan the next observatory build.', 'Updated the launch checklist'],
  ['Fern', 'Gameplay', 'dev', 'Tune the jumping controls.', 'Adjusted the jump curve', 'jump.ts'],
  ['Juno', 'Research', 'research', 'Research gamepad support.', 'Checked the controller guide', 'gamepad.md'],
  ['Pip', 'Test engineer', 'qa', 'Verify the platform collisions.', 'Ran collision checks', 'collision.test.ts'],
  ['Dex', 'Diagnostics', 'debug', 'Investigate platform collisions.', 'Inspected the hit boxes', 'collision.ts'],
  ['Yuki', 'Interface artist', 'design', 'Draw the star map.', 'Updated the star map', 'map.svg'],
  ['Luz', 'Build engineer', 'server', 'Package the demo build.', 'Built a preview', 'build.ts'],
  ['Ollie', 'Archivist', 'archive', 'Review older save formats.', 'Read the save schema', 'saves.md'],
  ['Rue', 'Coordinator', 'conference', 'Review handoffs between teams.', 'Shared a review note'],
  ['Sky', 'Release QA', 'break', 'Monitor the build queue.', 'Checked the release queue'],
  ['Max', 'Playtest host', 'lobby', 'Organize playtest sessions.', 'Updated the playtest roster'],
  ['Ash', 'Level design', 'design', 'Balance the puzzle room.', 'Adjusted the puzzle layout', 'puzzle.json'],
  ['Sol', 'Simulation', 'dev', 'Improve the orbit simulation.', 'Updated moon orbits', 'orbit.ts'],
  ['Ren', 'Documentation', 'research', 'Review rendering techniques.', 'Checked the lighting guide', 'lighting.md'],
  ['Kay', 'Automation', 'qa', 'Run movement checks.', 'Verified player movement', 'move.test.ts'],
  ['Bea', 'Audio', 'dev', 'Add an audio mixer.', 'Added a volume curve', 'mixer.ts'],
  ['Dot', 'Infrastructure', 'server', 'Bundle the game artwork.', 'Rebuilt the art bundle', 'assets.ts'],
  ['Flo', 'Illustration', 'design', 'Design star map icons.', 'Redrew the compass', 'map.svg']
]
const uid = i => 'demo-' + String(i+1).padStart(3, '0')
const path = name => 'demo/observatory/' + name

export function createDemo(startUnixSeconds, count=18) {
  const agents = [], events = []
  const size = Math.max(1, Math.min(100, Math.floor(count) || 18))
  function record(i, at, kind, caption, room, extra={}) {
    const agent = agents[i]
    events.push({
      id:'sample-' + events.length, ts:startUnixSeconds+at, project:'demo', session:uid(0),
      agent:agent.id, parent:agent.parent, source:'demo', confidence:'simulated',
      kind, caption, room, ...extra
    })
  }
  for(let i=0;i<size;i++){
    const [label,role,room,task] = jobs[i%jobs.length]
    const name = i<jobs.length ? label : label+' '+Math.floor(i/jobs.length+1)
    const parent = i<11 ? 0 : (i%8)+1
    const born = i===0 ? -60 : -56+i*37/size
    agents.push({
      id:uid(i), parent:i ? uid(parent) : null, session:uid(0), source:'demo',
      project:'demo', projectName:'Demo studio', cwd:'demo/observatory',
      name, role, born:startUnixSeconds+born, path:'/demo/'+name
    })
    record(i,born,'created',i?'Joined the team':'Opened the studio','lobby',{state:'unknown'})
    if(i)record(parent,born+.03,'spawn','Delegated work','conference',{target:uid(i),detail:task})
    record(i,born+.08,'turn_started','Started the assignment',room,{state:'running'})
    record(i,born+.09,'task','Received instructions',room,{detail:task})
  }
  for(let i=0;i<size;i++){
    const [, ,room,task,caption,file] = jobs[i%jobs.length]
    const files = file ? [path(file)] : []
    const send = (at, kind, text, extra={}, where=room) => record(i,at,kind,text,where,extra)
    const colleague = uid((i+1)%size)
    const period = 8 + i%6
    for(let j=0, at=-8+(i*7%8);at<600;j++,at+=period){
      const step = j%8
      if(i>10 && i%4===0 && step===6){
        send(at,'turn_completed','Submitted the assignment',{state:'completed',detail:'The latest revision is ready to review.'})
        continue
      }
      if(i>10 && i%4===0 && step===7) continue
      if(i>10 && i%4===0 && step===0 && j>0){
        send(at,'turn_started','Started the next revision',{state:'running'})
        send(at+.01,'task','Received instructions',{detail:task})
      }
      if(step===5 && size>1){
        send(at,'communication','Sent a review request',{target:colleague,detail:'Can you review the latest changes?'},'conference')
      } else if(step===3 && file && room!=='qa'){
        send(at,'read','Reviewed '+file,{files,tool:'Reader'},'archive')
      } else if(room==='qa'){
        const failed = i===3 && step===1
        send(at,failed?'test_fail':'test_pass',failed?'Platform landing failed':caption,{
          test:i===3?'platformLanding':'walkingSpeed', tool:'test', command:'npm test '+file, files,
          result:failed?'Exit 1':'Exit 0', output:failed?'Expected player.grounded to be true.':'All checks passed.'
        })
      } else if(room==='server'){
        if(i===6 && step===2)send(at,'approval','Requested build approval',{state:'approval'})
        else send(at,'build',caption,{state:'running',command:'npm run build',tool:'npm',result:'Exit 0',files})
      } else if(room==='break' && size>1){
        if(step%2===0)send(at,'wait','Waiting for a build',{state:'waiting',target:uid(6%size)})
        else send(at,'communication',caption,{state:'running',target:uid(6%size)},'server')
      } else if(room==='conference' && size>1){
        send(at,'communication',caption,{target:colleague,detail:'The next playtest starts after verification.'})
      } else if(room==='research')send(at,'search',caption,{tool:'Reference browser',files})
      else if(room==='archive' || room==='debug')send(at,'read',caption,{tool:'Reader',files})
      else if(file)send(at,'edit',caption,{files,tool:'apply_patch',result:'completed',diff:'- revision = '+j+'\n+ revision = '+(j+1)})
      else send(at,'progress',caption)
    }
  }
  events.sort((a,b)=>a.ts-b.ts)
  return {agents,events}
}
