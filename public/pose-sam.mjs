import {buildEquivalentPerspectiveProjectionFrame,computeEquivalentPerspectiveZoom} from './pose/vnccs_pose_studio_core.js';

export async function recognizeSAM(file,say,signal){
  const url='/api/sam3d?id='+crypto.randomUUID(),headers={'X-Prompt-Studio':'1'};
  let pending=false,done=false;
  say('VNCCS · 正在调用 SAM 3D Body，首次加载可能需要一些时间…');
  const timer=setInterval(async()=>{
    if(pending)return;
    pending=true;
    try{
      const res=await fetch(url,{headers,signal});
      const status=await res.json();
      if(!done&&!signal.aborted&&res.ok&&Number.isFinite(status.progress)){
        say(status.progress>=100?'VNCCS · 正在构建三维人体网格…':'SAM 3D Body · '+Math.round(status.progress)+'% '+(status.message||''));
      }
    }catch{}finally{pending=false;}
  },1100);
  try{
    const res=await fetch(url,{method:'POST',headers,body:file,signal});
    const result=await res.json();
    if(!res.ok)throw Error(result.error||'VNCCS 识别失败');
    return result;
  }finally{done=true;clearInterval(timer);}
}

export function fitSAM(viewer,{pose,mesh},width,height){
  const data=Array.isArray(mesh.fitted_joint_coords)
    ?{...pose,joint_coords:mesh.fitted_joint_coords,sam3d_pose_fit_source:'render_mesh_overlay'}:pose;
  viewer.clearPassiveCharacters();
  viewer.clearSAMMeshOverlay();
  viewer.resetPose();
  if(!viewer.applySAM3DImport(data,0,{recordState:false}))throw Error('VNCCS 无法将姿势映射到人偶');
  if(!viewer.setSAMMeshOverlayData(mesh,data))throw Error('VNCCS 无法对齐人体网格');
  viewer.setSAMMeshOverlayVisible(false);
  if(!viewer.fitCurrentPoseToSAMMeshOverlay(0,{dispatchPoseChange:false}))throw Error('VNCCS 人体骨骼拟合失败');
  const params=viewer.computeSAM3DFrameCameraParams(data,width,height,mesh);
  const frame=buildEquivalentPerspectiveProjectionFrame(params?.sam_projection);
  const {camera}=viewer;
  if(frame){
    viewer.setSAMProjectionCameraFrame(frame);
    viewer.snapToCaptureCamera(width,height,1,0,0,0,0);
    // The desktop exports the interactive viewport. Match the native capture projection
    // even though its FOV differs, retaining the full reference on a narrower canvas.
    const src=mesh.render_frame?.image_size??pose.image_size;
    const contain=src?.width&&src.height?Math.min(1,width*src.height/(height*src.width)):1;
    camera.zoom=frame.projection_zoom*computeEquivalentPerspectiveZoom(frame.fov,camera.fov)*contain;
  }else{
    const fit=viewer.fitSAM3DToStandardCamera(data,width,height,mesh,params?.sam_standard_target);
    if(!fit)throw Error('VNCCS 未能解算相机');
    viewer.snapToCaptureCamera(width,height,fit.zoom,fit.offset_x,fit.offset_y,fit.yaw_deg,fit.pitch_deg);
    camera.zoom=viewer.captureCamera.zoom*computeEquivalentPerspectiveZoom(viewer.captureCamera.fov,camera.fov);
  }
  camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  viewer.clearSAMMeshOverlay();
  viewer.updateIKEffectorPositions('all');viewer.updateMarkers();viewer.requestRender();
  const p=viewer.getPose();
  if(![...Object.values(p.bones).flat(),...Object.values(p.bonePositions).flat(),...Object.values(p.camera),camera.zoom].every(Number.isFinite)||camera.zoom<=0)throw Error('VNCCS 拟合数据无效');
  return frame?'原图透视校正':'标准相机拟合';
}