import assert from 'node:assert/strict';
import http from 'node:http';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {deflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {regionalGraph,composite} from './paint-pipeline.mjs';
import {detectPaint,buildPaint} from './paint.mjs';
import {effective as imageSettings,ratioSize,ratios,scalePatch,sizePatch} from './public/shared.mjs';
import {upscaleGraph,outputSize} from './comfy.mjs';
import {inspectWorkflow, buildWorkflow} from './comfy.mjs';
import {parseCard} from './ai.mjs';
import {defaultInstructions,modelInstruction,modelQuality} from './public/instructions.mjs';
import {artisticInstructions} from './public/instructions-v2.mjs';
import {initializeInstructionVersions,effectiveInstructions} from './instruction-versions.mjs';
import {migrateStory,storyHistory} from './story.mjs';
import {research,withResearch} from './web-search.mjs';
import {comfyProgressEvent, queuePosition} from './comfy-progress.mjs';
import {catalogFileMatch} from './public/catalog-controls.mjs';
import {importRoleResource} from './role-formats.mjs';
import {buildRoleMessages,receivedRoleMessage} from './role-text.mjs';
import {startupDialog,launchPlan} from './desktop/comfy-launch.cjs';
import {reasoningOptions,effortSlot,selectedEffort} from './public/reasoning.mjs';
test('reasoning respects provider, protocol, per-model and per-session preferences',()=>{
  const config=(provider,aiModel)=>({provider,aiModel,deepseek:providers[provider].endpoint||'https://example.invalid/v1',protocol:providers[provider].protocol});
  const req=(c,reasoningLevel)=>apiRequest({...c,reasoningLevel},[{role:'user',content:'hello'}],false,2200,{temperature:0.4}).data;
  const ds=config('deepseek','deepseek-flash'), gpt=config('openai','gpt-5.4-mini');
  const s={reasoningByModel:{[effortSlot(ds)]:'max'}};
  assert.equal(selectedEffort(s,ds),'max');
  assert.equal(selectedEffort({},ds),'none');
  assert.equal(selectedEffort(s,gpt),'auto');
  assert.deepEqual(reasoningOptions(ds).levels,['auto','none','low','high','max']);
  assert.equal(req(ds,'auto').thinking,undefined);
  assert.equal(req(ds,'none').thinking.type,'disabled');
  assert.equal(req(ds,'max').reasoning_effort,'max');
  assert.equal(req(ds,'max').temperature,undefined);
  assert.equal(req(gpt,'xhigh').reasoning_effort,'xhigh');
  assert.equal(req(gpt,'max').reasoning_effort,undefined);
  assert.equal(req(config('openai','gpt-4o'),'high').reasoning_effort,undefined);
  assert.equal(req(config('qwen','qwen-plus'),'on').enable_thinking,true);
  assert.equal(req(config('gemini','gemini-helium'),'none').reasoning_effort,undefined);
  const sf=req(config('siliconflow','deepseek-ai/DeepSeek-V4-Flash'),'max');
  assert.equal(sf.enable_thinking,true);
  assert.equal(sf.reasoning_effort,'max');
  const claude=req(config('claude','claude-sonnet-4-6'),'high');
  assert.equal(claude.thinking.type,'adaptive');
  assert.equal(claude.output_config.effort,'high');
  assert.ok(claude.max_tokens>2200);
  assert.equal(req(config('custom','abc'),'high').reasoning_effort,undefined);
});
import {apiRequest,apiResponse} from './api-providers.mjs';
import {providers,normalizeProvider} from './public/providers.mjs';
import {chooseVariant,releaseAsset,installPortable,validPortable} from './desktop/comfy-install.cjs';
import {providerFields} from './public/provider-fields.mjs';
import {mountGuide} from './public/guide.mjs';
import {customFile,installModels,cleanTransfers} from './desktop/model-install.cjs';
import {modelRecommendations} from './public/model-downloads.mjs';

test('legacy stories migrate once and keep scene versions and long-form context',()=>{
  const story={mode:'story',messages:[],story:'书架',scenes:[{id:'a',versions:[{id:'b'}]}]};
  migrateStory(story);migrateStory(story);
  assert.equal(story.messages.length,1);
  assert.equal(story.messages[0].id,story.scenes[0].passageId);
  assert.equal(story.scenes[0].versions[0].id,'b');
  story.messages.push({id:'next',role:'assistant',text:'今'.repeat(50000)+'末尾'});
  assert.match(storyHistory(story),/书架[\s\S]*末尾$/);
});

test('native providers use the configured key on official origins only, fallback never carries credentials',async t=>{
  const calls=[];
  let response;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push({url,opts});
    if (url.startsWith('https://www.bing.com/')) return new Response('<rss><item><link>https://example.org/item</link><title>A &amp; B</title><description>Details</description></item></rss>');
    return Response.json(response);
  });
  const link={url:'https://example.org/article',title:'Article'};
  const run=connection=>research('auto',null,'public topic',async t=>t,new AbortController().signal,connection);
  const config=id=>({deepseek:providers[id].endpoint,aiModel:providers[id].model,key:'native-secret'});
  for (const [id,reply] of Object.entries({
    deepseek:{content:[{type:'web_search_tool_result',content:[{...link,snippet:'fact'}]}]},
    claude:{content:[{type:'text',text:'fact',citations:[link]}]},
    openai:{output:[{content:[{text:'fact',annotations:[{...link,type:'url_citation',end_index:4}]}]}]},
    gemini:{candidates:[{groundingMetadata:{groundingChunks:[{web:{uri:link.url}}],groundingSupports:[{groundingChunkIndices:[0],segment:{text:'fact'}}]}}]},
    qwen:{output:{search_info:{search_results:[{...link,snippet:'fact'}]}}}
  })) {
    calls.length=0;response=reply;
    const result=await run(config(id));
    assert.equal(result.provider,id);
    assert.equal(calls.length,1);
    assert.equal(result.sources[0].snippet,'fact');
    assert.ok(JSON.stringify(calls[0].opts.headers).includes('native-secret'));
    assert.ok(!JSON.stringify(result).includes('native-secret'));
    if (id==='deepseek') assert.equal(JSON.parse(calls[0].opts.body).tools[0].type,'deepseek_web_search');
  }
  response={content:[{text:'unsourced text'}]};
  calls.length=0;
  const fallback=await run(config('deepseek'));
  assert.equal(fallback.provider,'bing');
  assert.equal(fallback.sources[0].title,'A & B');
  assert.equal(calls.length,2);
  assert.ok(!JSON.stringify(calls[1]).includes('native-secret'));
  calls.length=0;
  await run({...config('deepseek'),deepseek:'https://api.deepseek.com.example.org'});
  assert.equal(calls.length,1);
  assert.ok(!JSON.stringify(calls).includes('native-secret'));
});

test('search failures are visible, omit unsafe queries and preserve cancellation',async()=>{
  const controller=new AbortController();
  const failed=await research('wiki','','test',async()=>{throw Error('provider failed');},controller.signal);
  assert.ok(failed.warning);
  assert.match(withResearch([{role:'user',content:'story'}],failed)[0].content,/未获得可用/);
  const secret=await research('wiki','','test',async()=> 'sk-1234567890',controller.signal);
  assert.equal(secret.query,'');
  assert.deepEqual(secret.sources,[]);
  controller.abort();
  await assert.rejects(research('wiki','','test',async()=> '书店',controller.signal),{name:'AbortError'});
});

test('instruction editions preserve legacy effective text and provide 22 independently authored V2 entries',()=>{
  const legacy={instructions:{singleWrite:'  exact legacy text\n',modelAnima:'legacy model writing',roleReply:'legacy role style'}};
  const expected={...defaultInstructions,...legacy.instructions};
  initializeInstructionVersions(legacy);
  assert.equal(legacy.activeInstructionVersion,'v1');
  assert.deepEqual(effectiveInstructions(legacy.instructionVersions[0]),expected);
  assert.deepEqual(Object.keys(artisticInstructions).sort(),Object.keys(defaultInstructions).sort());
  assert.ok(Object.keys(defaultInstructions).every(key=>artisticInstructions[key].length>40&&artisticInstructions[key]!==defaultInstructions[key]));
  legacy.instructionVersions[0].overrides.singleWrite='new V1 edit';
  initializeInstructionVersions(legacy);
  assert.equal(legacy.instructionVersions[0].defaults.singleWrite,expected.singleWrite);
  assert.equal(effectiveInstructions(legacy.instructionVersions[0]).singleWrite,'new V1 edit');
  assert.deepEqual(effectiveInstructions(legacy.instructionVersions[1]),artisticInstructions);
  const saved=structuredClone(legacy.instructionVersions[0]);
  for(const version of legacy.instructionVersions.slice(1)){
    assert.deepEqual(Object.keys(version.defaults).sort(),Object.keys(defaultInstructions).sort());
    assert.ok(version.remark);
    for(const text of Object.values(version.defaults))assert.ok(text.length>=40,text);
  }
  for(const key in defaultInstructions)assert.equal(new Set(legacy.instructionVersions.slice(1).map(v=>v.defaults[key])).size,legacy.instructionVersions.length-1);
  legacy.instructionVersions[2].overrides.singleWrite='personal';
  initializeInstructionVersions(legacy);
  assert.deepEqual(legacy.instructionVersions[0],saved);
  assert.equal(legacy.instructionVersions.length,4);
  assert.equal(effectiveInstructions(legacy.instructionVersions[2]).singleWrite,'personal');
});
test('model center installs checked weights into chosen categories, resumes and retains existing weights',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'studio-model-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const header=Buffer.from(JSON.stringify({tensor:{dtype:'F32',shape:[1],data_offsets:[0,4]}}));
  const size=Buffer.alloc(8);size.writeBigUInt64LE(BigInt(header.length));
  const bytes=Buffer.concat([size,header,Buffer.alloc(4)]);
  assert.equal(modelRecommendations[0].files.length,3);
  const file=customFile('https://huggingface.co/user/model/blob/main/tiny.safetensors','vae');
  assert.match(file.url,/\/resolve\//);
  assert.throws(()=>customFile('https://example.org/test.safetensors','vae'));
  assert.throws(()=>customFile('https://civitai.com/api/download/models/42','vae','../evil.safetensors'));
  await mkdir(path.join(root,'vae'));
  const partial=path.join(root,'vae','.test.partial');
  await writeFile(partial,bytes.subarray(0,10));
  const transfers={0:{partial,etag:'"test"'}};
  let requests=0;
  const args={root,files:[file],transfers,signal:new AbortController().signal,publish:()=>{},fetcher:async(_url,request)=>{
    requests++;assert.equal(request.headers.Range,'bytes=10-');
    return new Response(bytes.subarray(10),{status:206,headers:{etag:'"test"','content-range':`bytes 10-${bytes.length-1}/${bytes.length}`,'content-length':String(bytes.length-10)}});
  }};
  assert.equal((await installModels(args))[0].status,'installed');
  assert.deepEqual(await readFile(path.join(root,'vae',file.name)),bytes);
  assert.equal((await installModels(args))[0].status,'existing');
  assert.equal(requests,1);
  const bad={...file,name:'wrong.safetensors'};
  const badTransfers={};
  await assert.rejects(installModels({...args,files:[bad],transfers:badTransfers,fetcher:async()=>new Response('invalid',{headers:{'content-type':'text/html'}})}),/网页/);
  await cleanTransfers(badTransfers);
  assert.deepEqual(await readdir(path.join(root,'vae')),[file.name]);
});

test('offline startup offers a local launch and a postpone option',async()=>{
  let dialogOptions;
  const result=await startupDialog({showMessageBox:async(_window,options)=>{
    dialogOptions=options;return {response:0};
  }},null,true);
  assert.deepEqual(dialogOptions.buttons,['启动 ComfyUI','稍后']);
  assert.equal(result.response,0);
  assert.equal(launchPlan('', 'http://127.0.0.1:8188'),null);
  assert.equal(launchPlan('D:/Example/Studio','https://example.com:8188'),null);
});

test('provider presets and native Claude vision requests use appropriate protocols',()=>{
  const messages=[{role:'system',content:'JSON format'},{role:'user',content:[{type:'text',text:'Describe'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}];
  for (const [id,p] of Object.entries(providers).filter(([,p])=>p.endpoint&&p.protocol==='openai')) {
    const request=apiRequest({provider:id,protocol:p.protocol,deepseek:p.endpoint,aiModel:p.model||'test',key:'mock'},messages,true,512);
    assert.ok(request.url.endsWith('/chat/completions'));
    assert.equal(request.headers.Authorization,'Bearer mock');
    assert.deepEqual(request.data.messages,messages);
  }
  const native=apiRequest({provider:'claude',protocol:'anthropic',deepseek:providers.claude.endpoint,aiModel:'test',key:'mock'},messages,true,512);
  assert.equal(native.url,'https://api.anthropic.com/v1/messages');assert.equal(native.headers['x-api-key'],'mock');
  assert.match(native.data.system,/JSON format/);
  assert.deepEqual(native.data.messages[0].content[1],{type:'image',source:{type:'base64',media_type:'image/png',data:'AAAA'}});
  assert.deepEqual(apiResponse({content:[{type:'thinking',thinking:'思考'},{type:'text',text:'正文'}],stop_reason:'end_turn'},'anthropic'),{text:'正文',reasoning:'思考',truncated:false});
  assert.equal(normalizeProvider('custom','anthropic','https://example.invalid/v1/messages','x').endpoint,'https://example.invalid/v1');
});

test('onboarding exposes provider guides, installation choices and model tutorials',async()=>{
  const h=value=>String(value??''),options=items=>items.map(([key,label])=>`<option value="${key}">${label}</option>`).join('');
  const config={provider:'deepseek',protocol:'openai',deepseek:'https://api.deepseek.com',aiModel:'deepseek-flash',comfy:'http://127.0.0.1:8188'};
  const fields=providerFields({h,options,config});
  for (const provider of Object.values(providers)) assert.ok(fields.includes(provider.label));
  let html='';const modal={querySelectorAll:()=>[],querySelector:()=>null,addEventListener:()=>{}};
  const previous=globalThis.window;globalThis.window={studioDesktop:{onInstallStatus:()=>()=>{},installStatus:async()=>({phase:'idle'})}};
  try {
    mountGuide({h,options,state:()=>({connection:config,vision:{mode:'shared',provider:'deepseek',protocol:'openai',model:'deepseek-flash',endpoint:config.deepseek},profiles:[]}),open:(_,body)=>{html=body;return modal;},action:async()=>({}),toast:()=>{},showSettings:()=>{}});
    assert.match(html,/欢迎使用 Prompt Studio/);
    const go=step=>modal.onclick({target:{closest:selector=>selector==='[data-guide-step]'?{dataset:{guideStep:step}}:null}});
    await go('api');assert.match(html,/获取 API 与连接 AI/);assert.match(html,/保存并测试识图/);
    await go('comfy');assert.match(html,/AI 帮我安装并启动/);assert.match(html,/选择安装目录/);assert.match(html,/官方安装教程/);
    await go('models');assert.match(html,/打开工作流设置/);
    await go('create');assert.match(html,/常见问题/);assert.match(html,/完成引导/);
  } finally {globalThis.window=previous;}
});

test('installer uses an AI-chosen official package, verifies its digest and extracts a tiny simulated portable archive',{skip:process.platform!=='win32'},async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'studio-install-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const fixture=path.join(directory,'fixture'),root=path.join(fixture,'ComfyUI_windows_portable'),parent=path.join(directory,'destination');
  await mkdir(path.join(root,'ComfyUI'),{recursive:true});await mkdir(path.join(root,'python_embeded'));await mkdir(parent);
  await writeFile(path.join(root,'ComfyUI','main.py'),'# simulated fixture');await writeFile(path.join(root,'python_embeded','python.exe'),'mock executable, never launched');
  const archive=path.join(directory,'mock.7z');
  const pack=spawn('tar.exe',['--format=7zip','-cf',archive,'-C',fixture,'ComfyUI_windows_portable'],{windowsHide:true,stdio:'ignore'});
  assert.equal((await once(pack,'close'))[0],0);
  const bytes=await readFile(archive),digest=createHash('sha256').update(bytes).digest('hex');
  const release={tag_name:'v-test',assets:[{name:'ComfyUI_windows_portable_nvidia.7z',size:bytes.length,digest:'sha256:'+digest,browser_download_url:'https://github.com/Comfy-Org/ComfyUI/releases/download/v-test/ComfyUI_windows_portable_nvidia.7z'}]};
  const hardware={arch:'x64',platform:'win32',gpu:'NVIDIA GeForce RTX 4060',memoryGB:16};
  assert.equal(chooseVariant(hardware,'auto',{variant:'amd'}),'nvidia');
  assert.throws(()=>releaseAsset({...release,assets:[{...release.assets[0],browser_download_url:'https://example.invalid/fake.7z'}]},'nvidia'));
  const phases=[];let aiCalls=0;
  const args={parent,signal:new AbortController().signal,publish:value=>phases.push(value.phase),inspectHardware:async()=>hardware,
    advice:async(phase,details)=>{aiCalls++;assert.equal(phase,'plan');assert.ok(details.variants.includes('nvidia'));return {variant:'nvidia',reason:'mock AI hardware recommendation'};},
    fetcher:async url=>url.startsWith('https://api.github.com/')?new Response(JSON.stringify(release)):new Response(bytes)};
  const install=await installPortable(args);
  assert.equal(aiCalls,1);assert.ok(validPortable(install.root));assert.equal(install.version,'v-test');assert.deepEqual(await readdir(parent),['ComfyUI-Portable']);
  assert.ok(phases.includes('download')&&phases.includes('extract'));
  assert.ok(launchPlan('','http://127.0.0.1:8188',install).executable.endsWith('python.exe'));
  await assert.rejects(installPortable(args),/目标目录已存在/);
  const invalidParent=path.join(directory,'invalid-destination');await mkdir(invalidParent);
  const invalid={...release,assets:[{...release.assets[0],digest:'sha256:'+'0'.repeat(64)}]};
  await assert.rejects(installPortable({...args,parent:invalidParent,fetcher:async url=>url.startsWith('https://api.github.com/')?new Response(JSON.stringify(invalid)):new Response(bytes)}),/SHA-256/);
  assert.deepEqual(await readdir(invalidParent),[]);
});

const png=PNG.sync.write({width:1,height:1,data:Buffer.from([255,255,255,255])});
const graph={
  '1':{class_type:'KSampler',inputs:{seed:1,steps:25,cfg:4,sampler_name:'euler',scheduler:'normal',denoise:1,positive:['2',0],negative:['3',0],latent_image:['4',0]}},
  '2':{class_type:'CLIPTextEncode',inputs:{text:'sample'}},
  '3':{class_type:'CLIPTextEncode',inputs:{text:'sample negative'}},
  '4':{class_type:'EmptyLatentImage',inputs:{width:832,height:1216,batch_size:1}},
  '5':{class_type:'Power Lora Loader (rgthree)',inputs:{lora_1:{on:true,lora:'old.safetensors',strength:1}}},
  '6':{class_type:'SaveImage',inputs:{images:['1',0]}},
  '7':{class_type:'UNETLoader',inputs:{unet_name:'test-a.safetensors'}}
};

test('catalog file selection uses relative paths, and progress stays on the correct image job',()=>{
  const available=['match.safetensors','variants/match.safetensors'];
  assert.equal(catalogFileMatch({path:'D:\\models\\variants\\match.safetensors',relative:'variants\\match.safetensors'},available),available[1]);
  assert.equal(catalogFileMatch({path:'D:\\other\\variants\\match.safetensors'},available),available[1]);
  assert.equal(catalogFileMatch({path:'D:\\models\\absent.safetensors',relative:'absent.safetensors'},available),'');
  assert.deepEqual(queuePosition({queue_pending:[[2,'image'],[1,'before']]},'image'),{phase:'queued',position:2});
  const event={type:'progress',data:{prompt_id:'image',node:1,value:3,max:8}};
  assert.deepEqual(comfyProgressEvent(event,'image','1'),{phase:'sampling',node:'1',value:3,max:8});
  assert.equal(comfyProgressEvent(event,'other-image','1'),undefined);
  assert.deepEqual(comfyProgressEvent({type:'execution_success',data:{prompt_id:'image'}},'image','1'),{phase:'saving'});
});

test('role resources normalize Tavo and SillyTavern entries and assemble them by order, placement and regex timing',()=>{
  const preset=importRoleResource('presets',{
    name:'Prompt order',prompts:[
      {identifier:'main',name:'Main',content:'FIRST {{char}}'},
      {identifier:'later',name:'Later',content:'DEPTH',injection_position:1,injection_depth:0,role:'assistant'},
      {identifier:'disabled',name:'Off',content:'DO_NOT_SEND'}
    ],prompt_order:[{character_id:100001,order:[{identifier:'main',enabled:true},{identifier:'worldInfoBefore',enabled:true},
      {identifier:'charDescription',enabled:true},{identifier:'chatHistory',enabled:true},
      {identifier:'later',enabled:true},{identifier:'disabled',enabled:false}]}],openai_max_tokens:1800
  },'preset.json');
  assert.equal(preset.entries[1].type,'marker');
  assert.equal(preset.generation.maxTokens,1800);
  const world=importRoleResource('lorebooks',{name:'World',entries:{
    0:{comment:'Harbor',key:['dock'],keysecondary:['night'],selective:true,selectiveLogic:0,content:'HARBOR_LORE',position:0},
    1:{comment:'Disabled',constant:true,disable:true,content:'HIDDEN_LORE'},
    2:{name:'Tavo depth',strategy:'constant',content:'IN_CHAT',injectionPosition:'atDepth',injectionDepth:1,injectionRole:'system'}
  }},'world.json');
  const rules=importRoleResource('regexGroups',{name:'Rules',entries:[
    {name:'Send',findRegex:'/port/g',replaceString:'dock',placements:['user'],timing:'send'},
    {scriptName:'Render',findRegex:'/answer/g',replaceString:'<b>reply</b>',placement:[2],markdownOnly:true},
    {name:'Receive',findRegex:'/raw/g',replaceString:'answer',placements:['char'],timing:'receive'}
  ]},'regex.json');
  const session={id:'role',userName:'游客',card:{name:'小雨',description:'CARD_DESC',lore:[]},messages:[{role:'user',text:'port at night'}],
    turn:1,roleConfig:{preset,worldbooks:[world],rules:rules.entries,historyLimit:32}};
  const built=buildRoleMessages(session);
  const ordered=built.messages.map(item=>item.content);
  assert.equal(ordered[0],'FIRST 小雨');
  assert.ok(ordered.indexOf('HARBOR_LORE')<ordered.findIndex(value=>value.includes('CARD_DESC')));
  assert.ok(ordered.includes('dock at night'));
  assert.ok(ordered.indexOf('IN_CHAT')<ordered.indexOf('dock at night'));
  assert.equal(ordered.at(-1),'DEPTH');
  assert.ok(!ordered.some(value=>/DO_NOT_SEND|HIDDEN_LORE/.test(value)));
  assert.deepEqual(built.activated.map(item=>item.name),['Harbor','Tavo depth']);
  assert.deepEqual(receivedRoleMessage(session,{role:'assistant',text:'raw'}),{text:'answer',displayBodyRaw:'answer',displayText:'<b>reply</b>',displayReasoning:undefined});
  const thought=receivedRoleMessage(session,{role:'assistant',text:'<thinking>answer</thinking><content>raw</content>',reasoning:'API reasoning'});
  assert.equal(thought.displayText,'<content><b>reply</b></content>');
  assert.equal(thought.displayReasoning,'API reasoning\n\nanswer');
});

function paintFixture(type='EmptyLatentImage'){
  const g=structuredClone(graph);
  g[1].inputs.model=['5',0];
  g[5].inputs.model=['7',0];
  g[8]={class_type:'VAELoader',inputs:{vae_name:'test.vae'}};
  g[9]={class_type:'VAEDecode',inputs:{samples:['1',0],vae:['8',0]}};
  g[6].inputs.images=['9',0];
  if(type!=='EmptyLatentImage'){
    g[4]={class_type:type,inputs:{mask:['10',1],pixels:['10',0],vae:['8',0]}};
    g[10]={class_type:'LoadImage',inputs:{image:'ignored.png'}};
  }
  return g;
}
test('custom ratios, scoped strength and native / adapted masked graphs',()=>{
  assert.deepEqual(ratioSize(21,9,'width',1792),{width:1792,height:768});
  assert.deepEqual(ratioSize(5,4,'height',1024),{width:1280,height:1024});
  assert.throws(()=>ratioSize(0,1,'width',720));
  const p={loraLibrary:[{id:'l',strength:1,file:'example',params:{steps:8}}],loras:['l']};
  const session={loraWeights:{l:-.4}};
  assert.equal(imageSettings(session,p).loras[0].strength,-.4);
  const cfg=imageSettings(session,p,{loraWeights:{l:1.3}});
  assert.equal(cfg.loras[0].strength,1.3);
  assert.equal(p.loraLibrary[0].strength,1);
  assert.equal(cfg.params.steps,8);
  for(const type of ['EmptyLatentImage','VAEEncodeForInpaint','InpaintModelConditioning']){
    const w=inspectWorkflow(paintFixture(type));
    assert.equal(detectPaint(w).native,type!=='EmptyLatentImage');
    const built=buildPaint(w,{positive:'new'},cfg,'source.png','mask.png');
    const nodes=Object.values(built.graph);
    assert.equal(nodes.filter(n=>n.class_type==='SaveImage').length,1);
    assert.ok(nodes.find(n=>n.class_type==='ImageCompositeMasked'));
    assert.equal(nodes.find(n=>n.class_type==='LoadImageMask').inputs.channel,'red');
    assert.equal(built.graph[5].inputs.lora_1.strength,1.3);
    assert.equal(built.graph[2].inputs.text,'new');
    assert.equal(w.graph[4].class_type,type);
    const cleared=buildPaint(w,{positive:'wood grain',negative:'cup'},{...cfg,paintMode:'remove',loras:[]},'source.png','mask.png');
    const graph=cleared.graph, input=graph[graph[1].inputs.latent_image[0]];
    const blend=Object.values(graph).find(n=>n.class_type==='ImageCompositeMasked');
    assert.equal(graph[input.inputs.mask[0]].class_type,'ThresholdMask');
    assert.equal(graph[blend.inputs.mask[0]].class_type,'LoadImageMask');
    assert.equal(graph[blend.inputs.destination[0]].inputs.image,'source.png');
    assert.equal(graph[2].inputs.text,'wood grain');
    assert.equal(graph[5].inputs.lora_1,undefined);
    if(type==='EmptyLatentImage')assert.equal(input.class_type,'VAEEncodeForInpaint');
  }
});
test('regional repaint uses isolated prompts, hard sampling masks, color matching and pixel-exact protection',async()=>{
  const cfg=imageSettings({}, {loraLibrary:[],loras:[]});
  const width=512,height=256;
  Object.assign(cfg.params,{width,height,steps:21,cfg:3.5,denoise:.55});
  cfg.paintMode='repair';
  const src=new PNG({width,height}),mask=new PNG({width,height});
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const k=4*(y*width+x);
    src.data.set([185,166,159,255],k);
    const v=(x>50&&x<100||x>418&&x<470)&&y>95&&y<142?(y===96?100:255):0;
    mask.data.set([v,v,v,255],k);
  }
  const opts={mode:'repair',size:896,split:true,match:true,clean:true,prompts:[{positive:'red sleeve'},{positive:'blue sleeve'}]};
  const bytes=PNG.sync.write(mask);
  const uploads=[];
  const plan=await regionalGraph(inspectWorkflow(paintFixture()),{positive:'unused'},cfg,'original.png',bytes,async b=>{uploads.push(PNG.sync.read(b));return 'mask'+uploads.length+'.png';},opts);
  assert.equal(plan.outputs.length,2);
  assert.equal(plan.used.steps,21);
  assert.equal(plan.used.cfg,3.5);
  assert.equal(plan.graph.patch0_2.inputs.text,'red sleeve');
  assert.equal(plan.graph.patch1_2.inputs.text,'blue sleeve');
  for(const node of Object.values(plan.graph))for(const v of Object.values(node.inputs)){
    if(Array.isArray(v)&&v.length===2&&typeof v[0]==='string')assert.ok(plan.graph[v[0]]);
  }
  for(const img of uploads)assert.ok(img.data.every(v=>v===0||v===255));
  const patches=plan.outputs.map(({width,height,rw,rh})=>{
    assert.ok(rw%16===0&&rh%16===0&&rw>width);
    const patch=new PNG({width,height});
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const n=(x+y)%2?4:-4;
      patch.data.set([190+n,178+n,149+n,255],4*(y*width+x));
    }
    return PNG.sync.write(patch);
  });
  const run=o=>PNG.sync.read(composite(PNG.sync.write(src),bytes,patches,plan.outputs,o)).data;
  const corrected=run(opts),unfiltered=run({...opts,clean:false,match:false});
  let err=0,raw=0,jitter=0,rawJitter=0;
  for(let k=0;k<src.data.length;k+=4){
    if(!mask.data[k])assert.equal(src.data.readUInt32LE(k),corrected.readUInt32LE(k));
    else if(mask.data[k]===255){
      err+=Math.abs(corrected[k+1]-corrected[k+2]-7);
      raw+=Math.abs(unfiltered[k+1]-unfiltered[k+2]-7);
      if(mask.data[k+4]){
        jitter+=Math.abs(corrected[k]-corrected[k+4]);
        rawJitter+=Math.abs(unfiltered[k]-unfiltered[k+4]);
      }
    }
  }
  assert.ok(err<raw*.5&&jitter<rawJitter*.5);
});

test('ratios stay exact, scale from the base and separate sampling from final output',()=>{
  assert.deepEqual(ratios.map(r=>r[0]),['2:3','3:2','16:9','4:3']);
  for (const [,width,height] of ratios) {
    const p=scalePatch({width,height},1.25);
    assert.equal(p.width*height,p.height*width);
    assert.equal(p.width%8+p.height%8,0);
    assert.equal(scalePatch(p,2).width,width*2);
    assert.equal(scalePatch(p,1).height,height);
  }
  assert.equal(sizePatch({width:1280,height:720,lockAspect:true},'width',1920).height,1080);
  assert.equal(sizePatch({width:1280,height:720,lockAspect:true},'height',1440).width,2560);
  assert.throws(()=>outputSize(8192,8192,4));
  const workflow=inspectWorkflow(graph);
  const settings={params:{width:1280,height:720,outputFactor:1.5},control:{type:'off'},loras:[]};
  const out=buildWorkflow(workflow,{positive:'test'},settings).graph;
  assert.equal(out[4].inputs.width,1280);
  const resize=out[out[6].inputs.images[0]];
  assert.equal(resize.class_type,'ImageScale');
  assert.equal(resize.inputs.width,1920);
  assert.equal(resize.inputs.height,1080);
  for (const model of ['model.pth','']) {
    const g=upscaleGraph('original.png',model,outputSize(832,1248,2));
    assert.equal(g[g[4].inputs.images[0]].inputs.width,1664);
    assert.equal(!!g[3],!!model);
    assert.ok(!Object.values(g).some(n=>n.class_type.includes('Sampler')));
  }
});

test('ControlNet off bypasses the apply node and on maps the uploaded reference and strength',()=>{
  const controlled=structuredClone(graph);
  controlled['7']={class_type:'ControlNetApplyAdvanced',inputs:{positive:['2',0],negative:['3',0],strength:0.75,image:['8',0]}};
  controlled['8']={class_type:'LoadImage',inputs:{image:'old.png'}};
  controlled['1'].inputs.positive=['7',0];
  controlled['1'].inputs.negative=['7',1];
  const workflow=inspectWorkflow(controlled);
  assert.deepEqual(workflow.mapping.positive,{node:'2',input:'text'});
  const prompt={positive:'red umbrella',negative:'blurry'};
  const settings={params:{controlStrength:0.6},control:{type:'off'},loras:[]};
  const off=buildWorkflow(workflow,prompt,settings);
  assert.deepEqual(off.graph['1'].inputs.positive,['2',0]);
  assert.equal(off.graph['7'],undefined);
  const on=buildWorkflow(workflow,prompt,{...settings,control:{type:'pose',reference:'studio/pose.png'}});
  assert.equal(on.graph['8'].inputs.image,'studio/pose.png');
  assert.equal(on.graph['7'].inputs.strength,0.6);
});

test('imports JSON, Tavo fields, embedded ccv3 PNG, and CHARX cards',()=>{
  const card={spec:'chara_card_v3',data:{name:'小雨',description:'短黑发',first_mes:'你好，{{user}}。'}};
  const content=Buffer.from(JSON.stringify(card));
  assert.equal(parseCard(content,'card.json').name,'小雨');
  const payload=Buffer.concat([Buffer.from('ccv3\0'),Buffer.from(content.toString('base64'))]);
  const chunk=Buffer.alloc(payload.length+12);
  chunk.writeUInt32BE(payload.length,0);
  chunk.write('tEXt',4);
  payload.copy(chunk,8);
  const withCard=Buffer.concat([png.subarray(0,8),chunk,png.subarray(8)]);
  assert.equal(parseCard(withCard,'card.png').description,'短黑发');
  const tavo=Buffer.from(JSON.stringify({name:'小雨',firstMes:'你好',alternateGreetings:['晚上好'],systemPrompt:'维持设定'}));
  assert.deepEqual(parseCard(tavo,'tavo.json').greetings,['晚上好']);
  assert.equal(parseCard(tavo,'tavo.json').system_prompt,'维持设定');
  const compressed=deflateRawSync(content);
  const filename=Buffer.from('card.json');
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);
  local.writeUInt16LE(filename.length,26);
  const central=Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50,0);
  central.writeUInt16LE(8,10);
  central.writeUInt32LE(compressed.length,20);
  central.writeUInt32LE(content.length,24);
  central.writeUInt16LE(filename.length,28);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+filename.length,12);
  end.writeUInt32LE(local.length+filename.length+compressed.length,16);
  assert.equal(parseCard(Buffer.concat([local,filename,compressed,central,filename,end]),'card.charx').name,'小雨');
});

async function startedPort(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}

async function waitFor(read,condition) {
  for (let attempt=0;attempt<100;attempt++) {
    const value=await read();
    if (condition(value)) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for the expected state');
}

test('three modes render, preserving task targets, LoRA settings, overrides, and the original render snapshot',async t=>{
  const seen={ai:[],comfy:[],vision:[],claude:[]};
  let releasePending;
  const pendingReply=new Promise(resolve=>{releasePending=resolve;});
  let releaseEdition;
  const pendingEdition=new Promise(resolve=>{releaseEdition=resolve;});
  t.after(()=>{releasePending();releaseEdition();});
  const mock=http.createServer(async (request,response)=>{
    const chunks=[];
    for await (const chunk of request) chunks.push(chunk);
    if (request.url==='/upload/image') {
      response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({subfolder:'Prompt-Studio',name:'original.png'}));
      return;
    }
    const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
    const url=new URL(request.url,'http://127.0.0.1');
    if (url.pathname==='/sam/detect') {
      assert.deepEqual(body.positive_points,[[0,0]]);
      response.writeHead(200,{'Content-Type':'image/png'}).end(png);
      return;
    }
    if (url.pathname==='/view') {
      response.writeHead(200,{'Content-Type':'image/png'}).end(png);
      return;
    }
    let output={};
    if (url.pathname==='/models/loras') output=['turbo.safetensors','styles/test.safetensors'];
    if (url.pathname==='/models/diffusion_models') output=['test-a.safetensors','test-b.safetensors'];
    if (url.pathname==='/object_info/KSampler') {
      output={KSampler:{input:{required:{sampler_name:[['euler','euler_ancestral']],scheduler:[['normal','simple']]}}}};
    }
    if (url.pathname==='/object_info/UNETLoader') {
      output={UNETLoader:{input:{required:{unet_name:[['test-a.safetensors','test-b.safetensors']]}}}};
    }
    if (url.pathname==='/claude/messages') {
      assert.equal(request.headers['x-api-key'],'claude-test-key');
      assert.equal(request.headers['anthropic-version'],'2023-06-01');seen.claude.push(body);
      const vision=body.messages.some(item=>item.content.some(part=>part.type==='image'));
      const content=vision?'CLAUDE_VISION_MOCK':body.system.includes('positive（必填字符串）')?JSON.stringify({positive:'forest, sunlight',negative:'blur',summary:'晨光森林'}):'OK';
      output={content:[{type:'text',text:content}],stop_reason:'end_turn'};
    } else if (['/chat/completions','/vision/chat/completions'].includes(url.pathname)&&body?.messages?.some(item=>Array.isArray(item.content))) {
      assert.equal(request.headers.authorization,url.pathname.startsWith('/vision')?'Bearer vision-test-key':'Bearer test-key');
      seen.vision.push({path:url.pathname,body});
      assert.ok(body.messages.at(-1).content.some(part=>part.type==='image_url'&&part.image_url.url.startsWith('data:image/png;base64,')));
      output={choices:[{message:{content:'VISION_TEST_DETAILS：一位蓝色外套的人站在雨中的车站，左手拿着红伞。'}}]};
    } else if (url.pathname==='/chat/completions') {
      assert.equal(request.headers.authorization,'Bearer test-key');
      seen.ai.push(body);
      if (body.messages.some(item=>item.content.includes('DELETE_WHILE_WRITING'))) await pendingReply;
      if (body.messages.some(item=>item.content.includes('EDITION_SWITCH_WHILE_WRITING'))) await pendingEdition;
      const instruction=body.messages[0].content;
      let reply='她折起红伞走进便利店。';
      if (instruction.includes('公开资料检索词')) reply={query:'便利店'};
      if (body.messages.some(item=>item.content.includes('ROLE_PRESET_TEST'))) reply='<thinking>内部思考测试</thinking><content>她折起红伞走进便利店。</content>';
      if (instruction.includes('story 是故事字符串')) reply={story:'雨夜',cast:[{name:'小雨',description:'短黑发'}],continuity:[{scene:1,change:'带着红伞'}],scenes:[{title:'门口',narrative:'雨落得越来越急，小雨赶到店门口。',description:'小雨站在屋檐下'},{title:'店里',narrative:'她收起红伞，推门走进温暖的便利店。',description:'她走进便利店'}]};
      if (instruction.includes('shouldImage 布尔值')) reply={shouldImage:true,scene:'短黑发的女孩折起红伞'};
      if (instruction.includes('positive（必填字符串）')) reply={positive:'rain, turbo_trigger, red umbrella',negative:'blur',summary:'雨夜红伞'};
      if (instruction.includes('局部重绘专用')) reply={positive:'continuous wood grain',negative:'cup'};
      if (instruction.includes('Windows ComfyUI 安装助手')) reply={variant:'nvidia',reason:'RTX 4060 模拟硬件建议'};
      else if(instruction.includes('ComfyUI 模型安装助手')) reply={folders:['vae'],reason:'模拟模型分类'};
      output={choices:[{message:{content:typeof reply==='string'?reply:JSON.stringify(reply)}}]};
    }
    if (url.pathname==='/prompt') {
      seen.comfy.push(body.prompt);
      output={prompt_id:'image-'+seen.comfy.length};
    }
    if (url.pathname.startsWith('/history/')) {
      const jobId=url.pathname.split('/').at(-1);
      const graph=seen.comfy[Number(jobId.split('-')[1])-1];
      const key=Object.keys(graph??{}).find(k=>k.startsWith('patch')&&graph[k].class_type==='PreviewImage');
      output={[jobId]:{outputs:{[key||'6']:{images:[{filename:jobId+'.png',type:key?'temp':'output'}]}},status:{status_str:'success'}}};
    }
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(output));
  });
  const mockPort=await startedPort(mock);
  t.after(()=>mock.close());
  const findPort=http.createServer();
  const port=await startedPort(findPort);
  await new Promise(resolve=>findPort.close(resolve));
  const directory=await mkdtemp(path.join(tmpdir(),'prompt-studio-check-'));
  const mockSearch=`const native=globalThis.fetch;globalThis.fetch=async(url,opts)=>{
    if (String(url).startsWith('https://zh.wikipedia.org/w/api.php?')) return Response.json({query:{search:[{title:'商店',snippet:'WIKI_MOCK'}]}});
    if (String(url)==='https://api.tavily.com/search'&&opts.headers.Authorization==='Bearer mock-tavily'&&JSON.parse(opts.body).query==='便利店')
      return Response.json({results:[{title:'雨天',url:'https://example.org/rain',content:'RAIN_MOCK'},{url:'file:///test',content:'invalid'}]});
    if (!String(url).startsWith('http://127.0.0.1')) throw Error('unexpected external request');
    return native(url,opts);
  }`;
  const child=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(mockSearch),fileURLToPath(new URL('./server.mjs',import.meta.url))],{
    env:{...process.env,PROMPT_STUDIO_PORT:String(port),PROMPT_STUDIO_DATA:directory,DEEPSEEK_API_KEY:''},
    windowsHide:true,stdio:['ignore','pipe','pipe']
  });
  t.after(async()=>{
    if (child.exitCode===null) {
      const stopped=once(child,'exit');
      child.kill();
      await stopped;
    }
    await rm(directory,{recursive:true});
  });
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server exited before listening');})]);
  const origin='http://127.0.0.1:'+port;
  const read=async()=>await (await fetch(origin+'/api/state')).json();
  async function action(body, expected=200) {
    const response=await fetch(origin+'/api/action',{method:'POST',headers:{'Content-Type':'application/json','X-Prompt-Studio':'1'},body:JSON.stringify(body)});
    const value=await response.json();
    assert.equal(response.status,expected,value.error);
    return value;
  }
  const initial=await read();
  assert.equal(initial.onboarding.done,false);
  assert.equal(initial.activeInstructionVersion,'v1');
  assert.deepEqual(initial.instructionDefaults,defaultInstructions);
  assert.deepEqual(initial.instructionVersions.map(item=>[item.id,item.count]),[['v1',22],['v2',22],['v3',22],['v4',22]]);
  await action({op:'profileDelete',pid:initial.profiles[0].id},400);
  await action({op:'onboarding',done:true});
  assert.equal((await read()).onboarding.done,true);
  const single=initial.sessions[0].id;
  const model=initial.profiles[0].id;
  const fake='http://127.0.0.1:'+mockPort;
  await action({op:'connection',deepseek:fake,comfy:fake,aiModel:'deepseek-flash',key:'test-key'});
  await action({op:'workflow',pid:model,workflow:graph});
  assert.equal((await action({op:'refreshCatalog'})).loras,2);
  const catalog=(await read()).catalog;
  const slot=JSON.stringify(['7','unet_name']);
  assert.deepEqual(catalog.profiles[model].assets[slot],['test-a.safetensors','test-b.safetensors']);
  assert.deepEqual(catalog.profiles[model].sampling.scheduler,['normal','simple']);
  await action({op:'selectModel',sid:single,slot,file:'test-b.safetensors'});
  const {presetId}=await action({op:'preset',name:'全局写作',text:'GLOBAL_TEST'});
  const skillFolder={name:'Anima Skill',files:[
    {path:'SKILL.md',data:Buffer.from('SKILL_TEST\n[分镜参考](references/frame.md)').toString('base64')},
    {path:'references/frame.md',data:Buffer.from('REFERENCE_TEST\n[细节](notes/details.txt)').toString('base64')},
    {path:'references/notes/details.txt',data:Buffer.from('NESTED_REFERENCE_TEST').toString('base64')},
    {path:'assets/texture.png',data:png.toString('base64')},
    {path:'unreferenced.txt',data:Buffer.from('UNREFERENCED_TEST').toString('base64')}
  ]};
  const {skillId,files}=await action({op:'skillFolder',pid:model,folder:skillFolder});
  assert.equal(files,5);
  assert.deepEqual(await readFile(path.join(directory,'skills',skillId,'assets','texture.png')),png);
  await action({op:'skillFolder',pid:model,folder:{name:'invalid',files:[
    {path:'SKILL.md',data:'dGVzdA=='},{path:'../invalid.txt',data:'dGVzdA=='}
  ]}},400);
  for (const [key,text] of [
    ['singleWrite','SINGLE_CUSTOM'],['singleRewrite','SINGLE_REWRITE_CUSTOM'],
    ['storyOutline','OUTLINE_CUSTOM'],['storyWrite','STORY_IMAGE_CUSTOM'],
    ['roleReply','ROLE_CUSTOM'],['roleScene','ROLE_SCENE_CUSTOM'],['roleWrite','ROLE_IMAGE_CUSTOM']
  ]) await action({op:'instruction',key,text});
  await action({op:'lora',pid:model,name:'Turbo',file:'turbo.safetensors',triggers:'turbo_trigger, second_trigger',strength:0.8,params:{steps:6,cfg:1}});
  const lora=(await read()).profiles[0].loraLibrary.at(-1).id;
  await action({op:'session',sid:single,patch:{presetId,auto:'on',loras:[lora],params:{width:1024,height:768,steps:9}}});
  await action({op:'single',sid:single,text:'画个雨天'});
  await waitFor(read,s=>s.jobs.some(job=>job.sid===single&&job.files?.length));
  const sent=seen.comfy[0];
  assert.equal(sent['1'].inputs.steps,9);
  assert.equal(sent['1'].inputs.cfg,1);
  assert.equal(sent['4'].inputs.width,1024);
  assert.equal(sent['2'].inputs.text,'masterpiece, best quality, rain, turbo_trigger, red umbrella, second_trigger');
  assert.match(sent['3'].inputs.text,/worst quality, low quality, blur/);
  assert.equal(sent['5'].inputs.lora_1.lora,'turbo.safetensors');
  assert.equal(sent['7'].inputs.unet_name,'test-b.safetensors');
  assert.match(seen.ai[0].messages[0].content,/GLOBAL_TEST[\s\S]*SKILL_TEST/);
  assert.match(seen.ai[0].messages[0].content,/SINGLE_CUSTOM[\s\S]*REFERENCE_TEST[\s\S]*NESTED_REFERENCE_TEST/);
  assert.doesNotMatch(seen.ai[0].messages[0].content,/UNREFERENCED_TEST/);
  assert.ok(seen.ai[0].messages[0].content.includes(defaultInstructions.modelAnima));
  assert.match(seen.ai[0].messages[0].content,/实际加载的模型：test-b\.safetensors/);
  assert.match(seen.ai[0].messages[1].content,/turbo_trigger, second_trigger/);
  assert.match(seen.ai[0].messages[1].content,/采样步数：9，CFG：1/);

  const story=(await action({op:'new',mode:'story'})).sid;
  const role=(await action({op:'new',mode:'role'})).sid;
  await action({op:'outline',sid:story,text:'雨天去便利店',count:2});
  await action({op:'card',sid:role,name:'character.json',data:Buffer.from(JSON.stringify({name:'小雨',description:'短黑发',first_mes:'你好'})).toString('base64')});
  await action({op:'role',sid:role,text:'我们走进店里吧'});
  const ready=await waitFor(read,s=>s.sessions.find(item=>item.id===story).scenes.length===2);
  const plannedScenes=ready.sessions.find(item=>item.id===story).scenes;
  const sceneIds=plannedScenes.map(scene=>scene.id);
  assert.equal(plannedScenes[0].narrative,'雨落得越来越急，小雨赶到店门口。');
  assert.equal(plannedScenes[0].description,'小雨站在屋檐下');
  assert.ok(seen.ai.some(item=>item.messages[0].content.includes('{title,narrative,description}')));
  const queued=await action({op:'render',sid:story,targets:[sceneIds[0],sceneIds[0]]});
  assert.equal(queued.queued,1);
  const selectedOnly=await waitFor(read,s=>s.jobs.some(job=>job.sid===story&&job.targetId===sceneIds[0]&&job.files?.length));
  assert.equal(selectedOnly.sessions.find(item=>item.id===story).scenes[1].versions.length,0);
  assert.ok(!selectedOnly.jobs.some(job=>job.sid===story&&job.targetId===sceneIds[1]));
  await action({op:'prompts',sid:story,targetId:sceneIds[1]});
  await waitFor(read,s=>s.sessions.find(item=>item.id===story).scenes[1].versions.length===1);
  await action({op:'render',sid:story,targets:[sceneIds[1]]});
  const result=await waitFor(read,s=>s.jobs.filter(job=>job.kind==='image'&&job.files?.length).length===4);
  const character=result.sessions.find(item=>item.id===role);
  const attached=result.jobs.find(job=>job.sid===role&&job.kind==='image');
  assert.equal(attached.targetId,character.messages.at(-1).id);
  assert.equal(character.messages.at(-1).role,'assistant');
  for (const text of ['OUTLINE_CUSTOM','STORY_IMAGE_CUSTOM','ROLE_CUSTOM','ROLE_SCENE_CUSTOM','ROLE_IMAGE_CUSTOM']) {
    assert.ok(seen.ai.some(item=>item.messages[0].content.includes(text)),text);
  }
  assert.deepEqual(result.jobs.filter(job=>job.sid===story&&job.kind==='image').map(job=>job.targetId).sort(),[...sceneIds].sort());
  const originalStoryImage=result.jobs.find(job=>job.sid===story&&job.targetId===sceneIds[0]&&job.files?.length);
  await action({op:'target',sid:story,targetId:sceneIds[0],patch:{narrative:'小雨在屋檐下停了一会儿。',description:'小雨在屋檐下等待，近景特写',params:{steps:12}}});
  await action({op:'render',sid:story,targets:[sceneIds[0]]});
  const revisedStory=await waitFor(read,s=>s.jobs.filter(job=>job.sid===story&&job.targetId===sceneIds[0]&&job.files?.length).length===2);
  const revisedScene=revisedStory.sessions.find(item=>item.id===story).scenes[0];
  assert.equal(revisedScene.narrative,'小雨在屋檐下停了一会儿。');
  assert.equal(revisedScene.versions.length,2);
  assert.equal(revisedScene.visualRevision,revisedScene.promptRevision);
  const revisedImage=revisedStory.jobs.filter(job=>job.sid===story&&job.targetId===sceneIds[0]&&job.files?.length).at(-1);
  assert.equal(revisedImage.used.steps,12);
  assert.ok(seen.ai.some(item=>item.messages[1].content.includes('本幕的故事或视觉设定已更新')&&item.messages[1].content.includes('近景特写')));
  await action({op:'editVersion',sid:story,targetId:sceneIds[0],positive:'different selected prompt',negative:''});
  const manuallyEdited=(await read()).sessions.find(item=>item.id===story).scenes[0];
  assert.equal(manuallyEdited.versions.find(item=>item.id===manuallyEdited.selected).rawPositive,'different selected prompt');
  assert.equal(new Set(manuallyEdited.versions.map(item=>item.id)).size,manuallyEdited.versions.length);
  await action({op:'prompts',sid:story,targetId:sceneIds[0],edit:'根据原成图进行修改测试',sourceImage:{jobId:originalStoryImage.id,file:originalStoryImage.files[0],useReference:true},render:true});
  const modifiedStory=await waitFor(read,s=>s.jobs.filter(job=>job.sid===story&&job.targetId===sceneIds[0]&&job.files?.length).length===3);
  const imageRevision=modifiedStory.sessions.find(item=>item.id===story).scenes[0].versions.at(-1);
  assert.equal(imageRevision.referenceImages.length,1);
  const rewriteRequest=seen.ai.find(item=>item.messages[1].content.includes('根据原成图进行修改测试'));
  assert.ok(rewriteRequest.messages[1].content.includes(originalStoryImage.prompt.rawPositive));
  assert.doesNotMatch(rewriteRequest.messages[1].content,/different selected prompt/);
  assert.equal(modifiedStory.sessions.find(item=>item.id===story).scenes[1].versions.length,1);
  assert.equal((await fetch(origin+'/media/'+attached.files[0])).headers.get('content-type'),'image/png');
  const first=result.jobs.find(job=>job.sid===single&&job.kind==='image');
  await action({op:'session',sid:single,patch:{params:{width:512,height:512,steps:25}}});
  await action({op:'rerender',id:first.id});
  const repeated=await waitFor(read,s=>s.jobs.filter(job=>job.sid===single&&job.files?.length).length===2);
  const second=repeated.jobs.filter(job=>job.sid===single&&job.files?.length).at(-1);
  assert.equal(second.used.seed,first.used.seed);
  assert.equal(second.used.width,1024);
  assert.equal(second.used.steps,9);
  assert.equal(repeated.keySet,true);
  assert.ok(!JSON.stringify(repeated).includes('test-key'));
  assert.match(repeated.mediaRoot,/media[\\/]$/);
  const enlarge={op:'upscaleImage',sid:single,id:first.id,file:first.files[0],width:1024,height:512,factor:1.5};
  await action({...enlarge,file:'../invalid.png'},400);
  await action(enlarge);
  const enlarged=await waitFor(read,s=>s.jobs.some(job=>job.sid===single&&job.upscaleFactor===1.5&&job.files?.length));
  const hd=enlarged.jobs.find(job=>job.upscaleFactor===1.5);
  assert.notEqual(hd.files[0],first.files[0]);
  assert.equal(hd.used.width,1536);
  assert.equal(seen.comfy.at(-1)['1'].class_type,'LoadImage');
  await action({op:'paintWorkflow',pid:model,workflow:paintFixture(),name:'qa'});
  assert.equal((await read()).profiles[0].paintInfo.name,'qa');
  const paint={id:first.id,file:first.files[0],targetId:first.targetId,sid:single,width:1,height:1,mask:png.toString('base64'),denoise:.52};
  const segment=await action({...paint,op:'paintSAM',point:[0,0]});
  assert.equal(segment.mask,paint.mask);
  const written=await action({...paint,op:'paintPrompt',edit:'keep texture',region:'center',images:[{data:paint.mask,name:'source.png'},{data:paint.mask,name:'mask.png'}]});
  assert.match(written.positive,/continuous wood grain/);
  await action({...paint,op:'paintPrompt',paintMode:'remove',edit:'删除杯子',keepLoras:[],region:'center'});
  const localRequest=seen.ai.at(-1).messages;
  assert.match(localRequest[0].content,/局部重绘专用/);
  assert.doesNotMatch(localRequest[0].content,/SINGLE_REWRITE_CUSTOM/);
  assert.match(localRequest.at(-1).content,/删除杯子/);
  assert.doesNotMatch(localRequest.at(-1).content,/原图参考|turbo_trigger/);
  await action({...paint,op:'paintRender',positive:'new detail'});
  const painted=await waitFor(read,s=>s.jobs.some(j=>j.paintSource===first.files[0]&&j.files?.length));
  assert.equal(painted.jobs.find(j=>j.paintSource).used.denoise,.52);
  assert.notEqual(seen.comfy.at(-1)['1'].inputs.seed,first.used.seed);
  assert.equal(seen.comfy.at(-1)['1'].inputs.steps,20);
  assert.equal(seen.comfy.at(-1)['1'].inputs.cfg,4);
  assert.ok(Object.values(seen.comfy.at(-1)).some(n=>n.class_type==='ImageCompositeMasked'));
  await action({...paint,op:'paintRender',positive:'repaired',keepLoras:[],paintMode:'repair',sampling:{steps:24,cfg:3.5},regional:{split:true,match:true,clean:true,size:896,prompts:[]}});
  const done=await waitFor(read,s=>s.jobs.some(j=>j.patchOutputs&&j.files?.length));
  const detail=done.jobs.find(j=>j.patchOutputs);
  assert.equal(detail.used.steps,24);
  assert.equal(detail.settings.loras.length,0);
  const source=await action({...paint,op:'paintOrigin',id:detail.id,file:detail.files[0]});
  assert.equal(source.loras[0].file,'turbo.safetensors');
  await action({op:'paintWorkflow',pid:model,remove:true});
  const branch=await action({op:'duplicate',sid:single});
  const owner=branch.sid;
  const imageAction={sid:owner,targetId:first.targetId,files:[first.files[0]]};
  await action({...imageAction,op:'imageView',mode:'gallery',expand:false});
  await action({...imageAction,op:'inheritImage'});
  const inherited=(await read()).sessions.find(s=>s.id===owner).messages.find(m=>m.id===first.targetId);
  assert.equal(inherited.params.seed,first.used.seed);
  assert.equal(inherited.params.width,1024);
  assert.equal(inherited.imageView.mode,'gallery');
  assert.equal(inherited.imageView.expanded[first.files[0]],false);
  assert.equal(inherited.versions.at(-1).rawPositive,first.prompt.rawPositive);
  assert.deepEqual(inherited.imageLoras.items,first.settings.loras);
  await action({...imageAction,op:'inheritImage',randomSeed:true,prompt:false});
  assert.equal((await read()).sessions.find(s=>s.id===owner).messages.find(m=>m.id===first.targetId).params.seed,-1);
  await action({...imageAction,op:'deleteImages',files:[first.files[0],'../other.png']},400);
  const removal=await action({...imageAction,op:'deleteImages',files:[first.files[0],second.files[0]],deleteFiles:true});
  assert.equal(removal.retained,2);
  assert.ok(!(await read()).jobs.some(j=>j.sid===owner&&j.files?.includes(first.files[0])));
  await action({op:'deleteSession',sid:branch.sid});
  const afterDelete=await read();
  assert.ok(!afterDelete.sessions.some(item=>item.id===branch.sid));
  assert.ok(!afterDelete.jobs.some(item=>item.sid===branch.sid));
  assert.equal((await fetch(origin+'/media/'+first.files[0])).status,200);
  const replace={op:'replaceIllustration',sid:story,id:revisedImage.id,file:revisedImage.files[0]};
  await action({op:'pauseImages',paused:true});
  const pausedReplacement=await action(replace);
  await action({op:'cancel',id:pausedReplacement.id});
  assert.ok((await read()).jobs.find(j=>j.id===revisedImage.id).files.includes(replace.file));
  await action({op:'pauseImages',paused:false});
  const replacement=await action(replace);
  const replacedPage=await waitFor(read,d=>d.jobs.some(j=>j.id===replacement.id&&j.status==='done'));
  assert.ok(!replacedPage.jobs.find(j=>j.id===revisedImage.id).files.includes(replace.file));
  assert.equal(replacedPage.jobs.find(j=>j.id===replacement.id).files.length,1);
  await action({op:'deleteSession',sid:role});
  assert.equal((await fetch(origin+'/media/'+attached.files[0])).status,404);
  const savedCard=(await read()).roleCards.find(item=>item.name==='小雨');
  assert.ok(savedCard);
  const exported=await (await fetch(origin+'/card-export/'+savedCard.id)).json();
  assert.equal(exported.name,'小雨');
  const reuse=await action({op:'roleCardSelect',id:savedCard.id,newChat:true});
  const reused=(await read()).sessions.find(item=>item.id===reuse.sid);
  assert.equal(reused.card.name,'小雨');
  assert.equal(reused.messages[0].text,'你好');
  await action({op:'deleteSession',sid:reuse.sid});
  assert.ok((await read()).roleCards.some(item=>item.id===savedCard.id));
  const customRole=(await action({op:'new',mode:'role'})).sid;
  await action({op:'session',sid:customRole,patch:{auto:'off'}});
  await action({op:'card',sid:customRole,name:'card.json',data:Buffer.from(JSON.stringify({
    name:'小雨',description:'角色设定',first_mes:'你好',character_book:{entries:[{constant:true,content:'CARD_LORE'}]}
  })).toString('base64')});
  await action({op:'roleResourceImport',sid:customRole,kind:'presets',filename:'preset.json',data:{
    name:'角色预设',entries:[
      {identifier:'main',name:'主要提示',content:'ROLE_PRESET_TEST {{char}}',enabled:true},
      {identifier:'chatHistory',name:'对话历史',type:'marker'},
      {identifier:'last',name:'结尾',content:'LAST_BLOCK'}
    ],temperature:.6,max_tokens:1500
  }});
  await action({op:'roleResourceImport',sid:customRole,kind:'lorebooks',filename:'world.json',data:{
    name:'世界书',entries:{0:{comment:'触发地点',key:['触发城'],content:'MATCHED_WORLD'},1:{key:['其它地点'],content:'NO_WORLD'}}
  }});
  await action({op:'roleResourceImport',sid:customRole,kind:'regexGroups',filename:'regex.json',data:{
    name:'正则配置',entries:[
      {name:'发送',findRegex:'/原城/g',replaceString:'触发城',placements:['user'],timing:'send'},
      {name:'接收',findRegex:'/便利店/g',replaceString:'杂货铺',placements:['char'],timing:'receive'},
      {name:'显示',findRegex:'/红伞/g',replaceString:'<b>蓝伞</b>',placements:['char'],timing:'display'}
    ]
  }});
  await action({op:'role',sid:customRole,text:'原城'});
  const replyState=await waitFor(read,s=>s.sessions.find(item=>item.id===customRole).messages.length===3);
  const conversation=replyState.sessions.find(item=>item.id===customRole);
  assert.equal(conversation.messages[1].text,'原城');
  assert.match(conversation.messages[2].text,/红伞.*杂货铺/);
  assert.match(conversation.messages[2].displayText,/<b>蓝伞<\/b>/);
  const roleRequest=seen.ai.find(call=>call.messages.some(item=>item.content.includes('ROLE_PRESET_TEST')));
  assert.equal(roleRequest.temperature,.6);
  assert.equal(roleRequest.max_tokens,1500);
  assert.ok(roleRequest.messages.some(item=>item.role==='user'&&item.content==='触发城'));
  assert.ok(roleRequest.messages.some(item=>item.content.includes('MATCHED_WORLD')));
  assert.ok(roleRequest.messages.some(item=>item.content.includes('CARD_LORE')));
  assert.ok(!roleRequest.messages.some(item=>item.content.includes('NO_WORLD')));
  assert.equal(roleRequest.messages.at(-1).content,'LAST_BLOCK');
  assert.ok(conversation.lastLore.some(item=>item.name==='触发地点'));
  const rolePreview=await action({op:'rolePreview',sid:customRole});
  assert.ok(rolePreview.messages.some(item=>item.content==='LAST_BLOCK'));
  const tested=await action({op:'roleRegexPreview',sid:customRole,rule:{name:'Preview',pattern:'cat',flags:'g',replacement:'dog',targets:['char'],timing:'display'},text:'cat'});
  assert.equal(tested.text,'dog');
  assert.equal(conversation.messages[2].displayReasoning,'内部思考测试');
  assert.equal(conversation.messages[2].displayBodyRaw,'<content>她折起红伞走进杂货铺。</content>');
  const userId=conversation.messages[1].id,replyId=conversation.messages[2].id;
  const cardRecord=(await action({op:'roleCardGet',id:conversation.cardId})).card;
  await action({op:'roleCardEdit',id:conversation.cardId,patch:{name:'小雨改名',description:'更新角色设定'}});
  const editedCard=(await action({op:'roleCardGet',id:conversation.cardId})).card;
  assert.equal(editedCard.name,'小雨改名');
  assert.deepEqual(editedCard.lore,cardRecord.lore);
  const exportedEdit=await (await fetch(origin+'/card-export/'+conversation.cardId)).json();
  assert.equal(parseCard(Buffer.from(JSON.stringify(exportedEdit)),'card.json').description,'更新角色设定');
  await action({op:'roleMessageEdit',sid:customRole,targetId:userId,text:'编辑后的消息'});
  await action({op:'roleRegenerate',sid:customRole,targetId:replyId});
  const regenerated=await waitFor(read,s=>s.jobs.some(job=>job.targetId===replyId&&job.kind==='reply'&&job.status==='done'));
  const updated=regenerated.sessions.find(item=>item.id===customRole);
  assert.equal(updated.messages.length,3);
  assert.equal(updated.messages[2].id,replyId);
  assert.equal(updated.card.name,'小雨改名');
  assert.ok(seen.ai.at(-1).messages.some(item=>item.content==='编辑后的消息'));
  assert.ok(!seen.ai.at(-1).messages.some(item=>item.content.includes('杂货铺')));
  await action({op:'roleMessageEdit',sid:customRole,targetId:replyId,text:'手工修改的回复'});
  assert.equal((await read()).sessions.find(item=>item.id===customRole).messages[2].displayText,'手工修改的回复');
  await action({op:'roleMessageDelete',sid:customRole,targetId:userId});
  assert.equal((await read()).sessions.find(item=>item.id===customRole).messages.length,2);
  const deleting=(await action({op:'new',mode:'single'})).sid;
  await action({op:'session',sid:deleting,patch:{auto:'on'}});
  await action({op:'single',sid:deleting,text:'DELETE_WHILE_WRITING'});
  await waitFor(read,()=>seen.ai.some(call=>call.messages.some(item=>item.content.includes('DELETE_WHILE_WRITING'))));
  await action({op:'deleteSession',sid:deleting});
  releasePending();
  const afterActiveDelete=await read();
  assert.ok(!afterActiveDelete.sessions.some(item=>item.id===deleting));
  assert.ok(!afterActiveDelete.jobs.some(item=>item.sid===deleting));
  await action({op:'instruction',key:'singleWrite',reset:true});
  assert.equal((await read()).instructions.singleWrite,undefined);
  await action({op:'session',sid:single,patch:{auto:'off'}});
  await action({op:'prompts',sid:single,targetId:first.targetId,edit:'换一种光线'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===single).messages[0].versions.length===2);
  assert.match(seen.ai.at(-1).messages[0].content,/SINGLE_REWRITE_CUSTOM/);

  // Check that defaults match the selected model, preserve overrides, and reach the API.
  assert.equal(modelInstruction('Anima',['subdir/qwen_image_2.0.safetensors']),'modelQwen');
  assert.equal(modelInstruction('Qwen Image 2',['anima-aesthetic-v1.0.safetensors']),'modelAnima');
  assert.equal(modelInstruction('FLUX.2',['unknown.safetensors']),'modelFlux');
  assert.equal(modelInstruction('其他模型',['illustrious-xl.safetensors']),'modelAnimeTags');
  assert.equal(modelInstruction('SDXL'),'modelStableDiffusion');
  assert.equal(modelInstruction('其他模型'),'modelGeneral');
  assert.deepEqual(modelQuality({name:'Anima'},['anima-base-v1.0.safetensors']).positive,['masterpiece','best quality','score_7']);
  assert.deepEqual(modelQuality({name:'Anima Base'},['anima-aesthetic-v1.0.safetensors']).positive,['masterpiece','best quality']);
  assert.deepEqual(modelQuality({name:'Anima'},['hosekiLustrousmixAnima_animaV10.safetensors']).positive,['masterpiece','best quality']);
  assert.deepEqual(modelQuality({name:'Qwen Image 2'}).positive,[]);
  assert.deepEqual(modelQuality({name:'Anima',quality:{mode:'off'}},['anima-base-v1.0.safetensors']).positive,[]);
  assert.deepEqual(modelQuality({name:'Anima',quality:{mode:'detail'}},['anima-base-v1.0.safetensors']).positive,['masterpiece','best quality','score_7','highres','fine details','detailed textures']);
  assert.deepEqual(modelQuality({name:'Anima',quality:{mode:'illustration'}},['anima-aesthetic-v1.0.safetensors']).positive,['masterpiece','best quality','highres','refined rendering','harmonious colors']);
  assert.deepEqual(modelQuality({name:'Flux',quality:{mode:'detail'}}).negative,[]);
  await action({op:'single',sid:single,text:'两人在雨夜车站交接一把伞，横构图'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===single).messages.at(-1).versions.length===1);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(defaultInstructions.singleWrite));
  assert.ok(seen.ai.at(-1).messages[0].content.includes(defaultInstructions.modelAnima));
  const {pid:qwen}=await action({op:'profileNew',name:'Qwen Image 2'});
  await action({op:'profile',pid:qwen,patch:{writing:'CUSTOM_QWEN_STYLE'}});
  const qwenSession=(await action({op:'new',mode:'single'})).sid;
  await action({op:'session',sid:qwenSession,patch:{profileId:qwen,auto:'off',control:{type:'pose',notes:'左手扶伞柄'}}});
  await action({op:'single',sid:qwenSession,text:'雨夜人物测试'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===qwenSession).messages.at(-1).versions.length===1);
  const qwenRequest=seen.ai.at(-1);
  assert.ok(qwenRequest.messages[0].content.includes(defaultInstructions.modelQwen));
  assert.ok(qwenRequest.messages[0].content.includes('CUSTOM_QWEN_STYLE'));
  assert.ok(!qwenRequest.messages[0].content.includes(defaultInstructions.modelAnima));
  assert.ok(qwenRequest.messages[1].content.includes(defaultInstructions.controlPose));
  assert.ok(qwenRequest.messages[1].content.includes('左手扶伞柄'));
  const {pid:qualityModel}=await action({op:'profileNew',name:'Anima Base 1.0'});
  const qualitySession=(await action({op:'new',mode:'single'})).sid;
  await action({op:'session',sid:qualitySession,patch:{profileId:qualityModel,auto:'off'}});
  await action({op:'single',sid:qualitySession,text:'测试质量词默认基线'});
  let qualityState=await waitFor(read,s=>s.sessions.find(item=>item.id===qualitySession).messages.at(-1).versions.length===1);
  let qualityTarget=qualityState.sessions.find(item=>item.id===qualitySession).messages.at(-1);
  assert.match(qualityTarget.versions[0].rawPositive,/^masterpiece, best quality, score_7, /);
  assert.match(qualityTarget.versions[0].negative,/^worst quality, low quality, score_1, score_2, score_3, /);
  await action({op:'profile',pid:qualityModel,patch:{quality:{mode:'custom',positive:'masterpiece, score_9',negative:'low quality'}}});
  await action({op:'prompts',sid:qualitySession,targetId:qualityTarget.id,edit:'质量词自定义'});
  qualityState=await waitFor(read,s=>s.sessions.find(item=>item.id===qualitySession).messages.at(-1).versions.length===2);
  qualityTarget=qualityState.sessions.find(item=>item.id===qualitySession).messages.at(-1);
  assert.match(qualityTarget.versions[1].rawPositive,/^masterpiece, score_9, rain/);
  assert.equal(qualityTarget.versions[1].negative,'low quality, blur');
  await action({op:'profile',pid:qualityModel,patch:{quality:{mode:'off'}}});
  await action({op:'prompts',sid:qualitySession,targetId:qualityTarget.id,edit:'关闭自动质量词'});
  qualityState=await waitFor(read,s=>s.sessions.find(item=>item.id===qualitySession).messages.at(-1).versions.length===3);
  assert.equal(qualityState.sessions.find(item=>item.id===qualitySession).messages.at(-1).versions[2].rawPositive,'rain, turbo_trigger, red umbrella');
  for (const [mode,terms] of [['detail','highres, fine details, detailed textures'],['illustration','highres, refined rendering, harmonious colors']]) {
    await action({op:'profile',pid:qualityModel,patch:{quality:{mode}}});
    await action({op:'single',sid:qualitySession,text:'雨中的红色雨伞，保留黑白背景'});
    qualityState=await waitFor(read,s=>s.sessions.find(item=>item.id===qualitySession).messages.at(-1).versions.length===1);
    qualityTarget=qualityState.sessions.find(item=>item.id===qualitySession).messages.at(-1);
    assert.ok(qualityTarget.versions[0].rawPositive.startsWith('masterpiece, best quality, score_7, '+terms+', '));
    assert.ok(seen.ai.at(-1).messages[0].content.includes(terms));
    assert.ok(seen.ai.at(-1).messages[0].content.includes('画面一致性检查'));
  }

  const referenceInput={name:'雨夜参考图.png',mime:'image/png',data:png.toString('base64')};
  await action({op:'testVision'});
  assert.equal(seen.vision.at(-1).path,'/chat/completions');
  await action({op:'visionConnection',mode:'independent',endpoint:fake+'/vision/chat/completions',model:'vision-mock',key:'vision-test-key'});
  await action({op:'testVision'});
  assert.equal(seen.vision.at(-1).path,'/vision/chat/completions');
  assert.equal(seen.vision.at(-1).body.model,'vision-mock');
  assert.ok(!JSON.stringify(await read()).includes('vision-test-key'));
  const imageSingle=(await action({op:'new',mode:'single'})).sid;
  await action({op:'single',sid:imageSingle,text:'',images:[referenceInput]});
  const pictured=await waitFor(read,s=>s.sessions.find(item=>item.id===imageSingle).messages[0]?.versions?.length===1);
  const imageTarget=pictured.sessions.find(item=>item.id===imageSingle).messages[0];
  const firstImage=imageTarget.referenceImages[0];
  assert.equal((await fetch(origin+'/reference/'+firstImage.file)).headers.get('content-type'),'image/png');
  assert.match(imageTarget.versions[0].imageAnalysis,/VISION_TEST_DETAILS/);
  assert.match(seen.ai.at(-1).messages[1].content,/VISION_TEST_DETAILS/);
  await action({op:'prompts',sid:imageSingle,targetId:imageTarget.id,edit:'参照新图调整姿势',locks:'保留服装',images:[referenceInput,referenceInput]});
  const rewritten=await waitFor(read,s=>s.sessions.find(item=>item.id===imageSingle).messages[0].versions.length===2);
  assert.equal(rewritten.sessions.find(item=>item.id===imageSingle).messages[0].versions[1].referenceImages.length,2);
  assert.equal(seen.vision.at(-1).body.messages.at(-1).content.filter(part=>part.type==='image_url').length,2);
  assert.match(seen.ai.at(-1).messages[1].content,/参照新图调整姿势[\s\S]*保留服装[\s\S]*VISION_TEST_DETAILS/);
  const imageStory=(await action({op:'new',mode:'story'})).sid;
  await action({op:'outline',sid:imageStory,count:2,images:[referenceInput]});
  const outlined=await waitFor(read,s=>s.sessions.find(item=>item.id===imageStory).scenes.length===2);
  const storyWithImage=outlined.sessions.find(item=>item.id===imageStory);
  assert.equal(storyWithImage.referenceImages.length,1);
  assert.match(storyWithImage.imageAnalysis,/VISION_TEST_DETAILS/);
  await action({op:'prompts',sid:imageStory,targetId:storyWithImage.scenes[0].id,images:[referenceInput]});
  await waitFor(read,s=>s.sessions.find(item=>item.id===imageStory).scenes[0].versions.length===1);
  assert.match(seen.ai.at(-1).messages[1].content,/VISION_TEST_DETAILS/);
  await action({op:'prompts',sid:imageStory,targetId:storyWithImage.scenes[0].id,edit:'修改分镜中的人物站位',images:[referenceInput]});
  const storyRewrite=await waitFor(read,s=>s.sessions.find(item=>item.id===imageStory).scenes[0].versions.length===2);
  assert.equal(storyRewrite.sessions.find(item=>item.id===imageStory).scenes[0].versions[1].referenceImages.length,1);
  const imageRole=(await action({op:'new',mode:'role'})).sid;
  await action({op:'session',sid:imageRole,patch:{auto:'off'}});
  await action({op:'card',sid:imageRole,name:'vision-card.json',data:Buffer.from(JSON.stringify({name:'识图角色',first_mes:'你好',description:'短发'})).toString('base64')});
  await action({op:'role',sid:imageRole,text:'看看这张图',images:[referenceInput]});
  const visionChat=await waitFor(read,s=>s.sessions.find(item=>item.id===imageRole).messages.length===3&&s.jobs.some(job=>job.sid===imageRole&&job.kind==='reply'&&job.status==='done'));
  const chatWithImage=visionChat.sessions.find(item=>item.id===imageRole);
  const imageUser=chatWithImage.messages[1];
  assert.match(imageUser.imageAnalysis,/VISION_TEST_DETAILS/);
  assert.ok(seen.ai.at(-1).messages.some(item=>item.content.includes('VISION_TEST_DETAILS')&&item.role==='user'));
  const roleVisionCount=seen.vision.length;
  await action({op:'roleRegenerate',sid:imageRole,targetId:chatWithImage.messages[2].id});
  await waitFor(read,s=>s.jobs.some(job=>job.sid===imageRole&&job.targetId===chatWithImage.messages[2].id&&job.kind==='reply'&&job.status==='done'));
  assert.equal(seen.vision.length,roleVisionCount);
  await action({op:'roleImage',sid:imageRole,targetId:chatWithImage.messages[2].id,render:false});
  await waitFor(read,s=>s.sessions.find(item=>item.id===imageRole).messages[2].versions.length===1);
  assert.ok(seen.ai.some(call=>call.messages[0].content.includes('shouldImage 布尔值')&&call.messages[1].content.includes('VISION_TEST_DETAILS')));
  await action({op:'prompts',sid:imageRole,targetId:chatWithImage.messages[2].id,edit:'参考姿势重写对话配图',images:[referenceInput]});
  const roleRewrite=await waitFor(read,s=>s.sessions.find(item=>item.id===imageRole).messages[2].versions.length===2);
  assert.equal(roleRewrite.sessions.find(item=>item.id===imageRole).messages[2].versions[1].referenceImages.length,1);
  await action({op:'roleMessageDelete',sid:imageRole,targetId:imageUser.id});
  assert.equal((await fetch(origin+'/reference/'+imageUser.referenceImages[0].file)).status,404);
  await action({op:'single',sid:imageSingle,text:'恶意文件测试',images:[{name:'not.png',data:Buffer.from('not an image').toString('base64')}]},400);
  await action({op:'single',sid:imageSingle,text:'手动模式',manual:true,images:[referenceInput]},400);
  const refBranch=await action({op:'duplicate',sid:imageSingle});
  await action({op:'deleteSession',sid:imageSingle});
  assert.equal((await fetch(origin+'/reference/'+firstImage.file)).status,200);
  await action({op:'deleteSession',sid:refBranch.sid});
  assert.equal((await fetch(origin+'/reference/'+firstImage.file)).status,404);

  // Switch every prompt family through the selected edition, including vision and ControlNet.
  const beforeVersions=await read();
  await action({op:'instructionVersionSelect',id:'v2'});
  for(const id of ['v3','v4']){
    await action({op:'instructionVersionSelect',id});
    const current=await read();
    const sid=(await action({op:'new',mode:'single'})).sid;
    await action({op:'session',sid,patch:{auto:'off'}});
    await action({op:'single',sid,text:'两个舞者'});
    await waitFor(read,s=>s.sessions.find(x=>x.id===sid).messages[0]?.versions?.length);
    const system=seen.ai.at(-1).messages[0].content;
    assert.ok(system.includes(current.instructionDefaults.singleWrite));
    assert.ok(!system.includes(artisticInstructions.singleWrite));
    await action({op:'instructionVersionRemove',id},400);
  }
  await action({op:'instructionVersionSelect',id:'v2'});
  const selectedV2=await read();
  assert.equal(selectedV2.activeInstructionVersion,'v2');
  assert.deepEqual(selectedV2.instructionDefaults,artisticInstructions);
  assert.deepEqual(selectedV2.instructions,{});
  const artisticSingle=(await action({op:'new',mode:'single'})).sid;
  await action({op:'session',sid:artisticSingle,patch:{auto:'off',control:{type:'pose',notes:'保持站姿'}}});
  await action({op:'single',sid:artisticSingle,text:'创意版站台视觉设计 EDITION_SWITCH_WHILE_WRITING',images:[referenceInput]});
  await waitFor(read,()=>seen.ai.some(call=>call.messages.some(item=>item.content.includes('EDITION_SWITCH_WHILE_WRITING'))));
  await action({op:'instructionVersionSelect',id:'v1'});
  releaseEdition();
  const artisticSingleReady=await waitFor(read,s=>s.sessions.find(item=>item.id===artisticSingle).messages[0]?.versions?.length===1);
  const artisticTarget=artisticSingleReady.sessions.find(item=>item.id===artisticSingle).messages[0];
  assert.equal(artisticTarget.versions[0].instructionVersion.id,'v2');
  assert.equal(artisticSingleReady.activeInstructionVersion,'v1');
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.singleWrite));
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.modelAnima));
  assert.ok(seen.ai.at(-1).messages[1].content.includes(artisticInstructions.controlPose));
  assert.equal(seen.vision.at(-1).body.messages[0].content,artisticInstructions.visionAnalyze);
  await action({op:'instructionVersionSelect',id:'v2'});
  await action({op:'prompts',sid:artisticSingle,targetId:artisticTarget.id,edit:'表现力重写版'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===artisticSingle).messages[0].versions.length===2);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.singleRewrite));
  const artisticStory=(await action({op:'new',mode:'story'})).sid;
  await action({op:'outline',sid:artisticStory,text:'故事艺术版测试',count:2});
  const artisticStoryReady=await waitFor(read,s=>s.sessions.find(item=>item.id===artisticStory).scenes.length===2);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.storyOutline));
  const artisticScene=artisticStoryReady.sessions.find(item=>item.id===artisticStory).scenes[0];
  await action({op:'prompts',sid:artisticStory,targetId:artisticScene.id});
  await waitFor(read,s=>s.sessions.find(item=>item.id===artisticStory).scenes[0].versions.length===1);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.storyWrite));
  await action({op:'prompts',sid:artisticStory,targetId:artisticScene.id,edit:'加强光影层次'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===artisticStory).scenes[0].versions.length===2);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.storyRewrite));
  const artisticRole=(await action({op:'new',mode:'role'})).sid;
  await action({op:'session',sid:artisticRole,patch:{auto:'off'}});
  await action({op:'card',sid:artisticRole,name:'artistic.json',data:Buffer.from(JSON.stringify({name:'阿舟',description:'书店店主',first_mes:'欢迎光临'})).toString('base64')});
  const artisticPreview=await action({op:'rolePreview',sid:artisticRole});
  assert.ok(artisticPreview.messages.some(item=>item.content.includes('【叙事艺术】')));
  await action({op:'role',sid:artisticRole,text:'观察雨夜书店的氛围'});
  const artisticRoleReady=await waitFor(read,s=>s.sessions.find(item=>item.id===artisticRole).messages.length===3);
  const artisticReply=artisticRoleReady.sessions.find(item=>item.id===artisticRole).messages.at(-1);
  assert.ok(seen.ai.at(-1).messages.some(item=>item.content.includes('【叙事艺术】')));
  await action({op:'roleImage',sid:artisticRole,targetId:artisticReply.id,render:false});
  await waitFor(read,s=>s.sessions.find(item=>item.id===artisticRole).messages.at(-1).versions.length===1);
  assert.ok(seen.ai.some(item=>item.messages[0].content.includes(artisticInstructions.roleScene)));
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.roleWrite));
  await action({op:'prompts',sid:artisticRole,targetId:artisticReply.id,edit:'改变视点'});
  await waitFor(read,s=>s.sessions.find(item=>item.id===artisticRole).messages.at(-1).versions.length===2);
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.roleRewrite));
  const serial=(await action({op:'new',mode:'story'})).sid;
  const thread=s=>s.sessions.find(item=>item.id===serial);
  await action({op:'session',sid:serial,patch:{webSearch:true}});
  await action({op:'story',sid:serial,text:'便利店开场'});
  const opened=thread(await waitFor(read,s=>thread(s).messages.length===2));
  assert.equal(opened.scenes.length,0);
  assert.equal(opened.messages[1].search.sources[0].snippet,'WIKI_MOCK');
  assert.ok(seen.ai.at(-1).messages[0].content.includes(artisticInstructions.storyContinue));
  assert.match(seen.ai.at(-1).messages[1].content,/WIKI_MOCK/);
  const firstPart=opened.messages[1].id;
  await action({op:'storyEditPassage',sid:serial,targetId:firstPart,text:'她撑起蓝伞。书店开门了。'});
  await action({op:'session',sid:serial,patch:{webSearch:false}});
  await action({op:'story',sid:serial,text:'继续，让门铃响起'});
  const continued=thread(await waitFor(read,s=>thread(s).messages.length===4));
  assert.match(seen.ai.at(-1).messages[1].content,/她撑起蓝伞。书店开门了。/);
  assert.equal(continued.messages[3].search,undefined);
  await action({op:'storySplit',sid:serial,targetId:continued.messages[3].id,count:2});
  const later=thread(await waitFor(read,s=>thread(s).scenes.length===2));
  await action({op:'storySplit',sid:serial,targetId:firstPart,text:'不存在',count:2},400);
  await action({op:'storySplit',sid:serial,targetId:firstPart,text:'书店开门了。',count:2});
  const both=thread(await waitFor(read,s=>thread(s).scenes.length===4));
  assert.equal(both.scenes[0].passageId,firstPart);
  assert.equal(both.scenes[2].id,later.scenes[0].id);
  assert.equal(both.story,continued.story);
  assert.doesNotMatch(seen.ai.at(-1).messages[1].content,/撑起蓝伞/);
  assert.equal(both.cast.length,1);
  await action({op:'searchConfig',provider:'tavily',key:'mock-tavily'});
  await action({op:'session',sid:artisticSingle,patch:{webSearch:true}});
  await action({op:'single',sid:artisticSingle,text:'雨天的便利店'});
  const researched=await waitFor(read,s=>s.sessions.find(item=>item.id===artisticSingle).messages[1]?.versions.length);
  assert.equal(researched.sessions.find(item=>item.id===artisticSingle).messages[1].versions[0].search.sources.length,1);
  assert.equal(thread(researched).webSearch,false);
  assert.ok(!JSON.stringify(researched).includes('mock-tavily'));
  assert.match(seen.ai.at(-1).messages[1].content,/RAIN_MOCK/);
  await action({op:'session',sid:artisticRole,patch:{webSearch:true}});
  await action({op:'role',sid:artisticRole,text:'雨天便利店'});
  const roleWithSources=await waitFor(read,s=>s.sessions.find(item=>item.id===artisticRole).messages.length===5);
  assert.equal(roleWithSources.sessions.find(item=>item.id===artisticRole).messages[4].search.sources[0].url,'https://example.org/rain');
  assert.ok(seen.ai.at(-1).messages.some(item=>item.content.includes('RAIN_MOCK')));
  const temporary=(await action({op:'profileNew',name:'temporary'})).pid;
  await action({op:'session',sid:serial,patch:{profileId:temporary,params:{steps:7}}});
  await action({op:'profileDelete',pid:temporary},400);
  await action({op:'profileDelete',pid:temporary,replacementId:temporary},400);
  await action({op:'profileDelete',pid:temporary,replacementId:model});
  const replaced=thread(await read());
  assert.equal(replaced.profileId,model);
  assert.deepEqual(replaced.params,{});
  assert.equal(replaced.scenes.length,4);
  assert.equal(replaced.story,continued.story);
  await action({op:'instruction',key:'singleWrite',text:'V2_INDEPENDENT_EDIT'});
  const createdVersion=await action({op:'instructionVersionNew',name:'我的 V3',sourceId:'v2'});
  const copied=await read();
  assert.equal(copied.activeInstructionVersion,createdVersion.instructionVersionId);
  assert.equal(copied.instructionDefaults.singleWrite,'V2_INDEPENDENT_EDIT');
  assert.equal(copied.instructionDefaults.modelAnima,artisticInstructions.modelAnima);
  await action({op:'instruction',key:'singleWrite',text:'V3_ONLY_EDIT'});
  await action({op:'instructionVersionSelect',id:'v2'});
  assert.equal((await read()).instructions.singleWrite,'V2_INDEPENDENT_EDIT');
  await action({op:'instructionVersionReset',id:'v2'});
  assert.deepEqual((await read()).instructions,{});
  await action({op:'instructionVersionSelect',id:createdVersion.instructionVersionId});
  assert.equal((await read()).instructions.singleWrite,'V3_ONLY_EDIT');
  await action({op:'instruction',key:'singleWrite',reset:true});
  assert.equal((await read()).instructionDefaults.singleWrite,'V2_INDEPENDENT_EDIT');
  assert.equal((await read()).instructions.singleWrite,undefined);
  await action({op:'instructionVersionRename',id:createdVersion.instructionVersionId,name:'我的艺术版本'});
  assert.equal((await read()).instructionVersions.find(item=>item.id===createdVersion.instructionVersionId).name,'我的艺术版本');
  await action({op:'instructionVersionRemove',id:createdVersion.instructionVersionId});
  await action({op:'instructionVersionRemove',id:'v1'},400);
  const returnedV1=await read();
  assert.equal(returnedV1.activeInstructionVersion,'v1');
  assert.deepEqual(returnedV1.instructionDefaults,beforeVersions.instructionDefaults);
  assert.deepEqual(returnedV1.instructions,beforeVersions.instructions);
  const persistedVersions=JSON.parse(await readFile(path.join(directory,'studio.json'),'utf8'));
  assert.equal(persistedVersions.activeInstructionVersion,'v1');
  assert.deepEqual(persistedVersions.instructionVersions.find(item=>item.id==='v2').defaults,artisticInstructions);

  const plan=await action({op:'installAdvice',phase:'plan',details:{hardware:{gpu:'RTX 4060'},variants:['nvidia','cpu']}});
  const modelPlan=await action({op:'modelInstallAdvice',details:{files:[{name:'example_vae.safetensors',folder:'auto'}],folders:['vae','checkpoints']}});
  assert.deepEqual(modelPlan.folders,['vae']);
  assert.equal(plan.variant,'nvidia');
  await action({op:'connection',provider:'claude',protocol:'anthropic',deepseek:fake+'/claude',aiModel:'claude-test',comfy:fake,key:'claude-test-key'});
  assert.equal((await action({op:'testAI'})).message,'Anthropic Claude 连接成功');
  const claudeSession=(await action({op:'new',mode:'single'})).sid;
  await action({op:'single',sid:claudeSession,text:'Claude 提示词模拟'});
  const claudeReady=await waitFor(read,s=>s.sessions.find(item=>item.id===claudeSession).messages[0]?.versions?.length===1);
  assert.match(claudeReady.sessions.find(item=>item.id===claudeSession).messages[0].versions[0].positive,/forest, sunlight/);
  await action({op:'visionConnection',mode:'independent',provider:'claude',protocol:'anthropic',endpoint:fake+'/claude',model:'claude-vision',key:'claude-test-key'});
  assert.equal((await action({op:'testVision'})).analysis,'CLAUDE_VISION_MOCK');
  assert.ok(seen.claude.at(-1).messages[0].content.some(part=>part.type==='image'&&part.source.type==='base64'));
  await action({op:'connection',provider:'deepseek',protocol:'openai',deepseek:fake,aiModel:'deepseek-flash',comfy:fake});
  await action({op:'testAI'}); // Previous DeepSeek key is retained for its own endpoint.
  await action({op:'visionConnection',mode:'independent',provider:'deepseek',protocol:'openai',endpoint:fake+'/vision',model:'vision-mock'});
  await action({op:'testVision'});
  assert.ok(!JSON.stringify(await read()).includes('claude-test-key'));
  const registered=path.join(directory,'mock-portable');
  await mkdir(path.join(registered,'ComfyUI'),{recursive:true});await mkdir(path.join(registered,'python_embeded'));
  await writeFile(path.join(registered,'ComfyUI','main.py'),'test');await writeFile(path.join(registered,'python_embeded','python.exe'),'never executed');
  await action({op:'registerComfyInstall',root:registered,variant:'nvidia',version:'mock',port:mockPort});
  assert.equal((await read()).comfyInstall.root,registered);

  if (process.env.PROMPT_STUDIO_BROWSER_MODULE) {
    const {chromium}=await import(pathToFileURL(process.env.PROMPT_STUDIO_BROWSER_MODULE));
    const browser=await chromium.launch({executablePath:process.env.PROMPT_STUDIO_BROWSER_EXECUTABLE,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
    await page.goto(origin);
    await page.locator('[data-cmd="new"][data-value="single"]').click();
    await page.getByRole('heading',{name:'今天想画什么？'}).waitFor();
    await page.locator('[data-cmd="settings"][data-value="profiles"]').click();
    await page.getByLabel('质量词补齐').selectOption('custom');
    await page.getByLabel('自定义正向质量词').fill('masterpiece, score_8');
    await page.getByRole('button',{name:'保存模型档案',exact:true}).click();
    await waitFor(read,s=>s.profiles.find(item=>item.id===model).quality?.positive==='masterpiece, score_8');
    await page.waitForFunction(()=>!document.querySelector('form[data-settings="profile"] button[type="submit"]').disabled);
    await page.getByLabel('质量词补齐').selectOption('auto');
    await page.getByRole('button',{name:'保存模型档案',exact:true}).click();
    await waitFor(read,s=>s.profiles.find(item=>item.id===model).quality?.mode==='auto');
    await page.waitForFunction(()=>!document.querySelector('form[data-settings="profile"] button[type="submit"]').disabled);
    await page.locator('[data-tab="skills"]').click();
    const browserFolder=path.join(directory,'browser-skill');
    await mkdir(path.join(browserFolder,'references'),{recursive:true});
    await writeFile(path.join(browserFolder,'SKILL.md'),'BROWSER_SKILL\n[参考](references/guide.md)');
    await writeFile(path.join(browserFolder,'references','guide.md'),'BROWSER_REFERENCE');
    const choosing=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'选择 Skill 文件夹'}).click();
    await (await choosing).setFiles(browserFolder);
    await page.getByRole('heading',{name:'工作台设置'}).waitFor();
    await page.locator('input[value="browser-skill"]').waitFor();
    await page.getByText('browser-skill · 2 个文件').click();
    await page.getByText('references/guide.md',{exact:true}).waitFor();
    await page.locator('[data-skill-drop]').evaluate(element=>{
      const file=(name,content)=>({name,isFile:true,file:finish=>finish(new File([content],name))});
      const folder=(name,items)=>({
        name,isDirectory:true,createReader(){
          let index=0;
          return {readEntries:finish=>finish(items[index++] ?? [])};
        }
      });
      const root=folder('dragged-skill',[[file('SKILL.md','[Reference](references/file.txt)')],[folder('references',[[file('file.txt','DRAG_REFERENCE')]])]]);
      const event=new Event('drop',{bubbles:true,cancelable:true});
      Object.defineProperty(event,'dataTransfer',{value:{items:[{kind:'file',webkitGetAsEntry:()=>root}],files:[]}});
      element.dispatchEvent(event);
    });
    await page.locator('input[value="dragged-skill"]').waitFor();
    await page.locator('[data-tab="instructions"]').click();
    const template=page.getByLabel('发送给 AI 的内置提示词');
    assert.equal(await template.inputValue(),defaultInstructions.singleWrite);
    const editionSelect=page.getByLabel('当前内置提示词版本');
    await editionSelect.selectOption('v2');
    await page.locator('form[data-settings="instruction"][data-version-id="v2"]').waitFor();
    assert.equal(await template.inputValue(),artisticInstructions.singleWrite);
    await editionSelect.selectOption('v1');
    await page.locator('form[data-settings="instruction"][data-version-id="v1"]').waitFor();
    assert.equal(await template.inputValue(),defaultInstructions.singleWrite);
    await template.fill('BROWSER_INSTRUCTION');
    await page.getByRole('button',{name:'保存修改'}).click();
    await page.getByText('自定义',{exact:true}).waitFor();
    assert.equal((await read()).instructions.singleWrite,'BROWSER_INSTRUCTION');
    await page.getByRole('button',{name:'恢复默认'}).click();
    await page.getByText('默认',{exact:true}).waitFor();
    assert.equal(await template.inputValue(),defaultInstructions.singleWrite);
    assert.equal((await read()).instructions.singleWrite,undefined);
    await page.locator('dialog [data-cmd="close"]').click();
    await page.getByLabel('扩散模型 7',{exact:true}).selectOption('test-b.safetensors');
    await page.getByLabel('采样器',{exact:true}).selectOption('euler_ancestral');
    await page.getByLabel('调度器',{exact:true}).selectOption('simple');
    await page.getByLabel('采样步数',{exact:true}).fill('13');
    await page.getByLabel('采样步数',{exact:true}).press('Tab');
    await page.getByLabel('自动出图').selectOption('on');
    await page.getByLabel('输入内容').fill('浏览器端雨夜测试');
    await page.getByRole('button',{name:'写提示词',exact:true}).click();
    await page.locator('.attachment img').waitFor({timeout:15000});
    assert.equal(seen.comfy.at(-1)['1'].inputs.sampler_name,'euler_ancestral');
    assert.equal(seen.comfy.at(-1)['1'].inputs.scheduler,'simple');
    assert.equal(seen.comfy.at(-1)['7'].inputs.unet_name,'test-b.safetensors');
    await page.getByRole('button',{name:'出图记录',exact:true}).click();
    await page.getByRole('heading',{name:'出图记录'}).waitFor();
    assert.match(await page.locator('dialog').innerText(),/采样步数 · 13/);
    await page.locator('dialog [data-cmd="close"]').click();
    if (process.env.PROMPT_STUDIO_SCREENSHOT) await page.screenshot({path:process.env.PROMPT_STUDIO_SCREENSHOT});
    const remove=page.getByRole('button',{name:'删除对话 浏览器端雨夜测试'});
    await remove.click();
    await page.getByRole('button',{name:'确认删除'}).click();
    await remove.waitFor({state:'detached'});
    assert.ok(!(await read()).sessions.some(item=>item.title==='浏览器端雨夜测试'));
    await page.setViewportSize({width:415,height:865});
    await page.getByRole('button',{name:'参数',exact:true}).click();
    await page.getByRole('heading',{name:'生成参数'}).waitFor({state:'visible'});
    await page.setViewportSize({width:1440,height:900});
    await page.locator('[data-cmd=new][data-value=role]').click();
    const browserRole=(await read()).sessions[0].id;
    await action({op:'card',sid:browserRole,name:'browser-card.json',data:Buffer.from(JSON.stringify({name:'浏览器角色',description:'角色测试',first_mes:'你好'})).toString('base64')});
    await page.getByRole('button',{name:'对话配置',exact:true}).click();
    await page.getByRole('button',{name:'新建',exact:true}).click();
    await page.locator('[data-resource-name]').waitFor();
    const head=page.locator('[data-role-entry]').first();
    await head.getByRole('button',{name:'编辑',exact:true}).click();
    await page.getByLabel('提示词内容').fill('BROWSER_ROLE_PRESET');
    await head.getByRole('button',{name:'复制',exact:true}).click();
    await page.locator('[data-role-entry]').nth(1).getByRole('switch').uncheck();
    await page.getByRole('button',{name:'保存配置',exact:true}).click();
    await page.getByRole('button',{name:'世界书',exact:true}).click();
    await page.locator('input[data-role-import]').setInputFiles({
      name:'browser-world.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({name:'浏览器世界书',entries:[{name:'常驻',constant:true,content:'BROWSER_WORLD'}]}))
    });
    await page.locator('input[data-resource-name][value="浏览器世界书"]').waitFor();
    await page.getByRole('button',{name:'正则',exact:true}).click();
    await page.locator('input[data-role-import]').setInputFiles({
      name:'browser-regex.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({name:'浏览器正则',entries:[{name:'清理',findRegex:'/Hello/g',replaceString:'你好',placements:['char'],timing:'display'}]}))
    });
    await page.locator('input[data-resource-name][value="浏览器正则"]').waitFor();
    await page.locator('[data-role-entry]').first().getByRole('button',{name:'编辑',exact:true}).click();
    await page.locator('[data-regex-test]').fill('Hello');
    await page.getByRole('button',{name:'预览替换'}).click();
    await page.locator('[data-regex-result]').filter({hasText:'你好'}).waitFor();
    await page.getByRole('button',{name:'预览发给模型的消息',exact:true}).click();
    await page.getByRole('heading',{name:'实际发送的对话上下文'}).waitFor();
    assert.match(await page.locator('dialog').innerText(),/BROWSER_ROLE_PRESET/);
    assert.match(await page.locator('dialog').innerText(),/BROWSER_WORLD/);
    await page.locator('dialog [data-cmd="close"]').click();
    await action({op:'session',sid:browserRole,patch:{auto:'off'}});
    const browserCard=(await read()).sessions.find(item=>item.id===browserRole).cardId;
    await page.getByRole('button',{name:'查看角色卡',exact:true}).click();
    await page.getByRole('button',{name:'编辑已保存角色卡',exact:true}).click();
    await page.getByLabel('角色名称', {exact:true}).fill('编辑后的浏览器角色');
    await page.getByRole('button',{name:'保存角色卡',exact:true}).click();
    await page.locator('dialog').waitFor({state:'hidden'});
    assert.equal((await action({op:'roleCardGet',id:browserCard})).card.name,'编辑后的浏览器角色');
    await action({op:'role',sid:browserRole,text:'ROLE_PRESET_TEST'});
    const displayed=await waitFor(read,s=>s.sessions.find(item=>item.id===browserRole).messages.length===3);
    const responseId=displayed.sessions.find(item=>item.id===browserRole).messages.at(-1).id;
    const response=page.locator('#target-'+responseId);
    await response.getByText('她折起红伞走进便利店。',{exact:true}).waitFor({state:'visible'});
    await response.getByText('模型思考',{exact:true}).waitFor({state:'visible'});
    await response.getByRole('button',{name:'重新生成回复',exact:true}).click();
    await waitFor(read,s=>s.jobs.some(job=>job.targetId===responseId&&job.kind==='reply'&&job.status==='done'));
    await response.getByRole('button',{name:'编辑',exact:true}).click();
    await page.getByLabel('消息内容').fill('浏览器修改正文');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await response.getByText('浏览器修改正文',{exact:true}).waitFor();
    await response.getByRole('button',{name:'删除',exact:true}).click();
    await page.getByRole('button',{name:'确认删除',exact:true}).click();
    await response.waitFor({state:'detached'});
    await page.locator('[data-cmd="settings"][data-value="connections"]').first().click();
    await page.getByLabel('识图连接方式').selectOption('independent');
    await page.getByLabel('独立 API 地址').fill(fake+'/vision');
    await page.getByLabel('视觉模型名称').fill('vision-mock');
    await page.getByLabel('独立识图 API Key').fill('vision-test-key');
    await page.getByRole('button',{name:'保存识图设置',exact:true}).click();
    await page.getByRole('button',{name:'测试识图',exact:true}).click();
    await page.getByText('识图 API 图像请求成功',{exact:true}).waitFor();
    await page.locator('dialog [data-cmd="close"]').click();

    const pasteImage=element=>{
      const transfer=new DataTransfer();
      const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='),character=>character.charCodeAt(0));
      transfer.items.add(new File([bytes],'粘贴参考.png',{type:'image/png'}));
      element.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));
    };
    await page.locator('#idea').evaluate(pasteImage);
    await page.locator('#idea-form .reference-preview img').waitFor();
    await page.locator('#idea').fill('角色识图界面测试');
    await page.locator('#submit-idea').click();
    const roleFromUI=await waitFor(read,s=>s.sessions.find(item=>item.id===browserRole).messages.some(item=>item.imageAnalysis?.includes('VISION_TEST_DETAILS')));
    const roleImageMessage=roleFromUI.sessions.find(item=>item.id===browserRole).messages.find(item=>item.referenceImages?.length);
    await page.locator('#target-'+roleImageMessage.id+' .reference-gallery img').waitFor({state:'visible'});

    await page.locator('[data-cmd="new"][data-value="single"]').click();
    await page.getByRole('heading',{name:'今天想画什么？'}).waitFor();
    const uiSingle=(await read()).sessions[0].id;
    await page.locator('#idea-form [data-reference-file]').setInputFiles({name:'上传参考.png',mimeType:'image/png',buffer:png});
    await page.locator('#idea-form .reference-preview img').waitFor();
    assert.equal(await page.locator('#idea-form [name="manual"]').isDisabled(),true);
    await page.locator('#submit-idea').click();
    const uiSingleReady=await waitFor(read,s=>s.sessions.find(item=>item.id===uiSingle).messages[0]?.versions?.length===1);
    const uiTarget=uiSingleReady.sessions.find(item=>item.id===uiSingle).messages[0];
    await page.locator('#target-'+uiTarget.id).getByRole('button',{name:'按要求重写',exact:true}).click();
    await page.getByLabel('修改要求（可结合参考图描述）').fill('根据参考图修改构图');
    await page.getByLabel('修改要求（可结合参考图描述）').evaluate(pasteImage);
    await page.locator('dialog .reference-preview img').waitFor();
    await page.getByRole('button',{name:'生成新版本',exact:true}).click();
    const uiRewrite=await waitFor(read,s=>s.sessions.find(item=>item.id===uiSingle).messages[0].versions.length===2);
    assert.equal(uiRewrite.sessions.find(item=>item.id===uiSingle).messages[0].versions[1].referenceImages.length,1);
    await page.locator('dialog').waitFor({state:'hidden'});

    await page.locator('[data-cmd="new"][data-value="story"]').click();
    await page.getByRole('heading',{name:'从一个故事开始'}).waitFor();
    const uiStory=(await read()).sessions[0].id;
    await page.locator('#idea-form [data-reference-picker]').evaluate(element=>{
      const transfer=new DataTransfer();
      const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='),character=>character.charCodeAt(0));
      transfer.items.add(new File([bytes],'拖入参考.png',{type:'image/png'}));
      element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    });
    await page.locator('#idea-form .reference-preview img').waitFor();
    await page.locator('#submit-idea').click();
    await page.locator('[data-cmd="splitPassage"]').click();
    await page.locator('#dialog [name="count"]').fill('2');
    await page.locator('#dialog button[type="submit"]').click();
    const uiOutline=await waitFor(read,s=>s.sessions.find(item=>item.id===uiStory).scenes.length===2);
    assert.equal(uiOutline.sessions.find(item=>item.id===uiStory).messages[0].referenceImages.length,1);
    await page.locator('#feed .reference-gallery img').first().waitFor({state:'visible'});
    const uiScenes=uiOutline.sessions.find(item=>item.id===uiStory).scenes;
    const firstScene=page.locator('#target-'+uiScenes[0].id);
    await page.locator('[data-cmd="storySelection"]').first().click();
    await firstScene.getByRole('checkbox',{name:'选择第 1 幕'}).check();
    await page.getByRole('button',{name:'为所选出图',exact:true}).click();
    await firstScene.locator('.story-illustration img').waitFor({state:'visible'});
    assert.equal(await firstScene.locator('figcaption').textContent(),uiScenes[0].narrative);
    assert.equal(await page.locator('#target-'+uiScenes[1].id+' .story-illustration').count(),0);
    await firstScene.getByRole('button',{name:'修改这张图'}).click();
    await page.getByRole('button',{name:'修改并生成新图'}).waitFor({state:'visible'});
    await page.locator('dialog [data-cmd="close"]').first().click();
    const longRole=(await action({op:'new',mode:'role'})).sid;
    const greeting=Array.from({length:100},(_,index)=>`历史对话第 ${index+1} 行，窗外的天气与角色设定。`).join('\n');
    await action({op:'card',sid:longRole,name:'long-chat.json',data:Buffer.from(JSON.stringify({name:'长对话定位测试',first_mes:greeting})).toString('base64')});
    const longMessage=(await read()).sessions.find(item=>item.id===longRole).messages[0].id;
    const scrollToSession=()=>page.locator(`[data-cmd="switch"][data-value="${longRole}"]`).click();
    const waitAtLatest=()=>page.waitForFunction(()=>{
      const page=document.scrollingElement;
      return page.scrollHeight>page.clientHeight+500&&page.scrollHeight-page.scrollTop-page.clientHeight<10;
    });
    await scrollToSession();
    await page.getByRole('heading',{name:'长对话定位测试',exact:true}).waitFor();
    await waitAtLatest();
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.waitForFunction(()=>document.scrollingElement.scrollTop<5);
    await page.waitForTimeout(150);
    await action({op:'roleMessageEdit',sid:longRole,targetId:longMessage,text:greeting+'\n历史内容更新测试'});
    await page.locator('#target-'+longMessage).getByText('历史内容更新测试',{exact:false}).waitFor({state:'attached'});
    assert.ok(await page.evaluate(()=>document.scrollingElement.scrollTop<50));
    await page.getByRole('button',{name:'最新消息',exact:true}).click();
    await waitAtLatest();
    await page.locator(`[data-cmd="switch"][data-value="${uiStory}"]`).click();
    await scrollToSession();
    await waitAtLatest();
    await page.reload();
    await page.getByRole('heading',{name:'长对话定位测试',exact:true}).waitFor();
    await waitAtLatest();
    assert.deepEqual(errors,[]);
  }
});
