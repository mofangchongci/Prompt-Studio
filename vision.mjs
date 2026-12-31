import path from 'node:path';
import {existsSync,mkdirSync,readFileSync,readdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {ask} from './ai.mjs';
import {instructionText} from './public/instructions.mjs';

export const referenceFilename=/^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/u;
const types={png:'image/png',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif'};
export const defaultVision={mode:'shared',provider:'deepseek',protocol:'openai',endpoint:'https://api.deepseek.com',model:'deepseek-flash'};

function imageType(bytes) {
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255) return 'jpg';
  if (bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP') return 'webp';
  if (['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6))) return 'gif';
}

export function saveReferences(directory,images) {
  if (images==null) return [];
  if (!Array.isArray(images)||images.length>6) throw new Error('每次最多添加 6 张参考图');
  let total=0;
  const prepared=images.map(image=>{
    if (typeof image?.data!=='string'||image.data.length>Math.ceil(8_000_000/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/u.test(image.data)||image.data.length%4) throw new Error('参考图文件无效或超过 8 MB');
    const bytes=Buffer.from(image.data,'base64');
    total+=bytes.length;
    if (bytes.length>8_000_000||total>15_000_000) throw new Error('每张参考图最多 8 MB，单次总计最多 15 MB');
    const extension=imageType(bytes);
    if (!extension) throw new Error('请选择有效的 PNG、JPEG、WebP 或 GIF 图片');
    return {bytes,reference:{file:randomUUID()+'.'+extension,name:String(image.name??'参考图').split(/[\\/]/u).at(-1).slice(0,200),mime:types[extension]}};
  });
  if (!prepared.length) return [];
  mkdirSync(directory,{recursive:true});
  const written=[];
  try {
    for (const {bytes,reference} of prepared) {
      writeFileSync(path.join(directory,reference.file),bytes,{flag:'wx'});
      written.push(reference);
    }
    return written;
  } catch(error) {
    for (const ref of written) try {unlinkSync(path.join(directory,ref.file));} catch {}
    throw error;
  }
}

export function cleanReferences(directory,records) {
  if (!existsSync(directory)) return;
  const used=new Set();
  function visit(value) {
    if (!value||typeof value!=='object') return;
    if (Array.isArray(value)) {for (const item of value) visit(item);return;}
    if (Array.isArray(value.referenceImages)) for (const image of value.referenceImages) if (referenceFilename.test(image?.file??'')) used.add(image.file);
    for (const [key,child] of Object.entries(value)) if (!['referenceImages','graph','roleConfig','card','instructions','profile'].includes(key)) visit(child);
  }
  visit(records);
  for (const filename of readdirSync(directory)) if (referenceFilename.test(filename)&&!used.has(filename)) {
    try {unlinkSync(path.join(directory,filename));} catch {}
  }
}

function imagePart(directory,reference) {
  if (!referenceFilename.test(reference?.file??'')) throw new Error('参考图记录无效');
  const bytes=readFileSync(path.join(directory,reference.file));
  const type=imageType(bytes);
  if (!type) throw new Error('参考图文件已损坏');
  return {type:'image_url',image_url:{url:`data:${types[type]};base64,${bytes.toString('base64')}`}};
}

export async function analyzeReferences(config,directory,images,task,request,overrides,signal,onRetry) {
  if (!images?.length) return '';
  const instructions=instructionText(overrides,'visionAnalyze');
  const content=[{type:'text',text:`用途：${task}\n用户的要求和相关上下文：\n${request||'请分析这些图片。'}`}];
  for (const [index,image] of images.entries()) {
    content.push({type:'text',text:`参考图 ${index+1}（${image.name}）`},imagePart(directory,image));
  }
  return ask(config,[{role:'system',content:instructions},{role:'user',content}],signal,false,2400+450*(images.length-1),onRetry);
}

export async function testVision(config,signal) {
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAIAAABMXPacAAAA+klEQVR42u3RMQ0AMAgAMORwI2w6uVGEjZE0qYNGV52Wb04LAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBDwgwV20YTPo+vHSgAAAABJRU5ErkJggg==';
  return ask(config,[{role:'user',content:[{type:'text',text:'请确认你收到了图片，用一句话简述其颜色与布局。'},{type:'image_url',image_url:{url:image}}]}],signal,false,512);
}
