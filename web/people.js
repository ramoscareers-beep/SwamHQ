// People are projections of the current roster. There is no autonomous work queue.
import {rooms, paths} from './office.js';

const byRoom = new Map(rooms.map(r => [r.id, r]));
const lobby = byRoom.get('lobby');
const entrance = lobby.elevator || lobby.spots[0];
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

function hash(text) {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return (n ^ n >>> 13) >>> 0;
}

// Split the hall network at intersections and doors. The little building has only
// a few dozen junctions, so a single shortest-path table serves the whole roster.
function corridors() {
  const nodes = [];
  function point(x, y) {
    const old = nodes.find(q => q.x === x && q.y === y);
    if (old) return old;
    const p = {x, y, index: nodes.length};
    nodes.push(p);
    return p;
  }
  const lines = paths.map(([x, y, u, v]) => ({
    l: Math.min(x, u), r: Math.max(x, u), t: Math.min(y, v), b: Math.max(y, v)
  }));
  const on = (s, p) => p.x >= s.l && p.x <= s.r && p.y >= s.t && p.y <= s.b;
  for (const s of lines) {
    point(s.l, s.t);
    point(s.r, s.b);
    for (const f of lines) {
      const p = {x: f.l, y: s.t};
      if (on(s, p) && on(f, p)) point(p.x, p.y);
    }
  }
  for (const {door} of rooms) {
    if (lines.some(s => on(s, door))) continue;
    // An artist may leave the short stretch from a door to the hall implicit.
    let best = Infinity, end;
    for (const s of lines) {
      const p = {x: clamp(door.x, s.l, s.r), y: clamp(door.y, s.t, s.b)};
      const d = distance(p, door);
      if (d < best) { best = d; end = p; }
    }
    if (!end) continue;
    lines.push({l: Math.min(door.x, end.x), r: Math.max(door.x, end.x),
                t: Math.min(door.y, end.y), b: Math.max(door.y, end.y)});
    point(end.x, end.y);
  }
  const doors = new Map(rooms.map(r => [r.id, point(r.door.x, r.door.y).index]));
  const dist = nodes.map(a => nodes.map(b =>
    a === b || lines.some(s => on(s, a) && on(s, b)) ? distance(a, b) : Infinity
  ));
  const next = nodes.map(() => nodes.map(p => p.index));
  for (let k = 0; k < nodes.length; k++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = 0; j < nodes.length; j++) {
        const via = dist[i][k] + dist[k][j];
        if (via < dist[i][j]) { dist[i][j] = via; next[i][j] = next[i][k]; }
      }
    }
  }
  return (from, to) => {
    let i = typeof from === 'string' ? doors.get(from) : from.index;
    const j = doors.get(to), route = [nodes[i]];
    while (i !== j) {
      i = next[i][j];
      route.push(nodes[i]);
    }
    return route;
  };
}
const route = corridors();

// Extra employees stay in the same department. Fill open floor space first,
// then tighten the grid for unusually large teams, preserving existing seats.
function stations(r) {
  const spots = [...r.spots];
  for (const spacing of [21, 15, 11, 8, 6]) {
    for (let y = r.y + r.h - 9; y > r.y + 39; y -= spacing) {
      for (let x = r.x + 11; x <= r.x + r.w - 11; x += spacing) {
        const p = {x, y, overflow: true};
        if (distance(p, r.door) < 12 || spots.some(s => distance(s, p) < spacing)) continue;
        spots.push(p);
        if (spots.length >= 120) return spots;
      }
    }
  }
  return spots;
}
const places = new Map(rooms.map(r => [r.id, stations(r)]));

const ink = '#15132b', boot = '#373856', shine = '#f3fff6';
// Deep shadow, midtone, light, rim.
const skins = [
  ['#9e4f50','#e89470','#ffc498','#ffdfb5'], ['#803d4f','#b96449','#e89264','#ffc28c'],
  ['#522c42','#874035','#b86b49','#e59165'], ['#773f47','#c27d53','#f3b67d','#ffdd9b'],
  ['#47293c','#713739','#965440','#cc7852'], ['#ac5850','#ee967e','#ffd0ac','#fff0cd']
];
const hair = [
  ['#211c3d','#353151','#545075','#8079a4'], ['#452139','#843634','#c05a37','#ffa456'],
  ['#2f2036','#59303c','#924f43','#da7b4c'], ['#803d37','#c77939','#f3b751','#ffe593'],
  ['#1c213b','#273857','#37557a','#6385aa'], ['#40224f','#753d90','#ab66cf','#e7a8fe'],
  ['#812941','#ba3958','#ef6984','#ffb498'], ['#17435b','#246677','#42aaa7','#94efd8'],
  ['#524266','#9386ad','#c8c8d9','#f8fcfc'], ['#462337','#923744','#dc4f45','#ff8b5e']
];
const uniforms = [
  ['#1d3650','#176370','#1fb7a2','#7ef8c9'], ['#542644','#ad3949','#f55c5c','#ff9d79'],
  ['#422659','#633ea7','#996aeb','#e0a4ff'], ['#62343a','#ca6733','#ffa541','#ffe37e'],
  ['#1b345f','#2853af','#4c98f4','#8be1ff'], ['#662746','#ad416d','#ef76ad','#ffc0cb'],
  ['#3c415e','#7476a3','#c0c6e9','#f7fffa'], ['#21454b','#38704e','#75c664','#d6f08e']
];

function identity(a) {
  const seed = a.appearance || a.id;
  let index = hash(String(seed));
  const pick = n => {
    index = (Math.imul(1664525, index) + 1013904223) >>> 0;
    return Math.floor(index / 4294967296 * n);
  };
  return {
    seed, skin: skins[pick(skins.length)], hair: hair[pick(hair.length)],
    fabric: uniforms[pick(uniforms.length)], style: pick(12), glasses: pick(4) === 0,
    headphones: pick(5) < 2, beard: pick(7) === 1, bag: pick(3) === 0,
    cut: pick(4), accessory: pick(4), phase: pick(512) / 53,
    face: pick(2) ? 1 : -1, cache: new Map()
  };
}

// Sprite origin is between the shoes. Painting in whole pixels keeps silhouettes
// crisp when the camera zooms. Each recurring pose is rasterized just once.
function sprite(profile, mode, step, blink, badge) {
  const key = mode + step + +blink + badge;
  if (profile.cache.has(key)) return profile.cache.get(key);
  const img = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(32, 34)
    : Object.assign(document.createElement('canvas'), {width: 32, height: 34});
  const ctx = img.getContext('2d');
  let lift = 0;
  function px(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x + 16, y + 34 + lift, w, h);
  }
  function box(x, y, w, h, color) {
    px(x - 1, y - 1, w + 2, h + 2, ink);
    px(x, y, w, h, color);
  }
  const {skin:s, hair:h, fabric:c, style, cut, accessory} = profile;
  const walk = mode === 'walk' || mode === 'carry';
  const sit = ['type','read','wait','listen','inspect','speak'].includes(mode);
  const cheer = mode === 'cheer', worry = mode === 'worry', hand = mode === 'approval';
  const up = step === 1 || step === 3, left = step === 1, right = step === 3;
  const jump = cheer && up ? -3 : 0;
  lift = jump;
  for (const side of [-1, 1]) {
    const stride = walk && up ? (left ? side : -side) : 0;
    const x = (side > 0 ? 1 : -3) + stride * 2 + (sit ? 1 : 0);
    const foot = stride < 0 ? -2 : 0;
    box(x, -6, 2, 4 + foot, boot);
    px(x, -6, 1, 2, '#626286');
    box(x, -3 + foot, 3, 2, ink);
    px(x, -2 + foot, 4, 1, cut === 1 ? c[3] : '#a3a6bf');
    px(x + 2, -3 + foot, 1, 1, boot);
  }
  lift += sit ? 2 : 0;
  if (walk && up) lift--;
  if (worry && up) lift++;
  // Hair behind the shoulders, a backpack and lanyard.
  if ([2,5,8].includes(style)) {
    box(-6,-19,11,10,h[0]);
    px(-6,-16,2,6,h[1]); px(-6,-15,1,3,h[2]);
  }
  if (profile.bag && !sit) {
    box(-7,-12,3,7,'#6c4244');
    px(-7,-12,3,2,'#b56b44'); px(-7,-9,1,2,'#ffbc6e');
  }
  box(-4,-13,8,8,c[1]);
  px(-3,-12,6,6,c[2]); px(-4,-11,1,4,c[3]);
  px(3,-12,1,6,c[0]); px(-3,-5,6,1,c[0]);
  px(-1,-13,3,3,s[0]); px(0,-13,2,3,s[1]);
  if (cut === 0) {
    px(-1,-10,3,5,shine); px(0,-10,1,4,c[0]);
    px(-3,-11,2,2,c[3]); px(2,-11,1,3,c[3]);
  } else if (cut === 1) {
    px(-2,-11,5,2,c[1]); px(-1,-10,3,1,c[3]);
    px(-1,-9,1,2,shine); px(1,-9,1,2,shine);
  } else if (cut === 2) {
    px(-3,-9,7,2,c[3]); px(-3,-7,7,1,c[0]);
  } else {
    px(0,-11,1,6,c[0]); px(-3,-8,2,2,c[1]);
    px(0,-8,1,1,shine);
  }
  px(1,-9,2,3,c[0]); px(1,-9,2,2,badge); px(1,-9,1,1,shine);

  for (const side of [-1,1]) {
    const x = side > 0 ? 4 : -6;
    const raised = cheer || (hand && side > 0);
    if (raised) {
      box(x + side, -14, 2, 5, c[1]);
      px(x + side,-14,2,2,c[3]);
    } else {
      const swing = walk && up ? (left ? -side : side) : 0;
      const y = -8 - Math.abs(swing);
      box(x + swing,-11,2,4,c[1]);
      px(x + swing,-11,2,2,c[2]); px(x + swing,-11,1,1,c[3]);
      box(x + swing*2, y+1, 2, 2, s[1]);
      px(x + swing*2, y+1, 2, 1, s[3]);
    }
  }
  const base = lift;
  if (!walk && (step === 2 || (sit && left))) lift++;
  // Head and ears.
  if (style === 3 || style === 7) {
    const swing = walk && up ? 1 : 0;
    box(-8,-22 + swing,4,style === 7 ? 9 : 4,h[1]);
    px(-8,-21 + swing,2,3,h[2]); px(-7,-22 + swing,2,1,h[3]);
    if (style === 3) {
      box(3,-22 + swing,4,4,h[1]); px(3,-21 + swing,3,2,h[2]);
    }
    px(-6,-21,2,3,c[2]);
  }
  px(-5,-21,10,9,ink); px(-4,-22,8,11,ink);
  px(-6,-19,12,5,ink); px(-5,-17,11,2,s[1]);
  px(-4,-20,8,7,s[1]); px(-3,-19,8,5,s[2]); px(-3,-14,7,2,s[1]);
  px(-2,-15,6,3,s[2]); px(-2,-18,6,1,s[3]);
  px(-3,-14,2,1,s[1]); px(3,-14,1,1,s[1]);
  if (profile.beard) {
    px(-4,-15,1,2,h[1]); px(-3,-13,7,1,h[1]);
    px(-2,-12,5,1,h[0]);
  }
  if (profile.glasses) {
    px(-4,-17,10,3,ink); px(0,-15,1,1,s[2]);
    for (const x of [-3,2]) {
      px(x,-16,3,2,'#648cb2'); px(x,-16,1,1,'#b2faff');
      px(x+1,-16,1,blink ? 1 : 2,ink);
    }
  } else {
    for (const x of [-2,3]) {
      px(x,-16,1,blink || cheer ? 1 : 2,ink);
      if (blink || cheer) px(x+1,cheer ? -15 : -16,1,1,ink);
      if (worry) { px(x,-18,2,1,h[0]); px(x,-17,1,1,h[0]); }
    }
  }
  if (worry || (mode === 'speak' && up) || cheer) px(0,-13,2,1,ink);
  else px(0,-13,1,1,s[0]);
  // Separate silhouettes keep identities legible at the overview zoom.
  if (style !== 11) {
    px(-5,-22,10,4,ink); px(-4,-23,8,2,ink);
    px(-6,-21,2,6,ink); px(-5,-21,9,3,h[1]);
    px(-4,-22,7,2,h[2]); px(-5,-20,3,3,h[1]);
    px(-5,-19,1,3,h[2]); px(-3,-22,3,1,h[3]);
    px(-4,-21,2,1,h[3]); px(1,-21,3,1,h[2]);
  }
  switch(style) {
    case 0: case 8: // swept fringe
      px(-3,-19,4,1,h[2]); px(-2,-18,2,1,h[1]);
      px(1,-22,2,2,h[3]); px(3,-20,2,2,h[1]); px(4,-18,1,1,h[2]);
      if (style === 8) { px(-5,-18,1,5,h[2]); px(-5,-18,2,1,c[3]); }
      break;
    case 1: case 9: // choppy layers
      for (const x of [-4,0,3]) {
        px(x,-24,2,3,ink); px(x-1,-22,3,2,h[2]); px(x,-23,1,2,h[3]);
        px(x,-19,1,2,h[1]);
      }
      if (style === 9) { px(-2,-22,2,4,c[3]); px(0,-22,2,1,c[2]); }
      break;
    case 2: case 3: // blunt bob / buns
      px(-4,-19,9,2,h[1]); px(-5,-20,10,2,h[2]);
      px(-4,-19,2,1,h[3]); px(2,-19,2,1,h[3]); px(-5,-18,1,5,h[1]);
      px(-5,-19,2,1,c[3]); px(-4,-20,1,3,c[3]);
      break;
    case 4: { // knit hat
      box(-5,-22,10,3,c[2]); box(-6,-20,12,2,c[1]);
      px(-5,-20,10,1,c[3]); px(-4,-23,7,2,c[2]); px(-2,-24,3,2,c[3]);
      px(2,-20,2,2,shine); break;
    }
    case 5: case 10: // curls
      for (const [x, y] of [[-6,-20],[-4,-22],[-1,-23],[2,-22],[4,-20]]) {
        box(x,y,2,3,h[1]); px(x,y,2,2,h[2]); px(x,y,1,1,h[3]);
      }
      px(-5,-20,9,2,h[1]); px(-3,-19,2,2,h[2]); px(2,-19,2,2,h[2]);
      break;
    case 6: // visor cap
      box(-5,-22,10,3,c[2]); px(-4,-23,7,2,c[2]); px(-3,-22,4,1,c[3]);
      px(-1,-20,8,2,ink); px(-1,-20,8,1,c[1]); px(2,-22,2,2,shine);
      break;
    case 7:
      px(-4,-21,3,4,h[2]); px(-5,-20,2,5,h[1]); px(-3,-18,1,2,h[1]);
      px(-3,-21,2,1,h[3]); px(3,-20,2,2,h[2]);
      break;
    case 11: // cropped sides
      px(-3,-21,6,3,s[2]); px(-3,-20,3,1,s[3]);
      px(-5,-19,2,3,h[1]); px(-5,-20,2,2,h[2]); px(4,-19,1,2,h[1]);
      break;
  }
  if (profile.headphones && style !== 3 && style !== 4) {
    px(-6,-21,2,5,ink); px(-5,-22,2,1,ink); px(-4,-23,6,1,ink);
    px(-5,-21,1,4,c[2]); px(-4,-22,1,1,c[3]);
    box(-7,-18,3,4,boot); px(-7,-18,2,3,c[2]); px(-7,-18,1,2,c[3]);
    if (mode === 'speak' || mode === 'listen') { px(-5,-14,1,2,ink); px(-4,-12,3,1,ink); }
  } else if (accessory === 0) px(-5,-15,1,2,'#ffdc67');
  lift = base;
  if (cheer || hand) {
    for (const side of hand ? [1] : [-1,1]) {
      const x = side > 0 ? 7 : -9;
      const y = -17 - +up;
      box(x,y,2,3,s[2]); px(x,y,2,1,s[3]); px(x,-14,2,2,c[3]);
      px(x + 1,y-2,1,2,s[3]);
    }
  } else if (mode === 'carry' || mode === 'read') {
    box(-3,-10,9,5,'#cf743d'); px(-3,-11,4,2,'#ffd875');
    px(-3,-9,9,4,'#ffca60');
    if (mode === 'read') {
      const y = -11 - +up;
      box(-2,y,7,6,'#e1f6f1'); px(-1,y+1,4,1,'#5575ae');
      px(-1,y+3,5,1,'#75b9ca'); px(4,y,1,1,'#91b6d2');
    }
    px(-4,-8,2,2,s[2]); px(5,-8,2,2,s[2]);
  } else if (mode === 'type') {
    box(-5,-7,12,3,boot);
    for (let i=0;i<6;i++) px(-5+i*2,-6,1,1,i === step+1 ? shine : '#6ed7e3');
    px(-1,-5,4,1,'#778399');
    for (const x of [-4,3]) {
      const y = -8 + +(x > 0 ? left : right);
      px(x,y-1,3,3,c[1]); px(x,y,3,2,s[2]); px(x,y,2,1,s[3]);
    }
  } else if (mode === 'inspect') {
    box(3,-15,4,4,'#4189ac'); px(3,-15,3,2,'#83e2fa');
    px(3,-15,1,2,shine); px(7,-11,2,3,ink); px(6,-9,2,2,s[2]);
  } else if (mode === 'wait') {
    const y = step === 2 ? -12 : -9;
    px(5,y+1,3,2,shine); box(2,y,4,4,'#a5cbdf'); px(2,y,4,1,'#623849');
    px(2,y+1,2,3,shine); px(5,y+2,2,2,s[2]);
    px(3,y-2,1,1,'#d6e7f6'); px(3 + +up,y-4,1,1,'#b2cadf');
  } else if (mode === 'speak' || worry || mode === 'ponder') {
    const y = worry ? -16 : mode === 'ponder' ? -18 + +up : -12 + +up;
    box(5,y+3,2,Math.max(2,-9-y),c[2]);
    box(worry ? 3 : 5,y,2,3,s[2]); px(worry ? 3 : 5,y,2,1,s[3]);
  }
  if (profile.cache.size >= 24) profile.cache.delete(profile.cache.keys().next().value);
  profile.cache.set(key, img);
  return img;
}

function travel(p, room, spot) {
  // Retarget in the corridor instead of finishing a now-obsolete trip. Respect
  // the room's approach path in both directions when passing around furniture.
  const ahead = p.queue.findIndex(pt => pt.index !== undefined);
  const trip = ahead >= 0
    ? [...p.queue.slice(0, ahead), ...route(p.queue[ahead], room)]
    : [...(p.spot.via ? [p.spot.via] : []), ...route(p.room, room)];
  if (spot.via) trip.push(spot.via);
  trip.push(spot);
  let length = 0, prev = p;
  for (const pt of trip) { length += distance(prev, pt); prev = pt; }
  p.velocity = Math.max(112, length / 2.15);
  p.queue = trip;
  p.room = room;
  p.spot = spot;
}

function advance(p, dt) {
  let left = p.velocity * dt;
  while (left > 0 && p.queue.length) {
    const goal = p.queue[0], remaining = distance(goal, p);
    if (Math.abs(goal.x - p.x) > 1) p.face = Math.sign(goal.x - p.x);
    if (remaining <= left) {
      p.x = goal.x; p.y = goal.y;
      left -= remaining;
      p.queue.shift();
      if (!p.queue.length) {
        p.face = p.spot.face || p.profile.face;
        p.arrival = false;
        p.seated = 0;
      }
    } else {
      p.x += (goal.x - p.x) * left / remaining;
      p.y += (goal.y - p.y) * left / remaining;
      left = 0;
    }
  }
}

function pose(p, professional) {
  const {state, kind} = p.a;
  if (p.queue.length) return p.arrival || kind === 'task' || kind === 'read' ? 'carry' : 'walk';
  if (state === 'approval') return 'approval';
  if (state === 'waiting') return professional || p.room !== 'break' ? 'listen' : 'wait';
  if (state === 'failed' || state === 'interrupted') return professional || p.age > 4 ? 'still' : 'worry';
  if (state === 'completed') return !professional && p.age < 2.3 ? 'cheer' : 'still';
  if (state !== 'running') return 'still';
  if (p.age > 10) return 'listen';
  if (p.seated < 0.12) return 'still';
  switch (kind) {
    case 'read': case 'task': case 'turn_started': return 'read';
    case 'edit': case 'test': case 'command': case 'build': case 'tool': return 'type';
    case 'test_fail': case 'error': return professional ? 'still' : 'worry';
    case 'test_pass': return !professional && p.age < 2 ? 'cheer' : 'listen';
    case 'search': return 'inspect';
    case 'spawn': case 'communication': case 'message': return 'speak';
    case 'wait': return 'listen';
    default: return 'still';
  }
}

function renderPerson(ctx, p, at, t, options) {
  const {a, profile} = p, selected = a.id === options.selected;
  const size = clamp(options.size || 1, 0.5, 3);
  const time = t + profile.phase, walk = p.queue.length > 0;
  let mode = pose(p, options.professional);
  if (!options.professional && mode === 'still' && a.state === 'running' && time % 9 < 1) mode = 'ponder';
  const hz = walk ? (p.velocity > 170 ? 15 : 10) : mode === 'type' ? 10 :
             mode === 'cheer' ? 7 : mode === 'speak' ? 4 : 2.5;
  const frame = Math.floor(time * hz) & 3;
  const read = mode === 'read' || mode === 'inspect';
  const seated = read || ['type','speak','wait','listen'].includes(mode);
  const badge = byRoom.get(a.room)?.color || '#ffffff';
  const img = sprite(profile, mode, frame, time % 4.73 < .13, badge);
  const top = (seated ? 23 : 25) + (mode === 'cheer' ? 3 : 0);
  at.headY = at.y - top * size;
  at.walking = walk;
  at.room = p.room;
  ctx.save();
  ctx.translate(Math.round(at.x), Math.round(at.y));
  ctx.scale(size * p.face, size);
  const rect = (x,y,w,h,fill) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  };
  rect(-7,-2,14,3,'#0c0c23a8');
  rect(-5,1,10,1,'#0c0c2366');
  if (selected) {
    const light = frame < 2 ? '#7dfff1' : '#e3fff5';
    for (const x of [-11,8]) {
      rect(x,-3,3,1,light); rect(x,2,3,1,light); rect(x<0?-12:11,-2,1,4,light);
    }
    rect(-6,3,12,1,light);
  }
  ctx.drawImage(img, -16, -34);
  const approval = a.state === 'approval';
  const warning = a.state === 'failed' || (p.age < 5 && (a.kind === 'test_fail' || a.kind === 'error'));
  if (warning || approval) {
    const y = -24 - +(frame === 1);
    const color = warning ? '#ff5a62' : '#ffd062';
    rect(7,y,7,9,ink); rect(8,y+1,5,7,color); rect(10,y+2,1,3,ink); rect(10,y+6,1,1,ink);
  } else if (a.state === 'waiting') {
    rect(7,-23,7,7,ink); rect(8,-22,5,5,'#eec876');
    rect(10,-21,1,2,ink); rect(10,-20,2,1,ink);
  } else if (a.state === 'completed' || a.kind === 'test_pass' && p.age < 3) {
    rect(7,-23,8,7,ink);
    for (const [x,y] of [[8,-20],[9,-19],[10,-18],[11,-19],[12,-20],[13,-21]]) rect(x,y,1,2,'#86ff9f');
    if (mode === 'cheer') {
      for (let i=0; i<7; i++) {
        const progress = (time + i / 7) % 1;
        const x = Math.round((i%2 ? 1 : -1) * (7 + progress*7));
        const y = -16 - Math.round(Math.sin(progress*3.6) * (7 + i));
        rect(x,y,1 + (i&1),2 - (i&1),[badge,'#ffe985','#86ff9f','#ff89a0'][i%4]);
      }
    }
  }
  ctx.restore();
}

function envelope(ctx, flight, start, end) {
  const phase = flight.elapsed / 1.65;
  const bow = Math.min(45, distance(start, end) / 5 + 9, start.y - 30, end.y - 30);
  function path(u) {
    return {
      x: Math.round(start.x + (end.x - start.x) * u),
      y: Math.round(start.y + (end.y - start.y) * u - Math.sin(u*Math.PI) * bow - 13)
    };
  }
  const folder = flight.kind === 'spawn' || flight.kind === 'task';
  const color = folder ? '#ffcf69' : flight.kind === 'turn_completed' ? '#88ffbd' : '#79eeff';
  const n = Math.max(1,Math.round(distance(start,end) / 6));
  ctx.fillStyle = color;
  for (let i=0; i<=n; i++) {
    const u = i/n, pt = path(u);
    ctx.globalAlpha = u < phase && phase - u < .12 ? .98 : .44;
    ctx.fillRect(pt.x,pt.y,2,1);
  }
  ctx.globalAlpha = 1;
  const {x,y} = path(phase);
  flight.x = x; flight.y = y;
  ctx.fillStyle = ink; ctx.fillRect(x-6,y-4,13,9);
  ctx.fillStyle = color; ctx.fillRect(x-5,y-3,11,7);
  if (folder) {
    ctx.fillRect(x-5,y-5,5,2);
    ctx.fillStyle = '#d18535'; ctx.fillRect(x-5,y-3,11,2);
    ctx.fillStyle = shine; ctx.fillRect(x-4,y-2,9,1);
  } else {
    ctx.fillStyle = '#e8fbff'; ctx.fillRect(x-5,y-3,11,2);
    ctx.fillStyle = ink;
    for (let i=0; i<5; i++) ctx.fillRect(x-5+i*2,y-2+Math.min(i,4-i),3,1);
  }
}

const relays = new Set(['spawn','communication','message','task','turn_completed']);

export function createPeople() {
  const people = new Map(), positions = new Map(), deliveries = [];
  const recent = new Set();
  let initialized = false, elapsed = 0, elevatorUntil = 0;

  function reset() {
    people.clear();
    positions.clear();
    deliveries.length = 0;
    recent.clear();
    initialized = false;
    elevatorUntil = 0;
  }

  function relay(e, ids, now) {
    const sender = e.agent || e.id;
    if (!e.target || !relays.has(e.kind) || sender === e.target ||
        !ids.has(sender) || !ids.has(e.target)) return;
    // A history import, an agent check and an interruption are not new messages.
    if (Number.isFinite(now) && Number.isFinite(e.ts) && now - e.ts > 5) return;
    if (['interrupted','waited'].includes(e.action) ||
        ['Agent interruption recorded','Checked an agent'].includes(e.caption)) return;
    const key = [sender, e.ts, e.kind, e.target].join('/');
    if (recent.has(key)) return;
    if (recent.size >= 1024) recent.delete(recent.values().next().value);
    recent.add(key);
    const result = e.action === 'completed' || e.caption === 'Agent returned a result';
    deliveries.push({
      from:result ? e.target : sender, to:result ? sender : e.target,
      kind:result ? 'turn_completed' : e.kind, ts:e.ts, elapsed:0, event:e
    });
  }

  function draw(ctx, agents, t, dt, options = {}) {
    const step = clamp(dt || 0, 0, .25) * clamp(options.speed || 1, .1, 8);
    elapsed += step;
    const ids = new Set(agents.map(a => a.id));
    const used = new Set();
    for (const [id, p] of people) {
      if (ids.has(id)) used.add(p.spot);
      else { people.delete(id); positions.delete(id); }
    }
    function seat(room) {
      const list = places.get(room);
      const spot = list.find(s => !used.has(s)) || list[list.length - 1];
      used.add(spot);
      return spot;
    }
    for (const a of agents) {
      const room = places.has(a.room) ? a.room : a.parent ? 'dev' : 'lead';
      let p = people.get(a.id);
      if (!p) {
        const spot = seat(room), start = initialized ? entrance : spot;
        const profile = identity(a);
        p = {
          id:a.id, x:start.x, y:start.y, room:initialized ? 'lobby' : room, spot:start,
          face:spot.face || profile.face, profile, age:0, queue:[], arrival:initialized,
          seated:1, target:room, dwell:0, offX:0, offY:0
        };
        people.set(a.id,p);
        positions.set(a.id,{x:p.x,y:p.y});
        if (initialized) {
          travel(p, room, spot);
          elevatorUntil = elapsed + 1.15;
        }
      }
      if (p.profile.seed !== (a.appearance || a.id)) p.profile = identity(a);
      if (room !== p.target) { p.target = room; p.dwell = 0; }
      p.dwell += step;
      if (p.room !== room && p.dwell >= .38) {
        used.delete(p.spot);
        travel(p, room, seat(room));
      }
      const changed = a.ts !== p.ts || a.kind !== p.kind || a.target !== p.recipient;
      if (changed && initialized && !options.events) relay(a, ids, options.now);
      p.ts = a.ts; p.kind = a.kind; p.recipient = a.target;
      p.age = Number.isFinite(options.now) && Number.isFinite(a.ts)
        ? Math.max(0, options.now - a.ts)
        : changed ? 0 : p.age + step;
      p.a = a;
      p.seated += step;
      advance(p, step);
    }
    // Keep intermediate messages even if the same poll also contains later work.
    if (initialized && options.events) {
      for (const event of options.events) relay(event, ids, options.now);
    }
    initialized = true;

    const actors = [...people.values()];
    // A small lateral sidestep lets passing actors share narrow corridors. Never
    // push seated employees away from their assigned station.
    for (const p of actors) {
      let x = 0, y = 0;
      const goal = p.queue[0];
      if (goal) {
        for (const q of actors) {
          if (p === q || Math.abs(p.x-q.x)>13 || Math.abs(p.y-q.y)>11) continue;
          const side = p.id < q.id ? 1 : -1;
          if (Math.abs(goal.x-p.x) > Math.abs(goal.y-p.y)) y += side*3;
          else x += side*4;
        }
      }
      const smooth = Math.min(1, step * 15);
      p.offX += (clamp(x,-6,6)-p.offX) * smooth;
      p.offY += (clamp(y,-4,4)-p.offY) * smooth;
      const at = positions.get(p.id);
      at.x = p.x + p.offX; at.y = p.y + p.offY;
    }
    actors.sort((a,b) => a.y-b.y);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const p of actors) renderPerson(ctx, p, positions.get(p.id), t * (options.speed || 1), options);
    for (let i = deliveries.length-1; i>=0; i--) {
      const d = deliveries[i], start = positions.get(d.from), end = positions.get(d.to);
      d.elapsed += step;
      if (!start || !end || d.elapsed >= 1.65) deliveries.splice(i,1);
      else envelope(ctx,d,start,end);
    }
    ctx.restore();
  }
  return {draw, positions, deliveries, reset, get arriving() { return elapsed < elevatorUntil; }};
}
