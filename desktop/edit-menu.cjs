const {Menu,clipboard,BrowserWindow}=require('electron');

function attachEditing(win, prefs, save) {
  const wc=win.webContents;
  const zoom=(change)=>{
    const percent=change===0?100:Math.max(60,Math.min(200,Math.round(wc.getZoomFactor()*100)+change));
    wc.setZoomFactor(percent/100);
    if(save)save({zoom:percent});
  };
  wc.on('did-finish-load',()=>{if(save)wc.setZoomFactor(prefs.zoom/100)});
  wc.on('before-input-event',(e,input)=>{
    if(input.type!=='keyDown'||!input.control||input.alt||input.isComposing)return;
    const key=input.key;
    if(['+','=','-','0'].includes(key)){
      e.preventDefault();
      zoom(key==='0'?0:key==='-'?-10:10);
    }
  });
  wc.on('context-menu',(event,p)=>{
    if(p.mediaType==='canvas')return;
    const en=prefs.language==='en', t=(zh,english)=>en?english:zh;
    const items=[],flags=p.editFlags;
    function item(label,click,enabled=true,accelerator){
      items.push({label,click,enabled,accelerator,registerAccelerator:false});
    }
    function split(){if(items.length&&items.at(-1).type!=='separator')items.push({type:'separator'})}
    if(p.isEditable){
      item(t('撤销','Undo'),()=>wc.undo(),flags.canUndo,'Ctrl+Z');
      item(t('重做','Redo'),()=>wc.redo(),flags.canRedo,'Ctrl+Y');
      split();
      item(t('剪切','Cut'),()=>wc.cut(),flags.canCut,'Ctrl+X');
    }
    if(p.isEditable||p.selectionText)item(t('复制','Copy'),()=>wc.copy(),flags.canCopy,'Ctrl+C');
    if(p.isEditable){
      item(t('粘贴','Paste'),()=>wc.paste(),flags.canPaste||clipboard.availableFormats().some(f=>f.startsWith('image/')),'Ctrl+V');
      item(t('粘贴为纯文本','Paste as plain text'),()=>wc.pasteAndMatchStyle(),flags.canPaste,'Ctrl+Shift+V');
      item(t('删除','Delete'),()=>wc.delete(),flags.canDelete);
    }
    if(p.mediaType==='image'&&p.hasImageContents){
      split();
      item(t('复制图片','Copy image'),()=>wc.copyImageAt(p.x,p.y));
    }
    if(/^https?:\/\//i.test(p.linkURL)){
      item(t('复制链接地址','Copy link address'),()=>clipboard.writeText(p.linkURL));
    }
    split();
    item(t('全选','Select all'),()=>wc.selectAll(),flags.canSelectAll,'Ctrl+A');
    if(!p.isEditable){
      split();
      item(t('放大','Zoom in'),()=>zoom(10),true,'Ctrl+=');
      item(t('缩小','Zoom out'),()=>zoom(-10),true,'Ctrl+-');
      item(t('恢复实际大小','Actual size'),()=>zoom(0),true,'Ctrl+0');
    }
    Menu.buildFromTemplate(items).popup({window:BrowserWindow.fromWebContents(wc)});
  });
}
module.exports={attachEditing};
