import {ratioSize,scalePatch} from './shared.mjs';
export function quickTools({h,modalForm,action,setScope,toast,get,saved}) {
  let query='',only=false;
  function filter(){
    for(const row of document.querySelectorAll('[data-weight-row]')) row.hidden=(only&&!row.querySelector('[data-lora]').checked)||!row.dataset.name.includes(query.toLowerCase());
  }
  function loras(items,settings,session,target){
    const weights={...session.loraWeights,...target?.loraWeights};
    return `<div class="quick-search"><input type="search" data-filter-lora placeholder="搜索 LoRA" value="${h(query)}"><label class="check"><input type="checkbox" data-only-lora ${only?'checked':''}>仅启用</label></div>
    ${items.map(l=>{
      const active=settings.loras.find(i=>i.id===l.id);
      const v=active?.strength??weights[l.id]??l.strength??1;
      return `<div class="weight-row" data-weight-row="${h(l.id)}" data-name="${h(l.name.toLowerCase())}" data-default="${l.strength??1}">
        <label class="check" title="${h(l.name)}"><input type="checkbox" data-lora="${h(l.id)}" ${active?'checked':''}><span>${h(l.name)}</span></label>
        <input type="number" min="-100" max="100" step="any" aria-label="${h(l.name)} 强度" data-weight value="${v}" title="滚轮微调 · 双击恢复默认">
        <div class="row">${Object.keys(l.params??{}).length?'<span class="pill">自动调参</span>':''}<input type="range" data-weight aria-label="滑动调整强度" min="${Math.min(-2,v)}" max="${Math.max(2,v)}" step=".01" value="${v}" title="双击恢复默认"></div>
      </div>`;
    }).join('')||'<p class="hint">还没有 LoRA。</p>'}`;
  }
  const sync=f=>{
    const row=f.closest('[data-weight-row]');
    if(!row||!f.value||!f.checkValidity()) return;
    for(const input of row.querySelectorAll('[data-weight]')) if(input!==f) input.value=f.value;
  };
  document.addEventListener('input',({target:f})=>{
    if(f.matches('[data-filter-lora]')){query=f.value;filter();}
    if(f.matches('[data-only-lora]')){only=f.checked;filter();}
    if(f.matches('[data-weight]'))sync(f);
  });
  async function save(f){
    const row=f.closest('[data-weight-row]');
    if(!row||!f.isConnected)return;
    if(!f.value||!f.reportValidity()){f.value=f.defaultValue;sync(f);return;}
    sync(f);const value=+f.value;
    if(+f.defaultValue===value)return;
    const old=f.defaultValue;
    f.defaultValue=value;
    if(f===document.activeElement)f.blur();
    try{await setScope({},{weight:{key:row.dataset.weightRow,value}});}catch(e){f.defaultValue=f.value=old;sync(f);toast(e.message);}
  }
  document.addEventListener('change',e=>{if(e.target.matches('[data-weight]'))void save(e.target);});
  document.addEventListener('dblclick',({target:f})=>{
    if(!f.matches('[data-weight]'))return;
    const number=f.closest('[data-weight-row]').querySelector('input[type=number]');
    number.value=f.closest('[data-weight-row]').dataset.default;void save(number);
  });
  document.addEventListener('wheel',e=>{
    const f=e.target;
    if(!f.matches('[data-weight]'))return;
    e.preventDefault();
    f.value=(+f.value-Math.sign(e.deltaY)*(e.shiftKey?.01:.05)).toFixed(2);
    void save(f);
  },{passive:false});
  function ratio(){
    const p=get();
    let m=p.width,n=p.height;while(n)[m,n]=[n,m%n];
    modalForm('自定义画面比例',`<div class="grid2"><label>比例宽<input name="a" type="number" min=".001" step=".001" required value="${p.width/m}"></label><label>比例高<input name="b" type="number" min=".001" step=".001" required value="${p.height/m}"></label>
      <select name="edge"><option value="width">固定宽度</option><option value="height">固定高度</option></select>
      <input name="pixels" type="number" min="8" max="16384" required value="${p.width}"></div>
      <strong data-size-preview></strong><div class="hint">按固定边计算，对齐 8 像素，可能略有取整。应用后锁定宽高比。</div>
      <label class="check"><input type="checkbox" name="save">保存为常用比例</label><div class="row" data-bookmarks></div>`,'应用',async v=>{
        const size=ratioSize(+v.a,+v.b,v.edge,+v.pixels);
        if(v.save)await action({op:'ratioSave',a:+v.a,b:+v.b});
        await setScope({},{paramPatch:{...scalePatch(size,1),lockAspect:true}});
      });
    const form=document.querySelector('#dialog form'),f=form.elements;
    const preview=()=>{
      const text=form.querySelector('[data-size-preview]');
      try{const {width,height}=ratioSize(+f.a.value,+f.b.value,f.edge.value,+f.pixels.value);text.textContent=width+' × '+height+' px';}catch(e){text.textContent=e.message;}
    };
    const buttons=form.querySelector('[data-bookmarks]');
    const draw=()=>buttons.innerHTML=saved().map(({a,b},i)=>`<div class="row"><button type="button" data-pick="${i}">${a}:${b}</button><button type="button" data-remove="${i}" title="移除常用比例">×</button></div>`).join('');
    buttons.onclick=async({target:t})=>{
      const item=saved()[t.dataset.pick??t.dataset.remove];if(!item)return;
      if(t.dataset.remove!=null){await action({op:'ratioSave',...item,remove:true});draw();}
      else {f.a.value=item.a;f.b.value=item.b;preview();}
    };
    form.oninput=e=>{if(e.target===f.edge)f.pixels.value=p[f.edge.value];preview();};draw();preview();
  }
  return {loras,filter,ratio};
}