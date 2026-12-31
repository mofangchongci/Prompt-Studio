// Same capability table for the composer, session validation and request adapter.
export const effortLabels={auto:'跟随模型默认',none:'关闭',on:'开启',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最高'};
export const effortSlot=c=>JSON.stringify([c.provider,c.protocol,c.deepseek,c.aiModel]);
const basic=['low','medium','high'];
export function reasoningOptions(c) {
  const provider=c.provider??'deepseek';
  const model=String(c.aiModel??'').trim().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/,'');
  const caps=(type,...levels)=>({type,levels:['auto',...levels],initial:type==='deepseek'?'none':'auto'});
  const unknown=caps('unknown');
  const compatible=provider==='custom';
  if ((provider==='deepseek'||compatible)&&/^deepseek-(?:flash|v4-flash(?:-vision-exp)?|v4-pro)$/.test(model)) return caps('deepseek','none','low','high','max');
  if (c.protocol==='anthropic'||provider==='claude') {
    if (provider!=='claude'&&!compatible) return unknown;
    const id=model.replace(/-\d{8}$/,'').replaceAll('.','-');
    if (/^claude-(?:opus|sonnet)-4-6$/.test(id)) return caps('adaptive','none',...basic,'max');
    if (/^claude-(?:opus-4-[78]|(?:opus|sonnet|fable)-5(?:-[125])?)$/.test(id)) return caps('adaptive',...basic,'xhigh','max');
    if (/^claude-(?:(?:sonnet|opus|haiku)-4(?:-[15])?|3-7-sonnet)$/.test(id)) return caps('budget','none','on');
    return unknown;
  }
  if (provider==='openai'||compatible) {
    if (/^gpt-6\.3-astra$/.test(model)) return caps('effort',...basic,'xhigh','max');
    if (/^gpt-5\.(?:2|4|5)(?:-mini|-nano)?$/.test(model)) return caps('effort','none',...basic,'xhigh');
    if (model==='gpt-5.1') return caps('effort','none',...basic);
    if (/^gpt-5(?:-mini|-nano)?$/.test(model)) return caps('effort','minimal',...basic);
    if (/^(?:o1|o3|o3-mini|o4-mini)$/.test(model)) return caps('effort',...basic);
  }
  if (provider==='gemini'||compatible) {
    if (/^gemini-2\.5-flash(?:-lite)?$/.test(model)) return caps('effort','none',...basic);
    if (/^gemini-2\.5-pro$/.test(model)) return caps('effort',...basic);
    if (/^gemini-3(?:\.1)?-flash(?:-lite)?(?:-preview)?$/.test(model)) return caps('effort','minimal',...basic);
    if (/^gemini-3\.1-pro(?:-preview)?$/.test(model)) return caps('effort',...basic);
    if (/^gemini-3-pro(?:-preview)?$/.test(model)) return caps('effort','low','high');
    if (model==='gemini-helium') return caps('effort','minimal',...basic,'xhigh');
    if (/^gemini-4-(neon|hydrogen)$/.test(model)) return caps('effort',...basic,'xhigh');
  }
  if ((provider==='qwen'||compatible)&&/^qwen-(plus|flash|turbo)(-latest)?$/.test(model)) return caps('toggle','none','on');
  if (provider==='siliconflow') {
    if (['pro/deepseek-ai/deepseek-v4','deepseek-ai/deepseek-v4-flash','pro/zai-org/glm-5.2'].includes(model)) return caps('silicon','none','high','max');
    if (/^(?:pro\/)?qwen\/qwen3-(?:8b|14b|32b|30b-a3b|235b-a22b)$/.test(model)) return caps('toggle','none','on');
  }
  if (provider==='ollama'&&/^gpt-oss(:|$)/.test(model)) return caps('effort',...basic);
  return unknown;
}

export function selectedEffort(session,c) {
  const {levels,initial}=reasoningOptions(c);
  const saved=session.reasoningByModel?.[effortSlot(c)];
  return levels.includes(saved)?saved:initial;
}

export function applyReasoning(c,data,protocol) {
  const {type,levels,initial}=reasoningOptions(c);
  const level=c.reasoningLevel??initial;
  if (type==='unknown'||!levels.includes(level)) return;
  const enabled=level!=='none';
  if (type==='adaptive'||(enabled&&type!=='toggle'&&level!=='auto')) {
    delete data.temperature;
    delete data.top_p;
  }
  if (level==='auto') return;
  const anthropic=protocol==='anthropic';
  if (type==='deepseek') data.thinking={type:enabled?'enabled':'disabled'};
  if (type==='toggle'||type==='silicon') data.enable_thinking=enabled;
  if (type==='adaptive') data.thinking={type:enabled?'adaptive':'disabled'};
  if (type==='budget') data.thinking=enabled?{type:'enabled',budget_tokens:4096}:{type:'disabled'};
  if (type==='effort'||(enabled&&['deepseek','adaptive','silicon'].includes(type))) {
    if (anthropic) data.output_config={effort:level};
    else data.reasoning_effort=level;
  }
  if (!enabled) return;
  // Reserve space for reasoning so small role and scene replies still have room.
  const field='max_completion_tokens' in data?'max_completion_tokens':'max_tokens';
  const extra={minimal:1024,low:2048,medium:4096,on:4096,high:8192,xhigh:12288,max:16384}[level];
  data[field]+=extra;
}

export function taskConnection(state,s,task,source=state.connection){
 const b=s.book??{},key=task??({role:'reply',story:'story',single:'art'}[s.mode]);
 const p=Object.hasOwn(state.apiProfiles.text,b[key+'Api'])?state.apiProfiles.text[b[key+'Api']]:null;
 const c=p?{...source,provider:p.provider,protocol:p.protocol,deepseek:p.endpoint,aiModel:p.model}:{...source};
 if(b[key+'Model']?.trim())c.aiModel=b[key+'Model'].trim();
 if(effortSlot(c)!==effortSlot(source))c.reasoningLevel=selectedEffort(s,c);
 return c;
}
