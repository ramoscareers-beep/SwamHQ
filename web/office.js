// SwamHQ • Cutaway office. All positions are integral world pixels, including
// feet, thresholds and routes. The scenery never adds employees or work events.
export const WIDTH = 768, HEIGHT = 416;
function room(id, label, color, x, y, w, spots) {
  return {
    id, label, color, x, y, w, h: 114,
    door: {x:x + (w >> 1), y:y + 113},
    spots: spots.map(([a,b,c,d])=>({
      x:x+a, y:y+b, ...(c == null ? {} : {via:{x:x+c,y:y+d}})
    }))
  };
}
export const rooms = [
  room('dev', 'Development', '#54d6ff', 7, 5, 259,
    [[43,67,129,70],[213,67,129,70],[88,67,129,70],[170,67,129,70],[43,104],[213,104],[88,104],[170,104]]),
  room('lead', 'Executive', '#ffd678', 266, 5, 238,
    [[119,81],[40,87],[196,103],[92,102]]),
  room('research', 'Research', '#69efbf', 504, 5, 257,
    [[59,71,128,75],[193,71,128,75],[101,71,128,75],[151,71,128,75],[58,103],[197,103]]),
  room('design', 'Design studio', '#ff95ce', 7, 139, 191,
    [[85,74],[139,74],[43,105],[151,104],[29,74,94,78]]),
  room('conference', 'Conference', '#c3a6ff', 198, 139, 170,
    [[49,102],[121,102],[23,78,23,101],[147,78,147,101],[52,56,24,54],[118,56,146,54]]),
  room('qa', 'QA lab', '#b1f277', 400, 139, 190,
    [[56,69,95,75],[135,69,95,75],[52,104],[139,104]]),
  room('debug', 'Debug', '#ff867d', 590, 139, 171,
    [[44,72,86,77],[126,72,86,77],[120,104],[44,104]]),
  room('archive', 'Archive', '#e8b58b', 7, 273, 168,
    [[112,73,85,77],[48,73,85,77],[43,104],[123,104]]),
  room('server', 'Servers', '#70adff', 175, 273, 193,
    [[48,102],[142,102],[67,67,96,76],[123,67,96,76]]),
  room('lobby', 'Reception', '#ffd371', 400, 273, 148, [[36,104],[113,103],[74,86]]),
  room('break', 'Break room', '#ffab68', 548, 273, 213,
    [[49,83],[133,88],[168,85],[71,102],[107,68]])
];
rooms.find(r=>r.id==='lobby').elevator = {x:474, y:335};
export const paths = [];
for (const y of [130,264,398]) {
  const doors = rooms.filter(r=>r.y+125===y).map(r=>r.door);
  const xs = [384, ...doors.map(d=>d.x)].sort((a,b)=>a-b);
  for (const d of doors) paths.push([d.x,d.y,d.x,y]);
  for (let i=1;i<xs.length;i++) paths.push([xs[i-1],y,xs[i],y]);
  if (y>130) paths.push([384,y-134,384,y]);
}

// A compact hand-drawn face keeps wall signs readable at one pixel per cell.
const GLYPHS = {
  A:'0e11111f111111',B:'1e11111e11111e',C:'0f10101010100f',D:'1e11111111111e',E:'1f10101e10101f',
  F:'1f10101e101010',G:'0f10101711110f',H:'1111111f111111',I:'0e04040404040e',J:'0702020212120c',
  K:'11121418141211',L:'1010101010101f',M:'111b1515111111',N:'11191515131111',O:'0e11111111110e',
  P:'1e11111e101010',Q:'0e11111115120d',R:'1e11111e141211',S:'0f10100e01011e',T:'1f040404040404',
  U:'1111111111110e',V:'11111111110a04',W:'1111111515150a',X:'11110a040a1111',Y:'11110a04040404',
  Z:'1f01020408101f',0:'0e11131519110e',1:'040c040404040e',2:'1e01010e10101f',3:'1e01010e01011e',
  4:'02060a121f0202',5:'1f10101e01011e',6:'0e10101e11110e',7:'1f010204040808',8:'0e11110e11110e',
  9:'0e11110f01010e','-':'0000001f000000','/':'00010204081000','+':'0004041f040400'
};
const TYPE = Object.fromEntries(Object.entries(GLYPHS).map(([letter,s])=>
  [letter, s.match(/../g).map(n=>parseInt(n,16))]));
const INK='#101123', STEEL='#464b68', ICE='#9daabd', WHITE='#fff5dc';
const PAPER='#f4dcac', GOLD='#ffc26a', OAK='#b86846', MINT='#62ffe1';

export function createOffice() {
  const scenery = document.createElement('canvas');
  scenery.width = WIDTH;
  scenery.height = HEIGHT;
  const background = scenery.getContext('2d');
  let g, roomData, paints, seed, daylight;
  const moving = new Map();
  const rand = n => Math.floor((seed = Math.imul(1664525,seed) + 1013904223 >>> 0) * n / 4294967296);
  const choose = a => a[rand(a.length)];
  function box(x,y,w,h,c) {
    g.fillStyle=c;
    g.fillRect(Math.round(x),Math.round(y),w,h);
  }
  function stroke(x,y,w,h,c) {
    box(x,y,w,1,c); box(x,y+h-1,w,1,c);
    box(x,y+1,1,h-2,c); box(x+w-1,y+1,1,h-2,c);
  }
  function fade(x,y,w,h,a,b,horizontal=false) {
    const brush=g.createLinearGradient(x,y,horizontal ? x+w : x,horizontal ? y : y+h);
    brush.addColorStop(0,a); brush.addColorStop(1,b);
    box(x,y,w,h,brush);
  }
  function glow(x,y,r,c) {
    const brush=g.createRadialGradient(x,y,0,x,y,r);
    brush.addColorStop(0,c); brush.addColorStop(1,c.slice(0,7)+'00');
    box(x-r,y-r,r*2,r*2,brush);
  }
  function type(str,cx,y,c) {
    const s=String(str).toUpperCase();
    let x=Math.round(cx-s.length*3+0.5);
    for (const letter of s) {
      TYPE[letter]?.forEach((bits,row)=>{
        for (let col=0;col<5;col++) if (bits & 16>>col) box(x+col,y+row,1,1,c);
      });
      x+=6;
    }
  }
  // Pixel-accurate chamfers with little hand-painted bands of edge light.
  function cut(x,y,w,h,n,c) {
    box(x,y+n,w,h-2*n,c);
    for (let i=0;i<n;i++) {
      box(x+n-i,y+i,w-2*n+i*2,1,c);
      box(x+n-i,y+h-1-i,w-2*n+i*2,1,c);
    }
  }
  function shadow(x,y,w,h=6) {
    cut(x-2,y+1,w+4,h,2,'#0b0a1b45');
    cut(x,y,w,h,2,'#0a061f87');
  }
  function lightPool(x,y,w,h,c) {
    g.save(); g.translate(x,y); g.scale(1,h/w);
    glow(0,0,w,c);
    g.restore();
  }
  function city(x,y,w,h) {
    cut(x-2,y-2,w+4,h+5,1,INK);
    fade(x,y,w,h,daylight?'#52b4de':'#1f3168',daylight?'#fff2bd':'#fd8393');
    for(let n=0;n<w/6;n++) box(x+rand(w-1),y+1+rand(10),1,1,'#ffe6e59e');
    if (roomData.id==='lead') {
      const color = daylight?'#fff9be':'#ffdccc';
      glow(x+36,y+9,16,color+'7a');
      cut(x+32,y+5,8,8,2,color);
      if(!daylight) cut(x+35,y+5,5,5,2,'#6a548f');
    }
    // Two silhouettes of the city at different distances.
    for(let d=0;d<2;d++) {
      let a=0;
      while (a<w) {
        const b=Math.min(5+rand(8),w-a), h2=3+rand(Math.ceil(h*(d ? .48 : .64)));
        const c=d?'#1e2953':'#535290';
        box(x+a,y+h-h2,b,h2,c);
        box(x+a,y+h-h2,1,h2,d?'#3a4074':'#7974ab');
        if (rand(4)===0 && b>=5) {
          box(x+a+2,y+h-h2-3,1,3,c);
          box(x+a+2,y+h-h2-4,1,1,'#ff8c89');
        }
        for(let k=2;k<h2;k+=3) for(let j=1;j<b-1;j+=3) {
          if (rand(2)===0) box(x+a+j,y+h-k,1+rand(2),1,choose(['#ffcc82','#988bc4','#58c8de']));
        }
        a+=b;
      }
    }
    glow(x+(w>>1),y+h,Math.min(25,w>>1),daylight?'#ffd18545':'#da79bf32');
    for(let a=0;a<w;a+=24) {
      box(x+a,y,2,h,INK); box(x+a+2,y,1,h,'#575483');
      for(let j=0;j<h && a+j< w-3;j++) box(x+a+3+j,y+h-j-1,2,1,'#aecbff17');
    }
    box(x,y+h,w,2,'#575378'); box(x,y+h+2,w,1,'#272646');
    box(x,y+3,w,1,'#1a1b3e');
  }
  function cityLights(x,y,phase=0) {
    // These small rooftops occupy unobstructed panes of the upper windows.
    box(x-3,y+4,8,10,'#252657');
    box(x-1,y+2,4,3,'#313261');
    box(x,y,1,4,'#34325a');
    box(x-2,y+4,5,1,'#9f88cc');
    for(let a=6;a<13;a+=2) box(x-1,y+a,3,1,'#556ab3');
    paints.push((t,s,o)=>{
      if (daylight || o.professional) return;
      if (Math.floor((t+phase)*1.2)%3===0) box(x,y,1,1,'#ff7a75');
      box(x-1,y+6+Math.floor((t+phase)*1.4)%4*2,3,1,'#7be8ff');
    });
  }
  function ceiling(x,w,c) {
    cut(x-2,4,w+4,5,1,INK); box(x-1,5,w+2,3,'#65708a');
    box(x,6,w,2,c); box(x+1,6,w-2,1,WHITE);
    lightPool(x+(w>>1),7,w,8,c+'61');
    for(let i=0;i<19;i++) box(x-(i>>2),8+i,w+2*(i>>2),1,c+'16');
  }
  function plaque(r) {
    const m=r.w>>1, w=r.label.length*6+24, x=m-(w>>1), c=r.color;
    cut(x-2,3,w+4,17,2,'#0c0d1fc0');
    cut(x-1,2,w+2,16,2,INK);
    cut(x,3,w,14,1,'#515274');
    box(x+1,4,w-2,12,'#171a31');
    box(x+2,4,w-4,1,c+'66');
    for (const a of [x+4,x+w-7]) {
      box(a+1,7,1,6,c); box(a,8,3,4,c);
      glow(a+1,10,8,c+'4d');
    }
    type(r.label,m,8,'#0b0a22');
    type(r.label,m,7,c);
    fade(x,18,w,7,c+'29',c+'00');
  }
  function walkway() {
    box(0,0,WIDTH,HEIGHT,'#090e20');
    box(5,6,758,403,'#292942');
    for (let y=9;y<407;y+=11) for (let x=7;x<761;x+=13)
      box(x,y,12,10,choose(['#343451','#343752','#363953','#3b3b55']));
    for (const y of [130,264,398]) {
      box(6,y-10,756,2,'#1b1f38');
      box(6,y-8,756,1,'#616580');
      box(6,y+4,756,1,'#1b1f38');
      for (let x=15;x<758;x+=14) box(x,y-2,6,1,'#6a6e88');
      for(const x of [18,364,404,750]) box(x-3,y-3,7,3,'#9394a6');
    }
    for(const y of [130,264]) {
      for(const x of [370,396]) {
        box(x,y+3,2,123,'#171b34'); box(x+1,y+3,1,123,'#787998');
        for(let k=13;k<126;k+=41) {
          box(x,y+k,2,12,'#65d6e3');
          glow(x,y+k+6,12,'#5eeaff54');
        }
      }
      for(let i=1;i<9;i++) box(384,y+14*i,1,6,'#727894');
      for(const a of [y+29,y+96]) for(let n=0;n<=3;n++) {
        box(380+n,a-n,1,2,'#8c9bb8'); box(387-n,a-n,1,2,'#8c9bb8');
      }
      // Cool, recessed connecting corridor.
      fade(368,y+5,12,116,'#0a0a2399','#141e3200',true);
      fade(388,y+5,12,116,'#141e3200','#0a0a2399',true);
      for (const k of [19,60,101]) lightPool(384,y+k,16,18,'#41b4d94d');
    }
    for (const y of [130,264,398]) {
      for (const a of [7,155,313,525,685]) {
        const x=a+20;
        box(x,y-6,20,4,'#20243b');
        for(let j=1;j<19;j+=3) box(x+j,y-6,1,4,'#555870');
        box(x,y-2,20,1,'#616881');
      }
      fade(6,y-8,756,6,'#0c0f227f','#0c0f2200');
      fade(6,y-1,756,6,'#0c0f2200','#0c0f2288');
      for(const x of [96,242,483,629]) lightPool(x,y-2,54,8,'#858ecc31');
      lightPool(384,y-2,24,12,'#50cbdf2b');
    }
    box(5,405,758,1,'#64677f'); box(5,406,758,4,'#202339');
    for (let x=11;x<747;x+=26) {
      box(x,407,20,1,'#3b3c56'); box(x+2,409,16,1,'#30334a');
    }
  }
  function architecture(r) {
    const {w,id,color:c}=r, wood=['break','research','archive','lead','lobby'].includes(id);
    const floor={
      dev:'#34405d',lead:'#765053', research:'#465759',design:'#674b67',conference:'#514a70',
      qa:'#51626b',debug:'#554053',archive:'#6d5157',server:'#353f5c',lobby:'#6f5254',break:'#845350'
    }[id];
    box(-2,-2,w+4,120,INK);
    box(2,34,w-4,80,floor);
    for(let y=34;y<111;y+=wood?6:13) {
      box(2,y,w-4,1,'#110f2236');
      if(wood) box(2,y+1,w-4,1,'#ffd5a616');
      for(let x=4+(wood?rand(24):1);x<w-8;x+=wood?34:16) {
        box(x,y,1,wood?6:13,'#110f2233');
        box(x+1,y+1,Math.min(w-x-5,wood?33:15),wood?5:12,choose(['#f7e2ff08','#1715320c','#12162b14']));
        if(wood) box(x+3,y+2,Math.min(w-x-4,rand(17)),1,'#ffe1a20f');
      }
    }
    fade(2,34,w-4,22,'#10102ccf','#17142800');
    fade(2,96,w-4,16,'#20112a00','#13122455');
    fade(2,30,15,80,'#090818ad','#10112100',true);
    fade(w-17,30,15,80,'#10112100','#090818a6',true);
    // Wall cap, recessed wall panels, baseboard and lighting rails.
    box(1,0,w-2,39,INK);
    fade(3,2,w-6,33,'#222037','#44405b');
    box(4,3,w-8,32,c+'13');
    for(let a=8;a<w-20;a+=25) {
      box(a,3,1,31,'#19183199'); box(a+1,3,1,31,'#ffffff11'); box(a+3,6,1,1,ICE);
    }
    box(2,0,w-4,2,'#62637b');
    box(3,2,w-6,1,'#9891a3');
    box(3,4,w-6,1,'#181b34');
    box(3,35,w-6,1,'#737589');
    box(3,36,w-6,1,'#363751');
    for(const x of [0,w-5]) {
      box(x,0,5,115,INK); box(x+1,0,3,109,'#494960'); box(x+2,0,1,109,'#616278');
      for (const y of [4,45,99]) {
        box(x,y,5,8,'#282839'); box(x+1,y+1,3,5,'#77748e');
      }
      box(x+1,65,2,19,c); glow(x+2,74,13,c+'40');
    }
  }
  function threshold(r) {
    const m=r.w>>1, c=r.color;
    for (const [x,w] of [[0,m-14],[m+15,r.w-m-15]]) {
      box(x,109,w,8,INK);
      box(x+1,110,w-2,2,'#828197'); box(x+1,112,w-2,3,'#3d3d57');
      box(x+5,113,w-10,1,c+'75');
      for (let a=x+4;a<x+w-5;a+=24) box(a,110,2,5,'#252746');
    }
    box(m-14,110,29,6,'#383955');
    box(m-14,110,29,1,'#9895aa'); box(m-14,114,29,1,c+'99');
    for(const x of [m-18,m+13]) {
      box(x,104,6,13,INK);
      box(x+1,105,4,10,'#606279'); box(x+1,109,4,6,'#31344c');
      box(x+1,105,4,2,c); box(x+2,110,2,3,c); glow(x+3,108,10,c+'4a');
    }
    fade(m-13,115,27,7,c+'42',c+'00');
    // Sliding glass doors leave a clear passage as staff arrive.
    let open=0,last;
    paints.push((t,s,o,state)=>{
      let target=state.active ? 1 : 0;
      if (o.positions) {
        target=0;
        for (const p of o.positions.values()) {
          if(Math.abs(p.x-r.door.x)<24 && Math.abs(p.y-r.door.y)<24) {target=1;break;}
        }
      }
      const step=last===undefined||t<last?1:Math.min(1,(t-last)*5);
      last=t;
      open+=Math.min(step,Math.max(-step,target-open));
      const width=12-Math.round(open*12);
      if (width>0) for(const x of [m-12,m+13-width]) {
        box(x,105,width,8,c+'2b'); box(x,105,width,1,'#acbad7'); box(x,110,width,1,c+'91');
      }
    });
  }

  function rug(x,y,w,h,c) {
    cut(x,y+1,w,h,4,'#13112e7a');
    cut(x,y,w,h,4,c); cut(x+1,y+1,w-2,h-2,3,'#080b2554');
    cut(x+3,y+3,w-6,h-6,3,c); cut(x+4,y+4,w-8,h-8,2,'#080b2540');
    for(let k=9;k<w-5;k+=6) for (const a of [y+1,y+h-2]) box(x+k,a,2,1,'#fff3d763');
  }
  function plant(x,y,large=false,pink=false) {
    // Pot is anchored at bottom centre. Layer leaves from shade to light.
    const w=large?7:5, h=large?10:7, u=y-h;
    shadow(x-w-3,y-3,w*2+7,5);
    cut(x-w,u,w*2,h+1,2,INK);
    cut(x-w+1,u,w*2-2,h,2,'#905461');
    box(x-w+2,u,w-1,h-2,'#dc8661'); box(x-w+3,u+1,2,h-4,'#ffc787');
    cut(x-w-1,u-2,w*2+2,5,1,INK); box(x-w,u-1,w*2,3,'#d88764');
    box(x-w,u-1,w*2,1,'#ffe4ae'); box(x-w+1,u-2,w*2-2,2,'#452c44');
    const colors = pink ? ['#76274a','#cc4d73','#f2768c','#ffc6a5'] :
      choose([['#15404b','#14745d','#43b075','#acd963'],['#17444a','#26704c','#79af50','#c5e17b']]);
    // Flecks of reflected light along the upper edges of layered palm leaves.
    const leaves = large ? [[1,19,1],[-3,15,2],[4,13,1],[-7,10,1],[0,9,2],[7,7,2],[-4,4,1],[2,3,1]] :
      [[1,11,1],[-3,8,2],[4,7,2],[-1,5,1],[-4,3,1],[2,3,2]];
    for(const [dx,dy,n] of leaves) {
      const a=x+dx,b=u-dy, l=large?4:3, side=dx<0?-1:1;
      for(let j=0;j<dy;j++) box(x+Math.round(dx*j/dy),u-j-1,1,1,colors[0]);
      cut(a-l,b-l,l*2+1,l*2+1,2,'#122232');
      cut(a-l+1,b-l+1,l*2-1,l*2-1,1,colors[n]);
      box(a-(side>0?1:2),b-l+1,4,2,colors[n+1]);
      box(a+side*2,b-1,1,2,colors[n+1]);
      box(a,b+1,2,1,colors[0]);
    }
  }
  function pendant(x,y) {
    box(x,3,1,y-3,INK);
    cut(x-3,y-4,6,6,1,'#754353');
    cut(x-5,y-1,10,5,2,'#d77a44');
    box(x-6,y+2,12,1,'#f7af50');
    box(x-5,y+3,10,1,'#fff1ae'); box(x-2,y+4,4,2,'#ffffe6');
    for (let i=0;i<27;i++) box(x-4-(i>>1),y+5+i,8+2*(i>>1),1,'rgba(255,190,92,'+(27-i)*.006+')');
    glow(x,y+5,24,'#ff994e78'); glow(x,y+4,9,'#ffea8aa0');
    lightPool(x,y+28,34,13,'#ff9d433b');
  }
  function lamp(x,y,c=GOLD) {
    box(x-4,y-1,9,2,INK); box(x-3,y-1,7,1,'#a78873');
    box(x-1,y-10,2,9,'#4d3e53'); box(x,y-10,1,9,'#b2876d');
    cut(x-4,y-14,9,6,1,INK); box(x-3,y-13,7,4,c);
    box(x-5,y-11,11,3,c); box(x-4,y-8,9,1,WHITE);
    glow(x,y-6,15,c+'7a'); glow(x,y,11,c+'53');
    lightPool(x,y+8,21,13,c+'29');
  }
  function wallLight(x,y,c=GOLD) {
    cut(x-3,y-2,7,13,2,INK);
    box(x-2,y-1,5,10,'#b37258'); box(x-1,y,3,8,c); box(x,y,1,8,WHITE);
    glow(x,y+4,17,c+'9a');
  }
  function desk(x,y,w,tone='oak',h=10) {
    const [lip,top,edge,front]={
      oak:['#ffce88','#c97e51','#995339','#66384a'],
      maple:['#fff3ae','#edb571','#c27846','#754153'],
      steel:['#c1cfdd','#8993a9','#62627c','#3c405c'],
      dark:['#8997b0','#565973','#393c57','#282941'],
      pink:['#ffd4b7','#dd9085','#ad6273','#81445e']
    }[tone];
    shadow(x-1,y+h+3,w+3,6);
    fade(x-1,y+h,w+3,15,'#160d297f','#170d2600');
    for(const a of [x+3,x+w-9]) {
      box(a,y+4,6,h+5,INK);
      box(a+1,y+h,4,8,front); box(a+1,y+h,1,7,edge);
    }
    cut(x,y,w,h+6,2,INK);
    cut(x+1,y+1,w-2,h+4,1,front);
    cut(x+1,y+1,w-2,h+1,1,edge);
    cut(x+1,y+1,w-2,h-1,1,top);
    box(x+2,y+1,w-4,1,lip);
    box(x+2,y+h-1,w-4,1,lip);
    box(x+2,y+h+2,w-4,1,edge);
    for (const a of [x+4,x+w-12]) {
      box(a,y+h+3,8,1,INK); box(a+1,y+h+2,6,1,top);
    }
  }
  function chair(x,y,c='#4b5174') {
    shadow(x-9,y-5,18,6);
    box(x-1,y-7,3,6,INK);
    box(x-7,y-3,15,1,INK);
    for(const a of [x-7,x-1,x+5]) box(a,y-2,3,2,INK);
    cut(x-7,y-11,15,6,2,INK); cut(x-6,y-10,13,4,1,c);
    cut(x-7,y-18,15,11,2,INK); cut(x-6,y-17,13,9,2,c);
    box(x-4,y-16,9,1,'#fff6e139');
    box(x-4,y-14,9,5,'#180d272d');
    box(x-3,y-13,7,1,'#ffffff20');
    for (const a of [x-9,x+7]) {box(a,y-11,3,5,INK); box(a,y-11,3,1,'#85849a');}
  }
  function keyboard(x,y) {
    box(x-7,y,15,4,'#312c46');
    box(x-7,y,15,3,'#474761');
    for(let i=-6;i<=6;i+=2) box(x+i,y,1,1,ICE);
    box(x-3,y+2,7,1,'#8990aa');
    cut(x+10,y-1,3,5,1,INK); box(x+11,y,1,2,ICE);
  }
  function monitor(cx,foot,w=25,h=16,c=roomData.color,kind='code') {
    const x=cx-(w>>1), y=foot-h-3;
    box(cx-5,foot-1,11,2,INK); box(cx-4,foot-1,9,1,STEEL);
    box(cx-1,foot-5,3,4,INK); box(cx-1,foot-5,1,4,ICE);
    cut(x-1,y-1,w+2,h+2,2,INK);
    cut(x,y,w,h,1,'#404261'); box(x+1,y,w-2,1,'#868ba6');
    fade(x+1,y+1,w-2,h-3,'#192344','#182b45');
    box(x+w-4,y+h-1,2,1,c);
    if (kind==='design') {
      box(x+2,y+2,w-4,h-5,'#d587a3');
      box(x+2,y+3,w-4,2,'#8068b1'); cut(cx+1,y+4,6,6,2,'#ffe784');
      for (let j=2;j<w-2;j++) {
        const l=Math.max(1,Math.floor((1+Math.sin(j*.44))*3));
        box(x+j,y+h-3-l,1,l,'#583e77');
      }
      for(let j=3;j<h-4;j+=3) box(x+3,y+j,3,2,choose(['#41e7e6',WHITE,'#ffa288','#ce93ed']));
    } else if(kind==='wave') {
      for(let j=3;j<w-2;j+=4) box(x+j,y+2,1,h-5,c+'2c');
      for(let j=3;j<h-3;j+=4) box(x+2,y+j,w-4,1,c+'2c');
      for(let j=2;j<w-2;j++) {
        const a=Math.floor(Math.sin(j*.38)*(h*.16));
        box(x+j,y+(h>>1)+a,1,2,c);
      }
    } else if(kind==='pages') {
      box(x+3,y+2,w-6,h-6,c+'4a');
      for(let j=4;j<h-4;j+=2) box(x+5,y+j,4+rand(w-13),1,WHITE);
      box(x+w-5,y+4,1,h-10,c);
    } else {
      box(x+2,y+2,2,h-5,c+'42'); box(x+5,y+2,w-7,1,c+'55');
      for(let j=4;j<h-3;j+=2) {
        let a=6+rand(3)*2;
        while(a<w-5) {
          const l=Math.min(w-2-a,2+rand(6));
          box(x+a,y+j,l,1,choose([c,'#9beaaa','#dac2f4','#6e9fcc','#f4b895']));
          if(rand(3)===0) break;
          a+=l+1;
        }
      }
    }
    box(x+2,y+1,w-4,1,'#b5efef25');
    lightPool(cx,foot+2,w,11,c+'50');
    glow(cx,foot-5,w,c+'2b');
    const phase=rand(20), r=roomData;
    paints.push((t,s,o,state)=>{
      if (!state.active) return;
      if(o.positions) {
        let nearby=false;
        for(const p of o.positions.values()) {
          if(Math.abs(p.x-r.x-cx)<13 && Math.abs(p.y-r.y-foot-20)<6) {nearby=true;break;}
        }
        if(!nearby) return;
      }
      if ((Math.floor(t*4+phase)&1)===0) box(x+6,y+h-4,4,1,WHITE);
      box(x+2,y+2+(Math.floor(phase+t*4)%(h-5)),w-4,1,c+'36');
      box(x+w-4,y+h-1,2,1,WHITE);
      if (kind!=='pages') {
        box(cx-5+(Math.floor(t*15+phase)%6)*2,foot+2,1,1,c);
        if(!o.professional) box(cx-7,foot+1,15,4,c+'32');
      }
    });
  }
  function mug(x,y,c=WHITE,hot=false) {
    box(x-3,y,8,1,'#34244291');
    box(x+2,y-4,3,3,c); box(x+3,y-3,1,1,OAK);
    cut(x-3,y-5,6,6,1,'#673945'); box(x-2,y-5,5,5,c);
    box(x-1,y-5,3,1,'#73443f'); box(x+1,y-3,2,3,'#5536464f');
    if (hot) paints.push((t,s,o)=>{
      if (o.professional) return;
      for(let a=0;a<7;a++) {
        const d=(a+Math.floor(t*5))%9;
        if (d<6) box(x+Math.round(Math.sin(t*3+a)),y-7-a,1,1,'#fff8dc85');
      }
    });
  }
  function paper(x,y,w=9,h=6) {
    box(x+1,y+1,w,h,'#3424379b'); box(x,y,w,h,PAPER);
    for (let a=1;a<h-1;a+=2) box(x+1,y+a,Math.max(2,w-rand(4)-2),1,'#af8580');
    box(x+w-2,y,2,1,WHITE);
  }
  function books(x,y,n=3) {
    for(let i=0;i<n;i++) {
      const a=x+rand(3)-1, b=y-i*3-2;
      box(a-1,b-1,13,5,INK);
      box(a,b,11,3,choose(['#7ea462','#c86262','#6584bc','#eaa457','#59bbab']));
      box(a+2,b+1,9,1,PAPER);
    }
  }
  function shelf(x,y,w,rows=3) {
    const h=rows*10+4;
    shadow(x,y+h-2,w,5);
    cut(x-1,y-1,w+2,h+3,1,INK);
    box(x,y,w,h,'#7c4141'); box(x+2,y+1,w-4,h-3,'#371f35');
    box(x+1,y,w-2,2,'#d18a5c');
    for(let r=0;r<rows;r++) {
      const bottom=y+11+10*r;
      for(let a=x+3;a<x+w-5;) {
        const b=2+rand(3),h2=4+rand(5);
        const c=choose(['#5d918c','#bb5f4a','#c78e57','#e8bc76','#667a9b','#b0726e','#569a8a']);
        box(a,bottom-h2,b,h2,c); box(a,bottom-h2,b,1,'#ffedba58');
        if(rand(4)===0) box(a,bottom-2,b,1,PAPER);
        a+=b+1;
      }
      box(x+1,bottom,w-2,2,'#764045'); box(x+1,bottom,w-2,1,'#bf7049');
    }
    box(x+1,y+2,1,h-3,'#b86746'); box(x+w-2,y+2,1,h-3,'#ac674a');
  }
  function drawers(x,y,w,h=30) {
    shadow(x,y+h-3,w,6);
    box(x,y,w,h,INK); box(x+1,y+1,w-2,h-2,'#3d3f59');
    box(x+1,y+1,w-2,3,ICE);
    for(let a=4;a<h-6;a+=7) {
      box(x+2,y+a,w-4,6,'#656780'); box(x+2,y+a,w-4,1,'#9593a2');
      box(x+(w>>1)-3,y+a+2,6,2,'#26263b'); box(x+(w>>1)-2,y+a+2,4,1,WHITE);
    }
  }
  function sofa(x,y,w,c='#aa5252',n=3) {
    shadow(x,y+13,w,8);
    cut(x-1,y-1,w+2,21,3,INK); cut(x,y,w,19,3,c);
    box(x+3,y,w-6,2,'#fff1cb54');
    box(x+2,y+10,w-4,8,'#250c2559');
    for(let i=0;i<n;i++) {
      const a=x+5+Math.floor((w-10)*i/n), b=Math.floor((w-10)/n)-1;
      cut(a,y+2,b,9,2,'#1c102b61'); cut(a,y+1,b,8,1,c); box(a+2,y+2,b-4,1,'#ffdda34f');
      cut(a,y+10,b,5,1,c); box(a+1,y+10,b-2,1,'#fff9bf66');
    }
    for(const a of [x,x+w-5]) {cut(a,y+6,5,11,1,c); box(a+1,y+6,3,2,'#fff3c561');}
  }
  function board(x,y,w,h,style='notes') {
    box(x-1,y-1,w+2,h+3,INK); box(x,y,w,h,'#925657');
    box(x+1,y+1,w-2,h-2,style==='notes'?'#bb845a':'#bfd1d5');
    box(x,y,w,1,'#edd8a5');
    if(style==='notes') {
      for (let j=3;j<h-5;j+=7) for(let i=3;i<w-7;i+=8) {
        if(rand(6)===0) continue;
        box(x+i,y+j,6,5,choose([PAPER,'#ffc164','#82ded0','#fd8784','#ffeb91']));
        box(x+i+2,y+j,1,1,'#9c4149'); box(x+i+1,y+j+2,4,1,'#68363766');
      }
    } else {
      for(let i=4;i<w-8;i+=10) {
        stroke(x+i,y+4,7,5,'#60738d');
        stroke(x+i+1,y+h-8,6,4,'#387b8b');
        box(x+i+3,y+9,1,h-17,'#648395');
        if(i<w-17) box(x+i+7,y+6,3,1,'#b46152');
      }
      box(x+w-10,y+h-2,6,1,'#985153');
    }
  }


  function workstation(x,y,w,chairs,tone='oak',c=roomData.color,kind='code') {
    desk(x,y,w,tone);
    for(const cx of chairs) {
      monitor(cx,y+4,27,17,c,kind);
      keyboard(cx,y+6);
      chair(cx,y+24,tone==='oak'?'#495177':'#565977');
    }
  }
  function development() {
    city(11,7,237,27);
    board(75,9,44,25,'chart'); board(142,10,41,24);
    for(const a of [22,236]) pendant(a,13);
    for(const a of [13,142]) rug(a,43,104,65,'#375279');
    for(const [x,a,b] of [[15,43,88],[142,170,213]]) {
      workstation(x,43,101,[a,b],'dark');
      mug(a+17,51,MINT,true);
      books(b+14,51,2);
      lamp(a-20,50);
    }
    plant(129,53,true);
    for(const [x,a,b] of [[15,43,88],[142,170,213]]) {
      workstation(x,80,101,[a,b],'oak');
      monitor(a-17,85,14,15,'#b093ff','wave');
      paper(a+17,82);
      mug(b+16,87,'#ffc464');
    }
    plant(15,104); plant(244,105);
  }
  function executive() {
    city(10,7,218,28);
    const c=roomData.color;
    // The only numbers on the electronics are sourced from the live snapshot.
    cut(76,9,86,32,2,INK); box(78,12,82,27,'#33364f');
    box(79,14,80,23,'#15293c'); box(81,19,76,1,'#51e1db63');
    paints.push((t,s)=>{
      type('ACTIVE',100,24,MINT);
      type(String(s.active??'-')+'/'+(s.total??'-'),138,24,WHITE);
    });
    pendant(65,10); pendant(173,10);
    for(const [x,z] of [[12,42],[178,211]]) {
      desk(x,38,48,'oak',7); books(x+5,43); lamp(z,44);
    }
    rug(62,48,114,58,'#a45050');
    for(const x of [69,166]) for(let y=57;y<103;y+=8) {
      box(x+1,y,1,3,'#f8af69'); box(x,y+1,3,1,'#f8af69');
    }
    plant(15,59,true); plant(224,59,true);
    desk(76,55,86,'maple',13);
    monitor(98,60,19,14,'#60c8dc','wave');
    monitor(140,60,19,14,'#8cccf2','pages');
    monitor(119,59,27,18,'#6cece1');
    keyboard(119,62); paper(93,61); mug(148,65,WHITE,true);
    lamp(81,64,'#ffb64d'); lamp(156,64,'#ffb64d');
    chair(119,81,'#ae5457');
    sofa(13,65,44,'#97515a',2); desk(23,88,33,'oak',6);
    paper(28,89); mug(47,93);
    board(180,54,37,22);
    box(182,78,2,9,INK); box(212,78,2,9,INK);
    drawers(184,83,30,21); books(185,84);
    plant(15,104); plant(225,105);
  }
  function research() {
    city(174,8,71,27);
    shelf(9,7,39); shelf(49,7,39);
    board(93,13,70,22,'chart');
    pendant(207,11); pendant(55,11);
    rug(30,43,197,64,'#417769');
    for(const [x,a,b] of [[35,59,101],[128,151,193]]) {
      desk(x,47,86,'oak');
      monitor(a,51,25,17,MINT,'pages'); keyboard(a,53); paper(b-9,49,12,6);
      books(b+4,55); lamp(a-17,54,'#8cffa7'); mug(b-16,54,'#ffb765');
      chair(a,71,'#31736a'); chair(b,71,'#38746a');
    }
    plant(18,62,true);
    // Brass telescope pointed through the observatory window.
    for(let d=0;d<13;d++){
      box(231-(d>>1),44+d,2,1,INK); box(231+(d>>1),44+d,2,1,INK);
      box(222+d,41-(d>>1),1,7,'#383a55');
      box(222+d,42-(d>>1),1,3,'#edb16b');
    }
    box(234,34,3,8,INK); box(236,35,2,6,'#9de9ea');
    for(const x of [24,164]) {
      desk(x,80,66,'maple');
      books(x+4,88,4); paper(x+22,82,13,6); paper(x+36,82,10,6);
      lamp(x+56,88,'#8aefa8'); chair(x+33,104,'#40746d');
    }
    plant(239,105,true); plant(15,107);
  }
  function design() {
    city(70,9,62,25);
    for(const [x,c] of [[10,'#e99799'],[40,'#a1e5cb'],[132,'#a589cb']]) {
      box(x,9,26,24,INK); box(x+1,10,24,22,PAPER); box(x+3,12,20,18,c);
      cut(x+8,16,10,10,3,'#ffd381'); cut(x+11,18,8,9,3,'#f57f81');
      box(x+5,28,16,1,'#7f4a6b');
    }
    shelf(159,7,24);
    pendant(69,13); pendant(126,13);
    rug(13,49,163,58,'#a15a82');
    // Easel with a mountain landscape.
    for(let n=0;n<21;n++) {
      box(22-(n>>2),44+n,2,1,INK); box(37+(n>>2),44+n,2,1,INK);
    }
    box(17,34,27,23,'#74425b'); box(18,35,25,20,WHITE);
    fade(20,37,21,16,'#7157be','#fb9b8a'); cut(30,40,7,7,2,'#ffdf96');
    for(let i=0;i<21;i++){
      const h=Math.round(Math.sin(i*.38)*3)+5;
      box(20+i,53-h,1,h,'#62396b');
    }
    box(15,54,31,2,GOLD);
    desk(58,50,109,'pink');
    for(const x of [85,139]) {
      monitor(x,54,33,21,'#ff92cf','design');
      keyboard(x,56); chair(x,74,'#b7638d');
    }
    for(const [i,c] of ['#ec5555','#ffba55','#fff192','#69d9cb','#9167d9','#f8a4c8'].entries())
      box(105+4*(i%3),51+4*Math.floor(i/3),4,4,c);
    lamp(64,58); plant(175,68,true,true);
    desk(16,82,58,'maple',8);
    paper(25,83,10,6); paper(37,83,14,6);
    for(let i=0;i<4;i++) box(56+i*3,84,2,5,['#b95273',MINT,'#ff8e58','#8058c8'][i]);
    chair(43,105,'#ac5379');
    sofa(120,82,55,'#c86789');
    plant(12,105); plant(179,105,false,true);
  }
  function conference() {
    city(93,7,66,27);
    board(12,10,40,24,'chart');
    cut(55,15,60,24,1,INK); box(57,17,56,20,'#373655');
    cut(79,20,12,6,1,'#9288ce'); box(84,26,2,3,MINT);
    box(67,28,37,1,'#b4c6e7');
    for(const a of [67,85,103]) {
      box(a,28,1,3,'#b4c6e7'); cut(a-4,30,9,4,1,'#64bbb8');
    }
    pendant(56,11); pendant(114,11);
    plant(17,55,true); plant(153,55,true);
    rug(19,48,132,57,'#645483');
    for(const x of [52,118]) chair(x,56);
    chair(23,78); chair(147,78);
    shadow(33,77,104,14);
    cut(31,56,108,33,10,INK); cut(32,57,106,30,9,'#915156');
    cut(32,57,106,27,9,'#ffdd99'); cut(33,58,104,25,8,'#cf845c');
    cut(56,64,58,13,5,'#965051'); cut(57,65,56,11,4,'#a75d53');
    cut(80,66,10,9,3,INK); cut(82,67,6,6,2,STEEL); box(84,68,2,1,MINT);
    for (const x of [44,111]) {
      paper(x,72); mug(x+14,77); paper(x+8,61,10,5);
    }
    chair(49,102); chair(121,102);
    plant(15,105); plant(155,105);
  }


  function stripes(x,y,w) {
    box(x,y,w,4,'#242338');
    for(let a=0;a<w-6;a+=7)for(let b=0;b<4;b++)box(x+a+3-b,y+b,3,1,'#ffc964');
  }
  function rack(x,y,w,h,c) {
    shadow(x,y+h-3,w,7);
    cut(x-1,y-1,w+2,h+2,2,INK);
    cut(x,y,w,h,1,'#4f5978');
    box(x+1,y,w-2,2,'#8493ad');
    box(x+2,y+3,w-4,h-5,INK);
    for(let j=4;j<h-4;j+=6) {
      box(x+3,y+j,w-6,5,'#28304b'); box(x+3,y+j,w-6,1,'#404c69');
      for(let a=4;a<w-10;a+=2) box(x+a,y+j+2,1,2,'#101327');
      box(x+w-9,y+j+2,2,1,c); box(x+w-6,y+j+2,2,1,choose(['#ffc552',MINT,'#9aa8d6']));
    }
    box(x+1,y+7,1,h-15,c);
    glow(x+w-6,y+(h>>1),21,c+'37');
    const phase=rand(19);
    paints.push((t,s,o,state)=>{
      const n=(Math.floor(t*(state.active?8:2))+phase)%Math.floor((h-4)/6);
      box(x+w-9,y+6+n*6,2,1,WHITE);
      if (state.active) box(x+w-6,y+6+n*6,2,1,MINT);
    });
  }
  function lab() {
    city(9,7,47,24);
    board(131,9,46,22,'chart');
    for(const x of [25,154]) wallLight(x,14,'#e1ffdc');
    for(const x of [10,161]) rack(x,29,19,31,'#8de87a');
    for(const x of [38,107]) desk(x,45,46,'steel');
    for(const x of [56,135]) {
      monitor(x,49,31,18,'#b8fe7b','wave');
      keyboard(x,51); chair(x,69,'#467372');
    }
    // Lab status lamps use evidence only, never synthetic test outcomes.
    cut(68,17,54,15,2,INK); box(70,20,50,10,'#293852');
    paints.push((t,s,o,state)=>{
      const signal=state.errors?'#ff6e6b':state.active?'#b3f988':'#8ea2bd';
      for(const x of [75,115]) {
        cut(x-2,23,5,5,1,signal); glow(x,25,7,signal+'50');
      }
      type(state.errors?'ERROR':state.active?'BUSY':'IDLE',95,22,signal);
    });
    for(const x of [23,126]) stripes(x,68,43);
    desk(20,81,52,'steel',9);
    cut(24,72,23,16,1,INK); box(25,73,21,13,'#8993af');
    box(27,75,16,9,'#313b5f'); box(28,76,14,5,'#b6d6ba');
    box(29,77,8,1,'#507e70'); box(30,83,9,1,'#8ee7d7');
    // Instrument rack, leads and specimen tubes.
    box(49,85,17,2,'#414960');
    for(let i=0;i<3;i++) {
      const a=50+i*6;
      box(a,76,4,9,ICE); box(a+1,77,2,7,'#eaffef');
      box(a+1,80,2,4,['#57bdbb','#d874ad','#e6ac61'][i]);
      box(a-1,75,6,1,WHITE);
    }
    chair(52,104,'#497376');
    workstation(118,80,53,[139],'steel','#8eefe4','wave');
    paper(158,82); plant(176,106);
  }
  function debug() {
    board(14,9,32,23);
    city(123,8,40,24);
    for(const x of [49,122]) wallLight(x,14,'#ffaa7e');
    cut(57,18,57,15,2,INK);
    for (let a=60;a<109;a+=4) box(a,22+rand(7),3,2,'#ba7272');
    box(61,25,49,1,'#ca7971');
    for(const x of [9,142]) rack(x,35,19,26,'#fb996c');
    rug(24,43,123,65,'#8c4654');
    for(const x of [44,126]){
      desk(x-23,48,46,'dark'); monitor(x,52,29,21,'#ff9b6a'); keyboard(x,54);
      chair(x,72,'#82405b');
    }
    stripes(61,69,49);
    // Protective glass over a rack of service tools.
    desk(14,82,52,'oak',8);
    cut(20,72,22,16,2,INK); cut(21,73,20,14,1,'#9e4254');
    box(22,74,18,3,'#e76c5b'); box(22,78,18,2,INK);
    box(29,78,4,3,'#fec163'); box(23,84,16,1,'#6b3953');
    box(44,83,11,2,'#889cbb'); box(50,82,9,3,GOLD);
    for(const a of [23,35,56]) box(a,92,3,4,INK);
    workstation(103,80,53,[120],'dark','#ff9074','wave'); mug(142,88,'#ff9860');
    paints.push((t,s,o,state)=>{
      if(!state.errors) return;
      box(60,21,51,10,'#51213e'); type('CHECK',85,22,'#ffd6bd');
      for(const x of [53,117]) {
        cut(x-3,23,7,7,2,'#ff5d65'); box(x,23,1,4,WHITE);
        glow(x,25,20,o.professional||Math.sin(5*t)>0?'#ff644acb':'#fa483451');
      }
    });
  }
  function archive() {
    shelf(9,6,38); shelf(122,6,36);
    for(let j=0;j<4;j++) drawers(48+j*18,12,18);
    pendant(38,10); pendant(130,10);
    for(const x of [11,30,49]) drawers(x,35,19,31);
    for(const x of [14,39]) books(x,36,3);
    desk(82,49,72,'oak');
    monitor(112,54,23,17,'#eed89f','pages'); keyboard(112,55);
    books(86,57,3); lamp(144,56,'#f9bd69'); chair(112,73,'#725064');
    // Card file trays, scanner and a stack of unsorted prints.
    desk(21,81,45,'maple',8);
    books(28,88,3); paper(44,83,14,5); chair(43,104,'#725064');
    plant(12,104);
    desk(101,82,54,'oak',8);
    cut(107,72,28,15,2,INK); box(108,73,26,12,'#8e92a3');
    box(110,75,22,6,'#34415a'); box(111,76,20,2,'#5fcac1');
    box(112,81,18,2,'#201d34'); paper(116,83,11,7); books(140,88,3);
    paints.push((t,s,o,state)=>{
      if(state.active) box(111,76+Math.floor(t*6)%5,20,1,MINT);
    });
  }
  function servers() {
    // Structured cabling, hot and cold aisles.
    for(const x of [12,112]) for(let i=0;i<4;i++) {
      const c=['#295698','#db9c54','#438f93','#a15567'][i];
      box(x+3+i*3,33,1,39+i*2,c);
      box(x+4+i*3,71+i*2,53-i*3,1,c);
      box(x+56,72+i*2,1,20,c);
    }
    for (const x of [10,34,58,112,136,160]) rack(x,10,22,47,'#49c6ff');
    for(const y of [26,48]) {
      cut(86,y,20,19,3,INK);
      cut(88,y+2,16,15,4,'#546383'); cut(90,y+4,12,11,3,'#202c46');
      paints.push((t,s,o,state)=>{
        for(let a=0;a<4;a++) for(let d=1;d<6;d++) {
          const angle=(a*Math.PI/2)+(o.professional?0:t*(state.active?7:2))+d*.11;
          box(95+d*Math.cos(angle),y+9+d*Math.sin(angle),2,2,'#7189a9');
        }
        box(95,y+9,2,2,MINT);
      });
    }
    for(const x of [24,119]) stripes(x,63,50);
    for(const x of [48,142]){
      workstation(x-24,78,49,[x],'dark','#6ec8ff');
      box(x-17,89,34,1,'#4585c2');
    }
    for (const x of [13,178]) {
      for(let j=0;j<8;j++) box(x-5,78+j*3,10,2,'#1a2540');
      glow(x,87,22,'#3987eb4c');
    }
  }
  function lobby() {
    city(10,7,128,29);
    wallLight(36,14); wallLight(112,14);
    cut(48,15,52,47,2,INK);
    cut(49,16,50,44,2,'#70627a');
    box(51,18,46,42,'#a48a7c'); box(52,20,44,40,'#292841');
    box(53,23,42,35,'#0b102c');
    box(63,18,22,5,INK); box(71,20,6,1,'#fcad5f'); box(73,19,2,1,WHITE);
    for(const x of [43,101]) {
      box(x,34,4,10,INK); box(x+1,36,2,2,GOLD); box(x+1,40,2,2,MINT);
    }
    box(48,58,52,2,'#c1abba'); box(50,59,48,1,GOLD);
    let opening=0;
    paints.push((t,s,o)=>{
      opening+=Math.max(-.06,Math.min(.06,(o.arriving?1:0)-opening));
      const w=20-Math.round(20*opening);
      if (w<=0) return;
      for(const x of [53,95-w]) {
        fade(x,24,w,34,'#63627c','#a7b2c1',true);
        box(x,24,w,1,'#cad4de'); box(x,55,w,3,'#53526a');
        box(x+1,24,1,31,'#aec0cf');
        for(let i=0;i<w;i++) box(x+i,36-(i>>1),1,3,'#e8eeff2f');
      }
    });
    rug(50,62,48,47,'#9b464a');
    for(let i=0;i<5;i++) {
      box(68+i,91-i,3,2,'#ffc383'); box(77-i,91-i,3,2,'#ffc383');
    }
    for(const x of [22,126]) plant(x,64,true);
    desk(10,80,47,'maple'); monitor(35,84,21,14,'#ffe19f','pages');
    keyboard(35,86); lamp(17,86); chair(36,104,'#9b5560');
    sofa(96,79,42,'#537687',2);
    plant(137,105);
    paints.push((t,s,o)=>{
      // The nameplate uses only letters present in the pixel font.
      const name=(o.officeName||'SWAMHQ').toUpperCase().replace(/[^A-Z0-9 -]/g,'').slice(0,7);
      cut(7,21,41,12,1,INK);
      type(name||'SWAMHQ',27,23,GOLD);
    });
  }
  function kitchen() {
    city(42,8,120,23);
    shelf(9,6,32,2);
    desk(9,37,126,'maple',10);
    // Coffee station with bean hopper, tiny pressure meter, cups and sink.
    cut(15,25,22,19,2,INK); box(16,26,20,16,'#6c4754');
    box(20,21,11,5,INK); box(21,22,9,3,'#a26649');
    box(18,28,16,3,'#d58b52'); box(20,32,12,8,INK); box(25,32,2,3,ICE);
    mug(26,41,WHITE,true); mug(43,44,'#ffc365');
    box(53,39,22,6,'#39415b'); box(54,40,20,4,'#68a4b4');
    box(61,33,2,8,ICE); box(62,33,6,2,ICE); box(67,34,1,3,ICE);
    paper(81,39); lamp(126,44);
    for(let i=0;i<3;i++) {
      box(97+i*6,35,4,8,choose(['#a4c369','#e2786a','#69b3ca']));
      box(98+i*6,33,2,3,PAPER); box(97+i*6,38,4,3,WHITE);
    }
    // Fridge and water cooler.
    cut(135,15,25,40,2,INK);
    cut(136,16,23,37,2,'#b6b2b3'); box(137,18,21,1,WHITE); box(136,28,23,2,STEEL);
    box(138,21,2,5,STEEL); box(138,32,2,10,STEEL);
    paper(145,33,8,6); box(147,33,2,1,'#cf5d52');
    cut(161,32,13,23,1,INK); box(162,33,11,20,'#c2c0bb');
    cut(162,22,11,12,2,'#4378a4'); cut(163,23,9,9,2,'#74cedf');
    box(164,25,2,6,'#c7f4f4'); box(164,37,7,9,'#4d546c'); box(165,38,2,2,'#ff7565');
    // Vending machine.
    cut(175,13,29,45,2,INK); cut(176,14,27,43,1,'#b23651');
    box(178,16,23,4,'#f57861'); box(181,17,17,2,WHITE);
    box(178,21,18,24,'#202135'); box(197,25,4,12,'#3c3750'); box(198,26,2,2,MINT);
    for(let i=0;i<3;i++) for(let j=0;j<4;j++) {
      const x=179+j*4,y=23+i*7;
      box(x,y,3,5,choose(['#f5be59','#78d5c5','#e5666e','#91b0ee']));
      box(x,y,3,1,WHITE); box(x,y+5,4,1,STEEL);
    }
    box(180,48,14,5,INK); glow(185,28,24,'#ff9b5d49');
    for(const x of [48,130]) pendant(x,10);
    rug(23,65,73,41,'#9f5655');
    sofa(16,60,71,'#d47642');
    desk(36,87,46,'maple',6); mug(43,92,WHITE,true); paper(54,88,13,5);
    sofa(132,69,59,'#538b81');
    plant(202,92,true);
    // Tiny clock and a sleeping cat. Neither represents an employee.
    cut(69,17,15,15,4,INK); cut(70,18,13,13,4,PAPER);
    paints.push((t,s,o)=>{
      const hour=o.hour??new Date().getHours();
      for(let a=0;a<4;a++) box(76+Math.sin(hour*Math.PI/6)*a,24-Math.cos(hour*Math.PI/6)*a,1,1,INK);
      box(76,19,1,6,INK);
      if (o.professional) return;
      const y=97+(Math.sin(t*2)>0?1:0);
      shadow(141,102,24,4);
      cut(144,y-2,15,8,3,'#a44337'); cut(145,y-2,14,6,2,'#f39e52');
      for(let i=0;i<3;i++) box(151+i*3,y-2,1,2,'#a54a35');
      cut(141,y-5,10,9,2,'#ec8c49'); box(142,y-7,2,3,'#ef9151'); box(148,y-7,2,3,'#ef9151');
      box(143,y-1,2,1,INK); box(147,y-1,2,1,INK); box(145,y,2,2,WHITE);
      box(158,y+1,5,3,'#e78f46'); box(162,y+1-Math.round(Math.sin(t*2)),2,3,PAPER);
    });
  }

  const furnish = {dev:development, lead:executive, research, design, conference,
    qa:lab,debug,archive,server:servers,lobby,break:kitchen};

  function renderBackground(day) {
    daylight = day;
    seed = 138195;
    moving.clear();
    g = background;
    walkway();
    for (const r of rooms) {
      roomData = r;
      paints = [];
      moving.set(r.id,paints);
      g.save(); g.translate(r.x,r.y);
      architecture(r);
      g.save();
      g.beginPath(); g.rect(4,3,r.w-8,106); g.clip();
      furnish[r.id]?.();
      g.restore();
      plaque(r); threshold(r);
      g.restore();
    }
  }
  function draw(ctx,t=0,stats={},options={}) {
    const day = options.night===false;
    if (day !== daylight) renderBackground(day);
    g = ctx;
    g.save();
    g.imageSmoothingEnabled=false;
    g.drawImage(scenery,0,0);
    for (const r of rooms) {
      const state=stats.rooms?.[r.id] || {};
      g.save(); g.translate(r.x,r.y);
      for (const paint of moving.get(r.id)) paint(t,stats,options,state);
      if(state.active){
        box(7,2,r.w-14,1,r.color);
        fade(5,3,r.w-10,25,r.color+'22',r.color+'00');
      }
      if(state.errors) {
        const bright=options.professional||Math.sin(4*t)>0;
        for (const x of [8,r.w-11]) {
          box(x,5,4,4,bright?'#ffb7a0':'#e65146');
          glow(x+2,7,17,bright?'#ff291bbb':'#fe422273');
        }
      }
      g.restore();
    }
    g.restore();
  }
  return {draw};
}
