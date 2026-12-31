import {qwenSpeed} from './shared.mjs';
export const tiers={
 fast:{steps:8,cfg:1.5,size:640,split:false},
 balanced:{steps:20,cfg:4,size:896,split:true},
 fine:{steps:30,cfg:4,size:1024,split:true}
};
export const paintDefaults={...tiers.balanced,seed:-1,sampler:'euler',scheduler:'simple',tier:'balanced',turbo:'',hd:true,match:true,clean:true};
export const accelerated=l=>!!l.file&&(!!qwenSpeed(l.file)||/turbo|加速/i.test(l.file+' '+l.name)||Number(l.params?.steps)<=10&&l.params?.steps>0);
export function accelerators(library=[]){
 return library.filter(accelerated).sort((a,b)=>Number(/turbo/i.test(b.file))-Number(/turbo/i.test(a.file)));
}
export function paintSettings(input={},library=[]){
 const p={...paintDefaults};
 for(const [key,min,max] of [['steps',1,10000],['cfg',0,100],['seed',-1,Number.MAX_SAFE_INTEGER]]){
   const v=input[key]??p[key];
   if(!Number.isFinite(v)||v<min||v>max||key!=='cfg'&&!Number.isSafeInteger(v))throw Error('重绘采样参数无效 · '+key);
   p[key]=v;
 }
 for(const k of ['sampler','scheduler']){
   const v=input[k]??p[k];
   if(typeof v!=='string'||!v.trim()||v.length>128)throw Error('重绘采样器或调度器无效');
   p[k]=v;
 }
 for(const k of ['split','match','hd','clean'])if(typeof input[k]==='boolean')p[k]=input[k];
 if([640,896,1024,1280,1536].includes(input.size))p.size=input.size;
 p.denoiseByMode={};
 for(const k of ['free','repair','add','replace','remove']){
   const v=input.denoiseByMode?.[k];
   if(Number.isFinite(v)&&v>=.01&&v<=1)p.denoiseByMode[k]=v;
 }
 p.tier=Object.hasOwn(tiers,input.tier)?input.tier:'custom';
 p.turbo=accelerators(library).find(l=>l.file===input.turbo)?.file||'';
 if(input.turbo&&!p.turbo)throw Error('加速 LoRA 已不可用，请重新选择');
 const speed=qwenSpeed(p.turbo);
 if(speed)Object.assign(p,speed.params);
 return p;
}
export function applyPaintSampling(settings,p,library){
 for(const k of ['steps','cfg','seed','sampler','scheduler'])settings.params[k]=p[k];
 settings.loras=settings.loras.filter(l=>!accelerated(l));
 if(p.turbo)settings.loras.push(structuredClone(accelerators(library).find(l=>l.file===p.turbo)));
}