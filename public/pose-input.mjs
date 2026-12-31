const root='/pose/local/';
const keys={nose:0,left_eye:2,right_eye:5,left_ear:7,right_ear:8,left_shoulder:11,right_shoulder:12,left_elbow:13,right_elbow:14,left_wrist:15,right_wrist:16,left_hip:23,right_hip:24,left_knee:25,right_knee:26,left_ankle:27,right_ankle:28,left_heel:29,right_heel:30,left_big_toe:31,right_big_toe:32};
import {secondPass,refine} from './pose-fit.mjs';
export async function recognize(canvas){

  const {PoseLandmarker,HandLandmarker}=await import('./pose/local/vision_bundle.mjs');
  const wasm={wasmLoaderPath:root+'vision_wasm_internal.js',wasmBinaryPath:root+'vision_wasm_internal.wasm'};
  const run=async (Type,file,options)=>{
    const api=await Type.createFromOptions(wasm,{baseOptions:{modelAssetPath:root+file+'.task',delegate:'CPU'},runningMode:'IMAGE',...options}).catch(e=>{if(file==='heavy'&&/404|fetch|failed to load/i.test(e.message))throw Error(document.documentElement.lang==='en'?'Local pose models missing. Run npm run setup:pose before building, or use VNCCS.':'未安装本地姿势模型。请在构建前运行 npm run setup:pose，或使用 VNCCS。');throw e});
    try{const result=api.detect(canvas);return file==='heavy'?secondPass(result,api,canvas):result;}finally{api.close();}
  };
  const body=await run(PoseLandmarker,'heavy',{numPoses:5,minPoseDetectionConfidence:.32,minPosePresenceConfidence:.35});
  if(!body.landmarks.length)throw Error('未识别到人物，可换用轮廓清楚的全身图，或参照叠图手动摆姿势。');
  let hands;
  try{hands=await run(HandLandmarker,'hand',{numHands:body.landmarks.length*2,minHandDetectionConfidence:.38});}catch{hands={landmarks:[]};}
  return fromMediaPipe(body,hands,canvas.width,canvas.height);
}
export function fromMediaPipe(body,hands,w,h){
  const persons=body.landmarks.map((landmarks,i)=>{
    const points={};
    const world=body.worldLandmarks[i];
    for(const [name,j] of Object.entries(keys)){
      const {x,y,z}=world[j];points[name]=[x,-y,-z];
    }
    const length=(a,b)=>Math.hypot(...a.map((v,j)=>v-b[j]));
    const samples=[];
    for(const [a,b] of [[11,12],[11,23],[12,24],[23,24],[11,13],[12,14],[23,25],[24,26]]){
      const l=landmarks[a],r=landmarks[b];
      const dist=Math.hypot(world[a].x-world[b].x,world[a].y-world[b].y);
      if(dist>.12&&Math.min(l.visibility,r.visibility)>.4)samples.push(Math.hypot((l.x-r.x)*w,(l.y-r.y)*h)/dist);
    }
    const torso=length(points.left_shoulder,points.left_hip);
    const px=samples.sort((a,b)=>a-b)[Math.floor(samples.length/2)]||h*.48;
    return {points,landmarks,center:[(landmarks[23].x+landmarks[24].x)/2,(landmarks[23].y+landmarks[24].y)/2],height:h/px/Math.max(.28,torso)};
  });
  const taken=new Set();
  for(const [i,fingers] of hands.landmarks.entries()){
    const matches=[];
    for(const p of persons)for(const [side,k] of [['left',15],['right',16]]){
      const wrist=p.landmarks[k];
      matches.push({p,side,wrist,d:Math.hypot((wrist.x-fingers[0].x)*w,(wrist.y-fingers[0].y)*h)});
    }
    const best=matches.sort((a,b)=>a.d-b.d).find(m=>!taken.has(m.wrist));
    if(!best||best.d>.13*Math.max(w,h))continue;
    const {p,side,wrist}=best;taken.add(wrist);
    const src=hands.worldLandmarks[i],base=p.points[side+'_wrist'];
    for(const [j,finger] of ['thumb','index','middle','ring','pinky'].entries())for(let k=1;k<=3;k++){
      const point=src[4*j+k];
      p.points[finger+'_0'+k+'_'+side[0]]=[base[0]+point.x-src[0].x,base[1]-point.y+src[0].y,base[2]-point.z+src[0].z];
    }
  }
  return persons.sort((a,b)=>a.center[0]-b.center[0]);
}
export function mirrored(pose){
  const p=structuredClone(pose);
  const flip=name=>name.replace(/_([lr])$/,(_,side)=>side==='l'?'_r':'_l').replace(/^(left|right)/,s=>s==='left'?'right':'left');
  for(const key of ['bones','bonePositions','ikEffectorPositions','poleTargetPositions','hipBonePosition']){
    p[key]=Object.fromEntries(Object.entries(p[key]??{}).map(([k,[x,y,z]])=>[flip(k),key==='bones'?[x,-y,-z]:[-x,y,z]]));
  }
  if(p.bodyTransform)p.bodyTransform.x=-(p.bodyTransform.x||0);
  if(p.feet)p.feet.reverse();
  if(p.lengths)p.lengths=Object.fromEntries(Object.entries(p.lengths).map(([k,v])=>[flip(k),v]));
  if(p.modelRotation){p.modelRotation[1]*=-1;p.modelRotation[2]*=-1;}
  if(p.camera){p.camera.posX*=-1;p.camera.targetX*=-1;}
  return p;
}
export function projectPerson(viewer,person){
  const V=viewer.THREE.Vector3,points={};
  for(const [k,xyz] of Object.entries(person.points))points[k]=new V(...xyz);
  const mid=(a,b)=>points[a].clone().lerp(points[b],.5);
  points.pelvis=mid('left_hip','right_hip');
  points.neck=mid('left_shoulder','right_shoulder');
  points.head??=mid('left_ear','right_ear');
  const base=points.pelvis.clone(),unit=3.12/base.distanceTo(points.neck);
  if(!Number.isFinite(unit)||unit>50)throw Error('无法确定躯干方向，请换用其他图像');
  const [u,v]=person.center??[.5,.52];
  const frame=Math.min(100,Math.max(4,3.12*(person.height??5.5)));
  const cam=viewer.camera;
  const d=frame/(2*Math.tan(cam.fov*Math.PI/360));
  const origin=new V((u-.5)*frame*cam.aspect,(.5-v)*frame,cam.position.z-d);
  for(const point of Object.values(points))point.sub(base).multiplyScalar(unit).add(origin);
  viewer.resetPose();
  if(!viewer.applyWorldKeypointImport(points,{drawFigure:false,placeHipRoots:false}))throw Error('骨骼映射失败');
  if(person.frame)refine(viewer,person);
  const p=viewer.getPose();
  if([...Object.values(p.bones),...Object.values(p.bonePositions)].some(a=>!a.every(Number.isFinite)))throw Error('姿势不完整，请手动修正');
  return p;
}