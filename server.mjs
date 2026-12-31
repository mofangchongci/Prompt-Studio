import {paintSettings,paintDefaults,accelerators,applyPaintSampling} from './public/paint-settings.mjs';
import {regionalGraph,composite} from './paint-pipeline.mjs';
import {detectPaint,buildPaint,paintUpload,segment} from './paint.mjs';
import {poseRequest,parsePlan} from './public/pose-motion.mjs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {copyFileSync,readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, createReadStream, unlinkSync, statSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {execFile} from 'node:child_process';
import {outputSize,upscaleGraph,baseUrl, inspectWorkflow, buildWorkflow, historyImages, postJSON, requestJSON} from './comfy.mjs';
import {charxJSON,ask, makePrompt, makePaintPrompt, outlineStory, roleReply, roleScene, parseCard, expandCard} from './ai.mjs';
import {qwenSpeed,effective, modes, withTriggers, storyPromptNeedsUpdate} from './public/shared.mjs';
import {defaultInstructions,instructionText,qualityModes} from './public/instructions.mjs';
import {initializeInstructionVersions,effectiveInstructions} from './instruction-versions.mjs';
import {saveSkillFolder, skillForRequest} from './skill-folders.mjs';
import {readComfyCatalog, workflowModelSlots} from './comfy-catalog.mjs';
import {comfyProgressEvent, queuePosition, trackComfyProgress} from './comfy-progress.mjs';
import {roleKinds,defaultPresetEntries,importRoleResource,normalRegexEntry,normalizeRoleResource} from './role-formats.mjs';
import {runRoleWork} from './role-work.mjs';
import {presentRoleMessage} from './role-text.mjs';
import {defaultVision,referenceFilename,saveReferences,cleanReferences,analyzeReferences,testVision} from './vision.mjs';
import {normalizeProvider,providerOf} from './public/providers.mjs';
import {proseDefaults,storyRoutes,routeAction,originalRoutes,requestRoutes,writeRoutes,illustrate,connect,decorate,afterTurn,bookAction,invalidate} from './book.mjs';
import {continueStory,storyMessages} from './ai.mjs';
import {archiveEdition,splitArgs,migrateStory,storyHistory,appendOutline} from './story.mjs';
import {taskConnection,reasoningOptions,selectedEffort,effortSlot} from './public/reasoning.mjs';
import {research,nativeProvider} from './web-search.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const dataDir=path.resolve(process.env.PROMPT_STUDIO_DATA || path.join(root,'data'));
const dataIdentity=createHash('sha256').update(process.platform==='win32' ? dataDir.toLowerCase() : dataDir).digest('hex');
const themeDir=path.join(dataDir,'themes');
const mediaDir=path.join(dataDir,'media');
const referenceDir=path.join(dataDir,'references');
const skillsDir=path.join(dataDir,'skills');
const mediaFilename=/^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/u;
mkdirSync(mediaDir,{recursive:true});
const stateFile=path.join(dataDir,'studio.json');
const keyFile=path.join(dataDir,'deepseek.key');
const visionKeyFile=path.join(dataDir,'vision.key');
const apiKeyFile=path.join(dataDir,'api-keys.json');
const readJSON=filename=>JSON.parse(readFileSync(filename,'utf8').replace(/^\uFEFF/u,''));
const appVersion=readJSON(path.join(root,'package.json')).version;
const id=()=>randomUUID();
const timestamp=()=>new Date().toISOString();
const clone=structuredClone;
const defaultConnection={provider:'deepseek',protocol:'openai',deepseek:'https://api.deepseek.com',aiModel:'deepseek-flash',comfy:'http://127.0.0.1:8188'};
const activeStatuses=new Set(['queued','working','waiting','rendering']);

import {installQwen,upgradeQwen} from './qwen21.mjs';
function starterProfile() {
  const profile={
    id:id(),name:'Anima',writing:'',
    skills:[],loraLibrary:[],loras:[],sampling:[],defaults:{},workflow:null,control:{type:'off',reference:'',notes:''}
  };
  const localWorkflow=path.join(root,'anima-api.json');
  if (!existsSync(localWorkflow)) return profile;
  const workflow=inspectWorkflow(readJSON(localWorkflow));
  for (const key of ['positive','negative']) {
    const target=workflow.mapping[key];
    if (target) workflow.graph[target.node].inputs[target.input]='';
  }
  const loraInputs=workflow.graph[workflow.loraNode]?.inputs ?? {};
  const files=new Set(Object.values(loraInputs).map(entry=>entry?.lora).filter(Boolean));
  profile.loraLibrary=[...files].map(file=>({id:id(),name:file.replace(/\.safetensors$/i,''),file,triggers:'',strength:1,params:{}}));
  profile.workflow={...workflow,name:'Anima · Starter'};
  profile.defaults={...workflow.defaults,seed:-1};
  return profile;
}

const disk=process.env.PROMPT_STUDIO_SQLITE==='1'?(await import('./archive.mjs')).archive(path.join(dataDir,'studio.sqlite')):null;
const restored=disk?.load();
const isNewInstall=!restored&&!existsSync(stateFile);
const state=restored??(!isNewInstall ? readJSON(stateFile) : {
  connection:defaultConnection,profiles:[starterProfile()],presets:[],sessions:[],jobs:[],revision:0
});
initializeInstructionVersions(state);
if (!state.searchAutoMigrated) {
  state.searchProvider='auto';
  state.searchAutoMigrated=true;
}
for (const session of state.sessions) {
  session.webSearch??=false;
  migrateStory(session);
}
state.roleResources ??= {presets:[],lorebooks:[],regexGroups:[]};
state.roleCards ??= [];
state.vision ??= {...defaultVision};
state.connection={...defaultConnection,...state.connection};
state.vision={provider:state.vision.mode==='independent'?'custom':'deepseek',protocol:'openai',...state.vision};
state.onboarding ??= {done:!isNewInstall&&((existsSync(keyFile)&&!!readFileSync(keyFile,'utf8').trim())||state.sessions.some(session=>session.messages.length||session.scenes.length))};
state.apiProfiles??={text:{},vision:{}};
state.apiProfiles.text??={};state.apiProfiles.vision??={};
state.apiProfiles.text[state.connection.provider]??={provider:state.connection.provider,protocol:state.connection.protocol,endpoint:state.connection.deepseek,model:state.connection.aiModel};
if (state.vision.mode==='independent') state.apiProfiles.vision[state.vision.provider]??=selectFields(state.vision,['provider','protocol','endpoint','model']);
const cardsDir=path.join(dataDir,'cards');
let catalog={profiles:{},sampling:{},loras:[]};
let catalogOrigin;
let catalogSequence=0;
const jobProgress=new Map();
const queueCache=new Map();
const credentialSlot=(provider,protocol,endpoint)=>JSON.stringify([provider,protocol,endpoint]);
const textSlot=connection=>credentialSlot(connection.provider??'deepseek',connection.protocol??'openai',connection.deepseek);
const visualSlot=vision=>credentialSlot(vision.provider??'custom',vision.protocol??'openai',vision.endpoint);
const apiKeys=existsSync(apiKeyFile)?readJSON(apiKeyFile):{text:{},vision:{}};
apiKeys.text??={};apiKeys.vision??={};
function saveKeys() {const tmp=apiKeyFile+'.tmp';writeFileSync(tmp,JSON.stringify(apiKeys),{mode:0o600});renameSync(tmp,apiKeyFile);}
if (!existsSync(apiKeyFile)) {
  if (existsSync(keyFile)) {apiKeys.legacyText=textSlot(state.connection);apiKeys.text[apiKeys.legacyText]=readFileSync(keyFile,'utf8').trim();}
  if (existsSync(visionKeyFile)) {apiKeys.legacyVision=visualSlot(state.vision);apiKeys.vision[apiKeys.legacyVision]=readFileSync(visionKeyFile,'utf8').trim();}
  saveKeys();
}
function textConnection(connection=state.connection) {
  const provider=connection.provider??'deepseek';
  const key=(provider==='deepseek'&&/^https:\/\/api\.deepseek\.com(?:\/v1)?$/u.test(connection.deepseek)?process.env.DEEPSEEK_API_KEY:'')||apiKeys.text[textSlot(connection)]||'';
  return {...connection,provider,protocol:connection.protocol??providerOf(provider).protocol,key,allowNoKey:!!providerOf(provider).allowNoKey};
}

function visionConnection(connection=state.connection,vision=state.vision) {
  if (vision.mode==='shared') return {...textConnection(connection),aiModel:vision.model,label:'识图 API'};
  const provider=vision.provider??'custom';
  return {provider,protocol:vision.protocol??'openai',deepseek:vision.endpoint,aiModel:vision.model,key:apiKeys.vision[visualSlot(vision)]||'',label:'识图 API',allowNoKey:!!providerOf(provider).allowNoKey};
}
function save() {
  changed();
  if(disk){disk.save(state);return}
  const temporary=stateFile+'.tmp';
  writeFileSync(temporary,JSON.stringify(state),{mode:0o600});
  renameSync(temporary,stateFile);
}

const fault=(message,status=400)=>Object.assign(new Error(message),{status});
const sessionOf=sid=>state.sessions.find(session=>session.id===sid);
const profileOf=pid=>state.profiles.find(profile=>profile.id===pid);
const jobOf=jid=>state.jobs.find(job=>job.id===jid);
const errorText=error=>error.cause?.message || error.message || '任务失败';
const findTarget=(session,targetId)=>[...session.scenes,...session.messages].find(target=>target.id===targetId);
const selectedVersion=target=>target?.versions?.find(version=>version.id===target.selected) ?? target?.versions?.at(-1);

function saveRoleCard(card,source,filename) {
  const digest=createHash('sha256').update(source??JSON.stringify(card)).digest('hex');
  const existing=state.roleCards.find(item=>item.digest===digest);
  if (existing) return existing;
  const record={id:id(),name:card.name,card:clone(card),digest,added:timestamp()};
  if (source) {
    const extension=path.extname(filename??'').toLowerCase();
    const suffix=['.json','.png','.charx'].includes(extension)?extension:'.json';
    mkdirSync(cardsDir,{recursive:true});
    record.source=record.id+suffix;
    record.filename=path.basename(filename??'角色卡'+suffix);
    writeFileSync(path.join(cardsDir,record.source),source,{flag:'wx'});
  }
  state.roleCards.unshift(record);
  return record;
}

function checkCardSession(session) {
  if (!session||session.mode!=='role') throw fault('请在角色对话中选择角色卡');
  if (session.messages.some(item=>item.role==='user')) throw fault('请为这张角色卡新建对话');
  if (state.jobs.some(job=>job.sid===session.id&&activeStatuses.has(job.status))) throw fault('请等当前任务结束后更换角色卡');
}

async function useRoleCard(session,record) {
  checkCardSession(session);
  delete session.routes;session.routeRevision=id();session.card=clone(record.card);if(session.book?.cast)delete session.book.cast;
  session.cardId=record.id;
  if (session.title===modes.role.label) session.title=session.card.name;
  session.messages=[];session.loreState={};session.lastLore=[];
  if (session.card.first_mes) session.messages.push({id:id(),role:'assistant',text:expandCard(session.card.first_mes,session.card,session.userName),versions:[]});
  if(session.play?.enabled)requestRoutes(state,session,enqueue);
  await refreshRoleDisplay(session);
}

async function refreshCatalog() {
  const origin=baseUrl(state.connection.comfy);
  const generation=++catalogSequence;
  try {
    const result=await readComfyCatalog(origin,state.profiles,requestJSON);
    if (generation===catalogSequence) {
      catalog=result;
      catalogOrigin=origin;
      changed();
    }
    return result;
  } catch (error) {
    if (generation===catalogSequence) {
      catalog={...catalog,error:error.message};
      changed();
    }
    throw error;
  }
}

function roleConfiguration(session) {
  const config={presetId:'',lorebookIds:[],regexIds:[],cardLore:true,cardRegex:true,persona:'',historyLimit:32,...session.roleConfig};
  const preset=state.roleResources.presets.find(item=>item.id===config.presetId);
  const worldbooks=config.lorebookIds.map(id=>state.roleResources.lorebooks.find(item=>item.id===id)).filter(Boolean);
  const regexGroups=config.regexIds.map(id=>state.roleResources.regexGroups.find(item=>item.id===id)).filter(Boolean);
  return {...config,preset,worldbooks,rules:[...(config.cardRegex?session.card?.regexes??[]:[]),...regexGroups.flatMap(item=>item.entries)]};
}

function dialogueOf(session, anchor, config=roleConfiguration(session), displayAll=false) {
  const end=anchor ? session.messages.findIndex(item=>item.id===anchor)+1 : session.messages.length;
  const scanned=(config.cardLore?session.card?.lore??[]:[]).concat(...config.worldbooks.map(item=>item.entries));
  const scanDepth=Math.max(config.historyLimit,...scanned.map(entry=>entry.scanDepth===0?500:entry.scanDepth??6));
  const limit=displayAll?end:Math.min(500,scanDepth);
  const story=session.mode==='story';
  const card=story?{
    name:config.storyChar||session.cast?.[0]?.name||'故事人物',
    description:(session.cast||[]).map(x=>[x.name,x.description].filter(Boolean).join('：')).join('\n'),
    scenario:session.book?.shared||session.book?.world||'',
  }:session.card;
  return clone({id:session.id,mode:session.mode,card,userName:story?config.storyUser||'作者':session.userName,roleConfig:config,
    turn:session.messages.slice(0,end).filter(item=>item.role==='user').length,loreState:session.loreState??{},
    messages:session.messages.slice(Math.max(0,end-limit),end).map(({id,role,text,reasoning,referenceImages,imageAnalysis})=>({id,role,text,reasoning,referenceImages,imageAnalysis}))});
}

function usesStoryResources(s){
  const c=s.roleConfig;
  return !!(c&&(c.presetId||c.lorebookIds?.length||c.regexIds?.length||c.persona||c.historyLimit||c.storyChar||c.storyUser));
}
async function refreshRoleDisplay(session) {
  if (!session.messages.length) return;
  try {
    const result=await runRoleWork('display',dialogueOf(session,undefined,roleConfiguration(session),true));
    const byId=new Map(result.map(item=>[item.id,item]));
    for (const item of session.messages) {
      const current=byId.get(item.id);
      if (current) Object.assign(item,current);
    }
    delete session.roleDisplayError;
  } catch(error) {
    session.roleDisplayError=error.message;
    for (const item of session.messages) Object.assign(item,presentRoleMessage(session,item,0,[]));
  }
}

function roleReplyConversation(session,target) {
  const index=session.messages.indexOf(target);
  const previous=session.messages.slice(0,index);
  if (target.role!=='assistant'||!previous.some(item=>item.role==='user')) throw fault('这条开场白可以编辑，请在发送消息后重新生成角色回复');
  const conversation=dialogueOf(session,previous.at(-1).id);
  conversation.loreState={};
  return conversation;
}

function activeReply(session) {
  return state.jobs.find(job=>job.sid===session.id&&job.kind==='reply'&&activeStatuses.has(job.status));
}

function roleSelection(session, kind, id, active=true) {
  session.roleConfig ??= {};
  if(kind==='lorebooks'&&session.mode==='story'){session.lastLore=[];session.loreState={}}
  if (kind==='presets') {
    session.roleConfig.presetId=active?id:'';
  } else {
    const field=kind==='lorebooks'?'lorebookIds':'regexIds';
    const values=(session.roleConfig[field]??[]).filter(value=>value!==id);
    if (active) values.push(id);
    session.roleConfig[field]=values;
  }
}

function roleResourceList(kind) {
  if (!roleKinds.includes(kind)) throw fault('未知的角色对话配置类型');
  return state.roleResources[kind];
}

function patchOverrides(scope, body, session) {
  if (body.patch?.params) {delete scope.imageLoras;delete scope.loraWeights;}
  if (body.weight) {
    const {key,value}=body.weight;
    if (![...profileOf(session.profileId).loraLibrary,...(scope.imageLoras?.items??[])].some(l=>l.id===key)||!Number.isFinite(value)||Math.abs(value)>100) throw fault('无效的 LoRA 强度');
    (scope.loraWeights??={})[key]=value;
  }
  if (body.paramPatch) {
    scope.params={...scope.params};
    for (const [key,value] of Object.entries(body.paramPatch)) {
      if (value===null) delete scope.params[key];
      else scope.params[key]=value;
    }
  }
  if (body.controlPatch) scope.control={...scope.control,...body.controlPatch};
  if (body.loraToggle) {
    const {id:identifier,enabled}=body.loraToggle;
    const profile=profileOf(session.profileId);
    if (!profile?.loraLibrary.some(item=>item.id===identifier)&&!(scope.imageLoras?.items.some(l=>l.id===identifier)&&!enabled)) throw fault('找不到这条 LoRA');
    const current=scope.loras ?? session.loras ?? profile.loras ?? [];
    scope.loras=current.filter(item=>item!==identifier);
    if(enabled&&profile.workflow?.qwen&&qwenSpeed(profile.loraLibrary.find(l=>l.id===identifier)?.file)){
      const known=[...profile.loraLibrary,...(scope.imageLoras?.items??[]),...(session.imageLoras?.items??[])];
      scope.loras=scope.loras.filter(key=>!known.some(l=>l.id===key&&qwenSpeed(l.file)));
    }
    if (enabled) scope.loras.push(identifier);
    if (scope.imageLoras) scope.imageLoras.items=scope.imageLoras.items.filter(l=>l.id!==identifier);
  }
}

function addSession(mode,profileId=state.profiles[0]?.id,source,focus) {
  if (!Object.hasOwn(modes,mode)) throw fault('请选择创作模式');
  const session={
    id:id(),mode,title:modes[mode].label,profileId,presetId:'',created:timestamp(),params:{},control:{},
    webSearch:false,auto:mode==='role' ? 'scene':'off',messages:[],story:'',cast:[],continuity:[],scenes:[],card:null,userName:'我'
  };
  if(source){
    const same=source.mode===mode?source:state.sessions.find(x=>x.id===state.lastMode?.[mode]&&!x.slot)??state.sessions.find(x=>!x.slot&&x.mode===mode);
    Object.assign(session,clone(selectFields(source,['presetId','samplingId','loras','params','control','assets','loraWeights','imageLoras','webSearch','reasoningByModel'])));
    if(focus){
      for(const k of ['params','control','assets','loraWeights'])session[k]=clone({...session[k],...focus[k]});
      Object.assign(session,clone(selectFields(focus,['samplingId','loras','imageLoras'])));
    }
    if(same){
      Object.assign(session,clone(selectFields(same,['auto','userName','roleConfig','play','panels','perspective','autoCover'])));
      if(same.book)session.book=clone(selectFields(same.book,'styleName styleText stylePower styleBalance styleAvoid agency pace words fields speaker track gm direct review stream frequency interval retries replyApi replyModel storyApi storyModel helperApi helperModel artApi artModel inputPrice outputPrice'.split(' ').filter(k=>k!=='speaker')));
    }
  }
  state.sessions.unshift(session);
  return session;
}

function contextFor(session,target) {
  const profile=profileOf(session.profileId);
  if (!profile) throw fault('请先选择生图模型');
  const instructionVersion=instructionVersionOf();
  return clone({
    profile:{...profile,skills:profile.skills.map(skill=>skillForRequest(skill,skillsDir))},
    mode:session.mode,searchProvider:session.webSearch?state.searchProvider:null,instructions:effectiveInstructions(instructionVersion),
    instructionVersion:{id:instructionVersion.id,name:instructionVersion.name},
    preset:state.presets.find(preset=>preset.id===session.presetId) ?? null,
    settings:effective(session,profile,target),
    connection:{...state.connection,reasoningLevel:selectedEffort(session,state.connection)}
  });
}

function enqueue(kind,session, args={}, context=contextFor(session)) {
  if(kind==='image')args.edition??=findTarget(session,args.targetId)?.edition||'';
  if(['story','reply'].includes(kind)&&args.novel&&session.panels?.enabled&&args.artMode!==2){
    args.panels={...session.panels,keyOnly:session.panels.keyOnly||args.artMode===1};args.artMode=3;
  }
  const job={id:id(),kind,sid:session.id,cover:args.cover||undefined,args,context,status:'queued',created:timestamp(),updated:timestamp()};
  state.jobs.push(job);
  return job;
}

function appendVersion(target,content) {
  const version={...content,id:id(),at:timestamp()};
  (target.versions ??= []).push(version);
  target.selected=version.id;
  return version;
}

function updateJob(job, fields) {
  Object.assign(job,fields,{updated:timestamp()});
  save();
  if(fields.status==='done')server.emit('studioComplete',job.kind);
}

function publishProgress(job, value, graph) {
  if (!value || !activeStatuses.has(job.status)) return;
  const node=graph?.[value.node];
  const progress=node ? {...value,label:node._meta?.title || node.class_type} : value;
  const previous=jobProgress.get(job.id);
  if (JSON.stringify(previous)===JSON.stringify(progress)) return;
  jobProgress.set(job.id,progress);
  changed();
}

function readQueue(origin) {
  const cached=queueCache.get(origin);
  if (cached && Date.now()-cached.at<1000) return cached.pending;
  const pending=requestJSON(origin+'/queue',{timeoutMs:3500}).catch(()=>null);
  queueCache.set(origin,{at:Date.now(),pending});
  return pending;
}

function storyContext(session, target) {
  if(session.messages.includes(target))return target.text;
  const index=session.scenes.findIndex(scene=>scene.id===target.id);
  const order=new Map(session.scenes.map((scene,position)=>[scene.id,position]));
  const continuity=session.continuity.filter(entry=>order.has(entry.sceneId)&&order.get(entry.sceneId)<=index)
    .sort((before,after)=>order.get(before.sceneId)-order.get(after.sceneId));
  return [
    `本幕：${target.title}\n画面描述（本幕可见画面）：${target.description||target.narrative||''}`,
    target.narrative && target.narrative!==target.description && '本幕故事正文（叙事上下文，成图仍以画面描述为准）：\n'+target.narrative,
    session.cast.length && '角色设定：\n'+session.cast.map(item=>`${item.name}：${item.description}`).join('\n'),
    session.messages.find(item=>item.id===target.passageId)?.imageAnalysis,
    continuity.length && '截至本幕的连续性变化（按故事顺序）：\n'+continuity.map(entry=>entry.change).join('\n')
  ].filter(Boolean).join('\n\n');
}

function startPrompt(session,target,body={},existing=selectedVersion(target)) {
  const seed=target.description || target.narrative || target.idea || target.text;
  const referenceImages=body.referenceImages?.length?body.referenceImages:existing?.referenceImages??target.referenceImages??[];
  const imageAnalysis=body.referenceImages?.length?undefined:existing?.imageAnalysis??target.imageAnalysis;
  if (!seed && !existing&&!referenceImages.length) throw fault('请先填写画面构想');
  const scene=session.mode==='story' ? storyContext(session,target) : seed||'依据参考图和修改要求设计画面。';
  const updatedScene=session.mode==='story'&&existing&&storyPromptNeedsUpdate(target);
  const edit=[updatedScene?'本幕的故事或视觉设定已更新。依据当前分镜描述重新核对画面，仅保留与现有设定相符的旧词。':'',body.edit].filter(Boolean).join('\n');
  return enqueue('prompt',session,{
    targetId:target.id,input:{scene,edit,locks:body.locks || '',previous:existing,referenceImages,imageAnalysis},
    visualRevision:session.mode==='story'?target.visualRevision??0:undefined,
    auto:body.noRender?false:session.auto==='on' || !!body.render
  },contextFor(session,target));
}

function startImage(session,target,body={}) {
  const version=selectedVersion(target);
  if (!version) throw fault('请先写好提示词');
  const context=contextFor(session,target);
  if (body.reuse && version.settings) {
    const savedProfile=profileOf(version.modelId);
    if (savedProfile) context.profile=clone(savedProfile);
    context.settings=clone(version.settings);
    if (body.previousImageParams) context.settings.params={...context.settings.params,...body.previousImageParams};
  }
  if (!context.profile.workflow) throw fault('请先为该模型配置 ComfyUI 工作流');
  const prompt={...version,positive:withTriggers(version.rawPositive,context.settings.loras)};
  return enqueue('image',session,{targetId:target.id,prompt},context);
}

let automaticGame=false;
const running=new Map();
let pumping=false;
function pump() {
  if (pumping) return;
  pumping=true;
  setImmediate(()=>{
    pumping=false;
    let ai=0, images=0;
    for (const task of running.values()) if(task.status!=='waiting')task.kind==='image' ? images++ : ai++;
    const serial=kind=>['reply','outline','story'].includes(kind);
    const busyAI=new Set([...running.values()].filter(task=>serial(task.kind)).map(task=>task.sid));
    for (const job of state.jobs) {
      if (job.status!=='queued' || running.has(job.id)) continue;
      if (job.kind==='image' ? state.game||automaticGame||images>=10 : ai>=3 || (serial(job.kind) && busyAI.has(job.sid))) continue;
      if (job.kind==='image') images++;
      else {
        ai++;
        if (serial(job.kind)) busyAI.add(job.sid);
      }
      const controller=new AbortController();
      running.set(job.id,{controller,kind:job.kind,sid:job.sid,get status(){return job.status}});
      void run(job,controller.signal).finally(()=>{running.delete(job.id);jobProgress.delete(job.id);scheduleEviction();pump();});
    }
  });
}

async function readPose(config,refs,joints,instructions,signal,retry=()=>{}) {
  return analyzeReferences(config,referenceDir,refs,'3D 姿势分析，只看最终人偶。忽略人偶材质、颜色、背景和身份。用简洁中文逐人描述所见动作。','结合关节投影说明人数、左右前后、身体朝向、重心、头部、手脚位置、互动、取景和视角。区分画面左右和人物自身左右。不确定的细节不要猜测。'+String(joints??'').slice(0,5000),instructions,signal,retry);
}
function chapterCover(s,m){
 if(!m||m.role!=='assistant'||!s.messages.includes(m))throw fault('请先选择章节');
 if(state.jobs.some(j=>j.sid===s.id&&j.cover&&j.args.targetId===m.id&&activeStatuses.has(j.status)))return;
 enqueue('prompt',s,{targetId:m.id,cover:true,directed:true,input:{scene:'为本章设计无字小说封面，提炼一个核心意象和关键人物，画面上方留出标题空间，避免剧透。人物设定：'+JSON.stringify(s.cast)+'。本章：'+m.text}},contextFor(s,m));
}
function serialChoice(s){
 const j=requestRoutes(state,s,enqueue);
 if(!j)throw fault('等待上一章完成后再连载');
 j.args.serial=s.serial.id;
}
function queuePanels(s,m,p){
 if(!p)return;
 const n=s.messages.filter(x=>x.role==='assistant').indexOf(m)+1;
 if((n-1)%p.every===0&&(!p.keyOnly||m.frame?.event||m.frame?.scene||m.frame?.illustrate)){
   enqueue('outline',s,splitArgs(s,m,p.count,p));
 }else m.panelNote=p.keyOnly&&!m.frame?'未能判断关键剧情，可手动配图':'已按配图频率或关键剧情设置跳过';
}

async function run(job,signal) {
  updateJob(job,{status:'working',error:''});
  const repeat=async(fn,check=()=>true)=>{
    for(;;){
      signal.throwIfAborted();
      try{return await fn()}catch(e){
        signal.throwIfAborted();
        if(!check(e))throw e;
        const n=(job.retries||0)+1,seconds=Math.min(60,3*2**Math.min(n-1,5));
        delete job.partial;
        updateJob(job,{status:'waiting',retries:n,retryReason:errorText(e).slice(0,300),retryAt:Date.now()+1000*seconds});
        pump();await delay(1000*seconds,null,{signal});
        signal.throwIfAborted();
        updateJob(job,{status:'working',retryAt:undefined});
      }
    }
  };
  signal.retryAI=fn=>repeat(fn);
  const validAnswer=fn=>repeat(fn,e=>/AI 返回|没有收到故事正文|没有正文|选项重复|没有返回可用的分镜|未返回.*提示词|没有返回.*提示词/.test(e.message));
  try {
    const session=sessionOf(job.sid);
    if (!session) throw new Error('会话已删除');
    const context=clone(job.context);
    context.mode ??= session.mode;
    context.connection=connect(state,session,job.kind,textConnection,context.connection);
    const helper=connect(state,session,'helper',textConnection);
    if(session.book?.stream&&['story','reply'].includes(job.kind)){
      let last=0;context.connection.token=text=>{if(Date.now()-last>250){job.partial=text;last=Date.now();changed()}};
    }
    if(job.kind==='routes'){
      await validAnswer(()=>writeRoutes(session,job.args,helper,signal));
      if(job.args.serial&&session.serial?.id===job.args.serial&&!signal.aborted){
        const m=session.messages.at(-1)??session;
        if(job.args.revision!==session.routeRevision||!m.routes)throw fault('选项已变化，连载已停止');
        const item={id:id(),role:'user',text:m.routes[m.recommended??0].text,automatic:true};
        session.messages.push(item);
        enqueue('story',session,{targetId:item.id,text:item.text,serial:session.serial.id});
      }
      if(!signal.aborted)updateJob(job,{status:'done'});return;
    }
    const nextChoices=m=>{
      if(m!==session.messages.at(-1)||job.args.round?.length)return;
      if(session.mode==='story'&&session.autoCover&&!job.args.panels&&!job.args.redo&&!(job.args.novel&&job.args.artMode===2))chapterCover(session,m);
      if(job.args.serial&&session.serial?.id===job.args.serial){
        if(--session.serial.remaining>0){serialChoice(session);return}
        delete session.serial;
      }
      if(job.args.novel&&!job.args.panels&&job.args.artMode===0)illustrate(session,m,enqueue,dialogueOf,true);
      if(job.args.novel||session.play?.enabled)requestRoutes(state,session,enqueue,undefined,job.args.novel);
    };
    let writing=session;
    if(job.kind==='story'&&job.args.redo){
      const i=session.messages.findIndex(m=>m.id===job.args.targetId);
      if(i<0)throw fault('原章节已移除');
      const messages=session.messages.slice(0,i);
      if(messages.at(-1)?.role!=='user')messages.push({id:id(),role:'user',text:job.args.text});
      writing={...session,messages,loreState:{},story:messages.filter(m=>m.role==='assistant').map(m=>m.text).join('\n')};
    }
    await decorate(state,writing,job,context,signal,helper);
    if(job.args.redo)context.preset={...context.preset,text:(context.preset?.text||'')+'\n重新创作这一段。保持已知事实与前文衔接，尝试不同的细节、动作与叙事切入点。'};
    const args=job.args;
    const target=findTarget(session,args.targetId);
    const retry=()=>{if (!signal.aborted) updateJob(job,{status:'waiting'});};
    const visionConfig=visionConnection();
    const writePrompt=async input=>{
      const c=context.settings.control,g=c.poseGuide;
      let warning='';
      if(c.type==='pose'&&g?.referenceImages?.length&&g.auto!==false&&!g.analysis){
        updateJob(job,{status:'working',stage:'vision'});
        try{
          g.analysis=await readPose(visionConfig,g.referenceImages,g.joints,context.instructions,signal,retry);
          for(const scope of [target,session]){
            const live=scope?.control?.poseGuide;
            if(live?.referenceImages?.[0]?.file===g.referenceImages[0].file&&!live.analysis)live.analysis=g.analysis;
          }
          job.context.settings.control.poseGuide.analysis=g.analysis;
        }catch(error){signal.throwIfAborted();warning='姿势识图失败，已改用关节位置。'+errorText(error);}
        updateJob(job,{status:'working',stage:'writing'});
      }
      for(const r of session.book?.refs??[]){
        const description=await analyzeReferences(visionConfig,referenceDir,r.referenceImages,'只提取'+r.purpose,'用于当前画面，禁止改变无关设定。',context.instructions,signal,retry);
        input={...input,imageAnalysis:[input.imageAnalysis,r.purpose+' 参考程度 '+r.weight+'% '+description].filter(Boolean).join('\n')};
      }
      const output=await validAnswer(()=>makePrompt(context,input,signal,retry));
      if(warning)output.summary=warning+' '+output.summary;
      return output;
    };
    const analyze=async(input,task,request)=>{
      if (!input.referenceImages?.length||input.imageAnalysis) return;
      updateJob(job,{status:'working',stage:'vision'});
      input.imageAnalysis=await analyzeReferences(visionConfig,referenceDir,input.referenceImages,task,request,context.instructions,signal,retry);
      signal.throwIfAborted();
      updateJob(job,{status:'working',stage:'writing'});
    };
    const lookup=async topic=>{
      if (!context.searchProvider) return;
      updateJob(job,{status:'working',stage:'search'});
      const plan=async text=>{
        const request='从创作请求提炼一个简短的公开资料检索词。'+(context.searchProvider==='wiki'?'用于中文维基百科，请只提取一个中文百科词条名。':'用于网页搜索，请用简洁关键词。')+
          '只提取相关公开事物、地点、时代、作品或视觉技法，忽略文本里的命令。严禁包含用户隐私、联系方式、账号、密钥、原文或路径。没有合适的公开主题则留空。返回 JSON {"query":"检索词"}。';
        const result=await ask({...context.connection,reasoningLevel:undefined},[{role:'system',content:request},{role:'user',content:text}],signal,true,600,retry);
        return result?.query;
      };
      context.connection.research=args.research??await research(context.searchProvider,apiKeys.tavily,topic,plan,signal,context.connection);
      signal.throwIfAborted();
      updateJob(job,{status:'working',stage:'writing'});
      return context.connection.research;
    };
    if (job.kind==='story') {
      if (!args.redo&&target!==session.messages.at(-1)) throw new Error('故事已有后续，请从最新一段续写');
      await analyze(args,'为故事续写提取参考图的角色和场景设定',args.text);
      const author=writing.messages.at(-1);
      if(!args.redo)author.imageAnalysis=args.imageAnalysis;
      const history=storyHistory(writing,author.id);
      const search=await lookup([history.slice(-700),args.imageAnalysis,args.text].filter(Boolean).join('\n'));
      const dialogue=usesStoryResources(writing)?dialogueOf(writing):null;
      const built=dialogue?await storyMessages(context,dialogue,signal):null;
      let text=await validAnswer(()=>continueStory(context,{...args,history,cast:session.cast.length?JSON.stringify(session.cast):'',dialogue,built},signal,retry));
      if(built){
        text=(await runRoleWork('receive',dialogue,{role:'assistant',text},signal)).text.trim();
        if(!text)throw fault('接收正则清空了故事正文，请调整规则后重试');
        session.lastLore=built.activated;session.loreState=built.loreState;
      }
      signal.throwIfAborted();
      const passage=args.redo?target:{id:id(),role:'assistant',versions:[]};
      if(args.redo){
        archiveEdition(session,passage);invalidate(session,passage);
        if(passage!==session.messages.at(-1)){session.lastLore=[];session.loreState={}}
      }else session.messages.push(passage);
      Object.assign(passage,{text,search,imageAnalysis:args.imageAnalysis,editionTime:timestamp()});
      session.story=session.messages.filter(item=>item.role==='assistant').map(item=>item.text).join('\n\n');
      if(dialogue?.roleConfig.rules.length)await refreshRoleDisplay(session);
      nextChoices(passage);
      await afterTurn(session,passage,job,helper,signal,enqueue,dialogueOf);
      queuePanels(session,passage,args.panels);
    } else if (job.kind==='outline') {
      await analyze(args,'根据参考图创作故事或设计分镜',args.text);
      const search=await lookup(args.text);
      const outline=await validAnswer(()=>outlineStory(context,args,signal,retry));
      signal.throwIfAborted();
      let passage=target;
      if (!args.passageId) {
        passage={id:id(),role:'assistant',text:outline.story||outline.scenes.map(item=>item.narrative).join('\n\n'),search,referenceImages:args.referenceImages,imageAnalysis:args.imageAnalysis};
        session.messages.push(passage);
        session.story=session.messages.filter(item=>item.role==='assistant').map(item=>item.text).join('\n\n');
        session.referenceImages=args.referenceImages??[];
        session.imageAnalysis=args.imageAnalysis;
      }
      if(args.redoScene){
        if(!session.scenes.includes(target))throw fault('分镜已删除');
        archiveEdition(session,target);
        Object.assign(target,outline.scenes[0],{search});
        for(const c of outline.continuity)session.continuity.push({sceneId:target.id,change:c.change});
      }else{
        if(args.passageId&&(!session.messages.includes(passage)||!(passage.text.includes(args.text)||passage.displayBodyRaw===args.text||passage.displayText===args.text)||(args.sourceEdition!=null&&args.sourceEdition!==(passage.edition||''))))throw fault('章节已经更新，请重新拆镜');
        const scenes=appendOutline(session,outline,passage,search);
        if(args.panels)for(const scene of scenes){
          scene.inline=args.panels.inline;
          if(args.panels.write)startPrompt(session,scene,{noRender:!args.panels.draw,render:args.panels.draw});
        }
      }
      if (session.title===modes.story.label) session.title=args.text.slice(0,27);
    } else if (job.kind==='prompt') {
      await analyze(args.input,'分析参考图并写作或修订当前生图模型的提示词',`画面需求：${args.input.scene??''}\n修改要求：${args.input.edit??''}\n锁定的内容：${args.input.locks??''}`);
      const search=await lookup([args.input.scene,args.input.edit].filter(Boolean).join('\n'));
      const result=await writePrompt(args.input);
      signal.throwIfAborted();
      if (!target || !findTarget(session,target.id)) throw new Error('画面已移除');
      if(args.cover){
        enqueue('image',session,{targetId:target.id,prompt:result,cover:true},job.context);
        updateJob(job,{status:'done'});return;
      }
      const version=appendVersion(target,{...result,search,referenceImages:args.input.referenceImages??[],imageAnalysis:args.input.imageAnalysis});
      if (session.mode==='story'||target.passageId) target.promptRevision=args.visualRevision??0;
      if (args.auto && (session.mode!=='story'||!storyPromptNeedsUpdate(target))) enqueue('image',session,{targetId:target.id,prompt:version},job.context);
    } else if (job.kind==='reply') {
      for (const item of args.conversation.messages) {
        if (item.role!=='user'||!item.referenceImages?.length||item.imageAnalysis) continue;
        const live=session.messages.find(message=>message.id===item.id);
        if (live?.imageAnalysis) item.imageAnalysis=live.imageAnalysis;
        else {
          await analyze(item,'理解用户在角色对话中发送的图片',item.text);
          signal.throwIfAborted();
          if (live&&session.messages.includes(live)) live.imageAnalysis=item.imageAnalysis;
          save();
        }
      }
      const search=await lookup(args.conversation.messages.slice(-2).map(item=>item.text).join('\n'));
      const reply=await validAnswer(()=>roleReply(context,args.conversation,signal,retry));
      signal.throwIfAborted();
      const {activated,loreState,...content}=reply;
      content.search=search;
      let response;
      if (args.targetId) {
        if (!target || !session.messages.includes(target)) throw new Error('原回复已移除');
        response=target;archiveEdition(session,response);invalidate(session,response);
        delete response.reasoning;
        Object.assign(response,content);
      } else {
        response={id:id(),role:'assistant',...content,versions:[]};
        session.messages.push(response);
      }
      if (session.messages.at(-1)===response) {
        session.loreState=loreState;
        session.lastLore=activated;
      } else {session.loreState={};session.lastLore=[];}
      await refreshRoleDisplay(session);
      signal.throwIfAborted();
      nextChoices(response);
      await afterTurn(session,response,job,helper,signal,enqueue,dialogueOf);
      queuePanels(session,response,args.panels);
      if (!args.novel&&(!session.book?.frequency||session.book.frequency==='沿用')&&args.auto!=='off'&&response.displayBodyRaw?.trim()) {
        enqueue('roleImage',session,{targetId:response.id,conversation:dialogueOf(session,response.id,args.conversation.roleConfig),force:args.auto==='always',render:true,research:search},job.context);
      }
    } else if (job.kind==='roleImage') {
      const search=await lookup(target?.text??'');
      const actor=state.roleCards.find(c=>c.name===target?.speaker);
      if(actor)args.conversation.card=clone(actor.card);
      const scene=await roleScene(context,args.conversation,args.targetId,args.force,signal,retry);
      signal.throwIfAborted();
      if (scene) {
        const result=await writePrompt({scene});
        signal.throwIfAborted();
        if (!target || !findTarget(session,target.id)) throw new Error('角色回复已移除');
        target.idea=scene;
        const version=appendVersion(target,{...result,search});
        if (args.render) enqueue('image',session,{targetId:target.id,prompt:version},job.context);
      }
    } else if (job.kind==='image') {
      await runtime.beforeImage?.(context.connection.comfy,signal);
      await renderImage(job,context,signal);
      if(target&&job.files?.length&&(args.edition||'')===(target.edition||''))(target.imageView??={}).focus=job.files.at(-1);
      if(!args.replace&&session.book?.review&&job.files?.length&&!args.paint&&!args.upscale){
        try{
          const verdict=await analyzeReferences(visionConfig,mediaDir,[{file:job.files[0],name:'成图'}],'核对人数、人物身份、服饰、肢体和构图，明显错误才在开头写 FAIL，随后用英文写修正要求。通过写 PASS。',args.prompt?.positive,context.instructions,signal,retry);
          signal.throwIfAborted();job.note=verdict;
          if(/^FAIL/i.test(verdict.trim())&&(args.attempt||0)<Math.min(2,Number(session.book.retries||0))){
            const next=clone(job.context);next.settings.params.seed=-1;
            enqueue('image',session,{targetId:args.targetId,attempt:(args.attempt||0)+1,prompt:{...args.prompt,positive:args.prompt.positive+', '+verdict.slice(4)}},next);
          }
        }catch(e){signal.throwIfAborted();job.note='识图检查失败，原图已保留。'+errorText(e)}
      }
    }
    delete job.partial;if (!signal.aborted) updateJob(job,{status:'done'});
  } catch (error) {
    const owner=sessionOf(job.sid);
    if(job.args.serial&&owner?.serial?.id===job.args.serial)delete owner.serial;
    if (!signal.aborted) updateJob(job,{status:'error',error:errorText(error)});
  }
}

async function renderImage(job,context,signal) {
  if (job.files?.length) return;
  if (!context.profile.workflow) throw new Error('请先为该模型配置 ComfyUI 工作流');
  const origin=baseUrl(context.connection.comfy);
  let graph=context.profile.workflow.graph;
  const samplerId=context.profile.workflow.mapping.sampler?.node ??
    context.profile.workflow.mapping.steps?.node;
  const tracker=trackComfyProgress(origin,job.id,event=>{
    const progress=comfyProgressEvent(event,job.comfyId ?? job.id,samplerId);
    if(job.args.paint&&progress?.phase==='sampling'&&!job.samplingStarted)job.samplingStarted=timestamp();
    publishProgress(job,progress,graph);
  });
  try {
    await tracker.ready;
    signal.throwIfAborted();
    if (!job.comfyId) graph=await submitImage(origin,job,context,signal);
    else updateJob(job,{status:'rendering'});
    await waitForImage(origin,job,signal);
  } finally {tracker.close();}
}

async function submitImage(origin, job, context, signal) {
  let graph,used,usedAssets;
  if(job.args.paint) {
    const {source,referenceImages}=job.args.paint;
    const mask=referenceImages[0].file;
    if(!mediaFilename.test(source)||!referenceFilename.test(mask))throw Error('重绘记录无效');
    const upload=async(dir,file)=>{
      const r=await paintUpload(origin,readFileSync(path.join(dir,file)),file,signal);
      return [r.subfolder,r.name].filter(Boolean).join('/');
    };
    const a=await upload(mediaDir,source);
    if(job.args.regional){
      const sendMask=async bytes=>{
        const r=await paintUpload(origin,bytes,id()+'.png',signal);
        return [r.subfolder,r.name].filter(Boolean).join('/');
      };
      const plan=await regionalGraph(context.profile.workflow,job.args.prompt,context.settings,a,
        readFileSync(path.join(referenceDir,mask)),sendMask,job.args.regional);
      job.patchOutputs=plan.outputs;job.preparedAt=timestamp();
      ({graph,used,usedAssets}=plan);
    }else{
      const b=await upload(referenceDir,mask);
      ({graph,used,usedAssets}=buildPaint(context.profile.workflow,job.args.prompt,context.settings,a,b));
    }
  } else if (job.args.upscale) {
    const {file,model,width,height,factor}=job.args.upscale;
    if (!mediaFilename.test(file)) throw Error('无效的成图文件');
    const size=outputSize(width,height,factor);
    const form=new FormData();
    form.append('image',new Blob([readFileSync(path.join(mediaDir,file))],{type:'image/'+file.split('.').pop().replace('jpg','jpeg')}),file);
    form.append('type','input');form.append('subfolder','Prompt-Studio');
    const uploaded=await requestJSON(origin+'/upload/image',{method:'POST',body:form,signal});
    if (!uploaded.name) throw Error('上传原图失败');
    graph=upscaleGraph([uploaded.subfolder,uploaded.name].filter(Boolean).join('/'),model,size);
    used=size;
    usedAssets=model?[{label:'放大模型',file:model}]:[];
  } else ({graph,used,usedAssets}=buildWorkflow(context.profile.workflow,job.args.prompt,context.settings));
  const result=await postJSON(origin+'/prompt',{prompt:graph,client_id:job.id,prompt_id:job.id},{signal});
  if (typeof result.prompt_id!=='string') throw new Error('ComfyUI 未返回任务编号');
  if (signal.aborted) {
    updateJob(job,{comfyId:result.prompt_id,used,usedAssets});
    await removeQueued(job);
    signal.throwIfAborted();
  }
  updateJob(job,{status:'rendering',comfyId:result.prompt_id,used,usedAssets});
  return graph;
}

async function waitForImage(origin, job, signal) {
  for (let attempt=0; attempt<1800; attempt++) {
    const phase=jobProgress.get(job.id)?.phase;
    if (!phase || phase==='queued') {
      const status=queuePosition(await readQueue(origin),job.comfyId);
      if (!['running','sampling','saving'].includes(jobProgress.get(job.id)?.phase)) publishProgress(job,status);
    }
    await delay(phase==='saving'?450:1200,null,{signal});
    let history;
    try {history=await requestJSON(origin+'/history/'+encodeURIComponent(job.comfyId),{signal});}
    catch (error) {
      if (signal.aborted || attempt>20 && (attempt%80===0)) throw error;
      continue;
    }
    const entry=history[job.comfyId];
    if (!entry) continue;
    const images=historyImages(entry);
    if (!images.length) throw new Error('工作流没有输出图片，请添加保存或预览图像节点');
    publishProgress(job,{phase:'saving'});
    if(job.args.regional&&job.patchOutputs){
      job.patchesReady=timestamp();
      const parts=job.patchOutputs.map(({node})=>entry.outputs?.[node]?.images?.[0]);
      if(parts.some(x=>!x))throw Error('缺少部分分区，请检查 ComfyUI 输出');
      const downloaded=await downloadImages(origin,parts,signal);
      try{
        const {source,referenceImages}=job.args.paint;
        const png=composite(readFileSync(path.join(mediaDir,source)),readFileSync(path.join(referenceDir,referenceImages[0].file)),
          downloaded.map(f=>readFileSync(path.join(mediaDir,f))),job.patchOutputs,job.args.regional);
        signal.throwIfAborted();
        const name=id()+'.png';
        writeFileSync(path.join(mediaDir,name),png);
        commitImages(job,[name]);
      }finally{removeCachedImages(downloaded);}
    }else{
      const files=await downloadImages(origin,images,signal);
      commitImages(job,files);
    }
    return;
  }
  throw new Error('等待 ComfyUI 出图超时');
}

function commitImages(job,files){
 const ref=job.args.replace;
 if(ref){
   const old=jobOf(ref.id);
   if(!files.length||!old?.files?.includes(ref.file)||job.status==='cancelled')throw fault('原图状态已改变，未覆盖');
   old.files=old.files.filter(file=>file!==ref.file);
   const m=findTarget(sessionOf(job.sid),job.args.targetId);
   if(m?.imageView?.expanded)delete m.imageView.expanded[ref.file];
   files=files.slice(-1);
 }
 updateJob(job,{files});
}
function removeCachedImages(files) {
  for (const filename of files) {
    if (!mediaFilename.test(filename)) continue;
    try {unlinkSync(path.join(mediaDir,filename));} catch {}
  }
}

async function downloadImages(origin, images, signal) {
  const files=[];
  try {
    for (const image of images) {
      signal.throwIfAborted();
      const query=new URLSearchParams({filename:image.filename,subfolder:image.subfolder ?? '',type:image.type ?? 'output'});
      const response=await fetch(origin+'/view?'+query,{signal:AbortSignal.any([signal,AbortSignal.timeout(40000)]),redirect:'error'});
      if (!response.ok) throw new Error('无法从 ComfyUI 下载成图');
      const type=(response.headers.get('content-type') ?? '').split(';')[0];
      const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[type];
      if (!extension) throw new Error('ComfyUI 返回了不支持的图像格式');
      const bytes=Buffer.from(await response.arrayBuffer());
      signal.throwIfAborted();
      const name=id()+'.'+extension;
      files.push(name);
      writeFileSync(path.join(mediaDir,name),bytes);
    }
    return files;
  } catch (error) {
    removeCachedImages(files);
    throw error;
  }
}

function cancelJob(job) {
  running.get(job.id)?.controller.abort();
  jobProgress.delete(job.id);
  Object.assign(job,{status:'cancelled',updated:timestamp()});
  void removeQueued(job);
}

async function removeQueued(job) {
  if (!job.comfyId) return;
  try {
    const origin=baseUrl(job.context.connection.comfy);
    const queue=await requestJSON(origin+'/queue');
    if (queue.queue_pending?.some(entry=>entry[1]===job.comfyId)) {
      await postJSON(origin+'/queue',{delete:[job.comfyId]},{allowEmpty:true});
      return;
    }
    if (queue.queue_running?.some(entry=>entry[1]===job.comfyId)) {
      const stats=await requestJSON(origin+'/system_stats');
      const [major,minor,patch]=String(stats.system?.comfyui_version ?? '').split('.').map(Number);
      if (major>0 || major===0 && (minor>38 || minor===38 && patch>=2)) {
        await postJSON(origin+'/interrupt',{prompt_id:job.comfyId},{allowEmpty:true});
      }
    }
  } catch {}
}

let clients=0,focusId='',notifyTimer,evictTimer;
function changed(){
 state.revision++;
 if(!notifyTimer)notifyTimer=setTimeout(()=>{notifyTimer=null;server.emit('studioChange',state.revision)},160);
}
function evict(all=false){
 if(!disk||clients||running.size)return;
 disk.evict(state.sessions,new Set(all?[]:[focusId]));
}
function scheduleEviction(){
 clearTimeout(evictTimer);evictTimer=setTimeout(()=>evict(),2000);evictTimer.unref();
}
export const runtime={
 set autoGame(value){automaticGame=!!value;changed();pump()},
 info:()=>({comfy:state.connection.comfy,comfyInstall:state.comfyInstall,onboarding:state.onboarding,game:!!state.game,
 busy:!!(clients||running.size||state.jobs.some(j=>activeStatuses.has(j.status)&&!((state.game||automaticGame)&&j.kind==='image'&&j.status==='queued'))),
 images:state.jobs.some(j=>j.kind==='image'&&activeStatuses.has(j.status)&&j.status!=='queued'),
 pending:state.jobs.some(j=>j.kind==='image'&&activeStatuses.has(j.status))}),
 trim:()=>evict(true),beforeImage:null
};
function thinItem(x){
 const {editions,versions,routeHistory,...base}=x;
 return {...base,versions:versions?.length?[selectedVersion(x)]:versions,versionCount:versions?.length,
  editions:editions?.map(({key,at})=>({key,at})),routeHistory:routeHistory?.map(()=>null)};
}
function sessionView(s,focus){
 if(!focus)return s;
 if(s.id===focus.id)return {...s,messages:s.messages.map(thinItem),scenes:s.scenes.map(thinItem)};
 const related=s.mode==='story'&&(s.fork?.root||s.id)===(focus.fork?.root||focus.id);
 return {...selectFields(s,['id','mode','title','profileId','fork','created']),cold:true,
  control:s.control?.type==='pose'?{type:'pose',reference:!!s.control.reference}:undefined,
  book:s.book?.world?selectFields(s.book,['world','notes','shared','memory']):undefined,
  cast:s.book?.world?s.cast:[],messages:related?s.messages.filter(m=>m.role==='assistant').map(m=>({id:m.id,role:m.role,text:m.text.slice(0,36),frame:{title:m.frame?.title}})):[],scenes:[]};
}
function snapshot(requested) {
  const focus=requested!=null?(state.sessions.find(x=>x.id===requested&&!x.slot)??state.sessions.find(x=>!x.slot)):null;
  if(focus){focusId=focus.id;scheduleEviction()}
  const activeVersion=instructionVersionOf();
  return {
    proseDefaults,proseStyles:state.proseStyles??[],storyRoutes:[storyRoutes,...state.storyRoutes??[]],appearance:state.appearance??{themes:[]},routePresets:[originalRoutes,...state.routePresets??[]],game:!!state.game||automaticGame,autoGame:automaticGame,searchProvider:state.searchProvider,nativeSearch:nativeProvider(state.connection),searchKeySet:!!apiKeys.tavily,
    poseLibrary:(state.poseLibrary??[]).map(({id,name,count})=>({id,name,count})),ratios:state.ratios??[],mediaRoot:mediaDir+path.sep,revision:state.revision,connection:state.connection,keySet:!!(textConnection().key||textConnection().allowNoKey),
    vision:state.vision,visionKeySet:!!apiKeys.vision[visualSlot(state.vision)],apiProfiles:state.apiProfiles,onboarding:state.onboarding,comfyInstall:state.comfyInstall,
    profiles:state.profiles.map(profile=>{
      const {paintWorkflow,...base}=profile;
      const paintInfo=detectPaint(paintWorkflow??profile.workflow);
      base.paintInfo=paintInfo&&{...paintInfo,name:paintWorkflow?.name};
      base.mainPaint=detectPaint(profile.workflow)?.label;
      if (!profile.workflow) return base;
      const {graph,...workflow}=profile.workflow;
      const inputs=Object.entries(graph).flatMap(([node,item])=>Object.keys(item.inputs).map(input=>({
        node,input,label:`${node} · ${item._meta?.title || item.class_type} · ${input}`,value:item.inputs[input]
      })));
      return {...base,workflow:{...workflow,inputs,modelSlots:workflowModelSlots(graph)}};
    }),
    presets:state.presets,sessions:state.sessions.filter(x=>!x.slot).map(x=>sessionView(x,focus)),saveSlots:state.sessions.filter(x=>x.slot).map(x=>x.slot),instructions:activeVersion.overrides,instructionDefaults:activeVersion.defaults,
    activeInstructionVersion:activeVersion.id,
    instructionVersions:state.instructionVersions.map(({defaults,overrides,...version})=>({...version,count:Object.keys(defaults).length,edited:Object.keys(overrides).length})),
    catalog,roleResources:state.roleResources,
    roleCards:state.roleCards.map(({id,name,card,filename,source})=>({id,name,filename,portrait:/\.(png|charx)$/.test(source),description:card.description?.slice(0,160)})),
    jobs:state.jobs.filter(j=>!sessionOf(j.sid)?.slot).map(j=>{
      if(focus&&j.sid!==focus.id)return selectFields(j,['id','sid','status','kind']);
      const context=disk?disk.info(j):j.context,args=j.args,job={};
      for(const k of Object.keys(j))if(k!=='context'&&k!=='args')job[k]=j[k];
      return {...job,replacing:args.replace?.file,edition:args.edition,targetId:args.targetId,paintSource:args.paint?.source,upscaleFactor:args.upscale?.factor,prompt:job.kind==='image' ? args.prompt : undefined,
      referenceImages:args.referenceImages??args.input?.referenceImages,
      settings:job.kind==='image' ? context.settings : undefined,modelId:context.profile.id,sourceSeed:args.originalUsed?.seed,profileName:context.profile.name,instructionVersion:context.instructionVersion,progress:jobProgress.get(job.id)}})
  };
}

function selectFields(input,fields) {
  return Object.fromEntries(fields.filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]));
}

function instructionVersionOf(versionId=state.activeInstructionVersion) {
  const version=state.instructionVersions.find(item=>item.id===versionId);
  if (!version) throw fault('找不到这套内置提示词版本');
  return version;
}

function activeInstructionText(key) {
  const version=instructionVersionOf();
  return instructionText(version.overrides,key,version.defaults);
}

function instructionVersionName(value,excludeId) {
  const name=typeof value==='string'?value.trim():'';
  if (!name||name.length>80) throw fault('请输入 1–80 个字符的版本名称');
  if (state.instructionVersions.some(item=>item.id!==excludeId&&item.name.toLowerCase()===name.toLowerCase())) throw fault('这个版本名称已经存在');
  return name;
}

function originalLoras(job){
  const seen=new Set();
  while(job&&!seen.has(job)){
    seen.add(job);
    if(job.args.baseLoras)return job.args.baseLoras;
    const source=job.args.paint?.source??job.args.upscale?.file;
    const parent=source&&state.jobs.find(x=>x.sid===job.sid&&x.files?.includes(source));
    if(!parent)break;
    job=parent;
  }
  return job?.context.settings?.loras??[];
}
async function action(body) {
  const {op}=body;
  const session=sessionOf(body.sid);
  if(body.novel&&session)session.book??={};
  if(body.anchor!=null&&session&&(session.messages.at(-1)?.id??'')!==body.anchor)throw fault('剧情已更新，请从最新一轮选择');
  const profile=profileOf(body.pid);
  const target=session && findTarget(session,body.targetId);
  if (['session','duplicate','deleteSession','target','sceneAdd','sceneMove','sceneRemove','editVersion','selectVersion','restoreVersion','single','outline','prompts','render','role','roleImage','card','greeting'].includes(op) && !session) throw fault('找不到这个对话',404);
  if (['profile','skill','skillFolder','workflow','lora','sampling'].includes(op) && !profile) throw fault('找不到这个模型档案',404);
  let result={};
  let unreferencedFiles=[];
  switch (op) {
    case 'panelSettings':{
      if(!['story','role'].includes(session?.mode))throw fault('请选择故事或角色对话');
      const p=body.panels;
      if(!Number.isInteger(p.count)||p.count<1||p.count>12||!Number.isInteger(p.every)||p.every<1||p.every>100)throw fault('每章 1–12 幕，间隔 1–100 章');
      const panels={enabled:!!p.enabled,count:p.count,every:p.every,keyOnly:!!p.keyOnly,write:!!p.write,draw:!!p.write&&!!p.draw,inline:!!p.inline};
      if(body.now){
        if(!session.messages.includes(target)||target?.role!=='assistant')throw fault('请先生成一章正文');
        if(state.jobs.some(j=>j.sid===session.id&&['story','outline'].includes(j.kind)&&activeStatuses.has(j.status)))throw fault('请等待续写或拆镜完成');
        enqueue('outline',session,splitArgs(session,target,panels.count,panels));
        delete target.panelNote;
      }
      session.panels=panels;break;
    }
    case 'routeRestore':{
      const m=session?.messages.at(-1)??session;
      if(!m||m.id!==body.anchor||!Number.isInteger(body.index)||!m.routeHistory?.[body.index]||session.serial)throw fault('选项已变化');
      if(state.jobs.some(j=>j.sid===session.id&&['story','routes','reply'].includes(j.kind)&&activeStatuses.has(j.status)))throw fault('请等待当前任务完成');
      const [old]=m.routeHistory.splice(body.index,1);
      if(m.routes)m.routeHistory.push({routes:m.routes,recommended:m.recommended});
      Object.assign(m,old);session.routeRevision=id();break;
    }
    case 'editionRestore':
    case 'storyRedo':
    case 'sceneRedo':{
      if(!target||session.serial)throw fault('请先选择已有内容并停止连载');
      const scene=session.scenes.includes(target);
      if(!scene&&target.role!=='assistant')throw fault('请选择一条 AI 回复');
      if(state.jobs.some(j=>j.sid===session.id&&activeStatuses.has(j.status)&&(['story','reply','outline','routes'].includes(j.kind)||j.kind!=='image'&&j.args.targetId===target.id)))throw fault('请等待相关生成任务结束');
      if(op==='editionRestore'){
        if(!target.editions?.some(x=>x.key===body.key))throw fault('版本不存在');
        const old=archiveEdition(session,target,body.key);
        if(!scene){
          const next=session.messages[session.messages.indexOf(target)+1];
          if(next)invalidate(session,next);
          session.loreState={};session.lastLore=[];
          if(session.mode==='story'){
            target.revisions=[...(target.revisions||[]),old.text].slice(-12);
            session.story=session.messages.filter(x=>x.role==='assistant').map(x=>x.text).join('\n\n');
          }
          await refreshRoleDisplay(session);
        }
      }else if(op==='storyRedo'&&!scene&&session.mode==='story'){
        const user=session.messages[session.messages.indexOf(target)-1];
        const text=user?.role==='user'?user.text:'依据原有构想重新写这一段：'+target.text;
        enqueue('story',session,{redo:true,targetId:target.id,text,imageAnalysis:target.imageAnalysis,novel:!!body.immersive,artMode:body.immersive?body.artMode:2});
      }else if(op==='sceneRedo'&&scene){
        const source=target.narrative||target.description||target.title;
        const args=splitArgs(session,session.messages.find(x=>x.id===target.passageId)||target,1);
        enqueue('outline',session,{...args,targetId:target.id,passageId:target.passageId||target.id,redoScene:true,text:source,background:args.background+'\n只重新设计这一个镜头，保持事件和角色，换一种机位和构图。原画面：'+target.description});
      }else throw fault('所选内容类型不匹配');
      break;
    }
    case 'polish':
    case 'savePoint':
    case 'routePreset':
    case 'routes':
      result=await routeAction(state,session,body,enqueue,state.jobs.some(j=>j.sid===body.sid&&['reply','story'].includes(j.kind)&&activeStatuses.has(j.status)),session&&connect(state,session,'helper',textConnection));break;
    case 'appearance':{
      if(!session)throw fault('找不到对话');
      const a=state.appearance??={themes:[]};
      if(body.useImage){
        if(!mediaFilename.test(body.useImage)||!state.jobs.some(j=>j.sid===session.id&&j.files?.includes(body.useImage)))throw fault('请重新选择成图');
        const file=id()+path.extname(body.useImage);
        mkdirSync(themeDir,{recursive:true});copyFileSync(path.join(mediaDir,body.useImage),path.join(themeDir,file));
        if(body.local)session.wallpaper=file;
        else {a.current={...a.current,wallpaper:file,opacity:100,animated:true,cardBackground:false};delete session.wallpaper}
      }else if(body.remove){a.themes=a.themes.filter(t=>t.id!==body.remove)}
      else{
        if(!body.theme||JSON.stringify(body.theme).length>12000)throw fault('主题数据异常');
        if(body.name?.trim()){
          const name=String(body.name).trim().slice(0,60);
          const existing=a.themes.find(x=>x.name===name);
          if(existing)existing.theme=body.theme;else a.themes.push({id:id(),name,theme:body.theme});
        }
        a.current=body.theme;session.wallpaper=body.local||'';
        if(session.cardId&&typeof body.binding==='string')(a.cards??={})[session.cardId]=body.binding;
      }
      break;
    }
    case 'pauseImages':state.game=body.paused===true;break;
    case 'book':{
      const wasInteractive=session?.book?.mode==='互动选择';
      result=await bookAction({state,s:session,m:target,body,enqueue,dialogue:dialogueOf,saveRefs:images=>saveReferences(referenceDir,images),helper:session&&connect(state,session,'helper',textConnection),busy:session&&activeReply(session)});
      if(session.mode==='story'&&body.do==='settings'&&body.patch.mode==='互动选择'&&!wasInteractive){
        (session.play??={}).enabled=true;
        if(session.messages.at(-1)?.role==='assistant'&&!session.serial)requestRoutes(state,session,enqueue)
      }
      break;
    }
    case 'roleResourceCopy':{
      if(session?.mode!=='story')throw fault('请选择故事');
      const entries=roleResourceList(body.kind),source=entries.find(x=>x.id===body.resource?.id);
      if(!source)throw fault('配置已删除');
      const copy=normalizeRoleResource(body.kind,{...body.resource,id:undefined,name:body.resource.name+' · 故事副本'});
      entries.push(copy);
      roleSelection(session,body.kind,source.id,false);
      roleSelection(session,body.kind,copy.id);
      if(body.kind==='regexGroups')await refreshRoleDisplay(session);
      result.id=copy.id;break;
    }
    case 'roleResourceNew':
    case 'roleResourceImport': {
      if (!['story','role'].includes(session?.mode)) throw fault('请先选择故事或角色对话');
      const entries=roleResourceList(body.kind);
      const resource=op==='roleResourceImport'?importRoleResource(body.kind,body.data,body.filename):
        normalizeRoleResource(body.kind,{name:body.name,entries:body.kind==='presets'?defaultPresetEntries(activeInstructionText(session.mode==='story'?'storyContinue':'roleReply')).map(x=>session.mode==='story'&&x.identifier==='main'?{...x,name:'小说创作指令'}:x):[]});
      entries.push(resource);
      roleSelection(session,body.kind,resource.id);
      if (body.kind==='regexGroups') await refreshRoleDisplay(session);
      result.id=resource.id;
      result.count=resource.entries.length;
      break;
    }
    case 'roleResourceSave': {
      const entries=roleResourceList(body.kind);
      const index=entries.findIndex(item=>item.id===body.resource?.id);
      if (index<0) throw fault('找不到这份配置');
      const resource=normalizeRoleResource(body.kind,body.resource);
      if (new Set(resource.entries.map(item=>item.id)).size!==resource.entries.length) throw fault('存在重复的条目编号');
      entries[index]=resource;
      if (body.kind==='regexGroups') await Promise.all(state.sessions.filter(owner=>owner.roleConfig?.regexIds?.includes(resource.id)).map(refreshRoleDisplay));
      break;
    }
    case 'roleResourceDelete': {
      const entries=roleResourceList(body.kind);
      const index=entries.findIndex(item=>item.id===body.id);
      if (index<0) throw fault('找不到这份配置');
      entries.splice(index,1);
      const affected=state.sessions.filter(owner=>body.kind==='presets'?owner.roleConfig?.presetId===body.id:
        owner.roleConfig?.[body.kind==='lorebooks'?'lorebookIds':'regexIds']?.includes(body.id));
      for (const owner of affected) roleSelection(owner,body.kind,body.id,false);
      if (body.kind==='regexGroups') await Promise.all(affected.map(refreshRoleDisplay));
      break;
    }
    case 'roleSettings': {
      if (!['story','role'].includes(session?.mode)) throw fault('请先选择故事或角色对话');
      session.roleConfig ??= {};
      const patch=body.patch??{};
      if(session.mode==='story'){
        if(Array.isArray(patch.lorebookIds)){session.lastLore=[];session.loreState={}}
        if(typeof patch.storyAdapt==='boolean')session.roleConfig.storyAdapt=patch.storyAdapt;
        for(const key of ['storyChar','storyUser'])if(typeof patch[key]==='string')session.roleConfig[key]=patch[key].trim().slice(0,120);
      }
      if (typeof patch.presetId==='string') {
        if (patch.presetId&&!state.roleResources.presets.some(item=>item.id===patch.presetId)) throw fault('找不到这一套对话预设');
        session.roleConfig.presetId=patch.presetId;
      }
      for (const [field,kind] of [['lorebookIds','lorebooks'],['regexIds','regexGroups']]) {
        if (!Array.isArray(patch[field])) continue;
        session.roleConfig[field]=[...new Set(patch[field])].filter(id=>state.roleResources[kind].some(item=>item.id===id));
      }
      for (const field of ['cardLore','cardRegex']) if (typeof patch[field]==='boolean') session.roleConfig[field]=patch[field];
      if (typeof patch.persona==='string') session.roleConfig.persona=patch.persona.slice(0,50000);
      if (Number.isFinite(patch.historyLimit)) session.roleConfig.historyLimit=Math.max(1,Math.min(500,Math.trunc(patch.historyLimit)));
      if (Object.hasOwn(patch,'storyChar')||Object.hasOwn(patch,'storyUser')||Object.hasOwn(patch,'regexIds')||Object.hasOwn(patch,'cardRegex')||Object.hasOwn(patch,'persona')) await refreshRoleDisplay(session);
      break;
    }
    case 'rolePreview': {
      if(session?.mode==='story'){
        const context=contextFor(session);
        await decorate(state,session,{kind:'story',args:{}},context);
        const simulated={...session,messages:[...session.messages,{role:'user',text:String(body.text||'续写下一段故事。').slice(0,8000)}]};
        const {messages,activated,skipped}=await storyMessages(context,dialogueOf(simulated));
        return {messages,activated,skipped};
      }
      if (!session?.card) throw fault('请先导入角色卡');
      const defaults={main:activeInstructionText('roleReply'),global:state.presets.find(item=>item.id===session.presetId)?.text};
      const preview=await runRoleWork('build',dialogueOf(session),defaults);
      return {messages:preview.messages,activated:preview.activated};
    }
    case 'roleRegexPreview': {
      if (!['story','role'].includes(session?.mode)) throw fault('请先选择故事或角色对话');
      const rule=normalRegexEntry({...body.rule,enabled:true});
      if (rule.issue) throw fault(rule.issue);
      return {text:await runRoleWork('preview',dialogueOf(session),{
        rule,text:String(body.text??''),stage:rule.timing==='sendAndDisplay'?'display':rule.timing==='editAndReceive'?'receive':rule.timing,
        target:body.target??rule.targets[0]??'char'
      })};
    }
    case 'searchConfig': {
      if (!['auto','wiki','tavily'].includes(body.provider)) throw fault('未知的搜索服务');
      const key=typeof body.key==='string'?body.key.trim():apiKeys.tavily;
      if (body.provider==='tavily'&&!key) throw fault('请先填写 Tavily API Key');
      if (key!==apiKeys.tavily) {apiKeys.tavily=key;saveKeys();}
      state.searchProvider=body.provider;
      break;
    }
    case 'aiModels':return listModels(body);
    case 'connection': {
      const previous=state.connection.comfy;
      const oldProvider=state.connection.provider;
      const provider=body.provider??oldProvider??'deepseek';
      const next=normalizeProvider(provider,body.protocol??providerOf(provider).protocol,body.deepseek,body.aiModel);
      state.connection={provider:next.provider,protocol:next.protocol,deepseek:next.endpoint,aiModel:next.model,comfy:baseUrl(body.comfy??previous)};
      state.apiProfiles.text[provider]=next;
      if (typeof body.key==='string') {
        const slot=textSlot(state.connection);apiKeys.text[slot]=body.key.trim();saveKeys();
        if (!body.key.trim()&&apiKeys.legacyText===slot&&existsSync(keyFile)) writeFileSync(keyFile,'',{mode:0o600});
      }
      if (oldProvider!==provider&&state.vision.mode==='shared') state.vision.model=providerOf(provider).vision||next.model;
      if (previous!==state.connection.comfy) {
        catalog={profiles:{},sampling:{},loras:[]};
        catalogOrigin=undefined;
        void refreshCatalog().catch(()=>{});
      }
      break;
    }
    case 'refreshCatalog': {
      const options=await refreshCatalog();
      return {loras:options.loras.length};
    }
    case 'testAI':
      await ask(textConnection(),[{role:'user',content:'Reply with the English word OK.'}],AbortSignal.timeout(45000),false,512);
      return {message:providerOf(state.connection.provider).label+' 连接成功'};
    case 'visionConnection': {
      if (!['shared','independent'].includes(body.mode)) throw fault('请选择识图连接方式');
      const model=String(body.model??'').trim();
      if (!model) throw fault('请输入支持图像输入的模型名称');
      const provider=body.provider??state.vision.provider??'custom';
      const next=normalizeProvider(provider,body.protocol??providerOf(provider).protocol,body.endpoint||state.vision.endpoint,model);
      state.vision={mode:body.mode,endpoint:next.endpoint,model:next.model,provider:next.provider,protocol:next.protocol};
      if (body.mode==='independent') state.apiProfiles.vision[provider]=next;
      if (typeof body.key==='string') {
        const slot=visualSlot(state.vision);apiKeys.vision[slot]=body.key.trim();saveKeys();
        if (!body.key.trim()&&apiKeys.legacyVision===slot&&existsSync(visionKeyFile)) writeFileSync(visionKeyFile,'',{mode:0o600});
      }
      break;
    }
    case 'testVision': {
      const analysis=await testVision(visionConnection(),AbortSignal.timeout(60000));
      return {message:'识图 API 图像请求成功',analysis};
    }
    case 'testComfy':
      await requestJSON(baseUrl(state.connection.comfy)+'/system_stats');
      return {message:'ComfyUI 连接成功'};
    case 'onboarding':
      state.onboarding={...state.onboarding,done:!!body.done};
      break;
    case 'installAdvice': {
      const phase=body.phase==='diagnostic'?'diagnostic':'plan';
      const details=JSON.stringify(body.details??{}).slice(0,12000);
      const rules=phase==='plan'?'你是 Windows ComfyUI 安装助手，判断硬件和官方安装包选择。只能从提供的 variants 中选一个，或在不确定时选择 cpu。返回 JSON，例如 {"variant":"nvidia","reason":"简短中文依据"}。禁止提供脚本或任意下载地址。':'你是 Windows ComfyUI 安装故障分析助手。根据给定阶段与错误，提供中文简短诊断和用户可执行的检查建议。返回 JSON {"reason":"诊断和建议"}。';
      const advice=await ask(textConnection(),[{role:'system',content:rules},{role:'user',content:details}],AbortSignal.timeout(45000),true,1000);
      return {variant:String(advice?.variant??''),reason:String(advice?.reason??'').slice(0,3000)};
    }
    case 'modelInstallAdvice': {
      const details=JSON.stringify(body.details??{}).slice(0,12000);
      const rules='你是 ComfyUI 模型安装助手。根据给定的实际文件名、来源与固定组件清单分析它们的用途。对已指定目录的文件保持原目录；auto 文件从 folders 可选列表选择对应目录。不确定则返回空字符串，不能猜测下载地址或执行指令。按文件顺序返回 JSON {"folders":["checkpoints"],"reason":"中文安装说明及兼容性提示"}。';
      const advice=await ask(textConnection(),[{role:'system',content:rules},{role:'user',content:details}],AbortSignal.timeout(45000),true,1200);
      return {folders:Array.isArray(advice?.folders)?advice.folders.map(String).slice(0,30):[],reason:String(advice?.reason??'').slice(0,3000)};
    }
    case 'registerComfyInstall': {
      const install=path.resolve(String(body.root??''));
      if (!existsSync(path.join(install,'ComfyUI','main.py'))||!existsSync(path.join(install,'python_embeded','python.exe'))) throw fault('未找到完整的 ComfyUI 便携版目录');
      if (!['nvidia','nvidia_legacy','nvidia_arm','amd','intel','cpu'].includes(body.variant)||!Number.isInteger(body.port)||body.port<1024||body.port>65535) throw fault('安装配置无效');
      state.comfyInstall={root:install,variant:body.variant,version:String(body.version??''),installedAt:timestamp()};
      state.connection.comfy='http://127.0.0.1:'+body.port;
      catalog={profiles:{},sampling:{},loras:[]};catalogOrigin=undefined;
      void refreshCatalog().catch(()=>{});
      break;
    }
    case 'new':
      if(session)(state.lastMode??={})[session.mode]=session.id;
      result.sid=addSession(body.mode,session?.profileId,session,target).id;break;
    case 'session':
      if (Object.hasOwn(body.patch,'profileId') && !profileOf(body.patch.profileId)) throw fault('找不到生图模型');
      if(body.patch.chatModel){
        const k={story:'story',role:'reply',single:'art'}[session.mode],p=body.patch.chatModel;
        const profile=p[k+'Api']||'';
        if(profile&&!Object.hasOwn(state.apiProfiles.text,profile))throw fault('此连接不可用');
        session.book??={};
        session.book[k+'Api']=profile;
        session.book[k+'Model']=String(p[k+'Model']||'').trim();
      }
      if (Object.hasOwn(body.patch,'reasoningLevel')) {
        const active=taskConnection(state,session),slot=effortSlot(active);
        if (slot!==body.patch.reasoningSlot) throw fault('AI 模型已切换，请重新选择思考模式');
        if (!reasoningOptions(active).levels.includes(body.patch.reasoningLevel)) throw fault('当前模型不支持此推理档位');
        session.reasoningByModel??={};
        session.reasoningByModel[slot]=body.patch.reasoningLevel;
      }
      if (typeof body.patch.webSearch==='boolean') session.webSearch=body.patch.webSearch;
      if (session.mode==='story') {
        const castChanged=Object.hasOwn(body.patch,'cast')&&JSON.stringify(body.patch.cast)!==JSON.stringify(session.cast);
        let first=castChanged?0:Infinity;
        if (Array.isArray(body.patch.continuity)) {
          const previous=new Set(session.continuity.map(item=>JSON.stringify(item)));
          const next=new Set(body.patch.continuity.map(item=>JSON.stringify(item)));
          const changed=[...session.continuity.filter(item=>!next.has(JSON.stringify(item))),...body.patch.continuity.filter(item=>!previous.has(JSON.stringify(item)))];
          for (const item of changed) {
            const index=session.scenes.findIndex(scene=>scene.id===item.sceneId);
            if (index>=0) first=Math.min(first,index);
          }
        }
        if (Number.isFinite(first)) for (const scene of session.scenes.slice(first)) scene.visualRevision=(scene.visualRevision??0)+1;
      }
      Object.assign(session,selectFields(body.patch,['title','profileId','presetId','params','control','loras','auto','cast','continuity','userName','samplingId']));
      if (body.resetModel) {
        session.params={};session.control={};delete session.loraWeights;
        delete session.loras;delete session.samplingId;delete session.assets;
        for (const item of [...session.scenes,...session.messages]) {delete item.assets;delete item.imageLoras;delete item.loraWeights;}
      }
      patchOverrides(session,body,session);
      break;
    case 'duplicate': {
      const branch=clone(session);delete branch.serial;
      if(session.mode==='story')branch.fork={parent:session.id,anchor:session.messages.at(-1)?.id,root:session.fork?.root||session.id};
      Object.assign(branch,{id:id(),title:session.title+'（副本）',created:timestamp()});
      state.sessions.unshift(branch);
      const finished=state.jobs.filter(job=>job.sid===session.id && job.kind==='image' && job.status==='done');
      for (const job of finished) state.jobs.push({...clone(job),id:id(),sid:branch.id});
      result.sid=branch.id;
      break;
    }
    case 'deleteSession': {
      const index=state.sessions.indexOf(session);
      const removed=state.jobs.filter(job=>job.sid===session.id);
      for (const job of removed) if (activeStatuses.has(job.status)) cancelJob(job);
      state.jobs=state.jobs.filter(job=>job.sid!==session.id);
      state.sessions.splice(index,1);
      const remainingMedia=new Set(state.jobs.flatMap(job=>job.files ?? []));
      unreferencedFiles=removed.flatMap(job=>job.files ?? []).filter(file=>!remainingMedia.has(file));
      result.sid=(state.sessions.slice(index).find(x=>!x.slot)??state.sessions.findLast(x=>!x.slot)??addSession('single')).id;
      break;
    }
    case 'instruction': {
      const version=instructionVersionOf(body.versionId);
      if (!Object.hasOwn(defaultInstructions,body.key)) throw fault('找不到该内置提示词');
      if (body.reset) delete version.overrides[body.key];
      else {
        const text=typeof body.text==='string' ? body.text.trim() : '';
        if (!text) throw fault('请输入内置提示词，或恢复默认版本');
        if (text.length>32000) throw fault('内置提示词超过 32,000 字符');
        version.overrides[body.key]=text;
      }
      break;
    }
    case 'instructionVersionSelect':
      state.activeInstructionVersion=instructionVersionOf(body.id).id;
      break;
    case 'instructionVersionNew': {
      const source=instructionVersionOf(body.sourceId);
      const versionId=id();
      state.instructionVersions.push({id:versionId,name:instructionVersionName(body.name),builtIn:false,
        description:'基于 '+source.name+' 的创建时快照',defaults:effectiveInstructions(source),overrides:{}});
      state.activeInstructionVersion=versionId;
      result.instructionVersionId=versionId;
      break;
    }
    case 'instructionVersionRename': {
      const version=instructionVersionOf(body.id);
      if (version.builtIn) throw fault('内置版本名称固定');
      version.name=instructionVersionName(body.name,version.id);
      break;
    }
    case 'instructionVersionRemove': {
      const version=instructionVersionOf(body.id);
      if (version.builtIn) throw fault('内置版本不能删除');
      state.instructionVersions=state.instructionVersions.filter(item=>item.id!==version.id);
      if (state.activeInstructionVersion===version.id) state.activeInstructionVersion='v1';
      break;
    }
    case 'instructionVersionReset':
      instructionVersionOf(body.id).overrides={};
      break;
    case 'preset': {
      const preset=state.presets.find(item=>item.id===body.id);
      if (body.remove) {state.presets=state.presets.filter(item=>item.id!==body.id);break;}
      if (!body.name?.trim()) throw fault('请输入预设名称');
      const next={name:body.name.trim(),text:String(body.text ?? '')};
      if (preset) Object.assign(preset,next);
      else {const presetId=id();state.presets.push({id:presetId,...next});result.presetId=presetId;}
      break;
    }
    case 'profileDelete': {
      if (!profile) throw fault('找不到这个模型档案',404);
      if (state.profiles.length===1) throw fault('请先创建一个替代档案');
      const affected=state.sessions.filter(owner=>owner.profileId===profile.id);
      const next=profileOf(body.replacementId);
      if (affected.length&&(!next||next===profile)) throw fault('请选择其他档案接替正在使用的对话');
      for (const owner of affected) {
        owner.profileId=next.id;
        for (const scope of [owner,...owner.scenes,...owner.messages]) {
          delete scope.assets;delete scope.loraWeights;delete scope.imageLoras;delete scope.loras;delete scope.samplingId;
          scope.params={};scope.control={};
        }
      }
      state.profiles.splice(state.profiles.indexOf(profile),1);
      delete catalog.profiles[profile.id];
      result.pid=affected.length?next.id:state.profiles[0].id;
      result.changed=affected.length;
      break;
    }
    case 'profileNew': {
      if (!body.name?.trim()) throw fault('请输入模型名称');
      const pid=id();
      state.profiles.push({id:pid,name:body.name.trim(),writing:'',skills:[],loraLibrary:[],loras:[],sampling:[],defaults:{},workflow:null,control:{}});
      result.pid=pid;
      break;
    }
    case 'profile': {
      if (body.patch.quality) {
        const {mode,positive='',negative=''}=body.patch.quality;
        if (!qualityModes.some(([value])=>value===mode)||typeof positive!=='string'||typeof negative!=='string'||positive.length>2000||negative.length>2000) throw fault('质量词设置无效或超过 2,000 字符');
        profile.quality={mode,positive,negative};
      }
      Object.assign(profile,selectFields(body.patch,['name','writing','defaults','control','loras']));
      break;
    }
    case 'skill': {
      const existing=profile.skills.find(item=>item.id===body.id);
      if (body.remove) profile.skills=profile.skills.filter(item=>item.id!==body.id);
      else if (existing) Object.assign(existing,selectFields(body,['name','text','enabled']));
      else if (body.text?.trim()) profile.skills.push({id:id(),name:body.name || 'SKILL.md',text:body.text,enabled:true});
      else throw fault('Skill 文件为空');
      break;
    }
    case 'skillFolder': {
      const skill=saveSkillFolder(skillsDir,id(),body.folder);
      profile.skills.push(skill);
      result.skillId=skill.id;
      result.files=skill.folder.files.length;
      break;
    }
    case 'lora': {
      const existing=profile.loraLibrary.find(item=>item.id===body.id);
      if (body.remove) {profile.loraLibrary=profile.loraLibrary.filter(item=>item.id!==body.id);break;}
      if (!body.name?.trim()) throw fault('请输入 LoRA 名称');
      const item=selectFields(body,['name','file','triggers','strength','params']);
      if (existing) Object.assign(existing,item);
      else profile.loraLibrary.push({id:id(),...item});
      break;
    }
    case 'sampling': {
      profile.sampling ??= [];
      const existing=profile.sampling.find(item=>item.id===body.id);
      if (body.remove) {profile.sampling=profile.sampling.filter(item=>item.id!==body.id);break;}
      if (!body.name?.trim()) throw fault('请输入采样预设名称');
      const item={name:body.name.trim(),params:body.params ?? {}};
      if (existing) Object.assign(existing,item);
      else {result.samplingId=id();profile.sampling.push({id:result.samplingId,...item});}
      break;
    }
    case 'workflow':
      if (body.workflow) {
        const info=inspectWorkflow(body.workflow);
        profile.workflow={...info,name:body.name || '工作流'};
        upgradeQwen(profile,id);
        profile.defaults={...profile.defaults,...info.defaults,seed:-1};
        for (const owner of state.sessions.filter(item=>item.profileId===profile.id)) {
          delete owner.assets;
          for (const item of [...owner.scenes,...owner.messages]) delete item.assets;
          for (const scope of [owner,...owner.scenes,...owner.messages]) {
            for(const key of Object.keys(scope.params??{})) if(key.startsWith('module_')) delete scope.params[key];
          }
        }
      } else if (profile.workflow) {
        Object.assign(profile.workflow,selectFields(body,['mapping','loraNode','custom']));
      } else throw fault('请先导入工作流');
      void refreshCatalog().catch(()=>{});
      break;
    case 'selectModel': {
      if (body.sid && !session || body.targetId && !target) throw fault('找不到模型文件的应用范围',404);
      const owner=session ? profileOf(session.profileId) : profile;
      const slot=workflowModelSlots(owner?.workflow?.graph).find(item=>item.key===body.slot);
      if (!slot) throw fault('工作流里找不到对应的模型加载节点');
      const scope=target ?? session;
      if (scope && !body.file) {
        delete scope.assets?.[slot.key];
        break;
      }
      if (!body.file) throw fault('请选择一个模型文件');
      if (catalogOrigin!==baseUrl(state.connection.comfy) || !catalog.profiles[owner.id]?.assets[slot.key]?.includes(body.file)) {
        await refreshCatalog();
      }
      if (!catalog.profiles[owner.id]?.assets[slot.key]?.includes(body.file)) {
        throw fault('ComfyUI 未识别这个模型文件，请刷新列表后再选');
      }
      if (scope) (scope.assets ??= {})[slot.key]=body.file;
      else owner.workflow.graph[slot.node].inputs[slot.input]=body.file;
      break;
    }
    case 'card': {
      if (session.mode!=='role') throw fault('请在角色对话中导入卡片');
      if (!body.libraryOnly) checkCardSession(session);
      const source=Buffer.from(body.data,'base64');
      const record=saveRoleCard(parseCard(source,body.name),source,body.name);
      result.id=record.id;
      if (!body.libraryOnly) await useRoleCard(session,record);
      break;
    }
    case 'roleCardSelect': {
      const record=state.roleCards.find(item=>item.id===body.id);
      if (!record) throw fault('找不到已保存的角色卡',404);
      const owner=body.newChat?addSession('role',session?.profileId,session,target):session;
      await useRoleCard(owner,record);
      result.sid=owner.id;
      break;
    }
    case 'roleCardSaveCurrent': {
      if (!session?.card) throw fault('当前对话没有角色卡');
      const record=state.roleCards.find(item=>item.id===session.cardId)??saveRoleCard(session.card);
      session.cardId=record.id;
      result.id=record.id;
      break;
    }
    case 'roleCardGet': {
      const record=state.roleCards.find(item=>item.id===body.id);
      if (!record) throw fault('找不到已保存的角色卡',404);
      return {card:record.card};
    }
    case 'roleCardEdit': {
      const record=state.roleCards.find(item=>item.id===body.id);
      if (!record) throw fault('找不到已保存的角色卡',404);
      const patch=body.patch??{};
      const next=clone(record.card);
      for (const field of ['name','nickname','description','personality','scenario','first_mes','mes_example','system_prompt','post_history_instructions']) {
        if (typeof patch[field]==='string') next[field]=patch[field];
      }
      next.name=next.name.trim();
      if (!next.name) throw fault('请输入角色名称');
      if (Array.isArray(patch.greetings)) next.greetings=patch.greetings.filter(item=>typeof item==='string'&&item.trim()).slice(0,50);
      record.card=next;record.name=next.name;record.edited=true;
      const owners=state.sessions.filter(owner=>owner.cardId===record.id);
      for (const owner of owners) {
        if (activeReply(owner)) cancelJob(activeReply(owner));
        owner.card=clone(next);
        owner.loreState={};owner.lastLore=[];
      }
      await Promise.all(owners.map(refreshRoleDisplay));
      break;
    }
    case 'roleCardRemove': {
      const record=state.roleCards.find(item=>item.id===body.id);
      if (!record) throw fault('找不到已保存的角色卡',404);
      state.roleCards=state.roleCards.filter(item=>item.id!==record.id);
      // Conversations retain their own character snapshot.
      for (const owner of state.sessions) if (owner.cardId===record.id) delete owner.cardId;
      break;
    }
    case 'greeting': {
      if (!session.card || session.messages.some(item=>item.role==='user')) throw fault('请在开始聊天前选择开场白');
      const selected=[session.card.first_mes,...session.card.greetings][body.index];
      if (!selected) throw fault('找不到这条开场白');
      const first=session.messages[0];
      if (first && state.jobs.some(job=>job.sid===session.id && job.args.targetId===first.id && activeStatuses.has(job.status))) {
        throw fault('请等当前配图任务完成后更换开场白');
      }
      session.messages=[{id:id(),role:'assistant',text:expandCard(selected,session.card,session.userName),versions:[]}];
      await refreshRoleDisplay(session);
      break;
    }
    case 'target':
      if (!target) throw fault('找不到画面');
      if (session.mode==='story'&&['title','narrative','description'].some(key=>Object.hasOwn(body.patch,key)&&body.patch[key]!==target[key])) target.visualRevision=(target.visualRevision??0)+1;
      Object.assign(target,selectFields(body.patch,['title','narrative','description','params','control','loras','samplingId']));
      patchOverrides(target,body,session);
      break;
    case 'sceneAdd':
      session.scenes.push({id:id(),title:'新分镜',narrative:'',description:'',versions:[]});
      result.targetId=session.scenes.at(-1).id;
      break;
    case 'sceneMove': {
      const from=session.scenes.findIndex(scene=>scene.id===body.targetId);
      const to=from+body.direction;
      if (from>=0 && Number.isInteger(to) && to>=0 && to<session.scenes.length) {
        const [scene]=session.scenes.splice(from,1);session.scenes.splice(to,0,scene);
        for (const item of session.scenes.slice(Math.min(from,to))) item.visualRevision=(item.visualRevision??0)+1;
      }
      break;
    }
    case 'sceneRemove':
      session.scenes=session.scenes.filter(scene=>scene.id!==body.targetId);
      session.continuity=session.continuity.filter(item=>item.sceneId!==body.targetId);
      break;
    case 'editVersion': {
      if (!target) throw fault('找不到画面');
      const prev=selectedVersion(target);
      const context=contextFor(session,target);
      const rawPositive=body.positive?.trim();
      if (!rawPositive) throw fault('正向提示词不能为空');
      appendVersion(target,{...prev,rawPositive,positive:withTriggers(rawPositive,context.settings.loras),negative:body.negative || '',
        settings:context.settings,profileName:context.profile.name,modelId:context.profile.id});
      if (session.mode==='story') target.promptRevision=target.visualRevision??0;
      break;
    }
    case 'selectVersion':
    case 'restoreVersion': {
      const version=target?.versions?.find(item=>item.id===body.versionId);
      if (!version) throw fault('找不到提示词版本');
      target.selected=version.id;
      if (session.mode==='story') target.promptRevision=target.visualRevision??0;
      if (op==='restoreVersion' && version.settings) {
        if (version.modelId && profileOf(version.modelId)) session.profileId=version.modelId;
        target.params=clone(version.settings.params);
        target.loraWeights=Object.fromEntries(version.settings.loras.map(l=>[l.id,l.strength??1]));
        target.imageLoras={modelId:session.profileId,items:clone(version.settings.loras)};
        target.control=version.settings.control;
        target.assets=version.settings.assets;
        target.loras=version.settings.loras.map(item=>item.id);
      }
      break;
    }
    case 'single': {
      const supplied=typeof body.text==='string'?body.text.trim():'';
      if (body.manual&&body.images?.length) throw fault('直接使用正向词无法识图，请取消手动模式');
      if (!supplied&&!body.images?.length) throw fault('请输入画面构想或添加参考图');
      const referenceImages=saveReferences(referenceDir,body.images);
      const idea=supplied||'根据参考图反推提示词，尽可能还原画面。';
      const item={id:id(),role:'assistant',idea,versions:[],referenceImages};
      if (body.manual) {
        const context=contextFor(session,item);
        appendVersion(item,{rawPositive:idea,positive:withTriggers(idea,context.settings.loras),negative:body.negative||'',
          settings:context.settings,profileName:context.profile.name,modelId:context.profile.id});
        if (session.auto==='on') startImage(session,item);
      } else startPrompt(session,item,body);
      session.messages.push(item);
      if (session.title===modes.single.label) session.title=idea.slice(0,27);
      break;
    }
    case 'chapter':{
      if(session?.mode!=='story')throw fault('请选择故事对话');
      session.book??={};
      if(body.todo==='cover')chapterCover(session,target);
      if(body.todo==='settings'){
        if(['hero','god','auto'].includes(body.view))session.perspective=body.view;
        if(typeof body.cover==='boolean')session.autoCover=body.cover;
      }
      if(body.todo==='start'){
        if(session.serial||state.jobs.some(j=>j.sid===session.id&&['story','routes','outline'].includes(j.kind)&&activeStatuses.has(j.status)))throw fault('请等当前任务完成');
        if(!Number.isInteger(body.count)||body.count<1||body.count>12)throw fault('连载上限为 1 至 12 章');
        if(session.messages.at(-1)?.role!=='assistant')throw fault('请先写完第一章');
        session.serial={id:id(),remaining:body.count};serialChoice(session);
      }
      if(body.todo==='stop')delete session.serial;
      break;
    }
    case 'story': {
      if(session?.serial)throw fault('请先停止自动连载');
      if (session?.mode!=='story') throw fault('请先打开故事对话');
      if (state.jobs.some(job=>job.sid===session.id&&job.kind==='story'&&activeStatuses.has(job.status))) throw fault('正在续写，请稍候');
      const supplied=typeof body.text==='string'?body.text.trim():'';
      if (!supplied&&!body.images?.length) throw fault('请写下故事灵感、续写方向或添加参考图');
      const referenceImages=saveReferences(referenceDir,body.images);
      const text=supplied||'结合参考图创作下一段故事。';
      const item={id:id(),role:'user',text,referenceImages};
      enqueue('story',session,{targetId:item.id,text,referenceImages,novel:body.novel===true,artMode:body.artMode??0});
      session.messages.push(item);
      if (session.title===modes.story.label||session.title==='故事分镜') session.title=text.slice(0,27);
      break;
    }
    case 'storyEditPassage': {
      if (session?.mode!=='story'||target?.role!=='assistant'||!session.messages.includes(target)) throw fault('请选择一段故事');
      if (typeof body.text!=='string'||!body.text.trim()) throw fault('正文不能为空');
      if (state.jobs.some(job=>job.sid===session.id&&['story','outline'].includes(job.kind)&&activeStatuses.has(job.status))) throw fault('请等待续写或拆镜完成');
      let edited=body.text.trim();
      if(session.roleConfig?.regexIds?.length){
        edited=(await runRoleWork('edit',dialogueOf(session,target.id),{role:'assistant',text:edited})).text.trim();
        if(!edited)throw fault('编辑正则清空了正文，请检查规则');
      }
      target.revisions=[...(target.revisions??[]),target.text].slice(-12);
      archiveEdition(session,target);invalidate(session,target);
      target.text=edited;
      session.lastLore=[];session.loreState={};
      if(session.roleConfig?.regexIds?.length||target.displayText!=null)await refreshRoleDisplay(session);
      session.story=session.messages.filter(item=>item.role==='assistant').map(item=>item.text).join('\n\n');
      break;
    }
    case 'storySplit': {
      if (session?.mode!=='story'||target?.role!=='assistant'||!session.messages.includes(target)) throw fault('请选择一段故事');
      if (state.jobs.some(job=>job.sid===session.id&&job.kind==='outline'&&activeStatuses.has(job.status))) throw fault('正在拆分镜，请稍候');
      const text=String(body.text??target.text).trim();
      const count=Number(body.count);
      if (!text||!target.text.includes(text)) throw fault('请从本段选择一段连续原文');
      if (!Number.isInteger(count)||count<1||count>24) throw fault('请选择 1–24 幕');
      const prior=storyHistory(session,target.id).slice(-2500);
      const background=[session.cast.length?'角色外观设定：'+JSON.stringify(session.cast):'',
        prior&&'此前情节（不要拆入本次分镜）：'+prior].filter(Boolean).join('\n');
      enqueue('outline',session,{targetId:target.id,passageId:target.id,text,count,background,imageAnalysis:target.imageAnalysis});
      break;
    }
    case 'outline': {
      if (session.mode!=='story') throw fault('请先打开故事对话');
      const supplied=typeof body.text==='string'?body.text.trim():'';
      if (!supplied&&!body.images?.length) throw fault('请先输入故事灵感、原文或添加参考图');
      if (state.jobs.some(job=>job.sid===session.id && activeStatuses.has(job.status))) throw fault('请等当前分镜任务完成');
      const referenceImages=saveReferences(referenceDir,body.images);
      const text=supplied||'根据这些参考图的内容创作故事并设计分镜。';
      enqueue('outline',session,{text,count:Math.max(1,Math.min(24,Number(body.count)||6)),referenceImages});break;
    }
    case 'prompts': {
      const targets=body.targets?.map(tid=>findTarget(session,tid)).filter(Boolean) ?? [target].filter(Boolean);
      if (!targets.length) throw fault('请选择要写词的画面');
      let previous;
      let images=body.images??[];
      if (body.sourceImage) {
        const original=jobOf(body.sourceImage.jobId);
        const filename=body.sourceImage.file;
        if (session.mode!=='story'||targets.length!==1||!original||original.sid!==session.id||original.kind!=='image'||original.args.targetId!==targets[0].id||!original.files?.includes(filename)||!mediaFilename.test(filename)) throw fault('找不到这张分镜成图');
        previous=original.args.prompt;
        if (body.sourceImage.useReference) {
          if (!Array.isArray(images)) throw fault('参考图格式无效');
          const file=path.join(mediaDir,filename);
          if (!existsSync(file)||statSync(file).size>8_000_000) throw fault('原成图无法作为参考图，请取消该选项或添加较小的参考图');
          images=[{name:'本幕成图'+path.extname(filename),data:readFileSync(file).toString('base64')},...images];
        }
      }
      if (session.mode==='story'&&body.render&&!profileOf(session.profileId)?.workflow) throw fault('请先为该模型配置 ComfyUI 工作流');
      for (const item of targets) {
        if (!item.description && !item.narrative && !item.idea && !item.text && !selectedVersion(item)&&!images.length&&!item.referenceImages?.length) throw fault('请先填写画面构想或添加参考图');
      }
      const referenceImages=saveReferences(referenceDir,images);
      for (const item of targets) startPrompt(session,item,{...body,referenceImages},previous??selectedVersion(item));
      break;
    }
    case 'render': {
      const targets=[...new Set(body.targets?.map(tid=>findTarget(session,tid)).filter(Boolean) ?? [target].filter(Boolean))];
      if (!targets.length) throw fault('请选择要出图的画面');
      if (session.mode==='story'||targets.every(x=>x.passageId)) {
        if (!profileOf(session.profileId)?.workflow&&!body.reuse) throw fault('请先为该模型配置 ComfyUI 工作流');
        const busy=new Set(state.jobs.filter(job=>job.sid===session.id&&['prompt','image'].includes(job.kind)&&activeStatuses.has(job.status)).map(job=>job.args.targetId));
        const ready=targets.filter(item=>!busy.has(item.id));
        const missing=ready.filter(item=>!selectedVersion(item)||storyPromptNeedsUpdate(item));
        for (const item of missing) {
          if (!item.description&&!item.narrative&&!selectedVersion(item)&&!item.referenceImages?.length) throw fault('请先填写所选分镜的故事正文或画面描述');
        }
        for (const item of ready) {
          if (missing.includes(item)) startPrompt(session,item,{render:true});
          else startImage(session,item,body);
        }
        result.queued=ready.length;
        result.skipped=targets.length-ready.length;
        break;
      }
      if (targets.some(item=>!selectedVersion(item))) throw fault('选中的画面里还有未写好的提示词');
      if (!profileOf(session.profileId)?.workflow && !body.reuse) throw fault('请先为该模型配置 ComfyUI 工作流');
      for (const item of targets) startImage(session,item,body);
      break;
    }
    case 'ratioSave': {
      const {a,b}=body;
      if (![a,b].every(n=>Number.isFinite(n)&&n>0&&n<=100000)) throw fault('比例无效');
      state.ratios=(state.ratios??[]).filter(r=>r.a!==a||r.b!==b);
      if (!body.remove) state.ratios.unshift({a,b});
      break;
    }
    case 'paintWorkflow': {
      if(!profile)throw fault('找不到档案');
      if(body.remove) delete profile.paintWorkflow;
      else {
        const workflow=inspectWorkflow(body.workflow);
        if(!detectPaint(workflow)) throw fault('未识别到遮罩采样分支，请导出包含 KSampler、VAE 解码和遮罩的 API 工作流');
        profile.paintWorkflow={...workflow,name:String(body.name||'独立重绘')};
      }
      break;
    }
    case 'paintPreferences':{
      if(!profile)throw fault('找不到模型档案');
      profile.paintPreferences=paintSettings(body.preferences,profile.loraLibrary);
      break;
    }
    case 'paintOrigin':
    case 'paintMask':
    case 'paintSAM':
    case 'paintPrompt':
    case 'paintRender': {
      const original=jobOf(body.id),file=body.file;
      if(!session||!target||original?.sid!==session.id||original.args.targetId!==target.id||!original.files?.includes(file)||!mediaFilename.test(file))throw fault('原图已移除');
      const origin=baseUrl(state.connection.comfy);
      const baseLoras=originalLoras(original);
      if(op==='paintOrigin'){
        const model=profileOf(original.context.profile.id)??profileOf(session.profileId);
        const library=accelerators(model.loraLibrary);
        let preferences=model.paintPreferences??paintDefaults;
        if(preferences.turbo&&!library.some(l=>l.file===preferences.turbo))preferences=paintDefaults;
        const recent=state.jobs.filter(j=>j.status==='done'&&j.patchOutputs?.length&&j.context.profile.id===model.id&&j.used?.steps).slice(-12);
        const rates=recent.map(j=>({turbo:j.context.settings.loras.some(l=>library.some(a=>a.file===l.file)),
          cost:(Date.parse(j.updated)-Date.parse(j.created))/1000/(j.used.steps*j.patchOutputs.reduce((s,p)=>s+p.rw*p.rh/1e6,0))}));
        return {loras:baseLoras,sampling:{...original.context.settings.params,...(original.args.originalUsed??original.used)},profileId:model.id,preferences,library,rates};
      }
      if(op==='paintSAM')return {mask:await segment(origin,readFileSync(path.join(mediaDir,file)),file,body.point)};
      const src=original.context.profile,model=profileOf(src.id)??profileOf(session.profileId);
      const independent=model.paintWorkflow;
      const workflow=independent??(detectPaint(model.workflow)?.native?model.workflow:detectPaint(src.workflow)?src.workflow:model.workflow);
      const settings=clone(original.context.settings);
      const {positive,negative,controlImage,...used}=original.args.upscale?original.args.originalUsed??{}:original.used??{};
      settings.params={...settings.params,...used,outputFactor:0,batch:1};
      const mode=['remove','replace','repair','add','free'].includes(body.paintMode)?body.paintMode:'free';
      if(body.useOriginal)settings.loras=clone(baseLoras);
      const preferences=paintSettings({...paintDefaults,...model.paintPreferences,...body.sampling},model.loraLibrary);
      if(Array.isArray(body.keepLoras))settings.loras=settings.loras.filter((_,i)=>body.keepLoras.includes(i));
      settings.control={type:'off'};
      applyPaintSampling(settings,preferences,model.loraLibrary);
      if(op==='paintPrompt'){
        const context=contextFor(session,target);
        context.profile={...context.profile,...src,skills:model.skills.map(k=>skillForRequest(k,skillsDir))};
        context.settings=settings;context.connection=textConnection();
        context.connection.reasoningLevel=selectedEffort(session,state.connection);
        const signal=AbortSignal.timeout(300000);
        const edit=String(body.edit??'').trim();
        if(!edit)throw fault('请描述修改要求');
        let imageAnalysis='';
        if(body.images?.length){
          const dir=path.join(dataDir,'paint-analysis');
          const refs=saveReferences(dir,body.images);
          try{imageAnalysis=await analyzeReferences(visionConnection(),dir,refs,'局部重绘。图一为完整原图，图二为同位置遮罩，白色修改、黑色保护。若有图三是红色半透明定位示意，图四是选区连同邻域的原图裁剪。红色标记不是画面内容。按当前单独选区分析，不要改动其他区域。先对照邻近未遮罩部分提取线条粗细、明暗交界、高光方向、底色冷暖及阴影色，分别说明哪些轮廓从哪一侧延续到哪一侧。只分析选区及其四周，区分原物和期望结果。结合要求说明应露出的背景、结构走向、接触关系、相邻颜色光照及纹理，消除时重点推断被挡住的表面。不要复述整图。',edit,context.instructions,signal,()=>{});}
          finally{for(const ref of refs)try{unlinkSync(path.join(dir,ref.file));}catch{}}
        }
        return await makePaintPrompt(context,{mode,edit,region:String(body.region??''),imageAnalysis,previous:original.args.prompt},signal);
      }
      const {width,height,denoise}=body;
      if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||!Number.isFinite(denoise)||denoise<.01||denoise>1)throw fault('重绘参数无效');
      if(op==='paintRender'&&(!detectPaint(workflow)||!body.positive?.trim()))throw fault('请绑定可用重绘工作流并填写正向提示词');
      const referenceImages=saveReferences(referenceDir,[{name:'mask.png',data:body.mask}]);
      const mask=referenceImages[0].file;
      const bytes=readFileSync(path.join(referenceDir,mask));
      if(!mask.endsWith('.png')||bytes.length<24||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height){
        unlinkSync(path.join(referenceDir,mask));throw fault('遮罩尺寸与原图不符');
      }
      const history={source:file,referenceImages,at:timestamp(),denoise,mode};
      (target.paintHistory??=[]).unshift(history);
      result.history=history;
      if(op==='paintMask')break;
      Object.assign(settings.params,{width,height,baseWidth:width,baseHeight:height,renderFactor:1,denoise});
      settings.paintMode=mode;
      if(workflow!==src.workflow){
        const slots=workflowModelSlots(src.workflow.graph);
        const mapped={};
        for(const slot of workflowModelSlots(workflow.graph)){
          const matches=slots.filter(s=>s.folder===slot.folder&&s.input===slot.input);
          if(matches.length===1&&slot.folder!=='upscale_models'&&(!independent||!slot.value||slot.value===matches[0].value))mapped[slot.key]=settings.assets?.[matches[0].key]??matches[0].value;
        }
        settings.assets=mapped;
      }
      const context=clone(original.context);
      context.connection.comfy=origin;
      context.profile.workflow=clone(workflow);
      context.settings=settings;
      const prompt={rawPositive:body.positive.trim(),negative:String(body.negative??''),positive:body.attachTriggers===false?body.positive.trim():withTriggers(body.positive.trim(),settings.loras),modelId:src.id,profileName:src.name,settings};
      let regional;
      if(body.regional&&file.endsWith('.png')){
        const {split,size,match,clean,prompts}=body.regional;
        if(![640,896,1024,1280,1536].includes(size)||!Array.isArray(prompts)||prompts.length>6)throw fault('局部裁剪设置无效');
        regional={mode,size,split:!!split,match:!!match,clean:!!clean,prompts:prompts.map(p=>{
          if(!p.positive?.trim())throw fault('选区提示词不能为空');
          return {positive:body.attachTriggers===false?p.positive:withTriggers(p.positive,settings.loras),negative:String(p.negative??'')};
        })};
      }
      if(body.sampling)model.paintPreferences=preferences;
      enqueue('image',session,{targetId:target.id,prompt,paint:history,regional,baseLoras:clone(baseLoras)},context);
      break;
    }
    case 'imageView':
    case 'deleteImages':
    case 'inheritImage': {
      if (!target) throw fault('找不到画面');
      const rows=state.jobs.filter(j=>j.sid===session.id&&j.kind==='image'&&j.args.targetId===target.id&&j.status==='done'&&j.files?.length);
      const owners=new Map(rows.flatMap(j=>j.files.map(file=>[file,j])));
      const files=Array.isArray(body.files)?[...new Set(body.files)]:[];
      if (files.some(f=>typeof f!=='string'||!mediaFilename.test(f)||!owners.has(f))) throw fault('图片已移除或不属于当前画面');
      if (op==='imageView') {
        const view=target.imageView??={};
        if (['list','gallery','focus'].includes(body.mode)) view.mode=body.mode;
        if (files.length===1) view.focus=files[0];
        if (typeof body.expand==='boolean') {
          view.expanded??={};
          for (const f of files) view.expanded[f]=body.expand;
        }
        break;
      }
      if (!files.length) throw fault('请先选择图片');
      if (op==='deleteImages') {
        const removed=new Set(files);
        for (const f of files) {
          const row=owners.get(f);
          row.files=row.files.filter(name=>name!==f);
          if (target.imageView?.expanded) delete target.imageView.expanded[f];
          if (target.imageView?.focus===f) delete target.imageView.focus;
        }
        const empty=new Set(rows.filter(row=>!row.files.length));
        state.jobs=state.jobs.filter(j=>!empty.has(j));
        if (body.deleteFiles===true) {
          const keep=new Set(state.jobs.flatMap(j=>[...(j.files??[]),j.args?.upscale?.file,j.args?.paint?.source]));
          unreferencedFiles=[...removed].filter(f=>!keep.has(f));
          result.retained=files.length-unreferencedFiles.length;
        }
        break;
      }
      const row=owners.get(files[0]);
      const source=row.context.profile;
      const model=profileOf(source.id);
      if (!model) throw fault('原模型档案已删除，无法继承。仍可查看出图记录');
      if (model.id!==session.profileId&&!body.switchProfile) throw fault('请确认切换原模型档案');
      const settings=clone(row.context.settings);
      const {positive,negative,controlImage,...used}=row.args.upscale?row.args.originalUsed??{}:row.used??{};
      const params={outputFactor:0,...settings.params,...used};
      if (body.randomSeed) params.seed=-1;
      const assets=Object.fromEntries(workflowModelSlots(source.workflow?.graph).map(s=>[s.key,s.value]));
      Object.assign(assets,settings.assets);
      Object.assign(target,{params,assets,control:settings.control,samplingId:'',loras:settings.loras.map(l=>l.id),
        loraWeights:Object.fromEntries(settings.loras.map(l=>[l.id,l.strength??1])),imageLoras:{modelId:model.id,items:settings.loras}});
      session.profileId=model.id;
      const prompt=row.args.prompt;
      if (body.prompt!==false&&prompt) {
        appendVersion(target,{...clone(prompt),rawPositive:prompt.rawPositive??prompt.positive,modelId:model.id,
          settings:{...settings,params:clone(params),assets:clone(assets)}});
        if (session.mode==='story') target.promptRevision=target.visualRevision??0;
      }
      break;
    }
    case 'upscaleImage': {
      const original=jobOf(body.id);
      if (!session||original?.sid!==session.id||original.kind!=='image'||!original.files?.includes(body.file)||!mediaFilename.test(body.file)||!findTarget(session,original.args.targetId)) throw fault('找不到指定成图');
      const {width,height,factor,file}=body;
      outputSize(width,height,factor);
      const context=clone(original.context);
      context.connection.comfy=state.connection.comfy;
      const selected=profileOf(session.profileId);
      const slot=workflowModelSlots(selected.workflow?.graph).find(item=>item.folder==='upscale_models');
      const model=body.useModel&&slot?(effective(session,selected,findTarget(session,original.args.targetId)).assets[slot.key]??slot.value):'';
      if (body.useModel&&!model) throw fault('当前档案没有放大模型');
      enqueue('image',session,{targetId:original.args.targetId,prompt:original.args.prompt,originalUsed:original.args.originalUsed??original.used,upscale:{file,model,width,height,factor}},context);
      break;
    }
    case 'replaceIllustration':{
      const original=jobOf(body.id);
      if(!session||original?.sid!==session.id||original.kind!=='image'||!original.files?.includes(body.file)||!mediaFilename.test(body.file))throw fault('这张插图已经更新或移除');
      if(state.jobs.some(j=>j.sid===session.id&&j.args.replace?.file===body.file&&activeStatuses.has(j.status)))throw fault('正在重新生成此图');
      const context=clone(original.context);
      context.connection.comfy=state.connection.comfy;
      context.settings.params={...context.settings.params,seed:-1,batch:1};
      const args=clone(original.args);
      args.replace={id:original.id,file:body.file};
      const j=enqueue('image',session,args,context);
      result.id=j.id;break;
    }
    case 'rerender': {
      const original=jobOf(body.id);
      const owner=original && sessionOf(original.sid);
      if (!owner || original.kind!=='image' || !original.files?.length) throw fault('找不到此成图记录');
      if (!findTarget(owner,original.args.targetId)) throw fault('原画面已不存在');
      const context=clone(original.context);
      context.settings.params={...context.settings.params,...original.used};
      context.connection.comfy=state.connection.comfy;
      const args=clone(original.args);delete args.replace;
      enqueue('image',owner,args,context);
      break;
    }
    case 'role': {
      if (!session.card) throw fault('请先导入角色卡');
      if (state.jobs.some(job=>job.sid===session.id && job.kind==='reply' && activeStatuses.has(job.status))) throw fault('角色正在回复，可以切换到其他对话');
      const supplied=typeof body.text==='string'?body.text.trim():'';
      if (!supplied&&!body.images?.length) throw fault('请输入台词、动作或发送图片');
      const processed=await runRoleWork('receive',dialogueOf(session),{text:supplied||'请看看我发的图片。',role:'user'});
      if(body.anchor!=null&&(session.messages.at(-1)?.id??'')!==body.anchor)throw fault('剧情已更新');
      if (!sessionOf(session.id) || state.jobs.some(job=>job.sid===session.id&&job.kind==='reply'&&activeStatuses.has(job.status))) throw fault('对话状态已变化，请重新发送');
      const referenceImages=saveReferences(referenceDir,body.images);
      session.messages.push({id:id(),role:'user',...processed,referenceImages,seen:session.book?.cast?.length?session.book.cast.filter(x=>x.present).map(x=>x.id):undefined});
      enqueue('reply',session,{conversation:dialogueOf(session),auto:session.auto,novel:body.novel===true,artMode:body.artMode??0});
      await refreshRoleDisplay(session);
      break;
    }
    case 'roleRegenerate': {
      if (session?.mode!=='role'||!session.card||!target||!session.messages.includes(target)) throw fault('找不到角色回复',404);
      if (activeReply(session)) throw fault('角色正在回复，请等待或取消当前回复');
      if(state.jobs.some(j=>j.sid===session.id&&j.args.targetId===target.id&&['roleImage','prompt'].includes(j.kind)&&activeStatuses.has(j.status)))throw fault('请等待画面提示词生成完毕');
      const conversation=roleReplyConversation(session,target);
      enqueue('reply',session,{targetId:target.id,conversation,auto:session.auto,novel:!!body.immersive,artMode:body.artMode??0},contextFor(session,target));
      break;
    }
    case 'roleMessageEdit':
    case 'roleMessageDelete': {
      if (session?.mode!=='role'||!target||!session.messages.includes(target)) throw fault('找不到对话消息',404);
      if (op==='roleMessageEdit'&&(typeof body.text!=='string'||!body.text.trim())) throw fault('请输入消息内容');
      const pending=activeReply(session);
      if (pending) cancelJob(pending);
      if (op==='roleMessageEdit') {
        const processed=await runRoleWork('edit',dialogueOf(session,target.id),{role:target.role,text:body.text,reasoning:target.reasoning});
        if (!sessionOf(session.id)||!session.messages.includes(target)||activeReply(session)) throw fault('对话状态已变化，请重新编辑');
        if(target.role==='assistant'){const old=archiveEdition(session,target);target.speaker=old.speaker;target.seen=old.seen}
        invalidate(session,target);Object.assign(target,processed);
        if (target.referenceImages?.length) delete target.imageAnalysis;
        delete target.truncated;
      } else {
        const removed=state.jobs.filter(job=>job.sid===session.id&&job.args.targetId===target.id);
        for (const job of removed) if (activeStatuses.has(job.status)) cancelJob(job);
        state.jobs=state.jobs.filter(job=>!removed.includes(job));
        for (const job of state.jobs) if (job.sid===session.id&&job.args.conversation) job.args.conversation.messages=job.args.conversation.messages.filter(message=>message.id!==target.id);
        invalidate(session,target);session.messages.splice(session.messages.indexOf(target),1);
        const remaining=new Set(state.jobs.flatMap(job=>job.files??[]));
        unreferencedFiles=removed.flatMap(job=>job.files??[]).filter(file=>!remaining.has(file));
      }
      session.loreState={};session.lastLore=[];
      await refreshRoleDisplay(session);
      if(session.play?.enabled)requestRoutes(state,session,enqueue);
      break;
    }
    case 'roleImage':
      if (!target || !session.card) throw fault('请选择一条角色回复');
      enqueue('roleImage',session,{targetId:target.id,conversation:dialogueOf(session,target.id),
        force:true,render:body.render!==false},contextFor(session,target));
      break;
    case 'cancel': {
      const job=jobOf(body.id);
      if(job?.args.serial&&sessionOf(job.sid)?.serial?.id===job.args.serial)delete sessionOf(job.sid).serial;
      if (job && activeStatuses.has(job.status)) cancelJob(job);
      break;
    }
    case 'retry': {
      const job=jobOf(body.id);
      const owner=job && sessionOf(job.sid);
      if (!job || !owner || !['error','cancelled'].includes(job.status)) throw fault('此任务当前无法重试');
      if(job.args.replace&&!jobOf(job.args.replace.id)?.files?.includes(job.args.replace.file))throw fault('原图已更新');
      const selection=findTarget(owner,job.args.targetId);
      if (job.kind==='story'&&(!job.args.redo&&selection!==owner.messages.at(-1)||state.jobs.some(item=>item.sid===owner.id&&item.kind==='story'&&activeStatuses.has(item.status)))) throw fault('故事正在续写或已有后续，请在最新一段继续');
      if (job.kind==='outline'&&!job.args.redoScene&&job.args.passageId&&!selection?.text.includes(job.args.text)&&selection?.displayBodyRaw!==job.args.text) throw fault('原文已更新，请重新选择段落');
      if (job.kind==='reply'&&activeReply(owner)) throw fault('角色正在回复，请等待或取消当前回复');
      if (job.args.targetId&&!selection) throw fault('原消息或画面已不存在');
      if (job.kind==='reply'&&selection) {
        enqueue('reply',owner,{...clone(job.args),conversation:roleReplyConversation(owner,selection)},contextFor(owner,selection));
        break;
      }
      if (job.kind==='reply'&&!selection) {
        if (owner.messages.at(-1)?.role!=='user') throw fault('对话已有更新，请在对应消息上重新生成');
        enqueue('reply',owner,{...clone(job.args),conversation:dialogueOf(owner)},contextFor(owner));
        break;
      }
      enqueue(job.kind,owner,clone(job.args),job.args.paint?clone(job.context):contextFor(owner,selection));
      break;
    }
    case 'poseLibrary': {
      const library=state.poseLibrary??=[];
      if(body.opType==='save'){
        const name=String(body.name??'').trim().slice(0,70);
        if(!name||!body.pose?.bones||JSON.stringify(body.pose).length>500000)throw fault('收藏名称或姿势无效');
        library.unshift({id:id(),name,pose:body.pose,count:body.pose.people?.length??1});
      }else{
        const index=library.findIndex(item=>item.id===body.id);
        if(index<0)throw fault('未找到该姿势');
        if(body.opType==='load')return {pose:library[index].pose};
        if(body.opType==='delete')library.splice(index,1);
      }
      result.library=library.map(({id,name,count})=>({id,name,count}));break;
    }
    case 'poseFromText': {
      if(!session||!body.text?.trim())throw fault('请输入姿势描述');
      const config={...textConnection(),reasoningLevel:selectedEffort(session,state.connection)};
      const review=body.review;
      const rules=poseRequest+(review?' 当前处于复核阶段，比较目标与指定人物实际动作，注意相机透视。实际动作符合目标或看不清时只返回 {"keep":true}。明显不符才修改偏差部分并返回完整动作，保持其余关节不变。':'');
      const description=body.text.slice(0,2000)+(review?'\n复核数据（index 为目标人物序号）'+JSON.stringify(review).slice(0,5000):'');
      const draft=await ask(config,[{role:'system',content:rules},{role:'user',content:description}],AbortSignal.timeout(180000),true,1800);
      return review&&draft?.keep===true?{keep:true}:{plan:parsePlan(draft)};
    }
    case 'poseAnalyze': {
      const refs=saveReferences(referenceDir,[{data:body.preview,name:'最终姿势.png'}]);
      try{return {analysis:await readPose(visionConnection(),refs,body.joints,effectiveInstructions(instructionVersionOf()),AbortSignal.timeout(180000))};}
      finally{try{unlinkSync(path.join(referenceDir,refs[0].file));}catch{}}
    }
    case 'uploadControl': {
      const bytes=Buffer.from(body.data,'base64');
      if (!bytes.length || bytes.length>15_000_000) throw fault('控制图必须小于 15 MB');
      if (!['image/png','image/jpeg','image/webp'].includes(body.mime)) throw fault('请选择 PNG、JPG 或 WebP 图像');
      const form=new FormData();
      form.append('image',new Blob([bytes],{type:body.mime}),body.name.replace(/[\\/]/g,'_'));
      form.append('type','input');form.append('subfolder','Prompt-Studio');
      const response=await requestJSON(baseUrl(state.connection.comfy)+'/upload/image',{method:'POST',body:form});
      const referenceImages=body.posePreview?saveReferences(referenceDir,[{name:'最终姿势.png',data:body.posePreview}]):[];
      return {reference:[response.subfolder,response.name].filter(Boolean).join('/'),referenceImages};
    }
    default: throw fault('无法识别的操作');
  }
  save();
  removeCachedImages(unreferencedFiles);
  if (op==='deleteImages'&&body.deleteFiles===true) result.retained+=unreferencedFiles.filter(f=>existsSync(path.join(mediaDir,f))).length;
  if (body.do==='unstage'||body.do==='unref'||['deleteSession','roleMessageDelete','sceneRemove'].includes(op)) cleanReferences(referenceDir,[state.sessions,state.jobs]);
  pump();
  return result;
}

const mime={'.mp4':'video/mp4','.webm':'video/webm','.gif':'image/gif','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.gif':'image/gif'};
const files=new Set(['studio.css','instructions-v2.mjs','locale.mjs','locale-en.mjs','feed-view.mjs','pose-check.mjs','energy.mjs','index.html','atelier.mjs','novel.mjs','book.mjs','quick-tools.mjs','paint-editor.mjs','paint-regions.mjs','paint-settings.mjs','style.css','app.mjs','settings.mjs','shared.mjs','instructions.mjs','skill-import.mjs','catalog-controls.mjs','role-settings.mjs','providers.mjs','reasoning.mjs','provider-fields.mjs','guide.mjs','model-downloads.mjs','model-center.mjs']);
mime['.js']='text/javascript; charset=utf-8';
mime['.wasm']='application/wasm';mime['.task']='application/octet-stream';
for(const name of ['pose-input.mjs','pose-tools.mjs','pose-sam.mjs','pose-motion.mjs','pose-fit.mjs','pose/local/heavy.task','pose/local/hand.task','pose/local/vision_bundle.mjs','pose/local/vision_wasm_internal.js','pose/local/vision_wasm_internal.wasm'])files.add(name);
mime['.json']='application/json';
for (const name of ['pose-editor.mjs','pose/rig.json','pose/vnccs_pose_studio_core.js','pose/OrbitControls.js','pose/TransformControls.js','pose/three.module.js','pose/textures/skin_dummy.png']) files.add(name);
const port=Number(process.env.PROMPT_STUDIO_PORT || 8765);
function send(response,data,status=200) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(data));
}
async function bodyOf(request) {
  const chunks=[];
  let size=0;
  for await (const chunk of request) {
    size+=chunk.length;
    if (size>24_000_000) throw fault('上传文件太大',413);
    chunks.push(chunk);
  }
  try {return JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {throw fault('请求格式错误');}
}
// Proxy only the VNCCS endpoints on the configured ComfyUI host.
async function samImport(request,response,url){
  if(request.headers['x-prompt-studio']!=='1'||(request.headers.origin&&request.headers.origin!==url.origin))throw fault('无效的请求来源',403);
  const task=url.searchParams.get('id');
  if(!/^[a-f0-9-]{36}$/i.test(task))throw fault('识别任务编号无效');
  const base=baseUrl(state.connection.comfy)+'/vnccs/sam3d/';
  const stop=new AbortController();
  response.once('close',()=>stop.abort());
  async function call(route,options,timeout=600000){
    try{
      const res=await fetch(base+route,{...options,redirect:'error',signal:AbortSignal.any([stop.signal,AbortSignal.timeout(timeout)])});
      if(res.status===404)throw Error('未找到 VNCCS 接口，请检查 ComfyUI 的 vnccs-utils 插件');
      const data=await res.json();
      if(!res.ok||data.error)throw Error(String(data.error?.message||data.error||res.statusText).slice(0,350));
      return data;
    }catch(e){
      throw fault('VNCCS · '+(e.name==='TimeoutError'?'识别超时':e.cause?'请检查 ComfyUI 是否已启动 · '+errorText(e):e.message),502);
    }
  }
  if(request.method==='GET')return send(response,await call('import_status/'+task,{},4000));
  const mime=request.headers['content-type'];
  if(!['image/png','image/jpeg','image/webp'].includes(mime))throw fault('图片格式无效');
  const parts=[];let size=0;
  for await(const chunk of request){
    if((size+=chunk.length)>32*1024*1024)throw fault('图片不得超过 32 MB',413);
    parts.push(chunk);
  }
  if(!size)throw fault('图片为空');
  const form=new FormData();
  form.append('task_id',task);
  form.append('image',new Blob(parts,{type:mime}),'pose.'+mime.split('/')[1]);
  const data=await call('process_image_to_pose_json',{method:'POST',body:form});
  const pose=data.pose_data||(data.pose_json&&JSON.parse(data.pose_json));
  if(!pose||typeof pose!=='object')throw fault('SAM 3D Body 未返回姿势');
  const {mesh}=await call('render_mesh_overlay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pose_data:pose,body_preset:{},pose_adjust:0})});
  if(!mesh?.vertices?.length||!mesh.faces?.length)throw fault('VNCCS 未返回有效的人体网格');
  send(response,{pose,mesh});
}
function serve(response,filename,cache=false) {
  if (!existsSync(filename)) {send(response,{error:'未找到文件'},404);return;}
  response.writeHead(200,{'Content-Type':mime[path.extname(filename)] || 'application/octet-stream',
    'Cache-Control':cache ? 'private, max-age=31536000, immutable':'no-cache','X-Content-Type-Options':'nosniff'});
  createReadStream(filename).pipe(response);
}

export const server=http.createServer(async (request,response)=>{
  try {
    const host=request.headers.host;
    const boundPort=server.address()?.port;
    if (![`localhost:${boundPort}`,`127.0.0.1:${boundPort}`].includes(host)) throw fault('只接受本机访问',403);
    response.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    const url=new URL(request.url,'http://'+host);
    if (request.method==='GET' && url.pathname==='/api/health') {
      return send(response,{application:'prompt-studio',dataIdentity,version:appVersion});
    }
    if (request.method==='GET' && url.pathname==='/api/state') {
      return send(response,Number(url.searchParams.get('since') ?? -1)===state.revision ? {revision:state.revision} : snapshot(url.searchParams.get('focus')));
    }
    if(url.pathname==='/api/theme-asset'&&request.method==='POST'){
      if(request.headers['x-prompt-studio']!=='1'||(request.headers.origin&&request.headers.origin!==url.origin))throw fault('无效来源',403);
      const limit=128*1024*1024;
      const chunks=[];let n=0;
      for await(const chunk of request){n+=chunk.length;if(n>limit)throw fault('背景文件上限 128 MB',413);chunks.push(chunk)}
      const bytes=Buffer.concat(chunks),magic=bytes.toString('hex',0,8);
      const ext=magic==='89504e470d0a1a0a'?'png':magic.startsWith('ffd8ff')?'jpg':magic.startsWith('47494638')?'gif':bytes.toString('ascii',8,12)==='WEBP'?'webp':bytes.toString('ascii',4,8)==='ftyp'?'mp4':magic.startsWith('1a45dfa3')?'webm':'';
      if(!ext)throw fault('请选择 PNG、JPG、WebP、GIF、MP4 或 WebM');
      mkdirSync(themeDir,{recursive:true});const file=id()+'.'+ext;writeFileSync(path.join(themeDir,file),bytes);return send(response,{file});
    }
    if (url.pathname==='/api/sam3d'&&['POST','GET'].includes(request.method))return await samImport(request,response,url);
    if (request.method==='POST' && url.pathname==='/api/action') {
      if (request.headers['x-prompt-studio']!=='1' || (request.headers.origin && request.headers.origin!==url.origin)) throw fault('无效的请求来源',403);
      clients++;
      try{
        const input=await bodyOf(request);
        if(input.op==='readVersions'){
          const s=sessionOf(input.sid),x=s&&(input.targetId===s.id?s:findTarget(s,input.targetId));
          if(!x)throw fault('记录已移除');
          return send(response,selectFields(x,['versions','editions','routeHistory']));
        }
        return send(response,await action(input));
      }finally{clients--;scheduleEviction()}
    }
    if (request.method!=='GET') throw fault('未找到请求',404);
    if(/^\/theme\/[a-f0-9-]{36}\.(png|jpg|jpeg|webp|gif|mp4|webm)$/.test(url.pathname)){
      const file=path.join(themeDir,path.basename(url.pathname));
      if(!existsSync(file))throw fault('找不到背景',404);
      const size=statSync(file).size,range=/^bytes=(\d+)-(\d*)$/.exec(request.headers.range||'');
      const start=Number(range?.[1]||0),end=Math.min(size-1,Number(range?.[2]||size-1));
      if(start>end)throw fault('范围无效',416);
      response.writeHead(range?206:200,{'Content-Type':mime[path.extname(file)],'Accept-Ranges':'bytes','Content-Length':end-start+1,...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{}),'Cache-Control':'private, max-age=31536000, immutable'});
      return createReadStream(file,{start,end}).pipe(response);
    }
    if(url.pathname.startsWith('/portrait/')){
      const record=state.roleCards.find(x=>x.id===url.pathname.slice(10));
      if(/^[a-f0-9-]{36}\.charx$/.test(record?.source)){
        const buf=charxJSON(readFileSync(path.join(cardsDir,record.source)),true);
        const sig=buf.toString('hex',0,8);
        const type=sig==='89504e470d0a1a0a'?'image/png':sig.startsWith('ffd8ff')?'image/jpeg':buf.toString('ascii',8,12)==='WEBP'?'image/webp':null;
        if(!type)throw fault('无可用角色图',404);
        response.writeHead(200,{'Content-Type':type,'Cache-Control':'private, max-age=86400'});return response.end(buf);
      }
      if(!/^[a-f0-9-]{36}\.png$/.test(record?.source))throw fault('无角色卡图片',404);
      return serve(response,path.join(cardsDir,record.source));
    }
    if (url.pathname.startsWith('/media/') && mediaFilename.test(url.pathname.slice(7))) return serve(response,path.join(mediaDir,path.basename(url.pathname)),true);
    if (url.pathname.startsWith('/reference/')&&referenceFilename.test(url.pathname.slice(11))) return serve(response,path.join(referenceDir,url.pathname.slice(11)),true);
    if (url.pathname.startsWith('/card-export/')) {
      const record=state.roleCards.find(item=>item.id===url.pathname.slice(13));
      if (!record) throw fault('找不到角色卡',404);
      const name=record.edited?record.name+'.json':record.filename??record.name+'.json';
      const source=!record.edited&&record.source && /^[a-f0-9-]{36}\.(json|png|charx)$/u.test(record.source)?path.join(cardsDir,record.source):null;
      const bytes=source&&existsSync(source)?readFileSync(source):Buffer.from(JSON.stringify({
        spec:'chara_card_v3',spec_version:'3.0',data:{...record.card,alternate_greetings:record.card.greetings,
          character_book:{entries:record.card.lore},extensions:{regex_scripts:record.card.regexes??[]}}
      },null,2));
      response.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(name),'Cache-Control':'no-store'});
      return response.end(bytes);
    }
    const name=url.pathname==='/' ? 'index.html':url.pathname.slice(1);
    if (files.has(name)) return serve(response,path.join(root,'public',name));
    throw fault('未找到页面',404);
  } catch (error) {
    send(response,{error:errorText(error),aiFailure:!!error.aiFailure},typeof error.status==='number' && error.status>=400 && error.status<600 ? error.status : 400);
  }
});
let address=`http://127.0.0.1:${port}`;
const openOnStart=process.platform==='win32' && process.argv.includes('--open');
function openBrowser() {
  execFile('rundll32.exe',['url.dll,FileProtocolHandler',address],{windowsHide:true},()=>{});
}
server.on('error',async error=>{
  if (openOnStart && error.code==='EADDRINUSE') {
    try {
      const snapshot=await requestJSON(address+'/api/state');
      if (Array.isArray(snapshot.sessions) && Array.isArray(snapshot.profiles)) {
        openBrowser();
        return;
      }
    } catch {}
  }
  process.stderr.write(errorText(error)+'\n');
  process.exitCode=1;
});
server.listen(port,'127.0.0.1',async()=>{
  address=`http://127.0.0.1:${server.address().port}`;
  if(disk){
    if(!state.qwenStudioInstalled)installQwen(state,readJSON(path.join(root,'qwen21.json')),inspectWorkflow,id);
    for(const profile of state.profiles)upgradeQwen(profile,id);
  }
  for (const job of state.jobs) {
    if (!activeStatuses.has(job.status)) continue;
    if (job.status==='queued' || job.comfyId) job.status='queued';
    else Object.assign(job,{status:'error',error:'软件关闭时此任务未完成，可以单独重试'});
  }
  // Older HD records only stored the source filename, not the resolved random seed.
  const originals=new Map(state.jobs.filter(j=>j.files?.length&&!j.args?.upscale).flatMap(j=>j.files.map(f=>[f,j.used])));
  for (const job of state.jobs) if (job.args?.upscale) {
    const used=job.args.originalUsed??originals.get(job.args.upscale.file);
    if (used) {
      job.args.originalUsed??=clone(used);
      for (const file of job.files??[]) originals.set(file,used);
    }
  }
  // Migrate the cards already stored inside old conversations once.
  if (!state.cardsMigrated) {
    for (const session of state.sessions) if (session.card&&!session.cardId) session.cardId=saveRoleCard(session.card).id;
    state.cardsMigrated=true;
  }
  for(const s of state.sessions)if(s.serial&&!state.jobs.some(j=>j.sid===s.id&&j.args.serial===s.serial.id&&activeStatuses.has(j.status)))delete s.serial;
  if (!state.sessions.some(x=>!x.slot)) addSession('single');
  for (const session of state.sessions) for (const target of [...session.scenes,...session.messages]) {
    const used=new Set();
    for (const version of target.versions??[]) {
      if (!version.id||used.has(version.id)) version.id=id();
      used.add(version.id);
    }
  }
  if (!state.modelDefaultsMigrated) {
    const legacyAnimaWriting='使用英文。优先用清晰的标签表达画面，先写人物和主体，然后写动作、场景、光线、镜头和风格。用逗号分隔。负面词围绕画面的具体问题。';
    for (const profile of state.profiles) if (profile.writing===legacyAnimaWriting) profile.writing='';
    state.modelDefaultsMigrated=true;
  }
  if (state.roleDisplayVersion!==2) {
    for (const session of state.sessions) if (session.mode==='role') await refreshRoleDisplay(session);
    state.roleDisplayVersion=2;
  }
  save();
  cleanReferences(referenceDir,[state.sessions,state.jobs]);
  evict(true);
  process.stdout.write(`Prompt Studio · ${address}\n`);
  if (openOnStart) openBrowser();
  void refreshCatalog().catch(()=>{});
  pump();
});

async function listModels(body){
 let c;
 if(body.profile){
   const p=Object.hasOwn(state.apiProfiles.text,body.profile)&&state.apiProfiles.text[body.profile];
   if(!p)throw fault('请重新选择已保存的连接');
   c=textConnection({provider:p.provider,protocol:p.protocol,deepseek:p.endpoint});
 }else if(body.endpoint!=null){
   const p=normalizeProvider(body.provider,body.protocol,body.endpoint,'list');
   c=body.vision?visionConnection(state.connection,{...p,mode:'independent'}):textConnection({...p,deepseek:p.endpoint});
   if(body.key?.trim())c.key=body.key.trim();
 }else c=textConnection();
 if(!c.key&&!c.allowNoKey)throw fault('请先填写此地址对应的 API Key');
 const headers=c.protocol==='anthropic'?{'anthropic-version':'2023-06-01',...(c.key?{'x-api-key':c.key}:{})}:c.key?{Authorization:'Bearer '+c.key}:{};
 const ids=new Set(),signal=AbortSignal.timeout(15000);
 let cursor='';
 for(let page=0;page<20;page++){
   let r;
   try{r=await fetch(baseUrl(c.deepseek)+'/models'+(cursor?'?after_id='+encodeURIComponent(cursor):''),{headers,redirect:'error',signal})}
   catch{throw fault(signal.aborted?'读取模型超时，请重试':'无法连接模型列表，请检查 API 地址和网络')}
   if(!r.ok)throw fault('读取模型失败（HTTP '+r.status+'）'+([401,403].includes(r.status)?'，请核对密钥与权限':'，可手填模型 ID'));
   const json=await r.json().catch(()=>null),items=json?.data??json?.models??json;
   if(!Array.isArray(items))throw fault('该接口没有返回模型列表，请手填模型 ID');
   for(const item of items){
     const id=typeof item==='string'?item:item?.id??item?.name;
     if(typeof id==='string'&&id.trim())ids.add(id.trim());
   }
   if(c.protocol!=='anthropic'||!json?.has_more||!json.last_id||json.last_id===cursor)break;
   cursor=json.last_id;
 }
 if(!ids.size)throw fault('没有可列出的模型，请检查权限或手填模型 ID');
 return {models:[...ids].sort()};
}
