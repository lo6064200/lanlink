import fs from "node:fs";
export async function loadEmbeddedKeys(testKeyPath=""){
  const config=await import("./embedded-update-keys.mjs").catch(()=>({DEFAULT_KEYS:null}));
  if(config.DEFAULT_KEYS?.keys?.[config.DEFAULT_KEYS.current]?.publicKey)return config.DEFAULT_KEYS;
  if(typeof testKeyPath==="string"&&testKeyPath){try{return JSON.parse(fs.readFileSync(testKeyPath,"utf8"));}catch{throw Error("更新测试公钥配置无效");}}
  return null;
}
