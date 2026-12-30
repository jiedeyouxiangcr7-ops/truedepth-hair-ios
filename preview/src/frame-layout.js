import {ease, smooth} from './motion.js'

// Drawing coordinates match the measurement hero. The viewer stands behind
// the subject. One plane perpendicular to his gaze, twelve separate windows.
export const GRID = {
  columns:4, rows:3, pitchX:.697, pitchY:.521, gap:.052,
  reach:1.85, elevation:1.978, eyes:1.54, roll:-.233,
  focus:[1.53,0,1.205], span:3.32, delay:.098, entrance:.485
}
export const FRAME_COUNT=GRID.columns*GRID.rows
export const FRAME_END=(FRAME_COUNT-1)*GRID.delay+GRID.entrance
export const PHOTO_SCALE=1.045
export const W=GRID.pitchX-GRID.gap,H=GRID.pitchY-GRID.gap
const tilt=Math.atan2(GRID.elevation-GRID.eyes,GRID.reach)
const c=Math.cos(tilt),s=Math.sin(tilt),u=Math.cos(GRID.roll),v=Math.sin(GRID.roll)
export const right=[-s*v,u,c*v], up=[-s*u,-v,c*u], outward=[c,0,s]

export function galleryCue(t){
  const idle=Math.max(0,t-FRAME_END)
  // Use only the hand-settling part of the existing character animation.
  return {time:t,t:3.62+.81*ease(0,FRAME_END,t),scan:0,sweep:1,
    breath:Math.sin(idle*1.62)*smooth(0,.82,idle),
    lift:.011*Math.sin(idle*1.37)*smooth(0,.85,idle)}
}

export function framePose(i,time){
  const col=i%GRID.columns,row=Math.floor(i/GRID.columns)
  const local=time-GRID.delay*i
  if(local<=0)return null
  const rise=1-(1-Math.min(1,local/GRID.entrance))**3
  const x=(col-1.5)*GRID.pitchX, y=(1-row)*GRID.pitchY-.069*(1-rise)
  const center=[GRID.reach,0,GRID.elevation]
  const xyz=center.map((n,j)=>n+right[j]*x+up[j]*y+outward[j]*.19*(1-rise))
  return {xyz,col,row,scale:.82+.18*rise,alpha:smooth(0,.285,local),
    gleam:smooth(0,.14,local)*(1-smooth(.14,GRID.entrance,local))}
}
