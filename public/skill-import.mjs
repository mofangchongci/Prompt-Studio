const fileLimit=750;
const byteLimit=15_000_000;

export function pickedSkillFolder(files) {
  if (!files.length) return null;
  const name=files[0].webkitRelativePath?.split('/')[0];
  const prefix=name+'/';
  if (!name || files.some(file=>!file.webkitRelativePath.startsWith(prefix))) {
    throw new Error('请选择整个 Skill 文件夹');
  }
  return {name, files:files.map(file=>({file,path:file.webkitRelativePath.slice(prefix.length)}))};
}

async function readDirectory(directory, prefix, collected) {
  const reader=directory.createReader();
  for (;;) {
    const entries=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
    if (!entries.length) return;
    for (const entry of entries) {
      const path=prefix+entry.name;
      if (entry.isDirectory) await readDirectory(entry,path+'/',collected);
      if (entry.isFile) {
        if (collected.length>=fileLimit) throw new Error('每个 Skill 文件夹最多支持 750 个文件');
        const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
        collected.push({file,path});
      }
    }
  }
}

export async function droppedSkillFolder(transfer) {
  // Capture entries during the drop event, before Chromium clears the data transfer.
  const items=[...transfer.items].filter(item=>item.kind==='file');
  const entries=items.map(item=>item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length && [...transfer.files].some(file=>file.webkitRelativePath)) {
    return pickedSkillFolder([...transfer.files]);
  }
  if (entries.length!==1 || !entries[0].isDirectory) throw new Error('请拖入一个完整的 Skill 文件夹');
  const directory=entries[0];
  const files=[];
  await readDirectory(directory,'',files);
  return {name:directory.name,files};
}

export async function encodeSkillFolder(folder, fileData) {
  if (!folder) return null;
  if (!folder.files.some(file=>file.path.toLowerCase()==='skill.md')) {
    throw new Error('所选文件夹的根目录需要有 SKILL.md');
  }
  if (folder.files.length>fileLimit) throw new Error('每个 Skill 文件夹最多支持 750 个文件');
  if (folder.files.reduce((sum,item)=>sum+item.file.size,0)>byteLimit) throw new Error('Skill 文件夹大小不能超过 15 MB');
  return {
    name:folder.name,
    files:await Promise.all(folder.files.map(async item=>({path:item.path,data:await fileData(item.file)})))
  };
}
