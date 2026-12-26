// Peer connections, ICE recovery and relay credential renewal
function peer(s,user,caller){
  const pc=new RTCPeerConnection({iceServers:s.iceServers})
  const audio=document.createElement('audio')
  if(sound.output&&audio.setSinkId)audio.setSinkId(sound.output).catch(()=>notice(s,'无法使用指定的扬声器，已回到默认输出'))
  audio.muted=s.deaf||!!user.silenced
  document.body.append(audio)
  const p={pc,audio,user,sender:null,caller,work:Promise.resolve()}
  audio.volume=voiceVolumes[volumeAccount(s,p)]??1
  if(caller){
    const voice=pc.addTransceiver('audio',{direction:'sendrecv'})
    preferResilientVoice(voice)
    p.sender=voice.sender
    p.videoSender=pc.addTransceiver('video',{direction:'sendrecv'}).sender
    p.mediaSender=pc.addTransceiver('audio',{direction:'sendrecv'}).sender
  }
  s.peers.set(user.id,p)
  pc.onicecandidate=({candidate})=>{
    if(candidate)send(s,{type:'signal',to:user.id,signal:{candidate}})
  }
  pc.onconnectionstatechange=()=>{
    if(current!==s)return
    if(pc.connectionState==='connected'){
      clearTimeout(p.retry)
      p.retry=null;p.tries=0;p.failed=false
    }
    if(caller&&['failed','disconnected'].includes(pc.connectionState))scheduleRecovery(s,p)
    render()
  }
  pc.ontrack=({track,transceiver})=>{
    if(track.kind==='video'){
      p.video=track
      p.videoReceiver=transceiver.receiver
      if(p.sharing)render()
      return
    }
    if(transceiver!==pc.getTransceivers().find(t=>t.receiver.track.kind==='audio')){
      p.mediaTrack=track
      p.mediaReceiver=transceiver.receiver
      if(s.watching===user.id)s.updateShareAudio?.()
      return
    }
    p.voiceReceiver=transceiver.receiver
    p.voiceMid=transceiver.mid
    audio.srcObject=new MediaStream([track])
    audio.play().catch(()=>{if(current===s){s.blocked=true;render()}})
  }
  if(p.sender&&s.track)queue(p,()=>p.sender.replaceTrack(s.track))
  if(caller)queue(p,async()=>{
    await describe(s,p)
    if(s.screen)screenSignal(s,p,{screen:true})
  })
}
// Three quick tries, then a slow one for as long as both people stay: a long outage must not cut them off for good
function scheduleRecovery(s,p){
  if(p.retry)return
  p.retry=setTimeout(()=>{
    p.retry=null
    if(current!==s||!['failed','disconnected','connecting'].includes(p.pc.connectionState))return
    p.tries=(p.tries||0)+1
    restartPeer(s,p)
    scheduleRecovery(s,p)
  },!p.tries?3000:p.tries<3?8000:15000)
}
window.addEventListener('online',()=>{
  const s=current
  for(const p of s?.peers?.values()||[]){
    if(!p.caller||!['failed','disconnected'].includes(p.pc.connectionState))continue
    clearTimeout(p.retry)
    p.retry=null;p.tries=0
    restartPeer(s,p)
    scheduleRecovery(s,p)
  }
})
// Only the side that sent the first offer restarts ICE, so both ends never offer at once
function restartPeer(s,p){
  queue(p,async()=>{
    if(current!==s||p.pc.signalingState!=='stable')return
    p.pc.restartIce()
    await describe(s,p)
  })
}
async function usesRelay(pc){
  const stats=await pc.getStats()
  for(const report of stats.values()){
    if(report.type!=='transport'||!report.selectedCandidatePairId)continue
    const pair=stats.get(report.selectedCandidatePairId)
    if(stats.get(pair?.localCandidateId)?.candidateType==='relay')return true
  }
  return false
}
function renewRelay(s,iceServers){
  s.iceServers=iceServers
  for(const p of s.peers.values()){
    try{p.pc.setConfiguration({...p.pc.getConfiguration(),iceServers})}catch{}
    // A live relay allocation keeps its old credentials until ICE gathers again
    usesRelay(p.pc).then(relay=>{
      if(!relay||current!==s||s.peers.get(p.user.id)!==p)return
      if(p.caller)restartPeer(s,p)
      else send(s,{type:'signal',to:p.user.id,signal:{renew:true}})
    },()=>{})
  }
}
function screenSignal(s,p,signal){
  if(signal.screen){
    signal.withSound=!!s.screenAudio&&!!p.mediaSender
    signal.paused=!!s.screenPaused
    signal.detail=!shareMotion(s)
  }
  send(s,{type:'signal',to:p.user.id,signal})
}
