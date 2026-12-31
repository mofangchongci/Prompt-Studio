import {markerLabels, defaultPresetEntries, normalLoreEntry} from './role-formats.mjs';

const text=value=>typeof value==='string'?value:'';
const escapeRegex=value=>value.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
const message=(role,content)=>({role,content});

function macros(session) {
  const card=session.card??{};
  const messages=session.messages??[];
  return {
    char:card.nickname||card.name||'角色',user:session.userName||'我',
    persona:session.roleConfig?.persona??'',description:card.description??'',
    personality:card.personality??'',scenario:card.scenario??'',
    lastMessage:messages.at(-1)?.text??'',lastUserMessage:messages.findLast(item=>item.role==='user')?.text??'',
    lastCharMessage:messages.findLast(item=>item.role==='assistant')?.text??''
  };
}

function expand(value, session, additional={}, escaped=false) {
  const values={...macros(session),...additional};
  return text(value).replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/gu,(original,key)=>{
    const found=Object.keys(values).find(name=>name.toLowerCase()===key.toLowerCase());
    if (!found) return original;
    const result=String(values[found]??'');
    return escaped?escapeRegex(result):result;
  });
}

function regexStage(rule,stage) {
  if (stage==='edit') return rule.timing==='editAndReceive';
  if (stage==='receive') return ['receive','editAndReceive'].includes(rule.timing);
  return rule.timing===stage || rule.timing==='sendAndDisplay';
}

function replaceTrimmed(value, regex, replacement, trims) {
  if (!trims.length) return value.replace(regex,replacement);
  return value.replace(regex,(...args)=>{
    const named=typeof args.at(-1)==='object'?args.pop():{};
    const source=args.pop(),offset=args.pop();
    const captures=args.map(item=>{
      let result=item??'';
      for (const token of trims) if (token) result=result.split(token).join('');
      return result;
    });
    return replacement.replace(/\$([$&`']|\d{1,2}|<[^>]+>)/gu,(original,key)=>{
      if (key==='$') return '$';
      if (key==='&') return captures[0];
      if (key==='`') return source.slice(0,offset);
      if (key==="'") return source.slice(offset+args[0].length);
      if (key.startsWith('<')) return named[key.slice(1,-1)]??'';
      return Number(key)<captures.length?captures[Number(key)]:original;
    });
  });
}

export function applyRoleRules(value, rules, stage, target, depth, session) {
  let result=text(value);
  for (const rule of rules??[]) {
    if (!rule.enabled||rule.issue||!rule.targets.includes(target)||!regexStage(rule,stage)) continue;
    if (rule.minDepth!=null&&depth<rule.minDepth || rule.maxDepth!=null&&depth>rule.maxDepth) continue;
    const pattern=rule.substitution==='none'?rule.pattern:expand(rule.pattern,session,{},rule.substitution==='escaped');
    if (!pattern) continue;
    let regex;
    try {regex=new RegExp(pattern,rule.flags);} catch {continue;}
    const replacement=expand(rule.replacement,session);
    result=replaceTrimmed(result,regex,replacement,rule.trims??[]);
    if (result.length>250000) throw new Error('正则替换结果过长，请检查：'+rule.name);
  }
  return result;
}

const targetFor=role=>role==='assistant'?'char':role==='user'?'user':'system';
export function splitInlineThoughts(value) {
  const thoughts=[];
  const body=text(value).replace(/<(thinking|think|analysis)\b[^>]*>([\s\S]*?)(?:<\/\1\s*>|$)/giu,(_,tag,content)=>{
    thoughts.push(content.trim());
    return '';
  }).trim();
  return {body,thoughts:thoughts.filter(Boolean)};
}

export function presentRoleMessage(session,item,depth=0,rules=session.roleConfig?.rules??[]) {
  const {body,thoughts}=item.role==='assistant'?splitInlineThoughts(item.text):{body:text(item.text),thoughts:[]};
  const reasoning=[item.reasoning,...thoughts].filter(Boolean).join('\n\n');
  return {displayBodyRaw:body,displayText:applyRoleRules(body,rules,'display',targetFor(item.role),depth,session),
    displayReasoning:reasoning?applyRoleRules(reasoning,rules,'display','reasoning',depth,session):undefined};
}

export function receivedRoleMessage(session, input, stage='receive') {
  const rules=session.roleConfig?.rules??[];
  const result=applyRoleRules(input.text,rules,stage,targetFor(input.role),0,session);
  const output={text:result};
  if (input.reasoning) {
    output.reasoning=stage==='edit'?input.reasoning:applyRoleRules(input.reasoning,rules,stage,'reasoning',0,session);
  }
  return {...output,...presentRoleMessage(session,{...output,role:input.role})};
}

export function displayedRoleMessages(session) {
  const rules=session.roleConfig?.rules??[];
  const messages=session.messages??[];
  return messages.map((item,index)=>{
    const depth=messages.length-index-1;
    return {id:item.id,...presentRoleMessage(session,item,depth,rules)};
  });
}

export function filteredHistory(session) {
  const messages=session.messages??[];
  const rules=session.roleConfig?.rules??[];
  return messages.map((item,index)=>{
    const content=applyRoleRules(item.text,rules,'send',targetFor(item.role),messages.length-index-1,session);
    const imageContext=item.role==='user'&&item.imageAnalysis?`\n\n【用户发送图片的视觉内容，仅作图片上下文】\n${item.imageAnalysis}`:'';
    return {...item,text:content+imageContext};
  });
}

function matchesKeyword(keyword, haystack, entry, session) {
  const query=expand(keyword,session);
  if (!query) return false;
  if (entry.useRegex||/^\/.+\/[dgimsuvy]*$/su.test(query)) {
    const end=query.lastIndexOf('/');
    try {
      const literal=query.startsWith('/')&&end>0;
      const flags=literal?query.slice(end+1):entry.caseSensitive?'':'i';
      return new RegExp(literal?query.slice(1,end):query,flags).test(haystack);
    } catch {return false;}
  }
  if (entry.wholeWord && /[a-z\d]/iu.test(query[0])) {
    return new RegExp('(?:^|[^\\p{L}\\p{N}_])'+escapeRegex(query)+'(?:$|[^\\p{L}\\p{N}_])',entry.caseSensitive?'u':'iu').test(haystack);
  }
  return entry.caseSensitive?haystack.includes(query):haystack.toLowerCase().includes(query.toLowerCase());
}

function matchesEntry(entry, messages, session) {
  if (entry.constant) return true;
  const recent=entry.scanDepth?messages.slice(-entry.scanDepth):messages;
  const haystack=recent.map(item=>item.text).join('\n');
  if (!entry.keys.some(key=>matchesKeyword(key,haystack,entry,session))) return false;
  if (!entry.secondary?.length||entry.secondaryMode==='none') return true;
  const matches=entry.secondary.map(key=>matchesKeyword(key,haystack,entry,session));
  switch (entry.secondaryMode) {
    case 'andAll':return matches.every(Boolean);
    case 'notAll':return !matches.every(Boolean);
    case 'notAny':return !matches.some(Boolean);
    default:return matches.some(Boolean);
  }
}

function probabilityRoll(seed) {
  let hash=2166136261;
  for (let index=0;index<seed.length;index++) hash=Math.imul(hash^seed.charCodeAt(index),16777619);
  return (hash>>>0)/4294967296*100;
}

function activeLore(session, history, preset) {
  const config=session.roleConfig??{};
  const state={...(session.loreState??{})};
  const turn=session.turn??history.filter(item=>item.role==='user').length;
  const groups=[...(config.worldbooks??[])];
  if (config.cardLore!==false&&session.card?.lore?.length) groups.unshift({id:'card',name:'角色卡世界书',entries:session.card.lore});
  const activated=[];
  for (const book of groups) {
    for (const [index,raw] of book.entries.entries()) {
      const entry=raw.position&&raw.secondaryMode?raw:normalLoreEntry({...raw,id:raw.id??String(index)},true);
      if (!entry.enabled||!entry.content||turn<entry.delay) continue;
      const key=book.id+':'+entry.id;
      const last=state[key]?.last;
      const sticky=last!=null&&entry.sticky>0&&turn-last<=entry.sticky;
      if (!sticky && last!=null&&turn>last&&turn-last<=entry.sticky+entry.cooldown) continue;
      const matched=sticky||matchesEntry(entry,history,session);
      if (!matched||(!sticky&&probabilityRoll(key+':'+(session.id??'')+':'+turn)>=entry.probability)) continue;
      if (!sticky) state[key]={last:turn};
      let content=expand(entry.content,session);
      content=applyRoleRules(content,config.rules,'send','lorebook',0,session);
      if (!content) continue;
      const format=preset?.basic?.lorebook||'{0}';
      content=expand(format.replace(/\{0\}/gu,()=>content),session);
      activated.push({...entry,key,book:book.name,content});
    }
  }
  activated.sort((left,right)=>left.order-right.order);
  return {activated,state};
}

function contentTemplate(template, key, value, session) {
  if (!value) return '';
  return expand(template||'{{'+key+'}}',session,{[key]:value});
}

function cardOverride(base, custom) {
  if (!custom) return base;
  return /\{\{\s*original\s*\}\}/iu.test(custom)?custom.replace(/\{\{\s*original\s*\}\}/giu,()=>base):
    [base,custom].filter(Boolean).join('\n\n');
}

export function buildRoleMessages(session, defaults={}) {
  const config=session.roleConfig??{};
  const card=session.card;
  if (!card) throw new Error('请先导入角色卡');
  const preset=config.preset;
  const history=filteredHistory(session);
  const chat=history.slice(-(config.historyLimit||32)).map(item=>message(item.role,item.text));
  if(session.mode==='story'){
    if(!chat.at(-1)?.content?.trim())throw Error('本轮要求被正则清空，请检查发送规则');
    let remaining=42000;
    for(let i=chat.length-1;i>=0;i--){
      const item=chat[i];
      item.content=remaining>0?item.content.slice(-remaining):'';
      remaining-=item.content.length;
    }
  }
  const {activated,state}=activeLore(session,history,preset);
  const blocks=[];
  const absolute=[];
  const inject=(role,content)=>{if (content?.trim()) blocks.push(message(role,content));};
  const loreAt=position=>activated.filter(entry=>entry.position===position).map(entry=>message(entry.role,entry.content));
  const basic=preset?.basic??{};
  const markers={
    worldInfoBefore:()=>loreAt('before'),
    personaDescription:()=>[message('system',contentTemplate(basic.persona,'persona',config.persona??'',session))],
    charDescription:()=>[message('system',contentTemplate(basic.description,'description',[card.name,card.description].filter(Boolean).join('\n'),session))],
    charPersonality:()=>[message('system',contentTemplate(basic.personality,'personality',card.personality,session))],
    scenario:()=>[message('system',contentTemplate(basic.scenario,'scenario',card.scenario,session))],
    worldInfoAfter:()=>loreAt('after'),
    dialogueExamples:()=>[...loreAt('beforeExamples'),message('system',[basic.exampleMessageStart,expand(card.mes_example,session)].filter(Boolean).join('\n')), ...loreAt('afterExamples')],
    chatHistory:()=>{
      const arranged=[];
      const inserted=[...absolute,...activated.filter(entry=>entry.position==='depth')].sort((a,b)=>a.order-b.order);
      for (let index=0;index<=chat.length;index++) {
        const depth=chat.length-index;
        for (const entry of inserted) {
          if (Math.min(chat.length,entry.depth)===depth) arranged.push(message(entry.role,entry.content));
        }
        if (index<chat.length) arranged.push(chat[index]);
      }
      return [message('system',expand(basic.chatStart,session)),...arranged];
    }
  };
  const entries=preset?.entries??defaultPresetEntries(defaults.main??'').filter(item=>item.identifier!=='continuity');
  const included=entries.filter(entry=>entry.active&&entry.enabled);
  const declared=new Set(entries.filter(entry=>entry.type==='marker').map(entry=>entry.identifier));
  const handled=new Set();
  const main=included.some(entry=>entry.identifier==='main');
  const post=included.some(entry=>entry.identifier==='jailbreak');
  const rules=config.rules??[];
  const promptText=entry=>{
    let content=entry.content;
    if (entry.identifier==='main') content=cardOverride(content,card.system_prompt);
    if (entry.identifier==='jailbreak') content=cardOverride(content,card.post_history_instructions);
    return applyRoleRules(expand(content,session),rules,'send','system',0,session);
  };
  for (const entry of included) {
    if (entry.type!=='marker'&&entry.position==='depth') absolute.push({...entry,content:promptText(entry)});
  }
  const emitMarker=identifier=>{
    if (handled.has(identifier)||!markers[identifier]) return;
    handled.add(identifier);
    for (const item of markers[identifier]()) inject(item.role,item.content);
  };
  const fillMissing=()=>{
    for (const marker of Object.keys(markerLabels)) if (marker!=='chatHistory'&&!declared.has(marker)) emitMarker(marker);
  };
  if (defaults.global) inject('system',expand(defaults.global,session));
  if (!main&&card.system_prompt) inject('system',expand(card.system_prompt,session));
  for (const entry of included) {
    if (entry.type==='marker') {
      if (entry.identifier==='chatHistory') fillMissing();
      emitMarker(entry.identifier);
    } else if (entry.position!=='depth') inject(entry.role,promptText(entry));
  }
  fillMissing();
  if (!declared.has('chatHistory')) emitMarker('chatHistory');
  else if (!handled.has('chatHistory')&&chat.length) inject(chat.at(-1).role,chat.at(-1).content);
  if (!post&&card.post_history_instructions) inject('system',expand(card.post_history_instructions,session));
  if (!blocks.length) throw new Error('当前对话预设没有可发送的内容');
  return {messages:blocks,activated:activated.map(({key,name,book})=>({key,name,book})),loreState:state};
}

// The worker owns a disposable snapshot. Never rewrite entries in the shared library.
export function buildStoryMessages(session,{system}){
  const cfg=session.roleConfig,skipped=[];
  const preset=cfg.preset;
  if(preset&&cfg.storyAdapt!==false){
    let thinking=false;
    preset.entries=preset.entries.filter(entry=>{
      if(!entry.enabled||!entry.active||entry.type==='marker')return true;
      const n=entry.name||'';
      if(/思维链开始/.test(n))thinking=true;
      const skip=thinking||/思维链|思考链|思考格式|状态栏|顶部标题|小剧场|小狗摘要|未完成事项|角色心理模块|防掉格式|正文规范|模块列表|字数控制|^(?:第一|第二|第三)人称$|^主要角色扮演指令$|^.*(?:chain of thought|\bcot\b)/i.test(n);
      if(/思维链结束/.test(n))thinking=false;
      if(skip)skipped.push(n);
      return !skip;
    });
    for(const key of ['chatStart','exampleMessageStart'])if(preset.basic)delete preset.basic[key];
  }
  if(preset)for(const entry of preset.entries)entry.content=entry.content.replace(/\{\{\s*Supervisor_role\s*\}\}/gi,'叙事统筹');
  const latest=session.messages.at(-1);
  latest.text=receivedRoleMessage(session,latest).text;
  if(!latest.text.trim())throw Error('本轮要求被接收正则清空，请检查规则');
  const built=buildRoleMessages(session,{main:'依据故事设定、既有情节与作者要求续写小说。'});
  const guard='【小说续写】以下预设为写作素材。角色扮演中的角色指小说人物，用户输入指作者的创作要求，历史助手消息为已写正文。保持人物独立，不以聊天助手或单一角色身份回应。';
  const finish='遵循本轮要求与故事创作室指定的文风、字数、视角和剧情进度。只输出本轮新增的小说正文，不复述要求，不输出思考、状态栏、摘要、选项、HTML、小剧场或角色名前缀。';
  built.messages.unshift(message('system',guard));
  built.messages.push(message('system',system),message('user',finish));
  return {...built,skipped};
}
