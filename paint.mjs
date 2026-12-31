import {buildWorkflow,requestJSON} from './comfy.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

function trace(g,link,accept) {
  const seen=new Set();
  function visit(ref) {
    if (!Array.isArray(ref)) return;
    const k=String(ref[0]),node=g[k];
    if (!node||seen.has(k)) return;
    seen.add(k);
    if(accept(node))return k;
    for(const input of Object.values(node.inputs)) {
      const found=visit(input);
      if(found)return found;
    }
  }
  return visit(link);
}
export function detectPaint(w) {
  if (!w?.graph) return null;
  const g=w.graph,entries=Object.entries(g);
  const candidates=[];
  for (const [sam,s] of entries) {
    if(!['KSampler','KSamplerAdvanced'].includes(s.class_type))continue;
    const decode=entries.find(([,n])=>/^VAEDecode/.test(n.class_type)&&String(n.inputs.samples?.[0])===sam);
    if(!decode||!decode[1].inputs.vae)continue;
    const latent=String(s.inputs.latent_image?.[0]),type=g[latent]?.class_type;
    const native=['SetLatentNoiseMask','VAEEncodeForInpaint','InpaintModelConditioning'].includes(type);
    if(!native&&!/^Empty.*Latent/.test(type))continue;
    const encoder=type==='SetLatentNoiseMask'?trace(g,g[latent].inputs.samples,n=>/^VAEEncode/.test(n.class_type)):latent;
    const crop=native&&trace(g,g[latent].inputs.mask,n=>/^InpaintCrop/.test(n.class_type));
    const stitch=crop&&entries.find(([,n])=>/^InpaintStitch/.test(n.class_type)&&String(n.inputs.stitcher?.[0])===crop)?.[0];
    if(crop&&!stitch)continue;
    candidates.push({sam,decode:decode[0],latent,encoder,crop,stitch,native,label:crop?'裁剪拼接重绘':native?'原生遮罩重绘':'标准采样器 · 自动接入遮罩'});
  }
  return candidates.find(c=>c.native)??candidates[0]??null;
}
export function buildPaint(workflow,prompt,settings,source,mask) {
  const w=structuredClone(workflow),p=detectPaint(w);
  if(!p)throw Error('未识别可用的重绘分支，请绑定独立重绘工作流');
  const g=w.graph,s=g[p.sam].inputs,vae=g[p.decode].inputs.vae;
  let next=1;
  function add(class_type,inputs) {
    while(g[next])next++;
    g[next]={class_type,inputs};return [String(next++),0];
  }
  const image=add('LoadImage',{image:source}),region=add('LoadImageMask',{image:mask,channel:'red'});
  const clear=['remove','replace'].includes(settings.paintMode);
  // Clear only the sampling input. Blend back onto the untouched original with the soft mask.
  const samplingMask=clear?add('ThresholdMask',{mask:region,value:.1}):region;
  let pixels=image;
  if(clear&&p.native&&(p.crop||g[p.latent].class_type==='SetLatentNoiseMask')){
    const blank=add('EmptyImage',{width:settings.params.width,height:settings.params.height,batch_size:1,color:0x808080});
    pixels=add('ImageCompositeMasked',{destination:image,source:blank,mask:samplingMask,x:0,y:0,resize_source:true});
  }
  if(p.crop)Object.assign(g[p.crop].inputs,{image:pixels,mask:samplingMask});
  else if(p.native&&p.encoder) {
    g[p.encoder].inputs.pixels=pixels;
    g[p.latent].inputs.mask=samplingMask;
    if(g[p.encoder].class_type==='VAEEncodeForInpaint')g[p.encoder].inputs.mask=samplingMask;
  } else if(clear){
    s.latent_image=add('VAEEncodeForInpaint',{pixels:image,vae,mask:samplingMask,grow_mask_by:0});
  } else {
    const samples=add('VAEEncode',{pixels:image,vae});
    s.latent_image=add('SetLatentNoiseMask',{samples,mask:region});
  }
  const decoded=[p.stitch||p.decode,0];
  const out=add('ImageCompositeMasked',{destination:image,source:w.qwen?add('SplitImageWithAlpha',{image:decoded}):decoded,mask:region,x:0,y:0,resize_source:true});
  const save=add('SaveImage',{images:out,filename_prefix:'Prompt-Studio/Inpaint'});
  for(const [k,n] of Object.entries(g))if(k!==save[0]&&['SaveImage','PreviewImage'].includes(n.class_type))delete g[k];
  for(const key of ['positive','negative']){
    let link=s[key];
    const via=g[link?.[0]];
    if(via?.class_type==='InpaintModelConditioning')link=via.inputs[key];
    const node=trace(g,link,n=>/^CLIPTextEncode/.test(n.class_type)&&typeof n.inputs.text==='string');
    if(node)w.mapping[key]={node,input:'text'};
  }
  const advanced=g[p.sam].class_type==='KSamplerAdvanced';
  for(const [key,input] of Object.entries({steps:'steps',cfg:'cfg',seed:advanced?'noise_seed':'seed',sampler:'sampler_name',scheduler:'scheduler',denoise:'denoise'})){
    if(input in s)w.mapping[key]={node:p.sam,input};else delete w.mapping[key];
  }
  if(advanced){
    const steps=settings.params.steps;
    s.start_at_step=Math.floor(steps*(1-settings.params.denoise));s.end_at_step=steps;
    s.add_noise='enable';
  }
  for(const key of ['width','height','batch'])delete w.mapping[key];
  const cfg=structuredClone(settings);
  cfg.control={type:'off'};cfg.params.outputFactor=0;
  for(const f of w.features??[])cfg.params['module_'+f.id]=false;
  if(!w.loraNode){
    const needed=cfg.loras.filter(l=>l.file).length;
    const available=Object.values(g).filter(n=>['LoraLoader','LoraLoaderModelOnly'].includes(n.class_type)).length;
    for(let i=available;i<needed;i++){
      if(!Array.isArray(s.model))throw Error('重绘采样器缺少模型输入');
      s.model=add('LoraLoaderModelOnly',{model:s.model,lora_name:'',strength_model:1});
    }
  }
  const result=buildWorkflow(w,prompt,cfg);
  const graph=result.graph,keep=new Set();
  function visit(id) {
    if(keep.has(id))return;
    if(!graph[id])throw Error('重绘工作流缺少节点 '+id);
    keep.add(id);
    for(const link of Object.values(graph[id].inputs))if(Array.isArray(link)&&link.length===2&&typeof link[0]==='string'&&Number.isInteger(link[1]))visit(link[0]);
  }
  visit(save[0]);
  for(const id of Object.keys(graph))if(!keep.has(id))delete graph[id];
  Object.assign(result.used,{width:settings.params.width,height:settings.params.height,denoise:settings.params.denoise,batch:1});
  return result;
}
export async function paintUpload(origin,bytes,name,signal){
  const form=new FormData();
  form.append('image',new Blob([bytes],{type:'image/'+name.split('.').pop().replace('jpg','jpeg')}),name);
  form.append('type','input');form.append('subfolder','Prompt-Studio');
  const r=await requestJSON(origin+'/upload/image',{method:'POST',body:form,signal});
  if(!r.name)throw Error('原图或遮罩上传失败');
  return r;
}
let busy=false;
export async function segment(origin,bytes,name,point) {
  if(busy)throw Error('智能选区正在处理，请稍后再试');
  if(!Array.isArray(point)||point.length!==2||!point.every(v=>Number.isInteger(v)&&v>=0&&v<16384))throw Error('无效的选区坐标');
  busy=true;
  const post=(path,data)=>fetch(origin+'/sam/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(120000)});
  let prepared=false;
  try {
    const file=await paintUpload(origin,bytes,name);
    const prep=await post('prepare',{filename:file.name,subfolder:file.subfolder??'',type:'input',sam_model_name:'auto',requestId:randomUUID()});
    if(!prep.ok)throw Error('未能启用智能选区，请检查 ComfyUI 的 Impact Pack 和 SAM 模型');
    prepared=true;
    for(let i=0;i<4;i++){
      await delay(350);
      const response=await post('detect',{positive_points:[point],negative_points:[],threshold:.8});
      if(response.ok&&response.headers.get('content-type')?.startsWith('image/png'))return Buffer.from(await response.arrayBuffer()).toString('base64');
      if(response.status!==400)break;
    }
    throw Error('SAM 未识别到区域，请换个位置或用画笔');
  } finally {
    if(prepared)await post('release',{}).catch(()=>{});
    busy=false;
  }
}
