import {activeScenes,paragraphArt} from './shared.mjs';
let api,live;
const esc=x=>api.h(x),btn=(op,t,v='',style='')=>`<button type="button" class="small ${style}" data-vn="${op}" data-id="${esc(v)}">${esc(t)}</button>`;
const running=j=>['working','waiting','rendering','queued'].includes(j.status);
const last=s=>s.messages.at(-1)||s;
const schemes=s=>s.mode==='story'?api.get().storyRoutes:api.get().routePresets;
const preset=s=>schemes(s).find(x=>x.id===s.play?.preset)||schemes(s)[0];
const jobs=s=>api.get().jobs.filter(j=>j.sid===s.id);
const busy=s=>!!s.serial||jobs(s).some(j=>['story','reply'].includes(j.kind)&&running(j));
const call=(s,op,options={})=>api.action({op,sid:s.id,...options});
const rel=m=>m?.bond?'好感 '+m.bond[0]+'　信任 '+m.bond[1]+'　敌意 '+m.bond[2]:'';
const swaps=new WeakMap();
function put(el,html){if(swaps.get(el)!==html){el.innerHTML=html;swaps.set(el,html)}}
function modal(title,body){
 const d=document.createElement('dialog');d.className='vnpopup';
 d.innerHTML=`<header class="dialog-head"><h2>${esc(title)}</h2>${btn('close','关闭')}</header><div class="dialog-body stack">${body}<div class="vnerror" role="alert"></div></div>`;
 document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});
 d.onclick=e=>{if(e.target.closest('[data-vn=close]'))d.close()};
 d.showModal();return d;
}
function listen(root,fn){
 root.addEventListener('click',async e=>{
  const b=e.target.closest('[data-vn]');if(!b||b.disabled||b.dataset.vn==='close')return;
  b.disabled=true;
  try{await fn(b.dataset.vn,b.dataset.id,b)}catch(err){const status=root.querySelector('.vnerror');if(status)status.textContent=err.message;else api.toast(err.message)}
  finally{b.disabled=false}
 });
}
function settings(s,immersive){
 const d=modal('智能选项 · 独立提示词','<small>点击任意提示词或名称即可使用 ✦ AI 润色。每轮会额外调用一次辅助模型。</small><div class="stack" id="vnpreset"></div>'),panel=d.querySelector('#vnpreset');
 const presets=schemes(s),base=presets[0];
 let draft;
 function display(p){
  draft=structuredClone(p);
  panel.innerHTML=`<div class="row"><select aria-label="选项方案" id="vnpick">${presets.map(x=>`<option value="${esc(x.id)}" ${p.id===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
   ${btn('apply','切换到此方案') }${btn('copy','新建副本')}${p.id&&p.id!=='default'?btn('remove','删除方案','','danger'):''}</div>
  <label>方案名称<input id="vnname" value="${esc(p.id==='default'?'我的四选项':p.name)}"></label>
  <label class="row"><input type="checkbox" id="vnhide" ${s.play?.hide!==false?'checked':''}>隐藏选项后果，选择后再看关系变化</label>
  <div class="vnfields">${p.slots.map((x,i)=>`<section class="card stack"><div class="row"><b>0${i+1}</b>${btn('reset','恢复此项默认',i)}</div><input aria-label="选项 ${i+1} 名称" maxlength="60" value="${esc(x.name)}"><textarea aria-label="提示词 ${i+1}" rows="5" maxlength="12000">${esc(x.prompt)}</textarea></section>`).join('')}</div>
  <div class="row">${btn('save',p.id&&p.id!=='default'?'保存并使用':'另存并使用','','primary')}${btn('resetAll','恢复全部默认')}<span class="hint">方案可跨对话使用。开关与后果显示仅影响当前对话。</span></div>`;
  panel.querySelector('select').onchange=e=>display(presets.find(x=>x.id===e.target.value));
 }
 function read(){return {name:panel.querySelector('#vnname').value,slots:[...panel.querySelectorAll('section')].map(x=>({name:x.querySelector('input').value,prompt:x.querySelector('textarea').value}))}}
 display(preset(s));
 listen(d,async(k,v)=>{
  if(k==='reset'||k==='resetAll'){panel.querySelectorAll('section').forEach((x,i)=>{if(k==='resetAll'||i===+v){x.querySelector('input').value=base.slots[i].name;x.querySelector('textarea').value=base.slots[i].prompt}});return}
  if(k==='copy'){const p=read();display({...p,id:'',name:p.name+' · 副本'});panel.querySelector('select').selectedIndex=-1;return}
  if(k==='remove'&&!confirm('删除这个方案？使用它的对话将恢复默认方案。'))return;
  const hide=panel.querySelector('#vnhide').checked;
  await call(s,'routePreset',{id:draft.id,hide,immersive,enabled:true,...(k==='save'?read():k==='remove'?{remove:draft.id}:{})});d.close();
 });
}
function choiceHTML(s,immersive=false){
 const m=last(s),p=preset(s),on=immersive||s.play?.enabled;
 const wait=jobs(s).findLast(j=>j.kind==='routes'&&j.targetId===(m===s?undefined:m.id));
 const loading=wait&&running(wait);
 const bar=`<div class="row vnbar">${immersive?'':`<label class="row"><input type="checkbox" data-vnswitch ${on?'checked':''}>智能选项</label>`}
 ${btn('settings',on?p.name+' · 设置':'四项设置')}${on&&!loading&&!busy(s)&&m.role!=='user'?btn('regen','换一组'):''}
 ${on&&m.routeHistory?.length?btn('routeHistory','选项版本 '+(1+m.routeHistory.length)):''}${immersive?'':btn('play','沉浸阅读','','primary')}${on?'<small>'+esc(rel(m))+'</small>':''}</div>`;
 if(!on)return bar;
 if(s.serial)return '<div class="row">自动连载 · 还剩 '+s.serial.remaining+' 章 '+btn('stop','停止连载')+'</div>';
 if(busy(s))return bar+'<small>正在推进剧情…</small>';
 if(m.role==='user')return bar+'<small>等待下一条回复</small>';
 if(s.mode==='role'&&!s.card)return bar+'<small>请先选择角色卡</small>';
 const msg=loading?'正在构思选项…':wait?.status==='error'?esc(wait.error):!m.routes?'点击「换一组」生成选项，或直接输入内容。':'';
 return bar+(msg?'<small>'+msg+'</small>':'')+(!m.routes?'':`<div class="vnchoices">${m.routes.map((x,i)=>`<div class="vnchoice"><button type="button" data-vn="pick" data-id="${i}"><b>0${i+1}　${esc(p.slots[i].name)}</b>${esc(x.text)}${s.play?.hide===false&&x.effect?`<small>可能 · ${esc(x.effect)}</small>`:''}</button><div>${btn('edit','编辑',i,'subtle')}${loading?'':btn('regen','重抽',i,'subtle')}</div></div>`).join('')}</div>`);
}
async function choose(s,k,v,immersive=false){
 if(k==='stop')return call(s,'chapter',{todo:'stop'});
 if(k==='routeHistory')return showEditions(s,last(s),'routes');
 if(k==='settings')return settings(s,immersive);
 if(k==='play')return play(s);
 if(k==='regen')return call(s,'routes',{regen:true,index:v===''?undefined:+v,immersive});
 const m=last(s),x=m.routes?.[v];if(!x)return;
 if(k==='edit'){
  if(immersive){const field=document.querySelector('#vnfree');field.value=x.text;field.focus()}
  else api.starter(x.text);
 }else if(k==='pick')await send(s,x.text,immersive);
}
let sending=false;
async function send(s,text,immersive,artMode=0){
 if(sending||busy(s))return;
 if(!text?.trim())throw Error('请写下行动');
 sending=true;
 try{
  await call(s,s.mode,{text,novel:immersive,artMode,anchor:s.messages.at(-1)?.id||''});
  if(!immersive)api.latest();
 }finally{sending=false}
}
export function mountNovel(opts){
 api=opts;installPolish();
}
export function redrawNovel(){
 const s=api.current(),el=document.querySelector('#vnstrip');
 if(el){
  put(el,choiceHTML(s));
  if(!el.dataset.ready){
   el.dataset.ready='1';
   listen(el,(k,v)=>choose(api.current(),k,v));
   el.onchange=async e=>{if(e.target.matches('[data-vnswitch]')){const f=e.target;f.disabled=true;try{await call(api.current(),'routes',{enabled:f.checked})}catch(err){api.toast(err.message);f.checked=!f.checked}finally{f.disabled=false}}};
  }
 }
 live?.();
}
function installPolish(){
 const tool=document.createElement('button');tool.type='button';tool.className='vnpolish small';tool.textContent='✦ AI 润色';
 const undo=new WeakMap();let field;
 const eligible=x=>x.matches('textarea,input:not([type]),input[type=text],[contenteditable=true]')&&!x.disabled&&!x.readOnly&&!x.closest('[data-private],.vncompare')&&!/\b(?:api[-_ ]?)?(?:key|token|secretkey)\b|password|endpoint|api地址|密钥|url|路径|文件夹/i.test([x.name,x.id,x.placeholder,x.getAttribute('aria-label'),x.autocomplete].join(' '));
 const position=()=>{
  if(!field?.isConnected||!field.getClientRects().length){tool.remove();return}
  const r=field.getBoundingClientRect();tool.style.left=Math.max(6,Math.min(innerWidth-105,r.right-98))+'px';tool.style.top=Math.max(4,Math.min(innerHeight-35,r.top<38?r.bottom+3:r.top-32))+'px';
 };
 document.addEventListener('focusin',e=>{
  if(e.target===tool)return;
  tool.remove();field=null;
  if(!eligible(e.target))return;
  field=e.target;(field.closest('dialog')||document.body).append(tool);position();
 });
 window.addEventListener('resize',position);document.addEventListener('scroll',position,true);
 tool.onmousedown=e=>e.preventDefault();
 tool.onclick=()=>{
  const x=field;if(!x)return;
  const read=()=>x.isContentEditable?x.textContent:x.value;
  const before=read(),partial=x.selectionStart!==x.selectionEnd,a=partial?x.selectionStart:0,b=partial?x.selectionEnd:before.length;
  const d=modal('AI 润色',`<div class="row"><select id="vnstyle">${['保留原意，改善表达','丰富细节','扩写','精简','自定义'].map(o=>'<option>'+o+'</option>').join('')}</select>
   <input id="vnextra" placeholder="补充要求，例如保留原有格式"></div>
   <div class="vnfields"><label>${partial?'选中原文':'原文'}<textarea rows="10" readonly>${esc(before.slice(a,b))}</textarea></label><label>润色后 · 可调整<textarea rows="10"></textarea></label></div>
   <div class="hint">仅将本次原文与要求发送至辅助模型。采用后仍需按原页面的方式保存。</div>
   <div class="row">${btn('run','开始润色','','primary')}${btn('accept','采用结果')}${undo.has(x)?btn('undo','撤销上次润色'):''}</div>`);
  d.classList.add('vncompare');d.addEventListener('close',()=>{if(x.isConnected)x.focus()},{once:true});
  const out=d.querySelectorAll('textarea')[1],msg=d.querySelector('.vnerror');
  listen(d,async k=>{
   if(k==='run'){
    msg.textContent='润色中…';
    const r=await call(api.current(),'polish',{text:before.slice(a,b),request:d.querySelector('select').value+' '+d.querySelector('input').value});
    out.value=r.text;msg.textContent='';return;
   }
   if(!x.isConnected||before!==read())throw Error('原文已变化，请重新打开');
   if(k!=='undo'&&!out.value.trim())throw Error('请先润色或输入结果');
   const value=k==='undo'?undo.get(x):before.slice(0,a)+out.value+before.slice(b);
   if(x.maxLength>=0&&value.length>x.maxLength)throw Error('超过字段长度，请先精简');
   undo.set(x,before);d.close();
   if(x.isContentEditable)x.textContent=value;else x.value=value;
   x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}));x.focus();
  });
 };
}

export function play(initial,at){
 if(initial.mode==='role'&&!initial.card)return api.toast('请先选择角色卡');
 const prefs=readingPrefs(),saved=JSON.parse(localStorage.getItem('read-'+initial.id)||'{}');
 const dlg=api.open('沉浸阅读',`<section id="bkread" class="vnscene">
 <div class="vnbg"></div><div class="vnsprite"></div>
 <nav class="row"><span class="vnchapter"></span>${[['prev','上一页'],['next','下一页'],['step','逐幕阅读'],['gallery','画廊'],['panels','自动插图'],['focusRead','专注正文'],['readprefs','阅读设置'],['log','历史'],['save','存档'],['load','读档'],['full','全屏'],['hide','隐藏界面']].map(a=>btn(...a)).join('')}<button type="button" class="small" data-b="close" data-vn="exit">退出</button></nav>
 <div class="rvspace" title="点击放大当前插图"></div><aside></aside>
 <div class="vnbottom"><div class="vntext"><strong></strong><p class="copytext"></p></div>
 <div class="vnpicks"></div><div class="row vnentry"><input id="vnfree" placeholder="自由行动或续写方向 · 按回车发送"><select aria-label="配图方式"><option>每轮配图</option><option>智能配图</option><option>仅文字</option></select>${btn('send','发送','','primary')}</div><div role="alert" class="vnerror"></div></div></section>`);
 dlg.classList.add('vnmode');
 const view=dlg.querySelector('#bkread'),$=q=>view.querySelector(q),p=$('p'),field=$('#vnfree'),error=$('.vnerror');
 let sid=initial.id,cursor=at?.id||saved.id,step=at?0:saved.step||0,bg='',words='',seenRequest,artFile,frames=[],shown,restore=at?0:saved.top||0;
 const owner=()=>api.get().sessions.find(x=>x.id===sid);
 const pages=()=>owner().messages.filter(x=>owner().mode==='role'||x.role==='assistant');
 const current=()=>pages().find(x=>x.id===cursor)||pages().at(-1);
 const remember=()=>localStorage.setItem('read-'+sid,JSON.stringify({id:current()?.id,step,top:p.scrollTop}));
 p.onscroll=remember;
 function apply(){
   for(const [k,unit] of [['size','px'],['height','dvh'],['opacity','%'],['blur','px'],['fit','']])view.style.setProperty('--rv-'+k,prefs[k]+unit);
   localStorage.setItem('studio-reader',JSON.stringify(prefs));refresh();
 }
 function jump(id,n=0){cursor=id;step=n;restore=0;refresh()}
 const toEnd=()=>jump(undefined);
 function advance(dir){
   if(prefs.scenes&&frames[step+dir])return jump(current().id,step+dir);
   const list=pages(),i=list.indexOf(current());
   if(list[i+dir])jump(list[i+dir].id,dir<0&&prefs.scenes?Number.MAX_SAFE_INTEGER:0);
 }
 function renderArt(s,x,index){
  const files=new Map();
  for(const {file,j} of artList(s)){
    const scene=s.scenes.find(a=>a.id===j.targetId),m=s.messages.find(a=>a.id===(scene?.passageId||j.targetId));
    if(!m||(scene&&(scene.passageEdition||'')!==(m.edition||''))||(j.edition||'')!==((scene||m).edition||''))continue;
    if(prefs.scenes&&scene&&m===x)continue;
    const selected=(scene||m).imageView?.focus;
    if(!selected||files.get(m.id)!==selected)files.set(m.id,file);
  }
  artFile=(prefs.scenes&&frames[step]?.file)||pages().slice(0,index+1).reverse().map(y=>files.get(y.id)).find(Boolean);
  const art=layer=>{
   const opts=(s.book?.stage||[]).filter(r=>r.layer===layer&&(!r.who||r.who===$('strong').textContent));
   const match=opts.findLast(r=>r.match&&r.match.split(/[,，]/).some(w=>w.trim()&&(words+(x?.frame?.status||'')).includes(w.trim())))||opts.findLast(r=>!r.match);
   return match?'/reference/'+encodeURIComponent(match.referenceImages[0].file):'';
  };
  const url=artFile?'/media/'+encodeURIComponent(artFile):art('背景'),sprite=art('立绘');
  put($('.vnsprite'),sprite?`<img src="${esc(sprite)}">`:'');
  if(bg===url)return;bg=url;
  const layer=$('.vnbg');if(!url){layer.replaceChildren();layer.style.backgroundImage='';return}
  const img=new Image();
  img.onload=()=>{if(bg!==url)return;layer.style.backgroundImage='url("'+url+'")';layer.append(img);requestAnimationFrame(()=>requestAnimationFrame(()=>img.classList.add('appear')));setTimeout(()=>{if(bg===url)for(const child of [...layer.children])if(child!==img)child.remove()},720)};
  img.src=url;
 }
 function refresh(){
  if(!dlg.open||!view.isConnected)return;
  const s=owner();if(!s)return dlg.close();
  const list=pages(),x=current(),i=list.indexOf(x),tail=last(s),all=jobs(s),waiting=busy(s);
  const scenes=x?activeScenes(s,x):[],rows=x?paragraphArt(s,x,all,true):[];
  const text=x?.displayText??x?.displayBodyRaw??x?.text??'选择行动，或从下方输入你的第一句话。';
  frames=[];let chunk=[];
  for(const r of rows){
    chunk.push(r.text);
    for(const art of r.art){
      frames.push({file:art.file,text:chunk.join('\n')||art.x.narrative||r.text});
      chunk=[];
    }
  }
  if(frames.length&&chunk.length)frames.at(-1).text+='\n'+chunk.join('\n');
  if(!frames.length)frames=[{text}];
  step=prefs.scenes?Math.min(step,frames.length-1):0;
  const end=i===list.length-1&&(!prefs.scenes||step===frames.length-1);
  const signature=[s.id,x?.id,x?.edition,prefs.scenes,step].join('|');
  words=prefs.scenes?frames[step].text:text;
  $('strong').textContent=x?.role==='user'?s.userName||'我':x?.speaker||s.card?.name||x?.frame?.title||s.title;
  const inline=rows.some(r=>r.art.some(a=>a.file&&a.x.inline!==false));
  const html=!prefs.scenes&&inline?rows.map(r=>esc(r.text)+r.art.filter(a=>a.file&&a.x.inline!==false).map(({file,x})=>`<img class="vninline" data-enlarge="${esc(file)}" src="/media/${esc(file)}" alt="${esc(x.title)}">`).join('')).join('\n'):esc(words);
  if(shown!==signature||p._html!==html){
    const top=shown===signature?p.scrollTop:restore;restore=0;shown=signature;
    p._html=html;p.innerHTML=html;p.scrollTop=top;
    if(top)for(const img of p.querySelectorAll('img'))img.onload=()=>{if(shown===signature&&p.scrollTop<top)p.scrollTop=top};
    remember();
  }
  $('.vnchapter').textContent=(i+1)+' / '+list.length+(prefs.scenes?' · 第 '+(step+1)+' / '+frames.length+' 幕':'')+'　'+s.title;
  $('[data-vn=step]').textContent=prefs.scenes?'返回整段':'逐幕阅读';
  $('[data-vn=panels]').textContent=s.panels?.enabled?'自动插图 · '+s.panels.count+' 幕':'自动插图';
  $('.vnentry select option').textContent=s.panels?.enabled?'按分镜配图':'每轮配图';
  renderArt(s,x,i);
  const route=all.findLast(j=>j.kind==='routes'&&j.targetId===(tail===s?undefined:tail.id));
  if(end&&!waiting&&!tail.routes&&tail.role!=='user'&&seenRequest!==signature&&!(route&&running(route))&&!['cancelled','error'].includes(route?.status)){
    seenRequest=signature;call(s,'routes',{immersive:true}).catch(e=>error.textContent=e.message);
  }
  const task=all.findLast(j=>['reply','story'].includes(j.kind)),art=all.filter(j=>['outline','prompt','roleImage','image'].includes(j.kind)&&(j.targetId===x?.id||scenes.some(a=>a.id===j.targetId)));
  const pending=art.find(running),failed=art.at(-1);
  const status=pending?(api.get().game&&pending.kind==='image'&&pending.status==='queued'?'游戏模式暂停配图':pending.kind==='image'?'绘制中 '+(pending.progress?.max?pending.progress.value+'/'+pending.progress.max:'…'):'正在构思画面…'):'';
  const retry=j=>j&&['error','cancelled'].includes(j.status)?esc(j.error||'任务已取消')+btn('retry','重试',j.id):'';
  const retries=all.filter(j=>running(j)&&j.retries).map(j=>`<div>第 ${j.retries} 次重试 · ${esc(j.retryReason)}${btn('stopRetry','取消重试',j.id)}</div>`).join('');
  put($('aside'),retries+(end&&waiting?'正在回复… ':end&&tail.role==='user'?retry(task):'')+esc(status||x?.panelNote||'')+(!pending?retry(failed):'')+(artFile?btn('zoom','查看大图 / 重生'):'')+(x?.role==='assistant'&&!waiting?((s.mode==='story'||s.messages.some(a=>a.role==='user'&&s.messages.indexOf(a)<i))?btn('redo','重新生成'):'')+btn('editions','版本 '+(1+(x.editions?.length||0))):'')+(x?.role==='assistant'&&!pending?btn('draw','为此幕出图',x.id):''));
  put($('.vnpicks'),end?choiceHTML(s,true):prefs.scenes&&step<frames.length-1?btn('next','下一幕','','primary'):btn('branch','从这里重新选择',x.id,'primary')+btn('latest','回到最新'));
  $('.vnentry').hidden=!end;field.disabled=waiting;$('[data-vn=send]').disabled=waiting;
 }
 async function fork(targetId,s=owner()){
  const r=await call(s,'book',{do:'branch',targetId});sid=r.sid;cursor=undefined;field.value='';await api.switchTo(sid);refresh();
 }
 function history(s,saved){
  const rows=saved?api.get().saveSlots.filter(y=>y.mode===s.mode).map(y=>({x:{id:y.targetId,saveName:y.name,text:y.preview},y})).reverse():pages().map(x=>({x,y:s}));
  const d=modal(saved?'读取存档 · 另开分支':'剧情回溯',rows.reverse().map(({x,y},j)=>`<article class="card stack"><b>${esc(x.saveName||x.speaker||y.title)}</b><span>${esc(x.text.slice(0,190))}</span><div class="row">${saved?btn('delete','移除',j,'danger'):btn('visit','查看',j)}${btn('fork',saved?'读取存档':'从此分支',j)}</div></article>`).join('')||'暂无存档');
  listen(d,async(k,v)=>{
   const {x,y}=rows[v];if(k==='visit')jump(x.id);
   else if(k==='delete'){if(!confirm('确定删除这个存档？'))return;await call(y,'deleteSession')}
   else{await fork(x.id,y)}
   d.close()
  });
 }
 function savePoint(s,x){
  if(!x)return;
  const d=modal('存档到当前剧情节点',`<input aria-label="存档名称" value="${esc(x.saveName||s.title+' · '+(pages().indexOf(x)+1))}"><div class="row">${btn('keep','保存','','primary')}</div><small>读档时创建独立分支。保存当前剧情、关系和已完成的插图。</small>`);
  listen(d,async k=>{await call(s,'savePoint',{targetId:x.id,name:k==='clear'?'':d.querySelector('input').value.trim()||s.title});d.close()});
 }
 listen(view,async(k,v,b)=>{
  const s=owner(),x=current();error.textContent='';
  if(k==='panels')return panelSettings(s,x);
  if(k==='editions')return showEditions(s,x);
  if(k==='redo')return call(s,s.mode==='story'?'storyRedo':'roleRegenerate',{targetId:x.id,immersive:true,artMode:$('.vnentry select').selectedIndex});
  if(k==='exit'){dlg.close();return}
  if(k==='prev'||k==='next')return advance(k==='prev'?-1:1);
  if(k==='latest')return toEnd();
  if(k==='save')return x?savePoint(s,x):error.textContent='开始对话后即可存档';
  if(k==='load'||k==='log')return history(s,k==='load');
  if(k==='branch')return fork(x.id);
  if(k==='hide'){view.classList.add('peek');return}
  if(k==='step'){prefs.scenes=!prefs.scenes;step=0;apply();return}
  if(k==='gallery'||k==='zoom')return viewer(owner,artFile,k==='gallery');
  if(k==='focusRead'){b.textContent=view.classList.toggle('rvfocus')?'恢复选项':'专注正文';return}
  if(k==='readprefs')return readingSetup(prefs,apply);
  if(k==='stopRetry')return call(s,'cancel',{id:v});
  if(k==='full'){if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();b.textContent=document.fullscreenElement?'窗口':'全屏';return}
  if(k==='retry')return call(s,'retry',{id:v});
  if(k==='draw')return call(s,'book',{do:'draw',ids:[v]});
  if(k==='send'||k==='pick'){
   const text=k==='send'?field.value:last(s).routes?.[v]?.text;
   cursor=undefined;step=0;await send(s,text,true,$('select').selectedIndex);if(k==='send')field.value='';refresh();return
  }
  return choose(s,k,v,true);
 });
 view.addEventListener('click',e=>{if(view.classList.contains('peek')){view.classList.remove('peek');e.stopImmediatePropagation()}},true);
 p.onclick=e=>{if(e.target.dataset.enlarge)viewer(owner,e.target.dataset.enlarge)};
 $('.rvspace').onclick=()=>{if(artFile)viewer(owner,artFile)};
 const key=e=>{
   if(document.querySelector('.vnpopup[open]')||e.target.matches('input,textarea,select')||e.ctrlKey||e.metaKey||e.altKey)return;
   if(e.key==='Escape'&&view.classList.contains('peek')){e.preventDefault();view.classList.remove('peek');return}
   if(e.key.toLowerCase()==='h'){e.preventDefault();view.classList.toggle('peek');return}
   if(!['ArrowLeft','ArrowRight',' '].includes(e.key))return;
   e.preventDefault();
   if(e.key===' '&&p.scrollTop+p.clientHeight<p.scrollHeight-2)p.scrollBy({top:p.clientHeight*.85,behavior:'smooth'});
   else advance(e.key==='ArrowLeft'?-1:1);
 };
 document.addEventListener('keydown',key,true);
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('[data-vn=send]').click()}};
 const wasFull=!!document.fullscreenElement;
 dlg.addEventListener('close',()=>{remember();live=null;document.removeEventListener('keydown',key,true);dlg.classList.remove('vnmode');if(!wasFull&&document.fullscreenElement)document.exitFullscreen()},{once:true});
 live=refresh;apply();
}

export async function showEditions(s,m,kind='text'){
 if(window.studioDesktop?.power)m={...m,...await call(s,'readVersions',{targetId:m.id})};
 const routes=kind==='routes';
 const records=routes?m.routeHistory:m.editions;
 const describe=v=>routes?v.routes.map((r,i)=>(i+1)+' · '+r.text).join('\n'):v.text||[v.title,v.narrative,v.description].filter(Boolean).join('\n');
 const d=modal(routes?'剧情选项版本':'历史版本',`<small>切换时也会保留当前版本。后续段落不会自动重写。</small>
 <div class="card"><strong>当前版本</strong><p class="copytext">${esc(describe(m))}</p></div>
 ${(records||[]).map((r,i)=>`<article class="card stack"><div class="row">${btn('restore','切换到此版',routes?i:r.key,'primary')}<small>${r.at?esc(new Date(r.at).toLocaleString()):'选项组 '+(i+1)}</small></div><p class="copytext">${esc(describe(routes?r:r.fields))}</p></article>`).reverse().join('')||'<small>重新生成后可在这里切换版本。</small>'}`);
 listen(d,async(k,v)=>{if(k!=='restore')return;
   if(routes)await call(s,'routeRestore',{anchor:m.id,index:Number(v)});
   else await call(s,'editionRestore',{targetId:m.id,key:v});
   d.close();
 });
}

export function panelSettings(s,x){
 const a=s.panels||{count:2,every:1,write:true,draw:true,inline:true};
 const check=(key,label)=>`<label class="check"><input type="checkbox" name="${key}" ${a[key]?'checked':''}>${label}</label>`;
 const d=modal(s.mode==='role'?'角色分镜插图':'故事插图',`<div class="stack card">
 ${check('enabled','沉浸阅读时自动拆分镜')}
 <div class="grid2"><label class="field">每段分镜数<input type="number" name="count" min="1" max="12" value="${a.count}"></label><label class="field">配图间隔 · 1 为每段<input type="number" min="1" max="100" name="every" value="${a.every}"></label></div>
 ${check('keyOnly','仅关键剧情、重要事件或转场')}
 ${check('write','自动撰写每幕提示词')}
 ${check('draw','自动提交 ComfyUI 生图')}
 ${check('inline','成图后插入对应自然段')}
 <small>开启后替代整章配图和封面。每幕按当前出图参数生成，可能增加 API 费用和显存占用。仅文字模式会暂停自动配图。</small></div>
 <div class="row">${btn('apply','保存设置','','primary')}${x?.role==='assistant'?btn('now','立即为本段追加分镜'):''}</div>
 <small>立即追加使用以上数量和写词、出图、插入设置，忽略自动开关和频率。</small>`);
 const f=n=>d.querySelector('[name="'+n+'"]');
 const update=()=>{f('draw').disabled=!f('write').checked;if(!f('write').checked)f('draw').checked=false};
 f('write').onchange=update;update();
 listen(d,async k=>{
   if(!['apply','now'].includes(k))return;
   const panels=Object.fromEntries([...d.querySelectorAll('input')].map(i=>[i.name,i.type==='checkbox'?i.checked:i.valueAsNumber]));
   await call(s,'panelSettings',{panels,now:k==='now',targetId:x?.id});d.close();api.toast(k==='now'?'分镜任务已加入队列':'插图设置已保存');
 });
}

function artList(s){
 return jobs(s).filter(j=>j.kind==='image'&&j.files?.length).flatMap(j=>j.files.map(file=>({file,j})));
}
function viewer(owner,initial,grid=false){
 const d=modal('插图画廊','<section class="rvstage"></section><footer class="row"></footer>');
 d.classList.add('rvviewer');
 const stage=d.querySelector('section'),foot=d.querySelector('footer'),msg=d.querySelector('.vnerror');
 let file=initial,zoom=1,dx=0,dy=0,drag,pending,signature;
 const transform=()=>{const img=stage.querySelector('.rvphoto');if(img)img.style.transform='translate('+dx+'px,'+dy+'px) scale('+zoom+')'};
 function scale(v,x=0,y=0){
   const z=Math.max(.2,Math.min(10,v));
   dx=x-(x-dx)*z/zoom;dy=y-(y-dy)*z/zoom;zoom=z;transform();
 }
 function draw(){
   const s=owner(),list=artList(s);
   const task=jobs(s).findLast(j=>j.replacing===file);
   if(task?.status==='done'&&task.files?.length)file=task.files[0];
   if(pending){
     const j=jobs(s).find(t=>t.id===pending);
     if(j&&!running(j)){pending=null;msg.textContent=j.status==='done'?'已替换当前插图':j.error||'已取消，保留原图'}
   }
   if(!list.some(x=>x.file===file))file=list.at(-1)?.file;
   const i=list.findIndex(x=>x.file===file);
   const wait=jobs(s).find(j=>j.replacing===file&&running(j));
   const key=[grid,file,grid?list.map(x=>x.file).join():''].join('|');
   stage.classList.toggle('rvtiles',grid);
   if(key!==signature){
     signature=key;zoom=1;dx=dy=0;
     stage.innerHTML=!list.length?'暂无成图':grid?list.map(({file:f},n)=>`<button data-vn="open" data-id="${esc(f)}"><img loading="lazy" src="/media/${esc(f)}"><small>${n+1}</small></button>`).join(''):`<img class="rvphoto" draggable="false" src="/media/${esc(file)}" alt="插图">`;
   }
   put(foot,!file?'':grid?'<small>'+list.length+' 张 · 点击查看</small>':btn('grid','画廊')+btn('prev','上一张')+(i+1)+' / '+list.length+btn('next','下一张')+btn('less','−')+btn('reset','适应窗口')+btn('more','＋')+(wait?btn('stop',api.get().game?'暂停中 · 取消':'重生中 · 取消',wait.id):btn('replace','重新生图并替换','','primary'))+'<small>滚轮缩放 · 拖动平移 · 双击复位</small>');
 }
 listen(d,async(k,v)=>{
   const s=owner(),list=artList(s),i=list.findIndex(x=>x.file===file);
   if(k==='grid')grid=true;
   if(k==='open'){file=v;grid=false}
   if(k==='prev'||k==='next')file=list[(i+(k==='prev'?-1:1)+list.length)%list.length]?.file;
   if(k==='reset'){dx=dy=0;zoom=1;transform()}
   if(k==='more'||k==='less')scale(zoom*(k==='more'?1.25:.8));
   if(k==='stop')await call(s,'cancel',{id:v});
   if(k==='replace'){msg.textContent='';pending=(await call(s,'replaceIllustration',{id:list[i].j.id,file})).id}
   draw();
 });
 stage.onwheel=e=>{if(grid)return;e.preventDefault();const r=stage.getBoundingClientRect();scale(zoom*(e.deltaY<0?1.15:1/1.15),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)};
 stage.onpointerdown=e=>{if(!grid){drag=[e.clientX-dx,e.clientY-dy];stage.setPointerCapture(e.pointerId)}};
 stage.onpointermove=e=>{if(drag){dx=e.clientX-drag[0];dy=e.clientY-drag[1];transform()}};
 stage.onlostpointercapture=()=>drag=null;
 stage.ondblclick=()=>foot.querySelector('[data-vn=reset]')?.click();
 d.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft')foot.querySelector(e.key==='ArrowRight'?'[data-vn=next]':'[data-vn=prev]')?.click()};
 draw();const t=setInterval(draw,700);d.addEventListener('close',()=>clearInterval(t),{once:true});
}
function readingPrefs(){
 return {size:20,height:48,opacity:84,blur:14,fit:'contain',scenes:false,...JSON.parse(localStorage.getItem('studio-reader')||'{}')};
}
function readingSetup(prefs,apply){
 const d=modal('阅读设置',`<label class="field">画面显示<select><option value="contain">完整显示 · 保留原比例</option><option value="cover">铺满屏幕 · 允许裁边</option></select></label>
 ${[['size','正文字号',14,36,'px'],['height','阅读区高度',28,76,'%'],['opacity','底色不透明度',10,100,'%'],['blur','背景虚化',0,32,'px']].map(([k,label,min,max,unit])=>`<label class="field">${label} <span><output>${prefs[k]}</output>${unit}</span><input type="range" data-key="${k}" min="${min}" max="${max}" value="${prefs[k]}"></label>`).join('')}
 <small>左右方向键切换，空格翻页，H 隐藏界面，Esc 返回。仅手动推进。</small>`);
 d.querySelector('select').value=prefs.fit;
 d.oninput=e=>{const f=e.target;if(f.dataset.key){prefs[f.dataset.key]=+f.value;f.closest('label').querySelector('output').value=f.value}else prefs.fit=f.value;apply()};
}
