// Nonzero alpha is the final blend footprint. Label small tiles to bound memory.
export function regions(data,w,h,split=true,channel=0){
  const tile=4,W=Math.ceil(w/tile),H=Math.ceil(h/tile),ids=new Int32Array(W*H);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+channel])ids[(y>>2)*W+(x>>2)]=-1;
  const groups=[],queue=new Int32Array(ids.length);
  for(let k=0;k<ids.length;k++)if(ids[k]===-1){
    let n=1,a=W,b=H,c=0,d=0;
    const label=groups.length+1;
    queue[0]=k;ids[k]=label;
    for(let j=0;j<n;j++){
      const t=queue[j],x=t%W,y=Math.floor(t/W);
      a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);d=Math.max(d,y);
      for(let v=Math.max(0,y-1);v<=Math.min(H-1,y+1);v++)
        for(let u=Math.max(0,x-1);u<=Math.min(W-1,x+1);u++){
          const p=v*W+u;
          if(ids[p]===-1){ids[p]=label;queue[n++]=p;}
        }
    }
    groups.push({label,n,l:a*tile,t:b*tile,r:Math.min(w,(c+1)*tile),b:Math.min(h,(d+1)*tile)});
  }
  if(!groups.length)throw Error('遮罩为空，请重新涂抹');
  groups.sort((a,b)=>b.n-a.n);
  const major=groups.slice(0,split?6:1),map=new Int32Array(groups.length+1);
  for(const g of groups){
    let i=major.indexOf(g);
    if(i<0){
      let best=Infinity;
      major.forEach((v,k)=>{
        const dist=Math.hypot(Math.max(0,g.l-v.r,v.l-g.r),Math.max(0,g.t-v.b,v.t-g.b));
        if(dist<best){i=k;best=dist;}
      });
      const v=major[i];
      v.l=Math.min(v.l,g.l);v.t=Math.min(v.t,g.t);v.r=Math.max(v.r,g.r);v.b=Math.max(v.b,g.b);
    }
    map[g.label]=i+1;
  }
  return major.map((g,i)=>({...g,owns:(x,y)=>map[ids[(y>>2)*W+(x>>2)]]===i+1}));
}

export function cropBox(g,w,h,target=896){
  const span=Math.max(g.r-g.l,g.b-g.t),pad=Math.min(192,Math.max(48,Math.ceil(span*.32)));
  function axis(a,b,max){
    const size=Math.min(max,Math.max(b-a+2*pad,Math.ceil(span*.78),192));
    return [Math.max(0,Math.min(max-size,Math.floor((a+b-size)/2))),size];
  }
  const [x,width]=axis(g.l,g.r,w),[y,height]=axis(g.t,g.b,h);
  const scale=Math.min(4,target/Math.sqrt(width*height),target*1.75/Math.max(width,height));
  const align=n=>Math.max(16,Math.round(n*scale/16)*16);
  return {x,y,width,height,rw:align(width),rh:align(height)};
}