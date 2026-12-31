import {uiText} from './locale.mjs';
import {poseReport,stablePose} from './pose-check.mjs';
import {patchFeed,updateTasks,readingAnchor,imageSize} from './feed-view.mjs';
import {efficient,initEnergy,powerPanel,sleepDraft,originalImages} from './energy.mjs';
import {qwenPatch,activeScenes,paragraphArt,modes, fields, parameterFields, effective, visuals, withTriggers, storyPromptNeedsUpdate} from './shared.mjs';
import {mountSettings} from './settings.mjs';
import {catalogChoices, pickCatalogFile} from './catalog-controls.mjs';
import {mountRoleSettings,roleSummaries} from './role-settings.mjs';
import {mountGuide} from './guide.mjs';
import {mountModelCenter} from './model-center.mjs';
import {providerOf} from './providers.mjs';

const $=selector=>document.querySelector(selector);
const h=value=>String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
import {installModelPicker,modelPicker} from './provider-fields.mjs';
installModelPicker(action);
import {taskConnection,effortLabels,effortSlot,reasoningOptions,selectedEffort} from './reasoning.mjs';
const options=(items,current)=>items.map(([value,label])=>`<option value="${h(value)}"${String(value)===String(current)?' selected':''}>${h(label)}</option>`).join('');
const active=new Set(['queued','working','waiting','rendering']);
const statuses={queued:'排队中',working:'处理中',waiting:'等待 API 重试',rendering:'ComfyUI 生图中',done:'已完成',error:'失败',cancelled:'已取消'};
import {play,mountNovel,redrawNovel,showEditions,panelSettings} from './novel.mjs';
const jobNames={routes:'智能选项',story:'故事续写',outline:'拆分分镜',prompt:'写提示词',reply:'角色回复',roleImage:'提取对话画面',image:'生成图片'};
let board=false,pageSize=36,refreshTicket=0;
const drafts=new Map();
const referenceDrafts=new Map();
let modalReferences=[];
const checked=new Map();
const regions=new Map();
const dialog=$('#dialog');
let data={revision:-1,profiles:[],sessions:[],presets:[],jobs:[]};
let sid=localStorage.getItem('prompt-studio-session');
let targetId='';
let loading=false;
let toastTimer;
let actionInFlight=0;
let followLatest=true;
let latestFrame=0;
let comfyStatus={phase:'checking'};
import {studio} from './book.mjs';
const current=()=>data.sessions.find(item=>item.id===sid) ?? data.sessions[0];
const profile=()=>data.profiles.find(item=>item.id===current()?.profileId) ?? data.profiles[0];
const targets=()=>current() ? [...current().scenes,...current().messages.filter(item=>item.role==='assistant')] : [];
const findTarget=id=>targets().find(item=>item.id===id);
const focused=()=>findTarget(targetId);
const version=target=>target?.versions?.find(item=>item.id===target.selected) ?? target?.versions?.at(-1);
const jobs=()=>data.jobs.filter(job=>job.sid===current()?.id);
const finalPrompt=target=>withTriggers(version(target)?.rawPositive,effective(current(),profile(),target).loras);
const button=(label,cmd,value='',style='')=>`<button type="button" class="${style}" data-cmd="${cmd}" data-value="${h(value)}">${label}</button>`;
const when=value=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const controlNames={...visuals};
const searchNames={deepseek:'DeepSeek',openai:'OpenAI',claude:'Claude',gemini:'Gemini',qwen:'通义千问',tavily:'Tavily',bing:'Bing',wiki:'中文百科'};

function toast(message) {
  const element=$('#toast');
  element.textContent=message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>element.classList.remove('show'),4500);
}

function open(title,body) {
  releaseReferences(modalReferences);
  modalReferences=[];
  dialog.onkeydown=null;dialog.onclick=null;dialog.onchange=null;dialog.oninput=null;dialog.onsubmit=null;
  dialog.innerHTML=`<header class="dialog-head"><h2>${h(title)}</h2>${button('关闭','close','','subtle small')}</header><div class="dialog-body">${body}</div>`;
  if (!dialog.open) dialog.showModal();
  return dialog;
}

import {initAtelier,applyAppearance,appearance,wallpaper,storyTools,plan,tree,pages} from './atelier.mjs';
function showSettings(tab) {
  mountSettings({h,options,action,open,state:()=>data,toast,current,fileData,appearance},tab);
}

function showGuide(step='welcome') {
  mountGuide({h,options,action,open,state:()=>data,toast,showSettings,showModelCenter},step||'welcome');
}
function showModelCenter(){mountModelCenter({h,options,open,toast});}

function showRoleSettings(kind) {
  mountRoleSettings({h,options,action,open,state:()=>data,toast,current},kind);
}

function roleConfigRows(session) {
  const summaries=roleSummaries(data,session);
  const labels={presets:'对话预设',lorebooks:'世界书',regexGroups:'正则'};
  return `<div class="role-config-rows">${Object.entries(labels).map(([key,label])=>
    `<button type="button" class="role-config-row" data-cmd="roleConfig" data-value="${key}"><span>${label}</span><span title="${h(summaries[key])}">${h(summaries[key])}</span><b>›</b></button>`).join('')}</div>`;
}

function roleMarkup(value,detailKey='role',expandDetails=false) {
  const text=String(value??'');
  if (!/<\/?[a-z][^>]*>/iu.test(text)) return h(text);
  const template=document.createElement('template');
  template.innerHTML=text;
  const tags=new Set(['b','strong','i','em','u','s','del','small','mark','code','pre','p','div','span','br','hr',
    'blockquote','ul','ol','li','details','summary','h3','h4','h5','table','thead','tbody','tr','th','td']);
  let details=0;
  const show=node=>{
    if (node.nodeType===Node.TEXT_NODE) return h(node.textContent);
    if (node.nodeType!==Node.ELEMENT_NODE) return '';
    const tag=node.tagName.toLowerCase();
    if (['style','script','iframe','object','embed','template','svg','math'].includes(tag)) return '';
    if (!tags.has(tag)) return [...node.childNodes].map(show).join('');
    if (tag==='br'||tag==='hr') return '<'+tag+'>';
    const attributes=tag==='details'?' data-detail="'+h(detailKey+'-'+details++)+'"'+(expandDetails||node.hasAttribute('open')?' open':''):'';
    return '<'+tag+attributes+'>'+
      [...node.childNodes].map(show).join('')+'</'+tag+'>';
  };
  return [...template.content.childNodes].map(show).join('');
}

function roleBodyMarkup(item) {
  const raw=item.displayBodyRaw??item.text??'';
  const display=item.displayText??raw;
  const key='msg-'+item.id;
  const fragment=value=>{
    const template=document.createElement('template');
    template.innerHTML=value;
    return template.content;
  };
  const contents=value=>[...fragment(value).querySelectorAll('content')].map(node=>node.innerHTML.trim()).filter(Boolean);
  const narrative=contents(display);
  const originalNarrative=contents(raw);
  if (narrative.length||originalNarrative.length) {
    const formatted=fragment(display);
    for (const node of formatted.querySelectorAll('content')) node.remove();
    const holder=document.createElement('template');
    holder.content.append(formatted);
    const extra=roleMarkup(holder.innerHTML,key+'-extra');
    return `<div class="copytext role-rich">${roleMarkup((narrative.length?narrative:originalNarrative).join('\n\n'),key)}</div>`+
      (extra.trim()?`<details class="role-reasoning" data-detail="extra-${item.id}"><summary>附加内容</summary><div class="copytext role-rich">${extra}</div></details>`:'');
  }
  const rendered=roleMarkup(display,key);
  const visible=fragment(rendered);
  for (const node of visible.querySelectorAll('details:not([open]),summary')) node.remove();
  if (visible.textContent.trim()) return `<div class="copytext role-rich">${rendered}</div>`;
  if (raw.trim()) {
    const fallback=roleMarkup(raw,key+'-raw',true);
    return `<div class="copytext role-rich">${fallback||h(raw)}</div>`+
      (rendered.trim()?`<details data-detail="formatted-${item.id}"><summary>正则显示结果</summary><div class="copytext role-rich">${rendered}</div></details>`:'');
  }
  return '<p class="task-error">本次回复没有正文，可以重新生成或编辑消息。</p>';
}

async function refresh(force=false,nextId=sid) {
  if (loading && !force) return;
  loading=true;
  const ticket=++refreshTicket;
  try {
    const response=await fetch('/api/state?since='+(force?-1:data.revision)+(efficient?'&focus='+encodeURIComponent(nextId||''):''),{cache:'no-store'});
    if (!response.ok) throw new Error('无法读取本地工作台的数据');
    const next=await response.json();
    if (ticket===refreshTicket&&next.sessions && next.revision>=data.revision) {
      const previous=current()?.id;
      data=next;
      if(efficient)sid=data.sessions.find(x=>!x.cold)?.id;
      if (!sid || !data.sessions.some(item=>item.id===sid)) sid=current()?.id;
      if (previous!==current()?.id){followLatest=true;lastY=0;}
      render();
    }
  } finally {if(ticket===refreshTicket)loading=false;}
}

async function action(input) {
  actionInFlight++;
  try {
    const request=signal=>fetch('/api/action',{signal,method:'POST',headers:{'Content-Type':'application/json','X-Prompt-Studio':'1'},body:JSON.stringify(input)});
    const result=await directRequest(input,request);
    if(input.op!=='readVersions')await refresh(true);
    return result;
  } finally {actionInFlight--;}
}

function commit(region,html,protectFocus=false) {
  if (regions.get(region)===html) return;
  const element=$('#'+region);
  if (protectFocus && element.contains(document.activeElement) && document.activeElement.matches('textarea,input:not([type=checkbox]),select')) return;
  const details=[...element.querySelectorAll('details[open][data-detail]')].map(item=>item.dataset.detail);
  regions.set(region,html);
  if(region==='feed')patchFeed(element,originalImages(html));
  else element.innerHTML=html;
  for (const item of element.querySelectorAll('details[data-detail]')) if (details.includes(item.dataset.detail)) item.open=true;
}

function render() {
  if (!current()) return;
  commit('sidebar',sidebar());
  commit('topbar',topbar());
  const restore=!followLatest&&readingAnchor($('#feed'));
  commit('feed',feed(),true);
  updateTasks($('#feed'),jobs(),taskLine);
  const composerKey=sid+'|'+current().mode;
  if (regions.get('composerKey')!==composerKey) {
    regions.set('composerKey',composerKey);
    regions.delete('composer');
    commit('composer',composer());
  }
  redrawNovel();
  const styleButton=$('#prose-open');
  if(styleButton)styleButton.textContent='文风 · '+(current().book?.styleName||'沿用原文');
  const reply=$('#submit-idea');
  const effort=$('[data-effort]');
  if (effort) {
    const c=taskConnection(data,current()), slot=effortSlot(c), {levels,type}=reasoningOptions(c);
    const modelButton=$('[data-cmd=chatModel]');
    modelButton.textContent='AI · '+c.aiModel;
    modelButton.title='切换本对话模型 · '+c.aiModel;
    if (effort.dataset.slot!==slot) {
      effort.dataset.slot=slot;
      effort.innerHTML=options(levels.map(key=>[key,type==='unknown'?'未识别 · 默认':effortLabels[key]]));
      effort.disabled=type==='unknown';
      effort.parentElement.title=c.aiModel+' · '+(type==='unknown'?'没有可靠的档位信息，沿用服务商默认设置':'仅对本对话的当前文字模型生效。更高强度可能增加等待时间和费用。');
    }
    if (!effort.dataset.saving) effort.value=selectedEffort(current(),c);
  }
  const web=$('[data-web-search]');
  if (web) {
    web.checked=!!current().webSearch;
    const label=data.searchProvider==='auto'?(searchNames[data.nativeSearch]?searchNames[data.nativeSearch]+' 优先':'自动 · 免密钥'):searchNames[data.searchProvider];
    web.parentElement.querySelector('span').textContent='联网搜索 · '+label;
  }
  if (reply&&current().mode==='story') {
    const busy=!!current().serial||jobs().some(job=>job.kind==='story'&&active.has(job.status));
    reply.disabled=busy;
    reply.textContent=busy?'正在写作…':current().messages.length?'续写故事':'开始写作';
    $('#continue-story').hidden=!current().messages.some(item=>item.role==='assistant')||busy;
  }
  if (reply && current().mode==='role') {
    const busy=jobs().some(job=>job.kind==='reply'&&active.has(job.status));
    reply.disabled=busy;
    reply.textContent=busy?'角色回复中…':'发送';
  }
  commit('inspector',inspector(),true);
  applyAppearance();
  quick.filter();
  if (followLatest) scrollLatest();
  else if(restore)restore();
  updateJump();
}

function distanceToLatest() {
  const page=document.scrollingElement;
  return Math.max(0,page.scrollHeight-page.scrollTop-page.clientHeight);
}

function scrollLatest() {
  if (!followLatest||latestFrame||distanceToLatest()<1) return;
  latestFrame=requestAnimationFrame(()=>{
    if (followLatest) window.scrollTo(0,document.scrollingElement.scrollHeight);
    latestFrame=0;
  });
}

function sidebar() {
  return `<div class="brand"><span class="brand-mark">✦</span><div><strong>Prompt Studio</strong><span>PUBLIC &nbsp; / &nbsp; ComfyUI</span></div></div>
    <select data-language aria-label="界面语言 / Language" title="界面语言 / Language"><option value="zh-CN" translate="no">简体中文</option><option value="en" translate="no">English</option></select>
    <div class="side-modes">${Object.entries(modes).map(([mode,item])=>button(`<b>${item.icon}</b><span>${item.label}</span>`,'new',mode,'side-action mode-new')).join('')}</div>
    <div class="side-label">对话</div><section class="sessions">${data.sessions.map(session=>{
      const tasks=data.jobs.filter(job=>job.sid===session.id);
      const mark=tasks.some(job=>active.has(job.status))?'warn':tasks.at(-1)?.status==='error'?'bad':tasks.at(-1)?.status==='done'?'good':'';
      return `<div class="session-row" data-selected="${session.id===sid}">
        <button type="button" class="session" data-cmd="switch" data-value="${session.id}" aria-current="${session.id===sid}"><span>${modes[session.mode].icon}</span><span translate="${session.title===modes[session.mode].label?"yes":"no"}">${h(session.title)}</span>${mark?`<i class="status-dot ${mark}" title="${mark==='warn'?'任务进行中':mark==='bad'?'任务失败':'已完成'}"></i>`:''}</button>
        <button type="button" class="session-delete" data-cmd="deleteSession" data-value="${session.id}" title="删除对话" aria-label="删除对话 ${h(session.title)}">×</button>
      </div>`;
    }).join('')}</section>
    <div class="side-footer">
      ${efficient?button('性能与休眠','power','','side-action subtle small'):''}
      ${button('提示音与后台通知','alerts','','side-action subtle small')}
      ${button(data.game?'游戏模式 · 恢复出图':'游戏模式 · 暂停新出图','pauseImages','',data.game?'side-action primary small':'side-action subtle small')}
      ${window.studioDesktop?comfyStatus.phase==='online'?button('<i class="status-dot good"></i> ComfyUI 已连接','checkComfy','','side-action subtle small'):
        comfyStatus.phase==='starting'?'<p class="hint">ComfyUI 正在启动…</p>':comfyStatus.phase==='offline'?button('<i class="status-dot bad"></i> 启动 ComfyUI','startComfy','','side-action subtle small'):
        '<p class="hint">正在检测 ComfyUI…</p>':''}
      ${button('外观与个性化','appearance','','side-action subtle small')}
      ${button('<span>⚙</span> 工作台设置','settings','connections','side-action subtle')}
      ${button('模型下载 / AI 安装','modelCenter','','side-action subtle small')}
      ${button('新手引导 / 帮助中心','guide','welcome','side-action subtle small')}
      ${button(`<i class="status-dot ${data.keySet?'good':'warn'}"></i> ${data.keySet?h(providerOf(data.connection?.provider).label)+' 已配置':'连接 AI API'}`,'settings','connections','side-action subtle small')}
    </div>`;
}

function topbar() {
  const session=current();
  const count=jobs().filter(job=>active.has(job.status)).length;
  return `<div class="row">${button('☰','sidebar','','phone-sidebar small')}<div><h1 translate="${session.title===modes[session.mode].label?"yes":"no"}">${h(session.title)}</h1><div class="eyeline">${modes[session.mode].label} · ${h(profile()?.name ?? '')}${count?` · ${count} 项进行中`:''}</div></div></div>
    <div class="top-actions">
      ${session.mode!=='single'?button('创作室','studio','','primary small'):''}
      ${session.mode==='story'?(board?button('返回故事','storyReturn','','primary small'):session.scenes.length?button('选择分镜 · '+session.scenes.length,'storySelection','','small'):''):''}
      ${(session.messages.length||session.scenes.length)?button(board?'最新分镜':'最新消息','latest','','subtle small'):''}
      ${session.mode!=='single'?button(session.mode==='story'?'故事预设':'对话配置','roleConfig','presets','small'):''}${button('重命名','rename','','subtle small')}${button('复制对话','duplicate','','subtle small')}
      ${button('参数','panel','','phone-params small')}
    </div>`;
}

function taskLine(job) {
  const status=job.progress;
  let stage=statuses[job.status] ?? job.status;
  if (job.stage==='search'&&active.has(job.status)) stage='正在联网搜索';
  if (job.stage==='vision'&&active.has(job.status)) stage=job.status==='waiting'?'识图 API 等待重试':'识图中';
  if (status?.phase==='queued') stage=`ComfyUI 排队 · 第 ${status.position} 位`;
  if (status?.phase==='running') stage=status.label ? `执行 ${status.label}` : '准备模型';
  if (status?.phase==='saving') stage='接收成图';
  if (status?.phase==='sampling') stage='采样';
  const steps=status?.max>0;
  const fraction=steps ? `${status.value} / ${status.max}` : '';
  const label=`${jobNames[job.kind]} · ${stage}`+(job.retries&&active.has(job.status)?` · 第 ${job.retries} 次重试 · ${job.retryReason}`:'');
  return `<div class="task"><i class="status-dot ${active.has(job.status)?'warn':job.status==='error'?'bad':'good'}"></i><span>${h(label)}</span>
    ${job.partial&&active.has(job.status)?'<p class="copytext">'+h(job.partial)+'</p>':''}
    ${steps?`<span>${h(fraction)}${status.phase==='sampling'?' 步':''} · ${Math.round(status.value/status.max*100)}%</span>
      <progress aria-label="${h(stage)}进度" value="${status.value}" max="${status.max}"></progress>`
      :job.kind==='image' && job.status==='rendering' && status?.phase!=='queued' ? `<progress aria-label="${h(stage)}进度"></progress>` :''}
    ${job.error?`<span class="task-error">${h(job.error)}</span>`:''}
    ${active.has(job.status)?button(job.retries?'取消重试':'取消','cancel',job.id,'subtle small'):''}
    ${['error','cancelled'].includes(job.status)?button('重试','retry',job.id,'small'):''}
  </div>${(job.kind==='outline'||job.status==='error')?referenceGallery(job.referenceImages,'',job.id):''}`;
}

function referenceGallery(images,analysis='',key='') {
  if (!images?.length&&!analysis) return '';
  return `<div class="reference-gallery"><span class="tiny">参考图${images?.length?' · '+images.length+' 张':''}</span>
    ${images?.length?`<div class="reference-thumbs">${images.map(item=>`<a href="/reference/${h(item.file)}" target="_blank" rel="noopener" title="${h(item.name)}"><img src="/reference/${h(item.file)}" alt="${h(item.name||'参考图')}" loading="lazy"></a>`).join('')}</div>`:''}
    ${analysis?`<details data-detail="vision-${h(key)}"><summary>查看识图结果</summary><div class="copytext reference-analysis">${h(analysis)}</div></details>`:''}</div>`;
}

import {paintEditor,comparePaint} from './paint-editor.mjs';
import {quickTools} from './quick-tools.mjs';
import {ratios,factors,scalePatch,sizePatch} from './shared.mjs';

function paintActions(name,job) {
  const info=(data.profiles.find(p=>p.id===job.modelId)??profile()).paintInfo;
  return (info?button('局部重绘','paint',job.id+'|'+name,'small'):'')+(job.paintSource?button('重绘对比','paintCompare',job.paintSource+'|'+name,'small'):'');
}
function fileTools(name,job) {
  return `<div class="file-tools"><div class="tiny saved-path">保存位置 · ${h(data.mediaRoot+name)}</div>
    <div class="row">${window.studioDesktop?.revealImage?button('打开所在文件夹','revealImage',name,'small'):''}
    ${paintActions(name,job)}${button('复制路径','copyPath',name,'subtle small')}${button('高清放大','upscaleImage',job.id+'|'+name,'small')}</div></div>`;
}
const imageChecks=new Map();
const selectionKey=id=>sid+'|'+id;
function pictures(id) {
  return jobs().filter(j=>j.targetId===id&&j.kind==='image'&&j.files?.length)
    .flatMap(job=>job.files.map(name=>({name,job})));
}
function imageMeta(job) {
  const p=job.used??{};
  return [p.width&&p.height?p.width+' × '+p.height:'',job.upscaleFactor?'高清 '+job.upscaleFactor+'×':p.outputFactor?'输出 '+p.outputFactor+'×':'',
    p.steps?p.steps+' 步':'',(p.seed??job.sourceSeed)!=null?'种子 '+(p.seed??job.sourceSeed):'',when(job.created)].filter(Boolean).join(' · ');
}
function renderImages(target,story=false) {
  const id=target.id,items=pictures(id);
  if (!items.length) return '';
  const view=target.imageView??{},mode=view.mode??'list';
  const index=Math.max(0,items.findIndex(p=>p.name===(view.focus??items.at(-1).name)));
  const checks=imageChecks.get(selectionKey(id));
  const modes=[['list','列表'],['gallery','画廊'],['focus','聚焦']];
  const tool=(label,cmd,value=id,style='subtle small')=>button(label,cmd,value,style);
  const header=`<div class="picture-bar">
    <div class="row">
      ${version(target)?tool('编辑提示词','editPrompt')+tool('AI 重写 / 参考图','rewrite')+tool('版本','versions'):tool('参考图写词','referencePrompt')}
      ${tool('本图参数','focus')}${tool('再次生成','render',id,'primary small')}
    </div>
    <div class="row"><b class="tiny">${items.length} 张</b>
      ${modes.map(([key,label])=>tool(label,'viewPictures',id+'|'+key,key===mode?'small selected-view':'subtle small')).join('')}
      ${mode==='list'?tool('全部折叠','viewPictures',id+'|fold')+tool('全部展开','viewPictures',id+'|expand'):''}
      ${mode==='focus'?tool('←','turnPicture',id+'|-1')+'<span class="tiny">'+(index+1)+' / '+items.length+'</span>'+tool('→','turnPicture',id+'|1'):''}
      ${tool(checks?'取消多选':'多选','multiImages')}
      ${checks?tool(checks.size===items.length?'清除选择':'全选','selectImages')+tool('删除所选 ('+checks.size+')','deletePictures',id,'danger small'):''}
    </div>
  </div>`;
  return `<section class="picture-set" id="pictures-${id}">${header}<div class="attachments view-${mode}">${items.map(({name,job},i)=>{
    if (mode==='focus'&&i!==index) return '';
    const keepReading=!followLatest&&document.getElementById('pic-'+name)?.classList.contains('expanded-picture');
    const open=mode==='focus'||(mode==='list'&&(view.expanded?.[name]??(i===items.length-1||keepReading)));
    const key=id+'|'+name;
    const select=checks?`<label class="check"><input type="checkbox" data-picture="${key}"${checks.has(name)?' checked':''}>选中</label>`:'';
    const image=`<button class="picture-thumb" type="button" data-cmd="previewPicture" data-value="${key}" title="放大预览"><img ${imageSize(job)} src="/media/${h(name)}" loading="lazy" decoding="async" alt="第 ${i+1} 张成图"></button>`;
    const meta=`<span class="tiny grow">#${i+1} · ${job.cover?'章节封面 · ':''}${h(imageMeta(job))}</span>`;
    const actions=`<div class="row">${select}
      ${mode==='list'?tool(open?'折叠':'展开','togglePicture',key,'small'):mode==='gallery'?tool('聚焦此图','focusPicture',key,'small'):''}
      ${open?'':paintActions(name,job)}${tool('设为背景','wallpaper',name,'small')}${tool('仅此对话背景','chatWall',name,'subtle small')}${tool('继承参数','inheritPicture',key,'small') +tool('删除','deletePictures',key,'danger subtle small')}
    </div>`;
    if (!open) return `<div class="attachment compact-picture" id="pic-${h(name)}">${image}<div class="stack">${meta}${actions}</div></div>`;
    return `<div class="attachment expanded-picture" id="pic-${h(name)}"><div class="row">${meta}${actions}</div>${image}
      ${story?`<p class="story-narrative copytext">${h(target.narrative||target.description)}</p>`:''}
      ${fileTools(name,job)}
      <div class="row"><span class="tiny grow">${h(job.profileName)}</span>
        ${story?tool('修改这张图','storyImageRewrite',job.id+'|'+name,'small'):''}
        ${tool('出图记录','imageInfo',job.id)}${tool('按原参数重生','rerender',job.id,'small')}</div></div>`;
  }).join('')}</div>${story&&(mode==='gallery'||(mode==='list'&&items.every(({name},i)=>!(view.expanded?.[name]??i===items.length-1))))?`<p class="story-narrative copytext">${h(target.narrative||target.description)}</p>`:''}</section>`;
}

async function pictureView(id,patch) {
  followLatest=false;
  const section=()=>document.getElementById('pictures-'+id);
  const top=section()?.getBoundingClientRect().top;
  await action({op:'imageView',sid,targetId:id,...patch});
  if (patch.mode&&top<$('#topbar').offsetHeight&&section()) {
    window.scrollBy(0,section().getBoundingClientRect().top-$('#topbar').offsetHeight-4);
  }
}
function previewPicture(key) {
  const [id,file]=key.split('|'),items=pictures(id);
  let at=items.findIndex(p=>p.name===file);
  if (at<0) return;
  open('图片预览',`<div class="zoom-area"><img draggable="false" alt="成图预览"></div>
    <div class="row preview-tools"><button type="button" data-prev>← 上一张</button><span class="tiny" data-index></span>
    <button type="button" data-next>下一张 →</button><button type="button" data-fit>适应窗口</button>
    <button type="button" data-inherit>继承参数</button><a target="_blank" rel="noopener" data-original>原图</a></div>`);
  const area=dialog.querySelector('.zoom-area'),img=area.querySelector('img');
  let x=0,y=0,scale=1;
  function paint(){img.style.transform=`translate(${x}px,${y}px) scale(${scale})`;}
  function show(delta=0){
    at=(at+delta+items.length)%items.length;
    x=y=0;scale=1;paint();
    img.src='/media/'+items[at].name;
    dialog.querySelector('[data-original]').href=img.src;
    dialog.querySelector('[data-index]').textContent=(at+1)+' / '+items.length+' · '+imageMeta(items[at].job);
  }
  area.onwheel=e=>{e.preventDefault();scale=Math.min(10,Math.max(1,scale*(e.deltaY<0?1.16:1/1.16)));if(scale===1)x=y=0;paint();};
  area.onpointerdown=e=>area.setPointerCapture(e.pointerId);
  area.onpointermove=e=>{if(area.hasPointerCapture(e.pointerId)){x+=e.movementX;y+=e.movementY;paint();}};
  dialog.querySelector('[data-next]').onclick=()=>show(1);
  dialog.querySelector('[data-prev]').onclick=()=>show(-1);
  dialog.querySelector('[data-fit]').onclick=()=>show();
  dialog.querySelector('[data-inherit]').onclick=()=>cmds.inheritPicture(id+'|'+items[at].name);
  dialog.onkeydown=e=>{if (['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();show(e.key==='ArrowLeft'?-1:1);}};
  show();
}
function sources(search,key) {
  if (!search) return '';
  if (search.warning) return `<p class="hint web-warning">搜索 · ${h(search.warning)}，本次按已有信息生成。</p>`;
  const rows=search.sources.map(({title,url,snippet})=>{
    let link;
    try {link=new URL(url);} catch {return '';}
    if (!['http:','https:'].includes(link.protocol)) return '';
    return `<li><a data-source href="${h(link.href)}" target="_blank" rel="noopener noreferrer">${h(title)}</a> · ${h(link.hostname)}<p class="hint">${h(snippet)}</p></li>`;
  });
  const label=searchNames[search.provider]||'网页';
  const inline=search.provider==='openai'?search.sources.map(({url,title})=>/^https?:\/\//iu.test(url)?`<a data-source href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(title)}</a>`:'').join(' · '):'';
  return `${inline}<details class="web-sources" data-detail="sources-${h(key)}"><summary>搜索来源 · ${label}${search.fallback?'（免密钥）':''} · ${rows.length} 条 · ${h(search.query)}</summary><ol>${rows.join('')}</ol></details>`;
}

function promptBlock(target,collapse=false) {
  const selected=version(target);
  if (!selected) return '';
  const positive=finalPrompt(target);
  const rendered=`<div class="prompt-result">
    ${referenceGallery(selected.referenceImages,selected.imageAnalysis,selected.id)}
    <div class="prompt-meta"><span class="tiny">最终正向</span>${button('复制','copyPositive',target.id,'subtle small')}</div>
    <pre class="prompt-content">${h(positive)}</pre>
    <div class="prompt-meta"><span class="tiny">负向提示词</span>${button('复制','copyNegative',target.id,'subtle small')}</div>
    <pre class="prompt-content">${h(selected.negative)}</pre>
    ${selected.summary?`<p class="hint">${h(selected.summary)}</p>`:''}
    ${sources(selected.search,selected.id)}
    <div class="row">
      ${button('生成图片','render',target.id,'primary small')}
      ${button('编辑','editPrompt',target.id,'small')}
      ${button('重新生成提示词','prompt',target.id,'small')}${button('按要求重写','rewrite',target.id,'small')}
      ${button(`版本 ${target.versionCount??target.versions.length}`,'versions',target.id,'subtle small')}
    </div></div>`;
  return collapse?`<details data-detail="prompt-${target.id}"><summary>查看提示词 · ${target.versionCount??target.versions.length} 个版本</summary>${rendered}</details>`:rendered;
}

function taskSlot(job){return '<div class="task-slot" data-task-id="'+h(job.id)+'"></div>'}
function progress(targetId) {
  return jobs().filter(job=>job.kind!=='routes'&&(job.targetId ?? '')===targetId && job.status!=='done').map(taskSlot).join('');
}

function empty(session) {
  const mode=modes[session.mode];
  const title={single:'今天想画什么？',story:'从一个故事开始',role:'让角色走进画面'}[session.mode];
  const starter={single:[['雨夜街景','雨夜的巷口，一名穿深色风衣的人站在暖色路灯下，电影感，中景。'],['角色海报','一个戴护目镜的飞行员，复古航空海报，低角度，落日和暖色阴影。']],
    story:[['开篇示例','旧书店打烊前，店员发现一本会提前一天写下明天的书。先写他翻开第一页时发生的事。']],role:[]}[session.mode];
  return `<div class="empty"><div class="signature">${mode.icon}</div><h2>${title}</h2><p>${mode.help}</p><div class="starter">
    ${session.mode==='role'?button('选择或导入角色卡','card','','primary'):starter.map(([label,text])=>button(label,'starter',text)).join('')}
    ${session.mode==='story'?button('手动添加一幕','addScene','','subtle'):''}
  </div></div>`;
}

function editionButton(x){
  return button('历史版本 '+(1+(x.editions?.length||0)),'editions',x.id,'subtle small');
}
function illustratedText(s,m){
  const rows=paragraphArt(s,m,jobs());
  const plain=`<p class="story-narrative copytext">${h(m.displayText??m.text)}</p>`;
  if(!rows.some(r=>r.art.length))return plain;
  return rows.map(r=>`<p class="story-narrative copytext">${h(r.text)}</p>`+r.art.map(({x,file,files})=>`<figure class="chapter-art">
  <button type="button" class="picture-thumb" data-cmd="previewPicture" data-value="${x.id}|${h(file)}"><img ${imageSize(jobs().find(j=>j.files?.includes(file)))} loading="lazy" src="/media/${h(file)}" alt="${h(x.title)}"></button>
  <figcaption class="row"><strong>${h(x.title)}</strong>${button('重新生图','render',x.id,'small')}${button('查看分镜','storySelection',x.id,'small')}${files.length>1?button('上一版','turnInline',x.id+'|-1','small')+h((files.indexOf(file)+1)+' / '+files.length)+button('下一版','turnInline',x.id+'|1','small'):''}</figcaption></figure>`).join('')).join('');
}
function feed() {
  const session=current();
  let result='';
  if (!data.keySet) result+=`<div class="notice"><span>配置 AI API 后即可写词、拆分镜或与角色聊天。</span>${button('获取 API 与配置指南','guide','api','small')}</div>`;
  const start=efficient&&!board?Math.max(0,session.messages.length-pageSize):0;
  const visible=session.messages.slice(start);
  if(start)result+=button('加载较早的对话 · 还有 '+start+' 条','older','','small');
  result+=progress('');
  result+=jobs().filter(j=>j.kind==='routes'&&active.has(j.status)&&j.retries).map(taskSlot).join('');
  if(data.game)result+='<div class="notice">游戏模式 · 新图片任务已暂停，可从左下角恢复。已提交的图片仍会继续。</div>';
  for(const job of jobs().filter(j=>j.note).slice(-3))result+='<div class="hint">'+h(job.note)+'</div>';
  if (session.mode==='single') {
    if (!session.messages.length) return result+empty(session);
    return result+visible.map(item=>`<article id="target-${item.id}" class="card ${targetId===item.id?'is-focused':''}">
      <div class="card-header"><h3>画面构想</h3>${button(targetId===item.id?'正在调参':'本图参数','focus',item.id,'subtle small')}</div>
      <p class="copytext">${h(item.idea)}</p>
      ${version(item)?'':referenceGallery(item.referenceImages,'',item.id)}
      ${progress(item.id)}${promptBlock(item)}${renderImages(item)}
    </article>`).join('');
  }
  if (session.mode==='role') {
    if (session.roleDisplayError) result+=`<p class="task-error">${h(session.roleDisplayError)}</p>`;
    if (!session.card) return result+empty(session);
    result+=`<div class="story-bulk"><div class="row"><span class="pill">角色卡</span><strong>${h(session.card.name)}</strong></div>${button('查看角色卡','cardPreview','','small')}</div>`;
    return result+visible.map((item,index)=>`<article id="target-${item.id}" class="message ${item.role}">
      <span class="message-avatar">${h(item.role==='assistant'?(item.speaker||session.card.name).slice(0,1):'我')}</span>
      <div class="message-body"><div class="message-name">${h(item.role==='assistant'?(item.speaker||session.card.name):session.userName || '我')}</div>
      ${referenceGallery(item.referenceImages,item.imageAnalysis,item.id)}
      ${item.displayReasoning?`<details class="role-reasoning" data-detail="reason-${item.id}"><summary>模型思考</summary><div class="copytext role-rich">${roleMarkup(item.displayReasoning,'reason-'+item.id)}</div></details>`:''}
      ${roleBodyMarkup(item)}${sources(item.search,item.id)}${activeScenes(session,item).map(x=>`<div class="card stack"><div class="row"><b>${h(x.title)}</b>${button('写提示词','prompt',x.id,'small')}${button('生成插图','render',x.id,'small')}${button('本幕参数','focus',x.id,'small')}</div>${progress(x.id)}${promptBlock(x,true)}${renderImages(x,true)}</div>`).join('')}
      ${item.truncated?'<p class="task-error">回复达到预设的输出长度上限，可调整对话预设后重新生成。</p>':''}
      <div class="row">${item.role==='assistant'&&session.messages.slice(0,index+start).some(message=>message.role==='user')?button('重新生成回复','roleRegenerate',item.id,'subtle small')+editionButton(item):''}${button(item.mark?'★ 存档':'存档 / 书签','studio',item.id,'subtle small')}${button('编辑','roleMessageEdit',item.id,'subtle small')}${button('删除','roleMessageDelete',item.id,'danger small')}</div>
      ${item.role==='assistant'?`<div class="row">${button('分镜插图','panels',item.id,'small')}${button('为此幕出图','roleImage',item.id,'subtle small')}${button('本图参数','focus',item.id,'subtle small')}</div>${progress(item.id)}${renderImages(item)}${promptBlock(item,true)}`:''}
      </div></article>`).join('');
  }
  result+=storyTools(session);
  if(session.roleDisplayError)result+=`<p class="task-error">${h(session.roleDisplayError)}</p>`;
  if (!session.scenes.length&&!session.messages.length) return result+empty(session);
  if (!board&&session.messages.length) {
    let part=session.messages.slice(0,start).filter(x=>x.role==='assistant').length;
    result+=`<div class="story-bulk"><span class="hint">每轮新增一段，拆镜和配图按需进行。</span>${button('编辑故事设定','storyEdit','','subtle small')}</div>`;
    return result+visible.map(item=>{
      const author=item.role==='user';
      const scenes=activeScenes(session,item);
      return `<article id="target-${item.id}" class="message ${item.role}">
        <span class="message-avatar">${author?'我':++part}</span>
        <div class="message-body"><div class="message-name">${author?'创作要求':item.frame?.title?h(item.frame.title):'第 '+part+' 段'}</div>
        ${referenceGallery(item.referenceImages,item.imageAnalysis,item.id)}
        ${illustratedText(session,item)}${sources(item.search,item.id)}
        ${item.panelNote?`<small>${h(item.panelNote)}</small>`:''}${scenes.map(x=>progress(x.id)).join('')}
        ${author?'':`<div class="row">${button('重新生成本段','storyRedo',item.id,'small')}${editionButton(item)}${button('自动插图','panels',item.id,'small')}${button('拆分镜','splitPassage',item.id,'small')}${scenes.length?button('查看 '+scenes.length+' 幕','storySelection',scenes[0].id,'primary small'):''}
        ${button(item.mark?'★ 存档 / 改写':'存档 / 改写','studio',item.id,'subtle small')}${button('章节封面','cover',item.id,'subtle small')}${button('编辑正文','editPassage',item.id,'subtle small')}${button('复制','copyPassage',item.id,'subtle small')}</div>`}
        
        ${progress(item.id)}${item.versions?.length?promptBlock(item,true):''}${renderImages(item)}</div></article>`;
    }).join('');
  }
  const selections=new Set(selectedScenes());
  result+=`<div class="card"><div class="card-header"><h2>故事与连续性</h2>${button('编辑故事设定','storyEdit','','subtle small')}</div>
    <p class="hint">${session.cast.length} 个角色 · ${session.continuity.length} 条连续性变化</p>
    ${button('返回故事继续写','storyReturn','','small')}
    ${session.story?`<details data-detail="story"><summary>查看故事</summary><p class="copytext">${h(session.story)}</p></details>`:''}</div>
    <div id="story-selection" class="story-bulk"><strong>分镜 · ${session.scenes.length} 幕 · 已选 ${selections.size} 幕</strong><div class="row">
      ${button(selections.size===session.scenes.length?'取消全选':'全选','allScenes','','subtle small')}
      ${button('为所选写词','bulkPrompt','','small')}${button('为所选出图','bulkRender','','primary small')}${button('添加分镜','addScene','','small')}
    </div></div><p class="hint">勾选需要的分镜，出图时会自动撰写缺失或需要更新的提示词。</p>`;
  return result+session.scenes.map((item,index)=>`<article id="target-${item.id}" class="card ${targetId===item.id?'is-focused':''}">
    <div class="card-header">
      <div class="card-title"><input type="checkbox" data-check-scene="${item.id}" aria-label="选择第 ${index+1} 幕"${selections.has(item.id)?' checked':''}><h3>${index+1}. ${h(item.title)}</h3>${item.passageId?button('第 '+(session.messages.filter(msg=>msg.role==='assistant').findIndex(msg=>msg.id===item.passageId)+1)+' 段','storyReturn',item.passageId,'subtle small'):''}</div>
      <div class="row">${button('重新生成本幕','sceneRedo',item.id,'small')}${editionButton(item)}${button('编辑本幕','sceneEdit',item.id,'subtle small')}${button('↑','sceneUp',item.id,'subtle small')}${button('↓','sceneDown',item.id,'subtle small')}${button('本幕参数','focus',item.id,'subtle small')}</div>
    </div>
    ${renderImages(item,true)||`<p class="story-narrative copytext">${h(item.narrative||item.description)}</p>`}
    ${sources(item.search,item.id)}
    <details class="story-visual" data-detail="visual-${item.id}"><summary>查看本幕画面描述</summary><p class="copytext">${h(item.description)}</p></details>
    ${storyPromptNeedsUpdate(item)&&version(item)?'<p class="hint">本幕设定已更新，下次出图会重新撰写提示词。</p>':''}
    <div class="row story-actions">${button(version(item)?'生成本幕新图':'生成本幕图片','render',item.id,'primary small')}${button(version(item)?'重写本幕提示词':'写本幕提示词',version(item)?'rewrite':'prompt',item.id,'small')}${version(item)?'':button('参考图写词','referencePrompt',item.id,'subtle small')}</div>
    ${progress(item.id)}${promptBlock(item,true)}
  </article>`).join('');
}

function composer() {
  const session=current();
  const mode=modes[session.mode];
  const draft=drafts.get(sid) ?? {};
  const images=referenceDrafts.get(sid)??[];
  return `<form class="composer" id="idea-form">
    ${session.mode!=='single'?'<section id="vnstrip"></section>':''}
    <textarea name="idea" id="idea" aria-label="输入内容" rows="2" placeholder="${h(mode.placeholder)}">${h(draft.idea)}</textarea>
    ${referencePicker(images)}
    <div class="composer-controls"><div class="row">
      <button type="button" class="small" data-cmd="chatModel">AI 模型</button><label class="effort-control">思考模式<select data-effort aria-label="本对话推理强度"></select></label>
      <label class="check web-switch" title="开启后，AI 提炼的关键词会发送给搜索服务。可在设置的连接页更换服务。"><input type="checkbox" data-web-search><span>联网搜索</span></label>
      ${session.mode==='story'?'<button type="button" class="small" id="prose-open" data-cmd="studio">文风</button><button id="continue-story" type="button" class="small" data-cmd="continueStory">继续</button>':''}
      ${session.mode==='single'?`<label class="check"><input type="checkbox" name="manual"${images.length?' disabled':draft.manual?' checked':''}>将输入直接作为正向词</label>`:''}
      ${session.mode==='role'?button('角色卡',session.card?'cardPreview':'card','','subtle small'):''}
    </div><button type="submit" class="primary" id="submit-idea">${{single:'写提示词',story:'开始写作',role:'发送'}[session.mode]}</button></div>
  </form>`;
}

function paramControl(key,settings,workflow,custom) {
  const field=custom ? {label:custom.name,kind:custom.kind,step:'any'} : fields[key];
  const value=settings.params[key] ?? custom?.default ?? '';
  const label=`<span class="label-row"><span>${h(field.label)}</span>${settings.autoKeys.includes(key)?'<span class="pill">LoRA</span>':''}</span>`;
  const locked=settings.qSpeed&&['steps','cfg','sampler','scheduler'].includes(key);
  const attrs=`${locked?'disabled ':''}data-param="${h(key)}" aria-label="${h(field.label)}"`;
  const mapped=workflow?.mapping[key] || custom;
  if (field.kind==='boolean') return `<label class="field">${label}<input ${attrs} type="checkbox"${value?' checked':''}></label>`;
  if (['sampler','scheduler'].includes(key)) {
    if(locked&&key==='scheduler')return `<label class="field">${label}<select ${attrs}><option value="manual">专用时间表</option></select></label>`;
    const choices=data.catalog?.profiles?.[profile().id]?.sampling?.[key] ?? data.catalog?.sampling?.[key];
    return `<label class="field">${label}<select ${attrs}>${options(catalogChoices(choices,value),value)}</select></label>`;
  }
  const bounds=[['min',field.min],['max',field.max],['step',field.step]].filter(([,val])=>val!=null).map(([key,val])=>` ${key}="${h(val)}"`).join('');
  return `<label class="field" title="${mapped?'已映射到工作流':'工作流未映射此参数'}">${label}<input ${attrs} type="${field.kind==='number'?'number':'text'}" value="${h(value)}"${bounds}></label>`;
}

function modelControl(slot, model, session, target) {
  const scope=target ?? session;
  const override=scope.assets?.[slot.key] ?? '';
  const inherited=(target ? session.assets?.[slot.key] : undefined) ?? slot.value;
  const available=data.catalog?.profiles?.[model.id]?.assets?.[slot.key];
  return `<div class="form-row">
    <label class="field">${h(slot.label)}<select data-model-slot="${h(slot.key)}" aria-label="${h(slot.label)} ${h(slot.node)}" title="${h(override || inherited)}">
      ${options(catalogChoices(available,override,'沿用 · '+inherited),override)}
    </select></label>
    ${window.studioDesktop?button('从文件夹选择','pickModel',slot.key,'small'):''}
  </div>`;
}

function featureControls(model,settings,target,source) {
  const workflow=model.workflow;
  const modules=workflow?.features?.filter(f=>f.source===source)??[];
  if (!modules.length) return '';
  const bounds={steps:['步数',1,10000,1],cfg:['CFG',0,100,.1],denoise:['重绘幅度',.001,1,.001],bbox_threshold:['检测阈值',0,1,.01],strength:['强度',0,10,.01],start_percent:['起始比例',0,1,.01],end_percent:['结束比例',0,1,.01],scale_by:['节点原始倍率',.01,8,.01]};
  return modules.map(f=>{
    const key='module_'+f.id;
    const enabled=settings.params[key]??f.enabled;
    const slots=workflow.modelSlots.filter(slot=>slot.input==='lllite_name'&&slot.node===f.id||slot.folder==='upscale_models'&&f.label==='超清放大');
    const fields=f.fields.map(field=>{
      const [name,min,max,step]=bounds[field.key];
      const param=f.id===workflow.pose?.main&&field.key==='strength'?'controlStrength':key+'_'+field.key;
      return `<label class="field">${name}<input type="number" min="${min}" max="${max}" step="${step}" data-param="${h(param)}" value="${h(settings.params[param]??field.value)}"></label>`;
    }).join('');
    return `<div class="feature"><label class="check"><input type="checkbox" data-param="${h(key)}"${enabled?' checked':''}>${h(f.label)}</label>
      ${enabled&&(fields||slots.length)?`<details data-detail="${h(key)}"><summary>参数</summary><div class="grid2">${fields}</div>${slots.map(slot=>modelControl(slot,model,current(),target)).join('')}</details>`:''}</div>`;
  }).join('');
}

async function showPose() {
  const model=profile(),owner=current(),target=focused();
  const settings=effective(owner,model,target);
  const {openPose}=await import('./pose-editor.mjs');
  await openPose(open,settings,model.workflow.pose,async (data,{pose,preview,skeleton,guide,strength})=>{
    const {reference,referenceImages}=await action({op:'uploadControl',posePreview:preview,mime:'image/png',name:'pose-'+crypto.randomUUID()+'.png',data});
    const qSkeleton=skeleton?(await action({op:'uploadControl',mime:'image/png',name:'joints-'+crypto.randomUUID()+'.png',data:skeleton})).reference:null;
    const selected=model.workflow.features.some(f=>f.source==='model'&&(settings.params['module_'+f.id]??f.enabled));
    const paramPatch=model.workflow.qwen?{qControl:settings.params.qControl==='reference'?'reference':'patch',qPatch:settings.params.qPatch||qwenPatch}:selected?{}:{['module_'+model.workflow.pose.main]:true};
    if(strength!=null)paramPatch.controlStrength=strength;
    await action({op:target?'target':'session',sid:owner.id,targetId:target?.id,patch:{},paramPatch,controlPatch:{type:'pose',reference,pose,qSkeleton,poseGuide:{...guide,referenceImages},poseSize:[settings.params.width,settings.params.height]}});
    toast('已应用 3D 姿势 · 下次写词或重写时生效');
  },{action,owner:owner.id,library:data.poseLibrary??[]});
}

function factorPicker(key,value,includeDefault=false) {
  const list=includeDefault?[[0,'按工作流']]:[];
  for (const n of factors) list.push([n,n+'×']);
  if (!list.some(([n])=>n===value)) list.push([value,value+'×']);
  list.push(['custom','自定义…']);
  return `<select data-size="${key}">${options(list,value)}</select>`;
}
const quick=quickTools({h,button,modalForm,open,action,setScope,toast,get:()=>effective(current(),profile(),focused()).params,saved:()=>data.ratios??[]});
function sizeControls(p,workflow) {
  const modules=workflow?.features?.filter(f=>f.label==='超清放大')??[];
  const active=modules.some(f=>p['module_'+f.id]??f.enabled);
  const factor=p.outputFactor??0;
  return `<div class="size-controls">
    <div class="row">${button('自定义比例','customRatio','','small')}${button('横竖互换','flipRatio','','subtle small')}</div>
    <label class="check"><input type="checkbox" data-param="lockAspect"${p.lockAspect?' checked':''}>锁定宽高比</label>
    <label class="form-row">生图分辨率倍率${factorPicker('renderFactor',p.renderFactor??1)}</label>
    <div class="tiny">基准 ${p.baseWidth??p.width} × ${p.baseHeight??p.height} · 生图 ${p.width} × ${p.height}<br>等比对齐 8 像素，手动改尺寸会重设基准。</div>
    <label class="form-row">成图高清放大倍率${factorPicker('outputFactor',factor,true)}</label>
    <div class="tiny">${active?'使用工作流放大节点':factor?'普通插值'+(modules.length?' · 可勾选下方超清放大':''):'不额外缩放'} · ${factor?'预计输出 '+Math.round(p.width*factor)+' × '+Math.round(p.height*factor):'保留工作流输出尺寸'}</div>
    ${p.width*p.height>2304000?'<div class="tiny web-warning">直接大尺寸生图会增加显存占用，可改用成图放大。</div>':''}
  </div>`;
}
function inspector() {
  const session=current(), model=profile(), target=focused();
  const localized=target && effective(session,model,target);
  const settings=localized ?? effective(session,model);
  const p=settings.params;
  const scoped=target?`只应用到${session.mode==='story'?'当前分镜':'当前画面'}`:'对话默认值';
  const sampling=[['','模型默认'],...(model.sampling ?? []).map(item=>[item.id,item.name])];
  const ratio=(a,b)=>p.width*b===p.height*a;
  const autoOptions=session.mode==='role'?[['scene','场景变化时'],['always','每条角色回复'],['off','手动出图']]:[['off','手动出图'],['on','写词完成后']];
  const slots=model.workflow?.modelSlots ?? [];
  const primary=slots.filter(slot=>slot.primary);
  const other=slots.filter(slot=>!slot.primary&&(!model.workflow.features?.length||!['model_patches','upscale_models'].includes(slot.folder)));
  const library=[...model.loraLibrary,...settings.loras.filter(l=>!model.loraLibrary.some(item=>item.id===l.id))];
  const enhancements=featureControls(model,settings,target,'image');
  const pose=model.workflow?.pose,qwen=model.workflow?.qwen;
  const qp=settings.params;
  const poseWarnings=poseReport(settings.control).problems;
  if(settings.control.type==='pose'&&settings.loras.length>=4)poseWarnings.push('已叠加多条 LoRA。若比例异常，建议先降低体型或肢体类权重再对比。');
  const qSelect=(key,title,choices,defaultValue)=>`<label class="field">${title}<select data-param="${key}">${options(choices,qp[key]??defaultValue)}</select></label>`;
  const qPatches=[...new Set([qwenPatch,...data.catalog?.qPatches||[]])];
  return `<div class="panel-head"><h2>生成参数</h2><div class="row">${button('刷新选项','refreshCatalog','','subtle small')}${button('收起','panel','','phone-params subtle small')}</div></div>
  ${session.mode!=='single'?`<section class="panel-block"><h3>${session.mode==='story'?'故事续写':'角色对话'}</h3>${roleConfigRows(session)}</section>`:''}
  <section class="panel-block stack">
    <label class="field">模型档案<select data-inspector="profileId">${options(data.profiles.map(item=>[item.id,item.name]),model.id)}</select></label>
    <div class="form-row"><label class="field">内置提示词版本<select data-inspector="instructionVersion">${options((data.instructionVersions??[]).map(item=>[item.id,item.name+(item.remark?'（'+item.remark+'）':'')]),data.activeInstructionVersion)}</select></label>${button('管理','settings','instructions','subtle small')}</div>
    ${primary.map(slot=>modelControl(slot,model,session,target)).join('')}
    ${other.length?`<details data-detail="model-assets"><summary>文本编码器、VAE 等模型文件</summary><div class="stack">${other.map(slot=>modelControl(slot,model,session,target)).join('')}</div></details>`:''}
    ${data.catalog?.error?`<p class="hint">${h(data.catalog.error)}</p>`:''}
    <label class="field">破甲预设<select data-inspector="presetId">${options([['','未选择'],...data.presets.map(item=>[item.id,item.name])],session.presetId)}</select></label>
    <div class="row"><span class="tiny grow">${h(model.workflow?.name ?? '未连接工作流')} · ${model.skills.filter(item=>item.enabled).length} <span translate="no">Skills</span></span>${button('管理','settings','profiles','subtle small')}</div>
    <label class="field">自动出图<select data-inspector="auto">${options(autoOptions,session.auto)}</select></label>
  </section>
  <section class="panel-block">
    <div class="panel-head"><span class="pill">${scoped}</span>${target?button('回到会话参数','unfocus','','subtle small'):button('重置手动值','resetParams','','subtle small')}</div>
    <div class="stack">
      <div class="form-row"><label class="field">采样预设<select data-inspector="samplingId">${options(sampling,target?.samplingId ?? session.samplingId ?? '')}</select></label>${button('管理','settings','sampling','subtle small')}</div>
      <div><h3>分辨率</h3>
        <div class="ratio">${ratios.map(([label,w,ht])=>button(label,'ratio',w+'x'+ht,ratio(w,ht)?'on':'')).join('')}</div>
        <div class="grid2">${['width','height'].map(key=>paramControl(key,settings,model.workflow)).join('')}</div>
        ${sizeControls(p,model.workflow)}
      </div>
      ${settings.qSpeed?`<div class="hint">${h(settings.qSpeed)} · Euler / CFG 1 · 专用时间表。切换加速 LoRA 会自动替换，取消勾选恢复原参数。</div>`:''}
      <div class="grid2">${['steps','cfg','sampler','scheduler','seed','batch'].map(key=>paramControl(key,settings,model.workflow)).join('')}</div>
      <details data-detail="advanced"><summary>高级设置</summary><div class="stack">
        <div class="grid2">${(pose?['denoise']:['denoise','controlStrength']).map(key=>paramControl(key,settings,model.workflow)).join('')}</div>
        ${(model.workflow?.custom ?? []).map(field=>paramControl(field.id,settings,model.workflow,field)).join('')}
        ${button('重置当前范围的手动值','resetParams','','subtle small')}
      </div></details>
    </div>
  </section>
  ${enhancements?`<section class="panel-block stack"><h2>修复与放大</h2>${enhancements}</section>`:''}
  <section class="panel-block stack">
    ${qwen?`<h2>Qwen 2.1 · 推理优化</h2>
    <div class="grid2">${qSelect('qDevice','缓存位置',[['auto','自动'],['gpu','显存'],['cpu','内存'],['off','关闭']],'auto')}${qSelect('qPrecision','缓存精度',[['default','原精度'],['int8','INT8'],['int4','INT4 · 更省内存']],'int8')}</div>
    <label class="check"><input type="checkbox" data-param="qTiled"${qp.qTiled===false?'':' checked'}>分块解码</label>
    <label class="check"><input type="checkbox" data-param="qFls"${settings.qSpeed?' disabled':''}${qp.qFls?' checked':''}>FLS 采样 · 实验性</label>
    <small>默认 25 步 · CFG 1。FLS 会改变细节表现，遇到异常请关闭。采样尺寸自动对齐 32 像素后恢复目标尺寸。</small>
    </section><section class="panel-block stack"><h2>Qwen · 参考图与姿势</h2>
    <label class="field">输入方式<select data-control="type">${options([['off','纯文生图'],['other','参考图编辑'],['pose','3D 姿势引导'],['union','ControlNet · 上传控制图']],settings.control.type==='other'&&qp.qControl==='patch'?'union':settings.control.type)}</select></label>
    ${settings.control.type==='pose'&&qp.qControl!=='patch'?`<label class="check"><input type="checkbox" data-param="qPoseLora"${qp.qPoseLora===false?'':' checked'}>自动加载 VNCCS 姿势 LoRA</label>${qp.qPoseLora===false?'':`<label class="field">自动权重 · 手动勾选时以列表为准<input type="number" min="0" max="2" step="0.05" data-param="qPoseWeight" value="${h(qp.qPoseWeight??1)}"></label>`}`:''}
    ${settings.control.type==='off'?'':`${qSelect('qControl','引导方式',[['reference','原生视觉参考'],['patch','Fun ControlNet · INT8']],'reference')}
    ${qp.qControl==='patch'?`${qSelect('qPatch','Qwen 2.1 专用权重',qPatches.map(x=>[x,x===qwenPatch?'Fun Union · INT8（已适配）':x]),qwenPatch)}<label class="field">控制强度<input type="number" min="0" max="10" step="0.05" data-param="controlStrength" value="${h(qp.controlStrength??1)}"></label><div class="grid2">${[['qStart','开始比例',0],['qEnd','结束比例',1]].map(([k,t,v])=>`<label class="field">${t}<input type="number" min="0" max="1" step=".05" data-param="${k}" value="${h(qp[k]??v)}"></label>`).join('')}</div><small>${settings.control.pose?'使用人偶投影的彩色骨架图。':'可上传姿势骨架、深度、边缘或线稿等控制图。普通照片请先使用姿势识别。'}</small>`:'<small>参考图按目标比例居中裁切。原生参考不依赖 ControlNet 权重，姿势可能有偏差。</small>'}`}`:`<div class="panel-head"><h2>ControlNet</h2></div>
    <label class="check"><input type="checkbox" data-control="enable"${settings.control.type!=='off'?' checked':''}>使用 ControlNet</label>`}
    ${pose?button(settings.control.pose?'编辑 3D 姿势 / 导入新图片':'导入图片识别 / 3D 摆姿势','pose','','small'):''}
    ${settings.control.type==='off'?'':`${pose?featureControls(model,settings,target,'model'):`<label class="field">控制类型<select data-control="type">${options(Object.entries(controlNames).filter(([key])=>key!=='off'),settings.control.type)}</select></label>`}
    ${pose&&(settings.control.type==='pose'||qp.qControl==='patch')?`<div class="stack card">
      <strong>姿势检查</strong>
      ${poseWarnings.map(text=>'<small>'+h(text)+'</small>').join('')}
      <label class="check"><input data-param="poseFit" type="checkbox" ${qp.poseFit===false?'':'checked'}>保持比例，贴边时自动留白</label>
      <small>主控 0.9 · ${qwen?'控制到 85%':'控制到 90% · 关闭轮廓叠加'}${Math.max(p.width/p.height,p.height/p.width)>2.5?' · 画幅调整为 '+(p.width<p.height?'832 × 1248':'1248 × 832'):''}</small>
      ${button('应用稳姿参数','stablePose','','small')}</div>`:''}
    ${pose&&settings.control.poseGuide?`<details data-detail="pose-guide"><summary>最终姿势 · ${({strict:'严格遵循',balanced:'适度参考',free:'自由发挥'})[settings.control.poseGuide.level]}</summary>
      <div class="stack"><img class="guide-pose" src="/reference/${h(settings.control.poseGuide.referenceImages[0].file)}" alt="最终人偶">
      <label class="field">姿势分析 · 可编辑<textarea rows="4" data-control="poseText" placeholder="下次写词时自动分析，或打开编辑器预览">${h(settings.control.poseGuide.analysis)}</textarea></label></div></details>`:''}
    ${pose&&settings.control.poseSize&&settings.control.poseSize.join('x')!==[p.width,p.height].join('x')?'<p class="hint">画幅已变。开启保持比例后将按新画幅等比适配控制图，可重新编辑姿势确认取景。</p>':''}
    <label class="field">${qwen&&qp.qControl==='patch'?'上传控制图':qwen&&settings.control.type==='other'?'上传编辑原图':pose?'直接上传成品控制图（跳过姿势识别）':'参考图'} <input type="file" data-control-file accept="image/png,image/jpeg,image/webp"></label>
    <label class="field">ComfyUI 输入文件<input data-control="reference" value="${h(settings.control.reference)}" placeholder="也可以填入已上传的路径"></label>
    <label class="field">提示词参考备注<textarea data-control="notes" rows="2" placeholder="描述控制图已确定的内容">${h(settings.control.notes)}</textarea></label>`}
  </section>
  <section class="panel-block">
    <div class="panel-head"><h2>LoRA</h2>${button('添加 / 管理','settings','loras','subtle small')}</div>
    ${quick.loras(library,settings,session,target)}
  </section>`;
}

async function switchTo(next) {
  board=false;pageSize=36;
  if(efficient&&next!==sid){targetId='';followLatest=true;await refresh(true,next);if(sid!==next)return}
  sid=next;
  targetId='';
  localStorage.setItem('prompt-studio-session',sid);
  $('.app').classList.remove('sidebar-open','params-open');
  followLatest=true;
  render();
}

async function copy(text) {
  if (!text) {toast('这段提示词为空');return;}
  await navigator.clipboard.writeText(text);
  toast('已复制');
}

function setScope(patch,overrides={}) {
  return action({op:focused()?'target':'session',sid,targetId,patch,...overrides});
}

function focusTarget(id) {
  targetId=id;
  if (id && matchMedia('(max-width:850px)').matches) $('.app').classList.add('params-open');
  render();
}

function textField(name,label,value='',multiline=false) {
  return `<label class="field">${h(label)}${multiline
    ? `<textarea name="${name}" rows="${multiline===true?5:multiline}">${h(value)}</textarea>`
    : `<input name="${name}" value="${h(value)}">`}</label>`;
}

function referencePreviews(items) {
  return items.map((item,index)=>`<div class="reference-preview"><img src="${h(item.url)}" alt="${h(item.file.name)}" title="${h(item.file.name)}"><button type="button" data-reference-remove="${index}" aria-label="移除参考图 ${index+1}">×</button></div>`).join('');
}

function referencePicker(items=[]) {
  return `<div class="reference-picker" data-reference-picker><div class="reference-thumbs" data-reference-previews>${referencePreviews(items)}</div><div class="row"><button type="button" class="small" data-reference-choose>＋ 添加参考图</button><span class="hint">粘贴或拖入图片 · 最多 6 张</span></div><input type="file" data-reference-file accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden aria-label="选择参考图"></div>`;
}

function releaseReferences(items) {
  for (const item of items??[]) URL.revokeObjectURL(item.url);
}

function referencesOf(form) {
  return form.id==='idea-form'?(referenceDrafts.get(sid)??[]):modalReferences;
}

function setReferences(form,items) {
  if (form.id==='idea-form') {
    if (items.length) referenceDrafts.set(sid,items);else referenceDrafts.delete(sid);
  }
  else modalReferences=items;
  form.querySelector('[data-reference-previews]').innerHTML=referencePreviews(items);
  const manual=form.querySelector('[name="manual"]');
  if (manual) {
    manual.disabled=!!items.length;
    if (items.length) manual.checked=false;
  }
}

function addReferences(form,files) {
  const currentItems=referencesOf(form);
  if (currentItems.length+files.length>6) throw new Error('每次最多添加 6 张参考图');
  const total=[...currentItems.map(item=>item.file),...files].reduce((sum,file)=>sum+file.size,0);
  if (total>15_000_000||files.some(file=>file.size>8_000_000||!file.size)) throw new Error('每张参考图最多 8 MB，单次总计最多 15 MB');
  if (files.some(file=>!/^image\/(png|jpeg|webp|gif)$/iu.test(file.type)&&!/\.(png|jpe?g|webp|gif)$/iu.test(file.name))) throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片');
  setReferences(form,[...currentItems,...files.map(file=>({file,url:URL.createObjectURL(file)}))]);
}

async function encodeReferences(items) {
  return Promise.all(items.map(async({file})=>({name:file.name,mime:file.type,data:await fileData(file)})));
}

function clearComposerReferences(owner,submitted) {
  const items=referenceDrafts.get(owner)??[];
  const remaining=items.filter(item=>!submitted.includes(item));
  releaseReferences(items.filter(item=>submitted.includes(item)));
  if (remaining.length) referenceDrafts.set(owner,remaining);else referenceDrafts.delete(owner);
  if (sid===owner&&$('#idea-form')) setReferences($('#idea-form'),remaining);
}

function modalForm(title,body,submit,onSubmit,submitStyle='primary',withReferences=false) {
  const modal=open(title,`<form class="stack">${body}${withReferences?referencePicker():''}<div class="row"><button type="submit" class="${submitStyle}">${submit}</button>${button('取消','close','','subtle')}</div></form>`);
  modal.onsubmit=async event=>{
    event.preventDefault();
    try {
      event.submitter.disabled=true;
      const images=withReferences?await encodeReferences(modalReferences):[];
      await onSubmit(Object.fromEntries(new FormData(event.target)),images);
      modal.close();
    } catch(error) {toast(error.message);}
    finally {event.submitter.disabled=false;}
  };
}

function fileData(file) {
  return new Promise((resolve,reject)=>{
    if (file.size>15_000_000) {reject(new Error('请选择小于 15 MB 的文件'));return;}
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',',2)[1]);
    reader.onerror=()=>reject(new Error('无法读取文件'));
    reader.readAsDataURL(file);
  });
}

function cardPicker() {
  const owner=sid;
  const existing=current().messages.some(item=>item.role==='user');
  const cards=data.roleCards??[];
  const modal=open('角色卡库',`<div class="stack">
    <label class="drop" id="card-drop">导入 JSON、PNG 或 CHARX 角色卡，自动保存到角色库
      <input id="card-file" type="file" accept=".json,.png,.charx"></label>
    ${cards.length?`<label class="field">搜索角色<input id="card-search" type="search" placeholder="按角色名称搜索"></label>
      <div class="stack">${cards.map(card=>`<div class="card stack" data-card-name="${h(card.name.toLowerCase())}">
        <strong>${h(card.name)}</strong><p class="hint">${h(card.description??'')}</p>
        <div class="row">${button(existing?'新建对话':'使用角色','useSavedCard',card.id,'primary small')}
          ${button('编辑','editSavedCard',card.id,'small')}<a class="button" href="/card-export/${h(card.id)}" download>导出</a>
          ${button('移除','removeSavedCard',card.id,'danger small')}</div>
      </div>`).join('')}</div>`:'<p class="hint">导入角色卡后，可在其他角色对话中重复使用。</p>'}
    </div>`);
  const drop=$('#card-drop');
  const importCard=async file=>{
    if (!file) return;
    try {
      await action({op:'card',sid:owner,name:file.name,data:await fileData(file),libraryOnly:existing});
      toast('角色卡已保存到角色库');
      if (existing) cardPicker();else cardPreview();
    } catch(error) {toast(error.message);}
  };
  modal.onchange=event=>{if(event.target.id==='card-file') void importCard(event.target.files[0]);};
  modal.oninput=event=>{
    if (event.target.id!=='card-search') return;
    const search=event.target.value.trim().toLowerCase();
    for (const item of modal.querySelectorAll('[data-card-name]')) item.hidden=!item.dataset.cardName.includes(search);
  };
  drop.ondragover=event=>{event.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=event=>{event.preventDefault();drop.classList.remove('over');void importCard(event.dataTransfer.files[0]);};
}

function cardPreview() {
  const card=current().card;
  if (!card) {cardPicker();return;}
  const labels={description:'角色设定',personality:'性格',scenario:'情境',first_mes:'开场白',mes_example:'对话示例'};
  open(card.name,`<div class="stack">
    ${Object.entries(labels).filter(([key])=>card[key]).map(([key,label])=>`<div class="card stack"><h3>${label}</h3><p class="copytext">${h(card[key])}</p></div>`).join('')}
    ${card.greetings.length && !current().messages.some(item=>item.role==='user')?`<details><summary>选择开场白</summary><div class="stack">
      ${[card.first_mes,...card.greetings].map((text,index)=>text?`<div class="card stack"><p class="copytext">${h(text)}</p><div>${button('使用这条开场白','greeting',index,'small')}</div></div>`:'').join('')}
    </div></details>`:''}
    <p class="hint">${card.greetings.length} 条备选开场白 · ${card.lore.length} 条世界书设定</p>
    <div class="row">${button('打开角色卡库','card','','small')}${button('设置我的称呼','userName','','small')}
      ${(data.roleCards??[]).some(item=>item.id===current().cardId)?button('编辑已保存角色卡','editSavedCard',current().cardId,'small'):button('保存到角色库','saveCurrentCard','','small')}</div>
  </div>`);
}

function storyEdit() {
  const session=current();
  const cast=session.cast.map(item=>item.name+'｜'+item.description).join('\n');
  const continuity=session.continuity.map(item=>`${session.scenes.findIndex(scene=>scene.id===item.sceneId)+1}｜${item.change}`).join('\n');
  modalForm('编辑故事与连续性',`<p class="hint">在各段下方可单独编辑正文。以下设定用于维持人物和分镜的一致性。</p>
    ${textField('cast','角色 · 每行「角色名｜外貌与设定」',cast,4)}
    ${textField('continuity','连续性 · 每行「从第几幕开始｜衣着、道具或剧情变化」',continuity,4)}`,'保存',async values=>{
      const lines=text=>text.split('\n').filter(line=>line.trim()).map(line=>{
        const [name,...rest]=line.split('｜');
        if (!rest.length) throw new Error('请使用全角竖线「｜」分隔信息');
        return [name.trim(),rest.join('｜').trim()];
      });
      const cast=lines(values.cast).map(([name,description])=>({name,description}));
      const continuity=lines(values.continuity).map(([number,change])=>{
        const scene=session.scenes[Number(number)-1];
        if (!scene) throw new Error('连续性表里有不存在的幕号');
        return {sceneId:scene.id,change};
      });
      await action({op:'session',sid:session.id,patch:{cast,continuity}});
      const oldChanges=new Set(session.continuity.map(entry=>entry.sceneId+'|'+entry.change));
      const newChanges=new Set(continuity.map(entry=>entry.sceneId+'|'+entry.change));
      const modified=[...session.continuity.filter(entry=>!newChanges.has(entry.sceneId+'|'+entry.change)),
        ...continuity.filter(entry=>!oldChanges.has(entry.sceneId+'|'+entry.change))];
      const first=values.cast!==session.cast.map(item=>item.name+'｜'+item.description).join('\n')?0:
        Math.min(Infinity,...modified.map(entry=>session.scenes.findIndex(scene=>scene.id===entry.sceneId)).filter(index=>index>=0));
      if (Number.isFinite(first)) {
        checked.set(session.id,new Set(session.scenes.slice(first).map(item=>item.id)));
        if (sid===session.id) render();
        toast('已选中受设定变化影响的分镜');
      }
    });
}

function showImage(job) {
  const labels=Object.fromEntries((profile()?.workflow?.custom ?? []).map(item=>[item.id,item.name]));
  Object.assign(labels,{qSchedule:'加速方案',qSigmas:'采样时间表',qPatch:'控制权重',qControl:'控制方式',qPrecision:'缓存精度',qDevice:'缓存设备',qTiled:'分块解码',qFls:'FLS 采样'});
  open('出图记录',`<div class="stack">
    <div class="row"><span class="pill">${h(job.profileName)}</span>${job.prompt?.instructionVersion?.name? `<span class="pill">提示词 ${h(job.prompt.instructionVersion.name)}</span>`:''}<span class="tiny">${when(job.created)}</span></div>
    <h3>实际提交的正向提示词</h3><pre class="prompt-content">${h(job.prompt?.positive)}</pre>
    <h3>负向提示词</h3><pre class="prompt-content">${h(job.prompt?.negative)}</pre>
    <div class="grid2">${Object.entries(job.used ?? {}).filter(([key])=>!['positive','negative'].includes(key)).map(([key,value])=>`<div class="tiny">${h(fields[key]?.label ?? labels[key] ?? key)} · ${h(key==='scheduler'&&job.used.qSchedule?'ManualSigmas':value)}</div>`).join('')}</div>
    <p class="hint">LoRA · ${h(job.settings?.loras.map(item=>`${item.name} (${item.strength})`).join('、') || '未选择')}</p>
  </div>`);
}

function diff(oldText,newText) {
  const tokenize=text=>String(text ?? '').match(/\s+|[\p{L}\p{N}_-]+|[^\s]/gu) ?? [];
  const before=tokenize(oldText),after=tokenize(newText);
  if (before.length*after.length>180000) return [h(oldText),h(newText)];
  const lengths=Array.from({length:before.length+1},()=>new Uint16Array(after.length+1));
  for (let i=before.length-1;i>=0;i--) {
    for (let j=after.length-1;j>=0;j--) lengths[i][j]=before[i]===after[j]?1+lengths[i+1][j+1]:Math.max(lengths[i+1][j],lengths[i][j+1]);
  }
  let i=0,j=0,a='',b='';
  while (i<before.length || j<after.length) {
    if (i<before.length && j<after.length && before[i]===after[j]) {a+=h(before[i++]);b+=h(after[j++]);}
    else if (i<before.length && (j===after.length || lengths[i+1][j]>=lengths[i][j+1])) a+='<del>'+h(before[i++])+'</del>';
    else b+='<ins>'+h(after[j++])+'</ins>';
  }
  return [a,b];
}

async function showVersions(target) {
  if(efficient)target={...target,...await action({op:'readVersions',sid,targetId:target.id})};
  const selected=version(target);
  open('提示词版本',`<div class="stack">${[...target.versions].reverse().map(item=>{
    const [before,after]=diff(item.positive,selected.positive);
    const [oldNegative,newNegative]=diff(item.negative,selected.negative);
    return `<div class="card stack">
      <div class="row"><strong>${when(item.at)}</strong><span class="tiny grow">${h(item.profileName)}${item.instructionVersion?.name?' · 提示词 '+h(item.instructionVersion.name):''}${item.id===selected.id?' · 当前版本':''}</span></div>
      <pre class="prompt-content">${h(item.positive)}</pre>
      ${item.id!==selected.id?`<details><summary>与当前版本对比</summary><div class="stack">
      <div class="diff"><pre class="prompt-content">${before}</pre><pre class="prompt-content">${after}</pre></div>
      <div class="diff"><pre class="prompt-content">${oldNegative}</pre><pre class="prompt-content">${newNegative}</pre></div></div></details>
      <div class="row">${button('使用该版文字','versionSelect',target.id+':'+item.id,'small')}${button('恢复此版及生成参数','versionRestore',target.id+':'+item.id,'small')}</div>`:''}
    </div>`;
  }).join('')}</div>`);
}

function selectedScenes() {
  const selected=checked.get(sid)??new Set();
  return current().scenes.filter(scene=>selected.has(scene.id)).map(scene=>scene.id);
}

async function renderStoryScenes(ids) {
  const result=await action({op:'render',sid,targets:ids});
  if (result.queued) toast('已安排 '+result.queued+' 幕出图，缺少或过期的提示词将自动撰写。');
  else if (result.skipped) toast('所选分镜的任务正在进行中。');
}

const cmds={
  alerts(){alertSettings()},
  chatModel(){
    const s=current(),key={story:'story',role:'reply',single:'art'}[s.mode],b=s.book||{};
    const profiles=Object.values(data.apiProfiles.text);
    const dlg=open('切换当前对话的 AI 模型',`<form data-model-scope class="stack">
      <label class="field">API 连接<select name="${key}Api">${options([['','跟随主连接 · '+data.connection.aiModel],...profiles.map(p=>[p.provider,providerOf(p.provider).label+' · '+p.model])],b[key+'Api']||'')}</select></label>
      ${modelPicker(key+'Model',`<label class="field">模型 ID · 留空沿用所选连接<input name="${key}Model" value="${h(b[key+'Model']||'')}"></label>`)}
      <p class="hint">当前用于${{story:'故事续写',role:'角色回复',single:'撰写画面提示词'}[s.mode]}。同模式新对话会继承此设置。清空模型 ID 并选择跟随主连接即可还原。</p>
      <div class="row"><button type="submit" class="primary">应用到对话</button>${button('管理 API','settings','connections','small')}</div></form>`);
    dlg.onsubmit=async e=>{
      e.preventDefault();
      try{
        await action({op:'session',sid:s.id,patch:{chatModel:Object.fromEntries(new FormData(e.target))}});
        dlg.close();toast('已切换 AI 模型');
      }catch(err){toast(err.message)}
    };
  },
  appearance,pages,plan,tree,
  wallpaper(name){return wallpaper(name)},
  chatWall(name){return wallpaper(name,true)},
  cover(targetId){return action({op:'chapter',sid,targetId,todo:'cover'})},
  stopSerial(){return action({op:'chapter',sid,todo:'stop'})},
  power(){return powerPanel({open,action,state:()=>data,toast})},
  pauseImages(){if(data.autoGame)return cmds.power();return action({op:'pauseImages',paused:!data.game})},
  studio(mid){studio({open,h,action,current,get:()=>data,switchTo,toast,fileData,starter:cmds.starter},mid)},
  paintCompare(value){comparePaint(open,...value.split('|'));},
  paint(value){
    const [id,file]=value.split('|'),job=jobs().find(j=>j.id===id);
    if(!job)return;
    return paintEditor({open,h,action,catalog:data.catalog,owner:sid,job,file,target:findTarget(job.targetId),profile:data.profiles.find(p=>p.id===job.modelId)??profile()});
  },
  customRatio:quick.ratio,
  flipRatio(){const {width,height}=effective(current(),profile(),focused()).params;return setScope({},{paramPatch:scalePatch({width:height,height:width},1)});},
  previewPicture,
  viewPictures(value) {
    const [id,mode]=value.split('|');
    if (mode==='fold'||mode==='expand') return pictureView(id,{mode:'list',files:pictures(id).map(p=>p.name),expand:mode==='expand'});
    return pictureView(id,{mode});
  },
  focusPicture(value) {
    const [id,file]=value.split('|');
    return pictureView(id,{mode:'focus',files:[file]});
  },
  togglePicture(value) {
    const [id,file]=value.split('|'),target=findTarget(id);
    return pictureView(id,{files:[file],expand:!(target.imageView?.expanded?.[file]??file===pictures(id).at(-1).name)});
  },
  turnInline(value){
    const [id,delta]=value.split('|'),scene=findTarget(id);
    const items=pictures(id).filter(p=>(p.job.edition||'')===(scene.edition||''));
    if(!items.length)return;
    const n=items.findIndex(item=>item.name===scene.imageView?.focus);
    return pictureView(id,{files:[items[((n<0?items.length-1:n)+Number(delta)+items.length)%items.length].name]});
  },
  turnPicture(value) {
    const [id,delta]=value.split('|'),items=pictures(id);
    const n=items.findIndex(item=>item.name===findTarget(id).imageView?.focus);
    return pictureView(id,{files:[items[((n<0?items.length-1:n)+Number(delta)+items.length)%items.length].name]});
  },
  multiImages(id) {
    const key=selectionKey(id);
    if (imageChecks.has(key)) imageChecks.delete(key);
    else imageChecks.set(key,new Set());
    followLatest=false;render();
  },
  selectImages(id) {
    const files=pictures(id).map(item=>item.name);
    imageChecks.set(selectionKey(id),new Set(imageChecks.get(selectionKey(id))?.size===files.length?[]:files));
    followLatest=false;render();
  },
  deletePictures(value) {
    const [id,file]=value.split('|'),owner=sid,key=selectionKey(id);
    const files=file?[file]:[...(imageChecks.get(key)??[])];
    if (!files.length) return toast('请先勾选图片');
    modalForm('删除 '+files.length+' 张图片',`<div class="reference-thumbs">${files.slice(0,8).map(name=>`<img src="/media/${h(name)}" alt="待删除成图">`).join('')}</div>
      <p>默认只从这个画面移除成图记录，提示词和本地文件保留。移除后无法撤销。</p>
      <label class="check"><input type="checkbox" name="disk">同时永久删除软件保存的文件</label>
      <p class="hint">其他记录仍在引用的文件会保留。ComfyUI 输出目录不受影响。</p>`,'确认删除',async values=>{
      followLatest=false;
      const result=await action({op:'deleteImages',sid:owner,targetId:id,files,deleteFiles:!!values.disk});
      imageChecks.delete(key);render();
      toast('已移除 '+files.length+' 张'+(result.retained?'，其中 '+result.retained+' 个文件仍被引用或无法删除，已保留':''));
    },'danger');
  },
  inheritPicture(value) {
    const [id,file]=value.split('|'),owner=sid;
    const job=pictures(id).find(p=>p.name===file)?.job;
    if (!job) return;
    const switchProfile=job.modelId!==current().profileId;
    modalForm('继承图片参数',`<div class="reference-thumbs"><img src="/media/${h(file)}" alt="已选成图"></div>
      <strong>${h(job.profileName)}</strong><div class="tiny">${h(imageMeta(job))}</div>
      <p class="hint">${job.upscaleFactor?'放大图沿用原始生图参数。':''}将宽高、采样、模型文件、LoRA 和控制设置应用到当前画面，不会立即生图。</p>
      ${switchProfile?'<p class="web-warning">这会同时将整个对话切换到原模型档案。</p>':''}
      <label class="check"><input type="checkbox" name="prompt" checked>将原提示词另存为新版本</label>
      <label class="check"><input type="checkbox" name="random">改用随机种子</label>`,'应用到本图',async values=>{
      followLatest=false;
      await action({op:'inheritImage',sid:owner,targetId:id,files:[file],switchProfile,prompt:!!values.prompt,randomSeed:!!values.random});
      focusTarget(id);
      toast('已继承参数，可继续编辑');
    });
  },
  pose:showPose,
  async stablePose(){
    const model=profile(),settings=effective(current(),model,focused());
    if(model.workflow.qwen&&settings.control.pose&&!settings.control.qSkeleton)return showPose();
    await setScope({},{paramPatch:stablePose(model.workflow,settings)});
    toast('已应用稳姿参数，原有 LoRA 权重保持不变');
  },
  async new(mode) {const result=await action({op:'new',mode,sid,targetId});switchTo(result.sid);},
  switch:switchTo,
  older(){
    const first=$('#feed article'),id=first?.id,top=first?.getBoundingClientRect().top;
    followLatest=false;pageSize+=36;render();
    if(id)window.scrollBy(0,document.getElementById(id).getBoundingClientRect().top-top);
  },
  latest() {pageSize=36;followLatest=true;render();scrollLatest();},
  storySelection(id) {
    board=true;
    followLatest=false;
    render();
    (id?$('#target-'+id):$('#story-selection'))?.scrollIntoView({block:'start'});
  },
  storyReturn(id) {
    board=false;targetId='';followLatest=!id;
    if(id)pageSize=Math.max(pageSize,current().messages.length-current().messages.findIndex(x=>x.id===id));
    render();
    if (id) $('#target-'+id)?.scrollIntoView({block:'center'});
  },
  continueStory() {
    if (!$('#idea').value.trim()) $('#idea').value='继续';
    $('#idea-form').requestSubmit();
  },
  copyPassage(id) {return copy(findTarget(id).text);},
  editPassage(id) {
    const owner=sid;
    modalForm('编辑本段故事',textField('text','正文',findTarget(id).text,13)+'<p class="hint">后续创作会使用修改后的正文，保留已生成的段落与分镜。</p>','保存',
      values=>action({op:'storyEditPassage',sid:owner,targetId:id,text:values.text}));
  },
  splitPassage(id) {
    const owner=sid;
    const passage=findTarget(id);
    modalForm('将这一段拆成分镜',`<p class="hint">默认使用整段。也可在下方用鼠标选中部分原文，只拆选中的内容。已有分镜会保留。</p>
      <textarea rows="9" aria-label="选择原文" readonly id="passage-source">${h(passage.text)}</textarea>
      <label class="field">目标幕数<input type="number" name="count" value="3" min="1" max="24" required></label>
      <p class="hint">拆镜后点击「查看分镜」挑选画面，不会自动出图。</p>`,'拆分整段',async values=>{
        const source=$('#passage-source');
        const text=source.value.slice(source.selectionStart,source.selectionEnd).trim()||passage.text;
        await action({op:'storySplit',sid:owner,targetId:id,count:Number(values.count),text});
        toast('正在拆镜，完成后可在本段下方查看');
      });
    const source=$('#passage-source');
    source.onselectionchange=()=>{dialog.querySelector('button[type=submit]').textContent=source.value.slice(source.selectionStart,source.selectionEnd).trim()?'拆分选中原文':'拆分整段';};
  },
  async duplicate() {const result=await action({op:'duplicate',sid});switchTo(result.sid);toast('已复制对话');},
  deleteSession(id) {
    const session=data.sessions.find(item=>item.id===id);
    if (!session) return;
    const running=data.jobs.some(job=>job.sid===id && active.has(job.status));
    modalForm('删除对话',`<p class="copytext">移除「${h(session.title)}」和它在工作台中的聊天及出图记录。${running?'进行中的任务也会取消。':''}</p>`,
      '确认删除',async ()=>{
        const wasCurrent=sid===id;
        const result=await action({op:'deleteSession',sid:id});
        drafts.delete(id);
        releaseReferences(referenceDrafts.get(id));
        referenceDrafts.delete(id);
        checked.delete(id);
        if (wasCurrent) switchTo(result.sid);
        toast('已删除对话');
      },'danger');
  },
  rename() {modalForm('重命名对话',textField('title','名称',current().title),'保存',values=>{
    if (!values.title.trim()) throw new Error('请输入对话名称');
    return action({op:'session',sid,patch:{title:values.title.trim()}});
  });},
  settings:showSettings,
  guide:showGuide,
  modelCenter:showModelCenter,
  async checkComfy() {
    if (!window.studioDesktop) return;
    comfyStatus=await window.studioDesktop.checkComfy();
    render();
    toast(comfyStatus.phase==='online'?'ComfyUI 已连接':comfyStatus.detail||'ComfyUI 未连接');
  },
  async startComfy() {
    if (!window.studioDesktop) return;
    await window.studioDesktop.startComfy();
  },
  roleConfig:showRoleSettings,
  async refreshCatalog() {
    const result=await action({op:'refreshCatalog'});
    toast(`已刷新 ComfyUI 选项 · ${result.loras} 个 LoRA`);
  },
  async pickModel(key) {
    const owner=current();
    const model=profile();
    const localTarget=focused()?.id;
    const slot=model.workflow?.modelSlots?.find(item=>item.key===key);
    if (!slot) throw new Error('找不到工作流的模型加载节点');
    const file=await pickCatalogFile(slot.folder,()=>data.catalog?.profiles?.[model.id]?.assets?.[key] ?? [],
      ()=>action({op:'refreshCatalog'}));
    if (file) await action({op:'selectModel',sid:owner.id,targetId:localTarget,slot:key,file});
  },
  sidebar() {$('.app').classList.toggle('sidebar-open');},
  panel() {$('.app').classList.toggle('params-open');},
  close() {dialog.close();},
  starter(text) {$('#idea').value=text;$('#idea').focus();$('#idea').dispatchEvent(new Event('input',{bubbles:true}));},
  focus:focusTarget,
  unfocus() {focusTarget('');},
  ratio(value) {
    const [width,height]=value.split('x').map(Number);
    return setScope({},{paramPatch:scalePatch({width,height},1)});
  },
  resetParams() {return setScope({params:{}});},
  cancel(id) {return action({op:'cancel',id});},
  retry(id) {return action({op:'retry',id});},
  card:cardPicker,
  cardPreview,
  async saveCurrentCard() {
    await action({op:'roleCardSaveCurrent',sid});
    toast('角色卡已保存');
    cardPreview();
  },
  async useSavedCard(id) {
    const newChat=current().messages.some(item=>item.role==='user');
    const result=await action({op:'roleCardSelect',sid,id,newChat,targetId});
    if (result.sid!==sid) switchTo(result.sid);
    toast('已启用保存的角色卡');
    cardPreview();
  },
  async removeSavedCard(id) {
    const card=data.roleCards?.find(item=>item.id===id);
    if (!card||!confirm(uiText('从角色库移除')+' “'+card.name+'”?')) return;
    await action({op:'roleCardRemove',id});
    cardPicker();
  },
  async editSavedCard(id) {
    const {card}=await action({op:'roleCardGet',id});
    const labels={description:'角色设定',personality:'性格',scenario:'情境',first_mes:'开场白',mes_example:'对话示例',system_prompt:'角色专属系统提示词',post_history_instructions:'历史消息后的指令'};
    modalForm('编辑角色卡',`${textField('name','角色名称',card.name)}${textField('nickname','昵称',card.nickname)}
      ${Object.entries(labels).map(([key,label])=>textField(key,label,card[key],5)).join('')}
      ${textField('greetings','备选开场白（使用单独一行 --- 分隔）',(card.greetings??[]).join('\n---\n'),5)}
      <p class="hint">保存后将更新使用此角色卡的对话设定，已有消息和配图会保留。</p>`,'保存角色卡',async values=>{
      const greetings=values.greetings.split(/^---\s*$/mu).map(value=>value.trim()).filter(Boolean);
      await action({op:'roleCardEdit',id,patch:{...values,greetings}});
      toast('角色卡已保存');
    });
  },
  editions(id){showEditions(current(),findTarget(id))},
  panels(id){panelSettings(current(),findTarget(id))},
  storyRedo(id){return action({op:'storyRedo',sid,targetId:id})},
  sceneRedo(id){return action({op:'sceneRedo',sid,targetId:id})},
  roleRegenerate(id) {return action({op:'roleRegenerate',sid,targetId:id});},
  roleMessageEdit(id) {
    const owner=current();
    const item=owner.messages.find(message=>message.id===id);
    if (!item) return;
    modalForm('编辑消息',`${textField('text','消息内容',item.text,12)}<p class="hint">保存后，已有配图保留，可为修改后的消息重新出图。</p>`,'保存',values=>action({op:'roleMessageEdit',sid:owner.id,targetId:id,text:values.text}));
  },
  async roleMessageDelete(id) {
    const owner=current();
    modalForm('删除这条消息','<p>删除后，这条消息及其关联的工作台配图记录将被移除。</p>','确认删除',async()=>{
      await action({op:'roleMessageDelete',sid:owner.id,targetId:id});
      if (targetId===id) focusTarget('');
    },'danger');
  },
  async greeting(index) {
    await action({op:'greeting',sid,index:Number(index)});
    dialog.close();
  },
  userName() {modalForm('我的称呼',textField('userName','角色使用的称呼',current().userName),'保存',values=>action({op:'session',sid,patch:{userName:values.userName.trim() || '我'}}));},
  roleImage(id) {return action({op:'roleImage',sid,targetId:id});},
  prompt(id) {return action({op:'prompts',sid,targetId:id});},
  render(id) {return current().mode==='story'?renderStoryScenes([id]):action({op:'render',sid,targetId:id});},
  upscaleImage(value) {
    const [id,file]=value.split('|');
    const job=jobs().find(j=>j.id===id);
    const image=$('img[src="/media/'+file+'"]');
    if (!image?.naturalWidth) throw Error('请等待原图加载完成');
    const width=image.naturalWidth,height=image.naturalHeight;
    const model=profile(),slot=model.workflow?.modelSlots.find(s=>s.folder==='upscale_models');
    const name=slot&&(effective(current(),model,findTarget(job.targetId)).assets[slot.key]??slot.value);
    const owner=sid;
    modalForm('高清放大',`<p>原图 ${width} × ${height} · 保留原图，另存新图，不重新采样。</p>
      <label class="field">放大倍率<input type="number" name="factor" value="2" min="1" max="8" step="0.01" list="hd-presets" required></label>
      <datalist id="hd-presets">${factors.map(n=>'<option value="'+n+'"></option>').join('')}</datalist>
      <strong id="output-preview"></strong>
      ${name?`<label class="check"><input type="checkbox" name="model" checked>使用放大模型 · ${h(name)}</label>`:''}
      <p class="hint">将这张图发送到已连接的 ComfyUI。未使用模型时采用 Lanczos 插值。</p>`,'开始放大',
      values=>action({op:'upscaleImage',sid:owner,id,file,width,height,factor:Number(values.factor),useModel:!!values.model}));
    const update=()=>{
      const n=dialog.querySelector('[name=factor]').valueAsNumber;
      $('#output-preview').textContent=Number.isFinite(n)?'输出 '+Math.round(width*n)+' × '+Math.round(height*n):'';
    };
    dialog.oninput=update;
    update();
  },
  revealImage(name) {return window.studioDesktop.revealImage(name);},
  copyPath(name) {return copy(data.mediaRoot+name);},
  rerender(id) {return action({op:'rerender',id});},
  imageInfo(id) {const job=jobs().find(item=>item.id===id);if(job) showImage(job);},
  copyPositive(id) {return copy(finalPrompt(findTarget(id)));},
  copyNegative(id) {return copy(version(findTarget(id))?.negative);},
  rewrite(id) {
    const owner=sid;
    modalForm('按要求重写提示词',`${textField('edit','修改要求（可结合参考图描述）', '',4)}${textField('locks','保留的设定，例如角色衣着、灯光和构图', '',3)}`,'生成新版本',
      (values,images)=>action({op:'prompts',sid:owner,targetId:id,...values,images}),'primary',true);
  },
  storyImageRewrite(value) {
    const [jobId,file]=value.split('|');
    const job=jobs().find(item=>item.id===jobId&&item.kind==='image'&&item.files?.includes(file));
    if (!job) return;
    const owner=sid;
    modalForm('修改这张分镜图',`<div class="reference-thumbs"><a href="/media/${h(file)}" target="_blank" rel="noopener"><img src="/media/${h(file)}" alt="当前分镜成图"></a></div>
      ${textField('edit','想修改的内容','',4)}
      ${textField('locks','需要保留的内容','',3)}
      <label class="check"><input type="checkbox" name="useReference">使用这张成图作为参考图（调用识图 API）</label>
      <p class="hint">以这张成图的原始提示词为基础，结合本幕当前参数生成新版本。</p>`,'修改并生成新图',
      (values,images)=>action({op:'prompts',sid:owner,targetId:job.targetId,edit:values.edit,locks:values.locks,sourceImage:{jobId,file,useReference:!!values.useReference},images,render:true}),'primary',true);
  },
  referencePrompt(id) {
    const owner=sid;
    modalForm('结合参考图撰写提示词',textField('edit','画面要求（也可只添加图片）','',4),'写提示词',
      (values,images)=>action({op:'prompts',sid:owner,targetId:id,...values,images}),'primary',true);
  },
  editPrompt(id) {
    const selected=version(findTarget(id));
    modalForm('编辑提示词',`${textField('positive','正向提示词 · LoRA 触发词会自动补齐',selected.rawPositive,7)}${textField('negative','负向提示词',selected.negative,4)}`,'保存新版本',
      values=>action({op:'editVersion',sid,targetId:id,...values}));
  },
  versions(id) {return showVersions(findTarget(id));},
  async versionSelect(value) {
    const [id,versionId]=value.split(':');
    await action({op:'selectVersion',sid,targetId:id,versionId});
    showVersions(findTarget(id));
  },
  async versionRestore(value) {
    const [id,versionId]=value.split(':');
    await action({op:'restoreVersion',sid,targetId:id,versionId});
    dialog.close();
    focusTarget(id);
    toast('已恢复该版提示词与参数');
  },
  storyEdit,
  async addScene() {
    board=true;
    const result=await action({op:'sceneAdd',sid});
    cmds.sceneEdit(result.targetId);
  },
  sceneEdit(id) {
    const item=findTarget(id);
    modalForm('编辑分镜',`${textField('title','标题',item.title)}${textField('narrative','故事正文（显示在分镜图下方）',item.narrative??item.description,6)}${textField('description','画面描述（用于生成提示词）',item.description,6)}`,'保存',
      values=>action({op:'target',sid,targetId:id,patch:values}));
    dialog.querySelector('form .row').insertAdjacentHTML('beforeend',button('移除本幕','sceneRemove',id,'danger subtle'));
  },
  sceneUp(id) {return action({op:'sceneMove',sid,targetId:id,direction:-1});},
  sceneDown(id) {return action({op:'sceneMove',sid,targetId:id,direction:1});},
  sceneRemove(id) {
    modalForm('移除分镜','<p class="hint">从当前故事中移除这一幕。</p>','确认移除',()=>action({op:'sceneRemove',sid,targetId:id}));
  },
  allScenes() {
    const scenes=current().scenes;
    checked.set(sid,new Set(selectedScenes().length===scenes.length?[]:scenes.map(item=>item.id)));
    render();
  },
  bulkPrompt() {return action({op:'prompts',sid,targets:selectedScenes()});},
  bulkRender() {return renderStoryScenes(selectedScenes());}
};

document.addEventListener('click',async event=>{
  const link=event.target.closest('a[data-source]');
  if (link&&window.studioDesktop) {
    event.preventDefault();
    try {await window.studioDesktop.openSource(link.href);} catch {toast('无法打开此来源');}
    return;
  }
  const item=event.target.closest('[data-cmd]');
  if (!item) return;
  const call=cmds[item.dataset.cmd];
  if (!call) return;
  try {
    item.disabled=true;
    await call(item.dataset.value);
  } catch(error) {toast(error.message);}
  finally {item.disabled=false;}
});

document.addEventListener('change',async event=>{
  const field=event.target;
  if (field.dataset.picture) {
    const [id,name]=field.dataset.picture.split('|'),checks=imageChecks.get(selectionKey(id));
    if (checks) {
      if (field.checked) checks.add(name); else checks.delete(name);
      followLatest=false;render();
    }
    return;
  }
  if (field.dataset.size) {
    const p=effective(current(),profile(),focused()).params;
    const key=field.dataset.size;
    const apply=async n=>{
      if (n!==0&&(!Number.isFinite(n)||n<1||n>8)) throw Error('倍率范围为 1 至 8');
      if (key==='outputFactor'&&Math.max(p.width,p.height)*n>16384) throw Error('输出尺寸过大，请降低倍率');
      const patch=key==='renderFactor'?scalePatch(p,n):{outputFactor:n};
      if (Math.max(patch.width??p.width,patch.height??p.height)*(patch.outputFactor??p.outputFactor??0)>16384) throw Error('输出尺寸过大，请降低倍率');
      await setScope({},{paramPatch:patch});
      if (patch.width&&patch.width!==patch.baseWidth*n) toast('已按原比例对齐尺寸，实际倍率 '+(patch.width/patch.baseWidth).toFixed(3)+'×');
    };
    const choice=field.value;
    field.value=String(p[key]??(key==='renderFactor'?1:0));
    field.blur();
    if (choice==='custom') modalForm('自定义倍率','<label class="field">倍率（1 至 8）<input name="factor" type="number" min="1" max="8" step="0.01" required value="1.5"></label>','应用',values=>apply(Number(values.factor)));
    else try {await apply(Number(choice));} catch(error) {toast(error.message);}
    return;
  }
  if (field.hasAttribute('data-effort')) {
    const reasoningLevel=field.value, reasoningSlot=field.dataset.slot;
    field.disabled=true;
    field.dataset.saving='1';
    try {
      await action({op:'session',sid,patch:{reasoningLevel,reasoningSlot}});
      if (field.isConnected) toast('本对话 · '+taskConnection(data,current()).aiModel+' · 思考模式已设为'+effortLabels[reasoningLevel]);
    } catch(error) {toast(error.message);}
    finally {
      delete field.dataset.saving;
      if (field.isConnected) {
        field.disabled=reasoningOptions(taskConnection(data,current())).type==='unknown';
        field.value=selectedEffort(current(),taskConnection(data,current()));
      }
    }
    return;
  }
  if (field.hasAttribute('data-web-search')) {
    const enabled=field.checked;
    field.disabled=true;
    try {
      await action({op:'session',sid,patch:{webSearch:enabled}});
      toast(enabled?'本对话已开启搜索，将发送 AI 提炼的关键词。可在设置 → 连接中切换服务。':'本对话已关闭联网搜索');
    } catch(error) {field.checked=!enabled;toast(error.message);}
    finally {field.disabled=false;}
    return;
  }
  if (!['param','lora','control','controlFile','inspector','checkScene','modelSlot'].some(key=>Object.hasOwn(field.dataset,key))) return;
  try {
    if (field.dataset.modelSlot) {
      await action({op:'selectModel',sid,targetId:focused()?.id,slot:field.dataset.modelSlot,file:field.value});
    }
    if (field.dataset.checkScene) {
      const entries=checked.get(sid) ?? new Set();
      if (field.checked) entries.add(field.dataset.checkScene);
      else entries.delete(field.dataset.checkScene);
      checked.set(sid,entries);
    }
    if (field.dataset.param) {
      const key=field.dataset.param;
      let value;
      if (field.type==='checkbox') value=field.checked;
      else if (!field.value.trim()) value=null;
      else if (field.type==='number') {
        if (!field.reportValidity()) return;
        value=field.valueAsNumber;
      } else value=field.value.trim();
      const controls=profile().workflow?.features?.filter(f=>f.source==='model')??[];
      const params=effective(current(),profile(),focused()).params;
      const last=value===false&&controls.some(f=>'module_'+f.id===key)&&!controls.some(f=>'module_'+f.id!==key&&(params['module_'+f.id]??f.enabled));
      let paramPatch={[key]:value};
      if (key==='width'||key==='height') {
        field.value=params[key];
        if (value===null) return;
        paramPatch=sizePatch(params,key,value);
        if (paramPatch[key]!==value) toast('按锁定比例对齐为 '+paramPatch.width+' × '+paramPatch.height);
      }
      await setScope({},{paramPatch,...(last?{controlPatch:{type:'off'}}:{})});
      if (last) toast('两层控制均已关闭，已切回普通生图');
    }
    if (field.dataset.lora) {
      await setScope({},{loraToggle:{id:field.dataset.lora,enabled:field.checked}});
    }
    if (field.dataset.control) {
      const key=field.dataset.control;
      if (key==='enable'&&field.checked&&profile().workflow?.pose) {
        field.checked=false;
        await showPose();
        return;
      }
      const previous=effective(current(),profile(),focused()).control;
      const edit=key==='enable'
        ? (field.checked?{type:previous.lastType || 'pose'}:{type:'off',lastType:previous.type})
        : {[key]:field.value};
      if(key==='type'&&profile().workflow?.qwen&&field.value==='pose'){await showPose();render();return}
      if(key==='type'&&profile().workflow?.qwen&&['other','union'].includes(field.value)){
        const patch=field.value==='union';
        await setScope({},{paramPatch:{qControl:patch?'patch':'reference',qPatch:qwenPatch},controlPatch:{type:'other',pose:null,poseSize:null,poseGuide:null,reference:'',qSkeleton:null}});
        return;
      }
      if(key==='poseText'){delete edit.poseText;edit.poseGuide={...previous.poseGuide,analysis:field.value.trim()};}
      if (key==='reference') {edit.pose=null;edit.poseSize=null;edit.poseGuide=null;edit.qSkeleton=null;}
      await setScope({},{controlPatch:edit});
    }
    if (Object.hasOwn(field.dataset,'controlFile') && field.files[0]) {
      const owner=sid;
      const localTarget=focused()?.id;
      const file=field.files[0];
      const bitmap=await createImageBitmap(file);
      const poseSize=[bitmap.width,bitmap.height];bitmap.close();
      const result=await action({op:'uploadControl',name:file.name,mime:file.type,data:await fileData(file)});
      await action({op:localTarget?'target':'session',sid:owner,targetId:localTarget,patch:{},controlPatch:{reference:result.reference,qSkeleton:null,pose:null,poseSize,poseGuide:null}});
      toast('参考图已上传');
    }
    if (field.dataset.inspector) {
      const key=field.dataset.inspector;
      const value=field.value;
      if (key==='instructionVersion') {
        try {
          field.disabled=true;
          await action({op:'instructionVersionSelect',id:value});
          toast('已切换整套内置提示词版本');
        } catch(error) {field.value=data.activeInstructionVersion;throw error;}
        finally {field.disabled=false;}
      }
      else if (key==='samplingId') await setScope({samplingId:value});
      else {
        if (key==='profileId') targetId='';
        await action({op:'session',sid,patch:{[key]:value},resetModel:key==='profileId'});
      }
    }
    if (document.activeElement===field && field.matches('select, input[type=number], textarea, input[type=text]')) field.blur();
    render();
  } catch(error) {toast(error.message);}
});

document.addEventListener('input',event=>{
  const form=event.target.closest('#idea-form');
  if (form) drafts.set(sid,Object.fromEntries(new FormData(form)));
});

dialog.addEventListener('close',()=>{releaseReferences(modalReferences);modalReferences=[];});

function referenceForm(target) {
  const form=target?.closest?.('form');
  if (form?.querySelector('[data-reference-picker]')) return form;
  if (dialog.open) return dialog.querySelector('form:has([data-reference-picker])');
  if (!target?.closest?.('input,textarea,select,[contenteditable]')) return $('#idea-form');
  return null;
}

document.addEventListener('click',event=>{
  const choose=event.target.closest('[data-reference-choose]');
  if (choose) choose.closest('[data-reference-picker]').querySelector('[data-reference-file]').click();
  const remove=event.target.closest('[data-reference-remove]');
  if (remove) {
    const form=remove.closest('form');
    const items=referencesOf(form);
    const index=Number(remove.dataset.referenceRemove);
    releaseReferences([items[index]].filter(Boolean));
    setReferences(form,items.filter((_,position)=>position!==index));
  }
});

document.addEventListener('change',event=>{
  const input=event.target;
  if (!Object.hasOwn(input.dataset,'referenceFile')) return;
  try {if (input.files.length) addReferences(input.closest('form'),[...input.files]);}
  catch(error) {toast(error.message);}
  finally {input.value='';}
});

document.addEventListener('paste',event=>{
  const form=referenceForm(event.target);
  if (!form) return;
  const files=[...(event.clipboardData?.files??[])].filter(file=>file.type.startsWith('image/'));
  if (!files.length) for (const item of event.clipboardData?.items??[]) {
    if (item.kind==='file'&&item.type.startsWith('image/')) {
      const file=item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (!files.length) return;
  event.preventDefault();
  try {addReferences(form,files);} catch(error) {toast(error.message);}
});

document.addEventListener('dragover',event=>{
  const form=referenceForm(event.target);
  if (!form||!event.dataTransfer?.types.includes('Files')||!form.contains(event.target)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect='copy';
  form.querySelector('[data-reference-picker]').classList.add('over');
});

document.addEventListener('dragleave',event=>{
  const form=event.target.closest?.('form');
  if (form&&!form.contains(event.relatedTarget)) form.querySelector('[data-reference-picker]')?.classList.remove('over');
});

document.addEventListener('drop',event=>{
  const form=referenceForm(event.target);
  if (!form||!form.contains(event.target)||!event.dataTransfer?.files.length) return;
  event.preventDefault();
  form.querySelector('[data-reference-picker]').classList.remove('over');
  try {addReferences(form,[...event.dataTransfer.files]);} catch(error) {toast(error.message);}
});

document.addEventListener('submit',async event=>{
  if (event.target.id!=='idea-form') return;
  event.preventDefault();
  const form=event.target;
  const values=Object.fromEntries(new FormData(form));
  const text=values.idea.trim();
  const owner=current();
  const submitted=[...(referenceDrafts.get(owner.id)??[])];
  if (!text&&!submitted.length) {form.querySelector('textarea')?.focus();return;}
  const op=owner.mode;
  if (op==='story') cmds.storyReturn();
  const submit=form.querySelector('button[type=submit]');
  try {
    submit.disabled=true;
    await action({op,sid:owner.id,text,count:values.count,manual:!!values.manual,images:await encodeReferences(submitted)});
    if (sid===owner.id) $('#idea').value='';
    clearComposerReferences(owner.id,submitted);
    drafts.delete(owner.id);
  } catch(error) {toast(error.message);}
  finally {render();if(owner.mode==='single') submit.disabled=false;}
});

document.addEventListener('keydown',event=>{
  if (event.target.id==='idea' && (event.ctrlKey || event.metaKey) && event.key==='Enter') {
    event.preventDefault();
    $('#idea-form').requestSubmit();
  }
});

let lastY=window.scrollY,downUntil=0;
function updateJump(){
  const b=$('#jump-latest');
  b.hidden=followLatest||distanceToLatest()<=2;
  if(!b.hidden){
    const box=$('#composer').getBoundingClientRect();
    b.style.left=(box.left+box.width/2)+'px';
    b.style.bottom=Math.max(12,innerHeight-box.top+8)+'px';
  }
}
function navigate(direction){
  if(direction<0){
    followLatest=false;
    cancelAnimationFrame(latestFrame);latestFrame=0;downUntil=0;
  }else downUntil=performance.now()+800;
}
window.addEventListener('wheel',e=>{
  if(!e.ctrlKey&&e.deltaY&&e.target.closest?.('#workspace')&&!dialog.open)navigate(e.deltaY);
},{passive:true});
document.addEventListener('keydown',e=>{
  if(dialog.open||e.target.closest('textarea,input,select,[contenteditable]'))return;
  if(['ArrowUp','PageUp','Home'].includes(e.key))navigate(-1);
  if(['ArrowDown','PageDown','End'].includes(e.key))navigate(1);
});
let touchY;
window.addEventListener('touchstart',e=>{touchY=e.touches[0].clientY},{passive:true});
window.addEventListener('touchmove',e=>{
  const y=e.touches[0].clientY;
  if(!dialog.open&&y!==touchY)navigate(touchY-y);
  touchY=y;
},{passive:true});
window.addEventListener('scroll',()=>{
  const y=window.scrollY;
  if(!dialog.open){
    if(y<lastY-1&&distanceToLatest()>2)navigate(-1);
    else if(y>lastY&&distanceToLatest()<=2&&performance.now()<downUntil)followLatest=true;
  }
  lastY=y;updateJump();
},{passive:true});
window.addEventListener('resize',updateJump);
const latestObserver=new ResizeObserver(()=>{if(followLatest&&distanceToLatest()>0)scrollLatest();updateJump()});
new ResizeObserver(()=>document.documentElement.style.setProperty('--topbar-height',$('#topbar').offsetHeight+'px')).observe($('#topbar'));
latestObserver.observe($('#feed'));
latestObserver.observe($('#composer'));
initAtelier({open,h,action,current,get:()=>data,switchTo,toast,button});
mountNovel({open,h,action,current,get:()=>data,switchTo,toast,starter:cmds.starter,latest:cmds.latest});
let resume;
if(efficient){
  let pendingRefresh;
  const syncDesktop=()=>{
    clearTimeout(pendingRefresh);
    if(document.hidden)return;
    if(loading||actionInFlight){pendingRefresh=setTimeout(syncDesktop,200);return}
    void refresh().catch(()=>{});
  };
  initEnergy(syncDesktop,toast);
  resume=await sleepDraft().catch(()=>null);
  if(resume){
    sid=resume.sid;targetId=resume.targetId;board=resume.board;pageSize=resume.pageSize||36;
    for(const [k,v] of resume.drafts)drafts.set(k,v);
    for(const [k,files] of resume.refs)referenceDrafts.set(k,files.map(file=>({file,url:URL.createObjectURL(file)})));
  }
  window.prepareStudioSleep=async()=>{
    const reader=dialog.open&&dialog.classList.contains('vnmode');
    if(actionInFlight||loading||document.querySelector('.vnpopup[open]')||dialog.open&&!reader&&!$('#powerOpts'))return '请先完成操作并关闭编辑窗口';
    const form=$('#idea-form');if(form)drafts.set(sid,Object.fromEntries(new FormData(form)));
    await sleepDraft({sid,targetId,board,pageSize,drafts:[...drafts],refs:[...referenceDrafts].map(([k,items])=>[k,items.map(x=>x.file)]),reader,free:$('#vnfree')?.value||'',scroll:window.scrollY,followLatest});
    return true;
  };
}
await refresh(true).catch(error=>toast(error.message));
if(resume&&current()){
  followLatest=resume.followLatest;
  if(!followLatest)requestAnimationFrame(()=>window.scrollTo(0,resume.scroll));
  if(resume.reader){play(current());if($('#vnfree'))$('#vnfree').value=resume.free}
}
dialog.addEventListener('close',()=>{if(!dialog.open){dialog.replaceChildren();dialog.onclick=dialog.onsubmit=dialog.oninput=dialog.onchange=dialog.onkeydown=null;releaseReferences(modalReferences);modalReferences=[]}});
if (data.onboarding&&!data.onboarding.done) showGuide();
if (window.studioDesktop?.comfyStatus) {
  window.studioDesktop.onComfyStatus(status=>{
    const previous=comfyStatus.phase;
    comfyStatus=status;render();
    if (status.phase==='online'&&previous==='starting') toast('ComfyUI 已启动');
    if (status.phase==='offline'&&previous==='starting') toast(status.detail||'ComfyUI 启动失败');
  });
  comfyStatus=await window.studioDesktop.comfyStatus().catch(()=>comfyStatus);
  render();
  setInterval(()=>{if (!document.hidden&&comfyStatus.phase!=='starting') void window.studioDesktop.checkComfy().catch(()=>{});},45000);
}
if(!efficient)setInterval(()=>{if (!actionInFlight) void refresh().catch(()=>{});},1100);

function alertPrefs(){return {volume:35,sound:true,notify:true,...JSON.parse(localStorage.getItem('studio-alerts')||'{}')}}
let chimeContext;
function chime(volume){
 if(!volume)return;
 const c=chimeContext??=new AudioContext();
 if(c.state==='suspended')void c.resume();
 for(const [hz,level] of [[990,.15],[1983,.035],[2980,.012]]){
   const o=c.createOscillator(),gain=c.createGain(),now=c.currentTime;
   o.frequency.value=hz;gain.gain.setValueAtTime(0,now);
   gain.gain.linearRampToValueAtTime(level*volume/100,now+.009);
   gain.gain.exponentialRampToValueAtTime(.00001,now+.78);
   o.connect(gain).connect(c.destination);o.start(now);o.stop(now+.8);
 }
}
function completed(kinds){
 const prefs=alertPrefs();
 const text=kinds.length>1?kinds.length+' 项任务已完成':(jobNames[kinds[0]]||'AI 任务')+'已完成';
 if(prefs.notify)window.studioDesktop?.notify?.(text).catch(()=>{});
 if(prefs.sound)chime(prefs.volume);
}
window.studioDesktop?.onCompleted?.(completed);
function alertSettings(){
 const p=alertPrefs();
 const dlg=open('任务提醒',`<section class="stack card">
 <label class="check"><input id="alsound" type="checkbox" ${p.sound?'checked':''}>任务完成提示音</label>
 <label class="row">音量<input id="algain" type="range" min="0" max="100" value="${p.volume}"><output>${p.volume}%</output></label>
 <button type="button" id="altest">试听</button>
 <label class="check"><input id="alnotify" type="checkbox" ${p.notify?'checked':''}>切到其他软件或最小化时显示 Windows 通知</label>
 <small>自动保存。通知只含任务类型或数量，点击返回工作台。</small></section>`);
 dlg.oninput=()=>{const volume=+$('#algain').value;dlg.querySelector('output').value=volume+'%';localStorage.setItem('studio-alerts',JSON.stringify({volume,sound:$('#alsound').checked,notify:$('#alnotify').checked}))};
 $('#altest').onclick=()=>chime(+$('#algain').value);
}
async function directRequest(input,request){
 const controller=new AbortController(),signal=controller.signal;
 let panel,attempt=0;
 try{
   for(;;){
     const response=await request(signal),result=await response.json();
     if(response.ok){
       if(['polish','paintPrompt','poseFromText','poseAnalyze'].includes(input.op)||input.op==='book'&&input.do==='help')completed(['helper']);
       return result;
     }
     if(!result.aiFailure||/^test/.test(input.op))throw Error(result.error||'操作失败');
     if(!panel){
       panel=document.createElement('dialog');panel.innerHTML='<div class="dialog-body stack"><strong>AI 请求重试中</strong><p></p><button>取消重试</button></div>';
       document.body.append(panel);panel.showModal();
       panel.querySelector('button').onclick=()=>controller.abort();
       panel.oncancel=()=>controller.abort();
     }
     const delay=Math.min(60,3*2**Math.min(attempt++,5));
     panel.querySelector('p').textContent=result.error+' · 第 '+attempt+' 次重试，间隔 '+delay+' 秒';
     await new Promise((resolve,reject)=>{
       const stop=()=>{clearTimeout(timer);reject(Error('已取消重试'))};
       const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},delay*1000);
       signal.addEventListener('abort',stop,{once:true});
     });
   }
 }finally{panel?.remove()}
}
