import path from 'node:path';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';

const totalLimit=15_000_000;
const maxFiles=750;
const contextLimit=60_000;
const textDocument=/\.(md|mdx|txt|json|ya?ml|csv|tsv|toml|ini|xml)$/iu;
const windowsDevice=/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;
const decoder=new TextDecoder('utf-8',{fatal:true});

function relativePath(input) {
  if (typeof input!=='string' || !input || input.length>400) throw new Error('Skill 文件路径无效');
  const parts=input.split('/');
  if (parts.some(part=>!part || part==='.' || part==='..' || /[\\:*?"<>|\x00-\x1f]/u.test(part) ||
    /[. ]$/u.test(part) || windowsDevice.test(part))) {
    throw new Error('Skill 包含无效的相对路径：'+input);
  }
  return parts.join('/');
}

export function saveSkillFolder(directory, id, folder) {
  if (!folder || typeof folder.name!=='string' || !folder.name.trim() || !Array.isArray(folder.files)) {
    throw new Error('请选择一个包含 SKILL.md 的文件夹');
  }
  if (!folder.files.length || folder.files.length>maxFiles) throw new Error('每个 Skill 文件夹最多支持 750 个文件');
  const names=new Set();
  let total=0;
  const entries=folder.files.map(file=>{
    const relative=relativePath(file?.path);
    const lookup=relative.toLowerCase();
    if (names.has(lookup)) throw new Error('Skill 包含重名文件：'+relative);
    names.add(lookup);
    if (typeof file.data!=='string') throw new Error('无法读取 Skill 文件：'+relative);
    const bytes=Buffer.from(file.data,'base64');
    total+=bytes.length;
    if (total>totalLimit) throw new Error('Skill 文件夹大小不能超过 15 MB');
    return {relative,bytes};
  });
  for (const name of names) {
    const parts=name.split('/');
    parts.pop();
    while (parts.length) {
      if (names.has(parts.join('/'))) throw new Error('Skill 文件与子目录重名');
      parts.pop();
    }
  }
  const main=entries.find(file=>file.relative.toLowerCase()==='skill.md');
  if (!main) throw new Error('所选文件夹的根目录需要有 SKILL.md');
  let text;
  try {text=decoder.decode(main.bytes).trim();}
  catch {throw new Error('SKILL.md 需要使用 UTF-8 文本编码');}
  if (!text) throw new Error('SKILL.md 是空文件');
  if (text.length>100_000) throw new Error('SKILL.md 超过 100,000 字符');
  const root=path.join(directory,id);
  for (const file of entries) {
    const filename=path.join(root,file.relative);
    mkdirSync(path.dirname(filename),{recursive:true});
    writeFileSync(filename,file.bytes,{flag:'wx'});
  }
  return {
    id,name:folder.name.trim().slice(0,150),text,enabled:true,
    folder:{name:folder.name.trim().slice(0,150),entry:main.relative,files:entries.map(file=>file.relative).sort()}
  };
}

function mentionedFiles(text, from, known) {
  const candidates=[...text.matchAll(/\]\((?:<([^>\n]+)>|([^\s)]+))[^)\n]*\)|`([^`\n]+)`/gu)]
    .map(match=>match[1] ?? match[2] ?? match[3]);
  const matches=new Set([...known.keys()].filter(name=>name.includes('/') && text.includes(name)));
  for (let target of candidates) {
    if (/^[a-z][a-z\d+.-]*:/iu.test(target) || target.startsWith('/')) continue;
    try {target=decodeURIComponent(target.split('#')[0]);} catch {continue;}
    const relative=path.posix.join(path.posix.dirname(from),target);
    if (known.has(relative)) matches.add(relative);
    const prefix=relative.split('*')[0];
    if (prefix.endsWith('/')) {
      for (const name of known.keys()) if (name.startsWith(prefix)) matches.add(name);
    }
  }
  return [...matches];
}

export function skillForRequest(skill, directory) {
  const {id,name,text,enabled,folder}=skill;
  const result={id,name,text,enabled};
  if (!enabled || !folder) return result;
  const known=new Map(folder.files.filter(file=>file!==folder.entry && textDocument.test(file)).map(file=>[file,file]));
  const pending=mentionedFiles(text,folder.entry,known);
  const visited=new Set();
  const references=[];
  let remaining=contextLimit;
  while (pending.length && remaining>0) {
    const relative=pending.shift();
    if (visited.has(relative)) continue;
    visited.add(relative);
    try {
      const content=decoder.decode(readFileSync(path.join(directory,id,relativePath(relative)))).trim().slice(0,remaining);
      if (!content) continue;
      references.push({path:relative,text:content});
      remaining-=content.length;
      for (const link of mentionedFiles(content,relative,known)) if (!visited.has(link)) pending.push(link);
    } catch {
      // A missing or unreadable reference does not prevent using the entry document.
    }
  }
  if (references.length) result.references=references;
  return result;
}
