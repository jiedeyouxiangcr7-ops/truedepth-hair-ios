import fs from 'node:fs'
import path from 'node:path'
import {Script} from 'node:vm'
import {build} from 'esbuild'
import {gzipSync} from 'node:zlib'
import {webp} from './media.mjs'
import fixture from './fixture.cjs'
import {root,project,output,qa,page,release} from './paths.mjs'
import {SHOTS} from '../src/motion.js'

const proof=process.argv.includes('--proof')
const frames=process.argv.includes('--frames')
const read=(...p)=>fs.readFileSync(path.join(...p),'utf8')
const pack=data=>gzipSync(data,{level:8}).toString('base64')
const app=path.join(project,'ios/App')
const assets=path.join(app,'Assets.xcassets')
const ids=JSON.parse(read(app,'Lookbook.swift').match(/static let sheets = (\[[\s\S]*?\n    \])/)[1]).flat()
const cuts=JSON.parse(read(project,'hairstyles.json'))
const orderedCuts=[...cuts.filter(c=>c.collection==='studio'),...cuts.filter(c=>c.collection!=='studio')]
if(new Set(ids).size!==cuts.length||!cuts.every(c=>ids.includes(c.id)))throw Error('Incomplete gallery portraits')
if(!SHOTS.every(id=>ids.includes(id)))throw Error('A home portrait is missing')
const appPortraits=JSON.parse(read(app,'HomeMotion.swift').match(/static let portraits = (\[[\s\S]*?\n    \])/)[1])
if(JSON.stringify(appPortraits)!==JSON.stringify(SHOTS))throw Error('HomeMotion and the preview must share the same portraits in the same order')
fs.mkdirSync(qa,{recursive:true})
function demo(){
  let html=read(app,'Offline.html')
  const eyewear=read(project,'ios','eyewear.js').replaceAll('\r\n','\n').trim()
  if(!html.replaceAll('\r\n','\n').includes(eyewear))throw Error('Rebuild Offline.html with the latest eyewear module')
  // Substitute the local synthetic mesh only for this desktop build.
  const replace=(key,val)=>{
    if(html.split(key).length!==2)throw Error('Unrecognized client: '+key)
    html=html.replace(key,()=>val)
  }
  replace('const native = globalThis.webkit?.messageHandlers?.documentActions;', 'const native = { postMessage(m) { parent.hairAction(window,m) } };')
  replace('const meshBuf = typeof latestMeshBuffer !== "undefined" ? latestMeshBuffer : null;','const meshBuf = null;')
  replace('const pts = typeof points !== "undefined" ? {...points} : null;','const pts = null;')
  replace('catalogModel || tx("本次试戴")','tx("标准头模")')
  replace('menu.id = "hair-choice-menu";','menu.id = panel.dataset.menuId || "hair-choice-menu";')
  replace('</head>', '<style>#hair-ar-tryon,#hair-export-poster,#hair-saved-hint,#hair-scan-again,#hair-inspect,.hair-studio-actions{display:none!important}html{scrollbar-width:none}html::-webkit-scrollbar{width:0}.hair-container{padding-bottom:30px}'+read(root,'src/optics-preview.css')+'</style></head>')
  // Reject incomplete offline bundles before replacing a working preview.
  const script=html.match(/<script>([\s\S]+?)<\/script>/)?.[1]
  if(!script?.includes('createHairPickers'))throw Error('Rebuild ios/App/Offline.html first')
  new Script(script,{filename:'Offline.html'})
  return pack(Buffer.from(html))
}
function stills(){
  if(!fs.existsSync(path.join(root,'assets','day-last.png'))&&proof)return ''
  const pair=phase=>'<span class="'+phase+'">'+['day','night'].map(k=>
    '<img alt="" class="'+k+'" src="data:image/webp;base64,'+webp(path.join(root,'assets',k+'-'+phase+'.png'),92)+'">').join('')+'</span>'
  return '<span class="still">'+pair('first')+pair('last')+'</span>'
}
const bundle=await build({
  entryPoints:[path.join(root,'src/home.js')],bundle:true,write:false,format:'iife',minify:true,
  target:'es2020',globalName:'HairX',legalComments:'inline',define:{QA:JSON.stringify(proof)}
})
const parts={
  locale:read(project,'locale.js'),
  firstView:frames?'optics':'home',
  ids:JSON.stringify(ids),cuts:JSON.stringify(orderedCuts),demo:JSON.stringify(fixture()),
  dayclip:fs.readFileSync(path.join(root,'assets/day.mp4'),'base64'),
  nightclip:fs.readFileSync(path.join(root,'assets/night.mp4'),'base64'),
  archive:demo(),glb:pack(fs.readFileSync(path.join(root,'assets/actor.glb'))),css:read(root,'src/home.css'),stills:stills(),
  sheets:JSON.stringify(Array.from({length:ids.length/4},(_,i)=>webp(path.join(assets,'Look'+(i+1)+'.imageset/Look'+(i+1)+'.png')))),
  frameSheet:webp(path.join(assets,'FrameCatalog.imageset/FrameCatalog.png'),94),
  optActor:['day','night'].map(k=>{
    const f=path.join(root,'assets','frames-'+k+'.png')
    if(proof&&!fs.existsSync(f))return ''
    return '<img alt="" class="'+k+'" src="data:image/webp;base64,'+webp(f,93)+'">'
  }).join(''),
  script:bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
}
const html=read(root,'index.htm').replace(/##(\w+)##/g,(_,name)=>{
  if(!(name in parts))throw Error('Missing '+name)
  return parts[name]
})
if(/D:[/\\]|xwechat_files|\.venv[/\\]/.test(html))throw Error('Unexpected embedded path')
const file=proof?page:frames?path.join(output,'HairX-Frames.html'):release
if(file===release&&fs.existsSync(release)){
  const backup=path.join(qa,'previous-preview.html')
  if(!fs.existsSync(backup))fs.copyFileSync(release,backup)
}
fs.writeFileSync(file+'.tmp',html)
fs.renameSync(file+'.tmp',file)
console.log(path.relative(output,file), (fs.statSync(file).size/1048576).toFixed(2)+' MiB')
