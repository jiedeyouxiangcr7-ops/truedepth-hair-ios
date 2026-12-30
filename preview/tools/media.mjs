import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {output,qa} from './paths.mjs'

export const ffmpeg=process.env.FFMPEG || 'ffmpeg'

// Encode the existing atlas at native resolution. Its pixel locations and
// 2x2 indices must match the gallery and the API of the embedded report.
export function webp(file,quality=91){
  const hash=createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0,16)
  const dest=path.join(qa,hash+'-'+quality+'.webp')
  if(!fs.existsSync(dest)){
    const result=spawnSync(ffmpeg,['-nostdin','-loglevel','error','-y','-i',file,
      '-frames:v','1','-c:v','libwebp','-quality',String(quality),'-compression_level','5',dest],{encoding:'utf8'})
    if(result.status!==0)throw result.error||new Error(result.stderr)
  }
  return fs.readFileSync(dest).toString('base64')
}
