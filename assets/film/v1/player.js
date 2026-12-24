// The v1 HLS rendition has independent four-second fragments at 24 fps.
// Read only its video run. Reject other layouts instead of feeding bad frames
// to the decoder if the film is repackaged.
const fps = 24, segmentFrames = fps * 4, duration = 148
function box(bytes, type) {
  const index = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).indexOf(type)
  if (index < 4) throw new Error('Missing ' + type)
  return index - 4
}
export function videoSamples(bytes, part) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const int = at => view.getUint32(at)
  const moof = box(bytes, 'moof'), run = box(bytes, 'trun')
  if (int(run + 8) !== 0xa05 || int(run + 12) !== segmentFrames || int(run + 20) !== 0x02000000)
    throw new Error('Unexpected film segment')
  let offset = moof + int(run + 16)
  return Array.from({length:segmentFrames}, (_, i) => {
    // Sample durations are 512 ticks, with two frames of presentation delay.
    const size = int(run + 24 + i * 8), delay = int(run + 28 + i * 8) / 512
    const timestamp = Math.round((part * segmentFrames + i + delay - 2) * 1e6 / fps)
    const data = bytes.subarray(offset, offset + size)
    offset += size
    if (!size || offset > bytes.length) throw new Error('Incomplete film segment')
    return {type: i ? 'delta' : 'key', timestamp, data}
  })
}
function parseCues(text) {
  const seconds = value => value.split(':').reduce((t, n) => t * 60 + Number(n), 0)
  return text.trim().split(/\r?\n\r?\n/).slice(1).map(block => {
    const [times, ...lines] = block.split(/\r?\n/)
    const [start, end] = times.split(' --> ').map(seconds)
    return {start, end, text:lines.join(' ')}
  })
}
const clock = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')

export function prepare(panel, {signal, position, muted, status, save, failed}) {
  const find = selector => panel.querySelector(selector)
  const canvas = find('canvas'), context = canvas.getContext('2d', {alpha:false})
  const toggle = find('.film-toggle'), mute = find('.film-mute'), cc = find('.film-cc')
  const progress = find('input'), time = find('.film-time'), caption = find('.film-caption')
  const audio = new AudioContext(), gain = audio.createGain()
  gain.connect(audio.destination)
  let track, config, decoder, sound, startTime, animation, stall, fade
  let playing = false, scrubbing = false, cues = [], next, last, ready = [], target = position
  const parts = new Map()
  async function fetchFile(name) {
    const response = await fetch(new URL(name, import.meta.url), {signal})
    if (!response.ok) throw new Error(name)
    return response.arrayBuffer()
  }
  function getPart(part) {
    if (parts.has(part) || part >= duration / 4) return
    const path = '720/part' + String(part).padStart(2, '0') + '.mp4'
    parts.set(part, null)
    fetchFile(path).then(data => {
      if (parts.has(part)) parts.set(part, videoSamples(new Uint8Array(data), part))
    }).catch(() => { if (parts.has(part)) failed() })
  }
  function setMute(value) {
    muted = value
    gain.gain.value = muted ? 0 : 1
    mute.classList.toggle('muted', muted)
    mute.ariaLabel = muted ? 'Unmute film' : 'Mute film'
  }
  function display() {
    if (scrubbing) return
    progress.value = target
    time.textContent = clock(target)
    progress.setAttribute('aria-valuetext', time.textContent + ' of 2:28')
    const cue = cc.getAttribute('aria-pressed') === 'true' && cues.find(c => c.start <= target && c.end > target)
    caption.hidden = !cue
    if (cue && caption.textContent !== cue.text) caption.textContent = cue.text
  }
  function stopSound() {
    sound?.stop()
    sound = null
  }
  function clearFrames() {
    if (decoder && decoder.state !== 'closed') decoder.close()
    decoder = null
    ready.forEach(frame => frame.close())
    ready = []
  }
  function seek(value) {
    stopSound()
    clearFrames()
    target = value
    const part = Math.min(Math.floor(value / 4), duration / 4 - 1)
    for (const key of parts.keys()) if (key !== part && key !== part + 1) parts.delete(key)
    next = part * segmentFrames
    last = -1
    getPart(part)
    display()
    requestTick()
  }
  function showControls() {
    clearTimeout(fade)
    panel.classList.remove('hide-controls')
    if (playing) fade = setTimeout(() => panel.classList.add('hide-controls'), 2800)
  }
  function setPlaying(value) {
    playing = value
    showControls()
    toggle.ariaLabel = playing ? 'Pause film' : 'Play film'
    find('.film-toggle use').setAttribute('href', playing ? '#pause' : '#play')
    if (!playing) {
      stopSound()
      clearTimeout(stall)
      stall = null
      status()
    }
  }
  function play() {
    if (signal.aborted) return
    if (target >= duration) seek(0)
    status('Loading film…')
    setPlaying(true)
    // Resume in the tap handler, before awaiting any network or decoder work.
    audio.resume().catch(failed)
    requestTick()
  }
  function requestTick() {
    if (!animation && !signal.aborted) animation = requestAnimationFrame(tick)
  }
  function decode(frame) {
    // A backgrounded page can skip an entire fragment between paints.
    if (next < Math.floor(frame / segmentFrames) * segmentFrames) seek(target)
    if (!decoder) {
      decoder = new VideoDecoder({output: image => ready.push(image), error:failed})
      decoder.configure(config)
    }
    // Bound decoded frames on mobile, including when seeking into a GOP.
    const part = Math.floor(frame / segmentFrames)
    for (const key of parts.keys()) if (key < part) parts.delete(key)
    if (playing || frame + 12 > (part + 1) * segmentFrames) getPart(part + 1)
    while (next < Math.min(duration * fps, frame + 12) && decoder.decodeQueueSize < 12) {
      const samples = parts.get(Math.floor(next / segmentFrames))
      if (!samples) break
      decoder.decode(new EncodedVideoChunk(samples[next % segmentFrames]))
      if (++next === duration * fps) decoder.flush().catch(e => {
        if (e.name !== 'AbortError') failed()
      })
    }
    let show
    while (ready.length && Math.round(ready[0].timestamp * fps / 1e6) <= frame) {
      show?.close()
      show = ready.shift()
    }
    if (show) {
      last = Math.round(show.timestamp * fps / 1e6)
      context.drawImage(show, 0, 0, canvas.width, canvas.height)
      show.close()
    }
  }
  function tick() {
    animation = null
    if (signal.aborted || scrubbing) return
    if (sound) target = Math.min(duration, audio.currentTime - startTime)
    const frame = Math.min(duration * fps - 1, Math.floor(target * fps))
    try {
      if (config) decode(frame)
      if (target >= duration) setPlaying(false)
      if (playing && (!sound || frame - last > 3)) {
        if (last === frame && track && audio.state === 'running') {
          clearTimeout(stall)
          stall = null
          status()
          sound = audio.createBufferSource()
          sound.buffer = track
          sound.connect(gain)
          startTime = audio.currentTime - target
          // Skip one AAC priming packet before the first presented frame.
          sound.start(0, target + 1024 / 48000)
          showControls()
        } else {
          stopSound()
          if (!stall) {
            stall = setTimeout(failed, 15000)
            status('Loading film…')
          }
        }
      }
      display()
      if (playing || last !== frame) requestTick()
    } catch { failed() }
  }
  signal.addEventListener('abort', () => {
    save(target >= duration ? 0 : target)
    cancelAnimationFrame(animation)
    clearTimeout(fade)
    clearTimeout(stall)
    stopSound()
    clearFrames()
    parts.clear()
    context.clearRect(0, 0, canvas.width, canvas.height)
    audio.close()
  })
  toggle.addEventListener('click', () => playing ? setPlaying(false) : play(), {signal})
  canvas.addEventListener('click', () => {
    if (panel.classList.contains('hide-controls')) showControls()
    else toggle.click()
  }, {signal})
  panel.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') showControls() }, {signal})
  find('.film-controls').addEventListener('click', showControls, {signal})
  mute.addEventListener('click', () => setMute(!muted), {signal})
  cc.addEventListener('click', () => {
    cc.setAttribute('aria-pressed', String(cc.getAttribute('aria-pressed') !== 'true'))
    display()
  }, {signal})
  // Dragging through the timeline should request only the destination fragment.
  progress.addEventListener('input', () => {
    scrubbing = true
    stopSound()
    showControls()
    time.textContent = clock(Number(progress.value))
  }, {signal})
  progress.addEventListener('change', () => {
    scrubbing = false
    seek(Number(progress.value))
  }, {signal})
  audio.addEventListener('statechange', () => {
    if (sound && audio.state !== 'running') setPlaying(false)
  }, {signal})
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) setPlaying(false)
  }, {signal})
  fetchFile('720/init.mp4').then(data => {
    const start = box(new Uint8Array(data), 'avcC')
    const description = data.slice(start + 8, start + new DataView(data).getUint32(start))
    config = {codec:'avc1.4d401f', description}
  }).catch(failed)
  fetchFile('audio.m4a').then(data => audio.decodeAudioData(data)).then(buffer => { track = buffer }).catch(failed)
  fetchFile('../../tanagra-en.vtt').then(data => {
    cues = parseCues(new TextDecoder().decode(data))
  }).catch(() => { if (!signal.aborted) cc.hidden = true })
  cc.hidden = false
  setPlaying(false)
  setMute(muted)
  seek(position)
  return play
}
