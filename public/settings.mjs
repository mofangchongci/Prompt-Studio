import {fields, parameterFields, defaultParams, visuals} from './shared.mjs';
import {instructionGroups, instructionText, qualityModes} from './instructions.mjs';
import {droppedSkillFolder, pickedSkillFolder, encodeSkillFolder} from './skill-import.mjs';
import {catalogChoices, pickCatalogFile} from './catalog-controls.mjs';
import {providerFields,providerChange} from './provider-fields.mjs';

export function mountSettings(env, initialTab='connections') {
  const {h, options, action, open, state, toast, current, fileData}=env;
  let tab=initialTab;
  let profileId=current()?.profileId ?? state().profiles[0]?.id;
  let presetId='';
  let loraId='';
  let sampleId='';
  let instructionGroup=({single:0,story:1,role:2})[current()?.mode] ?? 0;
  let instructionKey=instructionGroups[instructionGroup].items[0][0];
  const instructionDrafts=new Map();
  const instructionDraftKey=(versionId,key)=>versionId+':'+key;
  let importingSkill=false;
  const button=(label,kind='')=>`<button class="${kind}" type="submit">${label}</button>`;
  const input=(name,label,value='',type='text',placeholder='')=>`<label class="field">${label}<input name="${name}" type="${type}" value="${h(value)}" placeholder="${h(placeholder)}"${type==='number'?' step="any"':''}></label>`;
  const textarea=(name,label,value='',rows=5)=>`<label class="field">${label}<textarea name="${name}" rows="${rows}">${h(value)}</textarea></label>`;
  const check=(name,label,enabled)=>`<label class="check"><input name="${name}" type="checkbox"${enabled?' checked':''}>${label}</label>`;
  const file=(type,accept,text,multiple=false)=>`<label class="drop" data-drop="${type}">${text}<input type="file" data-file="${type}" accept="${accept}"${multiple?' multiple':''}></label>`;
  const params=(values,keys=parameterFields)=>keys.map(key=>{
    if (['sampler','scheduler'].includes(key)) {
      const choices=state().catalog?.profiles?.[profileId]?.sampling?.[key] ?? state().catalog?.sampling?.[key];
      return `<label class="field">${fields[key].label}<select name="${key}">${options(catalogChoices(choices,values[key],'沿用现有值'),values[key] ?? '')}</select></label>`;
    }
    return input(key,fields[key].label,values[key],fields[key].kind==='number'?'number':'text',defaultParams[key]);
  }).join('');
  const refreshButton='<button type="button" class="small" data-catalog-refresh>刷新选项</button>';
  const pairs=record=>Object.entries(record);

  function getProfile() {return state().profiles.find(profile=>profile.id===profileId);}
  const assetChoices=(id,key)=>state().catalog?.profiles?.[id]?.assets?.[key] ?? [];
  const installedLoras=()=>state().catalog?.loras ?? [];

  function workflowAssets(workflow) {
    return (workflow.modelSlots ?? []).map(slot=>`<div class="form-row">
      <label class="field">${h(slot.label)} · 节点 ${h(slot.node)}
        <select data-workflow-asset="${h(slot.key)}">${options(catalogChoices(assetChoices(profileId,slot.key),slot.value),slot.value)}</select>
      </label>
      ${window.studioDesktop?`<button type="button" class="small" data-pick-workflow="${h(slot.key)}">从文件夹选择</button>`:''}
    </div>`).join('');
  }

  function content() {
    if (tab==='connections') {
      const conn=state().connection;
      const vision=state().vision??{mode:'shared',endpoint:'https://api.deepseek.com',model:'deepseek-flash'};
      return `<div class="stack"><form class="stack" data-settings="connection">
        <h3>对话与写词 API</h3>
        ${providerFields({h,options,config:conn,keySet:state().keySet})}
        <h3>ComfyUI</h3>
        ${input('comfy','ComfyUI 服务地址',conn.comfy,'url')}
        <div class="row">${button('保存连接','primary')}<button type="button" data-test="testAI">测试 AI API</button><button type="button" data-test="testComfy">测试 ComfyUI</button><button type="button" class="subtle" data-test="clearKey">清除当前密钥</button>${'<button type="button" data-cmd="guide" data-value="comfy">安装 / 连接指南</button>'}</div>
        <p class="hint">连接测试使用已保存的设置，并发送一条简短请求。</p>
      </form><form class="card stack" data-settings="searchConfig">
        <h3>联网搜索</h3>
        <label class="field">搜索服务<select name="provider" data-search-mode>${options([['auto','自动 · 优先当前 AI，免密钥搜索备用'],['wiki','仅中文维基百科 · 免密钥'],['tavily','自选 · Tavily']],state().searchProvider)}</select></label>
        <p class="hint">自动模式沿用当前 AI 的密钥。原生搜索不可用或没有来源时，依次尝试 Bing 网页和中文维基百科。无需另配搜索密钥。各对话单独开关，开启后会将 AI 提炼的关键词发送给搜索服务，AI 调用及原生搜索可能计费。请避免在敏感对话中开启。</p>
        <div data-search-key ${state().searchProvider==='tavily'?'':'hidden'}>
          ${input('key','Tavily API Key','','password',state().searchKeySet?'已保存，留空不更换':'仅手动选择 Tavily 时需要')}
          <a href="https://app.tavily.com/" target="_blank" rel="noopener noreferrer">获取 Tavily Key</a>
          ${state().searchKeySet?'<button type="button" data-test="clearSearchKey">清除密钥并改用自动搜索</button>':''}
        </div>
        <div>${button('保存搜索设置','primary')}</div>
      </form><form class="card stack" data-settings="visionConnection">
        <h3>识图 API</h3>
        ${providerFields({h,options,config:vision,vision:true,keySet:state().visionKeySet})}
        <p class="hint">图片仅在提交含参考图的任务或测试识图时发送给选定的服务。</p>
        <div class="row">${button('保存识图设置','primary')}<button type="button" data-test="testVision">测试识图</button><button type="button" class="subtle" data-test="clearVisionKey">清除独立密钥</button></div>
        <p class="hint copytext" data-vision-test-result hidden></p>
      </form></div>`;
    }
    if (tab==='presets') {
      const preset=state().presets.find(item=>item.id===presetId);
      return `<div class="stack">
        <label class="field">破甲预设<select data-settings-pick="preset">${options([['','新建预设'],...state().presets.map(item=>[item.id,item.name])],presetId)}</select></label>
        <form class="stack" data-settings="preset">
          ${input('name','名称',preset?.name)}
          ${textarea('text','发送给 AI 的全局指令',preset?.text,9)}
          <div class="row">${button('保存预设','primary')}${preset?'<button type="button" class="danger" data-delete="preset">删除</button>':''}</div>
        </form>
        ${file('preset','.md,.txt,.json','拖入文本或 JSON 预设来编辑')}
      </div>`;
    }
    if (tab==='instructions') {
      const group=instructionGroups[instructionGroup];
      const version=state().instructionVersions.find(item=>item.id===state().activeInstructionVersion);
      const choices=state().instructionVersions.map(item=>[item.id,item.name+(item.remark?'（'+item.remark+'）':'')]);
      const custom=Object.hasOwn(state().instructions ?? {},instructionKey);
      const text=instructionDrafts.get(instructionDraftKey(version.id,instructionKey))??instructionText(state().instructions,instructionKey,state().instructionDefaults);
      return `<div class="stack">
        <div class="card stack">
          <label class="field">当前内置提示词版本<select data-instruction-version-select>${options(choices,version.id)}</select></label>
          <div class="row"><strong>${h(version.name)}</strong><span class="tiny">${version.count} 项提示词 · ${version.edited} 项已修改</span><span class="pill">使用中</span></div>
          <p class="hint">${h(version.description)}。切换即应用于所有内置提示词环节，已提交任务使用提交时的版本。</p>
          <details><summary>创建新版本</summary>
            <form class="stack" data-settings="instructionVersionNew">
              ${input('name','新版本名称','','text','例如 我的水彩版')}
              <label class="field">复制自<select name="sourceId">${options(choices,version.id)}</select></label>
              <div>${button('创建并启用','primary')}</div>
              <p class="hint">复制所选版本已保存的整套提示词，之后可以独立编辑。</p>
            </form>
          </details>
          <div class="row"><button type="button" data-instruction-version-reset data-version-id="${h(version.id)}">恢复整套默认</button>${version.builtIn?'':`<button type="button" class="danger" data-instruction-version-remove data-version-id="${h(version.id)}">删除所选版本</button>`}</div>
          ${version.builtIn?'':`<details><summary>重命名自定义版本</summary><form class="form-row" data-settings="instructionVersionRename" data-version-id="${h(version.id)}">${input('name','版本名称',version.name)}${button('保存名称')}</form></details>`}
        </div>
        <div class="tabs" aria-label="提示词用途">${instructionGroups.map(({label},index)=>`<button type="button" data-instruction-group="${index}" class="${index===instructionGroup?'on':''}">${label}</button>`).join('')}</div>
        <label class="field">使用环节<select data-settings-pick="instruction">${options(group.items.map(([key,label])=>[key,label]),instructionKey)}</select></label>
        <form class="stack" data-settings="instruction" data-version-id="${h(version.id)}" data-instruction-key="${h(instructionKey)}">
          ${textarea('text','发送给 AI 的内置提示词',text,12)}
          <div class="row">${button('保存修改','primary')}<button type="button" data-reset-instruction>恢复默认</button><span class="pill">${custom?'自定义':'默认'}</span></div>
          <p class="hint">保存后只更新 ${h(version.name)} 的这一环节。恢复默认使用该版本的创建时快照。需要结构化返回的环节会自动加入 JSON 字段要求。角色对话的外部预设、模型档案及 Skill 仍按各自设定生效。</p>
        </form>
      </div>`;
    }
    const profile=getProfile();
    if (!profile) return '';
    if (tab==='profiles') return `<div class="stack">
      <form class="card form-row" data-settings="newProfile">${input('name','新模型档案','','text','例如 SDXL')}${button('创建')}</form>
      <details class="card"><summary>删除档案 · ${h(profile.name)}</summary>
        ${state().profiles.length===1?'<p class="hint">工作台至少保留一个档案。请先在上方创建替代档案。</p>':`
        <form class="stack" data-settings="profileDelete">
          ${state().sessions.some(item=>item.profileId===profile.id)?`
            <label class="field">有 ${state().sessions.filter(item=>item.profileId===profile.id).length} 个对话正在使用，统一换为
            <select name="replacementId" required>${options([['','请选择替代档案'],...state().profiles.filter(item=>item.id!==profile.id).map(item=>[item.id,item.name])],'')}</select></label>
            <p class="hint">这些对话和画面将使用新档案默认参数，原有单独设置的采样、LoRA、控制图和模型选择会重置。已提交任务沿用原设置。</p>`:''}
          <p class="hint">删除档案及其配置，保留聊天、历史图片和磁盘上的模型文件。此操作不可撤销。</p>
          <div>${button('删除模型档案','danger')}</div>
        </form>`}
      </details>
      <form class="stack" data-settings="profile">
        ${input('name','档案名称',profile.name)}
        ${textarea('writing','模型写法预设',profile.writing,7)}
        <p class="hint">填写自定义模型写法即可优先采用。留空时，根据实际加载的模型或档案名称使用「内置提示词」中的模型默认写法。</p>
        <h3>生成提示词质量词</h3>
        <label class="field">质量预设<select name="qualityMode">${options(qualityModes,profile.quality?.mode??'auto')}</select></label>
        <p class="hint">标准质量：按 Anima 版本补齐质量基线。高细节：加强已有细节和材质表现。精致插画：加强画面完成度和色彩关系。自定义：使用下方正负词表。关闭补齐可停用自动追加。</p>
        <div class="grid2">${textarea('qualityPositive','自定义正向质量词',profile.quality?.positive??'',3)}${textarea('qualityNegative','自定义负向质量词',profile.quality?.negative??'',3)}</div>
        <p class="hint">前三种预设都保留 Anima Base / Turbo 的评分基线，Aesthetic / 社区微调采用普通质量词。其他模型的高细节与精致插画使用通用视觉短语。仅在 AI 新写或重写提示词时应用。</p>
        <h3>默认参数</h3>
        <div class="grid3">${params(profile.defaults)}</div>
        <label class="field">默认 ControlNet 类型<select name="control">${options(pairs(visuals),profile.control?.type ?? 'off')}</select></label>
        <div class="stack">${profile.loraLibrary.map(item=>check('lora-'+item.id,h(item.name),profile.loras.includes(item.id))).join('')}</div>
        <div>${button('保存模型档案','primary')}</div>
      </form>
    </div>`;
    if (tab==='skills') return `<div class="stack">
      <div class="drop stack" data-skill-drop>
        <span>拖入包含根目录 SKILL.md 的文件夹，绑定到 ${h(profile.name)}</span>
        <div><button type="button" data-skill-open>选择 Skill 文件夹</button></div>
        <input type="file" webkitdirectory data-skill-directory aria-label="Skill 文件夹" hidden>
      </div>
      ${profile.skills.map(skill=>`<form class="card stack" data-settings="skill" data-id="${h(skill.id)}">
        <div class="grid2">${input('name','Skill 名称',skill.name)}${check('enabled','启用',skill.enabled)}</div>
        ${skill.folder?`<details><summary>${h(skill.folder.name)} · ${skill.folder.files.length} 个文件</summary>
          <ul class="skill-files">${skill.folder.files.map(file=>`<li>${h(file)}</li>`).join('')}</ul>
        </details>`:''}
        ${textarea('text',skill.folder?'入口说明 · '+skill.folder.entry:'写作说明',skill.text,7)}
        <div class="row">${button('保存')}<button type="button" class="danger" data-delete="skill" data-id="${h(skill.id)}">移除</button></div>
      </form>`).join('')}
    </div>`;
    if (tab==='loras') {
      const lora=profile.loraLibrary.find(item=>item.id===loraId);
      return `<div class="stack">
        <label class="field">LoRA<select data-settings-pick="lora">${options([['','新增 LoRA'],...profile.loraLibrary.map(item=>[item.id,item.name])],loraId)}</select></label>
        <form class="stack" data-settings="lora">
          <div class="form-row">
            <label class="field">搜索已安装的 LoRA<input type="search" data-lora-search placeholder="输入文件名或目录筛选"></label>
            ${refreshButton}
          </div>
          <div class="form-row"><label class="field">ComfyUI 中的 LoRA 文件
            <select name="file" data-lora-file>${options(catalogChoices(installedLoras(),lora?.file,'请选择文件'),lora?.file ?? '')}</select>
          </label>
          ${window.studioDesktop?'<button type="button" class="small" data-pick-lora>从文件夹选择</button>':''}</div>
          ${state().catalog?.error?`<p class="hint">${h(state().catalog.error)}</p>`:''}
          <div class="grid2">${input('name','名称',lora?.name)}${input('strength','权重',lora?.strength ?? 1,'number')}</div>
          ${textarea('triggers','触发词 · 逗号或换行分隔',lora?.triggers,3)}
          <h3>勾选后自动套用的参数</h3>
          <p class="hint">为加速 LoRA 填写你使用的参数。留空的项目会继续沿用当前配置。</p>
          <div class="grid2">${params(lora?.params ?? {},['steps','cfg','sampler','scheduler','denoise'])}</div>
          <div class="row">${button('保存 LoRA','primary')}${lora?'<button type="button" class="danger" data-delete="lora">移除</button>':''}</div>
        </form>
      </div>`;
    }
    if (tab==='sampling') {
      const sample=profile.sampling?.find(item=>item.id===sampleId);
      return `<div class="stack">
        <label class="field">采样预设<select data-settings-pick="sampling">${options([['','新建采样预设'],...(profile.sampling??[]).map(item=>[item.id,item.name])],sampleId)}</select></label>
        <form class="stack" data-settings="sampling">
          ${input('name','名称',sample?.name,'text','例如 快速 / 精细')}
          <div class="grid3">${params(sample?.params ?? {})}</div>
          <div class="row">${button('保存采样预设','primary')}${sample?'<button type="button" class="danger" data-delete="sampling">删除</button>':''}</div>
        </form>
      </div>`;
    }
    const workflow=profile.workflow;
    const paintBox=`<section class="card stack"><h3>局部重绘</h3><div class="tiny">主工作流 · ${h(profile.mainPaint||'未识别重绘分支')}</div>
      ${file('paintWorkflow','.json',profile.paintInfo?.name?'独立重绘 · '+h(profile.paintInfo.name)+' · 拖入替换':'绑定独立重绘工作流 · 选择或拖入 JSON')}
      ${profile.paintInfo?.name?`<div class="row">${h(profile.paintInfo.label)}<button type="button" class="small" data-delete="paintWorkflow">解除绑定</button></div>`:''}
      <p class="hint">独立重绘优先。请使用与原图模型兼容的工作流，优先导入 ComfyUI API 格式。</p></section>`;
    if (!workflow) return paintBox+file('workflow','.json',`拖入 ComfyUI API 工作流或 Anima 3D 姿势画布 JSON，绑定到 ${h(profile.name)}`);
    const slots=[['','未映射'],...workflow.inputs.map(item=>[JSON.stringify([item.node,item.input]),item.label])];
    return `<div class="stack">
      ${paintBox}${file('workflow','.json',`当前工作流 · ${h(workflow.name)} · 拖入 JSON 替换`)}
      ${workflow.features?.length?`<p class="hint">已识别 · ${workflow.features.map(f=>h(f.label)).join('、')}。在右侧生成参数中独立开关。</p>`:''}
      ${workflow.modelSlots?.length?`<div class="card stack">
        <div class="row"><h3 class="grow">工作流默认模型文件</h3>${refreshButton}</div>
        ${workflowAssets(workflow)}
        ${state().catalog?.error?`<p class="hint">${h(state().catalog.error)}</p>`:''}
      </div>`:''}
      <form class="stack" data-settings="mapping">
        <div class="grid2">
          ${Object.entries(fields).map(([key,field])=>{
            const map=workflow.mapping[key];
            return `<label class="field">${field.label}<select name="${key}">${options(slots,map?JSON.stringify([map.node,map.input]):'')}</select></label>`;
          }).join('')}
        </div>
        ${input('loraNode','Power Lora Loader 节点 ID',workflow.loraNode,'text','使用普通 LoraLoader 时可留空')}
        <div>${button('保存参数映射','primary')}</div>
      </form>
      <div class="card stack">
        <h3>工作流专用参数</h3>
        ${(workflow.custom ?? []).map(item=>`<div class="row"><span class="tiny grow">${h(item.name)} · ${h(item.node)} · ${h(item.input)}</span><button type="button" class="danger small" data-delete="custom" data-id="${h(item.id)}">移除</button></div>`).join('')}
        <form data-settings="custom" class="stack">
          ${input('name','界面名称','','text','例如 Guidance')}
          <label class="field">指定节点输入<select name="slot">${options(slots.filter(([value])=>!value || workflow.inputs.some(item=>JSON.stringify([item.node,item.input])===value && ['number','string','boolean'].includes(typeof item.value))),'')}</select></label>
          <div>${button('加入高级设置')}</div>
        </form>
      </div>
    </div>`;
  }

  function setLoraFile(input,file) {
    if (![...input.options].some(option=>option.value===file)) input.add(new Option(file,file));
    input.value=file;
    const name=input.form.elements.namedItem('name');
    if (!name.value.trim() || name.dataset.autoName===name.value) {
      name.value=file.split(/[\\/]/u).at(-1).replace(/\.[^.]+$/u,'');
      name.dataset.autoName=name.value;
    }
  }

  function draw() {
    const profiles=state().profiles;
    if (!getProfile()) profileId=profiles[0]?.id;
    const tabs=[['connections','连接'],['appearance','外观与个性化'],['profiles','模型档案'],['presets','破甲预设'],['instructions','内置提示词'],['skills','Skills'],['loras','LoRA'],['sampling','采样预设'],['workflow','工作流']];
    const html=`<div class="stack"><nav class="tabs">${tabs.map(([key,name])=>`<button type="button" data-tab="${key}" class="${key===tab?'on':''}">${name}</button>`).join('')}</nav>
      ${!['connections','presets','instructions'].includes(tab)? `<label class="field">正在编辑<select data-settings-pick="profile">${options(profiles.map(item=>[item.id,item.name]),profileId)}</select></label>`:''}
      ${content()}</div>`;
    const modal=open('工作台设置',html);
    modal.onclick=async event=>{
      const item=event.target.closest('button');
      if (!item) return;
      if(item.dataset.tab==='appearance')return env.appearance();
      if (item.dataset.tab) {tab=item.dataset.tab;draw();}
      if (item.hasAttribute('data-catalog-refresh')) {
        try {
          item.disabled=true;
          const form=item.closest('form');
          const draft=form ? new FormData(form) : null;
          const result=await action({op:'refreshCatalog'});
          draw();
          if (draft && tab==='loras') {
            const currentForm=modal.querySelector('[data-settings="lora"]');
            for (const [key,value] of draft) {
              const field=currentForm.elements.namedItem(key);
              if (field?.tagName==='SELECT' && ![...field.options].some(option=>option.value===value)) {
                field.add(new Option(value+' · 未在列表中',value));
              }
              if (field) field.value=value;
            }
          }
          toast(`已刷新 ComfyUI 选项 · ${result.loras} 个 LoRA`);
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (item.hasAttribute('data-pick-lora')) {
        try {
          item.disabled=true;
          const file=await pickCatalogFile('loras',installedLoras,()=>action({op:'refreshCatalog'}));
          if (file) setLoraFile(item.closest('form').querySelector('[data-lora-file]'),file);
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (item.dataset.pickWorkflow) {
        try {
          item.disabled=true;
          const pid=profileId;
          const key=item.dataset.pickWorkflow;
          const slot=getProfile().workflow.modelSlots.find(entry=>entry.key===key);
          const file=await pickCatalogFile(slot.folder,()=>assetChoices(pid,key),()=>action({op:'refreshCatalog'}));
          if (file) {
            await action({op:'selectModel',pid,slot:key,file});
            draw();
            toast('已更新工作流默认模型');
          }
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (Object.hasOwn(item.dataset,'instructionGroup')) {
        instructionGroup=Number(item.dataset.instructionGroup);
        instructionKey=instructionGroups[instructionGroup].items[0][0];
        draw();
      }
      if (item.hasAttribute('data-skill-open')) modal.querySelector('[data-skill-directory]').click();
      if (item.hasAttribute('data-reset-instruction')) {
        try {
          item.disabled=true;
          const {versionId,instructionKey:key}=item.closest('form').dataset;
          await action({op:'instruction',versionId,key,reset:true});
          instructionDrafts.delete(instructionDraftKey(versionId,key));
          draw();
          toast('已恢复默认提示词');
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (item.hasAttribute('data-instruction-version-reset')||item.hasAttribute('data-instruction-version-remove')) {
        const versionId=item.dataset.versionId;
        const remove=item.hasAttribute('data-instruction-version-remove');
        const version=state().instructionVersions.find(entry=>entry.id===versionId);
        if (!version||!confirm(remove?'删除自定义版本「'+version.name+'」？':'将「'+version.name+'」的全部提示词恢复到创建时的快照？')) return;
        try {
          item.disabled=true;
          await action({op:remove?'instructionVersionRemove':'instructionVersionReset',id:versionId});
          for (const key of instructionDrafts.keys()) if (key.startsWith(versionId+':')) instructionDrafts.delete(key);
          draw();
          toast(remove?'已删除自定义版本':'已恢复整套默认提示词');
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (item.dataset.test) {
        try {
          item.disabled=true;
          if (item.dataset.test==='clearKey') {await action({op:'connection',...state().connection,key:''});draw();toast('已清除本地密钥');}
          else if (item.dataset.test==='clearSearchKey') {await action({op:'searchConfig',provider:'auto',key:''});draw();toast('已清除搜索密钥');}
          else if (item.dataset.test==='clearVisionKey') {await action({op:'visionConnection',...state().vision,key:''});draw();toast('已清除独立识图密钥');}
          else {
            const result=await action({op:item.dataset.test});toast(result.message);
            if (item.dataset.test==='testVision') {
              const output=modal.querySelector('[data-vision-test-result]');
              if (output) {output.textContent='测试图像为左右红蓝色块。模型返回：'+result.analysis;output.hidden=false;}
            }
          }
        } catch(error) {toast(error.message);} finally {item.disabled=false;}
      }
      if (item.dataset.delete) {
        try {
          const type=item.dataset.delete;
          if (type==='custom') await action({op:'workflow',pid:profileId,custom:getProfile().workflow.custom.filter(entry=>entry.id!==item.dataset.id)});
          else await action({op:type,pid:profileId,id:item.dataset.id ?? ({preset:presetId,lora:loraId,sampling:sampleId})[type],remove:true});
          if (type==='preset') presetId='';
          if (type==='lora') loraId='';
          if (type==='sampling') sampleId='';
          draw();
        } catch(error) {toast(error.message);}
      }
    };
    modal.onchange=async event=>{
      const input=event.target;
      if (input.hasAttribute('data-search-mode')) modal.querySelector('[data-search-key]').hidden=input.value!=='tavily';
      if (providerChange(input,h,state().apiProfiles)) return;
      if (input.hasAttribute('data-instruction-version-select')) {
        try {
          input.disabled=true;
          await action({op:'instructionVersionSelect',id:input.value});
          draw();
          toast('已切换整套内置提示词版本');
        } catch(error) {input.value=state().activeInstructionVersion;toast(error.message);} finally {input.disabled=false;}
        return;
      }
      if (input.dataset.settingsPick) {
        if (input.dataset.settingsPick==='profile') {profileId=input.value;loraId='';sampleId='';}
        if (input.dataset.settingsPick==='preset') presetId=input.value;
        if (input.dataset.settingsPick==='lora') loraId=input.value;
        if (input.dataset.settingsPick==='sampling') sampleId=input.value;
        if (input.dataset.settingsPick==='instruction') instructionKey=input.value;
        draw();
      }
      if (input.dataset.file) await importFiles(input.dataset.file,[...input.files]);
      if (input.hasAttribute('data-lora-file') && input.value) setLoraFile(input,input.value);
      if (input.dataset.workflowAsset && input.value) {
        try {
          await action({op:'selectModel',pid:profileId,slot:input.dataset.workflowAsset,file:input.value});
          toast('已更新工作流默认模型');
        } catch(error) {toast(error.message);}
        draw();
      }
      if (input.hasAttribute('data-skill-directory')) {
        const files=[...input.files];
        input.value='';
        await importSkill(()=>pickedSkillFolder(files));
      }
    };
    modal.oninput=event=>{
      const input=event.target;
      if (input.form?.dataset.settings==='instruction'&&input.name==='text') {
        instructionDrafts.set(instructionDraftKey(input.form.dataset.versionId,input.form.dataset.instructionKey),input.value);
        return;
      }
      if (!input.hasAttribute('data-lora-search')) return;
      const query=input.value.trim().toLowerCase();
      const select=input.form.querySelector('[data-lora-file]');
      for (const option of select.options) {
        option.hidden=!!option.value && !option.selected && !option.text.toLowerCase().includes(query);
      }
    };
    modal.onsubmit=async event=>{
      const form=event.target;
      if (!form.dataset.settings) return;
      event.preventDefault();
      const submit=event.submitter;
      try {
        if (submit) submit.disabled=true;
        const type=form.dataset.settings;
        const values=Object.fromEntries(new FormData(form));
        const readParams=keys=>Object.fromEntries(keys.filter(key=>values[key]?.trim()).map(key=>[key,fields[key].kind==='number'?Number(values[key]):values[key].trim()]));
        let payload={op:type,pid:profileId};
        if (type==='profileDelete') {
          if (!window.confirm('确定删除模型档案「'+getProfile().name+'」？此操作无法撤销。')) return;
          payload.replacementId=values.replacementId;
        }
        if (type==='connection'||type==='visionConnection'||type==='searchConfig') {
          payload={...payload, ...values};
          if (!values.key) delete payload.key;
          if (type==='searchConfig'&&values.provider!=='tavily') delete payload.key;
        }
        if (type==='profile') payload.patch={name:values.name.trim(),writing:values.writing,quality:{mode:values.qualityMode,positive:values.qualityPositive,negative:values.qualityNegative},defaults:readParams(parameterFields),
          control:{...getProfile().control,type:values.control},loras:getProfile().loraLibrary.filter(item=>values['lora-'+item.id]).map(item=>item.id)};
        if (type==='newProfile') payload={op:'profileNew',name:values.name};
        if (type==='preset') payload={...payload,id:presetId,...values};
        if (type==='instruction') payload={op:'instruction',versionId:form.dataset.versionId,key:form.dataset.instructionKey,text:values.text};
        if (type==='instructionVersionNew') payload={op:type,name:values.name,sourceId:values.sourceId};
        if (type==='instructionVersionRename') payload={op:type,id:form.dataset.versionId,name:values.name};
        if (type==='skill') payload={...payload,id:form.dataset.id,name:values.name,text:values.text,enabled:!!values.enabled};
        if (type==='lora') {
          const file=values.file.trim();
          if (!loraId && !file) throw new Error('请选择要添加的 LoRA 文件');
          payload={...payload,id:loraId,name:values.name.trim() || file.split(/[\\/]/u).at(-1)?.replace(/\.[^.]+$/u,''),
            file,triggers:values.triggers,strength:Number(values.strength || 1),params:readParams(['steps','cfg','sampler','scheduler','denoise'])};
        }
        if (type==='sampling') payload={...payload,id:sampleId,name:values.name,params:readParams(parameterFields)};
        if (type==='mapping') payload={op:'workflow',pid:profileId,loraNode:values.loraNode.trim(),mapping:Object.fromEntries(Object.keys(fields).filter(key=>values[key]).map(key=>{
          const [node,input]=JSON.parse(values[key]);return [key,{node,input}];
        }))};
        if (type==='custom') {
          if (!values.slot || !values.name.trim()) throw new Error('请输入名称并选择节点输入');
          const [node,input]=JSON.parse(values.slot);
          const active=getProfile().workflow;
          if ([...Object.values(active.mapping),...(active.custom ?? [])].some(item=>item.node===node&&item.input===input)) throw new Error('这个输入已映射');
          const entry=active.inputs.find(item=>item.node===node&&item.input===input);
          payload={op:'workflow',pid:profileId,custom:[...(active.custom??[]),{id:crypto.randomUUID(),name:values.name.trim(),node,input,kind:typeof entry.value,default:entry.value}]};
        }
        const result=await action(payload);
        if (type==='profileDelete') {loraId='';sampleId='';profileId=result.pid;draw();toast('已删除档案，已切换 '+result.changed+' 个对话');return;}
        if (type==='instruction') instructionDrafts.delete(instructionDraftKey(form.dataset.versionId,form.dataset.instructionKey));
        if (result.pid) profileId=result.pid;
        if (result.presetId) presetId=result.presetId;
        if (result.samplingId) sampleId=result.samplingId;
        toast('已保存');
        draw();
      } catch(error) {toast(error.message);} finally {if (submit) submit.disabled=false;}
    };
    for (const drop of modal.querySelectorAll('[data-drop]')) {
      drop.ondragover=event=>{event.preventDefault();drop.classList.add('over');};
      drop.ondragleave=()=>drop.classList.remove('over');
      drop.ondrop=event=>{event.preventDefault();drop.classList.remove('over');void importFiles(drop.dataset.drop,[...event.dataTransfer.files]);};
    }
    const skillDrop=modal.querySelector('[data-skill-drop]');
    if (skillDrop) {
      skillDrop.ondragover=event=>{event.preventDefault();event.dataTransfer.dropEffect='copy';skillDrop.classList.add('over');};
      skillDrop.ondragleave=event=>{if (!skillDrop.contains(event.relatedTarget)) skillDrop.classList.remove('over');};
      skillDrop.ondrop=event=>{
        event.preventDefault();
        skillDrop.classList.remove('over');
        void importSkill(()=>droppedSkillFolder(event.dataTransfer));
      };
    }
  }

  async function importSkill(readFolder) {
    if (importingSkill) return;
    importingSkill=true;
    const pid=profileId;
    try {
      const folder=await encodeSkillFolder(await readFolder(),fileData);
      if (!folder) return;
      const result=await action({op:'skillFolder',pid,folder});
      toast(`Skill 已导入并启用 · ${result.files} 个文件`);
      if (tab==='skills' && document.querySelector('dialog[open]')) draw();
    } catch(error) {toast(error.message);}
    finally {importingSkill=false;}
  }

  async function importFiles(type,files) {
    if (!files.length) return;
    const pid=profileId;
    try {
      if (type==='workflow'||type==='paintWorkflow') {
        const item=files[0];
        const workflow=JSON.parse((await item.text()).replace(/^\uFEFF/u,''));
        await action({op:type,pid,name:item.name,workflow});
        toast('工作流已导入，请检查自动识别的映射');
      }
      if (type==='preset') {
        const item=files[0];
        let text=(await item.text()).replace(/^\uFEFF/u,'');
        if (item.name.toLowerCase().endsWith('.json')) {
          const json=JSON.parse(text);
          text=typeof json==='string'?json:json.system_prompt ?? json.main_prompt ?? json.text ??
            (Array.isArray(json.prompts)?json.prompts.filter(entry=>entry.role==='system'&&entry.content).map(entry=>entry.content).join('\n\n'):'');
        }
        if (!text?.trim()) throw new Error('未找到可导入的全局提示词');
        const result=await action({op:'preset',name:item.name.replace(/\.[^.]+$/, ''),text});
        presetId=result.presetId;
        toast('预设已导入');
      }
      draw();
    } catch(error) {toast(error.message);}
  }
  draw();
}
