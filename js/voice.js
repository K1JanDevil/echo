// Voice preferences, voice bitrate and push-to-talk
const soundDefaults={bitrate:'auto',input:'',output:'',noiseSuppression:true,echoCancellation:true,autoGainControl:true,ptt:false,gate:false,threshold:-45}
let sound={...soundDefaults}
try{
  const saved=JSON.parse(localStorage.getItem('echo.audio'))
  for(const key in sound)if(typeof saved?.[key]===typeof sound[key])sound[key]=saved[key]
}catch{}
if(!['auto','24000','48000','96000'].includes(sound.bitrate))sound.bitrate='auto'
// How loud each person plays here, kept by account so it survives reconnects and later calls
let voiceVolumes={}
try{
  const saved=JSON.parse(localStorage.getItem('echo.volumes'))
  for(const [account,volume] of Object.entries(saved||{}))if(volume>=0&&volume<1)voiceVolumes[account]=volume
}catch{}
function volumeAccount(s,p){return s.direct?s.direct.other.id:p.user.account}
function setVoiceVolume(s,p,volume){
  p.audio.volume=volume
  const account=volumeAccount(s,p)
  if(!account)return
  delete voiceVolumes[account]
  if(volume<1)voiceVolumes[account]=volume
  const known=Object.keys(voiceVolumes)
  if(known.length>200)delete voiceVolumes[known[0]]
  try{localStorage.setItem('echo.volumes',JSON.stringify(voiceVolumes))}catch{}
}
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
// Browsers mix received audio down to mono unless asked. The first audio section is the microphone,
// the second carries shared sound, where both channels matter.
function stereoShareSound(sdp){
  let audio=0
  return sdp.split(/(?=^m=)/m).map(section=>{
    if(!section.startsWith('m=audio')||++audio!==2)return section
    const id=section.match(/^a=rtpmap:(\d+) opus\//mi)?.[1]
    return section.replace(new RegExp('^(a=fmtp:'+id+' )(?!.*stereo=)(.*)$','m'),'$1$2;stereo=1;sprop-stereo=1')
  }).join('')
}
async function applyShareSoundRate(p){
  try{
    const params=p.mediaSender.getParameters(),rate=p.shareLevel>=2?64000:128000
    if(!params.encodings?.length||params.encodings[0].maxBitrate===rate)return
    params.encodings[0].maxBitrate=rate
    await p.mediaSender.setParameters(params)
  }catch{/* The browser keeps its default rate for shared sound. */}
}
// "Auto" speaks at a high rate and steps down while this link is struggling: 0 full, 1 careful, 2 tight
const voiceSteps=[64000,48000,32000]
function voiceRate(s,p){
  if(sound.bitrate!=='auto')return Number(sound.bitrate)
  return Math.min(voiceSteps[p.voiceTight||0],s.peers.size>3?48000:64000)
}
function setVoiceTight(s,p,level){
  p.voiceTrend=0
  if((p.voiceTight||0)===level)return
  p.voiceTight=level
  queue(p,()=>applyVoiceRate(s,p))
}
function adaptVoiceRate(s,p,{loss,capacity}){
  if(sound.bitrate!=='auto')return
  const now=p.voiceTight||0,sharing=s.screen&&p.subscribed
  // Loss is reported every few seconds, so count reports and keep the last verdict in between
  if(loss!==undefined)p.voiceLossy=loss>=.055?(p.voiceLossy||0)+1:0
  // Without a share little is sent and the estimate stays low, so only a very low one means trouble
  const level=p.voiceLossy>=(now===2?1:2)||capacity<(sharing?250000:150000)||
    sharing&&(p.shareLevel>=2||!!p.shareShrunk)?2:capacity<250000?1:0
  p.voiceTrend=level===now?0:(p.voiceTrend||0)+1
  if(p.voiceTrend>=(level>now?2:6))setVoiceTight(s,p,level)
}
function refreshVoiceRates(s){
  for(const p of s.peers.values())queue(p,()=>applyVoiceRate(s,p))
}
async function applyVoiceRate(s,p){
  if(current!==s||!p.sender||p.pc.signalingState!=='stable')return
  const limit=voiceRate(s,p)
  async function configure(preferVoice){
    const params=p.sender.getParameters()
    if(!params.encodings?.length)return
    let changed=false
    for(const encoding of params.encodings){
      if(encoding.maxBitrate!==limit){
        encoding.maxBitrate=limit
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
