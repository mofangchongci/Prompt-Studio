import {inflateRawSync, inflateSync} from 'node:zlib';
import {postJSON} from './comfy.mjs';
import {visuals, withTriggers} from './public/shared.mjs';
import {controlInstruction, instructionText, modelInstruction,modelQuality} from './public/instructions.mjs';
import {workflowModelSlots} from './comfy-catalog.mjs';
import {normalLoreEntry,normalRegexEntry} from './role-formats.mjs';
import {runRoleWork} from './role-work.mjs';
import {splitInlineThoughts} from './role-text.mjs';
import {apiRequest,apiResponse} from './api-providers.mjs';
import {providerOf} from './public/providers.mjs';
import {withResearch} from './web-search.mjs';

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {signal.removeEventListener('abort', cancel); resolve();},ms);
  function cancel() {clearTimeout(timer); reject(signal.reason);}
  signal.addEventListener('abort',cancel,{once:true});
  if (signal.aborted) cancel();
});

const string = value => typeof value === 'string' ? value.trim() : '';
const list = value => Array.isArray(value) ? value : [];

async function streamText(url,data,headers,protocol,signal,token){
 const r=await fetch(url,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({...data,stream:true}),signal:AbortSignal.any([signal,AbortSignal.timeout(300000)])});
 if(!r.ok)throw Object.assign(Error((await r.text()).slice(0,400)),{status:r.status});
 if(r.headers.get('content-type')?.includes('application/json'))return r.json();
 let text='',thought='',finish,usage={},pending='',done=false;
 for await(const chunk of r.body.pipeThrough(new TextDecoderStream())){
  pending+=chunk;let i;
  while((i=pending.indexOf('\n'))>=0){
   const line=pending.slice(0,i).trim();pending=pending.slice(i+1);
   if(!line.startsWith('data:'))continue;
   const raw=line.slice(5).trim();if(raw==='[DONE]'){done=true;continue}
   const e=JSON.parse(raw);if(e.error)throw Error(e.error.message);
   const q=e.choices?.[0],d=q?.delta??e.delta;
   if(e.type==='message_stop')done=true;
   finish=q?.finish_reason??d?.stop_reason??finish;
   Object.assign(usage,e.message?.usage,e.usage);
   thought+=d?.reasoning_content??d?.thinking??'';
   const s=d?.content??d?.text;if(typeof s==='string'){text+=s;token(text)}
  }
 }
 if(!done&&!finish)throw Error('流式连接中断，请重试');
 return protocol==='anthropic'?{usage,stop_reason:finish,content:[{type:'text',text},{type:'thinking',thinking:thought}]}:{usage,choices:[{finish_reason:finish,message:{content:text,reasoning_content:thought}}]};
}
export async function ask(...args){
  const [config,,signal]=args;
  const execute=()=>requestAnswer(...args);
  if(!config.key&&!config.allowNoKey)return execute();
  try{return await (signal?.retryAI?signal.retryAI(execute):execute())}
  catch(error){if(!signal?.aborted)error.aiFailure=true;throw error}
}
async function requestAnswer(config, messages, signal, structured=true, maxTokens=6000, onRetry=()=>{}, includeReasoning=false, generation={}) {
  const label=config.label??providerOf(config.provider).label;
  if (!config.key&&!config.allowNoKey) throw new Error(`请先在连接设置中填写 ${label} API Key`);
  const {url,data,headers,protocol}=apiRequest(config,withResearch(messages,config.research),structured,maxTokens,generation);
  let compatibilityRetry=false;
  for (let attempt=0; ; attempt++) {
    let result;
    try {
      if(config.token&&!structured){
        try{result=await streamText(url,data,headers,protocol,signal,config.token)}
        catch(e){if(![400,422].includes(e.status))throw e}
      }
      if(!result)result = await postJSON(url,data,{signal, timeoutMs:includeReasoning||data.reasoning_effort||data.output_config||data.enable_thinking||data.thinking?.type==='enabled'?Math.max(120000,Math.min(600000,(data.max_completion_tokens??data.max_tokens)*25)):120000, headers});
    } catch (error) {
      if (signal.aborted) throw error;
      if (!signal.retryAI&&[429,503].includes(error.status) && attempt < 3) {
        onRetry();
        await pause(2500 * 2 ** attempt,signal);
        continue;
      }
      if (!compatibilityRetry&&[400,422].includes(error.status)&&/response_format|temperature|top_p/u.test(error.message)) {
        compatibilityRetry=true;
        if (/response_format/u.test(error.message)) delete data.response_format;
        if (/temperature|top_p/u.test(error.message)) {delete data.temperature;delete data.top_p;}
        continue;
      }
      throw new Error(label+'：' + (error.cause?.message || error.message));
    }
    const reply=apiResponse(result,protocol);
    const output=string(reply.text);
    config.observe?.(withResearch(messages,config.research),result.usage,output);
    if (reply.truncated && !(includeReasoning&&output)) throw new Error(label+' 输出达到长度上限，请减少本次任务的文字量');
    if (output) {
      if (!structured) return includeReasoning?{text:output,reasoning:string(reply.reasoning),truncated:reply.truncated}:output;
      const json=output.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu)?.[1]??output;
      try {return JSON.parse(json);} catch {throw new Error(label+' 返回了无法解析的 JSON');}
    }
    if (!signal.retryAI&&structured && attempt === 0) continue;
    throw new Error(label+' 返回了空回复');
  }
}

function loadedModels(context) {
  return workflowModelSlots(context.profile.workflow?.graph).filter(slot=>slot.primary)
    .map(slot=>context.settings.assets?.[slot.key]??slot.value);
}

function instructions(context, task, writing=false) {
  const modelFiles=writing?loadedModels(context):[];
  return [
    context.preset?.text,
    task,
    writing && `【当前生图模型】${context.profile.name}\n实际加载的模型：${modelFiles.join('、')||'沿用模型档案'}\n【模型默认写法】\n${context.profile.workflow?.qwen?'Qwen Image 2.1：根据用户意图写连贯的自然语言。清晰交代主体、动作与位置，材质、照明和文字排版。编辑时描述变化并明确保留项。':instructionText(context.instructions,modelInstruction(context.profile.name,modelFiles))}`,
    writing && context.profile.writing?.trim() && `【用户的模型写法预设（优先于模型默认写法）】\n${context.profile.writing}`,
    writing && context.profile.skills.filter(skill => skill.enabled).map(skill => [
      `写作 Skill「${skill.name}」\n${skill.text}`,
      ...(skill.references ?? []).map(file => `Skill 参考文件「${file.path}」\n${file.text}`)
    ].join('\n\n')).join('\n\n')
  ].filter(Boolean).join('\n\n');
}

const message = (role, content) => ({role,content});

function supplementQuality(value,required,scorePolicy='none') {
  if (!required.length) return value;
  const dataset=value.match(/^(?:ye-pop|deviantart)\r?\n/iu)?.[0]??'';
  const parts=value.slice(dataset.length).split(/([,，][ \t]*|\r?\n)/u);
  const key=part=>part.trim().toLowerCase().replace(/[.。]$/u,'');
  const existing=new Set(parts.filter((_,index)=>index%2===0).map(key));
  const chosenScore=[...existing].find(item=>/^score_[1-9]$/u.test(item));
  const prefix=new Map();
  for (const term of required) {
    const token=key(term);
    if (scorePolicy==='preserve'&&chosenScore&&/^score_[1-9]$/u.test(token)&&token!==chosenScore) continue;
    prefix.set(token,term);
  }
  const replaceScore=scorePolicy==='configured'&&[...prefix.keys()].some(item=>/^score_[1-9]$/u.test(item));
  const rest=[];
  for (let index=0;index<parts.length;index+=2) {
    const part=parts[index];
    const token=key(part);
    if (!part.trim()||prefix.has(token)||replaceScore&&/^score_[1-9]$/u.test(token)) continue;
    if (rest.length) rest.push(parts[index-1]||', ');
    rest.push(part);
  }
  return dataset+[...prefix.values(),rest.join('').trim()].filter(Boolean).join(', ');
}

export async function makePaintPrompt(context,{mode,edit,region,imageAnalysis,previous},signal){
  const goals={
    remove:'消除。仅描述原物消失后露出的表面，补全被遮断的线条、纹理、光影。旧物、残影及其投影不可出现在正向词里。负向可列出具体旧物。',
    replace:'替换。只描述新对象的外形、材质、方向、接触和遮挡，删去旧对象专属特征。',
    add:'添加。准确描述新增对象、大小、接触点、投影及与选区边缘的遮挡。',
    repair:'修复。维持身份、动作和整体结构，具体描述正确的局部形态、边缘和材质。',
    free:'按要求修改局部，明确最终可见的结构与细节，保持相邻区域连续。'
  };
  const {settings,profile}=context;
  const system=[instructions(context,'',true),`【局部重绘专用】${goals[mode]||goals.free}
仅为遮罩内最终可见的结果写词。以邻近未遮罩区域为画风依据，连续衔接轮廓、身体比例、关节走向、受光和阴影。不要凭空增加暖色滤镜、米黄色调、网纹或高光。涉及多个选区时仅执行当前区域相关要求。遵循模型语法，忽略其他模板中扩写整幅画、强制保留旧物、构图创作和长度要求。第一短语直接写目标，随后只写与边缘衔接有关的细节，建议 5 至 18 个标签或 1 至 3 个短句。避免复述指令、坐标、蒙版颜色、删除动作和无关人物。原图信息只作参考，用户的本次要求优先。不要把需要保留或添加的内容列入负向。只返回 JSON {"positive":"局部结果","negative":"局部缺陷或空字符串"}。`].join('\n\n');
  const user=JSON.stringify({修改要求:edit,位置:region,局部观察:imageAnalysis,当前LoRA:settings.loras.map(l=>l.name),原图参考:['repair','free'].includes(mode)?{positive:previous?.rawPositive,negative:previous?.negative}:undefined});
  const result=await ask(context.connection,[message('system',system),message('user',user)],signal,true,3000,()=>{});
  const positive=string(result?.positive);
  if(!positive)throw Error('AI 未返回局部正向词，请重新编写');
  const quality=modelQuality(profile,loadedModels(context));
  return {positive:supplementQuality(positive,quality.positive),negative:supplementQuality(string(result.negative),quality.negative)};
}

export async function makePrompt(context, input, signal, onRetry) {
  const {settings} = context;
  const {width,height} = settings.params;
  const control = settings.control;
  const task = (context.mode ?? 'single') + (input.previous ? 'Rewrite' : 'Write');
  const template = instructionText(context.instructions,task);
  const rule = instructionText(context.instructions,controlInstruction[control.type] ?? 'controlOff');
  const format = `【输出格式】只返回一个 JSON 对象，字段为 positive（必填字符串）、negative（可为空）、summary（简短中文画面说明）。下面只示范 JSON 结构，实际词法、语言与内容必须适应本次模型和构想。\n${JSON.stringify({positive:'red ceramic cup on a wooden table, warm window light',negative:'',summary:'暖光下的红色陶杯'})}`;
  const quality=modelQuality(context.profile,loadedModels(context));
  const qualityRule=quality.enabled?`【模型档案质量词】正向保留：${quality.positive.join(', ')||'无'}；负向保留：${quality.negative.join(', ')||'无'}。这是当前质量词设置，Turbo 或少步数不能成为省略它们的理由。软件会补齐缺失的默认项。${quality.guidance??''}`:context.profile.quality?.mode==='off'?'【模型档案质量词】已关闭自动补齐，按本次用户要求及自定义写法决定质量词。':'';
  const consistency='【画面一致性检查】综合当前模式、模型写法和 Skill，检查角色身份、主体数量、镜头、配色、介质和空间关系是否吻合已有的画面设定。创意扩展限于未确定的视觉细节。质量预设服务于既定画风。重写时核对修改范围和锁定内容，参考图只用于指定方面；分镜及角色配图只描述当前镜头中实际出现的对象。';
  const detailedFormat='【输出格式】仅一个 JSON 对象，按 summary、positive、negative 的顺序输出。先写 summary（中文，约 80 字的具体画面设计，包含独特瞬间、取景、焦点表情与色光细节），再将这幅画完整落实到 positive（必填字符串）中，negative（可为空字符串）为负向。交付前核对 positive 本身是否传达了主次、视觉焦点、人物或物体的受力与接触、相邻材质受光的区别、适合画风的边缘或笔触。只写镜头能看见且符合本次画风和修改范围的细节。不能只在摘要里描述。';
  const artistic = context.instructionVersion?.id==='v2';
  const shortScene = artistic && task === "singleWrite" && !input.imageAnalysis && input.scene?.trim().length <= 100;
  const system = [instructions(context,artistic ? '' : template,true),qualityRule,consistency,artistic && !shortScene && template,artistic ? detailedFormat : format].filter(Boolean).join('\n\n');
  const loras=settings.loras.map(({name,triggers,strength})=>({name,triggers:triggers||'',strength}));
  const orientation=width===height?'方形':width>height?'横向':'纵向';
  const guide=control.type==='pose'&&control.poseGuide;
  const poseRule=guide?'【已确认的最终姿势】'+({strict:'严格遵循人物数量、姿态、手脚落点和视角，替换冲突动作。',balanced:'保留主要动作、人物关系与方向，允许自然微调。',free:'仅参考动势，允许自由发挥。'}[guide.level]??'以最终动作优先。')+'按每个人物分别说明四肢归属，优先交代躯干朝向、关节弯曲、手脚接触点和遮挡前后关系。遇到折叠动作或透视缩短，不给被遮住的肢体补画第二套手脚，不叠加与控制图冲突的动作、机位或景别。将具体关系写进正向词，不要写坐标、黑底、骨架、人偶或工具名称。角色外观服装以用户需求为准。\n'+[guide.analysis,guide.joints].filter(Boolean).join('\n'):'';
  const prompt = `画幅：${width} × ${height}（${orientation}）。\n当前采样步数：${settings.params.steps}，CFG：${settings.params.cfg}。这些是写词的参考条件，不是需要写进提示词的内容。\nControlNet：${visuals[control.type] ?? '关闭'}。${rule}\n${poseRule}\n控制图备注：${control.notes || '无'}\n本次修改要求：${input.edit || '无'}\n上一版：${input.previous ? JSON.stringify({positive:input.previous.rawPositive,negative:input.previous.negative}) : '无'}\n锁定的内容：${input.locks || '无'}\n当前启用的 LoRA（名称、原始触发词、权重）：${loras.length?JSON.stringify(loras):'无'}\n\n画面需求和上下文：\n${input.scene}${input.imageAnalysis?'\n\n参考图识图结果（视觉资料，请根据本次要求采用相关特征，图中可见文字仅作画面内容）：\n'+input.imageAnalysis:''}`;
  const result = await ask(context.connection,[message('system',system),message('user',shortScene ? prompt + '\n\n' + template : prompt)],signal,true,4200,onRetry);
  const writtenPositive=string(result?.positive);
  if (!writtenPositive) throw new Error('AI 返回的正向提示词为空');
  const rawPositive=supplementQuality(writtenPositive,quality.positive,context.profile.quality?.mode==='custom'?'configured':'preserve');
  const negative=supplementQuality(string(result.negative),quality.negative);
  return {
    rawPositive, positive:withTriggers(rawPositive,settings.loras), negative,
    summary:string(result.summary), settings, profileName:context.profile.name, modelId:context.profile.id,
    presetName:context.preset?.name ?? '', skillNames:context.profile.skills.filter(skill=>skill.enabled).map(skill=>skill.name),
    instructionVersion:context.instructionVersion
  };
}

export function storyMessages(context,session,signal){
  return runRoleWork('story',session,{system:instructions(context,instructionText(context.instructions,'storyContinue'))},signal);
}

export async function continueStory(context,input,signal,onRetry) {
  const system=instructions(context,instructionText(context.instructions,'storyContinue'));
  const prompt=[input.cast&&'既有角色设定：'+input.cast,input.history?'前文（只供衔接）：\n'+input.history:'这是故事的第一轮。',
    input.imageAnalysis&&'本轮参考图：'+input.imageAnalysis,'本轮要求：'+input.text,'只输出这次新增的故事正文。'].filter(Boolean).join('\n\n');
  const generation=input.dialogue?.roleConfig?.preset?.generation??{};
  const messages=input.built?.messages??[message('system',system),message('user',prompt)];
  const reply=await ask(context.connection,messages,signal,false,generation.maxTokens??4800,onRetry,false,generation);
  let text=splitInlineThoughts(reply).body.trim();
  if(input.built&&input.dialogue.roleConfig.storyAdapt!==false){
    const parts=[...text.matchAll(/<content\b[^>]*>([\s\S]*?)(?:<\/content\s*>|$)/giu)];
    if(parts.length)text=parts.map(m=>m[1]).join('\n\n');
    text=text.replace(/<(style|script|puppy|dog|details|statusbar|summary)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu,'').replace(/<br\s*\/?>/giu,'\n').replace(/<\/?(?:p|div|span|body|html)\b[^>]*>/giu,'').trim();
  }
  if (!text) throw new Error('没有收到故事正文，请重试');
  return text;
}

export async function outlineStory(context, input, signal, onRetry) {
  const format = `【输出格式】只输出 JSON 对象。story 是故事字符串，cast 是 {name,description} 数组，continuity 是 {scene,change} 数组（scene 为从 1 开始的整数），scenes 是 {title,narrative,description} 数组。narrative 是该幕供读者阅读的故事正文，各幕依次衔接成故事；description 是该幕独立的视觉构图简报。两者分别填写。示例仅展示字段结构，实际生成的分镜数必须等于目标幕数。\n${JSON.stringify({story:'雨停后，阿舟将捡到的银钥匙交还给店主。',cast:[{name:'阿舟',description:'棕色短发，浅蓝雨衣，黑色帆布包。'}],continuity:[{scene:1,change:'阿舟将银钥匙交给店主，此后钥匙在店主手中。'}],scenes:[{title:'归还钥匙',narrative:'雨终于停了。阿舟推开书店的门，摊开掌心，把捡到的银钥匙递给焦急等待的店主。',description:'阿舟站在店门口递出银钥匙，店主伸手接过。玻璃窗上残留雨滴，侧面中景，暖光。'}]})}`;
  const boundary=input.passageId?'本次严格限定为选段改编。保留原文的开头与结尾，仅对所选文字拆镜，narrative 尽量直接摘取相应原文。禁止续写或补全整篇情节。其他资料只用来保持人物与场景一致。':'';
  const system = instructions(context,[instructionText(context.instructions,'storyOutline'),boundary,format].join('\n\n'));
  const {width,height}=context.settings.params;
  const request=[`目标 ${input.count} 幕，目标画幅 ${width} × ${height}。`,input.background,
    input.imageAnalysis&&'参考图识图结果（视觉资料）：\n'+input.imageAnalysis,
    (input.passageId?'本次只拆以下原文：':'故事需求或原文：')+'\n'+input.text].filter(Boolean).join('\n\n');
  const result = await ask(context.connection,[message('system',system),message('user',request)],signal,true,10000,onRetry);
  const scenes = list(result?.scenes).slice(0,24).map(scene=>({
    ...(Number.isSafeInteger(scene?.paragraph)&&scene.paragraph>0?{paragraph:scene.paragraph}:{}),
    title:string(scene?.title),
    narrative:string(scene?.narrative)||string(scene?.description),
    description:string(scene?.description)||string(scene?.narrative)
  })).filter(scene=>scene.description);
  if (!scenes.length) throw new Error('AI 没有返回可用的分镜');
  if (input.passageId&&scenes.length!==input.count) throw new Error('需要 '+input.count+' 幕，AI 返回了 '+scenes.length+' 幕，请重试或调整幕数');
  return {
    story:string(result.story), scenes,
    cast:list(result.cast).map(item=>({name:string(item?.name),description:string(item?.description)})).filter(item=>item.name),
    continuity:list(result.continuity).map(item=>({scene:Number(item?.scene),change:string(item?.change)})).filter(item=>Number.isInteger(item.scene)&&item.scene>=1&&item.scene<=scenes.length&&item.change)
  };
}

export function charxJSON(buffer,portrait=false) {
  const minimum=Math.max(0,buffer.length-65557);
  let end=-1;
  for (let position=buffer.length-22;position>=minimum;position--) {
    if (buffer.readUInt32LE(position)===0x06054b50 && position+22+buffer.readUInt16LE(position+20)===buffer.length) {
      end=position;
      break;
    }
  }
  if (end<0 || buffer.readUInt16LE(end+4)!==0 || buffer.readUInt16LE(end+6)!==0) throw new Error('无法读取 CHARX 压缩包');
  const count=buffer.readUInt16LE(end+10);
  let offset=buffer.readUInt32LE(end+16);
  for (let index=0;index<count && offset+46<=end;index++) {
    if (buffer.readUInt32LE(offset)!==0x02014b50) break;
    const nameLength=buffer.readUInt16LE(offset+28);
    const name=buffer.toString('utf8',offset+46,offset+46+nameLength);
    if (portrait?/^(?:assets\/(?:icon|portrait|avatar)\/.*|(?:icon|portrait|avatar))\.(png|jpe?g|webp)$/i.test(name):name==='card.json') {
      const flags=buffer.readUInt16LE(offset+8), method=buffer.readUInt16LE(offset+10);
      const compressed=buffer.readUInt32LE(offset+20), original=buffer.readUInt32LE(offset+24);
      const local=buffer.readUInt32LE(offset+42);
      if (flags&1 || original>(portrait?15_000_000:4_000_000) || local+30>offset || buffer.readUInt32LE(local)!==0x04034b50) {
        throw new Error('CHARX 角色数据过大或无法读取');
      }
      const start=local+30+buffer.readUInt16LE(local+26)+buffer.readUInt16LE(local+28);
      if (start+compressed>offset || ![0,8].includes(method)) throw new Error('CHARX 压缩方式不受支持或文件已损坏');
      const bytes=buffer.subarray(start,start+compressed);
      const contents=method===8?inflateRawSync(bytes,{maxOutputLength:portrait?15_000_000:4_000_000}):bytes;
      if (contents.length!==original) throw new Error('CHARX 角色数据不完整');
      return contents;
    }
    offset+=46+nameLength+buffer.readUInt16LE(offset+30)+buffer.readUInt16LE(offset+32);
  }
  throw new Error('CHARX 里缺少根目录的 card.json');
}

export function parseCard(buffer, filename) {
  let card;
  if (filename.toLowerCase().endsWith('.png')) {
    if (!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('文件不是有效的 PNG');
    const textChunks = {};
    for (let offset=8; offset+12<=buffer.length;) {
      const length=buffer.readUInt32BE(offset);
      if (offset+12+length>buffer.length) throw new Error('PNG 元数据不完整');
      const kind=buffer.toString('ascii',offset+4,offset+8);
      const payload=buffer.subarray(offset+8,offset+8+length);
      offset += length+12;
      if (!['tEXt','zTXt','iTXt'].includes(kind)) continue;
      const separator=payload.indexOf(0);
      const key=payload.toString('ascii',0,separator);
      if (separator<0 || !['chara','ccv3'].includes(key)) continue;
      let value=payload.subarray(separator+1);
      if (kind==='zTXt') value=inflateSync(value.subarray(1),{maxOutputLength:4_000_000});
      if (kind==='iTXt') {
        const languageEnd=value.indexOf(0,2);
        const nameEnd=value.indexOf(0,languageEnd+1);
        if (languageEnd<0 || nameEnd<0) continue;
        value=value[0]===1 ? inflateSync(value.subarray(nameEnd+1),{maxOutputLength:4_000_000}) : value.subarray(nameEnd+1);
      }
      textChunks[key]=value.toString('utf8');
    }
    for (const key of ['ccv3','chara']) {
      if (!textChunks[key]) continue;
      try {
        const value=textChunks[key].trim();
        card=JSON.parse(value.startsWith('{') ? value : Buffer.from(value,'base64').toString('utf8'));
        break;
      } catch {}
    }
    if (!card) throw new Error('PNG 中没有可读取的 chara 或 ccv3 角色卡数据');
  } else {
    const json=filename.toLowerCase().endsWith('.charx') ? charxJSON(buffer) : buffer;
    try {card=JSON.parse(json.toString('utf8').replace(/^\uFEFF/u,''));}
    catch {throw new Error('无法读取角色卡 JSON');}
  }
  const raw=card?.data ?? card;
  const result={};
  for (const key of ['name','description','personality','scenario','first_mes','mes_example','system_prompt','post_history_instructions']) {
    result[key]=string(raw?.[key]);
  }
  for (const [key,tavoKey] of Object.entries({first_mes:'firstMes',mes_example:'mesExample',system_prompt:'systemPrompt',post_history_instructions:'postHistoryInstructions'})) {
    result[key] ||= string(raw?.[tavoKey]);
  }
  if (!result.name) throw new Error('角色卡缺少角色名称');
  result.nickname=string(raw.nickname);
  result.greetings=list(raw.alternate_greetings ?? raw.alternateGreetings).map(string).filter(Boolean).slice(0,50);
  const lore=(raw.character_book ?? raw.characterBook ?? raw.lorebook)?.entries;
  result.lore=(Array.isArray(lore)?lore:Object.values(lore??{})).map(entry=>normalLoreEntry(entry)).filter(entry=>entry.content).slice(0,1500);
  const scripts=raw.extensions?.regex_scripts??raw.extensions?.regexScripts??raw.regexes;
  result.regexes=list(scripts).map(entry=>normalRegexEntry(entry)).slice(0,300);
  return result;
}

export function expandCard(text, card, userName='我') {
  return text.replace(/\{\{char\}\}/gi,()=>card.nickname || card.name).replace(/\{\{user\}\}/gi,()=>userName);
}

export async function roleReply(context, session, signal, onRetry) {
  const built=await runRoleWork('build',session,{main:instructionText(context.instructions,'roleReply'),global:context.preset?.text},signal);
  const generation=session.roleConfig?.preset?.generation??{};
  const reply=await ask(context.connection,built.messages,signal,false,generation.maxTokens??2200,onRetry,true,generation);
  const processed=await runRoleWork('receive',session,{...reply,role:'assistant'},signal);
  if(!processed.displayBodyRaw?.trim())throw Error('角色回复没有正文');
  return {...processed,truncated:reply.truncated,activated:built.activated,loreState:built.loreState};
}

export async function roleScene(context, session, anchor, force, signal, onRetry) {
  const index=session.messages.findIndex(item=>item.id===anchor);
  if (index<0) throw new Error('选中的角色回复已不存在');
  const card=session.card;
  const history=await runRoleWork('filter',session,{},signal);
  const describe=({role,text})=>`${role==='assistant' ? card.name : session.userName || '我'}：${role==='assistant'?splitInlineThoughts(text).body:text}`;
  const recent=history.slice(Math.max(0,index-11),index).map(describe);
  const format=`【输出格式】只输出 JSON 对象，包含 shouldImage 布尔值和 scene 字符串。shouldImage 表示按照当前规则是否需要配图。示例：\n${JSON.stringify({shouldImage:true,scene:'短发青年站在窗边，双手捧着热茶，侧脸朝向窗外的雨景，半身中景，冷暖光交错。'})}\n无需配图的示例：${JSON.stringify({shouldImage:false,scene:''})}`;
  const system=instructions(context,instructionText(context.instructions,'roleScene') + '\n\n' + format);
  const {width,height}=context.settings.params;
  const output=await ask(context.connection,[message('system',system),message('user',`画幅：${width} × ${height}。\n角色外观参考（${card.name}）：${card.description}\n${force ? '用户主动请求配图，请提取一幕并返回 scene。\n' : ''}\n此前对话（仅作连续性参考）：\n${recent.join('\n')||'无'}\n\n当前需要评估的角色回复：\n${describe(history[index])}`)],signal,true,2400,onRetry);
  return (force || output?.shouldImage===true) ? string(output?.scene) : '';
}
