import path from 'node:path'
import {fileURLToPath} from 'node:url'
export const root=fileURLToPath(new URL('../',import.meta.url))
export const project=process.env.HAIRX_IOS||path.resolve(root,'..')
export const output=process.env.HAIRX_OUT||path.join(root,'dist')
export const qa=path.join(output,'qa/windows')
export const page=path.join(qa,'stage.html')
export const release=path.join(output,'HairX-Preview.html')
