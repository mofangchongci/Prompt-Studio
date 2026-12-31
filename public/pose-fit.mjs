// Minimize screen-space landmark error without scaling the rig or stretching bones.
const pairs={upperarm:11,lowerarm:13,hand:15,thigh:23,calf:25,foot:27};
export function refine(viewer,person){
  const {camera,bones,THREE}=viewer;
  const {landmarks,frame:[sx,sy]}=person;
  camera.updateMatrixWorld(true);
  const matrix=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const samples=[];
  for(const [part,index] of Object.entries(pairs))for(const side of ['l','r']){
    const pt=landmarks[index+Number(side==='r')];
    if(pt.visibility<.42)continue;
    samples.push({bone:bones[part+'_'+side],x:(pt.x-.5)*sx*camera.aspect,y:(.5-pt.y)*sy,w:pt.visibility**2});
  }
  if(samples.length<4)return;
  const v=new THREE.Vector3();
  const root=bones.pelvis;
  const scale=Math.max(.1,(camera.position.z-root.getWorldPosition(v).z)*2*Math.tan(camera.fov*Math.PI/360));
  const loss=()=>{
    let cost=0;
    for(const p of samples){
      v.setFromMatrixPosition(p.bone.matrixWorld).applyMatrix4(matrix);
      const dx=v.x*.5*camera.aspect-p.x,dy=v.y*.5-p.y;
      cost+=p.w*(dx*dx+dy*dy)*scale*scale;
    }
    return cost;
  };
  const vars=[];
  const add=(bone,obj,keys,step,limit,penalty)=>{
    for(const key of keys)vars.push({bone,obj,key,start:obj[key],step,limit,penalty});
  };
  add(root,root.position,'xyz',.42,4,.006);
  vars[2].step=scale*.09;vars[2].limit=scale*.38;vars[2].penalty=.0007;
  for(const part of ['pelvis','spine_02','clavicle_l','clavicle_r','upperarm_l','upperarm_r','lowerarm_l','lowerarm_r','thigh_l','thigh_r','calf_l','calf_r']){
    const bone=bones[part],core=/pelvis|spine|clavicle/.test(part);
    add(bone,bone.rotation,'xyz',core?.09:.19,core?.3:.83,core?.15:.045);
  }
  const a=new THREE.Vector3(),b=a.clone(),c=a.clone();
  function limits(){
    let cost=0;
    for(const side of ['_l','_r'])for(const [first,mid,end] of [['upperarm','lowerarm','hand'],['thigh','calf','foot']]){
      a.setFromMatrixPosition(bones[first+side].matrixWorld);
      b.setFromMatrixPosition(bones[mid+side].matrixWorld);
      c.setFromMatrixPosition(bones[end+side].matrixWorld);
      cost+=100*Math.max(0,a.sub(b).normalize().dot(c.sub(b).normalize())-.91)**2;
    }
    return cost;
  }
  const update=()=>{
    root.updateMatrixWorld(true);
    viewer.skeleton.update();
    viewer.updateIKEffectorPositions('all');viewer.updateMarkers();viewer.requestRender();
  };
  update();
  const before=loss();
  for(const level of [1,1,.55,.55,.28,.16,.08,.04]){
    for(const {bone,obj,key,start,step,limit,penalty} of vars){
      const prev=obj[key];
      let best=prev,min=Infinity;
      for(const delta of [0,-1,1]){
        const n=prev+delta*level*step;
        if(Math.abs(n-start)>limit)continue;
        obj[key]=n;bone.updateMatrixWorld(true);
        const score=loss()+limits()+penalty*(n-start)**2;
        if(score<min){best=n;min=score;}
      }
      obj[key]=best;bone.updateMatrixWorld(true);
    }
  }
  if(!(loss()<=before)){
    for(const item of vars)item.obj[item.key]=item.start;
  }
  update();
  const pct=x=>+(100*Math.sqrt(x/samples.reduce((s,p)=>s+p.w,0))/scale).toFixed(2);
  person.fit={before:pct(before),after:pct(loss()),count:samples.length};
}

// Re-detect each visible person on a square crop. Gate by torso association and landmark confidence.
export function secondPass(body,api,canvas){
  const w=canvas.width,h=canvas.height;
  for(const [i,row] of body.landmarks.entries()){
    const good=row.filter(p=>p.visibility>.55);
    if(good.length<6)continue;
    const xs=good.map(p=>p.x*w),ys=good.map(p=>p.y*h);
    const l=Math.min(...xs),t=Math.min(...ys),r=Math.max(...xs),b=Math.max(...ys);
    const size=Math.max(r-l,b-t)*1.32;
    if(size<64)continue;
    const crop=document.createElement('canvas');crop.width=crop.height=Math.min(1024,Math.round(size));
    const x=(l+r-size)/2,y=(t+b-size)/2;
    const ctx=crop.getContext('2d');ctx.fillRect(0,0,crop.width,crop.height);
    ctx.drawImage(canvas,x,y,size,size,0,0,crop.width,crop.height);
    const other=api.detect(crop);
    let best=.12,match=-1;
    const distance=(p,q)=>Math.hypot(p.x*w-(x+q.x*size),p.y*h-(y+q.y*size))/size;
    other.landmarks.forEach((pts,j)=>{
      const score=[11,12,23,24].reduce((s,k)=>s+distance(row[k],pts[k]),0)/4;
      if(score<best){best=score;match=j;}
    });
    if(match<0)continue;
    other.landmarks[match].forEach((q,k)=>{
      const p=row[k],d=distance(p,q);
      if(d>.13||q.visibility<.45)return;
      const mix=Math.min(.8,q.visibility**2/(q.visibility**2+p.visibility**2+.001))*Math.max(.2,1-5*d);
      p.x+=mix*((x+q.x*size)/w-p.x);p.y+=mix*((y+q.y*size)/h-p.y);
      p.visibility+=mix*(q.visibility-p.visibility);
      const a=body.worldLandmarks[i][k],b=other.worldLandmarks[match][k];
      for(const key of ['x','y','z'])a[key]+=mix*(b[key]-a[key]);
    });
  }
  return body;
}