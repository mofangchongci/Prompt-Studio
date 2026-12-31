const {app,Menu,Tray,ipcMain,powerMonitor,session}=require('electron');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {execFile}=require('node:child_process');
const run=(file,args=[])=>new Promise(resolve=>execFile(file,args,{windowsHide:true,timeout:4000,maxBuffer:2097152},(err,out)=>resolve(err?'':out.trim())));
const prefsFile=path.join(app.getPath('userData'),'performance.json');
const defaults={eco:false,minimized:5,idle:15,low:1200,full:false,gameSleep:true,stop:false,unload:5,release:true,wake:true,images:12};
const options=input=>{
 const p={...defaults};
 for(const k in p)if(typeof input[k]===typeof p[k])p[k]=typeof p[k]==='number'?Math.max(k==='images'?1:0,Math.min(k==='low'?65536:k==='images'?100:1440,Math.round(input[k]))):input[k];
 return p;
};
const local=address=>{try{const u=new URL(address);return u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/'}catch{return false}};
module.exports=function installPower(env){
 let prefs=defaults;
 try{prefs=options(JSON.parse(fs.readFileSync(prefsFile,'utf8')))}catch{}
 let minimizedAt=0,activity=Date.now(),woke=Date.now(),lastImage=0,lastStatus='',busy=false,child,address,pausedByUs='',timer,tray,asleep=false,waking,auto=false,gameSince=0,releaseTask,sleepLock=false;
 const info=()=>env.runtime()?.info();
 const send=(key,value)=>{const w=env.window();if(w&&!w.isDestroyed())w.webContents.send(key,value)};
 const mode=()=>auto||info()?.game?'game':prefs.eco||env.window()?.isMinimized()?'eco':'normal';
 const publish=()=>send('studio:power-mode',{mode:mode(),prefs,auto});
 const active=()=>info()?.busy||env.busy()||releaseTask;
 const execDir=process.env.SystemRoot||'C:\\Windows';
 async function fullscreen(){
   const binary=path.join(process.resourcesPath,'foreground.exe');
   if(!fs.existsSync(binary))return false;
   const [pid,state,name]= (await run(binary)).split('|');
   return !!name&&+pid!==process.pid&&!/^(explorer|dwm|LockApp|ShellExperienceHost|SearchHost|ApplicationFrameHost|msedge|chrome|firefox|electron|Prompt Studio Public)$/i.test(name)&&(state==='3'||!env.window()?.isFocused());
 }
 async function available(url){
   const r=await fetch(url+'/queue',{redirect:'error',signal:AbortSignal.timeout(2500)});
   if(!r.ok)throw Error('无法检查 ComfyUI 队列');
   const q=await r.json();
   if(!Array.isArray(q.queue_running)||!Array.isArray(q.queue_pending)||q.queue_running.length||q.queue_pending.length||info().images)throw Error('有出图任务，暂不释放显存');
 }
 async function release(stop=false){
   if(releaseTask)return releaseTask;
   const url=info()?.comfy?.replace(/\/$/,'');
   if(!local(url))throw Error('仅管理本机 ComfyUI');
   releaseTask=(async()=>{
     await available(url);
     if(stop&&child&&child.exitCode===null&&address===url){
       const owned=child,port=new URL(url).port||'80';
       const table=await run(path.join(execDir,'System32','netstat.exe'),['-ano','-p','tcp']);
       const found=table.split(/\r?\n/).some(line=>{const a=line.trim().split(/\s+/);return a[1]?.endsWith(':'+port)&&a.at(-1)===String(owned.pid)&&a.includes('LISTENING')});
       if(found&&child===owned&&owned.exitCode===null){
         await available(url);
         if(child===owned&&owned.kill()){pausedByUs=url;lastImage=0;env.offline();return lastStatus='本软件启动的 ComfyUI 已关闭'}
       }
     }
     const r=await fetch(url+'/free',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({unload_models:true,free_memory:true}),signal:AbortSignal.timeout(4000)});
     if(!r.ok)throw Error('ComfyUI 未接受释放请求 · '+r.status);
     lastImage=0;return lastStatus='已请求卸载模型并释放显存';
   })();
   try{return await releaseTask}finally{releaseTask=null}
 }
 function automaticRelease(stop){
   if(!info()||!local(info().comfy))return;
   return release(stop).catch(e=>{lastStatus=e.message});
 }
 async function clear(){
   env.runtime()?.trim();
   send('studio:trim');
   await session.defaultSession.clearCache();
 }
 async function sleep(){
   const w=env.window();
   if(!w||sleepLock||asleep)return;
   if(!env.runtime())throw Error('使用外部工作台服务时无法确认任务状态，休眠已停用');
   if(active())throw Error('任务运行中，完成后才能休眠');
   sleepLock=true;
   try{
     const saved=await w.webContents.executeJavaScript('window.prepareStudioSleep?.()',true);
     if(saved!==true)throw Error(saved||'请先保存并关闭编辑窗口');
     if(active()||w!==env.window())throw Error('任务状态已变化，未休眠');
     if(!tray){
       const icon=path.join(app.getAppPath(),'desktop','app.ico');
       tray=new Tray(fs.existsSync(icon)?icon:await app.getFileIcon(process.execPath));
       tray.setToolTip(env.english?.()?'Prompt Studio Public · Sleeping':'Prompt Studio Public · 休眠中');
       tray.setContextMenu(Menu.buildFromTemplate([{label:env.english?.()?'Wake Studio':'唤醒工作台',click:wake},{label:env.english?.()?'Quit':'退出',click:()=>app.quit()}]));
       tray.on('click',wake);
     }
     asleep=true;env.runtime()?.trim();w.destroy();
     if(prefs.release)void automaticRelease(mode()==='game'&&prefs.stop);
   }finally{sleepLock=false}
 }
 async function wake(){
   if(waking)return waking;
   if(!asleep)return;
   woke=activity=Date.now();minimizedAt=0;
   waking=env.create().then(()=>{asleep=false;tray?.destroy();tray=null;publish()}).catch(e=>{console.error(e.message)}).finally(()=>waking=null);
   return waking;
 }
 async function stats(){
   const gpu=await run(path.join(execDir,'System32','nvidia-smi.exe'),['--query-gpu=memory.used,memory.total,utilization.gpu','--format=csv,noheader,nounits']);
   const metrics=app.getAppMetrics();
   return {mode:mode(),auto,prefs,lastStatus,owned:!!child,free:Math.round(os.freemem()/1048576),total:Math.round(os.totalmem()/1048576),
    ram:Math.round(metrics.reduce((a,m)=>a+m.memory.workingSetSize,0)/1024),cpu:metrics.reduce((a,m)=>a+m.cpu.percentCPUUsage,0).toFixed(1),
    gpu:gpu?gpu.split(/\r?\n/).map(x=>x.split(',').map(Number)):[],cache:Math.round(await session.defaultSession.getCacheSize()/1048576)};
 }
 async function tick(){
   if(busy||!info())return;
   busy=true;
   try{
     const now=Date.now(),w=env.window();
     if(prefs.full||auto){
       const next=prefs.full&&await fullscreen();
       if(next!==auto){auto=next;env.runtime().autoGame=auto;publish()}
     }
     const game=mode()==='game';
     if(game&&!gameSince){gameSince=now;if(prefs.release||prefs.stop)void automaticRelease(prefs.stop);env.runtime()?.trim();publish()}
     if(!game&&gameSince){gameSince=0;publish()}
     if(lastImage&&prefs.release&&!info().pending&&now-lastImage>=prefs.unload*60000){
       lastImage=now;void automaticRelease(game&&prefs.stop);
     }
     if(!w||asleep||active()||now-woke<60000)return;
     const low=prefs.low&&os.freemem()<prefs.low*1048576&&!w.isFocused();
     const minimized=minimizedAt&&prefs.minimized&&now-minimizedAt>=prefs.minimized*60000;
     const idle=prefs.idle&&now-activity>=prefs.idle*60000;
     if(low||minimized||idle||auto&&prefs.gameSleep&&now-gameSince>=30000)await sleep();
   }catch(e){lastStatus=e.message}finally{busy=false}
 }
 ipcMain.handle('studio:power',async(event,op,value)=>{
   env.validate(event);
   if(op==='stats')return stats();
   if(op==='config')return {mode:mode(),prefs,auto,external:!env.runtime()};
   if(op==='clear'){await clear();return '已清理浏览缓存并释放闲置数据'}
   if(op==='release')return release();
   if(op==='sleep'){setTimeout(()=>sleep().catch(e=>send('studio:power-error',e.message)),100);return}
   if(op==='save'){
     prefs=options(value);fs.writeFileSync(prefsFile,JSON.stringify(prefs));publish();void tick();return prefs;
   }
 });
 ipcMain.on('studio:activity',e=>{if(e.sender===env.window()?.webContents)activity=Date.now()});
 timer=setInterval(tick,10000);timer.unref();
 app.on('will-quit',()=>{clearInterval(timer);tray?.destroy()});
 return {
   asleep:()=>asleep,wake,
   attach(w){
     woke=activity=Date.now();minimizedAt=0;
     w.on('minimize',()=>{minimizedAt=Date.now();publish()});
     w.on('restore',()=>{activity=Date.now();minimizedAt=0;publish()});
     w.on('focus',()=>{activity=Date.now();publish()});
   },
   owned(proc,url){child=proc;address=url.replace(/\/$/,'');proc.once('exit',()=>{if(proc===child)child=null})},
   bind(runtime,server){
     let pending;
     server.on('studioChange',()=>{if(!!gameSince!==(mode()==='game'))void tick();if(!pending&&!asleep)pending=setTimeout(()=>{pending=null;send('studio:change')},mode()==='normal'?120:850)});
     server.on('studioComplete',kind=>{if(kind==='image'){lastImage=Date.now();if(prefs.release&&(!prefs.unload||mode()==='game'))setTimeout(()=>{if(!info().pending||mode()==='game')void automaticRelease(mode()==='game'&&prefs.stop)},800)}});
     runtime.beforeImage=async(url,signal)=>{
       if(!local(url))return;
       if(releaseTask)await releaseTask.catch(()=>{});
       if(!prefs.wake&&pausedByUs!==url)return;
       if(info().comfy!==url||await env.check(url))return;
       signal.throwIfAborted();
       const result=await env.start(signal);
       if(result?.phase!=='online')throw Error(result?.detail||'ComfyUI 启动失败');
       pausedByUs='';
     };
   }
 };
};
