'use strict';
const normalMin=960, narrow=360;

// Resist near the limit, then snap once per drag.
function resizeMode(tiny,width) {
  if(tiny) return width>=narrow+96?'expand':'hold';
  return width<=normalMin-64?'collapse':width<normalMin?'hold':'resize';
}
function nearestSide(rect,area) {
  return rect.x*2+rect.width>area.x*2+area.width?'right':'left';
}
function docked(rect,area,width,side) {
  const x=side==='right'?area.x+area.width-width:area.x;
  return {...rect,x,width};
}
function install(win,screen,saved) {
  let tiny=false,normal=win.getBounds(),locked=false;
  let lastPlacement;
  function logicalBounds(){
    const rect={...win.getBounds()};
    // Windows can round each edge outward at fractional scaling. Reuse the
    // intended dimensions only while the corresponding measurement is unchanged.
    if(lastPlacement){
      const {requested,actual}=lastPlacement;
      for(const key of ['width','height','y']){
        if(rect[key]===actual[key]&&Math.abs(rect[key]-requested[key])<=2)rect[key]=requested[key];
      }
    }
    return rect;
  }
  const notify=()=>win.webContents.send('eggist-tiny-changed',tiny);
  function expanded(rect,area,side) {
    const width=Math.min(area.width,Math.max(normalMin,normal.width));
    if(side)return docked(rect,area,width,side);
    return {...rect,width,x:Math.max(area.x,Math.min(rect.x,area.x+area.width-width))};
  }
  function set(value,snap=true,restoreSide) {
    if(value===tiny)return tiny;
    if(win.isFullScreen())return tiny;
    const before=win.getBounds();
    const area=screen.getDisplayMatching(before).workArea;
    // Work areas and Electron bounds are both in display-independent pixels.
    // Use the full window before it shrinks, even on displays left of the primary.
    const side=snap?(restoreSide||nearestSide(before,area)):null;
    if(win.isMaximized())win.unmaximize();
    const now=logicalBounds();
    tiny=value;
    if(tiny)normal={...now,width:Math.max(normalMin,now.width)};
    const requested=tiny?(side?docked(now,area,narrow,side):{...now,width:narrow}):expanded(now,area,side);
    win.setBounds(requested);
    lastPlacement={requested,actual:win.getBounds()};
    notify();
    return tiny;
  }
  win.on('will-resize',(event,next,details)=>{
    if(win.isMaximized()||win.isFullScreen())return;
    if(locked){event.preventDefault();return;}
    const now=win.getBounds();
    const edge=details?.edge||'right';
    const horizontal=edge==='right'||edge==='left';
    if(next.width===now.width){
      if(horizontal)event.preventDefault();
      return;
    }
    const mode=resizeMode(tiny,next.width);
    if(mode==='resize' && (!horizontal || (next.height===now.height&&next.y===now.y)))return;
    event.preventDefault();
    if(mode==='hold'||mode==='resize'){
      // Windows can round the proposed frame up on every resize callback.
      // At the width stop, writing that frame back drifts downward on HiDPI.
      const width=mode==='resize'?next.width:(tiny?narrow:normalMin);
      const rect=horizontal?now:next;
      const x=edge.toLowerCase().includes('left')?now.x+now.width-width:now.x;
      if(width!==now.width||rect.y!==now.y||rect.height!==now.height)
        win.setBounds({x,width,y:rect.y,height:rect.height});
      return;
    }
    locked=true;
    // A manual resize already has a fixed edge chosen by the user.
    set(mode==='collapse',false);
  });
  win.on('resized',()=>{locked=false;});
  // Windows emits WM_EXITSIZEMOVE even when all proposed sizes were cancelled.
  if(process.platform==='win32')win.hookWindowMessage(0x0232,()=>{locked=false;});
  win.on('maximize',()=>{if(tiny){tiny=false;notify();}});
  win.on('unmaximize',()=>{if(!tiny&&win.getBounds().width<normalMin)win.setBounds(normal);});
  win.on('enter-full-screen',()=>{if(tiny){tiny=false;notify();}});
  win.on('leave-full-screen',()=>{if(!tiny&&win.getBounds().width<normalMin)win.setBounds(normal);});
  function save(){
    if(!tiny)return {tiny,bounds:win.getNormalBounds(),maximized:win.isMaximized()};
    const rect=logicalBounds(),area=screen.getDisplayMatching(rect).workArea;
    const tinySide=nearestSide(rect,area);
    // A right-docked Tiny x plus the normal width can spill onto another display.
    return {tiny,tinySide,bounds:expanded(rect,area,tinySide),maximized:false};
  }
  if(saved.tiny && !saved.maximized)set(true,true,saved.tinySide);
  return {set,get:()=>tiny,save};
}
module.exports={resizeMode,install,narrow};
