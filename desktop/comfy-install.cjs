const path=require('node:path');
const os=require('node:os');
const net=require('node:net');
const fs=require('node:fs/promises');
const {existsSync,createWriteStream}=require('node:fs');
const {createHash}=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {pipeline}=require('node:stream/promises');
const {Transform,Readable}=require('node:stream');
const {promisify}=require('node:util');
const exec=promisify(execFile);

const packageNames={nvidia:'ComfyUI_windows_portable_nvidia.7z',nvidia_legacy:'ComfyUI_windows_portable_nvidia_cu126.7z',nvidia_arm:'ComfyUI_windows_portable_nvidia_arm64.7z',amd:'ComfyUI_windows_portable_amd.7z',intel:'ComfyUI_windows_portable_intel.7z',cpu:'ComfyUI_windows_portable_nvidia.7z'};

async function hardwareInfo() {
  let gpu='';
  try {
    const result=await exec('nvidia-smi',['--query-gpu=name,driver_version,memory.total','--format=csv,noheader'],{windowsHide:true,timeout:5000,maxBuffer:16384});
    gpu=result.stdout.trim();
  } catch {
    try {
      const result=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command','Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name'],{windowsHide:true,timeout:8000,maxBuffer:16384});
      gpu=result.stdout.trim();
    } catch {}
  }
  return {platform:os.platform(),arch:os.arch(),windowsRelease:os.release(),memoryGB:Math.round(os.totalmem()/2**30),gpu:gpu.slice(0,1000)};
}

function variantOptions(hardware) {
  const gpu=hardware.gpu??'';
  if (hardware.arch==='arm64') return /nvidia|rtx/iu.test(gpu)?['nvidia_arm']:[];
  if (hardware.arch!=='x64') return [];
  if (/nvidia|rtx|gtx|geforce/iu.test(gpu)) {
    // CUDA 12.6 is the official package for Pascal and older GPUs.
    if (/gtx\s*(?:10\d{2}|9\d{2}|[4-8]\d{2})\b/iu.test(gpu)) return ['nvidia_legacy','cpu'];
    return ['nvidia','nvidia_legacy','cpu'];
  }
  if (/amd|radeon/iu.test(gpu)) return ['amd','cpu'];
  if (/intel.*(?:arc|graphics)|arc\s+[ab]\d+/iu.test(gpu)) return ['intel','cpu'];
  return ['cpu'];
}

function chooseVariant(hardware,requested='auto',advice={}) {
  const allowed=variantOptions(hardware);
  if (!allowed.length) throw new Error('当前系统架构没有识别到可用的 Windows 便携包，请采用官方手动安装指南。');
  if (requested!=='auto') {
    // Explicit selection permits hardware detection to be corrected by the user.
    if (!Object.hasOwn(packageNames,requested)) throw new Error('未知的安装包类型');
    if (hardware.arch==='arm64'&&requested!=='nvidia_arm'||hardware.arch==='x64'&&requested==='nvidia_arm') throw new Error('安装包与系统架构不匹配');
    return requested;
  }
  return allowed.includes(advice.variant)?advice.variant:allowed[0];
}

function releaseAsset(release,variant) {
  const name=packageNames[variant];
  const asset=release.assets?.find(item=>item.name===name);
  if (!asset) throw new Error('最新官方发布未提供所选硬件的便携包：'+name);
  const url=new URL(asset.browser_download_url);
  if (url.protocol!=='https:'||url.hostname!=='github.com'||url.username||url.password||!/^\/(?:Comfy-Org|comfyanonymous)\/ComfyUI\/releases\/download\//iu.test(url.pathname)||!url.pathname.endsWith('/'+name)) throw new Error('官方安装包地址格式异常');
  if (!Number.isSafeInteger(asset.size)||asset.size<=0) throw new Error('官方安装包大小无效');
  const digest=typeof asset.digest==='string'&&/^sha256:[a-f0-9]{64}$/iu.test(asset.digest)?asset.digest.slice(7).toLowerCase():null;
  return {name,url:url.href,size:asset.size,digest,version:String(release.tag_name??'latest')};
}

async function latestRelease(signal,fetcher) {
  const response=await fetcher('https://api.github.com/repos/Comfy-Org/ComfyUI/releases/latest',{headers:{Accept:'application/vnd.github+json','User-Agent':'Prompt-Studio'},signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
  if (!response.ok) throw new Error('读取官方安装包失败，GitHub 返回 '+response.status);
  return response.json();
}

async function download(asset,destination,signal,publish,fetcher) {
  for (let attempt=0;attempt<2;attempt++) {
    const inactivity=new AbortController();
    let timer;
    const resetTimer=()=>{clearTimeout(timer);timer=setTimeout(()=>inactivity.abort(new Error('下载安装包长时间没有收到数据')),90000);};
    try {
      signal.throwIfAborted();
      const activeSignal=AbortSignal.any([signal,inactivity.signal]);resetTimer();
      const response=await fetcher(asset.url,{signal:activeSignal});
      if (!response.ok||!response.body) throw new Error('安装包下载失败：HTTP '+response.status);
      const final=new URL(response.url||asset.url);
      if (final.protocol!=='https:'||!(final.hostname==='github.com'||final.hostname.endsWith('.githubusercontent.com'))) throw new Error('安装包重定向到非官方文件域名');
      const hash=createHash('sha256');let bytes=0,last=0;
      const meter=new Transform({transform(chunk,_,callback){
        resetTimer();bytes+=chunk.length;hash.update(chunk);
        if (Date.now()-last>400) {last=Date.now();publish({phase:'download',progress:Math.min(1,bytes/asset.size),bytes,total:asset.size,detail:'下载安装包 · '+asset.version});}
        if (bytes>asset.size) callback(new Error('下载文件超过发布记录大小'));else callback(null,chunk);
      }});
      await pipeline(Readable.fromWeb(response.body),meter,createWriteStream(destination,{flags:'wx'}),{signal:activeSignal});
      if (bytes!==asset.size) throw new Error('安装包下载不完整');
      const digest=hash.digest('hex');
      if (asset.digest&&digest!==asset.digest) throw new Error('安装包 SHA-256 校验失败');
      publish({phase:'download',progress:1,bytes,total:asset.size,detail:asset.digest?'安装包 SHA-256 校验通过':'安装包下载完整'});
      return;
    } catch(error) {
      await fs.unlink(destination).catch(()=>{});
      if (signal.aborted||attempt===1||/校验失败|非官方/u.test(error.message)) throw error;
      publish({phase:'download',progress:0,detail:'下载中断，正在重新下载官方安装包'});
    } finally {clearTimeout(timer);}
  }
}

function runTar(args,cwd,signal,onOutput=()=>{}) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const child=spawn('tar.exe',args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],signal});
    let output='',failure;
    const append=chunk=>{output=(output+chunk.toString('utf8')).slice(-4000);onOutput(chunk);};
    child.stdout.on('data',append);child.stderr.on('data',append);
    child.once('error',error=>{failure=error;});
    child.once('close',code=>failure?reject(failure):code===0?resolve():reject(new Error('解压程序退出 '+code+'：'+output.trim())));
  });
}

function validPortable(root) {
  return existsSync(path.join(root,'ComfyUI','main.py'))&&existsSync(path.join(root,'python_embeded','python.exe'));
}

async function extractPortable(archive,directory,signal,publish) {
  await fs.mkdir(directory);
  publish({phase:'extract',progress:null,detail:'正在解压官方便携版（Python 与依赖已内置）'});
  await runTar(['-xf',archive,'-C',directory],directory,signal);
  if (validPortable(directory)) return directory;
  const folders=(await fs.readdir(directory,{withFileTypes:true})).filter(item=>item.isDirectory()&&!item.isSymbolicLink());
  const found=folders.map(item=>path.join(directory,item.name)).filter(validPortable);
  if (found.length!==1) throw new Error('解压后未找到完整的 ComfyUI 和嵌入式 Python');
  return found[0];
}

async function installPortable({parent,requested='auto',signal,publish,advice,inspectHardware=hardwareInfo,fetcher=fetch}) {
  if (process.platform!=='win32') throw new Error('AI 自动安装支持 Windows 便携版');
  const directory=await fs.realpath(parent),destination=path.join(directory,'ComfyUI-Portable');
  if (existsSync(destination)) throw new Error('目标目录已存在，请选择其他安装位置或绑定已有便携版');
  let stage;
  try {
    publish({phase:'planning',progress:null,detail:'正在检测电脑硬件并请 AI 选择官方安装包'});
    const hardware=await inspectHardware();signal.throwIfAborted();
    const options=variantOptions(hardware);
    let recommendation={};
    try {recommendation=await advice('plan',{hardware,variants:options,requested},signal);}catch(error){signal.throwIfAborted();recommendation={reason:'AI 分析请求未成功，已按本机硬件选择官方兼容包。'};}
    const variant=chooseVariant(hardware,requested,recommendation);
    publish({phase:'planning',progress:null,detail:'安装包：'+packageNames[variant],advice:String(recommendation.reason??'').slice(0,3000),hardware,variant});
    const release=await latestRelease(signal,fetcher),asset=releaseAsset(release,variant);
    const disk=await fs.statfs(directory).catch(()=>null);
    if (disk&&disk.bavail*disk.bsize<Math.max(asset.size*4,8*2**30)) throw new Error('目标磁盘可用空间不足，至少预留约 '+Math.ceil(Math.max(asset.size*4,8*2**30)/2**30)+' GB（模型文件需要额外空间）');
    await exec('tar.exe',['--version'],{windowsHide:true,timeout:5000,maxBuffer:8192}).catch(()=>{throw new Error('系统没有可用的 tar.exe 解压工具，请按官方指南使用 7-Zip 手动安装。');});
    stage=await fs.mkdtemp(path.join(directory,'.prompt-studio-install-'));
    const archive=path.join(stage,asset.name),unpacked=path.join(stage,'unpack');
    await download(asset,archive,signal,publish,fetcher);
    const portable=await extractPortable(archive,unpacked,signal,publish);
    signal.throwIfAborted();
    if (existsSync(destination)) throw new Error('目标目录在安装过程中被占用，未覆盖现有文件');
    await fs.rename(portable,destination);
    return {root:destination,variant,version:asset.version};
  } finally {
    // Only remove our own uniquely created staging directory inside the chosen parent.
    if (stage&&path.dirname(path.resolve(stage))===directory&&path.basename(stage).startsWith('.prompt-studio-install-')) await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});
  }
}

async function availablePort() {
  for (let port=8188;port<8220;port++) {
    const available=await new Promise(resolve=>{
      const server=net.createServer();server.once('error',()=>resolve(false));server.listen(port,'127.0.0.1',()=>server.close(()=>resolve(true)));
    });
    if (available) return port;
  }
  throw new Error('默认端口范围已被占用，请在连接设置中配置可用端口');
}

module.exports={hardwareInfo,variantOptions,chooseVariant,releaseAsset,validPortable,installPortable,availablePort,packageNames};
