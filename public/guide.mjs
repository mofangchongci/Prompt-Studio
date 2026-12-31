import {providerFields,providerChange} from './provider-fields.mjs';
import {providerOf} from './providers.mjs';

const steps=[['welcome','开始'],['api','AI 服务'],['comfy','ComfyUI'],['models','模型与工作流'],['create','创作与帮助']];
const variants=[['auto','AI 自动选择'],['nvidia','NVIDIA RTX · CUDA 13'],['nvidia_legacy','较旧 NVIDIA · CUDA 12.6'],['nvidia_arm','NVIDIA · Windows ARM64'],['amd','AMD Radeon'],['intel','Intel GPU'],['cpu','CPU 模式（速度较慢）']];

export function mountGuide({h,options,open,action,state,toast,showSettings,showModelCenter},initialStep='welcome') {
  let step=steps.some(([key])=>key===initialStep)?initialStep:'welcome';
  let modal,selection,selectedVariant='auto';
  let latest={phase:'idle',active:false};
  let subscribed;
  const desktop=window.studioDesktop;
  const btn=(text,command,style='')=>`<button type="button" class="${style}" data-guide-action="${command}">${text}</button>`;
  const link=(text,url)=>`<a class="button" href="${h(url)}" target="_blank" rel="noopener">${text}</a>`;
  function renderInstall(value=latest) {
    latest=value;
    const target=modal?.querySelector('[data-guide-install-status]');
    if (!target) return;
    target.innerHTML=`<div class="stack"><strong>${h(value.detail??'请选择安装目录。')}</strong>${value.path?`<p class="hint copytext">${h(value.path)}</p>`:''}
      ${value.active?(value.progress==null?'<progress aria-label="安装进度"></progress>':`<progress aria-label="安装进度" max="1" value="${Math.max(0,Math.min(1,value.progress))}"></progress>${value.total?`<span class="tiny">${Math.round((value.bytes??0)/1024**2)} / ${Math.round(value.total/1024**2)} MB</span>`:''}`):''}
      ${value.advice?`<p class="hint copytext">AI 安装分析 · ${h(value.advice)}</p>`:''}
      ${value.error?`<p class="task-error copytext">${h(value.error)}</p>`:''}${value.diagnosis?`<p class="copytext">AI 故障分析 · ${h(value.diagnosis)}</p>`:''}${value.url?`<span class="pill">${h(value.url)}</span>`:''}</div>`;
    for (const control of modal.querySelectorAll('[data-guide-action="pick-new"],[data-guide-action="pick-existing"],[data-guide-action="install"]')) control.disabled=value.active||control.dataset.guideAction==='install'&&!selection;
    const cancel=modal.querySelector('[data-guide-action="cancel-install"]');if(cancel) cancel.hidden=!value.active||value.phase==='starting';
  }
  function content() {
    const data=state(),provider=providerOf(data.connection?.provider);
    if (step==='welcome') return `<div class="guide-intro stack"><h3>欢迎使用 Prompt Studio</h3><p class="copytext">用 AI 理解构想、撰写提示词，让 ComfyUI 生成图片。四个环节可以独立完成，也可以跟随向导依次配置。</p>
      <div class="guide-checklist"><div><b>1</b><span>对话与识图模型</span><small>${data.keySet?'已有 API 配置':'等待配置'}</small></div><div><b>2</b><span>ComfyUI 安装与连接</span><small>${data.comfyInstall?'已绑定便携版':'检测或安装'}</small></div><div><b>3</b><span>模型与工作流</span><small>${data.profiles?.some(p=>p.workflow)?'已有工作流':'导入工作流'}</small></div><div><b>4</b><span>开始创作</span><small>单图 / 故事 / 角色</small></div></div>
      <p class="hint">如果已有 ComfyUI 或 API，可以直接进入对应环节。帮助中心始终可以从左侧打开。</p></div>`;
    if (step==='api') return `<div class="stack"><h3>获取 API 与连接 AI</h3><p class="hint">先配置用于对话、写词和安装分析的模型；图片理解可选择不同的服务。</p>
      <form class="card stack" data-guide-form="connection"><h3>对话与写词 API</h3>${providerFields({h,options,config:data.connection,keySet:data.keySet})}<div class="row"><button class="primary" type="submit">保存 AI 设置</button><button type="submit" data-test-after>保存并测试 AI</button></div></form>
      <form class="card stack" data-guide-form="visionConnection"><h3>识图 API（可选）</h3>${providerFields({h,options,vision:true,config:data.vision,keySet:data.visionKeySet})}<div class="row"><button type="submit">保存识图设置</button><button type="submit" data-test-after>保存并测试识图</button></div><p class="hint copytext" data-guide-vision-result></p></form>
      <p class="hint">API 调用可能按量付费。请参考服务商控制台的额度、模型 ID 和访问区域。当前服务商为 ${h(provider.label)}。</p></div>`;
    if (step==='comfy') return `<div class="stack"><h3>安装和连接 ComfyUI</h3><div class="card stack"><h3>已有 ComfyUI</h3><p class="hint">确认 ComfyUI 已启动，通常本机访问地址为 http://127.0.0.1:8188。远程服务填写对应地址。</p><form class="row" data-guide-form="comfyAddress"><input type="url" name="comfy" aria-label="ComfyUI 服务地址" required value="${h(data.connection.comfy)}"><button type="submit">保存并检测连接</button></form>${desktop?`<div class="row">${btn('启动已配置的 ComfyUI','start-comfy')}${btn('绑定已有便携版目录','pick-existing')}</div>`:''}</div>
      <div class="card stack"><div class="row"><h3 class="grow">AI 自动安装（Windows）</h3>${desktop?'':'<span class="pill">需要桌面版</span>'}</div><p class="copytext">AI 分析本机硬件和官方安装包类型，软件下载、校验并解压官方便携版，配置地址并尝试启动。便携版已包含 Python 和主要依赖。安装包体积较大，模型权重随后单独导入。</p>
      ${desktop?`<label class="field">安装包类型<select data-guide-variant>${options(variants,selectedVariant)}</select></label><div class="row">${btn('选择安装目录','pick-new','primary')}<span data-guide-path class="hint copytext">${h(selection?.path??'请选择父目录，将创建 ComfyUI-Portable 子文件夹。')}</span></div><div class="row">${btn(selection?.existing?'绑定并启动':'AI 帮我安装并启动','install','primary')}${btn('取消安装','cancel-install','subtle')}</div><div class="install-status" data-guide-install-status></div>`:'<p class="hint">请从 Prompt Studio 桌面应用打开安装助手。</p>'}</div>
      <div class="card stack"><h3>手动安装</h3><ol><li>在官方发布页面按显卡选择 Windows 便携包。</li><li>使用 7-Zip 等工具解压到希望使用的磁盘。</li><li>启动对应显卡的运行脚本，等待本机地址出现，或在上方绑定便携版目录。</li></ol><div class="row">${link('官方安装教程','https://docs.comfy.org/installation/comfyui_portable_windows')}${link('下载官方安装包','https://github.com/Comfy-Org/ComfyUI/releases/latest')}${link('7-Zip','https://7-zip.org/')}</div></div></div>`;
    if (step==='models') return `<div class="stack"><h3>导入模型与配置工作流</h3><div class="card stack"><h3>1. 下载和放置模型</h3><p class="copytext">依照所选模型的官方说明，把扩散模型、文本编码器和 VAE 放入 ComfyUI 的对应 models 子目录。Anima 官方页面提供模型组件和参考工作流。</p><div class="row">${btn('打开模型下载 / AI 安装','model-center','primary')}${link('Anima 模型与安装说明','https://huggingface.co/circlestone-labs/Anima')}${link('ComfyUI 文档','https://docs.comfy.org/')}</div></div><div class="card stack"><h3>2. 绑定工作流</h3><p class="copytext">在 ComfyUI 中导入工作流，导出 API 格式 JSON，然后在工作台的「工作流」中导入。确认正向词、负向词、步数、CFG、种子与尺寸等映射，刷新模型列表。</p>${btn('打开工作流设置','settings-workflow','primary')}</div><div class="card stack"><h3>3. LoRA、模型写法、Skill</h3><p class="copytext">模型档案用于区分不同底模和参数。LoRA 文件放进 ComfyUI 的 loras 目录，在软件刷新后选择文件、触发词与权重。Skill 请选择包含 SKILL.md 的整个文件夹。可设置采样预设和质量词补齐。</p><div class="row">${btn('模型档案','settings-profiles')}${btn('LoRA 管理','settings-loras')}${btn('Skill 管理','settings-skills')}</div></div></div>`;
    return `<div class="stack"><h3>从构想到第一张图</h3><div class="guide-cards"><div class="card stack"><h3>单图创作</h3><p class="copytext">输入构想或粘贴参考图，生成适合当前模型的正负提示词。检查参数后点生成图片；需要修改可用「按要求重写」。</p></div><div class="card stack"><h3>故事续写</h3><p class="copytext">输入开篇，点「继续」或告诉 AI 下一段怎么写。想配图时在正文下点「拆分镜」，可选部分原文和幕数。完成后查看分镜，勾选画面出图，再点「返回故事」继续创作。</p></div><div class="card stack"><h3>角色对话</h3><p class="copytext">导入角色卡，选择对话预设、世界书和正则。发送消息或图片，按右侧自动出图方式为对话添加插图。</p></div></div><h3>常见问题</h3><details><summary>API 返回 401 / 403 / 429</summary><p class="copytext">检查服务商、API 地址、密钥、余额及模型权限；429 通常需要稍后重试或检查额度。</p></details><details><summary>模型找不到 / 返回 404</summary><p class="copytext">API 模型应填写服务商公布的完整 ID。ComfyUI 模型放入对应文件夹后刷新选项，检查工作流的模型加载节点。</p></details><details><summary>ComfyUI 无法连接 / 生图失败</summary><p class="copytext">先检查连接地址与启动状态，再检查工作流节点是否完整、模型文件是否已安装，以及显存、分辨率和采样设置。桌面启动日志保存在工作台的数据目录。</p></details><details><summary>识图失败</summary><p class="copytext">确认视觉模型支持图片输入，在连接设置中测试识图。共享 API 使用与对话相同的地址和密钥。</p></details><p class="hint">完成向导后，左侧的「新手引导 / 帮助中心」可以随时重新查看。</p></div>`;
  }
  function draw() {
    const index=steps.findIndex(([key])=>key===step);
    modal=open('新手引导与帮助中心',`<div class="stack"><select data-language aria-label="Language / 界面语言"><option value="zh-CN" translate="no">简体中文</option><option value="en" translate="no">English</option></select><nav class="guide-tabs" aria-label="引导步骤">${steps.map(([key,label],i)=>`<button type="button" data-guide-step="${key}" class="${key===step?'on':''}">${i+1}. ${label}</button>`).join('')}</nav>${content()}<footer class="guide-footer"><span class="tiny">${index+1} / ${steps.length}</span>${btn('跳过向导','skip','subtle')} ${index>0?btn('上一步','previous'):''}${index===steps.length-1?btn('完成引导','finish','primary'):btn('下一步','next','primary')}</footer></div>`);
    if (step==='api') for (const details of modal.querySelectorAll('.provider-guide')) details.open=true;
    if (step==='comfy') renderInstall();
    modal.onchange=event=>{if(providerChange(event.target,h,state().apiProfiles))return;if(event.target.hasAttribute('data-guide-variant')) selectedVariant=event.target.value;};
    modal.onsubmit=async event=>{
      if (!event.target.dataset.guideForm) return;
      event.preventDefault();const submit=event.submitter;
      try {
        if(submit)submit.disabled=true;
        const form=event.target,kind=form.dataset.guideForm,values=Object.fromEntries(new FormData(form));
        if (kind==='comfyAddress') {await action({op:'connection',...state().connection,comfy:values.comfy});await action({op:'testComfy'});toast('ComfyUI 连接成功');return;}
        if (!values.key)delete values.key;
        await action({op:kind,...values,...(kind==='connection'?{comfy:state().connection.comfy}:{})});
        if (submit?.hasAttribute('data-test-after')) {
          const result=await action({op:kind==='connection'?'testAI':'testVision'});
          toast(result.message);if(result.analysis) form.querySelector('[data-guide-vision-result]').textContent=result.analysis;
        } else toast('已保存 API 配置');
        if(kind==='connection') {const visionField=modal.querySelector('form[data-guide-form="visionConnection"] [name="model"]');if(visionField&&state().vision.mode==='shared')visionField.value=state().vision.model;}
        form.querySelector('[name="key"]').value='';
      }catch(error){toast(error.message);}finally{if(submit)submit.disabled=false;}
    };
    modal.onclick=async event=>{
      const tab=event.target.closest('[data-guide-step]');if(tab){step=tab.dataset.guideStep;draw();return;}
      const control=event.target.closest('[data-guide-action]');if(!control)return;
      const command=control.dataset.guideAction;
      try {
        if(command==='next'||command==='previous'){step=steps[index+(command==='next'?1:-1)][0];draw();return;}
        if(command==='skip'||command==='finish'){await action({op:'onboarding',done:true});modal.close();return;}
        if(command==='model-center'){subscribed?.();subscribed=undefined;showModelCenter?.();return;}
        if(command.startsWith('settings-')){subscribed?.();subscribed=undefined;showSettings(command.slice(9));return;}
        if(command==='start-comfy'){await desktop.startComfy();toast('正在启动已配置的 ComfyUI');return;}
        if(command==='pick-new'||command==='pick-existing'){
          selection=await desktop.pickInstallDirectory(command==='pick-existing');if(selection)draw();return;
        }
        if(command==='install'&&selection){control.disabled=true;const value=await desktop.startInstall(selection.token,selectedVariant);selection=undefined;renderInstall(value);return;}
        if(command==='cancel-install'){renderInstall(await desktop.cancelInstall());return;}
      }catch(error){toast(error.message);if(command==='install')control.disabled=false;}finally{if(control.isConnected&&command!=='install')control.disabled=false;}
    };
  }
  draw();
  if(desktop?.onInstallStatus){subscribed=desktop.onInstallStatus(value=>{renderInstall(value);if(value.phase==='done')toast('ComfyUI 已安装并连接成功');});void desktop.installStatus().then(renderInstall).catch(()=>{});}
  modal.addEventListener('close',()=>subscribed?.(),{once:true});
}
