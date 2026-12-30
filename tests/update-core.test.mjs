import { test, expect } from 'bun:test';
import {keyPair,publicKeys,signedManifest,packageEnvelope} from '../server/src/release-signing.mjs';
import {verifyFeed,selectUpdate} from '../shared/update-common.mjs';
import {verifyPackageEnvelope,verifySignedEnvelope} from '../shared/update-protocol.mjs';
const key=keyPair(), bytes=Buffer.from('MZ-test-release-payload'), pkg=packageEnvelope(bytes,key);
const raw={keyId:key.keyId,version:'1.9.0',notes:'Tests',packages:[{releaseType:'server',platform:'win32',arch:'x64',version:'1.9.0',url:'https://example.invalid/pkg',size:pkg.length,sha256:'0'.repeat(64),format:'raw'}]};
test('signed feed: correct key, replay and alteration',()=>{
 const outer=signedManifest(raw,key), text=JSON.stringify(outer), keys=publicKeys(key);
 const feed=verifyFeed(text,keys,'1.8.0'); expect(feed?.version).toBe('1.9.0');expect(verifyFeed(text,keys,'1.9.0')).toBeNull();
 expect(verifyFeed(text,publicKeys(keyPair()),'1.8.0')).toBeNull();expect(verifyFeed(JSON.stringify({...outer,body:'{}'}),keys,'1.8.0')).toBeNull();
 expect(selectUpdate({packageMap:{}},{kind:'portable',version:'1.8.0',platform:'linux',arch:'x64'}).auto).toBe(false);
 const mm=JSON.parse(outer.body);mm.packages.push(mm.packages[0]);try{verifySignedEnvelope(JSON.stringify({...outer,body:JSON.stringify(mm)}),{keyId:key.keyId,publicKey:Buffer.from(key.publicKey,'base64').subarray(12,44).toString("base64")});expect.unreachable();}catch(e){expect(String(e)).toMatch(/签名格式无效|更新签名校验失败/);}
});
test('package bytes, header and signature are checked together',()=>{
 const verified=verifyPackageEnvelope(pkg,Buffer.from(key.publicKey,'base64').subarray(12,44).toString("base64"));expect(verified.payload.equals(bytes)).toBe(true);
 for(const corrupt of [Buffer.concat([pkg.subarray(0,70),Buffer.from('X'),pkg.subarray(71)]),pkg.subarray(0,pkg.length-1)]){const before=corrupt;let bad=false;try{verifyPackageEnvelope(corrupt,Buffer.from(key.publicKey,'base64').subarray(12,44).toString("base64"));}catch{bad=true;}expect(bad).toBe(true);expect(before===corrupt).toBe(true);}
});