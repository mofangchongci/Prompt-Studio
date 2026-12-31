const assetKinds = {
  ckpt_name: ['checkpoints','整合模型'],
  unet_name: ['diffusion_models','扩散模型'],
  diffusion_model: ['diffusion_models','扩散模型'],
  diffusion_model_name: ['diffusion_models','扩散模型'],
  vae_name: ['vae','VAE'],
  control_net_name: ['controlnet','ControlNet 模型'],
  clip_vision_name: ['clip_vision','视觉编码器']
};

export function workflowModelSlots(graph={}) {
  const slots=[];
  for (const [node,item] of Object.entries(graph)) {
    for (const [input,value] of Object.entries(item.inputs ?? {})) {
      if (typeof value!=='string') continue;
      let kind=Object.hasOwn(assetKinds,input) ? assetKinds[input] : undefined;
      if (input==='model_name'&&item.class_type==='UpscaleModelLoader') kind=['upscale_models','放大模型'];
      if (input==='lllite_name') kind=['model_patches',item._meta?.title||'姿势控制模型'];
      if (/^clip_name(?:\d+)?$/u.test(input)) kind=['text_encoders','文本编码器'];
      if (input==='model_name' && /(?:UNet|Diffusion|Nunchaku).*Loader|Loader.*(?:UNet|Diffusion)/iu.test(item.class_type)) {
        kind=assetKinds.unet_name;
      }
      if (!kind) continue;
      const [folder,label]=kind;
      slots.push({key:JSON.stringify([node,input]),node,input,classType:item.class_type,folder,label,value,
        primary:folder==='checkpoints'||folder==='diffusion_models'});
    }
  }
  return slots;
}

function names(items) {
  if (!Array.isArray(items)) return [];
  return [...new Set(items.filter(item=>typeof item==='string'))];
}

function nodeChoices(definitions,type,input) {
  const schema=definitions[type]?.input;
  const entry=schema?.required?.[input] ?? schema?.optional?.[input];
  if (Array.isArray(entry?.[0])) return names(entry[0]);
  if (entry?.[0]==='COMBO') return names(entry[1]?.options);
  return undefined;
}

export async function readComfyCatalog(origin, profiles, request) {
  const graphs=profiles.map(profile=>({
    id:profile.id,graph:profile.workflow?.graph ?? {},mapping:profile.workflow?.mapping ?? {},
    slots:workflowModelSlots(profile.workflow?.graph)
  }));
  const folders=[...new Set(['loras','model_patches',...graphs.flatMap(workflow=>workflow.slots.map(slot=>slot.folder))])];
  const types=[...new Set(['KSampler',...graphs.flatMap(({graph,mapping,slots})=>[
    ...slots.map(slot=>slot.classType),
    graph[mapping.sampler?.node]?.class_type,graph[mapping.scheduler?.node]?.class_type
  ].filter(Boolean))])];
  const read=endpoint=>request(origin+endpoint,{timeoutMs:8000}).catch(()=>null);
  const [lists,schemas]=await Promise.all([
    Promise.all(folders.map(async folder=>[folder,await read('/models/'+encodeURIComponent(folder))])),
    Promise.all(types.map(async type=>[type,(await read('/object_info/'+encodeURIComponent(type)))?.[type]]))
  ]);
  if (!lists.some(([,items])=>Array.isArray(items)) && !schemas.some(([,schema])=>schema)) {
    throw new Error('无法从 ComfyUI 读取选项，请检查连接');
  }
  const available=Object.fromEntries(lists.map(([folder,items])=>[folder,names(items)]));
  const definitions=Object.fromEntries(schemas);
  const standard={sampler:nodeChoices(definitions,'KSampler','sampler_name') ?? [],
    scheduler:nodeChoices(definitions,'KSampler','scheduler') ?? []};
  return {
    refreshed:new Date().toISOString(),loras:available.loras,qPatches:available.model_patches.filter(x=>!/anima|lllite/i.test(x)),sampling:standard,
    profiles:Object.fromEntries(graphs.map(({id,graph,mapping,slots})=>[id,{
      assets:Object.fromEntries(slots.map(slot=>[slot.key,nodeChoices(definitions,slot.classType,slot.input) ?? available[slot.folder]])),
      sampling:Object.fromEntries(['sampler','scheduler'].map(key=>{
        const target=mapping[key];
        const choices=target ? nodeChoices(definitions,graph[target.node]?.class_type,target.input) : undefined;
        return [key,choices ?? standard[key]];
      }))
    }]))
  };
}
