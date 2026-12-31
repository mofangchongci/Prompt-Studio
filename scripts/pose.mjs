// Optional local CPU pose detection. Only requested explicitly by the user.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const folder=new URL('../public/pose/local/',import.meta.url);
const urls=(await readFile(new URL('NOTICE.txt',folder),'utf8')).match(/https:\/\/storage\.googleapis\.com\/[^\s]+\.task/g);
for(const [i,name,hash] of [[0,'heavy','64437AF838A65D18E5BA7A0D39B465540069BC8AAE8308DE3E318AAD31FCBC7B'],[1,'hand','FBC2A30080C3C557093B5DDFC334698132EB341044CCEE322CCF8BCF3607CDE1']]){
 const file=new URL(name+'.task',folder);
 const check=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase()===hash;
 const current=await readFile(file).catch(err=>{if(err.code!=='ENOENT')throw err});
 if(current){if(!check(current))throw Error('Existing model differs: '+name);continue}
 const response=await fetch(urls[i],{signal:AbortSignal.timeout(240000)});
 if(!response.ok)throw Error(name+' HTTP '+response.status);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(!check(bytes))throw Error('Checksum mismatch: '+name);
 await writeFile(file,bytes,{flag:'wx'});console.log(name+' verified');
}
