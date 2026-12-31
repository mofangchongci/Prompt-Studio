export const providers={
  deepseek:{label:'DeepSeek',protocol:'openai',endpoint:'https://api.deepseek.com',model:'deepseek-flash',vision:'deepseek-flash',keyUrl:'https://platform.deepseek.com/api_keys',docs:'https://api-docs.deepseek.com/',guide:'登录 DeepSeek 开放平台，在 API Keys 页面创建密钥。确认账户余额及可用模型，复制密钥到工作台。'},
  openai:{label:'OpenAI',protocol:'openai',endpoint:'https://api.openai.com/v1',model:'gpt-5.4-mini',vision:'gpt-5.4-mini',keyUrl:'https://platform.openai.com/api-keys',docs:'https://developers.openai.com/api/docs/models',guide:'登录 OpenAI API 平台，选择项目并创建 API Key。按平台要求配置计费，使用项目有权调用的模型 ID。'},
  gemini:{label:'Google Gemini',protocol:'openai',endpoint:'https://generativelanguage.googleapis.com/v1beta/openai',model:'gemini-helium',vision:'gemini-helium',keyUrl:'https://aistudio.google.com/apikey',docs:'https://ai.google.dev/gemini-api/docs/openai',guide:'进入 Google AI Studio 创建 Gemini API Key，选择项目和可用模型。这里采用官方 OpenAI 兼容接口，模型名称可在控制台核对。'},
  claude:{label:'Anthropic Claude',protocol:'anthropic',endpoint:'https://api.anthropic.com/v1',model:'claude-sonnet-5-5',vision:'claude-sonnet-5-5',keyUrl:'https://platform.claude.com/keys/api-keys',docs:'https://platform.claude.com/docs/en/get-api-key',guide:'登录 Claude Console，在所属工作区创建 Developer API Key。确认计费及模型权限，填入 Messages API 支持的模型 ID。'},
  qwen:{label:'通义千问 · 阿里云百炼',protocol:'openai',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus',vision:'qwen-vl-plus',keyUrl:'https://bailian.console.aliyun.com/',docs:'https://help.aliyun.com/en/model-studio/get-api-key',guide:'登录百炼，开通模型服务并在对应地域创建 API Key。这里预填中国内地兼容地址；其他地域需要使用其配套地址和模型。识图请选择支持视觉输入的模型。'},
  siliconflow:{label:'硅基流动 SiliconFlow',protocol:'openai',endpoint:'https://api.siliconflow.cn/v1',model:'',vision:'',keyUrl:'https://cloud.siliconflow.cn/account/ak',docs:'https://docs.siliconflow.cn/docs/userguide/quickstart',guide:'登录硅基流动，在 API 密钥页面创建密钥，从模型广场复制完整模型 ID。识图需选择视觉语言模型。不同模型的额度与兼容性以平台为准。'},
  ollama:{label:'Ollama · 本地模型',protocol:'openai',endpoint:'http://127.0.0.1:11434/v1',model:'',vision:'',allowNoKey:true,keyUrl:'https://ollama.com/download',docs:'https://docs.ollama.com/api/openai-chat-completions',guide:'安装并启动 Ollama，再下载适合电脑配置的模型。填入本地模型的完整名称，本机默认接口无需密钥。识图需要已经下载的视觉模型。'},
  custom:{label:'自定义 / 其他兼容服务',protocol:'openai',endpoint:'',model:'',vision:'',allowNoKey:true,docs:'https://developers.openai.com/api/reference/resources/chat',guide:'从服务商控制台获取 API 地址、模型 ID 与密钥。选择 OpenAI 兼容 Chat Completions 或 Anthropic Messages 协议；无鉴权的本地服务可留空密钥。'}
};

export const providerOptions=Object.entries(providers).map(([id,provider])=>[id,provider.label]);
export const protocolOptions=[['openai','OpenAI 兼容 · Chat Completions'],['anthropic','Anthropic · Messages']];
export const guideUrls=[...new Set(Object.values(providers).flatMap(p=>[p.keyUrl,p.docs]).filter(Boolean)),'https://docs.comfy.org/installation/comfyui_portable_windows','https://github.com/Comfy-Org/ComfyUI/releases/latest','https://docs.comfy.org/','https://huggingface.co/circlestone-labs/Anima','https://7-zip.org/'];

export function providerOf(id='deepseek') {return providers[id]??providers.custom;}

// Only compatible wire formats are used; provider names select defaults and authentication behavior.
export function normalizeProvider(id,protocol,endpoint,model) {
  if (!Object.hasOwn(providers,id)) throw new Error('请选择有效的 AI 服务商');
  if (!['openai','anthropic'].includes(protocol)) throw new Error('请选择有效的 API 协议');
  const url=new URL(endpoint);
  if (!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash) throw new Error('请输入有效的 API 地址');
  const base=url.href.replace(/\/$/u,'').replace(/\/(?:chat\/completions|messages)$/u,'');
  const name=String(model??'').trim();
  if (!name) throw new Error('请输入服务商提供的模型 ID');
  return {provider:id,protocol,endpoint:base,model:name};
}
