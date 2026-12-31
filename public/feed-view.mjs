// Stable message, task and media identities keep decoded originals and open controls in place.
const identity=n=>n.nodeType!==1?'':n.id||n.dataset.mediaKey||n.dataset.taskId||n.dataset.detail||
  (n.matches('img')?n.dataset.fullSrc||n.getAttribute('src'):n.dataset.cmd?n.dataset.cmd+'|'+(n.dataset.value||''):'');
function sync(parent,next){
 const keyed=new Map();
 for(const child of parent.children){const key=identity(child);if(key)keyed.set(child.tagName+'|'+key,child)}
 let cur=parent.firstChild;
 for(const fresh of [...next.childNodes]){
   const key=identity(fresh);
   const old=key?keyed.get(fresh.tagName+'|'+key):cur&&!identity(cur)&&cur.nodeName===fresh.nodeName?cur:null;
   if(!old||old.parentNode!==parent){parent.insertBefore(fresh,cur);continue}
   if(old!==cur)parent.insertBefore(old,cur);
   cur=old.nextSibling;
   if(old.nodeType!==1){if(old.nodeValue!==fresh.nodeValue)old.nodeValue=fresh.nodeValue;continue}
   if(old.isEqualNode(fresh)||old.matches('img, [data-task-id]'))continue;
   if(old.classList.contains('message-avatar'))delete old.dataset.skinReady;
   for(const a of [...old.attributes]){
     if(!fresh.hasAttribute(a.name)&&!(a.name==='open'&&old.tagName==='DETAILS')&&!a.name.startsWith('data-skin-'))old.removeAttribute(a.name);
   }
   for(const a of fresh.attributes)if(old.getAttribute(a.name)!==a.value)old.setAttribute(a.name,a.value);
   if(old.matches('input[type=checkbox]'))old.checked=fresh.checked;
   sync(old,fresh);
 }
 while(cur){const next=cur.nextSibling;cur.remove();cur=next}
}
export function patchFeed(el,html){
 const t=document.createElement('template');t.innerHTML=html;
 sync(el,t.content);
}
const rendered=new WeakMap();
export function updateTasks(feed,rows,format){
 const index=new Map(rows.map(j=>[j.id,j]));
 for(const slot of feed.querySelectorAll('[data-task-id]')){
   const job=index.get(slot.dataset.taskId);
   if(!job)continue;
   const html=format(job);
   if(rendered.get(slot)!==html){patchFeed(slot,html);rendered.set(slot,html)}
 }
}
export function readingAnchor(feed){
 const box=feed.getBoundingClientRect(),x=box.left+box.width*.53;
 const y=Math.max(0,document.querySelector('#topbar').getBoundingClientRect().bottom);
 let node;
 for(let i=y+12;i<innerHeight*.76;i+=32){
   const candidate=document.elementFromPoint(x,i);
   if(!candidate||!feed.contains(candidate)||candidate.closest('.picture-bar,.task'))continue;
   node=candidate.closest('.picture-thumb,.copytext,.attachment,.chapter-art,article');
   if(node)break;
 }
 if(!node)return;
 const top=node.getBoundingClientRect().top;
 return ()=>{
   if(!node.isConnected)return;
   const delta=node.getBoundingClientRect().top-top;
   if(Math.abs(delta)>1)window.scrollBy(0,delta);
 };
}
export function imageSize(job){
 const p=job?.used??job?.settings?.params;
 return p?.width>0&&p?.height>0?'width="'+Number(p.width)+'" height="'+Number(p.height)+'"':'';
}
