// Diagnose the projected joints, not a particular subject, style or intended action.
export function poseReport(c={}){
 const points=[...(c.poseGuide?.joints||'').matchAll(/([左右]?[髋肩腕踝膝肘头]|骨盆)\((-?\d+),(-?\d+),([\d.-]+)\)/g)]
  .map(([,name,x,y,z])=>({name,x:+x,y:+y,z:+z}));
 const clipped=points.filter(p=>p.z<=0||Math.min(p.x,100-p.x,p.y,100-p.y)<0);
 const near=points.filter(p=>Math.min(p.x,100-p.x,p.y,100-p.y)<7);
 const whole=points.length>=14&&!clipped.length;
 const problems=[];
 if(clipped.length)problems.push('关节超出画面或在镜头后方：'+clipped.map(p=>p.name).slice(0,6).join('、'));
 else if(near.length)problems.push('关节靠近边缘：'+near.map(p=>p.name).slice(0,6).join('、'));
 const [w,h]=c.poseSize||[1,1];
 const overlap=points.some((a,i)=>/[腕膝肘踝头]/.test(a.name)&&points.slice(i+1).some(b=>/[腕膝肘踝头]/.test(b.name)&&Math.hypot((a.x-b.x)*w,(a.y-b.y)*h)<5*Math.min(w,h)));
 if(overlap)problems.push('多个关节在画面中重合，可稍微旋转镜头分开轮廓');
 if(Math.max(w/h,h/w)>2.5)problems.push('画幅较窄，建议全身构图留足两侧空间');
 return {problems,whole,edge:whole&&near.length>0,overlap};
}

export function stablePose(workflow,settings){
 const p={controlStrength:.9,poseFit:true};
 if(workflow.qwen){
   Object.assign(p,{qControl:'patch',qStart:0,qEnd:.85});
 }else for(const f of workflow.features.filter(f=>f.source==='model')){
   const key='module_'+f.id,main=workflow.pose.main===f.id;
   p[key]=main;
   p[key+'_strength']=main?null:.2;
   p[key+'_start_percent']=0;
   p[key+'_end_percent']=main ? .9 : .4;
 }
 const {width,height}=settings.params;
 if(Math.max(width/height,height/width)>2.5)Object.assign(p,width<height?{width:832,height:1248}:{width:1248,height:832},{renderFactor:1});
 if(p.width)Object.assign(p,{baseWidth:p.width,baseHeight:p.height});
 return p;
}

// Letterbox control inputs only. Preserve every pixel inside the original frame.
export function fitControl(graph,ref,control,params,w,h,used){
 const [width,height]=control.poseSize??[];
 if(!width||!height||!w||!h||params.poseFit===false)return ref;
 const margin=poseReport(control).edge ? .08 : 0;
 if(!margin&&Math.abs(width*h/(height*w)-1)<.001)return ref;
 const scale=Math.min(w/width,h/height)*(1-2*margin);
 const sw=Math.max(1,Math.round(width*scale)),sh=Math.max(1,Math.round(height*scale));
 const x=Math.floor((w-sw)/2),y=Math.floor((h-sh)/2);
 const add=(class_type,inputs)=>{
   let k=1;while(graph[k])k++;
   graph[k]={class_type,inputs};return [String(k),0];
 };
 const source=add('ImageScale',{image:ref,width:sw,height:sh,upscale_method:'lanczos',crop:'disabled'});
 const destination=add('EmptyImage',{width:w,height:h,batch_size:1,color:0});
 used.poseFrame=sw+' × '+sh+' / '+w+' × '+h;
 return add('ImageCompositeMasked',{source,destination,x,y,resize_source:false});
}
