'use strict';
const normalMin=960, narrow=360, singleMax=720, snapDistance=64;

// Let the OS track the edge normally. Pushing past a stop changes layout once.
function resizeMode(tiny,width) {
  if(tiny){
    if(width>=singleMax+snapDistance)return 'expand';
    return width<narrow||width>singleMax?'hold':'resize';
  }
  return width<=normalMin-snapDistance?'collapse':width<normalMin?'hold':'resize';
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
    // At fractional DPI the hidden Windows frame can add a pixel on both
    // edges. Never feed this rounding back into the next resize.
    const [width,height]=win.getContentSize?.()||[rect.width,rect.height];
    const content={width,height,y:rect.y};
    for(const key of ['width','height','y']){
      const intended=lastPlacement?.actual[key]===rect[key]?lastPlacement.requested[key]:content[key];
      if(Math.abs(rect[key]-intended)<=2)rect[key]=intended;
    }
    return rect;
  }
  function place(requested){
    win.setBounds(requested);
    lastPlacement={requested,actual:win.getBounds()};
  }
  const notify=()=>win.webContents.send('eggist-tiny-changed',tiny);
  function expanded(rect,area,side) {
    const width=Math.min(area.width,Math.max(normalMin,normal.width));
    if(side)return docked(rect,area,width,side);
    return {...rect,width,x:Math.max(area.x,Math.min(rect.x,area.x+area.width-width))};
  }
  function set(value,{dragEdge,restoreSide}={}) {
    if(value===tiny)return tiny;
    if(win.isFullScreen())return tiny;
    const before=win.getBounds();
    const area=screen.getDisplayMatching(before).workArea;
    // Work areas and Electron bounds are both in display-independent pixels.
    // Use the full window before it shrinks, even on displays left of the primary.
    const side=dragEdge?null:(restoreSide||nearestSide(before,area));
    if(win.isMaximized())win.unmaximize();
    const now=logicalBounds();
    tiny=value;
    if(tiny)normal={...now,width:Math.max(normalMin,now.width)};
    const requested=tiny?(side?docked(now,area,narrow,side):{...now,width:narrow}):expanded(now,area,side);
    if(dragEdge?.includes('left')){
      // Keep the opposite edge fixed, even away from the screen boundary.
      const x=now.x+now.width-requested.width;
      requested.x=Math.max(area.x,Math.min(x,area.x+area.width-requested.width));
    }
    place(requested);
    notify();
    return tiny;
  }
  win.on('will-resize',(event,next,details)=>{
    if(win.isMaximized()||win.isFullScreen())return;
    if(locked){event.preventDefault();return;}
    const now=logicalBounds();
    const edge=(details?.edge||'right').toLowerCase();
    if(edge==='top'||edge==='bottom')return;
    const horizontal=edge==='right'||edge==='left';
    // Win32 includes both invisible sizing borders in WM_SIZING. The edge
    // opposite the pointer stays fixed, so it gives us the inset at this DPI.
    const left=edge.includes('left');
    const extra=left?next.x+next.width-now.x-now.width:now.x-next.x;
    const inset=extra>2?extra:0;
    const proposed=next.width-2*inset;
    if(proposed===now.width){
      if(horizontal)event.preventDefault();
      return;
    }
    const mode=resizeMode(tiny,proposed);
    if(mode==='resize' && (!horizontal || (!inset&&next.height===now.height&&next.y===now.y)))return;
    event.preventDefault();
    if(mode==='hold'||mode==='resize'){
      // Windows can round the proposed frame up on every resize callback.
      // At the width stop, writing that frame back drifts downward on HiDPI.
      const width=mode==='resize'?proposed:tiny?Math.max(narrow,Math.min(singleMax,proposed)):normalMin;
      const x=left?now.x+now.width-width:now.x;
      const y=horizontal?now.y:next.y,height=horizontal?now.height:next.height-inset;
      if(width!==now.width||y!==now.y||height!==now.height)place({x,width,y,height});
      return;
    }
    locked=true;
    // A manual resize already has a fixed edge chosen by the user.
    set(mode==='collapse',{dragEdge:edge});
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
  if(saved.tiny && !saved.maximized)set(true,{restoreSide:saved.tinySide});
  return {set,get:()=>tiny,save};
}
module.exports={resizeMode,install,narrow};
