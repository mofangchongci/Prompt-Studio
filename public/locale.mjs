import english from './locale-en.mjs';

const native=window.studioDesktop;
let lang=native?.language??localStorage.getItem('studio-language')??'zh-CN';
const han=/[\u3400-\u9fff]/;
const protectedText='textarea,input,pre,code,script,style,[contenteditable],.copytext:not(.guide-copy),.vntext,.vnchoice,.story-narrative,.role-rich,.weight-row label,[translate=no],option:not([value])';
const attrs=['title','placeholder','aria-label','alt'];
const source=new WeakMap();
function translate(value){
  const raw=value.trim();
  if(!han.test(raw)||raw.length>520||/[\\\/][^ ]+\.\w+/.test(raw))return value;
  let out=english[raw];
  if(!out){
    out=raw.replace(/[\u3400-\u9fff]+/g,k=>english[k]?' '+english[k]+' ':k);
    if(out===raw)return value;
    out=out.replace(/[。]/g,'. ').replace(/[、，]/g,', ').replace(/：/g,': ').replace(/？/g,'?').replace(/（/g,' (').replace(/）/g,') ').replace(/ +([.,:?)…])/g,'$1').replace(/\( +/g,'(').replace(/ {2,}/g,' ').trim();
  }
  return value.replace(raw,()=>out);
}
function swap(node,key){
  const value=key?node.getAttribute(key):node.data;
  const record=source.get(node);
  if(!value){if(record)delete record[key];return;}
  const prev=record?.[key];
  const original=prev?.result===value?prev.original:value;
  const result=lang==='en'?translate(original):original;
  if(original!==result){
    if(!record)source.set(node,{});
    source.get(node)[key]={original,result};
  }else if(record)delete record[key];
  if(result!==value){
    if(key)node.setAttribute(key,result);
    else node.data=result;
  }
}
function visit(node){
  if(node.nodeType===3){
    if((source.has(node)||lang==='en'&&han.test(node.data))&&node.parentElement&&!node.parentElement.closest(protectedText))swap(node,'');
  }else if(node.nodeType===1){
    if(node.matches('[data-language]'))node.value=lang;
    if(node.matches('.copytext')&&node.closest('#dialog')?.querySelector('.guide-tabs')&&!node.hasAttribute('data-guide-vision-result')&&!node.closest('[data-guide-install-status]'))node.classList.add('guide-copy');
    if(lang!=='en'&&!source.has(node))return;
    for(const a of attrs)if(node.hasAttribute(a))swap(node,a);
  }
}
function scan(node){
  visit(node);
  if(node.nodeType!==1)return;
  const walk=document.createTreeWalker(node,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
  while(walk.nextNode())visit(walk.currentNode);
}
const observer=new MutationObserver(records=>{
  for(const r of records){
    if(r.type==='childList'){for(const child of r.addedNodes)if(child.isConnected)scan(child)}
    else if(r.target.isConnected)visit(r.target);
  }
});
function apply(){
  observer.disconnect();
  document.documentElement.lang=lang;
  scan(document.body);
  if(lang==='en')observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:attrs,characterData:true});
}
document.addEventListener('change',event=>{
  if(!event.target.matches('[data-language]'))return;
  lang=event.target.value==='en'?'en':'zh-CN';
  localStorage.setItem('studio-language',lang);
  native?.setLanguage?.(lang);
  apply();
});
apply();
export const uiText=value=>lang==='en'?translate(value):value;
