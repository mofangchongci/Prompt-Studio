import {providerOf,providerOptions,protocolOptions} from './providers.mjs';

export function providerGuide(id,h) {
  const p=providerOf(id);
  return `<p class="copytext">${h(p.guide)}</p><div class="row">${p.keyUrl?`<a class="button" href="${h(p.keyUrl)}" target="_blank" rel="noopener">${id==='ollama'?'获取 Ollama':'获取 API Key'}</a>`:''}<a class="button" href="${h(p.docs)}" target="_blank" rel="noopener">官方接口文档</a></div>`;
}

export function providerFields({h,options,config,vision=false,keySet=false}) {
  const id=config.provider??(vision?'custom':'deepseek');
  const label=vision?'识图服务商':'AI 服务商';
  const keyLabel=vision?'独立识图 API Key':'API Key';
  const endpoint=vision?'endpoint':'deepseek',model=vision?'model':'aiModel';
  const address=vision?'独立 API 地址':'API 地址';
  const modelLabel=vision?'视觉模型名称':'对话模型';
  return `<div class="stack" data-provider-fields="${vision?'vision':'text'}">
    ${vision?`<label class="field">识图连接方式<select name="mode" data-vision-mode>${options([['shared','沿用对话 API 的服务商、地址及密钥'],['independent','使用独立视觉模型']],config.mode??'shared')}</select></label>`:''}
    <div class="stack" data-provider-independent${vision&&config.mode==='shared'?' hidden':''}>
      <div class="grid2"><label class="field">${label}<select name="provider" data-provider-select>${options(providerOptions,id)}</select></label>
      <label class="field">API 协议<select name="protocol">${options(protocolOptions,config.protocol??providerOf(id).protocol)}</select></label></div>
      <label class="field">${address}<input type="url" name="${endpoint}" value="${h(config[endpoint])}" placeholder="https://…/v1"></label>
      <label class="field">${keyLabel}<input type="password" name="key" autocomplete="new-password" placeholder="${keySet?'已配置，留空沿用对应服务商密钥':'填入对应 API Key（本地无鉴权服务可留空）'}"></label>
      <details class="provider-guide"><summary>如何获取 ${h(providerOf(id).label)} API</summary><div class="stack" data-provider-guide>${providerGuide(id,h)}</div></details>
    </div>
    ${modelPicker(model,`<label class="field">${modelLabel} ID<input name="${model}" value="${h(config[model])}" placeholder="填写服务商提供的完整模型 ID" required></label>`)}
    ${vision?'<p class="hint">共享模式使用当前对话 API；可单独指定支持图像输入的模型。独立模式可切换另一家服务商。</p>':'<p class="hint">模型 ID 和 API 地址可按服务商控制台修改。不同服务商及地址的密钥独立保存。</p>'}
  </div>`;
}

export function providerChange(input,h,saved={}) {
  const scope=input.closest('[data-provider-fields]');
  if (!scope) return false;
  if (input.hasAttribute('data-vision-mode')) {
    scope.querySelector('[data-provider-independent]').hidden=input.value==='shared';
    return true;
  }
  if (!input.hasAttribute('data-provider-select')) return false;
  const p=providerOf(input.value),vision=scope.dataset.providerFields==='vision';
  const previous=saved[vision?'vision':'text']?.[input.value];
  scope.querySelector('[name="protocol"]').value=previous?.protocol??p.protocol;
  scope.querySelector(`[name="${vision?'endpoint':'deepseek'}"]`).value=previous?.endpoint??p.endpoint;
  scope.querySelector(`[name="${vision?'model':'aiModel'}"]`).value=previous?.model??(vision?p.vision:p.model);
  scope.querySelector('[name="key"]').value='';
  scope.querySelector('[name="key"]').placeholder='填写该服务商密钥；已保存可留空';
  const guide=scope.querySelector('[data-provider-guide]');guide.innerHTML=providerGuide(input.value,h);
  scope.querySelector('details summary').textContent='如何获取 '+p.label+' API';
  return true;
}

export function modelPicker(field,markup){
 return `<div class="stack model-picker" data-model-picker="${field}">
 <div class="row"><button type="button" class="small" data-list-models>获取模型列表</button><span class="hint" role="status"></span></div>
 <div hidden data-model-results><input type="search" aria-label="筛选模型" placeholder="搜索模型 ID"><select aria-label="选择 API 模型"></select></div>
 ${markup}</div>`;
}

export function installModelPicker(action){
 const reset=box=>{
   if(!box)return;
   box.querySelector('[data-model-results]').hidden=true;
   box.querySelector('[role=status]').textContent='';
   box.querySelector('[data-list-models]').textContent='获取模型列表';
   box.dataset.request='';
 };
 document.addEventListener('input',({target:t})=>{
   if(['key','mode','deepseek','endpoint','provider','protocol'].includes(t.name))
     reset(t.closest('[data-provider-fields]')?.querySelector('[data-model-picker]'));
 });
 document.addEventListener('change',({target:t})=>{
   if(t.matches(' :is(#bk,[data-model-scope]) select[name$="Api"]')){
     const input=t.closest('#bk,[data-model-scope]').querySelector('[name="'+t.name.slice(0,-3)+'Model"]');
     if(input){reset(input.closest('[data-model-picker]'));input.value=''}
   }
 });
 document.addEventListener('click',async e=>{
   const button=e.target.closest('[data-list-models]');if(!button)return;
   const box=button.closest('[data-model-picker]'),scope=box.closest('[data-provider-fields]');
   const field=box.dataset.modelPicker,input=box.querySelector('[name="'+field+'"]');
   const panel=box.querySelector('[data-model-results]'),filter=panel.querySelector('input'),list=panel.querySelector('select'),note=box.querySelector('[role=status]');
   const request={op:'aiModels'},token=crypto.randomUUID();
   if(scope){
     const get=k=>scope.querySelector('[name="'+k+'"]')?.value,vision=scope.dataset.providerFields==='vision';
     if(!vision||get('mode')!=='shared')Object.assign(request,{vision,key:get('key'),endpoint:get(vision?'endpoint':'deepseek'),provider:get('provider'),protocol:get('protocol')});
   }else request.profile=box.closest('#bk,[data-model-scope]').querySelector('[name="'+field.slice(0,-5)+'Api"]').value;
   button.disabled=true;note.textContent='正在读取…';panel.hidden=true;box.dataset.request=token;
   try{
     const {models}=await action(request);
     if(box.dataset.request!==token||!box.isConnected)return;
     const draw=()=>{
       const matches=models.filter(x=>x.toLowerCase().includes(filter.value.trim().toLowerCase()));
       list.replaceChildren(new Option(matches.length?'选择模型 · '+matches.length+' 项':'无匹配模型',''),...matches.map(x=>new Option(x,x)));
       if(matches.includes(input.value))list.value=input.value;
     };
     list.onchange=()=>{if(list.value){input.value=list.value;input.dispatchEvent(new Event('input',{bubbles:true}))}};
     filter.oninput=draw;filter.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
     filter.value='';draw();panel.hidden=false;
     button.textContent='刷新模型';note.textContent='选择后请保存，能力以服务商为准';
   }catch(err){if(box.dataset.request===token)note.textContent=err.message}
   finally{button.disabled=false}
 });
}
