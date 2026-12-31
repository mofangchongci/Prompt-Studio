import {poseTools,connectPose} from './pose-tools.mjs';
import {PoseViewerCore} from './pose/vnccs_pose_studio_core.js';

export async function openPose(open,settings,workflow,save,tools) {
  const {width,height}=settings.params;
  const dialog=open('3D 姿势编辑器 · '+width+' × '+height,`
    <div class="pose-layout">
      <div class="pose-stage"><canvas aria-label="3D 人偶" width="500" height="500"></canvas></div>
      <aside class="stack pose-tools">
        <p role="status" class="hint">正在加载 VNCCS 人偶…</p>
        <button class="primary" data-apply disabled>应用姿势并启用控制</button>
        <button data-preview disabled>预览黑底控制图</button>
        <img hidden alt="控制图预览">
        ${poseTools}
        <label class="check"><input type="checkbox" checked data-ik>联动四肢（IK）</label>
        <label class="field">精调关节<select data-joint><option value="">点选人偶或选择关节</option></select></label>
        <div class="angles" hidden>${['x','y','z'].map(axis=>`<label>${axis.toUpperCase()} <input type="range" min="-180" max="180" data-axis="${axis}"><output></output></label>`).join('')}</div>
        <div class="row"><button data-edit="undo">撤销</button><button data-edit="redo">重做</button></div>
        <button data-edit="resetSelectedBone">复位选中关节</button>
        <button data-edit="resetPose">复位全身</button>
        <button data-fit>正面全身</button>
        <p class="hint">左键选关节，拖动彩色轴或圆环。右键旋转视角，中键平移，滚轮缩放。紫色边框内为取景范围。</p>
        <p class="hint">应用时按当前画幅上传到 ComfyUI。姿势会随当前对话或画面保存。</p>
      </aside>
    </div>`);
  const get=selector=>dialog.querySelector(selector);
  const stage=get('.pose-stage'),canvas=get('canvas'),status=get('[role=status]'),apply=get('[data-apply]'),preview=get('[data-preview]'),img=get('.pose-tools img');
  const viewer=new PoseViewerCore(canvas,{skinMode:'dummy_white',enableTextureSkinning:true,showCaptureFrame:false,showSkeletonHelper:false,ikEnabled:true,useHandControlPopover:false});
  const alive=()=>dialog.open&&canvas.isConnected;
  const resize=()=>{
    if (!alive()) return;
    const ratio=Math.min((stage.clientWidth-12)/width,(stage.clientHeight-12)/height);
    const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio));
    canvas.style.width=w+'px';canvas.style.height=h+'px';
    viewer.resize(w,h);
  };
  const observer=new ResizeObserver(resize),rigRequest=new AbortController();
  const disposeViewer=()=>{
    const renderer=viewer.renderer;
    viewer.dispose();
    renderer?.forceContextLoss();
    canvas.width=canvas.height=1;
  };
  dialog.addEventListener('close',()=>{
    observer.disconnect();
    rigRequest.abort();disposeViewer();
    stage.remove();
  },{once:true});
  try {
    const [model]=await Promise.all([fetch('/pose/rig.json',{signal:rigRequest.signal}).then(r=>r.json()),Promise.resolve(viewer.init()).then(()=>{if(!alive()&&viewer.renderer)disposeViewer()})]);
    if (!alive()) return;
    if (!viewer.initialized) throw Error('无法启动 WebGL，请检查显卡加速设置');
    observer.observe(stage);resize();
    viewer.loadData(model);
    viewer.updateLights([{type:'ambient',intensity:1},{type:'directional',x:2,y:4,z:4,intensity:2},{type:'directional',x:-2,y:1,z:-3,intensity:1}]);
    await viewer.waitForCaptureReady();
    if (!alive()) return;
    const front=()=>{
      viewer.camera.zoom=1;viewer.camera.updateProjectionMatrix();
      const box=viewer.skinnedMesh.geometry.boundingBox;
      const center=box.getCenter(new viewer.THREE.Vector3());
      const size=box.getSize(new viewer.THREE.Vector3());
      const distance=Math.max(size.y,size.x*height/width)*.57/Math.tan(viewer.camera.fov*Math.PI/360);
      viewer.orbit.target.copy(center);
      viewer.camera.position.copy(center);viewer.camera.position.z+=distance;
      viewer.orbit.update();viewer.requestRender();
    };
    front();
    const prior=settings.control.pose??workflow.initial;
    if (prior) viewer.setPose(prior,!prior.camera);
    const joint=get('[data-joint]'),angles=get('.angles');
    const names={Root:'整体',pelvis:'骨盆',spine:'脊柱',head:'头部',neck:'颈部',upperarm:'上臂',lowerarm:'前臂',thigh:'大腿',calf:'小腿',hand:'手腕',foot:'脚踝',clavicle:'锁骨',thumb:'拇指',index:'食指',middle:'中指',ring:'无名指',pinky:'小指',ball:'脚掌'};
    for (const {name} of viewer.boneList) {
      const [part,number,side]=name.split('_');
      const dir=side??number;
      const label=(dir==='l'?'左':dir==='r'?'右':'')+(names[part]||part)+(side||/^\d+$/.test(number)?' '+number:'');
      joint.add(new Option(label,name));
    }
    const sync=()=>{
      const bone=viewer.selectedBone;
      joint.value=bone?.name??'';
      angles.hidden=!bone;
      if (bone) for(const slider of angles.querySelectorAll('input')) {
        slider.value=Math.round(bone.rotation[slider.dataset.axis]*180/Math.PI);
        slider.nextElementSibling.textContent=slider.value+'°';
      }
    };
    viewer.options.onBoneSelectionChange=sync;
    canvas.addEventListener('pointerup',sync);
    joint.onchange=()=>{viewer.selectBoneByName(joint.value);sync();};
    angles.onpointerdown=()=>viewer.recordState();
    angles.oninput=e=>{
      if (!viewer.selectedBone) return;
      viewer.selectedBone.rotation[e.target.dataset.axis]=e.target.valueAsNumber*Math.PI/180;
      viewer.skinnedMesh.updateMatrixWorld(true);
      viewer.updateIKEffectorPositions();viewer.updateMarkers();viewer.requestRender();sync();
    };
    get('[data-fit]').onclick=front;
    get('[data-ik]').onchange=e=>viewer.setIKMode(e.target.checked);
    for (const button of dialog.querySelectorAll('[data-edit]')) button.onclick=()=>{
      if (button.dataset.edit.startsWith('reset')) viewer.recordState();
      viewer[button.dataset.edit]();viewer.requestRender();sync();
    };
    const capture=(w,h)=>{
      const data=viewer.capture(w,h,1,[0,0,0],0,0,0,0,{viewport:true});
      if (!data?.startsWith('data:image/png;base64,')) throw Error('未能导出姿势图，请减小画幅');
      return data;
    };
    const finalPose=connectPose({...tools,viewer,dialog,get,canvas,stage,settings,capture,front,sync,status,alive});
    preview.onclick=()=>{
      try {
        const scale=Math.min(1,512/Math.max(width,height));
        img.src=capture(Math.round(width*scale),Math.round(height*scale));img.hidden=false;
      } catch(error) {status.textContent=error.message;}
    };
    apply.onclick=async()=>{
      apply.disabled=true;
      try {
        if(width*height>16777216) throw Error('姿势图请使用不超过 1600 万像素的画幅');
        status.textContent='正在上传姿势图…';
        const final=finalPose();
        await save(capture(width,height).split(',')[1],final);
        if(alive()) dialog.close();
      } catch(error) {status.textContent=error.message;apply.disabled=false;}
    };
    status.textContent='就绪 · '+viewer.boneList.length+' 个骨骼';
    apply.disabled=preview.disabled=false;
  } catch(error) {status.textContent='姿势编辑器加载失败 · '+error.message;}
}
