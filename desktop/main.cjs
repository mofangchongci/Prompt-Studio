const {app, Notification, BrowserWindow, Menu, dialog, ipcMain,shell} = require('electron');
const {createHash, randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {existsSync, mkdirSync, constants} = require('node:fs');
const {copyFile, link, unlink} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {checkComfy,launchPlan,launchComfy,startupDialog}=require('./comfy-launch.cjs');
const {installPortable,availablePort,validPortable,hardwareInfo,chooseVariant}=require('./comfy-install.cjs');
const {folders:modelFolders,customFile,installModels,cleanTransfers}=require('./model-install.cjs');

app.setName('Prompt Studio Public');
const publicUserData=path.join(app.getPath('appData'),'Prompt Studio Public');
mkdirSync(publicUserData,{recursive:true});
app.setPath('userData',publicUserData);
app.setAppUserModelId('PromptStudio.Public.Desktop');
const {attachEditing}=require('./edit-menu.cjs');
const uiFile=path.join(publicUserData,'interface.json');
const ui={language:'zh-CN',zoom:100};
try{
  const saved=JSON.parse(require('node:fs').readFileSync(uiFile,'utf8'));
  if(saved.language==='en')ui.language='en';
  if(Number.isInteger(saved.zoom)&&saved.zoom>=60&&saved.zoom<=200)ui.zoom=saved.zoom;
}catch{}
function saveUI(patch){
  Object.assign(ui,patch);
  try{require('node:fs').writeFileSync(uiFile,JSON.stringify(ui))}catch(e){console.warn(e.message)}
}
ipcMain.on('studio:get-language',e=>{e.returnValue=e.sender===window?.webContents?ui.language:'zh-CN'});
ipcMain.on('studio:language',(e,language)=>{
  validateAssetWindow(e);
  if(['en','zh-CN'].includes(language))saveUI({language});
});
let window;
let studioOrigin,runtime,power;
let comfyStatus={phase:'checking'};
let startingComfy;
let selectedInstall,installController,installTask;
let installStatus={phase:'idle',detail:'请选择安装目录。',active:false};
let registeredInstall;
let guideUrls=new Set();
let modelRecommendations=[],selectedModelRoot,modelJob,modelController,modelTask;
let modelStatus={phase:'idle',active:false,detail:'请选择模型和安装目录。'};

function installationPaths() {
  const data=process.env.PROMPT_STUDIO_DESKTOP_TEST&&process.env.PROMPT_STUDIO_DATA || path.join(app.getPath('userData'),'studio');
  return {data,sourceRoot:''};
}

const assetFolders={
  upscale_models:['upscale_models'],model_patches:['model_patches'],
  checkpoints:['checkpoints'], diffusion_models:['diffusion_models','unet'], text_encoders:['text_encoders','clip'],
  vae:['vae'], controlnet:['controlnet','t2i_adapter'], clip_vision:['clip_vision'], loras:['loras']
};
const assetExtensions=['safetensors','ckpt','pt','pth','gguf','bin','sft','pkl'];
let selectedAsset;

function validateAssetWindow(event) {
  if (!window || event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame ||
    !sameOrigin(event.senderFrame.url)) {
    throw new Error('无效的模型文件选择请求');
  }
}

function publishComfy(phase,detail='') {
  comfyStatus={phase,detail};
  if (window&&!window.isDestroyed()) window.webContents.send('studio:comfy-status',comfyStatus);
  return comfyStatus;
}

async function comfyAddress() {
  const state=runtime?runtime.info():await studioState();
  registeredInstall=state.comfyInstall;
  return state.comfy??state.connection.comfy;
}

async function studioState() {return fetch(studioOrigin+'/api/state',{signal:AbortSignal.timeout(5000)}).then(response=>response.json());}
ipcMain.handle('studio:notify',(event,body)=>{
  validateAssetWindow(event);
  if(window.isFocused()&&!window.isMinimized())return;
  const focus=()=>{if(!window||window.isDestroyed())return;window.restore();window.show();window.focus()};
  if(Notification.isSupported()){
    const tip=new Notification({title:'Prompt Studio Public',body:String(body).slice(0,80),silent:true});
    tip.on('click',focus);tip.on('failed',()=>window?.flashFrame(true));tip.show();
  }else window.flashFrame(true);
});
ipcMain.handle('studio:reveal-image',(event,name)=>{
  validateAssetWindow(event);
  if (typeof name!=='string'||!/^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/u.test(name)) throw Error('成图文件名无效');
  const file=path.join(installationPaths().data,'media',name);
  if (!existsSync(file)) throw Error('图片已被移动或删除');
  shell.showItemInFolder(file);
});
ipcMain.handle('studio:open-source',async(event,value)=>{
  validateAssetWindow(event);
  const url=new URL(value);
  if (!['https:','http:'].includes(url.protocol)||url.username||url.password) throw Error('来源地址无效');
  const contains=item=>item.search?.sources?.some(source=>source.url===url.href);
  const state=await studioState();
  if (!state.sessions.some(session=>[...session.messages,...session.scenes].some(item=>contains(item)||item.versions?.some(contains)))) throw Error('找不到来源');
  await shell.openExternal(url.href);
});
async function studioAction(body,signal) {
  const response=await fetch(studioOrigin+'/api/action',{method:'POST',headers:{'Content-Type':'application/json','X-Prompt-Studio':'1'},body:JSON.stringify(body),signal});
  const result=await response.json();if(!response.ok) throw new Error(result.error||'工作台请求失败');return result;
}

function publishInstall(value) {
  installStatus={...installStatus,...value};
  if (window&&!window.isDestroyed()) window.webContents.send('studio:install-status',installStatus);
  return installStatus;
}

async function detectComfy() {
  if (startingComfy) return comfyStatus;
  const address=await comfyAddress();
  return publishComfy(await checkComfy(address)?'online':'offline',address);
}

async function startLocalComfy(signal) {
  if (startingComfy) return startingComfy;
  const address=await comfyAddress();
  signal?.throwIfAborted();
  if (await checkComfy(address)) return publishComfy('online',address);
  if (startingComfy) return startingComfy;
  const {sourceRoot,data}=installationPaths();
  const plan=launchPlan(sourceRoot,address,registeredInstall);
  if (!plan) return publishComfy('offline','未找到可启动的本机 ComfyUI，请检查连接地址或手动启动。');
  publishComfy('starting','正在启动 ComfyUI，请稍候…');
  startingComfy=(async()=>{
    let child, failure;
    try {
      child=launchComfy(plan,data);
      power?.owned(child,address);
      child.once('error',error=>{failure=error.message;});
      child.once('exit',code=>{failure='启动进程退出（'+code+'）';});
      for (let attempt=0;attempt<90;attempt++) {
        signal?.throwIfAborted();
        if (await checkComfy(address)) {
          publishComfy('online',address);
          void fetch(studioOrigin+'/api/action',{method:'POST',headers:{'Content-Type':'application/json','X-Prompt-Studio':'1'},body:JSON.stringify({op:'refreshCatalog'})}).catch(()=>{});
          return comfyStatus;
        }
        if (failure) return publishComfy('offline',failure+'，请查看 comfy-startup.log');
        await new Promise(resolve=>setTimeout(resolve,1200));
      }
      return publishComfy('offline','等待 ComfyUI 超时，请查看 comfy-startup.log');
    } catch(error) {return publishComfy('offline',error.message);}
    finally {startingComfy=undefined;}
  })();
  return startingComfy;
}

async function promptComfyAtStartup() {
  const status=await detectComfy();
  if (status.phase==='online'||!window) return;
  if (!(runtime?runtime.info():await studioState()).onboarding?.done) return;
  const plan=launchPlan(installationPaths().sourceRoot,await comfyAddress(),registeredInstall);
  const answer=await startupDialog(dialog,window,!!plan,ui.language==='en');
  if (answer.response===0) {
    if (plan) void startLocalComfy();
    else await detectComfy();
  }
}

ipcMain.handle('studio:comfy-status',event=>{validateAssetWindow(event);return comfyStatus;});
ipcMain.handle('studio:comfy-check',event=>{validateAssetWindow(event);return detectComfy();});
ipcMain.handle('studio:comfy-start',event=>{validateAssetWindow(event);void startLocalComfy().catch(error=>publishComfy('offline',error.message));return comfyStatus;});

ipcMain.handle('studio:install-status',event=>{validateAssetWindow(event);return installStatus;});
ipcMain.handle('studio:pick-install-directory',async(event,existing=false)=>{
  validateAssetWindow(event);
  if (installController) throw new Error('安装任务正在进行');
  const choice=await dialog.showOpenDialog(window,{title:ui.language==='en'?(existing?'Select portable ComfyUI folder':'Select installation folder'):existing?'选择已有 ComfyUI 便携版文件夹':'选择 ComfyUI 安装目录',properties:['openDirectory','createDirectory','dontAddToRecent']});
  if (choice.canceled||!choice.filePaths[0]) return null;
  let folder=choice.filePaths[0];
  if (existing&&!validPortable(folder)&&validPortable(path.join(folder,'ComfyUI-Portable'))) folder=path.join(folder,'ComfyUI-Portable');
  if (existing&&!validPortable(folder)) throw new Error('该文件夹缺少 ComfyUI/main.py 或 python_embeded/python.exe');
  selectedInstall={token:randomUUID(),folder,existing:!!existing};
  return {token:selectedInstall.token,path:existing?folder:path.join(folder,'ComfyUI-Portable'),existing:!!existing};
});

ipcMain.handle('studio:start-install',async(event,token,requested='auto')=>{
  validateAssetWindow(event);
  if (installController) throw new Error('已有安装任务正在进行');
  if (!selectedInstall||selectedInstall.token!==token) throw new Error('请重新选择安装目录');
  const selected=selectedInstall;selectedInstall=undefined;
  const controller=new AbortController();installController=controller;
  installStatus={phase:'planning',detail:'准备安装…',active:true,progress:null,path:selected.existing?selected.folder:path.join(selected.folder,'ComfyUI-Portable')};publishInstall({});
  const advice=(phase,details,signal)=>studioAction({op:'installAdvice',phase,details},signal);
  installTask=(async()=>{
    let installed;
    try {
      if (selected.existing) installed={root:selected.folder,variant:chooseVariant(await hardwareInfo(),requested),version:'已有安装'};
      else installed=await installPortable({parent:selected.folder,requested,signal:controller.signal,publish:publishInstall,advice});
      controller.signal.throwIfAborted();
      publishInstall({phase:'starting',detail:'安装文件就绪，正在注册并启动 ComfyUI',path:installed.root,progress:1});
      const port=await availablePort();
      await studioAction({op:'registerComfyInstall',...installed,port},controller.signal);
      registeredInstall=installed;
      if (startingComfy) await startingComfy;
      const status=await startLocalComfy(controller.signal);
      if (status?.phase!=='online') throw new Error(status?.detail||'ComfyUI 暂未成功启动');
      publishInstall({phase:'done',active:false,progress:1,detail:'ComfyUI 已安装并连接成功',url:'http://127.0.0.1:'+port});
    } catch(error) {
      if (controller.signal.aborted) {publishInstall({phase:'cancelled',active:false,detail:'安装已取消。'});return;}
      const message=String(error.message||error).replaceAll(selected.folder,'[安装目录]').slice(0,2000);
      publishInstall({phase:'diagnostic',detail:'安装或启动遇到问题，正在请 AI 分析原因…',error:message});
      let analysis='';
      try {analysis=(await advice('diagnostic',{phase:installed?'startup':'install',error:message},controller.signal)).reason;}catch{}
      if (controller.signal.aborted) {publishInstall({phase:'cancelled',active:false,detail:'安装助手已取消。'});return;}
      publishInstall({phase:'error',active:false,detail:installed?'安装文件已就绪，启动或注册需要检查。':'安装未完成，请检查原因后重试。',error:message,diagnosis:analysis||''});
    } finally {installController=undefined;installTask=undefined;}
  })();
  return installStatus;
});
ipcMain.handle('studio:cancel-install',event=>{validateAssetWindow(event);if (installController&&installStatus.phase!=='starting') installController.abort();return installStatus;});

function publishModels(value){
  modelStatus={...modelStatus,...value};
  if(window&&!window.isDestroyed()) window.webContents.send('studio:model-status',modelStatus);
  return modelStatus;
}
ipcMain.handle('studio:model-status',event=>{validateAssetWindow(event);return modelStatus;});
ipcMain.handle('studio:pick-model-root',async event=>{
  validateAssetWindow(event);
  if(modelTask||modelJob) throw Error('请先完成或取消当前模型下载');
  const registered=registeredInstall?.root&&path.join(registeredInstall.root,'ComfyUI','models');
  const choice=await dialog.showOpenDialog(window,{title:ui.language==='en'?'Select the ComfyUI models folder or your model library':'选择 ComfyUI models 根目录或自定义模型库',defaultPath:[registered].find(value=>value&&existsSync(value)),properties:['openDirectory','createDirectory','dontAddToRecent']});
  if(choice.canceled||!choice.filePaths[0]) return null;
  selectedModelRoot={token:randomUUID(),root:choice.filePaths[0]};
  return {token:selectedModelRoot.token,path:selectedModelRoot.root};
});
function runModelJob(){
  const job=modelJob,controller=new AbortController();
  modelController=controller;
  publishModels({active:true,error:'',detail:'正在准备模型安装…'});
  modelTask=(async()=>{
    try {
      if(!job.planned){
        publishModels({phase:'planning',active:true,detail:'正在调用 AI 分析模型文件及安装目录…',progress:null,error:'',advice:''});
        const details={name:job.name,files:job.files.map(({name,folder,url})=>({name,folder,source:new URL(url).hostname})),folders:modelFolders};
        const advice=await studioAction({op:'modelInstallAdvice',details},controller.signal);
        controller.signal.throwIfAborted();
        job.files=job.files.map((file,index)=>({...file,folder:file.folder==='auto'?advice.folders?.[index]:file.folder}));
        if(job.files.some(file=>!modelFolders.includes(file.folder))) throw Error('AI 无法确定模型类型，请取消后手动选择文件类型');
        job.planned=true;
        publishModels({advice:String(advice.reason||'').slice(0,3000)});
      }
      const results=await installModels({root:job.root,files:job.files,transfers:job.transfers,signal:controller.signal,publish:publishModels});
      await cleanTransfers(job.transfers);
      modelJob=undefined;
      let refreshed=false;
      try{await studioAction({op:'refreshCatalog'},AbortSignal.timeout(15000));refreshed=true;}catch{}
      publishModels({phase:'done',active:false,progress:1,detail:refreshed?'模型文件安装完成，已刷新 ComfyUI 选项。':'模型文件安装完成。ComfyUI 在线后可手动刷新选项。',results});
    }catch(error){
      if(job.cancelled){await cleanTransfers(job.transfers);modelJob=undefined;publishModels({phase:'cancelled',active:false,detail:'下载已取消，已完成的模型文件保留。',progress:null,error:''});}
      else if(controller.signal.aborted) publishModels({phase:'paused',active:false,detail:'已暂停，继续时将尝试断点续传。'});
      else publishModels({phase:'error',active:false,detail:'安装未完成，可重试或取消。',error:String(error.message||error).slice(0,1000)});
    }finally{modelTask=undefined;modelController=undefined;}
  })();
  return modelStatus;
}
ipcMain.handle('studio:start-model-install',(event,input)=>{
  validateAssetWindow(event);
  if(modelTask||modelJob) throw Error('已有模型安装任务');
  if(!selectedModelRoot||input.token!==selectedModelRoot.token) throw Error('请先选择安装目录');
  const recommendation=modelRecommendations.find(entry=>entry.id===input.id);
  const files=recommendation?structuredClone(recommendation.files):[customFile(input.url,input.folder,input.filename)];
  modelJob={root:selectedModelRoot.root,name:recommendation?.name||files[0].name,files,transfers:{},planned:false};
  modelStatus={phase:'planning',active:true,path:modelJob.root,detail:'准备安装…',progress:null};
  return runModelJob();
});
ipcMain.handle('studio:pause-model-install',event=>{validateAssetWindow(event);if(modelStatus.phase==='downloading') modelController?.abort();return modelStatus;});
ipcMain.handle('studio:resume-model-install',event=>{validateAssetWindow(event);if(modelTask||!modelJob) throw Error('没有可继续的任务');return runModelJob();});
ipcMain.handle('studio:cancel-model-install',async event=>{
  validateAssetWindow(event);
  if(modelJob){modelJob.cancelled=true;if(modelTask){modelController?.abort();await modelTask;}else{await cleanTransfers(modelJob.transfers);modelJob=undefined;publishModels({phase:'cancelled',active:false,detail:'下载已取消。',progress:null,error:''});}}
  return modelStatus;
});

function localAssetRoots(folder) {
  const roots=registeredInstall?.root?[path.join(registeredInstall.root,'ComfyUI','models')]:[];
  return roots.flatMap(root=>assetFolders[folder].map(category=>path.join(root,category))).filter(directory=>existsSync(directory));
}

ipcMain.handle('studio:pick-asset',async (event,folder)=>{
  validateAssetWindow(event);
  if (!Object.hasOwn(assetFolders,folder)) throw new Error('未知的模型文件类型');
  selectedAsset=undefined;
  const roots=localAssetRoots(folder);
  const selected=await dialog.showOpenDialog(window,{
    title:ui.language==='en'?(folder==='loras'?'Select LoRA':'Select model'):folder==='loras' ? '从文件夹选择 LoRA':'从文件夹选择模型',
    defaultPath:roots[0],
    properties:['openFile','dontAddToRecent'],
    filters:[{name:'模型权重',extensions:assetExtensions}]
  });
  if (selected.canceled || !selected.filePaths[0]) return null;
  const filename=selected.filePaths[0];
  const token=randomUUID();
  selectedAsset={token,filename,folder,expires:Date.now()+300000};
  for (const root of roots) {
    const relative=path.relative(root,filename);
    if (relative && relative!=='..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative)) {
      return {path:filename,relative,token};
    }
  }
  return {path:filename,token};
});

ipcMain.handle('studio:add-asset',async (event,token)=>{
  validateAssetWindow(event);
  const choice=selectedAsset;
  if (!choice || choice.token!==token || choice.expires<Date.now()) throw new Error('请重新选择要添加的模型文件');
  selectedAsset=undefined;
  const settings=await fetch(studioOrigin+'/api/state',{signal:AbortSignal.timeout(5000)}).then(response=>response.json());
  const comfyHost=new URL(settings.connection.comfy).hostname;
  const directory=localAssetRoots(choice.folder)[0];
  if (!directory || !['127.0.0.1','localhost','[::1]'].includes(comfyHost)) {
    throw new Error('请把文件放入 ComfyUI 使用的模型目录，再刷新选项。');
  }
  const filename=path.basename(choice.filename);
  if (!assetExtensions.includes(path.extname(filename).slice(1).toLowerCase())) throw new Error('请选择模型权重文件');
  const destination=path.join(directory,filename);
  if (existsSync(destination)) throw new Error('ComfyUI 模型目录已有同名文件，请在列表中选择');
  const confirmed=await dialog.showMessageBox(window,{
    type:'question', title:ui.language==='en'?'Add model file':'添加模型文件',
    message:ui.language==='en'?'Copy this file into the local ComfyUI model folder?':'复制所选文件到本机 ComfyUI 模型目录？',
    detail:filename+'\n'+directory,
    buttons:ui.language==='en'?['Copy and add','Cancel']:['复制并添加','取消'],defaultId:0,cancelId:1
  });
  if (confirmed.response!==0) return '';
  const temporary=path.join(directory,'.prompt-studio-'+randomUUID()+'.partial');
  try {
    await copyFile(choice.filename,temporary,constants.COPYFILE_EXCL);
    try {await link(temporary,destination);}
    catch (error) {
      if (!['ENOTSUP','EPERM','ENOSYS'].includes(error.code)) throw error;
      await copyFile(temporary,destination,constants.COPYFILE_EXCL);
    }
  } finally {
    await unlink(temporary).catch(()=>{});
  }
  return filename;
});

async function connectStudio() {
  const {data}=installationPaths();
  process.env.PROMPT_STUDIO_DATA=data;
  if(!process.env.PROMPT_STUDIO_DESKTOP_TEST) delete process.env.DEEPSEEK_API_KEY;
  process.env.PROMPT_STUDIO_SQLITE='1';
  process.env.PROMPT_STUDIO_PORT = '0';
  const serverUrl = pathToFileURL(path.join(app.getAppPath(), 'server.mjs'));
  const studio=await import(serverUrl.href);
  const {server}=studio;runtime=studio.runtime;power.bind(runtime,server);
  let timer,kinds=[];
  server.on('studioComplete',kind=>{
    kinds.push(kind);
    timer??=setTimeout(()=>{
      const done=kinds;kinds=[];timer=null;
      if(window&&!window.isDestroyed())window.webContents.send('studio:completed',done);
    },550);
  });
  if (!server.listening) await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

function sameOrigin(value) {
  try {return new URL(value).origin === studioOrigin;} catch {return false;}
}

async function createWindow() {
  studioOrigin ||= await connectStudio();
  guideUrls=new Set((await import(pathToFileURL(path.join(app.getAppPath(),'public/providers.mjs')).href)).guideUrls);
  guideUrls.add('https://app.tavily.com/');
  const downloadCatalog=await import(pathToFileURL(path.join(app.getAppPath(),'public/model-downloads.mjs')).href);
  modelRecommendations=downloadCatalog.modelRecommendations;
  for(const url of [...modelRecommendations.map(entry=>entry.page),...downloadCatalog.modelSourceLinks.map(([,url])=>url)]) guideUrls.add(url);
  registeredInstall=(runtime?runtime.info():await studioState()).comfyInstall;
  window = new BrowserWindow({
    title: 'Prompt Studio Public',
    width: 1440,
    height: 920,
    minWidth: 540,
    minHeight: 610,
    show: false,
    backgroundColor: '#12141a',
    icon: path.join(app.getAppPath(), 'desktop', 'app.ico'),
    webPreferences: {backgroundThrottling:true,preload:path.join(app.getAppPath(),'desktop','preload.cjs'),contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged}
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({url}) => {
    if (guideUrls.has(url)||guideUrls.has(url.replace(/\/$/u,''))||guideUrls.has(url+'/')) {void shell.openExternal(url);return {action:'deny'};}
    if (!sameOrigin(url) || !['/media/','/reference/'].some(prefix=>new URL(url).pathname.startsWith(prefix))) return {action: 'deny'};
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        title: ui.language==='en'?'Prompt Studio · Preview':'Prompt Studio · 成图预览', width: 960, height: 820, backgroundColor: '#12141a',
        autoHideMenuBar: true, webPreferences: {nodeIntegration: false, contextIsolation: true, sandbox: true}
      }
    };
  });
  attachEditing(window,ui,saveUI);
  window.webContents.on('did-create-window',child=>attachEditing(child,ui));
  power.attach(window);
  const resumed=power.asleep();
  window.once('ready-to-show', () => {
    window?.show();
    if (!resumed&&!process.env.PROMPT_STUDIO_DESKTOP_TEST) void promptComfyAtStartup().catch(error=>publishComfy('offline',error.message));
  });
  window.on('closed', () => {window = null;});
  await window.loadURL(studioOrigin);
}

if (!process.env.PROMPT_STUDIO_DESKTOP_TEST && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window)return void power?.wake();
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    power=require('./power.cjs')({english:()=>ui.language==='en',window:()=>window,runtime:()=>runtime,create:createWindow,validate:validateAssetWindow,
      busy:()=>!!(startingComfy||installTask||modelTask),offline:()=>publishComfy('offline','已按游戏模式设置关闭'),check:checkComfy,start:startLocalComfy});
    await createWindow();
  }).catch(error => {
    dialog.showErrorBox('Prompt Studio 启动失败', error.message);
    app.quit();
  });
  app.on('window-all-closed', () => {if(!power?.asleep())app.quit()});
  app.on('before-quit',event=>{
    if (!installTask&&!modelTask&&!modelJob) return;
    event.preventDefault();installController?.abort();
    if(modelJob) modelJob.cancelled=true;
    modelController?.abort();
    const cleanup=modelTask??cleanTransfers(modelJob?.transfers).then(()=>{modelJob=undefined;});
    void Promise.allSettled([installTask,cleanup]).then(()=>app.quit());
  });
}
