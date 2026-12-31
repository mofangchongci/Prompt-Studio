const path=require('node:path');
const fs=require('node:fs/promises');
const {createWriteStream,constants}=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');

const folders=['checkpoints','diffusion_models','text_encoders','vae','loras','controlnet','clip_vision'];
function weightName(name) {
  if(typeof name!=='string'||name.length>180||!/^[^<>:"/\\|?*\x00-\x1f]+\.(safetensors|gguf)$/iu.test(name)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./iu.test(name)) throw Error('仅支持安全的 .safetensors 或 .gguf 文件名');
  return name;
}
function modelURL(value) {
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash) throw Error('请输入 HTTPS 模型文件下载链接');
  if(url.hostname==='huggingface.co') {
    const match=url.pathname.match(/^\/[^/]+\/[^/]+\/(blob|resolve)\/[^/]+\/(.+)$/u);
    if(!match) throw Error('请在 Hugging Face 文件列表中复制模型文件的下载链接');
    url.pathname=url.pathname.replace('/blob/','/resolve/');
    weightName(decodeURIComponent(url.pathname.split('/').at(-1)));
  } else if(!['civitai.com','www.civitai.com'].includes(url.hostname)||!/^\/api\/download\/models\/\d+$/u.test(url.pathname)) {
    throw Error('支持 Hugging Face 文件链接及 Civitai 直接下载链接');
  }
  return url;
}
function customFile(value,folder,name='') {
  const url=modelURL(value);
  if(!folders.includes(folder)&&folder!=='auto') throw Error('请选择模型类型');
  const inferred=url.hostname==='huggingface.co'?decodeURIComponent(url.pathname.split('/').at(-1)):name;
  return {url:url.href,name:weightName(inferred),folder};
}
function allowedRedirect(url,source) {
  if(url.protocol!=='https:'||url.username||url.password||url.port) return false;
  const host=url.hostname;
  return source.hostname==='huggingface.co'
    ? host==='huggingface.co'||host.endsWith('.huggingface.co')||host.endsWith('.hf.co')
    : host==='civitai.com'||host.endsWith('.civitai.com')||host.endsWith('.civitai.net')||host.endsWith('.cloudflarestorage.com');
}
async function requestFile(source,signal,fetcher,headers={}) {
  let url=source;
  for(let hop=0;hop<6;hop++){
    const response=await fetcher(url.href,{redirect:'manual',signal,headers});
    if(![301,302,303,307,308].includes(response.status)) return response;
    const next=new URL(response.headers.get('location')||'',url);
    await response.body?.cancel();
    if(!allowedRedirect(next,source)) throw Error('下载重定向到无法验证的域名');
    url=next;
  }
  throw Error('模型下载重定向次数过多');
}
async function checkWeight(file,filename) {
  const handle=await fs.open(file,'r');
  try {
    const stat=await handle.stat();
    const prefix=Buffer.alloc(8);
    await handle.read(prefix,0,8,0);
    if(filename.toLowerCase().endsWith('.gguf')){
      if(stat.size<24||prefix.toString('ascii',0,4)!=='GGUF') throw Error('GGUF 文件格式不正确');
      return;
    }
    const size=prefix.readBigUInt64LE();
    if(size<2n||size>100000000n||size+8n>=BigInt(stat.size)) throw Error('下载内容不是有效的 Safetensors 权重');
    // Read only the header, never load model tensors into memory.
    const header=Buffer.alloc(Number(size));
    await handle.read(header,0,header.length,8);
    const metadata=JSON.parse(header.toString('utf8'));
    if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||!Object.keys(metadata).some(key=>key!=='__metadata__')) throw Error('Safetensors 权重头无效');
    const tensors=Object.entries(metadata).filter(([key])=>key!=='__metadata__');
    const ends=tensors.map(([,tensor])=>tensor?.data_offsets?.[1]);
    if(ends.some(end=>!Number.isSafeInteger(end)||end<0)||ends.reduce((max,end)=>Math.max(max,end),0)!==stat.size-8-Number(size)) throw Error('Safetensors 权重数据长度不完整');
  } finally {await handle.close();}
}
async function modelTarget(root,file) {
  const folder=path.join(root,file.folder);
  await fs.mkdir(folder,{recursive:true});
  const resolved=await fs.realpath(folder);
  // Existing ComfyUI model directories may be junctions to a shared library.
  return path.join(resolved,weightName(file.name));
}
async function downloadModel({file,target,partial,signal,publish,transfer,fetcher=fetch}) {
  const source=modelURL(file.url);
  const previous=transfer.etag?await fs.stat(partial).catch(()=>null):null;
  let offset=previous?.size||0;
  const inactivity=new AbortController();
  const activeSignal=AbortSignal.any([signal,inactivity.signal]);
  let timeout;
  const touch=()=>{clearTimeout(timeout);timeout=setTimeout(()=>inactivity.abort(Error('下载长时间没有收到数据')),90000);};
  let response;
  try{
    touch();
    response=await requestFile(source,activeSignal,fetcher,offset?{Range:'bytes='+offset+'-','If-Range':transfer.etag}:{});
    if(!response.ok||!response.body) throw Error('模型下载失败（HTTP '+response.status+'），请检查网络、访问权限或下载链接');
    if(/text\/html|application\/json|text\/plain/iu.test(response.headers.get('content-type')||'')) throw Error('下载地址返回网页或错误信息，请检查文件链接');
    if(response.status===206){
      const range=response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/u);
      if(!offset||!range||Number(range[1])!==offset||Number(range[2])+1!==Number(range[3])) throw Error('下载服务器返回了无效的断点范围');
      if(response.headers.get('etag')!==transfer.etag) throw Error('文件版本发生变化，请取消任务并重新下载');
    } else offset=0;
    const length=Number(response.headers.get('content-length'));
    const total=Number.isSafeInteger(length)&&length>0?offset+length:null;
    transfer.etag=response.headers.get('etag')||'';
    const disk=await fs.statfs(path.dirname(target)).catch(()=>null);
    if(total&&disk&&disk.bavail*disk.bsize<total-offset) throw Error('磁盘剩余空间不足');
    let bytes=offset,last=0;
    const meter=new Transform({transform(chunk,_,callback){
      touch();bytes+=chunk.length;
      if(Date.now()-last>350){last=Date.now();publish({bytes,total,progress:total?bytes/total:null});}
      callback(total&&bytes>total?Error('下载长度超过预期'):null,chunk);
    }});
    await pipeline(Readable.fromWeb(response.body),meter,createWriteStream(partial,{flags:offset?'a':'w'}),{signal:activeSignal});
    if(total&&bytes!==total) throw Error('下载不完整');
    try{await checkWeight(partial,file.name);}catch(error){await fs.unlink(partial).catch(()=>{});transfer.etag='';throw error;}
    signal.throwIfAborted();
    try{await fs.link(partial,target);}
    catch(error){
      if(!['ENOTSUP','EPERM','ENOSYS','EXDEV'].includes(error.code)) throw error;
      await fs.copyFile(partial,target,constants.COPYFILE_EXCL);
    }
    await fs.unlink(partial);
    publish({bytes,total:bytes,progress:1});
  } finally {clearTimeout(timeout);if(response?.body&&!response.body.locked) await response.body.cancel().catch(()=>{});}
}

async function installModels({root,files,transfers,signal,publish,fetcher=fetch}) {
  const resolvedRoot=await fs.realpath(root);
  const results=[];
  for(let index=0;index<files.length;index++){
    signal.throwIfAborted();
    const file=files[index];
    if(!folders.includes(file.folder)) throw Error('AI 未提供有效的模型类型，请手动选择');
    const target=await modelTarget(resolvedRoot,file);
    const existing=await fs.stat(target).catch(()=>null);
    if(existing){
      if(!existing.isFile()) throw Error('目标文件名已被占用：'+file.name);
      await checkWeight(target,file.name);
      results.push({name:file.name,folder:file.folder,status:'existing'});continue;
    }
    const transfer=transfers[index]??={};
    const partial=transfer.partial??=path.join(path.dirname(target),'.prompt-studio-model-'+randomUUID()+'.partial');
    publish({phase:'downloading',detail:'正在下载 '+file.name,file:file.name,index:index+1,count:files.length,bytes:0,total:null,progress:null});
    await downloadModel({file,target,partial,signal,transfer,publish,fetcher});
    results.push({name:file.name,folder:file.folder,status:'installed'});
  }
  return results;
}
async function cleanTransfers(transfers){
  for(const transfer of Object.values(transfers??{})) if(transfer?.partial) await fs.unlink(transfer.partial).catch(()=>{});
}
module.exports={folders,weightName,modelURL,customFile,checkWeight,installModels,cleanTransfers};
