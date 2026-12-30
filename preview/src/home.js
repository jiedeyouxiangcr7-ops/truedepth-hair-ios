import {createStage} from './scene.js'
import {FRAME_END} from './frame-layout.js'
import {posterWall} from './frame-wall.js'
export {unpack} from './packed.js'
export {previewOptics} from './optics-preview.js'

const byId = id => document.getElementById(id)
const home = byId('home')
const host = byId('hero')
const optics = byId('optics')
const optArt = byId('optArt')
const frameSheet = byId('frameSheet')
const app = byId('app')
const overlay = byId('panel')
const canvas = host.querySelector('canvas')
const motion = matchMedia('(prefers-reduced-motion:reduce)')
const night = () => app.classList.contains('dark')
let stage,clip,stillWall,raf=0,previous,lastFrame,blocked=false,paused=false
let time=motion.matches?4.5:0,manual=QA
let optical=false,savedTime=time,savedManual=manual
const canSee = () => !document.hidden && !(optical?optics:home).hidden && overlay.hidden && !paused
const duration=()=>optical?FRAME_END:4.5
const live=()=>stage&&!blocked

function draw(){
  if(optical&&!live()){
    stillWall??=posterWall(optArt.querySelector('.opt-poster'),frameSheet)
    stillWall(time)
    return
  }
  const target=optical?optArt:host
  if(canvas.parentNode!==target)target.append(canvas)
  const report=stage.paint(time,night(),optical)
  target.classList.add('ready')
  return report
}
function suspend(){
  cancelAnimationFrame(raf)
  raf=0
  previous=lastFrame=undefined
}
function step(now){
  raf=0
  if(!canSee() || manual || (!live()&&!optical)) return
  if(previous!==undefined)time+=Math.max(0,now-previous)/1000
  previous=now
  const interval=time>=duration()+.05?1000/24:1000/60
  if(lastFrame===undefined || now>=lastFrame+interval-.65 || (!live()&&time>=FRAME_END)){
    draw()
    lastFrame=lastFrame===undefined || now-lastFrame>2*interval ? now : lastFrame+interval
  }
  if(!motion.matches&&(live()||time<FRAME_END))raf=requestAnimationFrame(step)
}
function refresh(){
  suspend()
  const showFrames=!optics.hidden
  if(optical!==showFrames){
    optical=showFrames
    if(optical){
      savedTime=time;savedManual=manual
      time=motion.matches?FRAME_END:0
      manual=false
      host.classList.remove('ready')
      clip?.pause()
    }else{
      time=savedTime;manual=savedManual
      optArt.classList.remove('ready')
    }
  }
  if(!optical&&clip){syncClip();return}
  if(!canSee()||(!live()&&(!optical||(!clip&&!blocked))))return
  draw()
  if(!manual&&!motion.matches)raf=requestAnimationFrame(step)
}
function replay(){
  if(motion.matches)return // Keep the exact settled frame when Reduce Motion is enabled.
  if(!optical&&clip){
    if(motion.matches||!canSee())return
    clip.currentTime=0
    clip.play().catch(poster)
    return
  }
  if((!stage&&!optical)||!canSee())return
  manual=false
  time=motion.matches?duration():0
  refresh()
}
function poster(){
  host.classList.remove('ready','movie')
  host.classList.add('still-end')
}
function syncClip(){
  if(optical||!canSee()||motion.matches){clip.pause();poster();return}
  const mode=night()?'night':'day'
  if(mode!==clip.dataset.theme){
    const position=clip.currentTime
    clip.dataset.theme=mode
    clip.src='data:video/mp4;base64,'+byId('clip-'+mode).textContent
    clip.currentTime=position
  }
  if(!clip.ended)clip.play().catch(poster)
}
function useClip(){
  suspend()
  poster()
  clip=document.createElement('video')
  clip.muted=true
  clip.playsInline=true
  clip.setAttribute('aria-hidden','true')
  clip.addEventListener('playing',()=>host.classList.add('movie'))
  clip.addEventListener('ended',poster)
  clip.addEventListener('error',poster)
  host.append(clip)
  refresh()
}
async function start(){
  host.classList.toggle('still-end',motion.matches)
  const attrs={attributes:true,attributeFilter:['hidden','class']}
  const observer=new MutationObserver(refresh)
  ;[app,home,optics,overlay].forEach(n=>observer.observe(n,attrs))
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('pagehide',()=>{paused=true;suspend()})
  window.addEventListener('pageshow',()=>{paused=false;refresh()})
  motion.addEventListener('change',()=>{
    if(motion.matches){time=duration();savedTime=4.5}
    refresh()
  })
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault()
    blocked=true
    poster()
    optArt.classList.remove('ready')
    refresh()
  })
  canvas.addEventListener('webglcontextrestored',()=>{
    blocked=false
    refresh()
  })
  host.addEventListener('click',replay)
  optArt.addEventListener('click',replay)
  stage=await createStage(canvas, {
    model:byId('model').textContent,
    ids, sheets:JSON.parse(byId('art').textContent),frames:frameSheet
  })
  if(QA){
    window.inspectScene={
      seek(t){manual=true;suspend();time=t;return draw()},
      play:replay,
      state:()=>({time,optical,active:!!raf,visible:canSee()})
    }
  }
  refresh()
}
requestAnimationFrame(()=>start().catch(useClip))
