import {createOffice,WIDTH as W,HEIGHT as H,rooms} from './office.js'
import {createPeople} from './people.js'
import {clamp,color,short,elapsed} from './state.js'

const rect = (ctx,x,y,w,h,fill,border) => {
  ctx.fillStyle=border
  ctx.fillRect(x+2,y,w-4,h);ctx.fillRect(x,y+2,w,h-4)
  ctx.fillStyle=fill
  ctx.fillRect(x+2,y+1,w-4,h-2);ctx.fillRect(x+1,y+2,w-2,h-4)
}
const center = {x:W/2,y:H/2,z:1}
export function createScene(canvas,ui){
  const office=createOffice(), people=createPeople()
  const ctx=canvas.getContext('2d'), map=document.querySelector('#map'), feed=document.querySelector('#pins')
  const stage=document.createElement('canvas')
  stage.width=W;stage.height=H
  const g=stage.getContext('2d')
  const cam={...center}, aim={...center}, keys=new Set()
  let w,h,ratio,base,scale,left,top,hover,drag,points=[],mouse,followId,roomId,active=true,model
  let directorAt=0, frame=0, t=0, queue=[], pins=[],tab=false
  const screen=(x,y)=>[Math.round(left+x*scale),Math.round(top+y*scale)]
  const world=(x,y)=>[(x-left)/scale,(y-top)/scale]
  function resize(){
    const box=canvas.getBoundingClientRect()
    ratio=Math.min(2,devicePixelRatio)
    w=box.width;h=box.height
    if(!w || !h)return
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)
    ctx.setTransform(ratio,0,0,ratio,0,0)
    base=Math.min(w/W,h/H)
  }
  new ResizeObserver(resize).observe(canvas)
  resize()
  function manual(){followId=null;roomId=null;if(model?.director)ui.stopDirector()}
  function move(x,y,z=aim.z){
    aim.z=clamp(z,.68,5)
    aim.x=clamp(x,0,W);aim.y=clamp(y,0,H)
  }
  function zoom(f,x=w/2,y=h/2){
    manual()
    const [wx,wy]=world(x,y)
    const z=clamp(aim.z*f,.68,5)
    move(wx-(x-w/2)/(base*z),wy-(y-h/2)/(base*z),z)
  }
  function reset(){manual();Object.assign(aim,center)}
  function follow(id){manual();followId=id;aim.z=Math.max(2.3,aim.z)}
  function room(id){
    const r=rooms.find(v=>v.id===id)
    if(!r)return
    manual();roomId=id; move(r.x+r.w/2,r.y+r.h/2,Math.min(w/(r.w+25),h/(r.h+36))/base)
  }
  function fit(){
    manual()
    const all=[...people.positions.values()]
    if(!all.length)return reset()
    const xs=all.map(p=>p.x),ys=all.map(p=>p.y-15)
    const x1=Math.min(...xs),x2=Math.max(...xs),y1=Math.min(...ys),y2=Math.max(...ys)
    move((x1+x2)/2,(y1+y2)/2-12,Math.min(w/(x2-x1+120),h/(y2-y1+126))/base)
  }
  function pin(id){
    pins=pins.filter(v=>v!==id)
    pins.push(id);if(pins.length>3)pins.shift()
    const views=pins.map(id=>{
      const box=document.createElement('button'), small=document.createElement('canvas')
      const label=document.createElement('span')
      small.width=154;small.height=86
      box.append(small,label)
      box.title='Click to remove pinned view'
      box.onclick=()=>{pins=pins.filter(v=>v!==id); box.remove()}
      box.dataset.id=id
      return box
    })
    feed.replaceChildren(...views)
  }
  function updates(next){
    model=next
    if(active&&!document.hidden)queue.push(...(next.newEvents||[]))
    if(queue.length>100)queue=queue.slice(-100)
    if(next.director && performance.now()>directorAt){
      const priority=next.newEvents?.find(e=>['approval','created','turn_failed','test_fail','spawn','turn_completed','build'].includes(e.kind))
      if(priority){
        followId=priority.agent;aim.z=1.9;directorAt=performance.now()+6500
      }
    }
  }
  function tick(time){
    requestAnimationFrame(tick)
    if(!active||!model||!base||document.hidden)return
    const {settings,agents,stats,now,selected,links,paused}=model
    if(time-frame<1000/settings.fps-1)return
    const dt=Math.min(.12,(time-frame)/1000)
    frame=time
    if(!paused)t+=dt
    const p=people.positions.get(followId)
    if(p)move(p.x,p.y-17)
    const edge = settings.edge && mouse && !drag
    const dx=Number(keys.has('d') || edge && mouse.x>w-16)-Number(keys.has('a')||edge && mouse.x<16)
    const dy=Number(keys.has('s') || edge && mouse.y>h-16)-Number(keys.has('w')||edge && mouse.y<16)
    if(dx||dy){manual();move(aim.x+dx*dt*300/aim.z,aim.y+dy*dt*300/aim.z)}
    for(const k of ['x','y','z'])cam[k]+=(aim[k]-cam[k])*(1-Math.exp(-dt*9))
    scale=base*cam.z
    left=Math.round(w/2-cam.x*scale);top=Math.round(h/2-cam.y*scale)
    const options={...settings,now,selected,links:links||tab,arriving:people.arriving,events:queue,positions:people.positions,hour:new Date(now*1000).getHours()}
    options.night=settings.light==='Night'||(settings.light==='Local time'&&(options.hour>=18||options.hour<7))
    g.clearRect(0,0,W,H)
    office.draw(g,t,stats,options)
    people.draw(g,agents,t,paused?0:dt,options)
    queue=[]
    ctx.clearRect(0,0,w,h)
    ctx.imageSmoothingEnabled=false
    ctx.drawImage(stage,left,top,Math.round(W*scale),Math.round(H*scale))
    if(links||tab)drawLinks(agents)
    drawLabels(agents,now,settings,selected)
    if(settings.map||cam.z>1.25 && settings.autoMap)drawMap()
    else map.hidden=true
    if(pins.length)for(const box of feed.children){
      const id=box.dataset.id
      const dest=people.positions.get(id)
      const r=rooms.find(r=>r.id===id)
      const x=dest?.x??(r?.x+r?.w/2),y=dest?.y-16
      const small=box.firstChild,c=small.getContext('2d')
      c.clearRect(0,0,154,86)
      if(r)c.drawImage(stage,r.x,r.y,r.w,r.h,0,0,154,86)
      else if(dest)c.drawImage(stage,clamp(x-77,0,W-154),clamp(y-43,0,H-86),154,86,0,0,154,86)
      const label=r?.label||agents.find(a=>a.id===id)?.name||'Off floor'
      if(box.lastChild.textContent!==label)box.lastChild.textContent=label
    }
    ui.zoom(Math.round(cam.z*100),followId,roomId)
  }
  function drawMap(){
    map.hidden=false
    const c=map.getContext('2d')
    c.clearRect(0,0,map.width,map.height)
    c.drawImage(stage,0,0,map.width,map.height)
    c.fillStyle='#0609208a';c.fillRect(0,0,map.width,map.height)
    for(const p of people.positions.values()){
      c.fillStyle='#74ffd5';c.fillRect(p.x/4-1.5,p.y/4-3,4,4)
    }
    c.strokeStyle='#a3fff2';c.strokeRect(-left/scale/4,-top/scale/4,w/scale/4,h/scale/4)
  }
  function drawLinks(agents){
    ctx.save()
    ctx.fillStyle='#03091c66';ctx.fillRect(0,0,w,h)
    const line=(a,b,col,dash)=>{
      const x=people.positions.get(a),y=people.positions.get(b)
      if(!x||!y)return
      const [u,v]=screen(x.x,x.y-12),[i,j]=screen(y.x,y.y-12)
      ctx.beginPath();ctx.moveTo(u,v);ctx.quadraticCurveTo((u+i)/2,Math.min(j,v)-40,i,j)
      ctx.setLineDash(dash?[5,5]:[]);ctx.lineDashOffset=-t*18
      ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke()
    }
    for(const a of agents){
      if(a.parent)line(a.parent,a.id,'#67e1fe',false)
      if(a.target)line(a.id,a.target,'#fff197',true)
    }
    for(const note of model.alerts)if(note.ids.length>1)line(...note.ids,'#ff8155',true)
    ctx.restore()
  }
  function drawLabels(agents,now,settings,selected){
    points=[]
    const at=people.positions
    const occupied=[]
    // Labels should leave the employees underneath them clickable, even when
    // a team is sitting at neighboring monitors.
    for(const p of at.values()){
      const [x,y]=screen(p.x,p.y),head=screen(p.x,p.headY??p.y-24)[1]
      occupied.push({l:x-8*scale,r:x+8*scale,t:head,b:y})
    }
    const mode=settings.captions
    const important=a=>a.id===hover?3:a.id===selected?2:a.state==='approval'?1:0
    const list=[...agents].sort((a,b)=>important(b)-important(a)||b.ts-a.ts)
    const size=clamp(Math.round(scale*6.9),11,16)
    const pad=6,space=size+7
    for(const d of people.deliveries){
      const [x,y]=screen(d.x,d.y)
      points.push({x:x-10,y:y-10,w:20,h:20,id:d.from,mail:d})
    }
    for(const a of list){
      const p=at.get(a.id)
      if(!p)continue
      const [x,y]=screen(p.x,p.y),head=screen(p.x,p.headY??(p.y-24))[1]
      const highlighted=important(a)
      points.push({x:x-10*scale,y:head,w:20*scale,h:y-head+3,id:a.id})
      if(x<0||x>w||head>h||y<0)continue
      const col=color[a.state]||color.unknown
      const recent=now-a.ts<settings.bubbleSeconds || ['approval','waiting'].includes(a.state)
      const show=hover===a.id || (mode!=='Hidden' && (highlighted || recent && mode!=='Minimal'))
      const label=short(a.name,18)
      let line=show?short(a.caption,mode==='Detailed'||hover===a.id?48:32):''
      if(mode==='Technical'&&show)line=short((a.tool||a.kind)+' / '+a.caption,46)
      if(mode==='Cinematic' && !show)continue
      if(hover===a.id)line=short(a.caption,50)+' · '+elapsed(now-a.ts)+' ago'
      const role=show && (hover===a.id||mode==='Detailed')?short(a.role,32):''
      ctx.font=`bold ${size}px Consolas,monospace`
      const nameWidth=Math.ceil(ctx.measureText(label).width)+pad*2+10
      const captionWidth=Math.ceil(ctx.measureText(line).width)+pad*2
      let width=Math.max(nameWidth,captionWidth,Math.ceil(ctx.measureText(role).width)+pad*2)
      let height=space*(1+Number(!!line)+Number(!!role))
      let l=clamp(Math.round(x-width/2),2,w-width-2),u=Math.round(head-height-7)
      const conflict=(l,u)=>occupied.some(b=>l+width+3>b.l&&l<b.r+3&&u+height+3>b.t&&u<b.b+3)
      let fit=false
      for(const [lx,ly] of [[l,u],[l,y+6],[x+13*scale,u+8],[x-width-13*scale,u+8],[l,u-height-4]]){
        if(ly>=0&&ly+height<h&&lx>=0&&lx+width<w&&!conflict(lx,ly)){
          l=Math.round(lx);u=Math.round(ly);fit=true;break
        }
      }
      if(!fit&&!highlighted){
        width=nameWidth;height=space;line=''
        l=clamp(Math.round(x-width/2),2,w-width-2)
        const place=[head-height-6,y+5,head-height-30,y+29].find(y=>y>=0&&y+height<h&&!conflict(l,y))
        if(place===undefined)continue
        u=Math.round(place)
      }
      u=clamp(u,2,h-height-2)
      occupied.push({l,r:l+width,t:u,b:u+height})
      points.push({x:l,y:u,w:width,h:height,id:a.id})
      if(Math.abs(x-l-width/2)>width/2 || Math.abs(head-u)>height+16){
        ctx.strokeStyle=col;ctx.beginPath();ctx.moveTo(x,head);ctx.lineTo(l+width/2,u+height/2);ctx.stroke()
      }
      rect(ctx,l,u,width,height,'#090f20f5',highlighted?col:'#53647a')
      const nx=Math.round(l+(width-nameWidth)/2)
      ctx.fillStyle=col;ctx.fillRect(nx+6,u+Math.round(space/2)-3,6,6)
      ctx.textBaseline='middle';ctx.textAlign='left'
      ctx.fillStyle='#ecf5ff';ctx.fillText(label,nx+16,u+space/2)
      ctx.textAlign='center'
      if(role&&line){ctx.fillStyle=col;ctx.fillText(role,l+width/2,u+space*1.5)}
      if(line){ctx.fillStyle='#e3ecfe';ctx.fillText(line,l+width/2,u+height-space/2)}
    }
  }
  const hit=(x,y)=>points.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h)
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-200,200)*.0016),e.offsetX,e.offsetY)},{passive:false})
  canvas.onpointerdown=e=>{
    drag={x:e.offsetX,y:e.offsetY,cx:cam.x,cy:cam.y,moved:false}
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove=e=>{
    const x=e.offsetX,y=e.offsetY
    mouse={x,y};hover=hit(x,y)?.id
    canvas.style.cursor=drag?'grabbing':hover?'pointer':'grab'
    if(drag&&(drag.moved||Math.hypot(drag.x-x,drag.y-y)>4)){
      drag.moved=true; manual();move(drag.cx+(drag.x-x)/scale,drag.cy+(drag.y-y)/scale)
      cam.x=aim.x;cam.y=aim.y
    }
  }
  canvas.onpointerleave=()=>{hover=null;mouse=null}
  canvas.onpointercancel=()=>drag=null
  let lastHit
  canvas.onpointerup=e=>{
    if(drag&&!drag.moved){
      const again=lastHit && e.timeStamp-lastHit.when<480 && Math.hypot(lastHit.x-e.offsetX,lastHit.y-e.offsetY)<6
      const item=again?lastHit.item:hit(e.offsetX,e.offsetY)
      lastHit={item,when:e.timeStamp,x:e.offsetX,y:e.offsetY}
      if(item?.mail)ui.mail(item.mail)
      else if(item)ui.select(item.id)
      else ui.clear()
    }
    drag=null
  }
  canvas.ondblclick=e=>{
    const item=lastHit?.item||hit(e.offsetX,e.offsetY)
    const [x,y]=world(e.offsetX,e.offsetY)
    if(item)follow(item.id)
    else {
      const r=rooms.find(r=>x>r.x&&x<r.x+r.w&&y>r.y&&y<r.y+r.h)
      if(r)room(r.id)
    }
  }
  map.onclick=e=>{manual();move(e.offsetX/map.clientWidth*W,e.offsetY/map.clientHeight*H,Math.max(1.8,aim.z))}
  window.addEventListener('blur',()=>{keys.clear();tab=false;drag=null})
  window.addEventListener('keydown',e=>{
    if(!active||e.target.matches('input,select,textarea')||document.querySelector('dialog[open]')||e.ctrlKey||e.metaKey||e.altKey)return
    if(e.key==='Tab' && !e.shiftKey && document.activeElement===document.body){e.preventDefault();tab=true}
    if('wasd'.includes(e.key.toLowerCase()))keys.add(e.key.toLowerCase())
  })
  window.addEventListener('keyup',e=>{keys.delete(e.key.toLowerCase());if(e.key==='Tab')tab=false})
  requestAnimationFrame(tick)
  return {update:updates,reset,zoom,room,fit,follow,pin,resize,
    get positions(){return people.positions}, get camera(){return {...aim}},
    restore(v){manual();move(v.x,v.y,v.z)},
    pan(id){const a=people.positions.get(id);return a?clamp((screen(a.x,a.y)[0]/w-.5)*2,-1,1):0},
    show(enabled){active=enabled;if(!enabled)queue=[];else resize()},
    clear(full=false){people.reset();queue=[];if(full){pins=[];feed.replaceChildren();reset()}}
  }
}
