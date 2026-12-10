/* Two short notification sounds, built with the Web Audio API so they work
   without extra files and without network access. Each event plays once: the
   same event cannot stack twice inside a short window. */
export type SoundKind='response'|'permission';
let context:AudioContext|null=null;
let lastPlayed={response:0,permission:0};
const GAP_MS=700;

function audio(){
 const Ctor=globalThis.AudioContext??(globalThis as {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
 if(!Ctor)return null;
 if(!context)context=new Ctor();
 if(context.state==='suspended')void context.resume().catch(()=>{});
 return context;
}

function tone(ctx:AudioContext,frequency:number,start:number,duration:number,peak:number,type:OscillatorType='sine'){
 const oscillator=ctx.createOscillator();
 const gain=ctx.createGain();
 oscillator.type=type;
 oscillator.frequency.setValueAtTime(frequency,start);
 gain.gain.setValueAtTime(0.0001,start);
 gain.gain.exponentialRampToValueAtTime(peak,start+0.012);
 gain.gain.exponentialRampToValueAtTime(0.0001,start+duration);
 oscillator.connect(gain);gain.connect(ctx.destination);
 oscillator.start(start);oscillator.stop(start+duration+0.02);
}

/* Completion rises; a permission request falls and repeats, so the two events
   never sound alike. */
export function playSound(kind:SoundKind,force=false){
 const now=Date.now();
 if(!force&&now-lastPlayed[kind]<GAP_MS)return;
 lastPlayed[kind]=now;
 const ctx=audio();
 if(!ctx)return;
 const t=ctx.currentTime+0.02;
 if(kind==='response'){
  tone(ctx,660,t,0.13,0.06);
  tone(ctx,880,t+0.1,0.18,0.05);
 }else{
  tone(ctx,520,t,0.12,0.055,'triangle');
  tone(ctx,392,t+0.14,0.22,0.05,'triangle');
 }
}
