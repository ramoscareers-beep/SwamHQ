// A single, opt-in Web Audio graph. No timers, samples, fetches or device input.
const levels = { ambient: 18, activity: 32, notifications: 35, alerts: 40, music: 0 }
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const channel = {
  test_fail: 'alerts', error: 'alerts', interrupted: 'alerts', turn_failed: 'alerts', approval: 'alerts',
  test_pass: 'notifications', turn_completed: 'notifications', communication: 'notifications',
  message: 'notifications', spawn: 'notifications',
  turn_started: 'activity', edit: 'activity', read: 'activity', search: 'activity', wait: 'activity',
  command: 'activity', build: 'activity', test: 'activity', tool: 'activity', task: 'activity',
}

export function createSound() {
  let ctx, noise, nextChord = 0, bar = 0
  const buses = new Map(), recent = new Set()
  const volumes = { ...levels }

  function close() {
    if (ctx) ctx.close().catch(() => {})
    ctx = noise = null
    nextChord = bar = 0
    buses.clear()
    recent.clear()
  }

  function enable(enabled) {
    if (!enabled) {
      close()
      return false
    }
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Audio) return false
    if (!ctx) {
      try {
        ctx = new Audio({ latencyHint: 'playback' })
        for (const [name, amount] of Object.entries(volumes)) {
          const gain = ctx.createGain()
          gain.gain.value = amount / 100
          gain.connect(ctx.destination)
          buses.set(name, gain)
        }
        noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
        const samples = noise.getChannelData(0)
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
        // Continuous air and a low server hum share the same ambience fader.
        const air = ctx.createBufferSource()
        air.buffer = noise
        air.loop = true
        const filter = ctx.createBiquadFilter()
        filter.frequency.value = 650
        const fan = ctx.createGain()
        fan.gain.value = 0.07
        air.connect(filter).connect(fan).connect(buses.get('ambient'))
        air.start()
        const hum = ctx.createOscillator()
        hum.frequency.value = 88
        const level = ctx.createGain()
        level.gain.value = 0.012
        hum.connect(level).connect(buses.get('ambient'))
        hum.start()
      } catch {
        close()
        return false
      }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    return true
  }

  function note(bus, at, frequency, length, volume, pan, timbre = 'sine') {
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(volume, at + Math.min(length / 5, 0.09))
    envelope.gain.exponentialRampToValueAtTime(0.00001, at + length)
    const balance = ctx.createStereoPanner()
    balance.pan.value = pan
    envelope.connect(balance).connect(buses.get(bus))
    let source
    if (timbre === 'noise') {
      source = ctx.createBufferSource()
      source.buffer = noise
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = frequency
      source.connect(filter).connect(envelope)
    } else {
      source = ctx.createOscillator()
      source.type = timbre
      source.frequency.value = frequency
      source.connect(envelope)
    }
    source.start(at)
    source.stop(at + length)
  }

  function cue(e, at) {
    const pan = Number.isFinite(e.pan) ? clamp(e.pan, -1, 1) : 0
    const gain = Number.isFinite(e.gain) ? clamp(e.gain, 0, 1) : 1 - Math.abs(pan) * 0.3
    if (!gain) return
    const bus = channel[e.kind]
    const sound = (hz, len, vol, delay = 0, wave) =>
      note(bus, at + delay, hz, len, vol * gain, pan, wave)
    if (bus === 'alerts') {
      sound(440, .32, .085)
      sound(e.kind === 'approval' ? 554 : 330, .4, .075, .13)
    } else if (e.kind === 'turn_completed' || e.kind === 'test_pass') {
      sound(523, .25, .05)
      sound(659, .3, .055, .08)
      if (e.kind === 'turn_completed') sound(784, .38, .04, .16)
    } else if (e.kind === 'spawn') {
      sound(500, .22, .08, 0, 'noise')
      sound(880, .42, .045, .12)
    } else if (bus === 'notifications') {
      sound(698, .18, .035)
    } else if (e.kind === 'turn_started') {
      for (let i = 0; i < 3; i++) sound(210, .12, .16, i * .19, 'noise')
    } else if (e.kind === 'build' || e.kind === 'wait') {
      sound(e.kind === 'wait' ? 1900 : 310, .68, .085, 0, 'noise')
    } else if (e.kind === 'task') {
      for (let i = 0; i < 4; i++) sound(970, .1, .07, i * .07, 'noise')
    } else {
      const clicks = e.kind === 'edit' || e.kind === 'command' ? 4 : 1
      for (let i = 0; i < clicks; i++) sound(2100 + (i % 3) * 480, .046, .11, i * .078, 'noise')
    }
  }

  function update(events = [], options = {}) {
    for (const name of Object.keys(levels)) {
      if (!Number.isFinite(options[name])) continue
      const value = clamp(options[name], 0, 100)
      if (volumes[name] === value) continue
      volumes[name] = value
      const bus = buses.get(name)
      if (bus) bus.gain.setTargetAtTime(value / 100, ctx.currentTime, .015)
    }
    if (!ctx || ctx.state !== 'running') return
    const now = ctx.currentTime
    if (volumes.music && now >= nextChord) {
      const progression = [[147, 220, 329.6], [110, 164.8, 277.2], [123.5, 185, 293.7], [98, 147, 246.9]]
      progression[bar++ % 4].forEach((f, i) =>
        note('music', now + .02 + i * .36, f, 4.3, .038, (i - 1) * .25))
      nextChord = now + 3.95
    }
    // Large swarms can emit dozens of events at once. Reserve a cue for each
    // category and play only its newest event, even on a repeated UI refresh.
    const newest = new Map()
    for (const e of events) {
      const bus = channel[e.kind]
      if (!buses.has(bus)) continue
      const key = e.id || [e.agent, e.ts, e.kind].join('/')
      if (recent.has(key)) continue
      recent.add(key)
      if (recent.size > 512) recent.delete(recent.values().next().value)
      if (volumes[bus] && (!newest.has(bus) || newest.get(bus).ts <= e.ts)) newest.set(bus, e)
    }
    let at = now + .02
    for (const bus of ['alerts', 'notifications', 'activity']) {
      if (newest.has(bus)) {
        cue(newest.get(bus), at)
        at += .14
      }
    }
  }

  return { enable, update, close }
}
