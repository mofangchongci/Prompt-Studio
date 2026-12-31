export function catalogChoices(available, current='', blank) {
  const items=[...(available ?? [])];
  const values=items.map(value=>[value,value]);
  if (current && !items.includes(current)) values.unshift([current,current+' · 未在列表中']);
  if (blank!==undefined) values.unshift(['',blank]);
  return values;
}

function assetName(value) {
  return value.replace(/\\/gu,'/').replace(/^\.\//u,'').toLowerCase();
}

export function catalogFileMatch(selected, available) {
  if (!selected?.path) return '';
  if (selected.relative) {
    return available.find(choice=>assetName(choice)===assetName(selected.relative)) ?? '';
  }
  const full=assetName(selected.path);
  return [...available].sort((left,right)=>right.length-left.length)
    .find(choice=>full.endsWith('/'+assetName(choice))) ?? '';
}

export async function pickCatalogFile(folder, choices, refresh) {
  const selected=await window.studioDesktop.pickAsset(folder);
  if (!selected) return '';
  let match=catalogFileMatch(selected,choices());
  if (!match) {
    await refresh();
    match=catalogFileMatch(selected,choices());
  }
  if (!match && selected.token) {
    const added=await window.studioDesktop.addAsset(selected.token);
    if (!added) return '';
    await refresh();
    match=catalogFileMatch({...selected,relative:added},choices());
  }
  if (!match) throw new Error('ComfyUI 还没有识别这个文件。请选择它已扫描的模型文件，或放入对应模型目录后刷新。');
  return match;
}
