import {gunzipSync} from 'three/addons/libs/fflate.module.js'

// The offline page has no server and therefore no HTTP content encoding.
export function unpack(encoded) {
  const raw=atob(encoded)
  const array=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)array[i]=raw.charCodeAt(i)
  return gunzipSync(array)
}
