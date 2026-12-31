// Hip flexion, knee flexion, lateral spread (degrees), in anatomical left/right order.
const poses={
 stand:[[3,6,5],[3,6,5]],walk:[[33,18,5],[-12,22,4]],run:[[70,85,7],[-20,75,5],18],
 sit:[[92,92,7],[92,92,7]],squat:[[112,138,22],[112,138,22],28],
 kneel:[[5,95,6],[5,95,6]],kneelLeft:[[0,90,7],[90,90,10]],kneelRight:[[90,90,10],[0,90,7]],
 lunge:[[82,100,10],[-40,12,10],14],jump:[[55,82,10],[12,95,12]],dance:[[0,6,6],[-26,67,32],-6]
};
// Wrist target in units of total arm length and preferred elbow plane.
const arms={
 relax:[[.11,-.98,.12],[.4,-1,-1]],up:[[.18,.97,.06],[1,.1,-.3]],
 wave:[[.58,.56,.22],[1,-.6,0]],side:[[.99,0,.04],[0,-1,-.3]],
 reach:[[.02,.02,.98],[.6,-1,0]],hip:[[.02,-.68,.12],[1,0,-.3]],
 chest:[[-.39,-.28,.33],[.7,-1,0]],head:[[-.14,.36,.12],[1,.1,.1]],
 back:[[-.18,-.62,-.4],[1,-1,0]],forwardUp:[[.22,.7,.62],[1,-1,0]],
 pointDown:[[.35,-.63,.65],[1,-1,0]]
};
export const poseRequest=`你是人偶动作导演。将动作拆解成骨盆朝向、躯干、双臂和腿部动作，只返回 JSON。
示例 {"stance":"kneelLeft","leftArm":"hip","rightArm":"reach","yaw":-20,"lean":10,"twist":15,"tilt":-6,"headYaw":10,"nod":-8}。
左右一律是人物自身。stance 从 ${Object.keys(poses)} 选，kneelLeft 左膝着地，lunge、run、walk 左腿在前。手臂从 ${Object.keys(arms)} 选，reach 向前，up 高举，side 平展，hip 叉腰，chest 抱胸，head 摸头。跑步左右手腿交替。yaw 身体朝向±180，0 正面，90 朝画面右。lean 前倾为正 -45~75，twist 胸部转动±65，tilt 向人物左侧倾为正±40，headYaw 转头±75，nod 低头为正±45。
若动作超出模板，可将 leftArm 或 rightArm 改为 [向身体外侧,向上,向前]，表示从肩到腕的位移，以整臂长度为1，向内、下、后用负数。可选 leftLeg 和 rightLeg 覆盖腿部，格式 [髋前屈角-50~125,膝弯曲角0~150,外展角-25~75]，直立均为0。仅在必要时覆盖。`;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function number(x,a,b){
 if(!Number.isFinite(x))throw Error('动作角度无效，请重试');
 return clamp(x,a,b);
}
export function parsePlan(raw){
 if(!Object.hasOwn(poses,raw?.stance))throw Error('无法确定身体姿态，请重试');
 const p={stance:raw.stance};
 for(const [k,a,b,d=0] of [['yaw',-180,180],['lean',-45,75,poses[p.stance][2]],['twist',-65,65],['tilt',-40,40],['headYaw',-75,75],['nod',-45,45]])p[k]=number(raw[k]??d,a,b);
 for(const [i,side] of ['left','right'].entries()){
   const arm=raw[side+'Arm'],leg=raw[side+'Leg']??poses[p.stance][i];
   if(typeof arm==='string'&&Object.hasOwn(arms,arm))p[side+'Arm']=arm;
   else if(Array.isArray(arm)&&arm.length===3&&Math.hypot(...arm)>.05)p[side+'Arm']=arm.map(x=>number(x,-1,1));
   else throw Error('手臂动作不完整，请重试');
   if(!Array.isArray(leg)||leg.length!==3)throw Error('腿部动作不完整，请重试');
   p[side+'Leg']=[number(leg[0],-50,125),number(leg[1],0,150),number(leg[2],-25,75)];
 }
 return p;
}
export function applyPlan(viewer,plan,multiple){
 const p=parsePlan(plan),{bones:B,THREE:T,camera,orbit}=viewer;
 const V=T.Vector3,Q=T.Quaternion,d=Math.PI/180;
 const pos=k=>B[k].getWorldPosition(new V()),rot=k=>B[k].getWorldQuaternion(new Q());
 const anchor=pos('pelvis');
 viewer.resetPose();
 function aim(k,end,dir){
   const bone=B[k],delta=new Q().setFromUnitVectors(pos(end).sub(pos(k)).normalize(),dir.clone().normalize());
   bone.quaternion.copy(bone.parent.getWorldQuaternion(new Q()).invert().multiply(delta).multiply(rot(k)));
   bone.updateMatrixWorld(true);
 }
 const yaw=new Q().setFromAxisAngle(new V(0,1,0),p.yaw*d);
 B.pelvis.quaternion.premultiply(yaw);
 const torso=new Q().setFromEuler(new T.Euler(p.lean*d,p.twist*d,-p.tilt*d,'YXZ'));
 B.spine_02.quaternion.multiply(torso);
 B.neck_01.quaternion.multiply(new Q().setFromEuler(new T.Euler(p.nod*d,p.headYaw*d,0,'YXZ')));
 B.pelvis.updateMatrixWorld(true);
 const chest=yaw.clone().multiply(torso);
 for(const [side,s] of [['left',1],['right',-1]]){
   const suffix='_'+side[0],a='upperarm'+suffix,b='lowerarm'+suffix,c='hand'+suffix;
   const arm=p[side+'Arm'],[target,pole]=Array.isArray(arm)?[arm,[.65,-1,-.45]]:arms[arm];
   const vec=([x,y,z])=>new V(s*x,y,z).applyQuaternion(chest);
   const L=pos(a).distanceTo(pos(b)),R=pos(b).distanceTo(pos(c));
   const axis=vec(target),dist=clamp(axis.length()*(L+R),Math.sqrt(L*L+R*R+2*L*R*Math.cos(150*d)),.997*(L+R));
   axis.normalize();
   const elbow=vec(pole);
   elbow.addScaledVector(axis,-axis.dot(elbow));
   if(elbow.lengthSq()<1e-6)elbow.crossVectors(axis,new V(0,0,1));
   const along=(L*L+dist*dist-R*R)/(2*dist);
   const upper=elbow.normalize().multiplyScalar(Math.sqrt(Math.max(0,L*L-along*along))).addScaledVector(axis,along);
   aim(a,b,upper);aim(b,c,axis.multiplyScalar(dist).sub(upper));
   const [hip,knee,out]=p[side+'Leg'];
   const leg=(angle,spread)=>new V(s*Math.sin(spread*d),-Math.cos(angle*d)*Math.cos(spread*d),Math.sin(angle*d)*Math.cos(spread*d)).applyQuaternion(yaw);
   aim('thigh'+suffix,'calf'+suffix,leg(hip,out));
   aim('calf'+suffix,'foot'+suffix,leg(hip-knee,0));
   if(B['ball'+suffix])aim('foot'+suffix,'ball'+suffix,leg(hip-knee<-75?-100:72,6));
 }
 if(multiple){
   B.pelvis.position.copy(B.pelvis.parent.worldToLocal(anchor));B.pelvis.updateMatrixWorld(true);
 }else{
   const box=new T.Box3();
   for(const k of Object.keys(B))if(k!=='Root')box.expandByPoint(pos(k));
   const size=box.getSize(new V()),center=box.getCenter(new V());
   const distance=size.z/2+.55*Math.max(size.y+1.9,(size.x+1.2)/camera.aspect)/Math.tan(camera.fov*d/2);
   camera.position.copy(center);camera.position.z+=distance;orbit.target.copy(center);orbit.update();
 }
 viewer.skeleton.update();viewer.updateIKEffectorPositions('all');viewer.updateMarkers();viewer.requestRender();
 return viewer.getPose();
}