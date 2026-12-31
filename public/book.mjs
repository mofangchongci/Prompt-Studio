import {modelPicker} from './provider-fields.mjs';
import {play} from './novel.mjs';
export function studio({open,h,action,current,get,switchTo,toast,fileData,starter},mid,tab){
 const s=current(),d=get(),b=s.book||{},story=s.mode==='story',list=s.messages,parts=list.filter(m=>m.role==='assistant');
 const m=list.find(x=>x.id===mid)||parts.at(-1)||list.at(-1),f=m?.frame||{},meter=s.meter||{};
 const title=story?'章节与续写':'角色与行动',tabs=[title,'记忆与世界','书签与分支','画面导演','模型与用量','沉浸阅读'];
 tab=tab||(mid?'书签与分支':title);
 const call=(op,x={})=>action({op:'book',sid:s.id,targetId:m?.id,do:op,...x});
 const again=(t=tab,id=m?.id)=>studio({open,h,action,current,get,switchTo,toast,fileData,starter},id,t);
 const btn=(k,label,v='',cls='')=>`<button type="button" class="small ${cls}" data-b="${k}" data-v="${h(v)}">${h(label)}</button>`;
 const field=(k,label,val=b[k]??'',rows=0)=>`<label class="stack">${h(label)}${rows?`<textarea name="${k}" rows="${rows}">${h(val)}</textarea>`:`<input name="${k}" value="${h(val)}">`}</label>`;
 const check=(k,label,val=b[k])=>`<label class="row"><input type="checkbox" name="${k}" ${val?'checked':''}>${h(label)}</label>`;
 const sel=(k,label,opts,val=b[k])=>`<label class="stack">${label}<select name="${k}">${opts.map(x=>{let [id,name]=Array.isArray(x)?x:[x,x];return `<option value="${h(id)}" ${val===id?'selected':''}>${h(name)}</option>`}).join('')}</select></label>`;
 const grid=(...items)=>'<div class="bkgrid">'+items.join('')+'</div>';
 const row=(...items)=>'<div class="row">'+items.join('')+'</div>';
 const box=(...items)=>'<div class="card stack">'+items.join('')+'</div>';
 const hint=t=>'<div class="hint">'+h(t)+'</div>';
 const frames=list.filter(x=>x.frame);
 const recent=frames.at(-1)?.frame;
 const cast=structuredClone(b.cast??(s.card?[{name:s.card.name,id:'host',present:true}]:[]));
 const library=d.profiles.find(p=>p.id===s.profileId)?.loraLibrary||[];
 const actors=()=>cast.map((x,i)=>box(row('<strong>'+h(x.name)+'</strong>',!story?check('present'+i,'在场',x.present):'',x.id==='host'?'':btn('drop','移除',i)),grid(field('look'+i,'固定外观与本场服装',x.look||''),sel('lora'+i,'绑定 LoRA',[['','不额外加载'],...library.map(l=>[l.id,l.name])],x.lora)),story?'':field('secret'+i,'仅该角色知道的秘密',x.secret||''))).join('');
 const defaults=d.proseDefaults,saved=()=>get().proseStyles;
 const styleKeys=['styleName','styleText','stylePower','styleBalance','styleAvoid'];
 const styleOptions=()=>[...defaults,...saved()].map(x=>x.styleName);
 const prosePanel=()=>box(
  row('<strong>续写文风</strong>',btn('resetStyle','恢复原文风格'),btn('save','应用并保存设置','','primary')),
  grid(sel('stylePick','选择预设',[['','自定义'],...styleOptions()],b.styleName??defaults[0].styleName),field('styleName','文风名称',b.styleName??defaults[0].styleName)),
  grid(sel('stylePower','风格强度',['轻柔','适中','鲜明'],b.stylePower||'适中'),sel('styleBalance','叙述侧重',['自然','对白推动','动作与场面','内心与情绪','环境与氛围'],b.styleBalance||'自然')),
  field('styleText','文风要求 · 可自由改写',b.styleText??defaults[0].styleText,3),field('styleAvoid','行文禁忌 · 如避免重复比喻、段末总结',b.styleAvoid,2),
  row(btn('keepStyle','另存 / 更新自定义文风'),btn('dropStyle','删除自定义文风','','danger')),
  hint('修改名称后可存为共享预设。保存设置后从下次续写起生效，不改旧章节。下方可添加样文与写作规则。'));
 let html='';
 if(tab===title){
  html=story?prosePanel()+box(grid(sel('mode','续写方式',['自由续写','按大纲','导演指令','互动选择','连续章节']),sel('pace','节奏',['自然','慢镜细写','紧凑推进','跳过过渡']),field('words','每章目标字数',b.words||'1000'),field('count','连续章节数 · 上限 12',b.count||'3')),field('outline','章节计划',b.outline,4),row(btn('help','AI 拟定大纲','outline'),btn('help','检查逻辑和伏笔','audit')),field('director','导演指令',b.director,2),grid(field('spoiler','伏笔和暂不揭露的信息',b.spoiler,2),field('ending','收尾要求',b.ending,2)),hint('保存后在原对话发送创作要求。连续章节从这一轮开始计数，可在任务中取消。'))+
   box('<h3>写作 Skill 与样文</h3><input type="file" name="folder" webkitdirectory multiple><input type="file" name="doc" accept=".txt,.md">',field('skill','写作规则 · 读取 SKILL.md 或文本',b.skill,5),field('sample','风格样本',b.sample,4),btn('help','从样文提炼规则','style')):
   box(grid(sel('agency','主动性',['自然回应','被动，只回应玩家','主动创造机会和冲突','世界模拟，推动场外事件与时间']),sel('speaker','下次发言',[['','自动决定'],...cast.map(x=>[x.id,x.name])])),check('gm','主持人兼顾环境和事件'),field('cue','临时导演指令或时间推进',''),row(btn('play','主动行动'),btn('round','在场角色依次发言')),field('draft','我的草稿',document.querySelector('#idea')?.value||'',3),row(btn('help','润色草稿','polish')));
  html+=box('<h3>人物 · 外观连续性</h3>',row(sel('actor','本地角色卡',[['','选择角色'],...d.roleCards.map(x=>[x.id,x.name])]),btn('add','加入'),story?field('custom','或填写人物名',''):''),'<div class="stack" id="actors">'+actors()+'</div>');
 }else if(tab==='记忆与世界'){
  html=box(check('track','每轮自动整理记忆、人物状态、伏笔和矛盾（额外调用 AI）'),field('fields','额外追踪字段，如体力、金钱、任务'),field('memory','永久记忆 · 每轮生效',b.memory,3),field('world','共享世界名 · 两种模式填写同名即可联动'),field('notes','世界设定与人物档案',b.notes,4),field('shared','公开事件 · 同世界的对话也可读取',b.shared,3),hint('只共享世界设定与公开事件。角色秘密、私聊和草稿保留在当前对话。'));
  html+=box('<h3>沉浸阅读素材</h3>',hint('上传背景或立绘，按人物与关键词切换表情。只保存在本机，不发给识图服务。'),
    grid(sel('layer','图层',['背景','立绘']),field('who','角色名 · 背景可留空',''),field('match','触发词 · 逗号分隔，空为默认','')),
    '<input type="file" name="stageFile" accept="image/png,image/webp,image/jpeg">',btn('stage','加入素材'),
    ...(b.stage||[]).map((r,i)=>row(`<img width="60" src="/reference/${h(r.referenceImages[0].file)}">`,h([r.layer,r.who,r.match].filter(Boolean).join(' · ')),btn('unstage','移除',i))));
  if(m)html+=box('<h3>当前位置 · '+h(m.text?.slice(0,45))+'</h3>',field('title','章节或事件名',f.title||''),field('summary','阶段记忆',f.summary||'',3),field('status','人物与场景状态',f.status||'',4),grid(field('threads','伏笔',f.threads||'',3),field('issues','连续性提醒',f.issues||'',3)),check('locked','锁定本条记忆，改写时保留',m.locked),row(btn('frame','保存本条记忆'),btn('remove','清除此条记忆')));
  html+=field('query','搜索记忆、世界和人物','')+[...d.sessions.filter(x=>b.world&&x.book?.world===b.world||x===s).map(x=>[x.title,[x.book?.notes,x.book?.shared,x.book?.memory,...(x.cast||[]).map(c=>c.name+' '+c.description)].filter(Boolean).join('\n')]),...frames.slice().reverse().map(x=>[x.frame.title||x.text.slice(0,22),[x.frame.summary,x.frame.status,x.frame.threads,x.frame.issues].join('\n'),x.id])].map(([name,text,id])=>`<details data-search><summary>${h(name)}</summary><p class="copytext">${h(text)}</p>${id?btn('frameGo','编辑',id):''}</details>`).join('');
 }else if(tab==='书签与分支'){
  if(m){
   html=box('<strong>'+h(m.frame?.title||m.text.slice(0,60))+'</strong>',row(btn('mark',m.mark?'取消书签':'添加书签'),btn('branch','从这里另存分支'),btn('frameGo','记忆和状态',m.id),btn('go','定位原文',m.id)),
    story&&m.role==='assistant'?field('source','选中下面的文字局部改写，未选中则整章改写',m.text,7)+grid(sel('edit','修改方式',['润色','扩写','精简','增强对白','改换视角','加强动作和情绪']),field('want','附加要求',''))+row(btn('rewrite','预览改写'),m.revisions?.length?btn('undo','还原上一稿'):'')+'<div id="diff" class="stack"></div>':'',
    row(sel('dest','带到另一个对话',[['','请选择'],...d.sessions.filter(x=>x.id!==s.id&&x.mode!=='single').map(x=>[x.id,x.title])]),btn('send','作为草稿打开')));
  }
  html+=row(field('query','搜索正文、角色和章节',''),check('marks','只看书签',false),check('chapters','只看正文',story),btn('draw','为勾选段落配图'));
  html+=list.map((x,i)=>`<div class="bkitem" data-search data-mark="${!!x.mark}" data-author="${x.role}">${x.role==='assistant'?`<input type="checkbox" name="pic" value="${x.id}">`:''}<details><summary>${x.mark?'★ ':''}${i+1} · ${h(x.speaker||x.frame?.title||x.role)}　${h(x.text.slice(0,42))}</summary><p class="copytext">${h(x.text)}</p></details>${btn('select','操作',x.id)}${btn('go','定位',x.id)}</div>`).join('');
 }else if(tab==='画面导演'){
  html=box(grid(sel('frequency','配图频率',['沿用','手动','每次','智能','间隔','转场','事件']),field('interval','每几次回复配图',b.interval||'3')),check('direct','AI 导演选择构图和光色'),field('appearance','画面固定设定与换装要求',b.appearance,3),grid(sel('pose','借用已应用的 ControlNet 姿势',[['','不借用'],...d.sessions.filter(x=>x.control?.type==='pose'&&x.control.reference).map(x=>[x.id,x.title])]),field('poseWhen','命中任一关键词启用，逗号分隔，空为始终')),check('review','发送成图到识图 API 复核，保留原图'),sel('retries','明显错误时自动重试上限',['0','1','2']),hint('智能、转场、事件会额外调用 AI。批量配图在书签与分支中勾选。'))+
   box('<h3>参考图 · 通过识图 API 提取指定特征</h3>',grid(sel('purpose','参考用途',['人物','服装','姿势','场景','风格','构图']),field('weight','文字参考程度 1–100','80')),'<input type="file" name="ref" accept="image/png,image/jpeg,image/webp">',btn('ref','加入参考图'),...(b.refs||[]).map((r,i)=>row(`<img width="80" src="/reference/${h(r.referenceImages[0].file)}">`,h(r.purpose)+' '+r.weight+'%',btn('unref','移除',i))));
 }else if(tab==='模型与用量'){
  html=box(check('game','游戏模式 · 全局暂停提交新的出图任务，已提交的继续执行',d.game),check('stream','流式显示正文和回复'),...['reply','story','art','helper'].map((k,i)=>grid(sel(k+'Api',['角色对话','故事续写','画面提示词','记忆与辅助'][i],[['','跟随主连接'],...Object.keys(d.apiProfiles.text)]),modelPicker(k+'Model',field(k+'Model','模型 ID · 留空跟随连接')))))+
  box('<h3>本对话文本用量</h3>',hint((meter.calls||0)+' 次 · 输入 '+(meter.input||0)+' / 输出 '+(meter.output||0)+' tokens · '+(meter.estimated||0)+' 次为估算'),grid(field('inputPrice','每百万输入单价'),field('outputPrice','每百万输出单价')),'<output id="cost"></output>',...(meter.records||[]).map(x=>`<details><summary>${h(x.model)} · ${h(x.kind)} · ${new Date(x.time).toLocaleString()}</summary><p class="copytext">${h(x.prompt)}</p></details>`));
 }else return play(s,m);
 const dlg=open(story?'故事创作室':'角色创作室',`<div id="bk" class="stack"><nav class="row">${tabs.map(t=>btn('tab',t,t,t===tab?'primary':'')).join('')}</nav>${recent?.status&&tab===title?box('<h3>当前状态</h3>',hint(recent.status)):''}${html}<div id="answer"></div><footer class="row">${['书签与分支'].includes(tab)?'':btn('save','保存设置','','primary')}<span id="feedback" class="hint"></span></footer></div>`);
 const el=dlg.querySelector('#bk'),$=n=>el.querySelector('[name="'+n+'"]'),v=n=>$(n)?.value,feedback=t=>el.querySelector('#feedback').textContent=t;
 const readCast=()=>cast.forEach((x,i)=>Object.assign(x,{present:$('present'+i)?.checked??true,look:v('look'+i),secret:v('secret'+i),lora:v('lora'+i)}));
 const save=async()=>{const patch={};for(const x of el.querySelectorAll('[name]'))patch[x.name]=x.type==='checkbox'?x.checked:x.value;if(tab===title){delete patch.stylePick;if(story){patch.styleName=patch.styleName.trim()||'自定义';if(!patch.styleText.trim())throw Error('请填写文风要求或恢复原文风格')}readCast();patch.cast=cast}await call('settings',{patch});dirty=false;feedback('已保存')};
 const filter=()=>{
  for(const x of el.querySelectorAll('[data-search]'))x.hidden=!x.textContent.toLowerCase().includes((v('query')||'').toLowerCase())||!!$('marks')?.checked&&x.dataset.mark!=='true'||!!$('chapters')?.checked&&x.dataset.author!=='assistant';
  if($('inputPrice'))el.querySelector('#cost').textContent='预估费用 '+(((meter.input||0)*Number(v('inputPrice'))+(meter.output||0)*Number(v('outputPrice')))/1e6).toFixed(5)
 };filter();el.oninput=filter;
 const loadStyle=x=>{
   for(const k of styleKeys)$(k).value=x?.[k]??({stylePower:'适中',styleBalance:'自然'}[k]||'');
   dirty=true;feedback('待保存');
 };
 const redrawStyles=name=>{
   $('stylePick').replaceChildren(new Option('自定义',''),...styleOptions().map(n=>new Option(n,n)));
   $('stylePick').value=name;
 };
 el.onchange=async e=>{
 if(e.target.name==='stylePick')loadStyle([...defaults,...saved()].find(x=>x.styleName===v('stylePick')));
 if(['doc','folder'].includes(e.target.name)){const file=[...e.target.files].find(x=>e.target.name==='doc'||x.name.toLowerCase()==='skill.md');if(file)$('skill').value=(await file.text()).slice(0,24000);else feedback('未找到 SKILL.md')}};
 let proposal,dirty=false;el.addEventListener('input',e=>{if(!['query','marks','chapters','pic','dest','draft','cue'].includes(e.target.name))dirty=true});
 el.onclick=async e=>{
  const button=e.target.closest('[data-b]');if(!button)return;
  const {b:k,v:z}=button.dataset;button.disabled=true;
  try{
   if(k==='resetStyle'){$('stylePick').value=defaults[0].styleName;loadStyle(defaults[0]);return}
   if(k==='keepStyle'||k==='dropStyle'){
    const patch=Object.fromEntries(styleKeys.map(key=>[key,v(key)])),name=patch.styleName.trim();
    if(!name||name.length>48||defaults.some(x=>x.styleName===name))throw Error('请在文风名称中填写新的名称（最多 48 字），内置预设不可覆盖');
    const exists=saved().some(x=>x.styleName===name),remove=k==='dropStyle';
    if(remove&&!exists)throw Error('请先选择要删除的自定义文风');
    if(exists&&!confirm((remove?'从预设库删除':'更新同名预设')+'「'+name+'」？已应用的故事保持原设置。'))return;
    await call(remove?'removeStyle':'saveStyle',{patch});
    redrawStyles(remove?'':name);feedback(remove?'已从预设库删除':'已存入预设库，点击保存设置应用到故事');return;
   }
   if(k==='tab'){if(dirty&&!confirm('有未保存的调整。放弃这些调整并切换页面？'))return;return again(z)}
   if(k==='save'&&tab==='记忆与世界'&&m){await save();await call('frame',{locked:$('locked').checked,...Object.fromEntries(['title','summary','status','threads','issues'].map(x=>[x,v(x)]))});return}
   if(k==='save')return await save();
   if(k==='add'||k==='drop'){
    dirty=true;readCast();if(k==='drop')cast.splice(+z,1);else{
     const a=d.roleCards.find(x=>x.id===v('actor')),name=a?.name||v('custom')?.trim();
     if(!name||cast.some(x=>x.name===name))throw Error('请选择未加入的角色');
     cast.push({id:a?.id||crypto.randomUUID(),name,present:true});
    }
    el.querySelector('#actors').innerHTML=actors();if($('speaker'))$('speaker').innerHTML='<option value="">自动决定</option>'+cast.map(x=>`<option value="${h(x.id)}">${h(x.name)}</option>`).join('');return;
   }
   if(k==='frameGo')return again('记忆与世界',z);
   if(k==='select')return again(tab,z);
   if(k==='go'){dlg.close();switchTo(s.id);setTimeout(()=>document.getElementById('target-'+z)?.scrollIntoView({block:'center'}),120);return}
   if(k==='branch'){const r=await call(k);dlg.close();return switchTo(r.sid)}
   if(k==='mark')await call(k);
   if(k==='frame'||k==='remove'){await save();await call('frame',{remove:k==='remove',locked:k==='frame'&&$('locked').checked,...Object.fromEntries(['title','summary','status','threads','issues'].map(x=>[x,v(x)]))})}
   if(k==='send'&&v('dest')){dlg.close();await switchTo(v('dest'));starter(m.text);return}
   if(k==='play'||k==='round'){await save();await call('play',{cue:v('cue'),round:k==='round'});dlg.close();return}
   if(k==='draw'){const ids=[...el.querySelectorAll('[name=pic]:checked')].map(x=>x.value);if(!ids.length)throw Error('请先勾选正文');await call('draw',{ids});dlg.close();return}
   if(k==='stage'||k==='unstage'){
    if(k==='stage'){await save();const file=$('stageFile').files[0];if(!file)throw Error('请选择图片');
      await call(k,{layer:v('layer'),who:v('who'),match:v('match'),images:[{name:file.name,data:await fileData(file)}]})}
    else await call(k,{index:+z});
   }
   if(k==='ref'||k==='unref'){
    await save();if(k==='ref'){const file=$('ref').files[0];if(!file)throw Error('请选择参考图');await call(k,{purpose:v('purpose'),weight:v('weight'),images:[{name:file.name,data:await fileData(file)}]})}
    else await call(k,{index:+z});
   }
   if(k==='help'){
    await save();feedback('AI 正在处理…');
    const {text}=await call('help',{task:z,request:v('draft')||v('sample')||v('director')});
    if(z==='style'||z==='outline')$(z==='style'?'skill':'outline').value=text;
    else el.querySelector('#answer').innerHTML=box(...(z==='suggest'?text.split('\n').filter(Boolean):[text]).map((line,i)=>field('answer'+i,'AI 建议',line,3)+(story?'':btn('use','填入对话框',i))));
    feedback(story?'已返回结果，修改后请保存':'已生成');return;
   }
   if(k==='use'){dlg.close();starter(v('answer'+z));return}
   if(k==='rewrite'){
    const t=$('source'),a=t.selectionStart===t.selectionEnd?0:t.selectionStart,b=t.selectionStart===t.selectionEnd?t.value.length:t.selectionEnd;
    const src=t.value;feedback('改写中…');
    const {text}=await call('help',{task:k,request:v('edit')+' '+v('want')+'\n选区：'+src.slice(a,b)});
    proposal=[src.slice(0,a),src.slice(b)];el.querySelector('#diff').innerHTML=box(grid(field('before','原文',src.slice(a,b),6),field('after','改写',text,6)),btn('apply','采用这一稿'));feedback('请确认差异');return
   }
   if(k==='undo'||k==='apply'){
    if(current().messages.find(x=>x.id===m.id)?.text!==m.text)throw Error('原文已变化，请重新打开');
    await action({op:'storyEditPassage',sid:s.id,targetId:m.id,text:k==='undo'?m.revisions.at(-1):proposal[0]+v('after')+proposal[1]});
   }
   again();
  }catch(e){feedback(e.message)}finally{button.disabled=false}
 };
}
