import {fitControl} from './public/pose-check.mjs';
import {randomInt} from 'node:crypto';
import {fields, parameterFields,qwenSpeed} from './public/shared.mjs';
import {workflowModelSlots} from './comfy-catalog.mjs';
import {fromCanvas,detectFeatures,applyFeatures} from './workflow-features.mjs';

export function baseUrl(value) {
  const address = new URL(value);
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password || address.search || address.hash) {
    throw new Error('请输入有效的 HTTP 或 HTTPS 服务地址');
  }
  return address.href.replace(/\/$/, '');
}

export async function requestJSON(url, {signal, timeoutMs=40000, allowEmpty=false, ...options}={}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {...options, redirect:'error', signal:signal ? AbortSignal.any([signal, timeout]) : timeout});
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const reason = data?.error?.message || data?.message || response.statusText;
    const details = Object.values(data?.node_errors ?? {}).flatMap(node => (node.errors ?? []).map(item => item.details || item.message));
    const error = new Error([reason, ...details].filter(Boolean).join(' · ') || String(response.status));
    error.status = response.status;
    throw error;
  }
  if (!data && allowEmpty) return {};
  if (!data || typeof data !== 'object') throw new Error('服务未返回 JSON');
  return data;
}

export function postJSON(url, data, options={}) {
  return requestJSON(url, {...options, method:'POST', headers:{'Content-Type':'application/json', ...options.headers}, body:JSON.stringify(data)});
}

import {bindQwen,configureQwen} from './qwen21.mjs';
export function inspectWorkflow(imported) {
  const graph = Array.isArray(imported.nodes)&&Array.isArray(imported.links)?fromCanvas(imported):structuredClone(imported.prompt ?? imported);
  if (!graph || Array.isArray(graph) || !Object.values(graph).length ||
    !Object.values(graph).every(node => typeof node?.class_type === 'string' && node.inputs && !Array.isArray(node.inputs))) {
    throw new Error('请选择 ComfyUI 导出的 API 格式 JSON');
  }
  const {features,pose}=detectFeatures(graph);
  const entries = Object.entries(graph);
  const mapping = {};
  const add = (key, id, input) => {
    if (id && Object.hasOwn(graph[id].inputs,input)) mapping[key] = {node:id, input};
  };
  const [samplerId, sampler] = entries.find(([, node]) => ['KSampler','KSamplerAdvanced'].includes(node.class_type)) ?? [];
  const samplerInputs = {steps:'steps', cfg:'cfg', seed:sampler?.class_type === 'KSamplerAdvanced' ? 'noise_seed':'seed', sampler:'sampler_name', scheduler:'scheduler', denoise:'denoise'};
  for (const [key,input] of Object.entries(samplerInputs)) add(key,samplerId,input);
  const textInput = (id, fallback) => {
    const inputs = graph[id]?.inputs ?? {};
    const key=['text','t5xxl','clip_l'].find(key => typeof inputs[key] === 'string');
    return key ? [id,key] : fallback;
  };
  const textNodes = entries.filter(([,node]) => /^CLIPTextEncode/.test(node.class_type));
  for (const [index,key] of ['positive','negative'].entries()) {
    const titled = textNodes.find(([,node]) => key === 'positive' ? /positive|正向/i.test(node._meta?.title ?? '') : /negative|负向/i.test(node._meta?.title ?? ''));
    const source=sampler?.inputs[key];
    const controlInputs=Array.isArray(source) && /^ControlNetApply/.test(graph[source[0]]?.class_type ?? '') ? graph[source[0]].inputs : {};
    const conditioned=controlInputs[key] ?? controlInputs.conditioning;
    const [id, input] = textInput(source?.[0],textInput(conditioned?.[0],textInput(titled?.[0],textInput(textNodes[index]?.[0],[]))));
    add(key,id,input);
  }
  const latent = entries.find(([,node]) => /^Empty.*Latent/.test(node.class_type));
  const latentId = sampler?.inputs.latent_image?.[0];
  const sizeId = graph[latentId]?.inputs.width !== undefined ? latentId : latent?.[0];
  for (const [key,input] of [['width','width'],['height','height'],['batch','batch_size']]) add(key,sizeId,input);
  const control = entries.find(([,node]) => /^ControlNetApply/.test(node.class_type) && node.inputs.strength !== undefined);
  if (control) {
    add('controlStrength', control[0], 'strength');
    const image = entries.find(([,node]) => node.class_type === 'LoadImage');
    add('controlImage', image?.[0], 'image');
  }
  const lora = entries.find(([,node]) => /Power Lora Loader/.test(node.class_type));
  if (pose) {
    add('controlStrength',pose.main,'strength');
    add('controlImage',pose.image,'image');
  }
  const qwen=bindQwen(graph,mapping);
  return {graph,features,qwen,pose:qwen?.image?{image:qwen.image,main:qwen.encoder,initial:qwen.initial}:pose, mapping, custom:[], loraNode:lora?.[0] ?? '', defaults:workflowDefaults(graph,mapping)};
}

export function workflowDefaults(graph, mapping) {
  const result = {};
  for (const key of parameterFields) {
    const target = mapping[key];
    const value = graph[target?.node]?.inputs[target?.input];
    if (value != null && typeof value === fields[key].kind) result[key] = value;
  }
  return result;
}

export function isMapped(workflow, key) {
  const target = workflow?.mapping?.[key];
  return target && Object.hasOwn(workflow.graph[target.node]?.inputs ?? {},target.input);
}

function bypassControl(graph) {
  for (const [controlId,node] of Object.entries(graph)) {
    if (!/^ControlNetApply/.test(node.class_type)) continue;
    const conditioning=node.inputs.conditioning ? [node.inputs.conditioning] : [node.inputs.positive,node.inputs.negative];
    if (!conditioning.every(Array.isArray)) continue;
    for (const downstream of Object.values(graph)) {
      for (const [key,value] of Object.entries(downstream.inputs)) {
        if (Array.isArray(value) && value[0]===controlId && conditioning[value[1]]) {
          downstream.inputs[key]=conditioning[value[1]];
        }
      }
    }
    delete graph[controlId];
  }
}

export function outputSize(width,height,factor) {
  if (![width,height].every(n=>Number.isInteger(n)&&n>0)||!Number.isFinite(factor)||factor<1||factor>8) throw Error('无效的原始尺寸或放大倍率');
  const size={width:Math.round(width*factor),height:Math.round(height*factor)};
  if (Math.max(size.width,size.height)>16384) throw Error('高清输出不能超过 16384 像素，请降低倍率');
  return size;
}

function finalResize(graph,size) {
  const nodes=Object.values(graph);
  const outputs=nodes.filter(node=>node.class_type==='SaveImage');
  if (!outputs.length) outputs.push(...nodes.filter(node=>node.class_type==='PreviewImage'));
  if (!outputs.length) throw Error('没有可调整尺寸的保存或预览节点');
  let next=1;
  for (const node of outputs) {
    if (!Array.isArray(node.inputs.images)) throw Error('无法定位成图输出');
    while (graph[next]) next++;
    graph[next]={class_type:'ImageScale',inputs:{image:node.inputs.images,upscale_method:'lanczos',crop:'disabled',...size}};
    node.inputs.images=[String(next),0];
  }
}

export function upscaleGraph(file,model,size) {
  const graph={
    1:{class_type:'LoadImage',inputs:{image:file}},
    4:{class_type:'SaveImage',inputs:{images:[model?'3':'1',0],filename_prefix:'Prompt-Studio/HD'}}
  };
  if (model) {
    graph[2]={class_type:'UpscaleModelLoader',inputs:{model_name:model}};
    graph[3]={class_type:'ImageUpscaleWithModel',inputs:{image:['1',0],upscale_model:['2',0]}};
  }
  finalResize(graph,size);
  return graph;
}

export function buildWorkflow(workflow, prompt, settings) {
  const graph = structuredClone(workflow.graph);
  if (!isMapped(workflow,'positive')) throw new Error('请先映射工作流的正向提示词');
  const values = {...settings.params, positive:prompt.positive, negative:prompt.negative ?? ''};
  if (values.seed === -1) values.seed = randomInt(2 ** 47);
  if (settings.control.type !== 'off') {
    if ((!workflow.qwen&&!isMapped(workflow,'controlStrength')) || !isMapped(workflow,'controlImage')) {
      throw new Error('当前工作流没有配好 ControlNet 强度和参考图输入');
    }
    if (!settings.control.reference) throw new Error('请上传 ControlNet 参考图');
    values.controlImage = workflow.qwen&&values.qControl==='patch'&&settings.control.pose ? settings.control.qSkeleton : settings.control.reference;
    if(!values.controlImage)throw Error('旧姿势缺少骨架图，请打开 3D 编辑器并重新应用姿势');
  } else if (isMapped(workflow,'controlStrength')) {
    values.controlStrength = 0;
  }
  const used = {};
  const usedAssets=[];
  for (const slot of workflowModelSlots(graph)) {
    const choice=settings.assets?.[slot.key] ?? slot.value;
    graph[slot.node].inputs[slot.input]=choice;
    usedAssets.push({label:slot.label,file:choice});
  }
  for (const [key,target] of Object.entries(workflow.mapping)) {
    if (!Object.hasOwn(values,key) || !isMapped(workflow,key)) continue;
    const value = values[key];
    const field = fields[key];
    if (field?.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < field.min || value > field.max ||
        (['width','height','steps','seed','batch'].includes(key) && !Number.isInteger(value))) {
        throw new Error(`${field.label}超出范围`);
      }
      if (['width','height'].includes(key) && value % 8) throw new Error(`${field.label}必须是 8 的倍数`);
    }
    graph[target.node].inputs[target.input] = value;
    used[key] = value;
  }
  for (const field of workflow.custom ?? []) {
    if (!Object.hasOwn(values,field.id)) continue;
    const node=graph[field.node];
    if (!node || !Object.hasOwn(node.inputs,field.input)) throw new Error(`工作流参数「${field.name}」的映射无效`);
    const value=values[field.id];
    if (typeof value!==field.kind || (field.kind==='number' && !Number.isFinite(value))) throw new Error(`请输入有效的「${field.name}」`);
    node.inputs[field.input]=value;
    used[field.id]=value;
  }
  if (settings.control.type === 'off') bypassControl(graph);
  const fileLoras = settings.loras.filter(lora => lora.file&&!(workflow.qwen&&qwenSpeed(lora.file)));
  if(workflow.qwen&&settings.control.type==='pose'&&values.qControl!=='patch'&&values.qPoseLora!==false&&workflow.loraNode){
    const file='VNCCS_QI2_PoseStudioV1.1.safetensors';
    if(!fileLoras.some(l=>l.file===file)){
      const strength=values.qPoseWeight??1;
      if(!Number.isFinite(strength)||strength<0||strength>2)throw Error('姿势 LoRA 权重应在 0 至 2 之间');
      fileLoras.push({file,strength});used.qPoseWeight=strength;
      usedAssets.push({label:'姿势 LoRA × '+strength,file});
    }
  }
  if (workflow.loraNode) {
    const node = graph[workflow.loraNode];
    if (!node || !/Power Lora Loader/.test(node.class_type)) throw new Error('LoRA 节点必须是 Power Lora Loader');
    const previousSlots = Object.keys(node.inputs).filter(key => /^lora_\d+$/.test(key));
    for (const key of previousSlots) delete node.inputs[key];
    for (const [index,lora] of fileLoras.entries()) {
      node.inputs[`lora_${index+1}`] = {on:true,lora:lora.file,strength:lora.strength ?? 1};
    }
  } else if (fileLoras.length) {
    const slots = Object.values(graph).filter(node => ['LoraLoader','LoraLoaderModelOnly'].includes(node.class_type));
    if (slots.length < fileLoras.length) throw new Error('当前工作流的 LoRA 加载槽不足，请配置 Power Lora Loader 或加入更多 LoRA 节点');
    for (const [index,node] of slots.entries()) {
      const lora = fileLoras[index];
      if (lora) node.inputs.lora_name = lora.file;
      for (const key of ['strength_model','strength_clip']) {
        if (key in node.inputs) node.inputs[key] = lora ? lora.strength ?? 1 : 0;
      }
    }
  }
  if (!fileLoras.length && !workflow.loraNode) {
    for (const node of Object.values(graph)) {
      if (['LoraLoader','LoraLoaderModelOnly'].includes(node.class_type)) {
        for (const key of ['strength_model','strength_clip']) if (key in node.inputs) node.inputs[key] = 0;
      }
    }
  }
  if(workflow.qwen)configureQwen(graph,workflow,settings,used);
  if(workflow.pose&&!workflow.qwen&&settings.control.type!=='off'){
    const image=workflow.pose.image;
    const ref=fitControl(graph,[image,0],settings.control,values,used.width,used.height,used);
    for(const f of workflow.features)if(f.source==='model'&&graph[f.id].inputs.image?.[0]===image)graph[f.id].inputs.image=ref;
  }
  applyFeatures(graph,workflow,settings,used);
  if (values.outputFactor) {
    if (!used.width||!used.height) throw Error('请先映射宽高，或在成图下方单独放大');
    finalResize(graph,outputSize(used.width,used.height,values.outputFactor));
    used.outputFactor=values.outputFactor;
  }
  return {graph, used, usedAssets};
}

export function historyImages(entry) {
  if (entry.status?.status_str === 'error') {
    const failure = [...(entry.status.messages ?? [])].reverse().find(([type]) => type === 'execution_error');
    throw new Error(failure?.[1]?.exception_message || 'ComfyUI 执行失败');
  }
  const images = Object.values(entry.outputs ?? {}).flatMap(output => output.images ?? []);
  return images.some(image => image.type === 'output') ? images.filter(image => image.type === 'output') : images;
}
