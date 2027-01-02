'use strict';
const video=document.querySelector('video'),canvas=document.querySelector('canvas');
async function capture(msg){
 if(msg.op==='open'){
  video.srcObject=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{
   chromeMediaSource:'tab',chromeMediaSourceId:msg.streamId,maxWidth:1600,maxHeight:1000,maxFrameRate:6
  }}});
  await video.play();
  return true;
 }
 if(!video.srcObject?.active||!video.videoWidth||video.readyState<2)return null;
 const scale=Math.min(1,1280/video.videoWidth,900/video.videoHeight);
 canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);
 canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
 return canvas.toDataURL('image/jpeg',0.76);
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
 if(msg.to!=='offscreen'||sender.id!==chrome.runtime.id)return;
 capture(msg).then(respond,()=>respond(null));return true;
});
