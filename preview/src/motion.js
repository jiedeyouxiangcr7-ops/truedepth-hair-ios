// All distances in metres. Actor at (0,0,0), facing +X. Z is up.
// The lens sits between the shoulders and eyes, almost horizontal.
export const VIEW = {yaw: Math.PI/4, radius:4.85, eye:1.365, aim:1.19}
export const SHOTS = [
  'side_part', 'tailored_sweep', 'two_strand_twists', 'blowout_taper',
  'korean_bracket_fringe', 'surf_layers', 'straight_cornrows', 'wing_curtains',
  'rio_jaca', 'london_mod', 'rounded_afro', 'tokyo_topknot'
]
const TAU = 2 * Math.PI
export const BAND = {radius:1.205, centre:1.49, tilt:.44, height:.51, arc:TAU/SHOTS.length}
export const mix = (a,b,x) => a + (b - a) * x
export const sat = x => Math.min(1, Math.max(0,x))
export const smooth = (a,b,t) => {
  const x = sat((t-a)/(b-a))
  return x*x*(3-2*x)
}
export const ease = (a,b,t) => {
  const x = sat((t-a)/(b-a))
  return x*x*x*(10+x*(-15+6*x))
}

// Integrate a smooth angular velocity curve. The stops are exact, including
// during seeks and on slow displays that drop the last frame before 4 s.
export function orbit(t) {
  const slow = 0.385, fast = 3.56
  const integral = x => x*x*x*(1 - .5*x)
  if (t >= 4) return 0
  if (t >= 3) return -fast*integral(4-t)
  const remaining = sat((3-t)/1.5)
  return -fast*.5 - 1.5*(fast*remaining + (slow-fast)*integral(remaining))
      - slow*Math.max(0,1.5-t)
}

export function cue(t) {
  t = Math.max(0,t)
  const scan = smooth(1.90,2.25,t)*(1-smooth(2.82,3.08,t))
  const frame = ease(3.22,4.5,t)
  const reveal = ease(4,4.5,t)
  const idle = Math.max(0,t-4.5)
  return {t, frame, reveal, idle, scan,
    sweep: smooth(1.96,3.02,t),
    breath: Math.sin(idle*1.62)*smooth(0,.82,idle),
    span: mix(2.98,2.45,frame),
    focus: [mix(0,.723,frame),0,mix(1.058,1.036,frame)],
    ring: orbit(t)}
}

// A single inclined loop. A shared centre, tilt and radius keep every join on
// the two elliptical rims, including when the speed ramps. Local +Z is the
// outside of the glass, -Z (the actual picture face) points to the person.
export function panelPose(i,state) {
  const {ring,t,idle,reveal,frame} = state
  const lead = i===0
  const out=lead?0:smooth(3.07,3.99,t)
  const separate=smooth(3.02,3.38,t)
  const open=lead?reveal:0
  const {sin,cos}=Math
  const tilt=mix(BAND.tilt,.322,frame)
  const u=cos(VIEW.yaw),v=sin(VIEW.yaw),ct=cos(tilt),st=sin(tilt)
  const angle=ring+Math.atan2(ct*v,u)+BAND.arc*i
  const c=cos(angle),s=sin(angle)
  const radial=[u*ct*c+v*s,-v*ct*c+u*s,st*c]
  const tangent=[-u*ct*s+v*c,v*ct*s+u*c,-st*s]
  const up=[-u*st,v*st,ct]
  const radius=BAND.radius+out*.76+open*.118
  const z=BAND.centre+.014*sin(t*1.7)*(1-frame)
  const xyz=radial.map(x=>radius*x)
  xyz[2]+=z+(lead?.012*sin(idle*1.37)*smooth(0,.85,idle):0)
  return {
    angle,open,xyz,tangent,up,radial,centre:[0,0,z],separate,
    width: mix(BAND.radius*BAND.arc,1.61,open)*(1-.15*out),
    height: mix(BAND.height,1.018,open)*(1-.15*out),
    alpha: 1-out,unroll:lead?smooth(3.36,4,t):0,
    visible: out < 1
  }
}
