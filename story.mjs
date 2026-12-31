import {randomUUID} from 'node:crypto';

export function migrateStory(session) {
  if (session.mode!=='story'||session.messages.length) return;
  const text=session.story?.trim()||session.scenes.map(scene=>scene.narrative||scene.description).filter(Boolean).join('\n\n');
  if (!text) return;
  const first={id:randomUUID(),role:'assistant',text,referenceImages:session.referenceImages,imageAnalysis:session.imageAnalysis};
  session.messages.push(first);
  for (const scene of session.scenes) scene.passageId=first.id;
}

export function storyHistory(session,beforeId) {
  const end=session.messages.findIndex(item=>item.id===beforeId);
  const history=session.messages.slice(0,end<0?undefined:end).map(item=>
    [item.role==='user'?'作者要求':'正文',item.text,item.imageAnalysis].filter(Boolean).join('\n')).join('\n\n');
  // Retain the premise and recent prose even in a long-running serial.
  return history.length>42000?history.slice(0,4000)+'\n…中段略…\n'+history.slice(-38000):history;
}

export function appendOutline(session,outline,passage,search) {
  const scenes=outline.scenes.map(scene=>({id:randomUUID(),...scene,versions:[],passageId:passage.id,passageEdition:passage.edition||'',search}));
  const order=new Map(session.messages.map((item,i)=>[item.id,i]));
  const next=session.scenes.findIndex(scene=>order.get(scene.passageId)>order.get(passage.id));
  session.scenes.splice(next<0?session.scenes.length:next,0,...scenes);
  if (next>=0&&outline.continuity.length) for (const scene of session.scenes.slice(next+scenes.length)) {
    scene.visualRevision=(scene.visualRevision??0)+1;
  }
  const known=new Set(session.cast.map(item=>item.name));
  for (const item of outline.cast) if (!known.has(item.name)) {
    session.cast.push(item);
    known.add(item.name);
  }
  session.continuity.push(...outline.continuity.map(entry=>({sceneId:scenes[entry.scene-1].id,change:entry.change})));
  return scenes;
}

const editionFields=['versions','idea','panelNote','text','reasoning','truncated','search','frame','routes','recommended','routeHistory','bond','title','narrative','description','visualRevision','promptRevision','selected','imageView','paragraph','edition','displayText','displayBodyRaw','displayReasoning','speaker','seen','editionTime','sceneChanges'];
export function archiveEdition(s,m,restore){
 const history=m.editions??=[];
 const index=restore==null?-1:history.findIndex(x=>x.key===restore);
 if(restore!=null&&index<0)throw Error('版本已变化，请重新打开');
 const scene=s.scenes.includes(m);
 if(scene)m.sceneChanges=s.continuity.filter(x=>x.sceneId===m.id);
 const fields=Object.fromEntries(editionFields.filter(k=>Object.hasOwn(m,k)).map(k=>[k,m[k]]));
 history.push({key:randomUUID(),at:m.editionTime||new Date().toISOString(),fields:structuredClone(fields)});
 for(const k of editionFields)delete m[k];
 if(scene)s.continuity=s.continuity.filter(x=>x.sceneId!==m.id);
 if(index>=0){
   Object.assign(m,history.splice(index,1)[0].fields);
   if(scene)s.continuity.push(...(m.sceneChanges||[]));
 }else{
   m.versions=[];m.edition=randomUUID();m.editionTime=new Date().toISOString();
   if(scene)m.visualRevision=(fields.visualRevision||0)+1;
 }
 return fields;
}
export function splitArgs(s,m,count,panels){
 const prior=storyHistory(s,m.id).slice(-2500);
 return {targetId:m.id,passageId:m.id,text:s.mode==='role'?(m.displayBodyRaw||m.text):m.text,count,panels,sourceEdition:m.edition||'',imageAnalysis:m.imageAnalysis,
 background:[s.mode==='role'&&['角色对话分镜。画面主体为'+(m.speaker||s.card?.name||'角色')+'，仅绘制本轮剧情。',s.card?.description,s.card?.scenario,s.roleConfig?.persona].filter(Boolean).join('\n'),s.cast.length?'角色外观设定：'+JSON.stringify(s.cast):'',prior&&'此前情节（不要拆入本次分镜）：'+prior,
 '逐幕在 scenes 的每一项中添加 paragraph 整数，表示画面对应的非空自然段序号，从 1 开始。按剧情顺序选取不同画面，narrative 必须摘录原句。'].filter(Boolean).join('\n')};
}
