// One recording per mounted Bot composer. Audio never enters the draft or message store.
window.BotVoice=function(options){
  'use strict';
  const {root,warn,scope,room}=options;
  let mic,bar,status,wave,finish,active;
  function mount(input){
    cancel();
    const form=input.form;
    form.querySelector('.br-actions').insertAdjacentHTML('afterbegin',
      '<button type="button" class="br-mic" aria-label="语音输入" title="语音输入 · 录音完成后可交给 OpenAI 转写" disabled>'+
      '<svg aria-hidden="true"><use href="#i-microphone"/></svg></button>');
    form.insertAdjacentHTML('beforeend','<div class="br-voice" hidden>'+
      '<span role="status"></span><canvas aria-hidden="true"></canvas>'+
      '<button type="button" class="br-voice-cancel" title="取消语音输入 (Esc)">取消</button>'+
      '<button type="button" class="br-transcribe">转成文字</button>'+
      '<small>由 OpenAI 转写，文字可编辑，需手动发送。</small></div>');
    mic=form.querySelector('.br-mic');
    bar=form.querySelector('.br-voice');
    status=bar.querySelector('[role=status]');
    wave=bar.querySelector('canvas');
    finish=bar.querySelector('.br-transcribe');
    mic.onclick=()=>start(input);
    bar.querySelector('.br-voice-cancel').onclick=()=>cancel(true);
    finish.onclick=()=>decode(active);
  }
  function release(s){
    clearTimeout(s.timer);
    if(s.node){s.node.port.onmessage=null;s.node.disconnect();}
    s.source?.disconnect();
    for(const track of s.stream?.getTracks()||[]){track.onended=null;track.stop();}
    if(s.audio&&s.audio.state!=='closed')void s.audio.close().catch(()=>{});
    s.node=s.source=s.audio=s.stream=null;
    bar.classList.remove('recording');
    wave.hidden=true;
  }
  function cancel(focus=false){
    const s=active;
    if(!s)return;
    active=null;
    s.abort.abort();
    release(s);
    s.parts.length=0;
    bar.hidden=true;
    s.input.readOnly=false;
    if(focus)s.input.focus({preventScroll:true});
  }
  function valid(s){
    if(active!==s)return false;
    if(room()===s.room&&scope()===s.scope&&s.input.isConnected&&s.input.getClientRects().length)return true;
    cancel();return false;
  }
  function fail(s,message){
    if(active!==s)return;
    cancel(true);warn(message);
  }
  function draw(s,rms){
    const seconds=Math.floor(s.parts.length/25);
    const clock=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+
      (seconds>=3&&!s.heard?' · 未检测到声音':'');
    if(status.textContent!==clock)status.textContent=clock;
    const width=wave.clientWidth,h=wave.clientHeight,ratio=window.devicePixelRatio;
    if(!width||!h)return;
    const ctx=wave.getContext('2d');
    const w=Math.round(width*ratio),height=Math.round(h*ratio);
    if(wave.width!==w||wave.height!==height){wave.width=w;wave.height=height;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,width,h);
    s.levels.push(Math.min(1,Math.sqrt(rms*5)));
    const n=Math.floor(width/5);
    if(s.levels.length>n)s.levels.splice(0,s.levels.length-n);
    ctx.fillStyle='#676767';
    for(let i=0;i<n;i++){
      const size=2+(s.levels[i]||0)*(h-2);
      ctx.fillRect(i*5,(h-size)/2,2,size);
    }
  }
  async function start(input){
    if(active||mic.disabled||input.readOnly||!room())return;
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioWorkletNode||location.protocol==='file:')
      return warn('请在 Eggist 桌面端或本机服务页面使用语音输入。');
    const s=active={input,room:room(),scope:scope(),draft:input.value,pos:input.selectionEnd,
      parts:[],levels:[],abort:new AbortController()};
    warn('');input.readOnly=true;
    bar.hidden=false;wave.hidden=true;finish.disabled=true;finish.textContent='转成文字';
    status.textContent='正在打开麦克风…';
    bar.querySelector('.br-voice-cancel').focus({preventScroll:true});
    s.timer=setTimeout(()=>fail(s,'麦克风启动超时，请检查系统权限。'),15000);
    try{
      if(window.eggistDesk)await window.eggistDesk.botMic();
      if(!valid(s))return;
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:true,echoCancellation:true},video:false});
      if(!valid(s)){stream.getTracks().forEach(t=>t.stop());return;}
      s.stream=stream;
      stream.getAudioTracks()[0].onended=()=>fail(s,'麦克风已断开，请重新录音。');
      const audio=s.audio=new AudioContext({sampleRate:16000});
      await audio.audioWorklet.addModule('./bot-voice-worklet.js');
      if(!valid(s))return;
      const node=s.node=new AudioWorkletNode(audio,'voice-input',{channelCount:1,channelCountMode:'explicit'});
      s.source=audio.createMediaStreamSource(stream);
      await audio.resume();
      if(!valid(s))return;
      clearTimeout(s.timer);
      wave.hidden=false;bar.classList.add('recording');status.textContent='0:00';
      const limit=()=>{
        if(!valid(s))return;
        release(s);
        if(!s.heard||s.parts.length<5)return fail(s,'没有听清，请靠近麦克风重试。');
        status.textContent='已录满 2 分钟';
      };
      node.port.onmessage=({data})=>{
        if(active!==s||!s.node)return;
        s.parts.push(data.pcm);
        s.heard ||= data.rms>.003;
        if(finish.disabled&&s.parts.length>=5&&s.heard)finish.disabled=false;
        draw(s,data.rms);
        if(s.parts.length>=3000)limit();
      };
      node.onprocessorerror=()=>fail(s,'录音中断，请重试。');
      s.source.connect(node);node.connect(audio.destination);
      s.timer=setTimeout(limit,120000);
    }catch(e){
      const errors={NotAllowedError:'无法使用麦克风，请检查系统或浏览器的麦克风权限。',NotFoundError:'未找到麦克风，请连接设备后重试。',NotReadableError:'无法读取麦克风，请检查设备是否被占用。'};
      fail(s,errors[e.name]||'无法启动录音，请检查麦克风或更新 Eggist 后重试。');
    }
  }
  async function decode(s){
    if(!s||finish.disabled||!valid(s))return;
    release(s);
    finish.disabled=true;status.textContent='正在转写…';warn('');
    try{
      const query=new URLSearchParams({scope:s.scope,bot:s.room.bot});
      const response=await fetch('/bots/dictation?'+query,{
        method:'POST',body:new Blob(s.parts,{type:'application/octet-stream'}),
        signal:AbortSignal.any([s.abort.signal,AbortSignal.timeout(75000)]),redirect:'error'
      });
      const result=await response.json();
      if(!valid(s))return;
      if(!response.ok)throw Error(result.message||'转写服务暂不可用');
      const {input,draft,pos}=s,text=result.text?.trim();
      if(!text)throw Error('没有听清，请重新录音。');
      if(input.value!==draft)return fail(s,'草稿已变化，已保留当前内容，请重新录音。');
      if(draft.length+text.length>input.maxLength)return fail(s,'文字超过输入上限，请缩短草稿后重试。');
      input.setRangeText(text,pos,pos,'end');
      cancel(true);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }catch(e){
      if(!valid(s))return;
      status.textContent='转写未完成';finish.textContent='重试转写';finish.disabled=false;
      warn(e.name==='TimeoutError'?'转写超时，请重试。':e instanceof TypeError?'无法连接听写服务，请检查网络后重试。':e.message);
    }
  }
  document.addEventListener('keydown',e=>{
    if(active&&e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel(true);}
  },true);
  window.addEventListener('pagehide',()=>cancel());
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
  const observer=new MutationObserver(()=>{if(active)valid(active);});
  for(const el of [root,document.body])observer.observe(el,{attributes:true,attributeFilter:['class']});
  return {mount,cancel,busy:()=>!!active,disable(value){
    if(value)cancel();
    if(mic)mic.disabled=value;
  }};
};
