'use strict';
// The AudioContext resamples the microphone to 16 kHz. Transfer one 40 ms
// PCM block per bar, without routing microphone samples back to the speakers.
class VoiceInput extends AudioWorkletProcessor{
  constructor(){
    super();
    this.buffer=new Int16Array(640);
    this.length=0;
    this.energy=0;
  }
  process(inputs){
    const samples=inputs[0][0];
    if(!samples)return true;
    for(const value of samples){
      this.buffer[this.length++]=Math.max(-1,Math.min(1,value))*32767;
      this.energy+=value*value;
      if(this.length===this.buffer.length){
        const pcm=this.buffer;
        this.port.postMessage({pcm,rms:Math.sqrt(this.energy/this.length)},[pcm.buffer]);
        this.buffer=new Int16Array(640);
        this.length=0;
        this.energy=0;
      }
    }
    return true;
  }
}
registerProcessor('voice-input',VoiceInput);
