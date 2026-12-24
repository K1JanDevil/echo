// Voice preferences, voice bitrate and push-to-talk
const soundDefaults={bitrate:'auto',input:'',output:'',noiseSuppression:true,echoCancellation:true,autoGainControl:true,ptt:false,gate:false,threshold:-45}
let sound={...soundDefaults}
try{
  const saved=JSON.parse(localStorage.getItem('echo.audio'))
  for(const key in sound)if(typeof saved?.[key]===typeof sound[key])sound[key]=saved[key]
}catch{}
if(!['auto','24000','48000','96000'].includes(sound.bitrate))sound.bitrate='auto'
function preferResilientVoice(transceiver){
  if(!transceiver.setCodecPreferences)return
  const codecs=RTCRtpReceiver.getCapabilities?.('audio')?.codecs
  const opus=codecs?.find(codec=>codec.mimeType.toLowerCase()==='audio/opus')
  const red=opus&&codecs.find(codec=>codec.mimeType.toLowerCase()==='audio/red'&&codec.clockRate===opus.clockRate)
  if(!red)return
  try{
    transceiver.setCodecPreferences([red,opus,...codecs.filter(codec=>codec!==red&&codec!==opus)])
  }catch{/* Keep the browser's default codec list on unsupported implementations. */}
}
async function applyVoiceRate(s,p){
  if(current!==s||!p.sender||p.pc.signalingState!=='stable')return
  const limit=sound.bitrate==='auto'?undefined:Number(sound.bitrate)
  async function configure(preferVoice){
    const params=p.sender.getParameters()
    if(!params.encodings?.length)return
    let changed=false
    for(const encoding of params.encodings){
      if(encoding.maxBitrate!==limit){
        if(limit===undefined)delete encoding.maxBitrate
        else encoding.maxBitrate=limit
        changed=true
      }
      if(preferVoice&&'priority' in encoding&&encoding.priority!=='high'){
        encoding.priority='high'
        changed=true
      }
    }
    if(changed)await p.sender.setParameters(params)
  }
  try{
    if(p.voicePriorityUnsupported)await configure(false)
    else{
      try{await configure(true)}
      catch{
        if(current!==s||p.pc.signalingState!=='stable')return
        p.voicePriorityUnsupported=true
        await configure(false)
      }
    }
  }catch{
    if(current===s&&s.peers.get(p.user.id)===p)notice(s,'浏览器未能应用语音码率，将沿用当前码率。')
  }
}
function transmitting(s){
  return !s.testing&&!s.silenced&&!s.muted&&!s.deaf&&(sound.ptt?!!s.holding:!sound.gate||!!s.activeVoice)
}
function releaseTalk(){
  const s=current
  if(!s?.holding)return
  s.holding=false
  syncMic(s)
}
function canStartTalk(s,fromDesktop=false){
  return sound.ptt&&s?.key&&s.track&&!s.muted&&!s.deaf&&!s.holding&&(fromDesktop&&document.hidden||!$('dialog[open]'))
}
window.addEventListener('keydown',event=>{
  const s=current
  if(!canStartTalk(s)||event.repeat||event.code!==keyCode()||event.isComposing||
    event.ctrlKey||event.altKey||event.metaKey||document.hidden||
    event.target.closest?.('input,textarea,select,[contenteditable]'))return
  event.preventDefault()
  s.holding=true
  syncMic(s)
})
window.addEventListener('keyup',event=>{if(event.code===keyCode())releaseTalk()})
window.addEventListener('blur',releaseTalk)
document.addEventListener('visibilitychange',releaseTalk)
dlg.addEventListener('focusin',releaseTalk)
