import {readFileSync} from 'node:fs';
import crypto from 'node:crypto';
export {canonicalJson} from '../../shared/update-common.mjs';
export const loadSigningKey = path => JSON.parse(readFileSync(path,'utf8'));
export function keyPair(keyId='release-ed25519'){const a=crypto.generateKeyPairSync('ed25519');return {keyId,privateKey:a.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:a.publicKey.export({type:'spki',format:'der'}).toString('base64')};}
export function manifestBody(raw){return {schema:1,version:raw.version,keyId:raw.keyId,notes:Array.isArray(raw.notes)?raw.notes.map(String):String(raw.notes||'').split('\n').filter(s=>s.trim()),releaseUrl:raw.releaseUrl||'',builtAt:raw.builtAt,packages:raw.packages.map(({url,size,sha256,platform,arch,releaseType,version,format='raw'})=>({url,size,sha256,platform,arch,releaseType,version,format}))};}
export function signedManifest(raw,key){const body=manifestBody(raw), signed=JSON.stringify(body);return {format:'lanlink-update-v1',keyId:key.keyId,body:signed,signature:crypto.sign(null,Buffer.from(signed),key.privateKey).toString('base64')};}
export function publicKeys(key){return {current:key.keyId,keys:{[key.keyId]:{publicKey:key.publicKey}}};}
export {packageEnvelope} from '../../shared/update-protocol.mjs';