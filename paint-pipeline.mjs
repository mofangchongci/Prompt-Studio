import {PNG} from 'pngjs';
import {regions,cropBox} from './public/paint-regions.mjs';
import {buildPaint} from './paint.mjs';
const clip=(v,a,b)=>Math.min(b,Math.max(a,v));

function sampleMask(mask,zone,box){
  const {x,y,width:w,height:h}=box;
  const hard=new PNG({width:w,height:h}),d=hard.data;
  const r=Math.min(18,Math.max(4,Math.ceil(7*w/box.rw)));
  // Binary sampling margin outside the final feather, separable dilation.
  for(let j=0;j<h;j++){
    let end=-1;
    for(let i=0;i<w;i++){
      const u=i+x,v=j+y;
      if(mask.data[(v*mask.width+u)*4]&&zone.owns(u,v)){
        const right=Math.min(w-1,i+r);
        for(let t=Math.max(end+1,i-r);t<=right;t++)d[4*(j*w+t)]=255;
        end=right;
      }
    }
  }
  for(let i=0;i<w;i++){
    let end=-1;
    for(let j=0;j<h;j++){
      if(d[4*(j*w+i)]){
        const bottom=Math.min(h-1,j+r);
        for(let t=Math.max(end+1,j-r);t<=bottom;t++)d[4*(t*w+i)+1]=255;
        end=bottom;
      }
    }
  }
  for(let k=0;k<d.length;k+=4){d[k]=d[k+2]=d[k+1];d[k+3]=255;}
  return PNG.sync.write(hard);
}

export async function regionalGraph(workflow,prompt,settings,source,maskBytes,upload,options){
  const mask=PNG.sync.read(maskBytes),{width,height}=mask;
  const zones=regions(mask.data,width,height,options.split);
  const graph={},outputs=[];
  let used,usedAssets;
  const shared=new Map();
  if(options.prompts?.length&&options.prompts.length!==zones.length)throw Error('选区已变化，请重新编写分区提示词');
  for(const [i,zone] of zones.entries()){
    const box=cropBox(zone,width,height,options.size);
    if(workflow.qwen)for(const k of ['rw','rh'])box[k]=Math.max(32,Math.round(box[k]/32)*32);
    const file=await upload(sampleMask(mask,zone,box));
    const cfg=structuredClone(settings);
    Object.assign(cfg.params,{width:box.rw,height:box.rh});
    if(i&&used.seed!=null)cfg.params.seed=used.seed;
    const built=buildPaint(workflow,options.prompts?.[i]??prompt,cfg,source,file);
    const g=built.graph;
    const find=type=>Object.keys(g).find(k=>g[k].class_type===type);
    const save=find('SaveImage'),blend=g[g[save].inputs.images[0]];
    if(blend?.class_type!=='ImageCompositeMasked')throw Error('无法定位重绘输出');
    const image=blend.inputs.destination[0],maskId=blend.inputs.mask[0];
    const {x,y,width:w,height:h,rw,rh}=box;
    const resize=(image,width,height,upscale_method)=>({class_type:'ImageScale',inputs:{image,width,height,upscale_method,crop:'disabled'}});
    const nodes={};
    let seq=1;
    function add(node){
      while(g[seq]||nodes[seq])seq++;
      nodes[seq]=node;return [String(seq++),0];
    }
    const input=add(g[image]);
    const cropped=add({class_type:'ImageCrop',inputs:{image:input,x,y,width:w,height:h}});
    g[image]=resize(cropped,rw,rh,'bicubic');
    const maskInput=add(g[maskId]);
    const maskImage=add({class_type:'MaskToImage',inputs:{mask:maskInput}});
    const resized=add(resize(maskImage,rw,rh,'nearest-exact'));
    g[maskId]={class_type:'ImageToMask',inputs:{image:resized,channel:'red'}};
    const result=add(resize(blend.inputs.source,w,h,'lanczos'));
    delete g[g[save].inputs.images[0]];
    g[save]={class_type:'PreviewImage',inputs:{images:result}};
    Object.assign(g,nodes);
    // Reuse identical model, CLIP, VAE and input nodes across regional branches.
    const ids={};
    const key=id=>ids[id]??('patch'+i+'_'+id);
    for(const [id,node] of Object.entries(g)){
      if(!['UNETLoader','CLIPLoader','VAELoader','CheckpointLoaderSimple','LoadImage'].includes(node.class_type))continue;
      const signature=JSON.stringify(node);
      if(shared.has(signature))ids[id]=shared.get(signature);
      else shared.set(signature,key(id));
    }
    // Only share LoRA stacks when all upstream loaders are identical.
    for(const [id,node] of Object.entries(g)){
      if(!/^(Power Lora Loader|LoraLoader)/.test(node.class_type))continue;
      const inputs=structuredClone(node.inputs);
      let safe=true;
      for(const link of Object.values(inputs)){
        if(!Array.isArray(link)||link.length!==2||!g[link[0]])continue;
        const sourceNode=key(link[0]);
        if(!sourceNode.startsWith('patch0_'))safe=false;
        link[0]=sourceNode;
      }
      if(!safe)continue;
      const signature=JSON.stringify([node.class_type,inputs]);
      if(shared.has(signature))ids[id]=shared.get(signature);
      else shared.set(signature,key(id));
    }
    for(const [id,node] of Object.entries(g)){
      for(const value of Object.values(node.inputs)){
        if(Array.isArray(value)&&value.length===2&&typeof value[0]==='string'&&g[value[0]])value[0]=key(value[0]);
      }
      if(!ids[id])graph[key(id)]=node;
    }
    outputs.push({node:key(save),...box});
    used??={...built.used,width,height};
    usedAssets??=built.usedAssets;
  }
  return {graph,used,usedAssets,outputs};
}

// Measure coherent color drift on similar pixels. Ignore changed objects and
// strong color changes. Never copy old fine detail back into the selection.
export function blendPatch(dst,mask,patch,zone,box,options){
  const {x,y,width:w,height:h}=box,src=patch.data,out=dst.data;
  if(w!==patch.width||h!==patch.height)throw Error('重绘分区尺寸不符');
  const hist=Array.from({length:3},()=>new Uint32Array(97));
  let count=0;
  const repair=['free','repair'].includes(options.mode);
  function visit(fn){
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const u=x+i,v=y+j,p=(v*dst.width+u)*4,k=(j*w+i)*4;
      const a=mask.data[p]/255;
      if(a&&zone.owns(u,v))fn(p,k,a,i,j);
    }
  }
  if(options.match)visit((p,k,a)=>{
    if(!repair&&a>.85)return;
    const r=src[k]-out[p],g=src[k+1]-out[p+1],b=src[k+2]-out[p+2];
    if(Math.max(Math.abs(r),Math.abs(g),Math.abs(b))>44)return;
    hist[0][48+r]++;hist[1][48+g]++;hist[2][48+b]++;count++;
  });
  const delta=hist.map(row=>{
    if(count<32)return 0;
    let sum=0;
    for(let i=0;i<97;i++)if((sum+=row[i])>=count/2)return clip(i-48,-18,18);
    return 0;
  });
  const lum=(delta[0]+2*delta[1]+delta[2])/4;
  visit((p,k,a,i,j)=>{
    const near=i>0&&j>0&&i<w-1&&j<h-1;
    const strength=(repair?.86:.45)*(1-.15*a);
    for(let c=0;c<3;c++){
      const q=k+c;
      let value=src[q];
      if(options.clean&&near){
        const l=src[q-4],r=src[q+4],t=src[q-w*4],b=src[q+w*4];
        const avg=(l+r+t+b)/4;
        // Only suppress alternating low-amplitude noise, leave edges intact.
        if(Math.max(l,r,t,b,value)-Math.min(l,r,t,b,value)<32&&
           (value-l)*(value-r)>0&&(value-t)*(value-b)>0)value+=(avg-value)*.52;
      }
      const correction=delta[c]-lum*.32;
      value=clip(value-correction*strength,0,255);
      out[p+c]=Math.round(out[p+c]*(1-a)+value*a);
    }
  });
}

export function composite(source,maskBytes,patches,outputs,options){
  const dst=PNG.sync.read(source),mask=PNG.sync.read(maskBytes);
  if(dst.width!==mask.width||dst.height!==mask.height)throw Error('原图与遮罩尺寸不一致');
  const zones=regions(mask.data,mask.width,mask.height,options.split);
  if(zones.length!==outputs.length||patches.length!==zones.length)throw Error('分区结果不完整');
  for(const [i,z] of zones.entries())blendPatch(dst,mask,PNG.sync.read(patches[i]),z,outputs[i],options);
  return PNG.sync.write(dst);
}