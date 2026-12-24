const $ = (selector, root = document) => root.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const clamp = n => Math.max(0, Math.min(1, n))
const header = $('header'), menu = $('.menu')
const motion = $('#motion'), media = matchMedia('(prefers-reduced-motion: reduce)')
let moving = !media.matches
const icon = (button, active, name) => {
  $('use', button).setAttribute('href', active ? '#pause' : '#play')
  button.title = button.ariaLabel = (active ? 'Pause ' : 'Play ') + name
}
function navigation(open) {
  menu.setAttribute('aria-expanded', String(open))
  header.classList.toggle('expanded', open)
}
menu.onclick = () => {
  const open = !header.classList.contains('expanded')
  navigation(open)
  if (open) $('nav a').focus({preventScroll:true})
}
const hotspots = all('.pin button')
function inspect(target) {
  for (const pin of hotspots)
    pin.setAttribute('aria-expanded', String(pin === target && pin.getAttribute('aria-expanded') !== 'true'))
}
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) navigation(false)
  inspect(event.target.closest('.pin button'))
})
document.addEventListener('focusin', event => {
  if (!event.target.closest('.pin')) inspect()
  if (!header.contains(event.target)) navigation(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    inspect()
    if (header.classList.contains('expanded')) { menu.focus(); navigation(false) }
  }
})
const dialog = $('#zoom'), enlarge = $('.full'), plate = $('.lens img')
const choices = all('.choices button')
choices.forEach(button => {
  button.onclick = () => {
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice === button))
    const name = $('strong',button).textContent
    plate.src = enlarge.href = 'assets/' + button.dataset.id + '.webp'
    plate.alt = 'Parallel paths and their dependencies in the ' + name + ' lens'
    enlarge.ariaLabel = 'Enlarge ' + name + ' view'
    if (moving) plate.animate([{opacity:.48,transform:'scale(1.026)'},{opacity:1,transform:'none'}], {duration:390,easing:'ease-out'})
  }
})
plate.onclick = () => enlarge.click()
enlarge.onclick = e => {
  if (!dialog.showModal) return
  e.preventDefault()
  const image = $('img', dialog)
  image.src = plate.src
  image.alt = plate.alt
  dialog.showModal()
}
dialog.onclick = e => { if (e.target === dialog || e.target.closest('button')) dialog.close() }

// Keep the original MP4 link usable without JavaScript and in a separate tab.
const film = $('#film'), watch = $('.film-link')
const maximize = $('.maximize', film), notice = $('.film-status', film)
const action = $('button', notice)
let movie = $('video', film), resumeTime = 0, waitForFilm
const filmTemplate = movie.cloneNode(true)
const alternatePlayer = $('.film-alternate', film), directFilm = $('.film-direct', film)
let recovery

function filmStatus(message, label, onClick) {
  notice.hidden = !message
  alternatePlayer.inert = !notice.hidden
  $('a', notice).hidden = !directFilm.hidden
  $('span', notice).textContent = message || ''
  action.hidden = !label
  action.textContent = label || ''
  action.onclick = label ? onClick : null
}
function filmSources() {
  const mobile = matchMedia('(pointer: coarse), (max-width: 740px)').matches || navigator.connection?.saveData
  const adaptive = movie.canPlayType('application/vnd.apple.mpegurl') || movie.canPlayType('application/x-mpegURL')
  const alternate = adaptive ? movie.dataset.stream : movie.dataset.mobile
  return mobile ? [alternate, watch.href] : [watch.href, alternate]
}
function releaseFilm() {
  recovery?.abort()
  recovery = null
  directFilm.hidden = alternatePlayer.hidden = true
  movie.hidden = false
  filmStatus()
  movie.onerror = movie.onplay = movie.onwaiting = movie.onplaying = movie.onloadedmetadata = null
  clearTimeout(waitForFilm)
  movie.pause()
  movie.removeAttribute('src')
  movie.load()
}
// If WebKit rejects both media URLs, fetch the same film as data. The
// alternate player loads only on failure, and owns no resources after close.
async function recoverFilm() {
  releaseFilm()
  recovery = new AbortController()
  const { signal } = recovery
  const current = () => film.open && !signal.aborted
  function browserPlayer() {
    if (!current()) return
    releaseFilm()
    const frame = document.createElement('iframe')
    frame.title = 'Tanagra film'
    frame.allowFullscreen = true
    frame.src = watch.href
    movie.hidden = true
    directFilm.hidden = false
    movie.after(frame)
    recovery = new AbortController()
    recovery.signal.addEventListener('abort', () => frame.remove())
    filmStatus()
  }
  if (!window.VideoDecoder || !window.AudioContext) return browserPlayer()
  filmStatus('Loading player…')
  try {
    const { prepare } = await import('./assets/film/v1/player.js')
    if (!current()) return
    movie.hidden = true
    alternatePlayer.hidden = directFilm.hidden = false
    const start = prepare(alternatePlayer, {
      signal, muted: movie.muted, position: resumeTime,
      save: time => { resumeTime = time },
      status: filmStatus, failed: browserPlayer
    })
    filmStatus('Ready to watch', 'Play film', start)
  } catch { browserPlayer() }
}
function loadFilm(autoplay, sources = filmSources()) {
  // Use a fresh media element and ignore late events from earlier attempts.
  const player = filmTemplate.cloneNode(true)
  player.muted = movie.muted
  player.poster = $('.hardware').currentSrc || $('.hardware').src
  player.preload = autoplay ? 'auto' : 'metadata'
  releaseFilm()
  movie.replaceWith(player)
  movie = player
  const current = () => film.open && movie === player && !recovery
  let requested = autoplay
  function failed() {
    if (!current()) return
    clearTimeout(waitForFilm)
    resumeTime = player.currentTime || resumeTime
    if (sources.length > 1) return loadFilm(requested, sources.slice(1))
    recoverFilm()
  }
  function playNow() {
    if (!current()) return
    requested = true
    filmStatus()
    player.play().catch(error => {
      if (!current() || error.name === 'AbortError') return
      if (error.name === 'NotAllowedError') filmStatus('Ready to watch', 'Play film', playNow)
      else failed()
    })
  }
  // If the browser never reports a failure, let the viewer switch sources
  // without waiting indefinitely or losing their place on a slow connection.
  function checkDelay() {
    if (!current() || !requested || !notice.hidden) return
    clearTimeout(waitForFilm)
    waitForFilm = setTimeout(() => {
      if (!current() || player.paused || !notice.hidden || player.readyState >= 3) return
      filmStatus('Taking longer than expected.', 'Switch player', failed)
    }, 12000)
  }
  player.onerror = failed
  player.onloadedmetadata = () => {
    if (!current()) return
    if (resumeTime > 0 && resumeTime < player.duration) player.currentTime = resumeTime
    resumeTime = 0
  }
  player.onplay = () => { requested = true; checkDelay() }
  player.onwaiting = checkDelay
  player.onplaying = () => {
    if (!current()) return
    clearTimeout(waitForFilm)
    filmStatus()
  }
  player.src = sources[0]
  if (autoplay) playNow()
}

function expandFilm(expanded) {
  film.classList.toggle('expanded', expanded)
  maximize.title = maximize.ariaLabel = expanded ? 'Restore film' : 'Maximize film'
}
maximize.onclick = async () => {
  if (film.classList.contains('expanded')) return expandFilm(false)
  try {
    if (!recovery && movie.readyState && document.fullscreenEnabled && movie.requestFullscreen) {
      await movie.requestFullscreen()
      return
    }
    if (!recovery && movie.readyState && movie.webkitEnterFullscreen && movie.webkitSupportsFullscreen !== false) {
      movie.webkitEnterFullscreen()
      return
    }
  } catch { /* Restricted web views can still fill the available viewport. */ }
  if (film.open) expandFilm(true)
}
film.addEventListener('cancel', event => {
  if (!film.classList.contains('expanded')) return
  event.preventDefault()
  expandFilm(false)
})
function showFilm(autoplay) {
  if (film.open) return
  cancel()
  film.showModal()
  if (new URLSearchParams(location.search).get('player') === 'compat') recoverFilm()
  else loadFilm(autoplay)
}
watch.onclick = event => {
  if (!film.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  showFilm(true)
}
$('.close-film', film).onclick = () => film.close()
film.onclick = event => { if (event.target === film) film.close() }
film.onclose = () => {
  if (!recovery) resumeTime = movie.ended ? 0 : movie.currentTime || resumeTime
  releaseFilm()
  expandFilm(false)
  if (location.hash === '#film') history.replaceState(null, '', location.pathname + location.search)
  wake()
}
function filmLink() {
  if (location.hash === '#film' && film.showModal) showFilm(false)
  else if (film.open) film.close()
}
addEventListener('hashchange', filmLink)

// One render of the practice project, sampled in either direction. The same
// playhead drives the range, the chapter copy and the in-scene callouts.
const story = $('.story'), frame = $('.scene'), still = $('.standin'), video = $('.plate video')
const scrub = $('.scrub input'), demo = $('#demo'), progress = $('#position')
const chapters = all('.chapters button'), captions = all('.chapters p')
const positions = [.12,.729,1]
let playhead = 0, chapter = -1, playing = false, pinned = false, loaded = false
let jumpTarget = 0, startY = 0, distance = 0, playingSince = 0, playFrom = 0, pending = false, jump = false
const cheap = navigator.connection?.saveData
// A local blob is seekable even on hosts without HTTP range support.
// Keep an appropriate static view on screen until a target frame is ready.
async function requestMovie() {
  if (loaded || (!moving && !playing)) return
  loaded = true
  try {
    const size = innerWidth < 800 || cheap ? '-sm' : ''
    const response = await fetch('assets/system' + size + '.mp4')
    if (!response.ok) throw new Error('Demo unavailable')
    video.src = URL.createObjectURL(await response.blob())
    video.preload = 'auto'
    video.load()
  } catch {
    loaded = false
  }
}
function seek() {
  if (!Number.isFinite(video.duration) || video.seeking) return
  const target = playhead * (video.duration - .022)
  if (Math.abs(video.currentTime - target) > .018) video.currentTime = target
}
video.addEventListener('loadeddata', () => {
  if ((moving || playing) && playhead < .03) $('.plate').classList.add('video-ready')
  seek()
})
video.addEventListener('seeked', () => {
  if (moving || playing) $('.plate').classList.add('video-ready')
  seek()
})
video.addEventListener('error', () => $('.plate').classList.remove('video-ready'))
function display(value) {
  playhead = clamp(value)
  const index = playhead < .36 ? 0 : playhead < .808 ? 1 : 2
  if (chapter !== index) {
    chapter = index
    chapters.forEach((button, n) => {
      button.setAttribute('aria-expanded', String(index === n))
      captions[n].hidden = n !== index
    })
    still.src = index ? 'assets/planes.webp' : 'assets/floor.webp'
    still.alt = index ? 'Two sessions changing where work splits and where it rejoins' : 'The original model with paths between nineteen connected machines'
    progress.textContent = '0' + (index + 1) + ' / 03'
  }
  const val = Math.round(playhead * 1000)
  scrub.value = val
  scrub.setAttribute('aria-valuetext', chapters[chapter].textContent.slice(2) + ', ' + Math.round(val / 10) + '%')
  scrub.style.setProperty('--at', val / 10 + '%')
  $('.chapters').style.setProperty('--completion', clamp((playhead-[0,.36,.808][index])/[.36,.448,.192][index]))
  const labels = $('.plate').classList.contains('video-ready') ? clamp((playhead - .66)*19) : +(index > 0)
  $('.callouts').style.opacity = labels
  $('.callouts').setAttribute('aria-hidden',String(!labels))
  if (moving || playing) seek()
}
function stop() {
  playing = false
  icon(demo,false,'example')
  if (!moving) {
    $('.plate').classList.remove('video-ready')
    display(playhead)
  }
}
function play() {
  const reset = playhead >= .99
  playing = true
  requestMovie()
  if (video.readyState >= 2) $('.plate').classList.add('video-ready')
  playingSince = performance.now()
  playFrom = reset ? 0 : playhead
  icon(demo,true,'example')
  requestAnimationFrame(tickDemo)
}
function tickDemo(time) {
  if (!playing) return
  const value = clamp(playFrom + (time - playingSince) / 11400)
  if (pinned) window.scrollTo(0, startY + distance * value)
  display(value)
  if (value >= 1) stop()
  else requestAnimationFrame(tickDemo)
}
function manual(value, smooth) {
  jump = false
  stop()
  requestMovie()
  if (pinned) window.scrollTo({top:startY + distance * value, behavior:smooth ? 'smooth' : 'instant'})
  if (!pinned || !smooth) display(value)
}
chapters.forEach((button,n) => {button.onclick = () => manual(positions[n], true)})
scrub.oninput = () => manual(Number(scrub.value)/1000,false)
demo.onclick = () => playing ? stop() : play()
const cancel = () => {jump = false; if (playing) stop()}
for (const type of ['wheel','touchstart','pointerdown','keydown']) addEventListener(type,cancel,{passive:true})
demo.addEventListener('pointerdown',e => e.stopPropagation())
demo.addEventListener('touchstart',e => e.stopPropagation())
demo.addEventListener('keydown',e => e.stopPropagation())
$('.cue').onclick = e => {
  e.preventDefault()
  stop()
  jump = true
  requestMovie()
  const surface = $('.interactive').getBoundingClientRect()
  const room = innerHeight - header.offsetHeight
  jumpTarget = pinned ? startY : (frame.offsetHeight > room ?
    surface.top + scrollY - header.offsetHeight - (room - surface.height)/2 :
    startY - header.offsetHeight)
  window.scrollTo({top:jumpTarget,behavior:moving?'smooth':'instant'})
  schedule()
}
let near = false
new IntersectionObserver(entries => {
  near = entries[0].isIntersecting
  if (near && moving && !cheap && scrollY > 80) requestMovie()
}, {rootMargin:'45% 0px'}).observe(story)

// Atmospheric light, anchored to the turns in the hero machinery.
const world = $('.world'), hero = $('.hero'), rays = $('#rays'), threads = $('#threads')
const c = rays.getContext('2d'), f = threads.getContext('2d')
rays.width=1672; rays.height=941
const TAU = Math.PI*2
let mx=0,my=0,px=0,py=0,heroPosition=0,footerPosition=0
let seed = 79
function random(){seed=seed*16807%2147483647;return seed/2147483647}
const dust = Array.from({length:90},()=>[random()*1672,random()*940,random(),random()*TAU])
function glow(ctx,x,y,r,rgb,alpha) {
  const gradient=ctx.createRadialGradient(x,y,0,x,y,r)
  gradient.addColorStop(0,'rgba('+rgb+','+alpha+')')
  gradient.addColorStop(.36,'rgba('+rgb+','+alpha*.28+')')
  gradient.addColorStop(1,'rgba('+rgb+',0)')
  ctx.fillStyle=gradient;ctx.fillRect(x-r,y-r,2*r,2*r)
}
const ice='106,255,228',gold='255,147,66',sky='113,191,255'
function light(t) {
  c.clearRect(0,0,1672,941)
  c.globalCompositeOperation='lighter'
  const phase=t*.26%1
  // Traveling glints pick out first the input, then the active output.
  const input=clamp(phase/.45),output=clamp((phase-.51)/.49)
  if(input<1)glow(c,735+275*input,939-326*input,88,ice,.76*Math.sin(input*Math.PI))
  if(output>0)glow(c,1387+285*output,335-304*output+87*output*output,64,ice,.85*Math.sin(output*Math.PI))
  const u=t*.24%1
  glow(c,235+554*u,575-166*u+57*u*u,46,gold,.95*Math.sin(u*Math.PI))
  glow(c,1092,126,127,ice,.19+.11*Math.sin(t*2.2))
  glow(c,1345,368,96,gold,.23+.17*Math.cos(phase*TAU-Math.PI))
  glow(c,906,701,100,ice,.2+.12*Math.sin(t*2.9))
  for(const [x,y,z,o] of dust) {
    const yy=(y+1100-(t*(8+z*13))%1100)%1100
    const xx=x+Math.cos(t*.4+o)*13+px*(9+z*13)
    const alpha=(.38+.32*Math.sin(t*1.3+o))*z
    if(z>.55)glow(c,xx,yy,3+z*3,o>4?gold:ice,alpha*.52)
    c.fillStyle='rgba(210,247,255,'+alpha+')'
    c.fillRect(xx,yy,.6+z,1+z)
  }
}
// A field of individual fibres, with independent depth and drift. The
// curves converge either side of the final download.
const fibres = Array.from({length:130},(_,i)=>({
  set:i%4,phase:random()*TAU,d:random(),j:(random()-.5),width:.4+random()*.8
}))
function ribbon(t) {
  const w=threads.width,h=threads.height
  f.clearRect(0,0,w,h)
  f.globalCompositeOperation='lighter'
  const colors=[ice,gold,sky,'200,229,255']
  const fade=moving?h*(footerPosition-.5):0
  for(const {set,phase,d,j,width} of fibres) {
    const side=set===1||set===3?1:-1, p=phase+t*.23
    const y=x=>h*(.5+side*(.26-.22*Math.cos((x-.14)*8.6)) + Math.sin(x*9+set*.6+t*.29)*.035 +
      j*(.20+.11*Math.cos(14*x+p))*(.6-.6*Math.cos(18*x-2.6)) + .025*Math.sin(14*x+p)) + fade*(d-.5)*.46
    const rgb=colors[set]
    f.beginPath()
    for(let i=0;i<=144;i++)f.lineTo(i*w/144,y(i/144))
    f.strokeStyle='rgba('+rgb+','+(.08+.47*d*d)+')'
    f.lineWidth=width*Math.max(.83,w/1380)
    f.stroke()
    const x=(d+t*.041)%1
    glow(f,x*w,y(x),2.7*w/1500,rgb,.8)
    if(d>.90)glow(f,x*w,y(x),.024*w,rgb,.15)
  }
  for(const x of [.145,.87]) glow(f,w*x,h*.49,h*.26,ice,.32)
}
let raf=0,last=0
function paint(time) {
  raf=0
  if (moving && !film.open && (heroPosition<1 || footerPosition>0) && !document.hidden) raf=requestAnimationFrame(paint)
  if (time - last < 30 && raf) return
  last=time
  const t=moving?time/1000:1
  px+=(mx-px)*.18;py+=(my-py)*.18
  if(heroPosition<1){
    world.style.setProperty('--x',(moving?px*11:0)+'px')
    world.style.setProperty('--y',(moving?py*9+heroPosition*hero.offsetHeight*.24:0)+'px')
    world.style.setProperty('--z',1+(moving?heroPosition*.094:0))
    light(t)
  }
  if(footerPosition>0) ribbon(t)
}
function wake() { if(!raf) raf=requestAnimationFrame(paint) }
addEventListener('pointermove', e => {
  if(e.pointerType!=='mouse'||heroPosition>=1||!moving)return
  mx=.5-e.clientX/innerWidth
  my=.5-e.clientY/innerHeight
},{passive:true})
function scroll() {
  pending=false
  header.classList.toggle('solid',scrollY>32)
  heroPosition=clamp(scrollY/hero.offsetHeight)
  footerPosition=clamp((innerHeight-threads.getBoundingClientRect().top)/threads.offsetHeight)
  if(jump && Math.abs(scrollY-jumpTarget)<2){
    jump=false; display(0);play()
  }
  if(!playing && pinned) {
    const at=clamp((scrollY-startY)/distance)
    if(at!==playhead) display(at)
  }
  if(near && !loaded && moving && scrollY>80 && !cheap) requestMovie()
  wake()
}
function schedule(){if(!pending){pending=true;requestAnimationFrame(scroll)}}
function measure(){
  pinned=moving && innerHeight>=(innerWidth>900?660:700) && innerWidth>=374
  story.classList.toggle('scrollable',pinned)
  if(frame.scrollHeight>innerHeight+2) {
    pinned=false;story.classList.remove('scrollable')
  }
  startY=story.offsetTop
  distance=Math.max(1,story.offsetHeight-frame.offsetHeight)
  threads.width=Math.min(2200,Math.round(threads.offsetWidth*devicePixelRatio))
  threads.height=Math.round(threads.width*threads.offsetHeight/threads.offsetWidth)
  schedule()
}
function applyMotion(){
  stop()
  icon(motion,moving,'motion')
  if (moving && video.readyState>=2) $('.plate').classList.add('video-ready')
  measure()
  display(playhead)
}
motion.onclick=()=>{moving=!moving;applyMotion()}
media.addEventListener('change',()=>{moving=!media.matches;applyMotion()})
all('.js').forEach(el=>el.classList.remove('js'))
addEventListener('scroll',schedule,{passive:true})
addEventListener('resize',measure)
addEventListener('pageshow',measure)
document.fonts.ready.then(measure)
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else wake()})
applyMotion()
filmLink()
