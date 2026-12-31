import {applyReasoning} from './public/reasoning.mjs';
import {baseUrl} from './comfy.mjs';
import {providerOf} from './public/providers.mjs';

function claudeContent(content) {
  if (typeof content==='string') return [{type:'text',text:content}];
  return content.map(part=>{
    if (part.type==='text') return {type:'text',text:part.text};
    if (part.type!=='image_url') throw new Error('无法转换此消息类型');
    const url=part.image_url?.url??'';
    const match=url.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([\s\S]+)$/u);
    if (match) return {type:'image',source:{type:'base64',media_type:match[1],data:match[2]}};
    if (/^https:\/\//u.test(url)) return {type:'image',source:{type:'url',url}};
    throw new Error('Claude 图片输入格式无效');
  });
}

export function apiRequest(config,messages,structured,maxTokens,generation={}) {
  const provider=config.provider??'deepseek';
  const protocol=config.protocol??providerOf(provider).protocol;
  const endpoint=baseUrl(config.deepseek);
  if (protocol==='anthropic') {
    const system=[],chat=[];
    for (const item of messages) {
      if (item.role==='system'&&!chat.length) {system.push(String(item.content));continue;}
      const role=item.role==='assistant'?'assistant':'user';
      const content=item.role==='system'?[{type:'text',text:'[后续系统指令]\n'+item.content}]:claudeContent(item.content);
      if (!content.length) continue;
      if (chat.at(-1)?.role===role) chat.at(-1).content.push(...content);
      else chat.push({role,content});
    }
    if (chat[0]?.role==='assistant') chat.unshift({role:'user',content:[{type:'text',text:'继续当前对话。'}]});
    if (structured) system.push('Return exactly one valid JSON object.');
    const data={model:config.aiModel,max_tokens:maxTokens,messages:chat,system:system.join('\n\n')};
    if (generation.temperature!=null) data.temperature=Math.min(1,generation.temperature);
    // Anthropic accepts temperature or top_p for models that support sampling controls.
    else if (generation.topP!=null) data.top_p=generation.topP;
    applyReasoning(config,data,protocol);
    return {url:endpoint+'/messages',data,headers:{'anthropic-version':'2023-06-01',...(config.key?{'x-api-key':config.key}:{})},protocol};
  }
  const openAI=provider==='openai'||(provider==='custom'&&/^(?:gpt-[56]|o[134])/i.test(config.aiModel));
  const reasoning=openAI&&/^(?:gpt-5|gpt-6|o[1-9])/iu.test(config.aiModel);
  const data={model:config.aiModel,messages,[openAI?'max_completion_tokens':'max_tokens']:maxTokens};
  if (!reasoning&&generation.temperature!=null) data.temperature=generation.temperature;
  if (!reasoning&&generation.topP!=null) data.top_p=generation.topP;
  if (structured) data.response_format={type:'json_object'};
  applyReasoning(config,data,protocol);
  return {url:endpoint+'/chat/completions',data,headers:config.key?{Authorization:'Bearer '+config.key}:{},protocol:'openai'};
}

export function apiResponse(result,protocol) {
  if (protocol==='anthropic') return {text:(result.content??[]).filter(part=>part.type==='text').map(part=>part.text).join('\n'),reasoning:(result.content??[]).filter(part=>part.type==='thinking').map(part=>part.thinking).join('\n'),truncated:result.stop_reason==='max_tokens'};
  const choice=result.choices?.[0];
  const content=choice?.message?.content;
  return {text:Array.isArray(content)?content.filter(part=>part.type==='text').map(part=>part.text).join('\n'):content,reasoning:choice?.message?.reasoning_content??choice?.message?.reasoning,truncated:choice?.finish_reason==='length'};
}
