// The signed manifest is parsed only after verifying it against a pinned key.
import {verifySignedEnvelope} from './update-protocol.mjs';
export function parseVersion(value){const m=/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(String(value||'').trim());return m?{major:+m[1],minor:+m[2],patch:+m[3],raw:m[0]}:null;}
export function compareVersions(a,b){const x=parseVersion(a),y=parseVersion(b);if(!x||!y)throw Error('无效版本号');for(const k of ['major','minor','patch'])if(x[k]!==y[k])return x[k]<y[k]?-1:1;return 0;}
export const UPDATE_TARGETS=Object.freeze(['win32-x64','linux-x64','linux-arm64','darwin-x64','darwin-arm64']);
export function validUrl(raw,{allowHttp=false}={}){try{const u=new URL(String(raw||''));const local=u.hostname==='127.0.0.1'||u.hostname==='localhost'||u.hostname==='[::1]';return ((allowHttp||local)&&u.protocol==='http:'||u.protocol==='https:')&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export function canonicalJson(v){if(v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return JSON.stringify(v);if(Array.isArray(v))return '['+v.map(canonicalJson).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(v[k])).join(',')+'}';throw TypeError('不支持的值类型');}
export function selectUpdate(feed,target){
 const kind=target.kind==='client'?'portable':target.kind;const entry=feed?.packageMap?.[target.platform+'/'+target.arch+'/'+kind];
 if(!entry)return {auto:false,reason:['android','harmony','ohos','ios','macos'].includes(target.platform)||feed?.manualOnly?'manual-platform':kind==='portable'&&target.platform!=='win32'?'manual-package':'not-packaged'};
 if(validUrl(entry.url)?.startsWith('https://')&&parseVersion(target.version)&&parseVersion(feed.version)&&compareVersions(feed.version,target.version)>0)return {auto:true,target:entry};return {auto:false,reason:'unsupported'};
}
export function verifyFeed(rawText,keys,current,...args){
 if(typeof rawText!=='string')return null;
 const id=keys?.current,record=keys?.keys?.[id];if(!record?.publicKey)return null;
 try{
  const env=verifySignedEnvelope(rawText,{keyId:id,publicKey:record.publicKey});
  const b=JSON.parse(env.body);
  if(b.keyId!==id||b.schema!==1||!Array.isArray(b.notes)||b.notes.length>60||b.notes.join(String.fromCharCode(10)).length>16000||!parseVersion(b.version)||compareVersions(b.version,current)<=0)return null;
  if(compareVersions(b.version,args[0]||current)<=0||!Array.isArray(b.packages))return null;
  const notes=b.notes.filter(s=>typeof s==='string'&&s.trim()).map(s=>s.trim());if(!notes.length)return null;
  const entries={};
  for(const p of b.packages){
   const type=p?.releaseType;if(!['win32','linux','darwin'].includes(p?.platform)||!['x64','arm64'].includes(p?.arch)||!['server','portable','download'].includes(type)||p.version!==b.version||!['raw','zip'].includes(p.format)||!Number.isSafeInteger(p.size)||p.size<1||p.size>512*1024*1024||!/^[a-f0-9]{64}$/.test(p.sha256)||typeof p.url!=='string'||!p.url.startsWith('https://'))return null;
   if((type==='download')!==(p.format==='zip'))return null;const key=p.platform+'/'+p.arch+'/'+type;if(entries[key])return null;entries[key]=p;
  }
  return {...b,notes,notesText:notes.join(String.fromCharCode(10)),packageMap:entries};
 }catch{return null;}
}
export function legacyFeedBody(text){try{return JSON.parse(JSON.parse(text).body);}catch{return null;}}
export function releaseView(manifest={},version,reason=null){return {current:version,latest:manifest.version||null,available:false,reason,notes:manifest.notes||[],manualUrl:validUrl(manifest.releaseUrl),downloadUrl:validUrl(manifest.downloadUrl)};}