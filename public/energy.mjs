
const bridge=window.studioDesktop;
export const efficient=!!bridge?.power;
let mode='normal',prefs={},auto=false,saveTimer;
const titles={normal:'正常',eco:'节能',game:'游戏'};
const near=new Set(),loaded=new Set(),tracked=new Set();
function unload(img){
 if(img.naturalWidth&&!img.hasAttribute('width'))img.style.aspectRatio=img.naturalWidth+' / '+img.naturalHeight;
 img.removeAttribute('src');loaded.delete(img);
}
function limit(force=false){
 for(const img of loaded){
   if(document.hidden||!img.isConnected||img.closest('#feed')&&document.querySelector('dialog[open]')||!near.has(img)&&(force||loaded.size>Math.min(prefs.images||12,mode==='normal'?100:3)))unload(img);
 }
 if(document.hidden)return;
 for(const img of near){
   if(!img.isConnected||loaded.has(img)||img.closest('#feed')&&document.querySelector('dialog[open]'))continue;
   img.decoding='async';img.src=img.dataset.fullSrc;loaded.add(img);
 }
}
const observer=new IntersectionObserver(entries=>{
 for(const {target:img,isIntersecting} of entries){
   if(!tracked.has(img))continue;
   if(isIntersecting)near.add(img);else near.delete(img);
 }
 limit();
},{rootMargin:'120px'});
export function originalImages(html){
 return efficient?html.replace(/(<img\b[^>]*?\s)src="(\/(?:media|reference)\/[^"]+)"/g,'$1data-full-src="$2"'):html;
}
function watch(node,add){
 if(node.nodeType!==1)return;
 const selector='img[data-full-src],.rvtiles img,.atreader img';
 const items=node.matches(selector)?[node]:node.querySelectorAll(selector);
 for(const img of items){
   if(add&&img.isConnected){
     if(!img.dataset.fullSrc){img.dataset.fullSrc=img.getAttribute('src');unload(img)}
     if(img.hasAttribute('width')&&img.hasAttribute('height')&&!img.closest('.view-gallery,.compact-picture'))img.style.aspectRatio=img.getAttribute('width')+' / '+img.getAttribute('height');
     tracked.add(img);observer.observe(img);
   }else if(!img.isConnected){observer.unobserve(img);tracked.delete(img);loaded.delete(img);near.delete(img)}
 }
}
function config(x){
 mode=x.mode;auto=x.auto;prefs=x.prefs;document.documentElement.dataset.energy=mode;limit(true);
 document.querySelectorAll('#wallpaper video').forEach(v=>{if(mode!=='normal'||document.hidden)v.pause();else v.play().catch(()=>{})});
}
export function initEnergy(refresh,toast){
 if(!efficient)return;
 bridge.onChange(()=>{clearTimeout(saveTimer);saveTimer=setTimeout(refresh,60)});
 bridge.onPowerError(toast);
 bridge.onPowerMode(config);void bridge.power('config').then(x=>{config(x);if(x.external)setInterval(refresh,3000)});
 bridge.onTrim(()=>limit(true));
 new MutationObserver(records=>{
   for(const r of records){for(const node of r.removedNodes)watch(node,false);for(const node of r.addedNodes)watch(node,true)}
   if(records.some(r=>r.attributeName==='open'))limit(true);
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
 let last=0;
 for(const type of ['pointerdown','keydown','wheel','pointermove'])document.addEventListener(type,()=>{
   if(Date.now()-last>5000){last=Date.now();bridge.activity()}
 },{passive:true});
 document.addEventListener('visibilitychange',()=>{config({mode,auto,prefs});if(!document.hidden)refresh()});
}
export async function powerPanel({open,action,state,toast}){
 const {prefs:p}=await bridge.power('config');
 const check=(name,text)=>`<label class="check"><input type="checkbox" name="${name}" ${p[name]?'checked':''}>${text}</label>`;
 const number=(name,label,max=1440)=>`<label class="field">${label}<input type="number" min="${name==='images'?1:0}" max="${max}" name="${name}" value="${p[name]}"></label>`;
 const dlg=open('性能与休眠',`<section id="powerOpts" class="stack">
 <div class="row">${['正常','节能','游戏','深度休眠'].map((x,i)=>`<button data-power="${i}">${x}</button>`).join('')}<b id="pmode"></b></div>
 <div id="metrics" class="grid2">正在读取资源占用…</div>
 <div class="row"><button data-power="clear">清理缓存</button><button data-power="release">释放显存</button><small id="pnote"></small></div>
 <div class="card stack"><strong>原图与智能休眠</strong>
 <div class="grid2">${number('images','原图缓存上限 · 张',100)}${number('minimized','最小化后 · 分钟') }${number('idle','工作台无操作 · 分钟')}${number('low','后台可用内存低于 · MB',65536)}</div>
 <small>始终加载原图。屏幕内的图片优先保留。休眠条件填 0 可关闭。休眠保存对话草稿和阅读位置，在系统托盘点击图标即可唤醒。</small>
 ${check('full','检测其他全屏应用时自动进入游戏模式（可能包含全屏视频）')}
 ${check('gameSleep','全屏游戏持续 30 秒后休眠')}
 </div><div class="card stack"><strong>ComfyUI · 仅管理本机空闲服务</strong>
 ${check('release','游戏模式、休眠或出图后空闲时卸载模型')}
 ${number('unload','最后一张完成后 · 分钟（0 为队列清空后立即释放）')}
 ${check('stop','游戏模式下关闭由本软件启动的空闲 ComfyUI')}
 ${check('wake','提交生图时自动唤醒本机 ComfyUI')}
 <small>游戏模式暂停新出图，已提交的继续执行。关闭服务后再次生图会重新启动。清理缓存不会删除保存的图片或对话。</small>
 </div><button class="primary" data-power="save">保存性能设置</button></section>`);
 const el=dlg.querySelector('#powerOpts'),note=el.querySelector('#pnote');let reading=false;
 async function update(){
   if(!el.isConnected||!dlg.open||reading)return;
   reading=true;
   try{
     const a=await bridge.power('stats');
     el.querySelector('#pmode').textContent=titles[a.mode]+(a.auto?' · 全屏触发':'');
     for(const b of el.querySelectorAll('[data-power]'))b.classList.toggle('primary',b.dataset.power==='save'||+b.dataset.power===['normal','eco','game'].indexOf(a.mode));
     const gpu=a.gpu.filter(g=>g.every(Number.isFinite));
     el.querySelector('#metrics').innerHTML=[['工作台内存',a.ram+' MB'],['工作台 CPU',a.cpu+'%'],['系统可用内存',a.free+' / '+a.total+' MB'],['浏览缓存',a.cache+' MB · '+loaded.size+' 张原图'],...gpu.map(([v,t,u],i)=>['GPU '+i+' · 占用 '+u+'%',v+' / '+t+' MB 显存']),...(!gpu.length?[['显存','暂无 NVIDIA 数据']]:[])].map(([k,v])=>`<div class="card stack"><small>${k}</small><b>${v}</b></div>`).join('');
     if(!note.textContent)note.textContent=a.lastStatus;
   }catch(e){note.textContent=e.message}finally{reading=false}
 }
 el.onclick=async e=>{
   const b=e.target.closest('[data-power]');if(!b)return;
   const k=b.dataset.power;b.disabled=true;
   try{
     if(k==='3'){await bridge.power('sleep');return}
     if(k==='save'){
       for(const input of el.querySelectorAll('input')){if(!input.reportValidity())return;p[input.name]=input.type==='checkbox'?input.checked:input.valueAsNumber}
       prefs=await bridge.power('save',p);note.textContent='已保存';
     }else if(+k<3){
       if(auto&&k!=='2'){p.full=false;el.querySelector('[name=full]').checked=false}
       p.eco=k==='1';prefs=await bridge.power('save',p);
       await action({op:'pauseImages',paused:k==='2'});note.textContent='模式已切换';
     }else note.textContent=await bridge.power(k);
     await update();
   }catch(err){note.textContent=err.message;toast(err.message)}finally{b.disabled=false}
 };
 const loop=setInterval(()=>{if(!el.isConnected||!dlg.open)clearInterval(loop);else if(!document.hidden)void update()},3000);
 dlg.addEventListener('close',()=>clearInterval(loop),{once:true});void update();
}
export async function sleepDraft(payload){
 const db=await new Promise((resolve,reject)=>{
   const q=indexedDB.open('studio-suspend',1);
   q.onupgradeneeded=()=>q.result.createObjectStore('draft');
   q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
 });
 try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction('draft','readwrite'),store=tx.objectStore('draft');
   const req=payload?store.put(payload,'current'):store.get('current');
   if(!payload)store.delete('current');
   tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);
 })}finally{db.close()}
}
