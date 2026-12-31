import {randomUUID} from 'node:crypto';

export const roleKinds=['presets','lorebooks','regexGroups'];
export const markerLabels={
  worldInfoBefore:'世界书 · 角色设定前',personaDescription:'用户设定',charDescription:'角色描述',
  charPersonality:'角色性格',scenario:'场景设定',worldInfoAfter:'世界书 · 角色设定后',
  dialogueExamples:'对话示例',chatHistory:'聊天历史'
};
const str=value=>typeof value==='string'?value:'';
const array=value=>Array.isArray(value)?value:typeof value==='string'?value.split(/[，,\n]/u):[];
const keys=value=>array(value).map(item=>str(item).trim()).filter(Boolean);
const bounded=(value,fallback,low,high)=>Number.isFinite(Number(value))&&value!==null&&value!==''?
  Math.max(low,Math.min(high,Math.trunc(Number(value)))):fallback;
const enumValue=(value,choices,fallback)=>choices.includes(value)?value:fallback;
const role=value=>typeof value==='number'?(['system','user','assistant'][value]??'system'):
  enumValue(value,['system','user','assistant'],'system');
const makeId=()=>randomUUID();

export function normalPresetEntry(item={}, preserve=false) {
  const identifier=str(item.identifier) || makeId();
  const marker=item.type==='marker'||item.marker===true||Object.hasOwn(markerLabels,identifier);
  return {
    id:preserve&&item.id?String(item.id):makeId(),identifier,
    name:str(item.name)||markerLabels[identifier]||'提示词',content:marker?'':str(item.content),
    type:marker?'marker':enumValue(item.type,['builtin','custom'],'custom'),
    enabled:item.enabled!==false,active:item.active!==false,
    role:role(item.role),
    position:item.position==='depth'||item.injectionPosition==='absolute'||item.injection_position===1?'depth':'relative',
    depth:bounded(item.depth??item.injectionDepth??item.injection_depth,4,0,500),
    order:bounded(item.order??item.injection_order,0,-10000,10000)
  };
}

export function defaultPresetEntries(main) {
  return [
    normalPresetEntry({identifier:'main',name:'主要角色扮演指令',type:'builtin',content:main}),
    ...Object.entries(markerLabels).map(([identifier,name])=>normalPresetEntry({identifier,name,type:'marker'})),
    normalPresetEntry({identifier:'continuity',name:'剧情连续性',content:'依据已有对话推进剧情，记住已发生的事件、人物关系和当前环境。'})
  ];
}

const lorePositions=['before','after','beforeExamples','afterExamples','depth'];
const nativePositions={lorebookBefore:'before',lorebookAfter:'after',topOfExampleMessages:'beforeExamples',bottomOfExampleMessages:'afterExamples',atDepth:'depth',
  before_char:'before',after_char:'after'};
const secondaryModes=['andAny','notAll','notAny','andAll'];

export function normalLoreEntry(item={}, preserve=false) {
  const extensions=item.extensions??{};
  const primary=keys(item.keys??item.keywords??item.key);
  const secondary=keys(item.secondary??item.secondaryKeywords??item.secondary_keys??item.keysecondary);
  const selective=item.selective!==false&&item.secondaryKeywordStrategy!=='none';
  const mode=typeof item.selectiveLogic==='number'?secondaryModes[item.selectiveLogic]:item.secondaryMode??item.secondaryKeywordStrategy;
  const rawPos=item.position??item.injectionPosition??extensions.position;
  const position=typeof rawPos==='number'?(['before','after','before','after','depth','beforeExamples','afterExamples'][rawPos]??'after'):nativePositions[rawPos]??rawPos;
  const useProbability=item.useProbability!==false;
  return {
    id:preserve&&item.id!=null?String(item.id):makeId(),
    name:str(item.name??item.comment)||primary[0]||'世界书条目',content:str(item.content),
    enabled:item.enabled!==false&&item.disable!==true,constant:item.constant===true||item.strategy==='constant',
    keys:primary,secondary,secondaryMode:!selective?'none':enumValue(mode,['none',...secondaryModes],secondary.length?'andAny':'none'),
    scanDepth:bounded(item.scanDepth??item.scan_depth??extensions.scan_depth,6,0,500),
    caseSensitive:(item.caseSensitive??item.case_sensitive??extensions.case_sensitive)===true,
    wholeWord:(item.wholeWord??item.matchWholeWord??item.match_whole_words??extensions.match_whole_words)===true,
    useRegex:item.useRegex===true||item.use_regex===true,
    position:enumValue(position,lorePositions,'after'),
    depth:bounded(item.depth??item.injectionDepth??extensions.depth,4,0,500),
    role:role(item.role??item.injectionRole??extensions.role),
    order:bounded(item.order??item.insertion_order,100,-10000,10000),
    probability:useProbability?bounded(item.probability??extensions.probability,100,0,100):100,
    sticky:bounded(item.sticky??extensions.sticky,0,0,10000),
    cooldown:bounded(item.cooldown??extensions.cooldown,0,0,10000),
    delay:bounded(item.delay??extensions.delay,0,0,10000)
  };
}

const placements={1:'user',2:'char',5:'lorebook',6:'reasoning'};
const timings=['display','send','sendAndDisplay','receive','editAndReceive'];
export function regexParts(value, flags) {
  const raw=str(value);
  if (raw.startsWith('/')) {
    const end=raw.lastIndexOf('/');
    if (end>0 && /^[dgimsuvy]*$/u.test(raw.slice(end+1))) return [raw.slice(1,end),raw.slice(end+1)];
  }
  return [raw,flags==null?'g':flags];
}
export function normalRegexEntry(item={}, preserve=false) {
  const raw=item.findRegex??item.pattern??'';
  const [pattern,flags]=regexParts(raw,item.flags);
  const listed=item.targets??item.placements??item.placement;
  const targets=(Array.isArray(listed)?listed:[listed??'char']).map(value=>placements[value]??value).filter(value=>['user','char','lorebook','reasoning','system'].includes(value));
  let timing=item.timing;
  if (!timing) timing=item.markdownOnly&&item.promptOnly?'sendAndDisplay':item.markdownOnly?'display':item.promptOnly?'send':
    (item.placements||item.targets?'display':'receive');
  let issue='';
  try {if (!pattern) issue='匹配式为空';else new RegExp(pattern,flags);} catch(error) {issue=error.message;}
  return {
    id:preserve&&item.id!=null?String(item.id):makeId(),
    name:str(item.name??item.scriptName)||'正则规则',pattern,flags,replacement:str(item.replacement??item.replaceString),
    trims:array(item.trims??item.trimStrings).filter(value=>typeof value==='string'&&value.length),targets:[...new Set(targets)],
    timing:enumValue(timing,timings,'display'),
    substitution:enumValue(item.substitution??(['none','raw','escaped'][item.substituteRegex]),['none','raw','escaped'],'none'),
    minDepth:bounded(item.minDepth,null,0,500),maxDepth:bounded(item.maxDepth,null,0,500),
    enabled:item.enabled!==false&&item.disabled!==true&&!issue,issue
  };
}

function entriesOf(kind,raw) {
  if (kind==='regexGroups'&&Array.isArray(raw)) return raw;
  if (kind==='regexGroups'&&(raw.findRegex||raw.pattern)) return [raw];
  const entries=raw.entries??raw.prompts??raw.regexes??raw.scripts??raw.data?.entries;
  if (Array.isArray(entries)) return entries;
  if (entries&&typeof entries==='object') return Object.values(entries);
  throw new Error('该 JSON 中没有可识别的条目');
}

export function importRoleResource(kind,raw,filename) {
  if (!roleKinds.includes(kind)||!raw||typeof raw!=='object') throw new Error('请选择有效的 JSON 配置');
  const items=entriesOf(kind,raw);
  if (items.length>3000) throw new Error('配置条目太多（上限 3000）');
  const name=str(raw.name??raw.data?.name).trim()||str(filename).replace(/\.json$/iu,'')||'未命名';
  const resource={id:makeId(),name,entries:[]};
  if (kind==='presets') {
    const orderList=Array.isArray(raw.prompt_order)?raw.prompt_order:[];
    const ordered=orderList.find(item=>item.character_id===100001)?.order ??
      [...orderList].sort((a,b)=>(b.order?.length??0)-(a.order?.length??0))[0]?.order;
    const entries=items.map(item=>normalPresetEntry(item));
    if (Array.isArray(ordered)) {
      const byId=new Map(entries.map(entry=>[entry.identifier,entry]));
      for (const info of ordered) {
        const entry=byId.get(info.identifier)??(Object.hasOwn(markerLabels,info.identifier)?normalPresetEntry({
          identifier:info.identifier,name:markerLabels[info.identifier],type:'marker'
        }):undefined);
        if (!entry) continue;
        resource.entries.push({...entry,active:true,enabled:info.enabled??entry.enabled});
        byId.delete(info.identifier);
      }
      resource.entries.push(...[...byId.values()].map(entry=>({...entry,active:false})));
    } else resource.entries=entries;
    resource.basic=basicTemplates(raw);
    resource.generation=replyParameters(raw);
  } else resource.entries=items.map(item=>kind==='lorebooks'?normalLoreEntry(item):normalRegexEntry(item));
  return resource;
}

function basicTemplates(raw) {
  const native=raw.basicPrompts??raw.basic??{};
  return {
    persona:str(native.persona??raw.persona_description_format)||'{{persona}}',
    description:str(native.description??raw.character_description_format)||'{{description}}',
    personality:str(native.personality??raw.personality_format)||'{{personality}}',
    scenario:str(native.scenario??raw.scenario_format)||'{{scenario}}',
    lorebook:str(native.lorebook??raw.wi_format)||'{0}',
    exampleMessageStart:str(native.exampleMessageStart??raw.new_example_chat_prompt),
    chatStart:str(native.chatStart??raw.new_chat_prompt)
  };
}

function replyParameters(raw) {
  const values=raw.generation??{};
  const optional=(value,min,max)=>value===null||value===''||value===undefined||!Number.isFinite(Number(value))?null:
    Math.max(min,Math.min(max,Number(value)));
  return {
    maxTokens:bounded(values.maxTokens??raw.openai_max_tokens??raw.max_tokens,2200,64,32768),
    temperature:optional(values.temperature??raw.temperature,0,2),
    topP:optional(values.topP??raw.top_p,0.01,1)
  };
}

export function normalizeRoleResource(kind,input) {
  if (!roleKinds.includes(kind)||!str(input?.name).trim()||!Array.isArray(input.entries)) throw new Error('请填写配置名称和条目');
  if (input.entries.length>3000) throw new Error('配置条目太多（上限 3000）');
  const result={id:input.id?String(input.id):makeId(),name:input.name.trim(),entries:input.entries.map(item=>{
    if (kind==='presets') return normalPresetEntry(item,true);
    if (kind==='lorebooks') return normalLoreEntry(item,true);
    return normalRegexEntry(item,true);
  })};
  if (kind==='presets') {result.basic=basicTemplates(input);result.generation=replyParameters(input);}
  return result;
}
