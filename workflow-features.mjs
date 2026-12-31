const detailWidgets='guide_size guide_size_for max_size seed _ steps cfg sampler_name scheduler denoise feather noise_mask force_inpaint bbox_threshold bbox_dilation bbox_crop_factor sam_detection_hint sam_dilation sam_threshold sam_bbox_expansion sam_mask_hint_threshold sam_mask_hint_use_negative drop_size wildcard cycle inpaint_model noise_mask_feather tiled_encode tiled_decode'.split(' ');

// LiteGraph stores widget values by position, including a UI-only seed action.
export function fromCanvas(doc) {
  const links=new Map(doc.links.map(link=>Array.isArray(link)?[link[0],[String(link[1]),link[2]]]:[link.id,[String(link.origin_id),link.origin_slot]]));
  const graph=Object.create(null);
  for(const node of doc.nodes) {
    const type=node.type;
    if (['Note','MarkdownNote','Fast Groups Bypasser (rgthree)'].includes(type)) continue;
    const inputs=Object.create(null);
    const widgets=(node.inputs??[]).filter(i=>i.widget).map(i=>i.name);
    const names=type==='FaceDetailer'?detailWidgets:widgets;
    const values=node.widgets_values??[];
    if (/Power Lora Loader/.test(type)) {
      let slot=0;
      for (const row of values) if (row?.lora) inputs['lora_'+(++slot)]=row;
    } else {
      if (!names.length&&values.length&&type!=='PreviewImage') throw Error('暂不支持画布节点 '+type+'，请改用 API 格式导出');
      let index=0;
      for (const name of names) {
        if (name!=='_'&&values[index]!==undefined) inputs[name]=values[index];
        index++;
        if (['seed','noise_seed'].includes(name)&&type!=='FaceDetailer'&&typeof values[index]==='string') index++;
      }
    }
    const size=type==='EmptyLatentImage'?{width:inputs.width,height:inputs.height}:{};
    for (const input of node.inputs??[]) if(input.link!=null) {
      const link=links.get(input.link);
      if (!link) throw Error('工作流连线缺失：'+input.name);
      inputs[input.name]=link;
    }
    graph[node.id]={class_type:type,inputs,_meta:{...size,title:node.title||type,disabled:[2,4].includes(node.mode)}};
  }
  // The desktop builds these native switch branches from the per-chat controls.
  if(doc.extra?.qwenAcceleration===1&&graph[14]?.class_type==='KSampler'&&graph[59]?.class_type==='ComfySwitchNode'){
    graph[15].inputs.samples=['14',0];
    if(graph[14].inputs.model?.[0]==='47')graph[14].inputs.model=['31',0];
    for(const n of doc.nodes)if(n.properties?.studioAcceleration)delete graph[n.id];
  }
  return graph;
}

export function detectFeatures(graph) {
  const features=[];
  let pose;
  for (const [id,node] of Object.entries(graph)) {
    const {class_type:type,inputs}=node;
    const detector=graph[inputs.bbox_detector?.[0]]?.inputs?.model_name;
    const hint=[node._meta?.title,detector,inputs.lllite_name].join(' ');
    let label,source,fields=[];
    if (['FaceDetailer','HandDetailer','FootDetailer'].includes(type)&&Array.isArray(inputs.image)) {
      label=/hand|手部/i.test(hint+type)?'手部修复':/foot|feet|脚部/i.test(hint+type)?'脚部修复':'脸部修复';
      source='image';fields=['denoise','steps','cfg','bbox_threshold'];
    } else if (['ImageUpscaleWithModel','ImageScaleBy','ImageScale'].includes(type)&&Array.isArray(inputs.image)) {
      label='超清放大';source='image';fields=['scale_by'];
    } else if (type==='AnimaLLLiteApply_sdscripts'&&Array.isArray(inputs.model)&&Array.isArray(inputs.image)) {
      const image=inputs.image[0];
      const loader=graph[image];
      if (!['VNCCS_PoseStudio','LoadImage'].includes(loader?.class_type)) continue;
      if (!pose) {
        let initial;
        if (loader.class_type==='VNCCS_PoseStudio') {
          try {const p=JSON.parse(loader.inputs.pose_data);initial=p.characters?.[0]?.poses?.[p.activeTab||0];} catch {}
          // Pose Studio is a browser renderer. Send the editor capture as a regular input image.
          graph[image]={class_type:'LoadImage',inputs:{image:''},_meta:{title:'3D 姿势图'}};
        }
        pose={image,initial};
      }
      if (image!==pose.image) continue;
      const outline=/outline|any[ -]?test|轮廓/i.test(hint);
      label=outline?'极限轮廓辅助':'3D 姿势主控';source='model';
      if (!outline) pose.main=id;
      fields=['strength','start_percent','end_percent'];
    } else continue;
    features.push({id,label,source,enabled:!node._meta?.disabled,
      fields:fields.filter(key=>typeof inputs[key]==='number').map(key=>({key,value:inputs[key]}))});
  }
  if (pose) {
    pose.main??=features.find(f=>f.source==='model').id;
    for (const node of Object.values(graph)) {
      if (!/^Empty.*Latent/.test(node.class_type)) continue;
      for (const key of ['width','height']) {
        const parent=graph[node.inputs[key]?.[0]];
        if (parent?.class_type==='GetImageSize'&&parent.inputs.image?.[0]===pose.image) node.inputs[key]=node._meta?.[key]??(key==='width'?768:1152);
      }
    }
  }
  return {features,pose};
}

export function applyFeatures(graph,workflow,settings,used) {
  if (!workflow.features?.length) return;
  let controls=0;
  for (const {id,label,source,enabled,fields} of workflow.features) {
    const inputs=graph[id].inputs;
    const key='module_'+id;
    const on=(source!=='model'||settings.control.type!=='off')&&(settings.params[key]??enabled);
    used[key]=!!on;
    if (!on) {
      for (const node of Object.values(graph)) for (const [name,value] of Object.entries(node.inputs)) {
        if (Array.isArray(value)&&String(value[0])===id) {
          if (value[1]!==0) throw Error(label+' 的附加输出被其他节点使用，无法自动跳过');
          node.inputs[name]=inputs[source];
        }
      }
      delete graph[id];
      continue;
    }
    if (source==='model') controls++;
    for (const field of fields) {
      const param=key+'_'+field.key;
      const value=workflow.pose?.main===id&&field.key==='strength'?(settings.params.controlStrength??inputs.strength):(settings.params[param]??inputs[field.key]);
      if (!Number.isFinite(value)) throw Error(label+' 参数无效');
      inputs[field.key]=used[param]=value;
    }
    if (source==='model'&&(inputs.start_percent<0||inputs.end_percent>1||inputs.start_percent>=inputs.end_percent))throw Error(label+' 控制区间需要满足 0 ≤ 开始 < 结束 ≤ 1');
    if (inputs.start_percent>inputs.end_percent) throw Error(label+' 起始比例不能超过结束比例');
  }
  if (workflow.pose&&!workflow.qwen&&settings.control.type!=='off'&&!controls) throw Error('请开启姿势主控或轮廓辅助，或关闭 ControlNet');
  // Trace only ancestors of final saves. This removes disabled detectors, SAM and preview branches.
  const outputs=Object.keys(graph).filter(id=>graph[id].class_type==='SaveImage');
  if (!outputs.length) return;
  const keep=new Set();
  function visit(id) {
    if (keep.has(id)) return;
    if (!graph[id]) throw Error('工作流缺少节点 '+id);
    keep.add(id);
    for (const value of Object.values(graph[id].inputs)) if(Array.isArray(value)&&value.length===2&&typeof value[0]==='string'&&Number.isInteger(value[1])) visit(value[0]);
  }
  outputs.forEach(visit);
  for(const id of Object.keys(graph)) if(!keep.has(id)) delete graph[id];
}
