const path = require('node:path');
function createWindowSyncConsole({ app, BrowserWindow, ipcMain, screen, globalShortcut, getStatus, getRows, authorize, arrange, uniform, show, stop, text, openTab, reload }) {
  let panel=null,shortcuts={stop:false,arrange:false};
  function displays(){const primary=screen.getPrimaryDisplay().id;return screen.getAllDisplays().map((d,i)=>({id:String(d.id),primary:d.id===primary,label:`${d.id===primary?'主显示器':d.label||'显示器 '+(i+1)}（${Math.round(d.size.width*d.scaleFactor)} × ${Math.round(d.size.height*d.scaleFactor)}）`}));}
  async function state(){await authorize();const status=getStatus();return {status:{...status,masterName:getRows().find(r=>r.id===status.masterId)?.name||status.masterId},shortcuts:{...shortcuts},displays:displays()};}
  function unregister(){if(shortcuts.stop)globalShortcut.unregister('Control+Alt+D');if(shortcuts.arrange)globalShortcut.unregister('Control+Alt+Z');shortcuts={stop:false,arrange:false};}
  function register(){unregister();if(!getStatus().active)return;shortcuts.stop=globalShortcut.register('Control+Alt+D',()=>void stop());shortcuts.arrange=globalShortcut.register('Control+Alt+Z',()=>{if(panel&&!panel.isDestroyed()){panel.show();panel.webContents.send('window-sync:arrange-shortcut');}});}
  async function open(){await authorize();if(panel&&!panel.isDestroyed()){panel.show();panel.restore();panel.focus();return;}
    const area=screen.getPrimaryDisplay().workArea;
    panel=new BrowserWindow({width:480,height:Math.min(700,area.height),minWidth:460,minHeight:500,show:false,frame:false,resizable:true,alwaysOnTop:true,title:'Envora · 窗口同步',backgroundColor:'#ffffff',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:!app.isPackaged}});
    const current=panel;current.setMenuBarVisibility(false);
    current.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    current.webContents.on('will-navigate',event=>event.preventDefault());
    current.once('ready-to-show',()=>current.show());
    current.on('close',event=>{if(!app.isQuittingSyncConsole){event.preventDefault();current.hide();}});
    current.on('closed',()=>{if(panel===current)panel=null;});
    const dev=app.isPackaged?'':process.argv.includes('--dev')?'http://127.0.0.1:5173':process.env.GOOGLEKERNEL_DEV_SERVER_URL;
    if(dev)await current.loadURL(dev+'/?window=sync');else await current.loadFile(path.join(__dirname,'dist/index.html'),{query:{window:'sync'}});
  }
  function selected(){const status=getStatus();if(!status.active)throw new Error('同步已停止，请在浏览器环境中重新启动');return [status.masterId,...status.followerIds];}
  let busy=false;
  async function action(input={}){if(input.action==='stop'){await stop();return {message:'同步已停止'};}await authorize();
    if(busy)throw new Error('上一项操作尚未完成，请稍候');busy=true;
    try {const ids=selected();switch(input.action){
      case 'arrange':return await arrange({...input,ids});
      case 'uniform':return await uniform(ids);
      case 'show':return await show(ids);
      case 'text':await text(input.text);return {message:'文本已发送到主控窗口'};
      case 'open-tab':await openTab(input.url);return {message:'已在主控打开标签页，跟随窗口会自动同步'};
      case 'reload':await reload();return {message:'已刷新当前同步标签页'};
      default:throw new Error('不支持的操作');
    }}finally{busy=false;}
  }
  ipcMain.handle('window-sync:panel-open',open);
  ipcMain.handle('window-sync:panel-state',state);
  ipcMain.handle('window-sync:panel-action',(_event,input)=>action(input));
  ipcMain.handle('window-sync:panel-window',(event,action)=>{if(!panel||event.sender!==panel.webContents)return;if(action==='minimize')panel.minimize();else if(action==='close')panel.hide();});
  app.on('before-quit',()=>{app.isQuittingSyncConsole=true;unregister();});
  app.on('will-quit',()=>{app.isQuittingSyncConsole=true;unregister();panel?.destroy();});
  return {open,register,unregister,hide(){panel?.hide();}};
}
module.exports={createWindowSyncConsole};
