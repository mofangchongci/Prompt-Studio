export const modes = {
  single: {label:'单图创作', icon:'◇', help:'把画面构想写成提示词，也可以直接生成图片。', placeholder:'描述你想看到的画面，或贴一段提示词让 AI 改写…'},
  story: {label:'故事续写', icon:'▤', help:'先写开头，再逐段续写。想配图时，在任意一段下方点「拆分镜」。', placeholder:'输入故事灵感、已有原文，或告诉 AI 下一段怎么写…'},
  role: {label:'角色对话', icon:'◉', help:'导入角色卡开始聊天，把对话里的画面自动生成并嵌入消息。', placeholder:'输入台词或描述你的动作…'}
};

export function storyPromptNeedsUpdate(scene) {
  return (scene.visualRevision??0)!==(scene.promptRevision??0);
}

export const fields = {
  width:{label:'宽度', kind:'number', min:8, max:16384, step:8},
  height:{label:'高度', kind:'number', min:8, max:16384, step:8},
  steps:{label:'采样步数', kind:'number', min:1, max:10000, step:1},
  cfg:{label:'CFG', kind:'number', min:0, max:100, step:0.1},
  sampler:{label:'采样器', kind:'string'},
  scheduler:{label:'调度器', kind:'string'},
  seed:{label:'种子', kind:'number', min:-1, max:Number.MAX_SAFE_INTEGER, step:1},
  batch:{label:'出图张数', kind:'number', min:1, max:64, step:1},
  denoise:{label:'降噪强度', kind:'number', min:0, max:1, step:0.01},
  controlStrength:{label:'ControlNet 强度', kind:'number', min:0, max:10, step:0.05},
  positive:{label:'正向提示词', kind:'string'},
  negative:{label:'负向提示词', kind:'string'},
  controlImage:{label:'ControlNet 参考图', kind:'string'}
};

export const parameterFields = Object.keys(fields).slice(0, 10);
export const defaultParams = {
  width:832, height:1216, steps:28, cfg:5, sampler:'euler', scheduler:'normal',
  seed:-1, batch:1, denoise:1, controlStrength:1
};
export const visuals = {off:'关闭', pose:'姿态', edge:'轮廓', depth:'深度', other:'其他'};

export const ratios=[['2:3',832,1248],['3:2',1248,832],['16:9',1280,720],['4:3',1152,864]];
export const factors=[1,1.25,1.5,2,3,4];
export function scaledSize(w,h,scale) {
  // Snap both sides to a common eight-pixel grid, preserving the exact aspect.
  let a=w,b=h;
  if (![w,h].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||!Number.isFinite(scale)||scale<=0) throw Error('分辨率或倍率无效');
  while (b) [a,b]=[b,a%b];
  const unit=Math.max(8,Math.round(a*scale/8)*8);
  const width=w/a*unit,height=h/a*unit;
  if (Math.max(width,height)>16384) throw Error('尺寸超出 16384 像素，请降低倍率');
  return {width,height};
}
export function scalePatch(p,scale) {
  const baseWidth=p.baseWidth??p.width,baseHeight=p.baseHeight??p.height;
  return {...scaledSize(baseWidth,baseHeight,scale),baseWidth,baseHeight,renderFactor:scale};
}
export function sizePatch(p,key,value) {
  const size=p.lockAspect?scaledSize(p.width,p.height,value/p[key]):{width:p.width,height:p.height,[key]:value};
  return {...size,baseWidth:size.width,baseHeight:size.height,renderFactor:1};
}

export function ratioSize(a,b,edge,pixels) {
  if (![a,b,pixels].every(n=>Number.isFinite(n)&&n>0)||pixels>16384) throw Error('请输入正数，边长不超过 16384');
  const x=Math.round(a*1000),y=Math.round(b*1000);
  if (!x||!y||!Number.isSafeInteger(x+y)) throw Error('比例超出范围');
  const k=Math.max(8,Math.round(pixels/8)*8)/(edge==='width'?x:y);
  const width=Math.max(8,Math.round(x*k/8)*8),height=Math.max(8,Math.round(y*k/8)*8);
  if(Math.max(width,height)>16384) throw Error('尺寸超出上限，请缩短固定边');
  return {width,height};
}

export function effective(session, profile, target={}) {
  const ids = target.loras ?? session.loras ?? profile.loras ?? [];
  const saved=target.imageLoras??session.imageLoras;
  const snapshot=saved&&saved.modelId===profile.id?saved.items:[];
  const loras = ids.map(id => snapshot.find(item=>item.id===id)??profile.loraLibrary.find(lora => lora.id === id)).filter(Boolean);
  const weights={...session.loraWeights,...target.loraWeights};
  for (const [i,item] of loras.entries()) if (Number.isFinite(weights[item.id])) loras[i]={...item,strength:weights[item.id]};
  const accelerated = Object.assign({}, ...loras.map(lora => lora.params ?? {}));
  const overrides = {...session.params, ...target.params};
  const sampling = profile.sampling?.find(item => item.id === (target.samplingId ?? session.samplingId));
  const params = {...defaultParams, ...profile.defaults, ...sampling?.params, ...accelerated, ...overrides};
  const speed=profile.workflow?.qwen&&loras.map(l=>qwenSpeed(l.file)).find(Boolean);
  if(speed)Object.assign(params,speed.params,{qFls:false});
  const autoKeys = Object.keys(accelerated).filter(key => !Object.hasOwn(overrides,key));
  return {
    qSpeed:speed?.name,loras, params, autoKeys:speed?[...new Set([...autoKeys,...Object.keys(speed.params)])]:autoKeys, samplingName:sampling?.name ?? '', assets:{...session.assets,...target.assets},
    control: {...{type:'off', reference:'', notes:''}, ...profile.control, ...session.control, ...target.control}
  };
}

export function withTriggers(positive, loras) {
  const base = (positive ?? '').trim().replace(/[,，\s]+$/u,'');
  const parts = base.split(/[,，\n]+/u).map(part => part.trim().toLowerCase());
  const additions = [];
  for (const lora of loras) {
    const tokens = (lora.triggers ?? '').split(/[,，\n]+/u).map(token => token.trim()).filter(Boolean);
    for (const token of tokens) {
      const key = token.toLowerCase();
      if (!parts.includes(key)) {
        parts.push(key);
        additions.push(token);
      }
    }
  }
  return [base, ...additions].filter(Boolean).join(', ');
}

export function activeScenes(s,m){
 return s.scenes.filter(x=>x.passageId===m.id&&(x.passageEdition||'')===(m.edition||''));
}
export function paragraphArt(s,m,jobs,includePending=false){
 const lines=(m.displayText??m.text??'').split(/\n+/).filter(x=>x.trim());
 const rows=(lines.length?lines:['']).map(text=>({text,art:[]}));
 const scenes=activeScenes(s,m);
 scenes.forEach((x,i)=>{
   if(x.inline===false&&!includePending)return;
   const files=jobs.filter(j=>j.sid===s.id&&j.targetId===x.id&&(j.edition||'')===(x.edition||'')).flatMap(j=>j.files||[]);
   if(!files.length&&!includePending)return;
   const file=files.includes(x.imageView?.focus)?x.imageView.focus:files.at(-1);
   const quote=x.narrative?.trim().slice(0,18);
   let pos=rows.findIndex(r=>quote&&r.text.includes(quote));
   if(pos<0)pos=x.paragraph>0?x.paragraph-1:Math.ceil((i+1)*rows.length/scenes.length)-1;
   rows[Math.min(pos,rows.length-1)].art.push({x,file,files});
 });
 return rows;
}

export const qwenPatch='qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors';
export const qwenSpeeds=[
 {name:'Qwen Turbo · 8 步',file:'qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors',sigmas:[1,.978453,.95418,.926626,.89508,.845148,.704534,.414568,0]},
 {name:'Pruna v0.2 · 6 步',file:'p_q_image_2.1_6_steps_v0.2_comfyui_bf16.safetensors',sigmas:[1,.961054,.918949,.769302,.545554,.222292,0]}
].map(x=>({...x,params:{steps:x.sigmas.length-1,cfg:1,sampler:'euler',scheduler:'simple'}}));
export const qwenSpeed=file=>qwenSpeeds.find(x=>x.file===file?.split(/[\\/]/).pop());
