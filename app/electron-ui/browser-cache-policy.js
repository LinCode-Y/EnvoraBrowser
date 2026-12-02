'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DISK_CACHE_BYTES=32*1024*1024;
// Chromium reads browser.disk_cache_size from Local State for HTTP and code
// cache budgets. Apply only before launch, preserving encryption and account data.
function applyBrowserCacheBudget(userDataDir) {
  fs.mkdirSync(userDataDir,{recursive:true});
  const file=path.join(userDataDir,'Local State');
  const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')):{};
  if(!state||typeof state!=='object'||Array.isArray(state))throw Error('浏览器本地配置格式无效');
  if(state.browser!==undefined&&(!state.browser||typeof state.browser!=='object'||Array.isArray(state.browser)))throw Error('浏览器缓存配置格式无效');
  if(state.browser?.disk_cache_size===DISK_CACHE_BYTES)return;
  state.browser={...state.browser,disk_cache_size:DISK_CACHE_BYTES};
  const temp=file+'.envora-cache-'+crypto.randomUUID();
  try {
    fs.writeFileSync(temp,JSON.stringify(state),{flag:'wx',mode:0o600});
    const wait=new Int32Array(new SharedArrayBuffer(4));
    for(let attempt=0;;attempt++){
      try{fs.renameSync(temp,file);break;}
      catch(e){if(attempt>=4||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;Atomics.wait(wait,0,0,10*2**attempt);}
    }
  }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
module.exports={applyBrowserCacheBudget,DISK_CACHE_BYTES};
