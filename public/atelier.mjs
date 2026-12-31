import {paragraphArt} from './shared.mjs';
const defaults={name:'深夜紫',bg:'#12141a',panel:'#1b1e27',text:'#f1f0f6',accent:'#baadff',button:'#b9a9ff',mine:'#302947',other:'#1c1e2b',opacity:90,brightness:78,blur:0,zoom:100,x:50,y:50,side:91,chat:87,glass:10,dialog:96,radius:13,size:15,font:'微软雅黑',animated:true,cardBackground:false};
const themes=[defaults,
 {...defaults,name:'樱花粉',bg:'#281b28',panel:'#392637',text:'#fff3fa',accent:'#ffb3ce',button:'#ffbcd4',mine:'#633449',other:'#3d2a39'},
 {...defaults,name:'冰川蓝',bg:'#0e1c2a',panel:'#182c40',text:'#e8f7ff',accent:'#89dbfa',button:'#9cdafa',mine:'#244761',other:'#122a3c'},
 {...defaults,name:'纯白极简',bg:'#f3f5f9',panel:'#ffffff',text:'#222733',accent:'#6353ac',button:'#6050a5',mine:'#e8e3ff',other:'#ffffff',brightness:109,opacity:50,side:96,chat:94},
 {...defaults,name:'透明玻璃',bg:'#14192b',panel:'#1c2638',mine:'#313057',other:'#22283f',side:56,chat:57,glass:19,dialog:78,accent:'#a6efde',button:'#a6efde',brightness:78}];
const fonts={'微软雅黑':'"Microsoft YaHei UI",sans-serif','宋体':'SimSun,serif','楷体':'KaiTi,serif','系统默认':'system-ui,sans-serif'};
const url=f=>/^[a-f0-9-]{36}\.(jpg|jpeg|gif|png|webp|mp4|webm)$/i.test(f)?'/theme/'+f:'';
let api,preview,asset='',cache='';
const h=x=>api.h(x),btn=(k,t,v='',cl='')=>`<button type="button" class="small ${cl}" data-style="${k}" data-id="${h(v)}">${h(t)}</button>`;
export function initAtelier(env){api=env}
function source(t,s,local){
 const portrait=api.get().roleCards.find(x=>x.id===s.cardId&&x.portrait);
 const binding=preview?preview.binding:api.get().appearance?.cards?.[s.cardId];
 return url(local)||(t.cardBackground&&(url(binding)||(portrait?'/portrait/'+portrait.id:'')))||url(t.wallpaper)
}
export function applyAppearance(){
 const s=api.current(),a=api.get().appearance||{},t={...defaults,...(preview?.t||a.current)},local=preview?preview.local:s.wallpaper;
 const src=source(t,s,local),key=JSON.stringify([t,src,s.id,api.get().game]);
 if(cache===key&&!document.querySelector('.message-avatar:not([data-skin-ready])'))return;cache=key;
 const root=document.documentElement;
 for(const k of ['bg','panel','text','accent','button','mine','other'])if(/^#[0-9a-f]{6}$/i.test(t[k]))root.style.setProperty('--'+k,t[k]);
 for(const k of ['side','chat','dialog'])root.style.setProperty('--'+k,t[k]+'%');
 for(const k of ['glass','radius','size'])root.style.setProperty('--'+k,t[k]+'px');
 root.style.setProperty('--font',fonts[t.font]||fonts['系统默认']);
 const light=c=>parseInt(c.slice(1,3),16)*.3+parseInt(c.slice(3,5),16)*.59+parseInt(c.slice(5),16)*.11>146;
 root.style.setProperty('--ink',light(t.button)?'#181722':'#fff');
 root.dataset.skin=light(t.bg)?'light':'dark';
 let layer=document.querySelector('#wallpaper');
 if(!layer){layer=document.createElement('div');layer.id='wallpaper';layer.ariaHidden='true';document.body.prepend(layer)}
 const motion=t.animated&&!api.get().game;
 const file=!motion&&/\.(gif|mp4|webm)$/i.test(src)?'':src;
 if(asset!==file){
  asset=file;layer.replaceChildren();
  if(file){
   const video=/\.(mp4|webm)$/i.test(file),el=document.createElement(video?'video':'img');
   if(video){el.muted=true;el.autoplay=true;el.loop=true;el.playsInline=true}
   el.onerror=()=>{if(file.startsWith('/portrait/')){layer.replaceChildren();if(url(t.wallpaper)){const fallback=document.createElement(/\.(mp4|webm)$/.test(t.wallpaper)?'video':'img');fallback.muted=true;fallback.autoplay=true;fallback.loop=true;fallback.src=url(t.wallpaper);layer.append(fallback)}return}api.toast('背景无法播放，请选择可解码的图片或视频')};
   el.src=file;layer.append(el);
  }
 }
 layer.style.opacity=t.opacity/100;layer.style.filter='brightness('+t.brightness+'%) blur('+t.blur+'px)';
 if(layer.firstChild){
  layer.firstChild.style.objectPosition=t.x+'% '+t.y+'%';
  layer.firstChild.style.transformOrigin=t.x+'% '+t.y+'%';
  layer.firstChild.style.transform='scale('+t.zoom/100+')';
 }
 for(const node of document.querySelectorAll('.message-avatar')){
  node.dataset.skinReady='1';const f=url(node.closest('.user')?t.userAvatar:t.actorAvatar);
  node.style.backgroundImage=f?'url('+f+')':'';node.classList.toggle('hasAvatar',!!f);
 }
}
async function upload(file){
 if(!file)return;
 if(file.size>128*1024*1024)throw Error('背景文件上限 128 MB');
 const r=await fetch('/api/theme-asset',{method:'POST',headers:{'X-Prompt-Studio':'1'},body:file});
 const body=await r.json();if(!r.ok)throw Error(body.error);return body.file
}
export function appearance(){
 const s=api.current(),a=api.get().appearance||{themes:[]};
 preview={t:{...defaults,...a.current},local:s.wallpaper||'',binding:a.cards?.[s.cardId]||''};
 const dlg=api.open('外观与个性化','<div id="atelier" class="stack"></div>'),el=dlg.querySelector('#atelier');
 dlg.addEventListener('close',()=>{preview=null;cache='';applyAppearance()},{once:true});
 function draw(){
  const {t,local}=preview;
  const ranges=(items)=>'<div class="atgrid">'+items.map(([k,l,min,max])=>`<label>${l} <output>${h(t[k])}</output><input type="range" data-at="${k}" min="${min}" max="${max}" value="${h(t[k])}"></label>`).join('')+'</div>';
  const file=(k,l,value,video=false)=>`<label class="atfile">${l}<input type="file" data-upload="${k}" accept="image/png,image/jpeg,image/webp,image/gif${video?',video/mp4,video/webm':''}">${value?btn('clear','清除',k):''}</label>`;
  const toggle=(k,l)=>`<label class="row"><input type="checkbox" data-at="${k}" ${t[k]?'checked':''}>${l}</label>`;
  el.innerHTML=`<div class="atgrid atthemes">${themes.map((x,i)=>btn('theme',x.name,i)).join('')}</div>
   <div class="row">${(a.themes||[]).map((x,i)=>'<div class="row">'+btn('saved',x.name,i)+btn('delete','×',x.id,'subtle')+'</div>').join('')}</div>
   <div class="atpreview"><b>✦　${h(t.name)}</b><span>在光与影之间，故事从这里开始。</span><em>继续下一章</em></div>
   <section class="card stack"><h3>背景 · 当前为${local?'对话专属':t.cardBackground&&s.cardId?'角色卡优先':'全局背景'}</h3>
   ${file('wallpaper','全局背景',t.wallpaper,true)}${file('local','仅当前对话',local,true)}${s.cardId?file('binding','绑定当前角色',preview.binding,true):''}
   <div class="row">${toggle('cardBackground','自动使用角色背景或 PNG / CHARX 卡图') }${toggle('animated','启用 GIF / 视频')}</div>
   <small>优先显示对话专属背景，其次是角色卡和全局背景。视频静音循环，游戏模式暂停动态壁纸。单文件上限 128 MB。</small>
   ${ranges([['opacity','不透明度 %',0,100],['brightness','亮度 %',20,170],['blur','背景模糊',0,32],['zoom','缩放 %',100,240],['x','横向位置',0,100],['y','纵向位置',0,100]])}</section>
   <section class="card stack"><h3>玻璃面板与配色</h3>
   ${ranges([['side','侧栏不透明度',15,100],['chat','聊天区不透明度',15,100],['dialog','设置面板不透明度',20,100],['glass','玻璃模糊',0,28]])}
   <div class="atgrid">${Object.entries({bg:'底色',panel:'面板',accent:'强调色',button:'按钮',text:'文本',mine:'我的气泡',other:'对方气泡'}).map(([k,l])=>`<label>${l}<input data-at="${k}" type="color" value="${h(t[k])}"></label>`).join('')}</div></section>
   <section class="card stack"><h3>对话样式</h3>
   ${file('userAvatar','我的头像',t.userAvatar)}${file('actorAvatar','对方头像',t.actorAvatar)}
   <select data-at="font" aria-label="字体">${Object.keys(fonts).map(f=>`<option ${f===t.font?'selected':''}>${f}</option>`).join('')}</select>
   ${ranges([['size','字号',12,28],['radius','圆角',0,36]])}</section>
   <footer class="row"><input id="atname" placeholder="方案名称 · 同名覆盖">${btn('store','保存为方案') }${btn('reset','恢复默认') }${btn('apply','应用并关闭','','primary')}</footer>`;
  el.querySelectorAll('[data-style=theme]').forEach((x,i)=>{x.style.borderLeft='7px solid '+themes[i].accent;x.style.background=themes[i].panel;x.style.color=themes[i].text});
  update()
 }
 function update(){
  cache='';applyAppearance();
  const t=preview.t,f=source(t,s,preview.local);
  const box=el.querySelector('.atpreview');
  box.style.backgroundImage=f&&!/\.(mp4|webm)$/.test(f)&&(t.animated||!f.endsWith('.gif'))?'url('+f+')':'linear-gradient(120deg,'+t.panel+','+t.mine+')';
  box.style.backgroundPosition=t.x+'% '+t.y+'%';box.style.backgroundSize=t.zoom+'% auto'
 }
 el.oninput=e=>{const x=e.target,k=x.dataset.at;if(!k)return;
  preview.t[k]=x.type==='checkbox'?x.checked:x.type==='range'?+x.value:x.value;
  if(x.type==='range')x.previousElementSibling.textContent=x.value;update()
 };
 el.onchange=async e=>{const k=e.target.dataset.upload;if(!k||!e.target.files.length)return;
  try{const draft=preview,value=await upload(e.target.files[0]);if(preview!==draft)return;
   if(k==='local')preview.local=value;
   else if(k==='binding'){preview.binding=value;preview.t.cardBackground=true}
   else preview.t[k]=value;draw()
  }catch(err){api.toast(err.message)}
 };
 el.onclick=async e=>{
  const b=e.target.closest('[data-style]');if(!b)return;
  const {style:k,id:v}=b.dataset;
  try{
   if(k==='theme')preview.t={...preview.t,...themes[v]};
   if(k==='saved')preview.t={...defaults,...a.themes[v].theme};
   if(k==='reset')preview={t:{...defaults},local:'',binding:preview.binding};
   if(k==='clear'){if(v==='local'||v==='binding')preview[v]='';else delete preview.t[v]}
   if(k==='delete'){
    if(!confirm('移除这套主题方案？'))return;
    await api.action({op:'appearance',sid:s.id,remove:v});a.themes=a.themes.filter(y=>y.id!==v)
   }
   if(k==='apply'||k==='store'){
    const name=k==='store'?el.querySelector('#atname').value.trim():'';
    if(k==='store'&&!name)throw Error('请输入方案名称');
    if(name)preview.t.name=name;
    await api.action({op:'appearance',sid:s.id,...preview,theme:preview.t,name});
    dlg.close();api.toast('已应用外观');return
   }
   draw()
  }catch(err){api.toast(err.message)}
 };
 draw()
}
export async function wallpaper(name,local=false){
 await api.action({op:'appearance',sid:api.current().id,useImage:name,local});
 api.toast(local?'已设为当前对话背景':'已设为全局背景')
}

export function storyTools(s){
 const b=api.button;
 return '<div class="row storytools">'+b('插画阅读','pages','','small')+b('剧情树','tree','','small')+b(s.serial?'停止连载 · 还剩 '+s.serial.remaining+' 章':'视角与连载',s.serial?'stopSerial':'plan','','small')+'</div>'
}
export function plan(){
 const s=api.current(),d=api.open('故事导演',`<div class="stack" id="storyplan">
  <label>叙述视角<select name="view">${[['auto','沿用原文'],['god','上帝视角 · 第三人称全知'],['hero','主角视角 · 第一人称限知']].map(([k,n])=>`<option value="${k}" ${s.perspective===k?'selected':''}>${n}</option>`).join('')}</select></label>
  <label class="row"><input name="cover" type="checkbox" ${s.autoCover?'checked':''}>续写后自动生成章节封面</label>
  <small>封面使用当前生图设置。可在章节下方单独生成或重做。</small>
  <section class="card stack"><h3>AI 自动连载</h3><p>AI 每章根据四项提示词拟定方向并自主选择。每章额外调用一次辅助模型，启用封面会排队出图。停止后不再开始下一章。</p>
  <label>新增章节上限<input name="count" type="number" min="1" max="12" value="3"></label></section>
  <div class="row">${btn('save','保存设置') }${btn('start','保存并开始连载','','primary')}</div><small role="alert"></small></div>`);
 const root=d.querySelector('#storyplan');
 root.onclick=async e=>{const b=e.target.closest('button');if(!b)return;
  b.disabled=true;try{
   await api.action({op:'chapter',sid:s.id,todo:'settings',view:root.querySelector('select').value,cover:root.querySelector('[name=cover]').checked});
   if(b.dataset.style==='start')await api.action({op:'chapter',sid:s.id,todo:'start',count:+root.querySelector('[name=count]').value});
   d.close()
  }catch(err){root.querySelector('[role=alert]').textContent=err.message}finally{b.disabled=false}
 }
}
export function tree(){
 const s=api.current(),all=api.get().sessions.filter(x=>x.mode==='story'&&(x.fork?.root||x.id)===(s.fork?.root||s.id));
 function node(x){
  const children=all.filter(y=>y.fork?.parent===x.id),list=x.messages.filter(m=>m.role==='assistant');
  return `<li><article class="card stack"><div class="row"><b>${h(x.title)}</b>${x===s?'当前':btn('go','打开',x.id)}</div>
   ${list.map((m,i)=>`<div class="atbranch"><span>第 ${i+1} 章 · ${h(m.frame?.title||m.text.slice(0,36))}</span>${btn('fork','从此分支',x.id+'|'+m.id)}
   ${children.some(y=>y.fork.anchor===m.id)?'<ul>'+children.filter(y=>y.fork.anchor===m.id).map(node).join('')+'</ul>':''}</div>`).join('')}
   <ul>${children.filter(y=>!list.some(m=>y.fork.anchor===m.id)).map(node).join('')}</ul></article></li>`
 }
 const d=api.open('剧情树',`<ul class="attree">${all.filter(x=>!all.some(y=>x.fork?.parent===y.id)).map(node).join('')}</ul>`);
 d.querySelector('.attree').onclick=async e=>{
  const b=e.target.closest('button');if(!b)return;
  try{const [sid,targetId]=b.dataset.id.split('|');const id=b.dataset.style==='go'?sid:(await api.action({op:'book',sid,targetId,do:'branch'})).sid;
   d.close();api.switchTo(id)
  }catch(err){api.toast(err.message)}
 }
}
export function pages(){
 let s=api.current(),parts=s.messages.filter(x=>x.role==='assistant'),jobs=api.get().jobs.filter(x=>x.sid===s.id&&x.files?.length);
 if(!parts.length)return api.toast('先写一章故事，再进入插画阅读');
 const d=api.open('插画小说',`<section class="atreader"><nav class="row">${btn('prev','上一章')}<select aria-label="章节">${parts.map((x,i)=>`<option value="${i}">第 ${i+1} 章 · ${h(x.frame?.title||x.text.slice(0,18))}</option>`).join('')}</select>${btn('next','下一章')}</nav><article></article></section>`);
 const r=d.querySelector('.atreader'),select=r.querySelector('select'),key='read-at-'+s.id;
 let i=Math.max(0,parts.findIndex(x=>x.id===localStorage.getItem(key)));
 function draw(){
  const x=parts[i];select.value=String(i);localStorage.setItem(key,x.id);
  const images=(id,cover=false)=>jobs.filter(j=>j.targetId===id&&(j.edition||'')===(x.edition||'')&&!!j.cover===cover).flatMap(j=>j.files);
  const ill=(f,caption='')=>f?`<figure><img loading="lazy" src="/media/${h(f)}"><figcaption>${h(caption)}</figcaption></figure>`:'';
  const rows=paragraphArt(s,x,jobs),paragraphs=rows.map(row=>row.text),after=rows.map(row=>row.art.map(({file,x})=>ill(file,x.narrative)));
  r.querySelector('article').innerHTML=`<small>${h(s.title)}　/　${i+1} · ${parts.length}</small><h1>${h(x.frame?.title||'第 '+(i+1)+' 章')}</h1>${ill(images(x.id,true).at(-1))}${paragraphs.map((p,n)=>'<p>'+h(p)+'</p>'+after[n].join('')).join('')}${images(x.id).map(f=>ill(f)).join('')}${i+1<parts.length?btn('next','阅读下一章'):''}`;
  r.querySelector('[data-style=prev]').disabled=!i;r.querySelector('[data-style=next]').disabled=i===parts.length-1;d.scrollTop=0
 }
 const timer=setInterval(()=>{
  if(!r.isConnected||!d.open){clearInterval(timer);return}
  const next=api.current();if(next.id!==s.id||next===s)return;
  const id=parts[i]?.id,top=d.scrollTop;
  s=next;parts=s.messages.filter(x=>x.role==='assistant');
  jobs=api.get().jobs.filter(x=>x.sid===s.id&&x.files?.length);
  if(!parts.length){d.close();return}
  i=Math.max(0,parts.findIndex(x=>x.id===id));
  select.replaceChildren(...parts.map((x,n)=>new Option('第 '+(n+1)+' 章 · '+(x.frame?.title||x.text.slice(0,18)),String(n))));
  draw();d.scrollTop=top;
 },1100);
 d.addEventListener('close',()=>clearInterval(timer),{once:true});
 select.onchange=()=>{i=+select.value;draw()};
 r.onclick=e=>{const b=e.target.closest('button');if(b){i+=b.dataset.style==='prev'?-1:1;draw()}};
 draw()
}
