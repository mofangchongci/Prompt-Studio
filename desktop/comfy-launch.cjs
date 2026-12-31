const path=require('node:path');
const {existsSync,openSync,closeSync,mkdirSync}=require('node:fs');
const {spawn}=require('node:child_process');

async function checkComfy(address,timeout=1800) {
  try {
    const response=await fetch(address.replace(/\/$/u,'')+'/system_stats',{signal:AbortSignal.timeout(timeout),redirect:'error'});
    if (!response.ok) return false;
    const stats=await response.json();
    return !!stats.system&&Array.isArray(stats.devices);
  } catch {return false;}
}

function launchPlan(sourceRoot,address,registered) {
  const url=new URL(address);
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.protocol!=='http:'||url.pathname!=='/') return null;
  const listen=['--listen',url.hostname==='[::1]'?'::1':'127.0.0.1','--port',url.port||'80','--disable-auto-launch'];
  if (registered?.root) {
    const root=registered.root,executable=path.join(root,'python_embeded','python.exe');
    if (!existsSync(executable)||!existsSync(path.join(root,'ComfyUI','main.py'))) return null;
    const args=['-s',path.join('ComfyUI','main.py'),'--windows-standalone-build',...listen];
    if (registered.variant==='cpu') args.push('--cpu');
    return {executable,cwd:root,args};
  }
  return null;
}

function launchComfy(plan, dataDir) {
  mkdirSync(dataDir,{recursive:true});
  const logfile=path.join(dataDir,'comfy-startup.log');
  const descriptor=openSync(logfile,'a');
  try {
    const child=spawn(plan.executable,plan.args,{cwd:plan.cwd,windowsHide:true,detached:true,stdio:['ignore',descriptor,descriptor]});
    child.unref();
    return child;
  } finally {closeSync(descriptor);}
}

function startupDialog(dialog, window, canLaunch, english=false) {
  if(english)return dialog.showMessageBox(window,{
    type:'question',title:'Connect to ComfyUI',message:'ComfyUI is offline',
    detail:canLaunch?'Start ComfyUI on this PC to generate images?':'Start ComfyUI or check the server address in Settings.',
    buttons:[canLaunch?'Start ComfyUI':'Check again','Later'],defaultId:0,cancelId:1
  });
  return dialog.showMessageBox(window,{
    type:'question',title:'连接 ComfyUI',message:'ComfyUI 尚未启动或无法连接',
    detail:canLaunch?'现在启动本机 ComfyUI，以便生成图片。':'请启动 ComfyUI 或检查工作台中的连接地址。',
    buttons:[canLaunch?'启动 ComfyUI':'重新检测','稍后'],defaultId:0,cancelId:1
  });
}

module.exports={checkComfy,launchPlan,launchComfy,startupDialog};
