import {qwenSpeed} from './shared.mjs';
import {tiers,accelerated,paintSettings} from './paint-settings.mjs';
import {regions,cropBox} from './paint-regions.mjs';
const load=async src=>{const img=new Image();img.src=src;await img.decode();return img;};
function canvas(w,h){
  const el=document.createElement('canvas');el.width=w;el.height=h;return el;
}
function raster(c,w,h){
  const out=canvas(w,h),ctx=out.getContext('2d');
  ctx.fillStyle='black';ctx.fillRect(0,0,w,h);ctx.drawImage(c,0,0,w,h);return out;
}
const encode=(c,type='png')=>c.toDataURL('image/'+type,.9).split(',')[1];
function spread(data,w,h,r){
  if(!r)return;
  const line=new Uint8Array(Math.max(w,h));
  function pass(rows,cols,stride,step){
    for(let y=0;y<rows;y++){
      const start=y*step+3;
      let total=0;
      for(let x=-r;x<cols;x++){
        if(x+r<cols)total+=data[start+(x+r)*stride];
        if(x>r)total-=data[start+(x-r-1)*stride];
        if(x>=0)line[x]=Math.min(255,total);
      }
      for(let x=0;x<cols;x++)data[start+x*stride]=line[x];
    }
  }
  pass(h,w,4,w*4);pass(w,h,w*4,4);
}
export function comparePaint(open,a,b) {
  const modal=open('重绘对比',`<div class="paint-compare"><img src="/media/${a}"><img src="/media/${b}"></div>
    <div class="row">重绘图<input type="range" min="0" max="100" value="50" class="grow" aria-label="对比位置">原图</div>`);
  const img=modal.querySelector('img:last-child');
  modal.oninput=e=>{img.style.clipPath='inset(0 '+(100-e.target.value)+'% 0 0)';};
}
export async function paintEditor({open,h,action,catalog,owner,job,file,target,profile}){
  const image=await load('/media/'+file),width=image.naturalWidth,height=image.naturalHeight;
  const ratio=Math.min(1,2048/Math.max(width,height)),w=Math.round(width*ratio),ht=Math.round(height*ratio);
  const origin=await action({op:'paintOrigin',id:job.id,sid:owner,targetId:job.targetId,file});
  const useOriginal=!!origin.loras.length;
  const loras=useOriginal?origin.loras:job.settings?.loras??[];
  const local=file.endsWith('.png')&&width*height<=16777216;
  const cfg=origin.preferences;
  let tier=cfg.tier;
  const denoiseByMode={...cfg.denoiseByMode};
  const sampleKeys=['steps','cfg','seed','sampler','scheduler'];
  const selector=(label,k)=>`<label>${label}<select data-sample="${k}">${[...new Set([cfg[k],origin.sampling[k],...(catalog?.profiles?.[profile.id]?.sampling?.[k]??catalog?.sampling?.[k]??[])])].filter(Boolean).map(v=>`<option value="${h(v)}">${h(v)}</option>`).join('')}</select></label>`;
  let draftZones=[],zoneKey='';
  const history=(target.paintHistory??[]).filter(i=>i.source===file||i.source===job.paintSource);
  const range=(label,id,min,max,value,step=1)=>`<label class="paint-range">${label}<input data-key="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"><output>${value}</output></label>`;
  const modal=open('局部重绘 · '+width+' × '+height,`<div class="paint-layout">
    <div class="paint-left"><div class="row paint-buttons">${[['draw','画笔'],['erase','橡皮擦'],['pan','移动'],['sam','智能选区'],['undo','撤销'],['redo','重做'],['invert','反选'],['clear','清空'],['fit','复位']].map(([k,label])=>`<button type="button" class="small" data-tool="${k}">${label}</button>`).join('')}</div>
    <div class="paint-viewport"><div class="paint-layer"><img draggable="false" src="/media/${file}"><canvas width="${w}" height="${ht}"></canvas></div><div class="brush-cursor" hidden></div></div>
    <div class="tiny">红色为修改区域 · 滚轮缩放 · 右键或中键拖动 · Ctrl+Z 撤销</div>
    <div class="row"><select class="grow" aria-label="遮罩历史" data-history></select><button data-tool="save">保存遮罩</button></div></div>
    <div class="stack paint-right">
      <strong>${h(profile.name)}</strong><span class="tiny">${h(profile.paintInfo?.name||profile.paintInfo?.label||'原图工作流')} · 独立采样</span>
      <div class="row">${[['fast','快速'],['balanced','均衡'],['fine','精细']].map(([key,name])=>`<button type="button" data-tier="${key}" class="small">${name}</button>`).join('')}</div>
      <label>重绘加速 LoRA<select data-turbo><option value="">关闭</option>${origin.library.map(l=>`<option value="${h(l.file)}">${h(l.name||l.file)}</option>`).join('')}</select></label>
      <small data-schedule></small><small data-summary></small>
      ${local?`<label class="check"><input type="checkbox" data-hd checked>局部高清重绘</label>
      <div class="stack" data-hd-settings>
        <label>局部采样像素预算（方图边长）<select data-resolution>${[640,896,1024,1280,1536].map(n=>`<option ${n===896?'selected':''}>${n}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" data-split checked>分离选区独立重绘</label>
        <label class="check"><input type="checkbox" data-match checked>匹配原图色调</label>
        <label class="check"><input type="checkbox" data-clean checked>抑制细碎杂纹</label>
        <small>长图按比例分配像素，独立处理最多 6 区，逐区调用 AI 和采样。相邻区域可关闭分区一起处理。</small>
        <button type="button" data-tool="zones">查看分区与采样尺寸</button>
        <div class="tiny" data-zones></div>
      </div>`:'<small>当前使用整图重绘，高清分区支持 1600 万像素以内的 PNG。</small>'}
      <details open><summary>独立采样参数</summary><div class="stack">
        <label>步数<input type="number" min="1" max="10000" data-sample="steps" value="${Number(cfg.steps)||28}"></label>
        <label>CFG<input type="number" min="0" max="100" step=".1" data-sample="cfg" value="${Number(cfg.cfg??4)}"></label>
        ${selector('采样器','sampler')}${selector('调度器','scheduler')}
        <label>种子（-1 随机）<input type="number" min="-1" max="9007199254740991" data-sample="seed" value="${cfg.seed}"></label>
        <button type="button" data-copy-sampling>一键继承原图采样参数</button>
        <small data-pref-state>按模型档案自动保存，独立于普通生图。</small>
      </div></details>
      <label>重绘目的<select data-purpose><option value="auto">自动判断</option><option value="remove">智能消除</option><option value="replace">局部替换</option><option value="add">添加物体</option><option value="repair">细节修复</option><option value="free">自由重绘</option></select></label>
      <small data-strategy></small>
      ${range('画笔大小','size',1,Math.max(250,Math.round(width/4)),Math.min(80,Math.round(width/12)||1))}
      ${range('遮罩透明度','opacity',.05,1,.48,.01)}
      ${range('扩张 px','expand',0,64,0)}
      ${range('羽化 px','blur',0,64,3)}
      ${range('重绘幅度','denoise',.01,1,.65,.01)}
      <label class="field">修改要求<textarea rows="3" data-edit placeholder="涂抹要修改的区域，再描述希望出现的细节"></textarea></label>
      <label class="check"><input type="checkbox" data-vision checked>写词时发送全图、遮罩、定位图和高清局部给识图 API</label>
      ${useOriginal&&job.paintSource?'<small>已追溯至初始图片的 LoRA。加速项由独立面板控制。</small>':''}
      <details ${loras.some(l=>!accelerated(l))?'':'hidden'}><summary>本次 LoRA · <span data-count></span></summary>
      ${loras.map((l,i)=>accelerated(l)?'':`<label class="check"><input data-keep-lora="${i}" type="checkbox" checked>${h(l.name||l.file)} × ${h(String(l.strength??1))}</label>`).join('')}
      <label class="check"><input type="checkbox" data-triggers checked>追加所选 LoRA 触发词</label></details>
      <label class="check"><input type="checkbox" data-auto-write checked>有修改要求时，提交前自动写词</label>
      <button data-tool="write">AI 编写重绘提示词</button>
      <label class="field" data-zone-select hidden>编辑分区提示词<select data-zone></select></label>
      <label class="field">正向提示词<textarea rows="5" data-pos>${h(job.prompt?.rawPositive??job.prompt?.positive)}</textarea></label>
      <label class="field">负向提示词<textarea rows="3" data-neg>${h(job.prompt?.negative)}</textarea></label>
      <p class="hint">开始后原图和遮罩会发送到已连接的 ComfyUI，结果另存为新图。智能选区需要 Impact Pack 与 SAM。</p>
    </div>
    <div class="row paint-footer"><span class="grow tiny" data-notice>画笔已就绪</span><button class="primary" data-tool="submit">开始局部重绘</button></div>
  </div>`);
  const root=modal.querySelector('.paint-layout'),q=s=>root.querySelector(s);
  const vp=q('.paint-viewport'),layer=q('.paint-layer'),cursor=q('.brush-cursor'),visible=q('canvas'),v=visible.getContext('2d');
  const raw=canvas(w,ht),ctx=raw.getContext('2d',{willReadFrequently:true});
  const key=k=>q('[data-key="'+k+'"]'),val=k=>Number(key(k).value);
  const notice=text=>q('[data-notice]').textContent=text;
  const payload={sid:owner,targetId:job.targetId,id:job.id,file,width,height};
  let mode='draw',scale=1,x=0,y=0,drag,locked=false;
  const undo=[],redo=[];
  function layout(){
    const k=Math.min(vp.clientWidth/width,vp.clientHeight/height)*scale;
    layer.style.width=width*k+'px';layer.style.height=height*k+'px';
    layer.style.transform=`translate(-50%,-50%) translate(${x}px,${y}px)`;
  }
  const observer=new ResizeObserver(layout);observer.observe(vp);
  modal.addEventListener('close',()=>observer.disconnect(),{once:true});
  function menu(){
    q('[data-history]').innerHTML='<option value="">遮罩历史 · '+history.length+' 份</option>'+history.map((r,i)=>`<option value="${i}">${r.source===file?'本图':'原图'} · ${new Date(r.at).toLocaleString()}</option>`).join('');
  }
  function select(t){
    mode=t;
    for(const btn of root.querySelectorAll('[data-tool]'))btn.classList.toggle('paint-on',btn.dataset.tool===t);
    vp.style.cursor=t==='pan'?'grab':'crosshair';cursor.hidden=true;
    if(t==='sam')notice('点击要选中的物体，自动添加到现有遮罩。需要加载 SAM。');
  }
  function paint(){
    if(!drag){clearTimeout(timer);timer=setTimeout(()=>{if(root.isConnected&&modal.open)cost();},180);}
    let view=raw;
    if(!drag&&(val('expand')||val('blur'))){
      try{view=finalMask().out;}catch{}
    }
    v.clearRect(0,0,w,ht);v.drawImage(view,0,0);
    v.globalCompositeOperation='source-in';v.fillStyle='#ff3959';v.fillRect(0,0,w,ht);
    v.globalCompositeOperation='source-over';visible.style.opacity=val('opacity');
  }
  function finalMask(){
    const out=canvas(w,ht),c=out.getContext('2d');
    const pixels=ctx.getImageData(0,0,w,ht),d=pixels.data;
    spread(d,w,ht,Math.round(val('expand')*ratio));
    let l=w,r=-1,t=ht,b=-1;
    for(let i=3;i<d.length;i+=4)if(d[i]){
      const px=(i>>2)%w,py=Math.floor((i>>2)/w);
      l=Math.min(l,px);r=Math.max(r,px);t=Math.min(t,py);b=Math.max(b,py);
      d[i-3]=d[i-2]=d[i-1]=255;
    }
    if(r<0)throw Error('请先画出遮罩');
    c.putImageData(pixels,0,0);
    const blur=Math.min(val('blur')*ratio,Math.min(r-l+1,b-t+1)/4);
    if(blur){const temp=canvas(w,ht);temp.getContext('2d').drawImage(out,0,0);c.clearRect(0,0,w,ht);c.filter='blur('+blur+'px)';c.drawImage(temp,0,0);}
    const region=[l/w,t/ht,(r+1)/w,(b+1)/ht].map(x=>Math.round(x*100)+'%').join('，');
    return {out,box:[l,t,r+1,b+1],region:'左、上、右、下边界分别为 '+region};
  }
  function references(out,[l,t,r,b]){
    const marked=raster(image,w,ht),m=marked.getContext('2d'),red=canvas(w,ht),c=red.getContext('2d');
    c.drawImage(out,0,0);c.globalCompositeOperation='source-in';c.fillStyle='#ff2045';c.fillRect(0,0,w,ht);
    m.globalAlpha=.58;m.drawImage(red,0,0);
    const pad=Math.max(36,Math.max(r-l,b-t)*.32);
    const x=Math.max(0,l-pad)*width/w,y=Math.max(0,t-pad)*height/ht;
    const sw=Math.min(w,r+pad)*width/w-x,sh=Math.min(ht,b+pad)*height/ht-y;
    const factor=Math.min(4,1536/Math.max(sw,sh));
    const crop=canvas(Math.max(1,Math.round(sw*factor)),Math.max(1,Math.round(sh*factor)));
    crop.getContext('2d').drawImage(image,x,y,sw,sh,0,0,crop.width,crop.height);
    return [{name:'完整画面.jpg',data:encode(raster(image,w,ht),'jpeg')},{name:'白色选区.png',data:encode(raster(out,w,ht))},
      {name:'红色定位.jpg',data:encode(marked,'jpeg')},{name:'选区与邻域.jpg',data:encode(crop,'jpeg')}];
  }
  const purposes={
    remove:['智能消除',1,12,6,'清空旧内容，补齐背景。请覆盖物体和阴影。'],
    replace:['局部替换',.9,8,5,'清空选区，描述新对象。'],
    add:['添加物体',.85,4,4,'保留周围环境，画出新增内容。'],
    repair:['细节修复',.45,4,3,'保留原有结构，修正局部瑕疵。'],
    free:['自由重绘',.65,0,3,'按当前幅度修改选区。']
  };
  const choices=[...root.querySelectorAll('[data-keep-lora]')];
  function options(){
    const sampling={...cfg,denoiseByMode:{...denoiseByMode},tier,turbo:q('[data-turbo]').value};
    if(local)Object.assign(sampling,{size:+q('[data-resolution]').value,...Object.fromEntries(['split','hd','match','clean'].map(k=>[k,q('[data-'+k+']').checked]))});
    for(const el of root.querySelectorAll('[data-sample]'))sampling[el.dataset.sample]=el.type==='number'?(el.value===''?NaN:Number(el.value)):el.value;
    return {sampling,useOriginal,paintMode:purpose,keepLoras:choices.filter(x=>x.checked).map(x=>+x.dataset.keepLora),attachTriggers:q('[data-triggers]').checked};
  }
  let purpose='',written='',manual=false,changedMask=0;
  const adjusted=new Set();
  function strategy(force=false){
    const text=q('[data-edit]').value.trim(),selection=q('[data-purpose]').value;
    const next=selection!=='auto'?selection:/换成|替换|改成|换为|改为|replace/i.test(text)?'replace':
      /删除|消除|去掉|移除|删掉|擦除|清除|抹掉|拿掉|去除|删去|擦掉|抹去|消失|remove|erase|delete/i.test(text)?'remove':
      /增加|添加|加上|画上|新增|\badd\b/i.test(text)?'add':/修复|修正|修好|修手|修脸|repair|fix/i.test(text)?'repair':'free';
    if(force||next!==purpose){
      purpose=next;
      const [title,denoise,expand,blur,tip]=purposes[next];
      q('[data-strategy]').textContent=title+' · '+tip;
      for(const [k,value] of Object.entries({denoise:denoiseByMode[next]??denoise,expand,blur})){
        if(!force&&adjusted.has(k))continue;
        key(k).value=value;key(k).nextElementSibling.textContent=value;
      }
      for(const el of choices)if(!el.dataset.manual){
        const l=loras[+el.dataset.keepLora];
        el.checked=next!=='remove'||!!l.params?.steps||/turbo|加速/i.test(l.name||l.file);
      }
      if(!q('[data-triggers]').dataset.manual)q('[data-triggers]').checked=!['remove','replace'].includes(next);
    }
    paint();
    q('[data-count]').textContent=options().keepLoras.length+' / '+choices.length+' 已选';
  }
  q('[data-purpose]').onchange=()=>{adjusted.clear();strategy(true);};
  q('[data-edit]').oninput=()=>strategy();
  for(const el of [...choices,q('[data-triggers]')])el.onchange=()=>{el.dataset.manual='1';strategy();};
  for(const el of [q('[data-pos]'),q('[data-neg]')])el.oninput=()=>{manual=true;q('[data-auto-write]').checked=false;notice('已切换手动提示词，提交时不会自动覆盖');};
  const turbo=q('[data-turbo]'),sample=k=>q('[data-sample="'+k+'"]');
  const prefStatus=q('[data-pref-state]');
  turbo.value=cfg.turbo;
  function fill(p){
    const speed=qwenSpeed(turbo.value);
    for(const k of sampleKeys){
      const field=sample(k),val=speed?.params[k]??p[k];
      field.disabled=!!speed&&k!=='seed';
      if(val!=null){
        if(field.tagName==='SELECT'&&![...field.options].some(o=>o.value===val))field.add(new Option(val,val));
        field.value=val;
      }
    }
    q('[data-schedule]').textContent=speed?'使用 '+speed.name+' 专用时间表，低降噪时仅运行末段。':'';
    if(local){
      if(p.size)q('[data-resolution]').value=p.size;
      for(const k of ['split','hd','match','clean'])if(typeof p[k]==='boolean')q('[data-'+k+']').checked=p[k];
      q('[data-hd-settings]').hidden=!q('[data-hd]').checked;
    }
  }
  fill(cfg);
  let saves=Promise.resolve(),timer;
  function cost(){
    const p=options().sampling;
    const speed=qwenSpeed(p.turbo);
    if(speed)p.steps=Math.max(1,Math.round(speed.params.steps*Number(q('[data-key="denoise"]')?.value||1)));
    for(const btn of root.querySelectorAll('[data-tier]'))btn.classList.toggle('primary',tier===btn.dataset.tier);
    let count=1,pixels=width*height;
    if(local&&p.hd){
      try{
        const {out}=finalMask();
        const parts=regions(out.getContext('2d').getImageData(0,0,w,ht).data,w,ht,p.split,3);
        count=parts.length;
        pixels=parts.reduce((sum,g)=>{
          const box=cropBox({l:g.l/ratio,t:g.t/ratio,r:g.r/ratio,b:g.b/ratio},width,height,p.size);
          return sum+box.rw*box.rh;
        },0);
      }catch{count=0;}
    }
    const rates=origin.rates.filter(r=>r.turbo===!!p.turbo&&r.cost>0).map(r=>r.cost).sort((a,b)=>a-b);
    const seconds=Math.round((rates[Math.floor(rates.length/2)]||0)*pixels/1e6*p.steps);
    q('[data-summary]').textContent=(tier==='custom'?'自定义 · ':'')+p.steps+' 步 · CFG '+p.cfg+(count?' · 预计 '+count+' 次采样，共 '+count*p.steps+' 步'+(seconds?' · 历史粗估 '+seconds+' 秒（含排队，不含写词）':''):' · 涂抹后估算采样量');
  }
  function persist(){
    cost();
    let preferences;
    try{preferences=paintSettings(options().sampling,origin.library);}catch(e){prefStatus.textContent=e.message;return;}
    prefStatus.textContent='保存中…';
    saves=saves.then(()=>action({op:'paintPreferences',pid:origin.profileId,preferences}))
      .then(()=>prefStatus.textContent='已保存到当前档案的独立重绘设置')
      .catch(e=>prefStatus.textContent='未保存 · '+e.message);
  }
  for(const btn of root.querySelectorAll('[data-tier]')){
    btn.disabled=btn.dataset.tier==='fast'&&!origin.library.length;
    if(btn.disabled)btn.title='当前档案没有加速 LoRA';
    btn.onclick=()=>{
      tier=btn.dataset.tier;
      turbo.value=tier==='fast'?(turbo.value||origin.library[0].file):'';
      fill({...tiers[tier],...profile.workflow?.qwen?{cfg:1,steps:({fast:12,balanced:20,fine:28})[tier]}:{},hd:true});
      persist();
    };
  }
  turbo.onchange=()=>{
    const l=origin.library.find(l=>l.file===turbo.value);
    tier='custom';
    fill(l?{steps:l.params?.steps??8,cfg:l.params?.cfg??1.5}:{steps:20,cfg:profile.workflow?.qwen?1:4});
    persist();
  };
  q('[data-copy-sampling]').onclick=()=>{
    tier='custom';
    turbo.value=origin.library.find(l=>job.settings?.loras?.some(v=>v.file===l.file))?.file||'';
    fill(Object.fromEntries(sampleKeys.map(k=>[k,origin.sampling[k]])));
    persist();
  };
  root.addEventListener('change',e=>{
    if(e.target.dataset.key==='denoise'){denoiseByMode[purpose]=val('denoise');persist();return;}
    if(!e.target.matches('[data-sample],[data-hd],[data-split],[data-match],[data-clean],[data-resolution]'))return;
    if(e.target.matches('[data-sample],[data-split],[data-resolution],[data-hd]'))tier='custom';
    persist();
  });
  if(!origin.library.length)turbo.options[0].textContent='当前档案没有加速 LoRA';
  if(local)q('[data-hd]').onchange=()=>q('[data-hd-settings]').hidden=!q('[data-hd]').checked;
  function readDraft(){return {positive:q('[data-pos]').value,negative:q('[data-neg]').value};}
  let activeZone=0;
  function showZone(i){
    activeZone=i;
    q('[data-pos]').value=draftZones[i].positive;
    q('[data-neg]').value=draftZones[i].negative;
  }
  q('[data-zone]').onchange=e=>{draftZones[activeZone]=readDraft();showZone(+e.target.value);};
  strategy();
  function remember(){changedMask++;undo.push(raw.toDataURL());if(undo.length>24)undo.shift();redo.length=0;}
  async function restore(from,to){
    if(!from.length)return;
    to.push(raw.toDataURL());
    changedMask++;const img=await load(from.pop());ctx.clearRect(0,0,w,ht);ctx.drawImage(img,0,0);paint();
  }
  async function readMask(src,append=false){
    const img=await load(src),temp=raster(img,w,ht),c=temp.getContext('2d'),px=c.getImageData(0,0,w,ht);
    for(let i=0;i<px.data.length;i+=4)px.data[i+3]=px.data[i];
    c.putImageData(px,0,0);
    remember();if(!append)ctx.clearRect(0,0,w,ht);
    ctx.drawImage(temp,0,0);paint();
  }
  function at(e){
    const box=layer.getBoundingClientRect();
    return [(e.clientX-box.left)*w/box.width,(e.clientY-box.top)*ht/box.height];
  }
  async function run(fn){
    if(locked)return;
    locked=true;root.inert=true;root.setAttribute('aria-busy','true');
    try{await fn();}catch(e){notice(e.message);}finally{locked=false;root.inert=false;root.removeAttribute('aria-busy');}
  }
  function stroke(pos){
    ctx.globalCompositeOperation=mode==='erase'?'destination-out':'source-over';
    ctx.lineCap='round';ctx.lineWidth=Math.max(1,val('size')*ratio);ctx.strokeStyle='white';
    ctx.beginPath();ctx.moveTo(...drag.pos);ctx.lineTo(pos[0]+.001,pos[1]);ctx.stroke();drag.pos=pos;
    ctx.globalCompositeOperation='source-over';paint();
  }
  vp.oncontextmenu=e=>e.preventDefault();
  vp.onwheel=e=>{
    e.preventDefault();
    const k=scale;scale=Math.max(.4,Math.min(16,k*(e.deltaY>0?.85:1/.85)));
    const r=vp.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2;
    x=dx-(dx-x)*scale/k;y=dy-(dy-y)*scale/k;layout();
  };
  vp.onpointerdown=e=>{
    if(locked||drag)return;
    const pos=at(e),pan=e.button!==0||mode==='pan';
    if(!pan&&(pos[0]<0||pos[1]<0||pos[0]>=w||pos[1]>=ht))return;
    if(!pan&&mode==='sam')return run(async()=>{
      notice('SAM 正在分析选区…');
      const result=await action({...payload,op:'paintSAM',point:pos.map(n=>Math.floor(n/ratio))});
      await readMask('data:image/png;base64,'+result.mask,true);notice('已添加选区，可用橡皮擦修整');
    });
    vp.setPointerCapture(e.pointerId);drag={pos,pan};
    if(!pan){remember();stroke(pos);}
  };
  vp.onpointermove=e=>{
    const r=vp.getBoundingClientRect();
    cursor.hidden=!['draw','erase'].includes(mode);
    cursor.style.width=cursor.style.height=val('size')*layer.getBoundingClientRect().width/width+'px';
    cursor.style.left=e.clientX-r.left+'px';cursor.style.top=e.clientY-r.top+'px';
    if(!drag)return;
    if(drag.pan){x+=e.movementX;y+=e.movementY;layout();}else stroke(at(e));
  };
  vp.onpointerleave=()=>cursor.hidden=true;
  vp.onlostpointercapture=vp.onpointercancel=vp.onpointerup=()=>{if(drag){drag=null;paint();}};
  root.oninput=e=>{
    if(!e.target.dataset.key)return;
    adjusted.add(e.target.dataset.key);
    e.target.nextElementSibling.textContent=e.target.value;
    paint();
  };
  q('[data-history]').onchange=e=>run(async()=>{
    const item=history[e.target.value];if(!item)return;
    await readMask('/reference/'+item.referenceImages[0].file);
    if(purposes[item.mode]){q('[data-purpose]').value=item.mode;strategy(true);}
    for(const k of ['expand','blur','denoise'])adjusted.add(k);
    for(const [k,value] of Object.entries({denoise:item.denoise,expand:0,blur:0})){key(k).value=value;key(k).nextElementSibling.textContent=value;}
    paint();notice('已恢复处理后的遮罩与重绘幅度');
  });
  async function tool(t){
    if(['draw','erase','pan','sam'].includes(t))return select(t);
    if(t==='undo')return restore(undo,redo);
    if(t==='redo')return restore(redo,undo);
    if(t==='fit'){scale=1;x=y=0;return layout();}
    if(t==='clear'||t==='invert'){
      remember();
      if(t==='clear')ctx.clearRect(0,0,w,ht);
      else{ctx.globalCompositeOperation='xor';ctx.fillStyle='white';ctx.fillRect(0,0,w,ht);ctx.globalCompositeOperation='source-over';}
      return paint();
    }
    if(t!=='save')paintSettings(options().sampling,origin.library);
    await saves;
    if(!modal.open||!root.isConnected)return;
    const {out,region,box}=finalMask();
    const hd=!!q('[data-hd]')?.checked;
    const maskCanvas=raster(out,width,height);
    const split=hd&&q('[data-split]').checked,size=hd?+q('[data-resolution]').value:896;
    const zones=hd?regions(maskCanvas.getContext('2d').getImageData(0,0,width,height).data,width,height,split):[null];
    const keyNow=JSON.stringify([hd,split,changedMask,val('expand'),val('blur')]);
    const labels=zones.map((g,i)=>{
      if(!g)return '全图';
      const b=cropBox(g,width,height,size);
      return '区域 '+(i+1)+' · 左 '+Math.round(g.l/width*100)+'% 上 '+Math.round(g.t/height*100)+'% · '+b.rw+' × '+b.rh;
    });
    if(hd)q('[data-zones]').textContent=labels.join(' ｜ ');
    if(t==='zones'){notice('已识别 '+zones.length+' 个采样区域');return;}
    if(draftZones.length)draftZones[activeZone]=readDraft();
    const edit=q('[data-edit]').value.trim()||(purpose==='remove'?'清除选区内的对象，补全周围背景':'');
    const vision=q('[data-vision]').checked;
    const signature=JSON.stringify([edit,keyNow,options(),vision]);
    if(t==='write'||(t==='submit'&&edit&&q('[data-auto-write]').checked&&written!==signature)){
      if(!edit)throw Error('请填写修改要求');
      const replies=[];
      for(const [i,g] of zones.entries()){
        let area=out,bounds=box;
        if(g&&zones.length>1){
          bounds=[Math.floor(g.l*w/width),Math.floor(g.t*ht/height),Math.ceil(g.r*w/width),Math.ceil(g.b*ht/height)];
          area=canvas(w,ht);
          const part=area.getContext('2d').createImageData(w,ht),d=part.data;
          const full=out.getContext('2d').getImageData(0,0,w,ht).data;
          for(let y=bounds[1];y<bounds[3];y++)for(let x=bounds[0];x<bounds[2];x++){
            const k=4*(x+y*w);
            if(g.owns(Math.floor(x*width/w),Math.floor(y*height/ht))){d[k]=d[k+1]=d[k+2]=255;d[k+3]=full[k+3];}
          }
          area.getContext('2d').putImageData(part,0,0);
        }
        const images=vision?references(area,bounds):[];
        const location=g?labels[i]+'，右 '+Math.round(g.r*100/width)+'%，下 '+Math.round(g.b*100/height)+'%，只处理这里。':region;
        notice('AI 正在分析并写词 · '+(i+1)+' / '+zones.length);
        try {replies.push(await action({...payload,...options(),op:'paintPrompt',images,edit,region:location}));}
        catch(e){throw Error(e.message+(images.length?' · 如果识图不可用，可取消勾选识图后重试。':''));}
        if(!root.isConnected||!modal.open)return;
      }
      draftZones=replies;zoneKey=keyNow;
      q('[data-zone-select]').hidden=zones.length===1;
      q('[data-zone]').replaceChildren(...labels.map((label,i)=>new Option(label,i)));
      showZone(0);
      written=signature;manual=false;
      if(t==='write'){notice('已生成局部提示词，可编辑后再提交');return;}
    }
    if(t==='submit'&&!manual&&written!==signature&&!q('[data-auto-write]').checked&&edit){
      if(!confirm('自动写词已关闭，修改要求尚未应用。确定仅用当前正负提示词重绘？'))return;
    }
    if(t==='submit'&&!edit&&['replace','add'].includes(purpose)&&!manual&&!written)throw Error('请先描述希望出现的新内容，或直接编辑提示词');
    if(t==='save'||t==='submit'){
      if(t==='submit'&&draftZones.length>1&&keyNow!==zoneKey){
        if(!confirm('选区已变化。将统一使用当前显示的提示词，是否继续？'))return;
      }
      const regional=hd?{split,size,match:q('[data-match]').checked,clean:q('[data-clean]').checked,prompts:keyNow===zoneKey?draftZones:[]}:null;
      const mask=encode(maskCanvas);
      notice('正在保存遮罩…');
      const result=await action({...payload,...options(),op:t==='save'?'paintMask':'paintRender',regional,mask,denoise:val('denoise'),...(regional?.prompts[0]??readDraft())});
      history.unshift(result.history);menu();notice('已保存遮罩');
      if(t==='submit'&&root.isConnected)modal.close();
    }
  }
  root.onclick=e=>{if(e.target.dataset.tool)void run(()=>tool(e.target.dataset.tool));};
  modal.onkeydown=e=>{if(e.ctrlKey&&['z','y'].includes(e.key)&&!e.target.matches('input,textarea')){
    e.preventDefault();void run(()=>tool(e.key==='y'||e.shiftKey?'redo':'undo'));
  }};
  menu();select('draw');layout();paint();cost();
}