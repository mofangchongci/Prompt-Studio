import {modelRecommendations,modelFolders,modelSourceLinks} from './model-downloads.mjs';

export function mountModelCenter({h,options,open,toast}){
  const desktop=window.studioDesktop;
  let selectedRoot,latest={phase:'idle'},unsubscribe;
  let modal=open('模型下载与 AI 安装',`<div class="stack">
    <div class="row">${modelSourceLinks.map(([label,url])=>`<a class="button" href="${h(url)}" target="_blank" rel="noopener">${h(label)}</a>`).join('')}</div>
    <p class="hint">选择推荐模型，或粘贴公开权重文件的下载地址。AI 分析安装清单与文件类型，由工作台下载到您选择的模型库。</p>
    <div class="card stack"><h3>推荐模型</h3>${modelRecommendations.map(model=>`<div class="stack model-download-choice">
      <label class="check"><input type="radio" name="modelChoice" value="${h(model.id)}"${model.id==='anima'?' checked':''}><strong>${h(model.name)}</strong></label>
      <div class="hint">${h(model.description)}</div>
      <details><summary>${model.files.length} 个模型文件</summary><ul class="skill-files">${model.files.map(file=>`<li>${h(file.folder+'/'+file.name)}</li>`).join('')}</ul></details>
      <div><a href="${h(model.page)}" target="_blank" rel="noopener">官方模型及工作流说明 ↗</a></div></div>`).join('')}
      <label class="check"><input type="radio" name="modelChoice" value="custom">自定义下载地址</label>
      <div class="stack" data-model-custom hidden>
        <label class="field">文件链接<input name="modelUrl" type="url" placeholder="https://huggingface.co/…/resolve/…"></label>
        <p class="hint">支持 Hugging Face 权重文件链接或 Civitai 的 api/download/models 下载链接。Civitai 文件需填写原文件名。</p>
        <label class="field">Civitai 文件名<input name="modelFilename" placeholder="example.safetensors"></label>
        <label class="field">文件类型<select name="modelFolder">${options([['auto','AI 自动识别'],...modelFolders],'auto')}</select></label>
      </div>
    </div>
    <div class="card stack" data-model-install-controls>
      <h3>安装目录</h3><div class="row"><button type="button" data-model-cmd="pick">选择模型库文件夹</button><span class="hint copytext" data-model-root>尚未选择</span></div>
      <p class="hint">建议选择 ComfyUI 的整个 models 根目录，软件会自动创建 checkpoints、diffusion_models、vae 等对应子目录。已存在的模型会被保留。</p>
      <div><button type="button" class="primary" data-model-cmd="start"${desktop?'':' disabled'}>AI 一键安装</button></div>
    </div>
    <div class="card stack install-status" data-model-progress></div>
    ${desktop?'':'<p class="hint">自动安装功能需要在桌面版中使用。</p>'}
  </div>`);
  const target=modal.querySelector('[data-model-progress]');
  const bytes=value=>Number.isFinite(value)?(value/1024**2).toFixed(1)+' MB':'';
  function render(value){
    if(!target.isConnected){unsubscribe?.();return;}
    latest=value;
    const pending=value.active||['paused','error'].includes(value.phase);
    for(const input of modal.querySelectorAll('input,select,[data-model-cmd="pick"],[data-model-cmd="start"]')) input.disabled=pending||!desktop;
    target.innerHTML=`<strong>${h(value.detail||'等待安装任务')}</strong>
      ${value.path?`<div class="hint copytext">${h(value.path)}</div>`:''}
      ${value.index?`<div class="hint">文件 ${h(value.index)} / ${h(value.count)} · ${h(value.file)}</div>`:''}
      ${value.active||value.phase==='paused'?`<progress max="1"${Number.isFinite(value.progress)?' value="'+Math.max(0,Math.min(1,value.progress))+'"':''}></progress><span class="hint">${h(bytes(value.bytes))}${value.total?' / '+h(bytes(value.total)):''}</span>`:''}
      ${value.advice?`<p class="copytext">${h(value.advice)}</p>`:''}
      ${value.error?`<p class="copytext">${h(value.error)}</p>`:''}
      ${value.results?`<ul class="skill-files">${value.results.map(file=>`<li>${h(file.folder+'/'+file.name)} · ${file.status==='existing'?'已有':'已安装'}</li>`).join('')}</ul>`:''}
      <div class="row">${value.phase==='downloading'?'<button data-model-cmd="pause">暂停</button>':''}
      ${['paused','error'].includes(value.phase)?'<button class="primary" data-model-cmd="resume">继续 / 重试</button>':''}
      ${pending?'<button class="danger" data-model-cmd="cancel">取消</button>':''}</div>`;
  }
  modal.onchange=()=>{modal.querySelector('[data-model-custom]').hidden=modal.querySelector('[name="modelChoice"]:checked').value!=='custom';};
  modal.onclick=async event=>{
    const button=event.target.closest('[data-model-cmd]');
    if(!button||!desktop)return;
    const command=button.dataset.modelCmd;
    try{
      button.disabled=true;
      if(command==='pick'){
        const root=await desktop.pickModelRoot();
        if(root){selectedRoot=root;modal.querySelector('[data-model-root]').textContent=root.path;}
      }else if(command==='start'){
        if(!selectedRoot) throw Error('请先选择安装目录');
        const field=name=>modal.querySelector('[name="'+name+'"]').value;
        render(await desktop.startModelInstall({token:selectedRoot.token,id:modal.querySelector('[name="modelChoice"]:checked').value,url:field('modelUrl'),filename:field('modelFilename'),folder:field('modelFolder')}));
      }else if(command==='pause') render(await desktop.pauseModelInstall());
      else if(command==='resume') render(await desktop.resumeModelInstall());
      else if(command==='cancel') render(await desktop.cancelModelInstall());
    }catch(error){toast(error.message);}finally{if(button.isConnected)button.disabled=command==='start'&&(latest.active||['paused','error'].includes(latest.phase));}
  };
  render(latest);
  if(desktop){
    unsubscribe=desktop.onModelStatus(render);
    void desktop.modelStatus().then(render).catch(error=>toast(error.message));
    modal.addEventListener('close',()=>unsubscribe?.(),{once:true});
  }
}
