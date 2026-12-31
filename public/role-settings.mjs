const kinds={presets:'对话预设',lorebooks:'世界书',regexGroups:'正则'};
const markers={worldInfoBefore:'世界书 · 角色前',personaDescription:'用户设定',charDescription:'角色描述',
  charPersonality:'角色性格',scenario:'场景',worldInfoAfter:'世界书 · 角色后',dialogueExamples:'对话示例',chatHistory:'聊天历史'};
const roles=[['system','System · 系统'],['user','User · 用户'],['assistant','Assistant · 角色']];
const lorePositions=[['before','角色设定前'],['after','角色设定后'],['beforeExamples','示例对话前'],['afterExamples','示例对话后'],['depth','聊天历史指定深度']];
const timings=[['display','仅显示'],['send','仅发送给模型'],['sendAndDisplay','显示及发送'],['receive','接收时写入记录'],['editAndReceive','编辑或接收时写入记录']];
const placements=[['user','用户输入'],['char','角色回复'],['lorebook','世界书'],['system','预设指令'],['reasoning','模型思考']];
const emptyEntry=kind=>{
  const id=crypto.randomUUID();
  if (kind==='presets') return {id,identifier:id,name:'新提示词',content:'',enabled:true,active:true,type:'custom',role:'system',position:'relative',depth:4,order:0};
  if (kind==='lorebooks') return {id,name:'新条目',content:'',enabled:true,constant:false,keys:[],secondary:[],secondaryMode:'none',
    scanDepth:6,caseSensitive:false,wholeWord:false,useRegex:false,position:'after',depth:4,role:'system',order:100,probability:100,sticky:0,cooldown:0,delay:0};
  return {id,name:'新规则',enabled:true,pattern:'',flags:'g',replacement:'',trims:[],targets:['char'],timing:'display',substitution:'none',minDepth:null,maxDepth:null};
};

export function roleSummaries(state,session) {
  const resources=state.roleResources??{};
  const config=session.roleConfig??{};
  const get=(type,id)=>(resources[type]??[]).find(item=>item.id===id)?.name;
  return {
    presets:get('presets',config.presetId)||'软件默认',
    lorebooks:[...(config.cardLore!==false&&session.card?.lore?.length?['角色卡']:[]),
      ...(config.lorebookIds??[]).map(id=>get('lorebooks',id)).filter(Boolean)].join('、')||'未启用',
    regexGroups:[...(config.cardRegex!==false&&session.card?.regexes?.length?['角色卡']:[]),
      ...(config.regexIds??[]).map(id=>get('regexGroups',id)).filter(Boolean)].join('、')||'未启用'
  };
}

export function mountRoleSettings(env, initialKind='presets') {
  const {h,options,action,state,open,toast,current}=env;
  const sid=current().id,story=current().mode==='story';
  let kind=Object.hasOwn(kinds,initialKind)?initialKind:'presets';
  const selected={};
  const drafts=new Map();
  let editing='';
  let search='';
  let dragging='';
  const session=()=>state().sessions.find(item=>item.id===sid);
  const library=()=>state().roleResources?.[kind]??[];
  const config=()=>session()?.roleConfig??{};
  const activeIds=()=>kind==='presets'?[config().presetId].filter(Boolean):config()[kind==='lorebooks'?'lorebookIds':'regexIds']??[];
  const resource=()=>{
    const list=library();
    if (!list.some(item=>item.id===selected[kind])) selected[kind]=activeIds().find(id=>list.some(item=>item.id===id))??list[0]?.id??'';
    const original=list.find(item=>item.id===selected[kind]);
    if (!original) return null;
    if (!drafts.has(original.id)) drafts.set(original.id,structuredClone(original));
    return drafts.get(original.id);
  };
  const field=(key,label,value,type='text',extra='')=>`<label class="field">${h(label)}<input type="${type}" data-entry-field="${key}" value="${h(value??'')}" ${extra}></label>`;
  const area=(key,label,value,rows=4)=>`<label class="field">${h(label)}<textarea data-entry-field="${key}" rows="${rows}">${h(value??'')}</textarea></label>`;
  const select=(key,label,choices,value)=>`<label class="field">${h(label)}<select data-entry-field="${key}">${options(choices,value)}</select></label>`;
  const check=(key,label,enabled)=>`<label class="check"><input type="checkbox" data-entry-field="${key}" ${enabled?'checked':''}>${h(label)}</label>`;
  const btn=(label,op,id='',className='small')=>`<button type="button" class="${className}" data-role-action="${op}" data-id="${h(id)}">${h(label)}</button>`;

  function binding() {
    const list=library();
    const active=activeIds();
    if (kind==='presets') return `<label class="field">当前对话使用<select data-role-bind-preset>${options([['','软件默认'],...list.map(item=>[item.id,item.name])],config().presetId??'')}</select></label>`;
    const builtIn=kind==='lorebooks'?'cardLore':'cardRegex';
    const count=kind==='lorebooks'?session()?.card?.lore?.length??0:session()?.card?.regexes?.length??0;
    return `<details class="role-bindings" open><summary>当前对话启用的${kinds[kind]} · ${active.length} 项</summary><div class="stack">
      ${story?'':`<label class="check"><input type="checkbox" data-role-card="${builtIn}" ${config()[builtIn]!==false?'checked':''}>角色卡内置（${count} 条）</label>`}
      ${list.map(item=>`<label class="check"><input type="checkbox" data-role-bind-resource="${h(item.id)}" ${active.includes(item.id)?'checked':''}>${h(item.name)}</label>`).join('')}
    </div></details>`;
  }

  function editor(entry) {
    const name=field('name','条目名称',entry.name);
    if (kind==='presets') {
      if (entry.type==='marker') return `<div class="stack">${name}<p class="hint">插入：${h(markers[entry.identifier]??entry.identifier)}</p></div>`;
      return `<div class="stack">${name}${area('content','提示词内容',entry.content,7)}
        <div class="grid2">${select('role','消息角色',roles,entry.role)}
        ${select('position','插入位置',[['relative','按列表顺序'],['depth','聊天历史指定深度']],entry.position)}
        ${field('depth','深度（0 为最后）',entry.depth,'number','min="0" max="500"')}
        ${field('order','同深度排序',entry.order,'number')}</div>
      </div>`;
    }
    if (kind==='lorebooks') return `<div class="stack">${name}${area('content','世界书内容',entry.content,6)}
      ${check('constant','常驻条目（每回合启用）',entry.constant)}
      <div class="grid2">${area('keys','关键词 · 每行一个',(entry.keys??[]).join('\n'),3)}
        ${area('secondary','辅助关键词',(entry.secondary??[]).join('\n'),3)}</div>
      ${select('secondaryMode','辅助匹配方式',[['none','不使用'],['andAny','至少一个命中'],['andAll','全部命中'],['notAny','均未命中'],['notAll','并非全部命中']],entry.secondaryMode)}
      <div class="row">${check('caseSensitive','区分大小写',entry.caseSensitive)}${check('wholeWord','完整单词',entry.wholeWord)}${check('useRegex','关键词为正则',entry.useRegex)}</div>
      <div class="grid2">${select('position','插入位置',lorePositions,entry.position)}${select('role','消息角色',roles,entry.role)}
        ${field('scanDepth','扫描消息数（0 为全部）',entry.scanDepth,'number','min="0" max="500"')}
        ${field('depth','注入深度',entry.depth,'number','min="0" max="500"')}
        ${field('order','插入顺序',entry.order,'number')}${field('probability','触发概率 %',entry.probability,'number','min="0" max="100"')}
        ${field('sticky','持续回合',entry.sticky,'number','min="0"')}${field('cooldown','冷却回合',entry.cooldown,'number','min="0"')}
        ${field('delay','开启前等待回合',entry.delay,'number','min="0"')}</div>
      </div>`;
    return `<div class="stack">${name}
      <div class="grid2">${field('pattern','匹配表达式',entry.pattern)}${field('flags','标志（如 gim）',entry.flags)}</div>
      ${entry.issue?`<p class="task-error">${h(entry.issue)}</p>`:''}
      ${area('replacement','替换文本',entry.replacement,4)}${area('trims','捕获组内额外移除的文字 · 每行一个',(entry.trims??[]).join('\n'),2)}
      <div class="row">${placements.map(([value,label])=>`<label class="check"><input type="checkbox" data-regex-target="${value}" ${entry.targets?.includes(value)?'checked':''}>${label}</label>`).join('')}</div>
      <div class="grid2">${select('timing','执行时机',timings,entry.timing)}${select('substitution','匹配式宏替换',[['none','关闭'],['raw','直接替换'],['escaped','转义替换']],entry.substitution)}
      ${field('minDepth','最小消息深度',entry.minDepth,'number','min="0"')}${field('maxDepth','最大消息深度',entry.maxDepth,'number','min="0"')}</div>
      <label class="field">测试文本<textarea data-regex-test rows="3" placeholder="输入示例，预览替换后的文本"></textarea></label>
      <div>${btn('预览替换','testRegex',entry.id)}</div><pre class="prompt-content" data-regex-result>替换结果</pre>
    </div>`;
  }

  function row(entry,index) {
    const archived=kind==='presets'&&entry.active===false;
    const detail=kind==='presets'?(entry.type==='marker'?'占位':entry.role==='assistant'?'Assistant':entry.role==='user'?'User':'System'):
      kind==='lorebooks'?(entry.constant?'常驻':(entry.keys??[]).slice(0,3).join('、')||'关键词'):(timings.find(([value])=>value===entry.timing)?.[1]??'正则');
    return `<div class="role-entry" data-role-entry="${h(entry.id)}">
      <div class="role-entry-row ${entry.enabled&&!archived?'':'muted'}" draggable="true" data-drag-entry="${h(entry.id)}">
        <span class="drag-handle" title="拖拽排序">⠿</span>
        <div class="role-entry-name"><strong>${h(entry.name)}</strong><span class="tiny">${h(detail)}${archived?' · 已归档':''}</span></div>
        <div class="role-entry-actions">
          ${btn('编辑','editEntry',entry.id,'subtle small')}${btn('复制','copyEntry',entry.id,'subtle small')}
          ${kind==='presets'?btn(archived?'启用条目':'归档','archiveEntry',entry.id,'subtle small'):''}
          ${btn('↑','up',entry.id,'subtle small')}${btn('↓','down',entry.id,'subtle small')}
          <label class="role-switch" title="启用条目"><input type="checkbox" role="switch" aria-label="启用 ${h(entry.name)}" data-entry-enabled="${h(entry.id)}" ${entry.enabled?'checked':''}><span></span></label>
        </div>
      </div>
      ${editing===entry.id?`<div class="role-entry-editor" data-editor="${h(entry.id)}">${editor(entry)}<div class="row"><span class="grow"></span>${btn('移除条目','removeEntry',entry.id,'danger small')}</div></div>`:''}
    </div>`;
  }

  function content() {
    const draft=resource();
    return `<div class="stack role-manager">
      <nav class="tabs">${Object.entries(kinds).map(([value,label])=>btn(label,'tab',value,value===kind?'on':'')).join('')}</nav>
      ${story?`<p class="hint">与角色对话共用资源库，启用选择按故事保存。保存配置会更新所有引用，建议先复制为故事副本。</p>`:''}
      ${binding()}
      ${story&&kind==='presets'?`<section class="card stack">
      <label class="check"><input type="checkbox" data-story-adapt ${config().storyAdapt===false?'':'checked'}>小说格式适配 · 自动跳过思考格式、状态栏、小剧场和冲突的视角与字数条目</label>
      <span class="hint">文风 · ${h(session().book?.styleName||'沿用原文')}　沿用当前故事人物、世界设定和创作室要求。关闭适配可保留预设条目，仍要求输出小说正文。</span>
      <label class="field">模拟下一轮要求 · 不调用 API<input data-story-preview placeholder="续写下一段故事。"></label>
      <div>${btn('预览续写上下文','preview')}</div></section>`:''}
      <div class="row">
        <label class="field grow">编辑配置<select data-role-resource>${options([['','选择配置'],...library().map(item=>[item.id,item.name])],draft?.id??'')}</select></label>
        ${btn('新建','newResource')}${story&&draft?btn('复制为故事副本','copyStory'):''}${btn('导入 JSON','chooseFile')}
        <input type="file" data-role-import accept=".json,application/json" multiple hidden>
      </div>
      <div class="role-import drop" data-role-drop>也可以拖入 Tavo 或酒馆的 JSON 文件</div>
      ${draft?`<div class="stack">
        <div class="form-row"><label class="field">配置名称<input data-resource-name value="${h(draft.name)}"></label>${btn('删除配置','deleteResource',draft.id,'danger small')}</div>
        <div class="role-list-toolbar"><span>${kind==='presets'?'提示词':kind==='lorebooks'?'世界书条目':'匹配规则'} · ${draft.entries.length}</span>
          <div class="row"><input type="search" data-role-search value="${h(search)}" placeholder="搜索条目">${btn('添加条目','addEntry')}</div></div>
        ${kind==='presets'?`<div class="form-row"><select data-add-marker aria-label="添加占位">${options(Object.entries(markers),'chatHistory')}</select>${btn('添加占位','addMarker')}</div>`:''}
        <div class="role-entry-list">${draft.entries.map(row).join('')}</div>
        ${kind==='presets'?`<details><summary>基础提示词模板</summary><div class="stack">${Object.entries(draft.basic??{}).map(([key,value])=>`<label class="field">${h(key)}<textarea data-basic-field="${h(key)}" rows="2">${h(value)}</textarea></label>`).join('')}</div></details>`:''}
        ${kind==='presets'?`<details><summary>对话生成参数</summary><div class="grid3">
          ${[['maxTokens','最大回复 Tokens',64,32768,1],['temperature','Temperature',0,2,0.05],['topP','Top P',0.01,1,0.01]].map(([key,label,min,max,step])=>`<label class="field">${label}<input type="number" min="${min}" max="${max}" step="${step}" data-generation-field="${key}" value="${h(draft.generation?.[key]??(key==='maxTokens'?2200:''))}"></label>`).join('')}
        </div></details>`:''}
        <div class="role-footer row">${btn('保存配置','saveResource',draft.id,'primary')}${btn('导出 JSON','exportResource',draft.id)}${btn('预览发给模型的消息','preview','','small')}</div>
      </div>`:`<p class="hint">新建配置或导入已有的 JSON 即可开始。</p>`}
      ${kind==='presets'?`<details><summary>当前对话的用户设定与历史长度</summary><div class="stack">
        ${story?`<div class="grid2"><label class="field">{{char}} · 主角<input data-story-char placeholder="默认取首位人物" value="${h(config().storyChar||'')}"></label><label class="field">{{user}} · 作者 / 玩家<input data-story-user placeholder="作者" value="${h(config().storyUser||'')}"></label></div>`:''}
        <label class="field">用户设定<textarea data-role-persona rows="4">${h(config().persona??'')}</textarea></label>
        <label class="field">发送的历史消息数<input type="number" min="1" max="500" data-role-history value="${h(config().historyLimit??32)}"></label>
        <div>${btn('保存对话设置','saveChat')} ${btn('预览发给模型的消息','preview')}</div></div></details>`:''}
      ${kind==='lorebooks'&&session()?.lastLore?.length?`<div class="card stack"><h3>上一回合触发的世界书条目</h3>${session().lastLore.map(item=>`<div class="tiny">${h(item.book)} · ${h(item.name)}</div>`).join('')}</div>`:''}
    </div>`;
  }

  function filterRows(modal) {
    const query=search.trim().toLowerCase();
    for (const item of modal.querySelectorAll('[data-role-entry]')) {
      const entry=resource()?.entries.find(entry=>entry.id===item.dataset.roleEntry);
      item.hidden=!!query&&!([entry?.name,entry?.content,entry?.pattern,...(entry?.keys??[])].join(' ').toLowerCase().includes(query));
    }
  }

  async function importFiles(files) {
    try {
      const targetKind=kind;
      for (const file of files) {
        const data=JSON.parse((await file.text()).replace(/^\uFEFF/u,''));
        const result=await action({op:'roleResourceImport',sid,kind:targetKind,filename:file.name,data});
        selected[targetKind]=result.id;
        toast(`导入成功 · ${result.count} 条`);
      }
      editing='';search='';draw();
    } catch(error) {toast(error.message);}
  }

  async function updateSettings(patch) {await action({op:'roleSettings',sid,patch});}
  async function saveDraft() {
    const draft=resource();
    await action({op:'roleResourceSave',kind,resource:draft});
    drafts.delete(draft.id);
    toast('配置已保存');
  }
  async function preview() {
    const result=await action({op:'rolePreview',sid,text:document.querySelector('[data-story-preview]')?.value});
    const modal=open(story?'续写上下文预览':'实际发送的对话上下文',`<div class="stack"><p class="hint">预览已保存的配置 · ${result.messages.length} 条消息 · 世界书命中 ${result.activated.length} 条</p>
      ${result.skipped?.length?`<details><summary>小说适配跳过 ${result.skipped.length} 项</summary>${h(result.skipped.join(' · '))}</details>`:''}
      ${result.messages.map(item=>`<div class="card stack"><span class="pill">${h(item.role)}</span><pre class="prompt-content">${h(item.content)}</pre></div>`).join('')}
      ${btn('返回编辑','back','','primary')}</div>`);
    modal.onclick=event=>{if(event.target.closest('[data-role-action="back"]'))draw();};
  }

  function draw() {
    if (!session()) return;
    const modal=open(story?'故事续写配置':'角色对话配置',content());
    filterRows(modal);
    modal.onclick=async event=>{
      const button=event.target.closest('[data-role-action]');
      if (!button) return;
      const op=button.dataset.roleAction;
      const id=button.dataset.id;
      const draft=resource();
      const index=draft?.entries.findIndex(item=>item.id===id)??-1;
      const entry=draft?.entries[index];
      try {
        button.disabled=true;
        if (op==='tab') {kind=id;editing='';search='';}
        else if (op==='chooseFile') {modal.querySelector('[data-role-import]').click();return;}
        else if(op==='copyStory'){
          const r=await action({op:'roleResourceCopy',sid,kind,resource:draft});
          selected[kind]=r.id;editing='';search='';toast('已启用副本，原配置未改动');
        }
        else if (op==='newResource') {
          const result=await action({op:'roleResourceNew',sid,kind,name:'新'+kinds[kind]});
          selected[kind]=result.id;editing='';search='';
        } else if (op==='deleteResource') {
          if (!confirm('删除「'+draft.name+'」？这份配置也会从其他引用它的对话中移除。')) return;
          await action({op:'roleResourceDelete',kind,id});
          drafts.delete(id);selected[kind]='';editing='';
        } else if (op==='addEntry'||op==='addMarker') {
          const addition=emptyEntry(kind);
          if (op==='addMarker') {
            const identifier=modal.querySelector('[data-add-marker]').value;
            Object.assign(addition,{identifier,type:'marker',name:markers[identifier]});
          }
          draft.entries.push(addition);editing=addition.id;search='';
        } else if (op==='editEntry') editing=editing===id?'':id;
        else if (op==='copyEntry'&&entry) {
          const copy={...structuredClone(entry),id:crypto.randomUUID(),name:entry.name+'（副本）'};
          if (copy.type!=='marker') copy.identifier=copy.id;
          draft.entries.splice(index+1,0,copy);
        } else if (op==='archiveEntry'&&entry) entry.active=entry.active===false;
        else if (op==='removeEntry'&&entry) {draft.entries.splice(index,1);editing='';}
        else if ((op==='up'||op==='down')&&entry) {
          const to=index+(op==='up'?-1:1);
          if (to>=0&&to<draft.entries.length) draft.entries.splice(to,0,draft.entries.splice(index,1)[0]);
        } else if (op==='saveResource') await saveDraft();
        else if (op==='exportResource') {
          const blob=new Blob([JSON.stringify(draft,null,2)],{type:'application/json'});
          const url=URL.createObjectURL(blob),link=document.createElement('a');
          link.href=url;link.download=draft.name.replace(/[\\/:*?"<>|]/gu,'_')+'.json';link.click();
          setTimeout(()=>URL.revokeObjectURL(url),1000);return;
        } else if (op==='saveChat') {
          await updateSettings({storyChar:modal.querySelector('[data-story-char]')?.value,storyUser:modal.querySelector('[data-story-user]')?.value,persona:modal.querySelector('[data-role-persona]').value,
            historyLimit:Number(modal.querySelector('[data-role-history]').value)});
          toast('对话设置已保存');
        } else if (op==='preview') {await preview();return;}
        else if (op==='testRegex'&&entry) {
          const result=await action({op:'roleRegexPreview',sid,rule:entry,text:modal.querySelector('[data-regex-test]').value});
          modal.querySelector('[data-regex-result]').textContent=result.text;return;
        }
        draw();
      } catch(error) {toast(error.message);} finally {button.disabled=false;}
    };
    modal.onchange=async event=>{
      const input=event.target;
      try {
        if(input.hasAttribute('data-story-adapt')){await updateSettings({storyAdapt:input.checked});return}
        if (input.hasAttribute('data-role-import')) {await importFiles([...input.files]);return;}
        if (input.hasAttribute('data-role-resource')) {selected[kind]=input.value;editing='';search='';draw();return;}
        if (input.hasAttribute('data-role-bind-preset')) {await updateSettings({presetId:input.value});selected[kind]=input.value;editing='';search='';draw();return;}
        if (input.dataset.roleBindResource) {
          const field=kind==='lorebooks'?'lorebookIds':'regexIds';
          const values=activeIds().filter(id=>id!==input.dataset.roleBindResource);
          if(input.checked) values.push(input.dataset.roleBindResource);
          await updateSettings({[field]:values});draw();return;
        }
        if (input.dataset.roleCard) {await updateSettings({[input.dataset.roleCard]:input.checked});draw();return;}
        if (input.dataset.entryEnabled) {
          const entry=resource().entries.find(item=>item.id===input.dataset.entryEnabled);
          entry.enabled=input.checked;
          draw();
        }
      } catch(error) {toast(error.message);}
    };
    modal.oninput=event=>{
      const input=event.target;
      const draft=resource();
      if (input.hasAttribute('data-role-search')) {search=input.value;filterRows(modal);return;}
      if (!draft) return;
      if (input.hasAttribute('data-resource-name')) draft.name=input.value;
      if (input.dataset.basicField) draft.basic[input.dataset.basicField]=input.value;
      if (input.dataset.generationField) (draft.generation??={})[input.dataset.generationField]=input.value===''?null:Number(input.value);
      const id=input.closest('[data-editor]')?.dataset.editor;
      const entry=draft.entries.find(item=>item.id===id);
      if (!entry) return;
      if (input.dataset.regexTarget) {
        entry.targets=entry.targets.filter(value=>value!==input.dataset.regexTarget);
        if (input.checked) entry.targets.push(input.dataset.regexTarget);
      }
      const field=input.dataset.entryField;
      if (!field) return;
      if (input.type==='checkbox') entry[field]=input.checked;
      else if (input.type==='number') entry[field]=input.value===''?null:Number(input.value);
      else if (['keys','secondary','trims'].includes(field)) entry[field]=input.value.split('\n').filter(Boolean);
      else entry[field]=input.value;
      if (field==='pattern'||field==='flags') delete entry.issue;
    };
    for (const item of modal.querySelectorAll('[data-drag-entry]')) {
      item.ondragstart=event=>{dragging=item.dataset.dragEntry;event.dataTransfer.setData('text/plain',dragging);event.dataTransfer.effectAllowed='move';};
      item.ondragover=event=>{if(dragging){event.preventDefault();event.dataTransfer.dropEffect='move';}};
      item.ondragend=()=>{dragging='';};
      item.ondrop=event=>{
        if(!dragging)return;event.preventDefault();
        const entries=resource().entries;
        const from=entries.findIndex(entry=>entry.id===dragging);
        const to=entries.findIndex(entry=>entry.id===item.dataset.dragEntry);
        if(from>=0&&to>=0&&from!==to) entries.splice(to,0,entries.splice(from,1)[0]);
        dragging='';draw();
      };
    }
    const drop=modal.querySelector('[data-role-drop]');
    drop.ondragover=event=>{event.preventDefault();drop.classList.add('over');};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=event=>{event.preventDefault();drop.classList.remove('over');void importFiles([...event.dataTransfer.files]);};
  }
  draw();
}
