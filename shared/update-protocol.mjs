import crypto from 'node:crypto';
function publicKeyBytes(key){if(typeof key==='string')return Buffer.from(key,'base64');if(key?.publicKey)return Buffer.from(key.publicKey,'base64');throw Error('公钥参数无效');}
function keyForJwk(key){const b=publicKeyBytes(key);if(b.length!==44&&b.length!==32)throw Error('公钥长度无效');const q=b.length===44?b.subarray(12,44):b;return {key:crypto.createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:q.toString('base64')},format:'jwk'}),raw:q};}
export function verifySignedEnvelope(text,record){
 const x=JSON.parse(text), {key}=keyForJwk(record?.publicKey);
 if(x?.format!=='lanlink-update-v1'||x?.keyId!==record.keyId||typeof x.body!=='string'||typeof x.signature!=='string'||!crypto.verify(null,Buffer.from(x.body,'utf8'),key,Buffer.from(x.signature,'base64')))throw Error('更新签名校验失败');
 return {body:x.body,format:x.format,keyId:x.keyId,signature:x.signature};
}
export function updateChannel(platform){return ['win32','linux','darwin'].includes(platform)?'auto':['android','ios','ohos','harmony'].includes(platform)?'manual':null;}
export function packageEnvelope(blob,key){
 if(!blob?.length||!key?.keyId||!key.privateKey)throw Error('缺少签名发布材料');
 const digest=crypto.createHash('sha256').update(blob).digest();
 const meta={format:'lanlink-package-v1',keyId:key.keyId,payloadSha256:digest.toString('hex'),payloadSize:blob.length};
 const headers=Buffer.concat([Buffer.from('LNKP1'),Buffer.from(JSON.stringify(meta)),Buffer.from([0])]);
 return Buffer.concat([headers,crypto.sign(null,Buffer.concat([headers,digest]),key.privateKey),blob]);
}
export function verifyPackageEnvelope(blob,publicKey){
 const b=Buffer.from(blob);if(b.subarray(0,5).toString('latin1')!=='LNKP1')throw Error('更新包头无效');
 const end=b.indexOf(0,5);if(end<5)throw Error('更新包头未结束');const meta=JSON.parse(b.subarray(5,end).toString('utf8'));
 if(meta.format!=='lanlink-package-v1'||(typeof publicKey==='object'&&publicKey.keyId!==meta.keyId))throw Error('更新包签名无效');
 const {key}=keyForJwk(publicKey), sig=b.subarray(end+1,end+65), payload=b.subarray(end+65);
 const digest=crypto.createHash('sha256').update(payload).digest();
 if(digest.toString('hex')!==meta.payloadSha256||payload.length!==meta.payloadSize||!crypto.verify(null,Buffer.concat([b.subarray(0,end+1),digest]),key,sig))throw Error('更新包签名校验失败');
 return {meta,payload};
}