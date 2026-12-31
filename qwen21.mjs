// Desktop bindings for the native Qwen 2.1 encoder and optional Fun Control.
import {fitControl} from './public/pose-check.mjs';
export function bindQwen(graph,mapping){
 const pair=Object.entries(graph).find(([,n])=>n.class_type==='TextEncodeQwenImage21');
 if(!pair)return;
 const [encoder,n]=pair;
 mapping.positive={node:encoder,input:'prompt'};
 mapping.negative={node:encoder,input:'negative_prompt'};
 const image=n.inputs['images.image_1']?.[0];
 const loader=graph[image];
 const studio=loader?.class_type==='VNCCS_PoseStudio';
 const cache=Object.keys(graph).find(k=>graph[k].class_type==='QwenImage21Cache');
 if(!studio&&loader?.class_type!=='LoadImage'){
   if(Object.values(graph).some(n=>n.class_type==='VAEEncodeForInpaint'))return {encoder,cache,paintOnly:true};
   return;
 }
 let initial;
 if(studio){
   try{initial=JSON.parse(loader.inputs.pose_data).characters[0].poses[0]}catch{}
   graph[image]={class_type:'LoadImage',inputs:{image:''},_meta:{title:'姿势或编辑图'}};
 }
 mapping.controlImage={node:image,input:'image'};
 return {encoder,image,cache,initial};
}
export function configureQwen(graph,workflow,settings,used){
 const {encoder,image,cache}=workflow.qwen;
 const p=settings.params,c=settings.control,enc=graph[encoder].inputs;
 const sampler=graph[workflow.mapping.steps.node],s=sampler.inputs;
 const pick=(v,items)=>items.includes(v)?v:items[0];
 if(cache){
   const x=graph[cache].inputs;
   x.device=used.qDevice=pick(p.qDevice??x.device,['auto','cpu','gpu','off']);
   x.dtype=used.qPrecision=pick(p.qPrecision??x.dtype,['default','int8','int4']);
 }
 const painting=!workflow.mapping.width;
 if(!painting&&used.width&&used.height){
   const dims={};
   for(const k of ['width','height']){
     const v=Math.max(32,Math.round(used[k]/32)*32);
     dims[k]=v;graph[workflow.mapping[k].node].inputs[workflow.mapping[k].input]=v;
   }
   if(dims.width!==used.width||dims.height!==used.height){
     used.sampleSize=dims;
     for(const n of Object.values(graph))if(n.class_type==='VAEDecodeTiled'||n.class_type==='VAEDecode'){
       const split=Object.values(graph).find(a=>a.class_type==='SplitImageWithAlpha'&&graph[a.inputs.image?.[0]]===n);
       if(split){const id=unique(graph);graph[id]={class_type:'ImageScale',inputs:{image:split.inputs.image,width:used.width,height:used.height,crop:'disabled',upscale_method:'lanczos'}};split.inputs.image=[id,0]}
     }
   }
   if(c.type!=='off'){
     const scale=unique(graph);
     graph[scale]={class_type:'ImageScale',inputs:{image:[image,0],...dims,crop:'center',upscale_method:'lanczos'}};
     const ref=(p.qControl==='patch'||c.type==='pose')&&c.poseSize&&p.poseFit!==false?fitControl(graph,[image,0],c,p,dims.width,dims.height,used):[scale,0];
     if(p.qControl==='patch'){
       const patch=p.qPatch||qwenPatch;
       if(typeof patch!=='string'||/anima|lllite|[.][.]|^[/\\]/i.test(patch))throw Error('请先选择匹配 Qwen Image 2.1 的 Fun Control 模型');
       const model=unique(graph);graph[model]={class_type:'ModelPatchLoader',inputs:{name:patch}};
       const apply=unique(graph);
       const strength=Number(p.controlStrength??1);
       if(!(strength>=0&&strength<=10))throw Error('请检查控制强度');
       const start_percent=p.qStart??0,end_percent=p.qEnd??1;
       if(!(start_percent>=0&&end_percent<=1&&start_percent<end_percent))throw Error('ControlNet 控制区间需满足 0 ≤ 开始 < 结束 ≤ 1');
       Object.assign(used,{qStart:start_percent,qEnd:end_percent});
       graph[apply]={class_type:'QwenImageDiffsynthControlnet',inputs:{model:s.model,model_patch:[model,0],vae:enc.vae,image:ref,strength,start_percent,end_percent}};
       s.model=[apply,0];delete enc['images.image_1'];used.qPatch=patch;used.controlStrength=strength;
     }else{
       enc['images.image_1']=ref;enc.resolution=0;
       if(c.type==='pose'&&!enc.prompt.startsWith('参考图仅用于人物姿势'))enc.prompt='参考图仅用于人物姿势和画面布局。保持关节位置、朝向、透视和遮挡关系，按下文重绘人物外观、服饰与场景，去掉人偶和黑底。'+enc.prompt;
       used.positive=enc.prompt;
     }
     used.qControl=p.qControl==='patch'?'patch':c.type;
   }
 }
 if(c.type==='off'||painting)delete enc['images.image_1'];
 if(!accelerate(graph,sampler,settings,used)&&!painting&&p.qFls&&sampler.class_type==='KSampler'){
   sampler.class_type='FLS_SamplerV4';Object.assign(s,{fovea_strength:3,sharpness:.5,mask_inertia:.85});used.qFls=true;
 }
 for(const n of Object.values(graph)){
   if(n.class_type==='VAEDecodeTiled'&&p.qTiled===false){n.class_type='VAEDecode';n.inputs={samples:n.inputs.samples,vae:n.inputs.vae}}
   if(n.class_type==='FaceDetailer')n.inputs.seed=used.seed;
 }
 used.qTiled=p.qTiled!==false;
}
function unique(graph){let i=1;while(graph[i])i++;return String(i)}
export function installQwen(state,doc,inspect,id){
 if(state.qwenStudioInstalled)return;
 const workflow=inspect(doc);
 const skill='用自然中文写可以直接交给 Qwen Image 2.1 的画面说明。先交代主体、动作、数量与空间位置，再沿视线安排前景、主体和远景。光源方向应与投影、边缘光、反光材质一致。给重要人物安排一个表情细节和一个有支撑关系的动作，次要区域留白。多人按位置分别绑定外貌与动作。文字逐字放入引号并指定载体与排版。编辑时说明要改变的局部、目标结果与保持不变的部分。姿势参考不继承人偶材质。禁止添加无关人物、风格标签串或未要求的裸露内容。CFG 为 1 时把关键约束写进正向。';
 const library=state.profiles.find(p=>p.skills?.some(s=>s.name==='qwen-image-2-1-prompter'));
 const inherited=structuredClone(library?.skills.filter(s=>s.name==='qwen-image-2-1-prompter')??[]);
 const presets=[['快速预览 · 16 步',16,'int8'],['标准 · 25 步',25,'int8'],['精细 · 32 步',32,'default']];
 state.profiles.push({id:id(),name:'Qwen Image 2.1 · 参考与精修',writing:'以用户原始意图为准，使用连贯自然语言和可见细节，不使用 Anima 评分词或标签堆叠。',quality:{mode:'off'},paintPreferences:{tier:'balanced',steps:20,cfg:1,size:896,split:true,seed:-1,sampler:'euler',scheduler:'simple',turbo:'',hd:true,match:true,clean:true},skills:[...inherited,{id:id(),name:'Qwen Image 2.1 · 画面与编辑',text:skill,enabled:true}],
 loraLibrary:['VNCCS_QI2_PoseStudioV1.1.safetensors'].map(file=>({name:file.slice(0,-12),strength:1,triggers:'',params:{},file,...structuredClone(library?.loraLibrary.find(l=>l.file===file)),id:id()})),loras:[],
 sampling:presets.map(([name,steps,qPrecision])=>({id:id(),name,params:{steps,cfg:1,sampler:'euler',scheduler:'simple',qPrecision}})),
 defaults:{...workflow.defaults,seed:-1},workflow:{...workflow,name:'Qwen Image 2.1 · 3D 参考与精修'},control:{type:'off',reference:'',notes:''}});
 upgradeQwen(state.profiles.at(-1),id);
 state.qwenStudioInstalled=true;
}

import {qwenPatch,qwenSpeed,qwenSpeeds} from './public/shared.mjs';
export function upgradeQwen(profile,id){
 if(!profile.workflow?.qwen||profile.qwenWeightsVersion===1)return;
 for(const speed of qwenSpeeds){
   let item=profile.loraLibrary.find(l=>qwenSpeed(l.file)===speed);
   if(!item){item={id:id(),file:speed.file,name:speed.name,strength:1,triggers:''};profile.loraLibrary.push(item)}
   item.params={...item.params,...speed.params};
 }
 profile.defaults.qPatch ||= qwenPatch;
 profile.qwenWeightsVersion=1;
}

function accelerate(graph,sampler,settings,used){
 const items=settings.loras.filter(l=>qwenSpeed(l.file));
 if(!items.length)return false;
 if(items.length!==1)throw Error('Turbo 和 Pruna 只能选择一项，请重新勾选加速 LoRA');
 const l=items[0],speed=qwenSpeed(l.file),s=sampler.inputs;
 const add=(class_type,inputs)=>{const id=unique(graph);graph[id]={class_type,inputs};return [id,0]};
 // Keep the unmodified model on the independent face, hand and foot branches.
 const model=add('LoraLoaderModelOnly',{model:s.model,lora_name:l.file,strength_model:l.strength??1});
 const denoise=s.denoise??1;
 if(!(denoise>0&&denoise<=1))throw Error('加速采样的降噪幅度应大于 0 且不超过 1');
 const count=Math.max(1,Math.round(speed.params.steps*denoise));
 const schedule=speed.sigmas.slice(-count-1);
 const sigmas=add('ManualSigmas',{sigmas:schedule.join(', ')});
 const pick=add('KSamplerSelect',{sampler_name:'euler'});
 sampler.class_type='SamplerCustom';
 sampler.inputs={model,add_noise:true,noise_seed:used.seed,cfg:1,positive:s.positive,negative:s.negative,latent_image:s.latent_image,sampler:pick,sigmas};
 Object.assign(used,speed.params,{steps:count,qFls:false,qSchedule:speed.name,qSigmas:schedule});
 return true;
}
