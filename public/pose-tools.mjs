import {poseReport} from './pose-check.mjs';
import {fitSAM,recognizeSAM} from './pose-sam.mjs';
import {applyPlan} from './pose-motion.mjs';
import {recognize,projectPerson,mirrored} from './pose-input.mjs';

const proportions={height:'身高',leg:'整体腿长',thigh:'大腿长度',shin:'小腿长度',spine:'躯干长度',shoulder:'肩宽',hip:'胯宽',upper_arm:'上臂长度',forearm:'前臂长度'};
export const poseTools=`<div class="stack"><small data-framing></small><button class="small" data-fit-limbs>全身留边 · 保持当前视角</button></div><label>姿势识别方式<select data-pose-engine><option value="sam">VNCCS · SAM 3D Body（单人）</option><option value="local">本机 MediaPipe（最多 5 人）</option></select></label>
<small data-pose-engine-note>原图将发送到已配置的 ComfyUI，需要启动 VNCCS，会占用显存。</small>
<label class="pose-drop">导入图片识别姿势<input type="file" data-pose-file accept="image/png,image/jpeg,image/webp"><small>可拖放或粘贴 · PNG / JPG / WebP</small></label>
<label class="pose-alpha" hidden>参考图透明度<input type="range" min="0" max="1" step=".01" value=".35" data-alpha></label>
<div class="row"><select aria-label="切换人物" class="grow" data-person></select><button data-add class="small">＋</button><button data-remove class="small">移除</button></div>
<details><summary>身高与身体比例</summary><div class="stack">
<small>仅调整选中人偶。身高按整体比例缩放，四肢左右同步。</small>
${Object.entries(proportions).map(([key,label])=>`<label class="paint-range">${label}<input data-shape="${key}" type="range" min="60" max="145" value="100"><output>100%</output></label>`).join('')}
<label class="check"><input type="checkbox" data-ground checked>保持脚底高度</label>
<button data-shape-reset>恢复标准比例</button></div></details>
<button data-mirror>左右镜像 · 全部人物</button>
<details><summary>AI 文字摆姿势</summary><div class="stack"><textarea rows="2" data-description placeholder="单膝跪地，右手向前伸"></textarea><label><input type="checkbox" data-review>摆好后用识图 API 复核一次</label><small>复核会发送人偶预览和关节信息，并额外调用识图和文字服务。</small><button data-arrange>调整选中人偶</button><button data-restore hidden>撤回本次 AI 摆姿</button></div></details>
<details><summary>姿势收藏库</summary><div class="stack">
<input data-name placeholder="收藏名称" maxlength="70"><button data-keep>收藏当前姿势与镜头</button>
<select data-collection aria-label="姿势收藏"></select><div class="row"><button data-use>载入</button><button data-forget class="danger">删除</button></div></div></details>
<label>姿势约束<select data-level><option value="strict">严格遵循</option><option value="balanced">适度参考</option><option value="free">自由发挥</option></select></label>
<label class="check"><input type="checkbox" data-auto checked>写词时自动识别最终姿势</label>
<small>识图 API 只接收人偶预览与关节信息。编辑姿势后旧分析会失效。</small>
<button data-read>分析最终姿势</button>
<textarea rows="3" data-analysis aria-label="姿势分析" placeholder="分析可修改，或手动描述最终姿势"></textarea>`;

export function connectPose({viewer,dialog,get,canvas,stage,settings,action,owner,library,capture,front,sync,status,alive}) {
  const {width,height}=settings.params,control=settings.control;
  let poses=structuredClone(control.pose?.people??[viewer.getPose()]),index=control.pose?.active??0;
  const person=get('[data-person]'),analysis=get('[data-analysis]'),level=get('[data-level]'),auto=get('[data-auto]');
  const overlay=document.createElement('img');
  overlay.className='pose-overlay';overlay.hidden=true;stage.append(overlay);
  function place(){
    overlay.style.width=canvas.style.width;overlay.style.height=canvas.style.height;
    overlay.style.opacity=get('[data-alpha]').value;
  }
  const observer=new ResizeObserver(place);observer.observe(canvas);
  const cleanup=new AbortController();
  dialog.addEventListener('close',()=>{observer.disconnect();cleanup.abort();},{once:true});
  get('[data-alpha]').oninput=place;
  const say=text=>status.textContent=text;
  const engine=get('[data-pose-engine]');
  engine.value="sam";
  engine.onchange=()=>get('[data-pose-engine-note]').hidden=engine.value!=='sam';
  const defaults={...viewer.boneLengthParams};
  function remember(){
    const p=viewer.getPose();
    p.camera.zoom=viewer.camera.zoom;
    p.lengths={...viewer.boneLengthParams};
    p.bodyTransform={...viewer.activeCharacterAppearance?.transform};
    // A passive rig starts as a copy of the selected figure. Keep each figure's own offsets.
    for(const b of viewer.boneList)p.bonePositions[b.name]=b.position.toArray();
    p.feet=['foot_l','foot_r'].map(k=>viewer.bones[k].scale.toArray());
    return p;
  }
  function restoreShape(p){
    viewer.setActiveCharacterAppearance({transform:p?.bodyTransform??{zoom:1,x:0,y:0,z:0}});
    viewer.camera.zoom=p?.camera?.zoom||1;
    viewer.camera.updateProjectionMatrix();
    viewer.boneLengthParams={...defaults,...p?.lengths};
    viewer.applyBoneLengthScales();
    ['foot_l','foot_r'].forEach((k,i)=>viewer.bones[k].scale.fromArray(p?.feet?.[i]??[1,1,1]));
  }
  restoreShape(control.pose);
  if(control.pose?.camera)viewer.setPose(control.pose);
  const snapshot=()=>{
    const active=remember();
    poses[index]=active;
    return {...active,people:poses.map(p=>({...p,camera:active.camera})),active:index};
  };
  const signature=()=>JSON.stringify(snapshot().people.map(({bones,bonePositions,camera,modelRotation,bodyTransform,lengths})=>[bones,bonePositions,camera,modelRotation,bodyTransform,lengths]),(k,v)=>typeof v==='number'?Math.round(v*1000):v);
  const sliders=[...dialog.querySelectorAll('[data-shape]')];
  const groups=k=>k==='spine'?['spine']:(k==='leg'?['thigh','shin']:[k]).flatMap(name=>[name+'_l',name+'_r']);
  function syncShape(){
    for(const el of sliders){
      const k=el.dataset.shape,parts=groups(k);
      const value=k==='height'?viewer.skinnedMesh.scale.x:
        parts.reduce((s,n)=>s+viewer._lengthSliderToScale(viewer.boneLengthParams[n]??.5),0)/parts.length;
      el.value=Math.round(value*100);
      el.nextElementSibling.textContent=Math.round(value*100)+'%';
    }
  }
  function adjustShape(k,value){
    const world=name=>viewer.bones[name].getWorldPosition(new viewer.THREE.Vector3());
    const minY=()=>Math.min(world('foot_l').y,world('foot_r').y);
    const floor=minY(),pivot=world('pelvis');
    const transform={...viewer.activeCharacterAppearance.transform};
    if(k==='height'||k==='reset'){
      transform.zoom=value;
      viewer.setActiveCharacterAppearance({transform});
      const moved=world('pelvis');
      transform.x+=pivot.x-moved.x;
      transform.z+=pivot.z-moved.z;
    }
    if(k!=='height'){
      const fields=k==='reset'?Object.keys(defaults):groups(k);
      for(const part of fields)viewer.updateBoneLengthScale(part,value-.5);
    }
    transform.y+=get('[data-ground]').checked?floor-minY():pivot.y-world('pelvis').y;
    viewer.setActiveCharacterAppearance({transform});
    viewer.skeleton.update();viewer.updateIKEffectorPositions('all');viewer.updateMarkers();viewer.requestRender();
    syncShape();changed();
  }
  for(const el of sliders)el.oninput=()=>adjustShape(el.dataset.shape,+el.value/100);
  get('[data-shape-reset]').onclick=()=>adjustShape('reset',1);
  function display(next,i=0){
    get('.pose-tools img').hidden=true;
    poses=next;index=i;
    viewer.clearPassiveCharacters();
    restoreShape(poses[i]);viewer.setPose(poses[i]);viewer.updateIKEffectorPositions('all');
    poses.forEach((pose,j)=>{
      if(j===i)return;
      if(!viewer.upsertPassiveCharacterFromActive('p'+j,{pose,transform:pose.bodyTransform}))throw Error('无法建立多人场景');
      const entry=viewer.passiveCharacters.get('p'+j);
      ['foot_l','foot_r'].forEach((k,n)=>entry.bones[k].scale.fromArray(pose.feet?.[n]??[1,1,1]));
      entry.mesh.updateMatrixWorld(true);entry.skeleton.update();
    });
    syncShape();
    viewer.history=[];viewer.future=[];viewer.updateMarkers();viewer.requestRender();sync();
    person.replaceChildren(...poses.map((_,n)=>new Option('人物 '+(n+1),n)));
    person.value=i;
    get('[data-remove]').disabled=poses.length<=1;get('[data-add]').disabled=poses.length>=5;
  }
  display(snapshot().people,index);
  let last=signature();
  analysis.value=control.poseGuide?.analysis??'';
  auto.checked=control.poseGuide?.auto!==false;
  level.value=control.poseGuide?.level??'strict';
  let strength=null;
  level.onchange=()=>{strength={strict:1,balanced:.65,free:.3}[level.value];say('应用后主控强度设为 '+strength+'，仍可在控制参数中微调');};
  function framing(){
    const report=poseReport({poseSize:[width,height],poseGuide:{joints:joints()}});
    get('[data-framing]').textContent=report.problems.join('。')||'主要关节在取景范围内';
  }
  framing();
  get('[data-fit-limbs]').onclick=()=>{
    const camera=viewer.camera;
    const positions=poses.flatMap((_,i)=>Object.values(i===index?viewer.bones:viewer.passiveCharacters.get('p'+i).bones)
      .filter(b=>!/^root$/i.test(b.name)).map(b=>b.getWorldPosition(new viewer.THREE.Vector3())));
    if(!positions.length)return;
    camera.updateMatrixWorld(true);
    const box=new viewer.THREE.Box3().setFromPoints(positions);
    const center=box.getCenter(new viewer.THREE.Vector3());
    const forward=camera.getWorldDirection(new viewer.THREE.Vector3());
    const distance=Math.max(camera.position.distanceTo(viewer.orbit.target),box.getSize(new viewer.THREE.Vector3()).length*.8);
    viewer.orbit.target.copy(center);camera.position.copy(center).addScaledVector(forward,-distance);
    viewer.orbit.update();camera.updateMatrixWorld(true);
    const extent=Math.max(...positions.map(p=>{const v=p.project(camera);return Math.max(Math.abs(v.x),Math.abs(v.y))}));
    if(extent>0&&Number.isFinite(extent))camera.zoom=Math.min(8,Math.max(.05,camera.zoom*.79/extent));
    camera.updateProjectionMatrix();viewer.requestRender();changed();say('已为全身留出边缘，请预览后应用');
  };
  function changed(){
    if(!alive())return;
    framing();
    get('.pose-tools img').hidden=true;
    if(!analysis.value)return;
    const key=signature();
    if(key!==last){analysis.value='';last=key;say('姿势已变化，请重新分析或在写词时自动识别');}
  }
  analysis.oninput=()=>last=signature();
  canvas.addEventListener('pointerup',changed);
  dialog.addEventListener('input',e=>{if(e.target.dataset.axis)framing()},{signal:cleanup.signal});
  dialog.addEventListener('click',e=>{if(e.target.matches('[data-edit],[data-fit]'))requestAnimationFrame(changed)},{signal:cleanup.signal});
  canvas.addEventListener('wheel',()=>requestAnimationFrame(changed));
  get('.angles').addEventListener('input',changed);
  for(const b of dialog.querySelectorAll('[data-edit],[data-fit]'))b.addEventListener('click',()=>requestAnimationFrame(changed));
  // Draw the final camera projection with OpenPose body colours, including passive figures.
  function skeleton(){
    const sheet=document.createElement('canvas');
    sheet.width=width;sheet.height=height;
    const ctx=sheet.getContext('2d'),r=Math.max(2,Math.min(width,height)/138);
    ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);
    viewer.camera.updateMatrixWorld(true);
    const limbs=[[1,2],[1,5],[2,3],[3,4],[5,6],[6,7],[1,8],[8,9],[9,10],[1,11],[11,12],[12,13],[1,0]];
    const names=['head',null,'upperarm_r','lowerarm_r','hand_r','upperarm_l','lowerarm_l','hand_l','thigh_r','calf_r','foot_r','thigh_l','calf_l','foot_l'];
    poses.forEach((_,i)=>{
      const bones=i===index?viewer.bones:viewer.passiveCharacters.get('p'+i)?.bones;
      if(!bones)return;
      const vec=name=>bones[name]?.getWorldPosition(new viewer.THREE.Vector3());
      const points=names.map(vec);
      if(!points[2]||!points[5])return;
      points[1]=points[2].clone().lerp(points[5],.5);
      if(points[0])points[0].lerp(points[1],-.36);
      const pixel=v=>{
        if(!v)return;
        v.project(viewer.camera);
        if(v.z>=-1&&v.z<=1)return [(1+v.x)*width/2,(1-v.y)*height/2];
      };
      const xy=points.map(pixel);
      ctx.globalAlpha=.6;
      limbs.forEach(([a,b],j)=>{
        if(!xy[a]||!xy[b])return;
        const [x,y]=xy[a],[u,v]=xy[b];
        ctx.fillStyle='hsl('+j*20+',100%,50%)';ctx.beginPath();
        ctx.ellipse((x+u)/2,(y+v)/2,Math.hypot(x-u,y-v)/2,r,Math.atan2(v-y,u-x),0,2*Math.PI);ctx.fill();
      });
      ctx.globalAlpha=1;
      xy.forEach((p,j)=>{
        if(!p)return;
        ctx.fillStyle='hsl('+j*20+',100%,50%)';ctx.beginPath();ctx.arc(...p,r,0,2*Math.PI);ctx.fill();
      });
      // Project each phalanx independently. Skip tiny or occluded hands rather than
      // filling the wrist with indistinguishable coloured lines.
      for(const side of ['l','r']){
        const wrist=pixel(vec('hand_'+side)),base=pixel(vec('middle_01_'+side));
        if(!wrist||!base||Math.hypot(wrist[0]-base[0],wrist[1]-base[1])<Math.max(6,r*1.4))continue;
        const radius=Math.max(1,r*.32);
        ['thumb','index','middle','ring','pinky'].forEach((finger,i)=>{
          const bones3=[1,2,3].map(k=>vec(finger+'_0'+k+'_'+side));
          if(bones3.some(v=>!v))return;
          const tip=bones3[2].clone().lerp(bones3[1],-.72);
          const chain=[wrist,...bones3.map(pixel),pixel(tip)];
          for(let j=1;j<chain.length;j++){
            const a=chain[j-1],b=chain[j];if(!a||!b)continue;
            ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.lineWidth=radius;
            ctx.strokeStyle='hsl('+((i*4+j-1)*18)+',100%,50%)';ctx.stroke();
            ctx.beginPath();ctx.arc(...b,radius,0,2*Math.PI);ctx.fillStyle='#ff0000';ctx.fill();
          }
        });
      }
    });
    return sheet.toDataURL('image/png').split(',')[1];
  }
  if(settings.params.qPatch){
    const show=document.createElement('button');show.className='small';show.textContent='预览 ControlNet 骨架';
    show.onclick=()=>{const img=get('.pose-tools img');img.src='data:image/png;base64,'+skeleton();img.hidden=false};
    get('[data-preview]').after(show);
  }
  function joints(){
    viewer.camera.updateMatrixWorld(true);
    return '画面归一化坐标，左上(0,0)，右下(100,100)，第三项为到相机深度，越小越近。左右是人物自身左右。'+poses.map((_,i)=>{
      const bones=i===index?viewer.bones:viewer.passiveCharacters.get('p'+i).bones;
      const labels={head:'头',pelvis:'骨盆',upperarm:'肩',lowerarm:'肘',hand:'腕',thigh:'髋',calf:'膝',foot:'踝'};
      const list=[];
      for(const [name,bone] of Object.entries(bones)){
        const [k,side]=name.split('_');if(!labels[k])continue;
        const v=bone.getWorldPosition(new viewer.THREE.Vector3());
        const z=-v.clone().applyMatrix4(viewer.camera.matrixWorldInverse).z;v.project(viewer.camera);
        list.push((side==='l'?'左':side==='r'?'右':'')+labels[k]+'('+Math.round((1+v.x)*50)+','+Math.round((1-v.y)*50)+','+z.toFixed(2)+')');
      }
      return '人物'+(i+1)+' '+list.join(' ');
    }).join('；');
  }
  function preview(){
    const r=Math.min(1,768/Math.max(width,height));
    return capture(Math.max(1,Math.round(width*r)),Math.max(1,Math.round(height*r))).split(',')[1];
  }
  let busy=false;
  async function run(fn){
    if(busy)return;
    busy=true;dialog.querySelector('.pose-layout').inert=true;
    try{await fn();}catch(e){say(e.message);}finally{busy=false;dialog.querySelector('.pose-layout')?.removeAttribute('inert');}
  }
  person.onchange=()=>display(snapshot().people,+person.value);
  get('[data-remove]').onclick=()=>{const a=snapshot().people;a.splice(index,1);display(a);changed();};
  get('[data-add]').onclick=()=>{
    const a=snapshot().people,p=structuredClone(a[index]);
    p.bonePositions.Root[0]+=3;delete p.ikEffectorPositions;delete p.poleTargetPositions;
    a.push(p);display(a,a.length-1);changed();
  };
  get('[data-mirror]').onclick=()=>{
    display(snapshot().people.map(mirrored),index);
    overlay.style.transform=overlay.style.transform?'':'scaleX(-1)';changed();
  };
  function project(list){
    const previous=snapshot();
    try{
      restoreShape(null);viewer.orbit.target.set(0,0,0);viewer.camera.position.set(0,0,31);viewer.orbit.update();
      const next=list.map(p=>projectPerson(viewer,p));
      display(next);
      changed();
    }catch(e){display(previous.people,previous.active);throw e;}
  }
  function upload(file){
    if(!file)return;
    return run(async()=>{
      if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>32*1024*1024)throw Error('请用不超过 32 MB 的 PNG、JPEG 或 WebP');
      const native=engine.value==='sam';
      say('高精度识别中 · 逐人复查并校正关节…');
      const img=await createImageBitmap(file);
      if(native&&img.width*img.height>4096*4096){img.close();throw Error('VNCCS 限制为 16777216 像素，请先缩小图片');}
      const input=document.createElement('canvas'),r=Math.min(1,1440/Math.max(img.width,img.height));
      input.width=Math.max(1,Math.round(img.width*r));input.height=Math.max(1,Math.round(img.height*r));
      input.getContext('2d').drawImage(img,0,0,input.width,input.height);img.close();
      overlay.src=input.toDataURL('image/jpeg',.9);overlay.style.transform='';overlay.hidden=false;get('.pose-alpha').hidden=false;place();
      await new Promise(r=>setTimeout(r,60));
      if(native){
        const payload=await recognizeSAM(file,say,cleanup.signal);
        if(!alive())return;
        const previous=snapshot();
        try{
          restoreShape(null);
          const mode=fitSAM(viewer,payload,width,height);
          display([remember()]);changed();
          say('已识别 1 人 · SAM 3D Body · 网格拟合完成 · '+mode);
        }catch(e){
          viewer.clearSAMMeshOverlay();display(previous.people,previous.active);throw e;
        }
        return;
      }
      const list=await recognize(input);if(!alive())return;
      const scale=Math.min(width/input.width,height/input.height);
      for(const p of list){
        p.center=[.5+(p.center[0]-.5)*scale*input.width/width,.5+(p.center[1]-.5)*scale*input.height/height];
        p.height*=height/(scale*input.height);p.frame=[scale*input.width/width,scale*input.height/height];
      }
      project(list);stage.dataset.fit=JSON.stringify(list.map(p=>p.fit));
      say('已识别 '+list.length+' 人 · 高精度识别完成 · '+(list.some(p=>!p.fit||p.fit.count<10)?'部分关节不清晰，请对照原图微调':'请对照原图确认前后深度')+'');
    });
  }
  const picker=get('[data-pose-file]');
  picker.onchange=()=>{void upload(picker.files[0]);picker.value='';};
  dialog.addEventListener('dragover',e=>e.preventDefault(),{signal:cleanup.signal});
  dialog.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();void upload(e.dataTransfer.files[0]);},{signal:cleanup.signal});
  document.addEventListener('paste',e=>{const file=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'));if(file&&alive()){e.preventDefault();e.stopImmediatePropagation();void upload(file);}},{capture:true,signal:cleanup.signal});
  const restore=get('[data-restore]');
  let undo;
  restore.onclick=()=>{
    if(!undo||undo.key!==signature()){restore.hidden=true;say('姿势已手动更改，已保留你的调整');return;}
    display(undo.previous.people,undo.previous.active);changed();restore.hidden=true;undo=null;say('已恢复摆姿前的状态');
  };
  get('[data-arrange]').onclick=()=>run(async()=>{
    const text=get('[data-description]').value.trim();if(!text)throw Error('请先描述动作');
    say('AI 正在为选中人偶设计动作…');
    const item=await action({op:'poseFromText',sid:owner,text});
    if(!alive())return;
    const previous=snapshot();
    function placePlan(plan){
      const current=snapshot(),next=current.people.slice();
      try{
        if(next.length===1){viewer.camera.zoom=1;viewer.camera.updateProjectionMatrix();}
        applyPlan(viewer,plan,next.length>1);
        next[index]=remember();
        if(next.length>1)next[index].camera=current.camera;
        display(next,index);changed();stage.dataset.arranged=joints();
        undo={previous,key:signature()};restore.hidden=false;
      }catch(e){display(current.people,current.active);throw e;}
    }
    placePlan(item.plan);
    if(!get('[data-review]').checked){say('已摆好动作，可以手动微调');return;}
    say('正对照最终人偶复核动作…');
    try{
      const actual=joints(),result=await action({op:'poseAnalyze',preview:preview(),joints:actual});
      if(!alive())return;
      const review=await action({op:'poseFromText',sid:owner,text,review:{index:index+1,plan:item.plan,actual,analysis:result.analysis}});
      if(!alive())return;
      if(!review.keep)placePlan(review.plan);
      say(review.keep?'已摆好 · 复核后保留原动作':'已摆好 · 已根据预览修正一次，可撤回');
    }catch(e){if(alive())say('已摆好并保留初次结果，复核失败 · '+e.message);}
  });
  get('[data-read]').onclick=()=>run(async()=>{
    say('正在识别最终 3D 姿势…');
    const key=signature(),result=await action({op:'poseAnalyze',preview:preview(),joints:joints()});
    if(alive()&&key===signature()){analysis.value=result.analysis;last=key;say('已分析，可修改后应用');}
  });
  const collection=get('[data-collection]');
  function refresh(){
    collection.replaceChildren(...library.map(item=>new Option(item.name+' · '+item.count+'人',item.id)));
    if(!library.length)collection.add(new Option('还没有收藏',''));
    get('[data-use]').disabled=get('[data-forget]').disabled=!library.length;
  }
  refresh();
  const lib=(opType,extra={})=>action({op:'poseLibrary',opType,id:collection.value,...extra});
  get('[data-keep]').onclick=()=>run(async()=>{
    const name=get('[data-name]').value.trim();if(!name)throw Error('请填写收藏名称');
    library=(await lib('save',{pose:snapshot(),name})).library;refresh();say('已收藏姿势与镜头');
  });
  get('[data-use]').onclick=()=>run(async()=>{const {pose}=await lib('load');if(alive()){display(pose.people,pose.active);changed();say('已载入收藏');}});
  get('[data-forget]').onclick=()=>run(async()=>{if(confirm('删除此收藏？')){library=(await lib('delete')).library;refresh();}});
  return ()=>{changed();return {pose:snapshot(),preview:preview(),skeleton:settings.params.qPatch?skeleton():null,strength,guide:{analysis:analysis.value.trim(),auto:auto.checked,level:level.value,joints:joints()}};};
}