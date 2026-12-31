
import {DatabaseSync} from 'node:sqlite';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';

// Migrate on first desktop launch. studio.json remains a standalone rollback copy.
export function archive(filename){
 const db=new DatabaseSync(filename);
 db.exec('PRAGMA cache_size=-2048; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, data BLOB NOT NULL)');
 const put=db.prepare('INSERT OR REPLACE INTO chunks VALUES(?,?)'),read=db.prepare('SELECT data FROM chunks WHERE id=?'),drop=db.prepare('DELETE FROM chunks WHERE id=?');
 const row=key=>{const r=read.get(key);if(!r)throw Error('缺少存档记录 '+key);return JSON.parse(inflateRawSync(r.data))};
 const pack=value=>deflateRawSync(JSON.stringify(value),{level:1});
 const fields=['messages','scenes','story','meter','continuity'];
 const bags=new WeakMap(),contexts=new WeakMap(),preview=new WeakMap();
 let known=new Set(db.prepare("SELECT id FROM chunks WHERE id!='root'").all().map(x=>x.id));
 function attach(s,keys,data){
   const bag={data};bags.set(s,bag);
   const get=()=>bag.data??=row('s'+s.id);
   for(const k of keys)Object.defineProperty(s,k,{enumerable:true,configurable:true,get:()=>get()[k],set:v=>{get()[k]=v}});
 }
 function freeze(job,key,summary){
   contexts.set(job,key);preview.set(job,summary);
   Object.defineProperty(job,'context',{enumerable:true,configurable:true,get:()=>row(key)});
 }
 function load(){
   if(!read.get('root'))return null;
   const root=row('root');
   for(const s of root.sessions){const keys=s._cold;delete s._cold;attach(s,keys)}
   for(const j of root.jobs)if(j._ctx){freeze(j,j._ctx,j._info);delete j._ctx;delete j._info}
   return root;
 }
 function save(state){
   const used=new Set(),pending=[];
   db.exec('BEGIN IMMEDIATE');
   try{
     const sessions=state.sessions.map(s=>{
       const keys=fields.filter(k=>Object.hasOwn(s,k)),data=bags.get(s);
       const id='s'+s.id;used.add(id);
       if(!data||data.data||keys.some(k=>!Object.getOwnPropertyDescriptor(s,k).get)){
         const body=Object.fromEntries(keys.map(k=>[k,s[k]]));
         put.run(id,pack(body));pending.push(()=>attach(s,keys,body));
       }
       const meta={_cold:keys};
       for(const k of Object.keys(s))if(!fields.includes(k))meta[k]=s[k];
       return meta;
     });
     const jobs=state.jobs.map(j=>{
       if(!['done','cancelled','error'].includes(j.status))return j;
       let key=contexts.get(j),info=preview.get(j);
       if(!key){
         const c=j.context,raw=JSON.stringify(c);
         key='c'+createHash('sha256').update(raw).digest('hex');
         if(!known.has(key)&&!used.has(key))put.run(key,deflateRawSync(raw,{level:1}));
         info={profile:{id:c.profile.id,name:c.profile.name},instructionVersion:c.instructionVersion,settings:j.kind==='image'?c.settings:undefined};
         pending.push(()=>freeze(j,key,info));
       }
       used.add(key);
       const meta={_ctx:key,_info:info};
       for(const k of Object.keys(j))if(k!=='context')meta[k]=j[k];
       return meta;
     });
     put.run('root',pack({...state,sessions,jobs}));
     for(const key of known)if(!used.has(key))drop.run(key);
     db.exec('COMMIT');known=used;
   }catch(e){db.exec('ROLLBACK');throw e}
   pending.forEach(f=>f());
 }
 return {load,save,info:j=>preview.get(j)??j.context,evict(sessions,keep){
   for(const s of sessions)if(!keep.has(s.id)&&bags.has(s))bags.get(s).data=null;
   db.exec('PRAGMA shrink_memory');
 },close:()=>db.close()};
}
