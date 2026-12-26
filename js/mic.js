// Microphone capture, level meter, device list, mute and deafen
async function getMic(options){
  const {input,echoCancellation,noiseSuppression,autoGainControl}=options
  const stream=await navigator.mediaDevices.getUserMedia({audio:{
    echoCancellation,noiseSuppression,autoGainControl,...(input?{deviceId:{exact:input}}:{})
  }})
  const [track]=stream.getAudioTracks()
  if('contentHint' in track)track.contentHint='speech'
  track.enabled=false
  return track
}
function installMic(s,track){
  const old=s.track
  stopMeter(s)
  s.track=track
  s.inputLost=false
  startMeter(s)
  track.onended=()=>{
    if(current!==s||s.track!==track)return
    stopMeter(s)
    track.stop()
    s.track=null;s.muted=true;s.holding=false;s.inputLost=true
    for(const p of s.peers.values())if(p.sender)queue(p,()=>p.sender.replaceTrack(null))
    syncMic(s)
    if(dlg.open&&$('#audioForm'))$('#audioNote').textContent='麦克风已断开。请重新选择设备，保存后手动开麦。'
  }
  for(const p of s.peers.values())if(p.sender)queue(p,async()=>{await p.sender.replaceTrack(track);await applyVoiceRate(s,p)})
  old?.stop()
}
function stopMeter(s){
  clearInterval(s.sampleTimer)
  s.sampleTimer=null
  s.probe?.stop()
  s.context?.close().catch(()=>{})
  s.probe=null;s.context=null;s.activeVoice=false;s.holdUntil=0
}
// Sampling costs CPU all the time, so it only runs for voice activation and the open settings panel
function meterNeeded(s){
  return s===current&&!!s.probe?.enabled&&(sound.gate&&!sound.ptt||dlg.open&&!s.testing&&!!$('#micMeter'))
}
function updateMeter(s){
  if(!s.probe)return
  const ctx=s.context
  if(meterNeeded(s)){
    if(!s.sampleTimer){
      // The analyser still holds sound from before the pause; wait until it is replaced
      s.meterFrom=ctx.currentTime+.06
      s.sampleTimer=setInterval(s.sample,40)
    }
    if(ctx.state!=='running')ctx.resume().catch(()=>{})
    return
  }
  clearInterval(s.sampleTimer)
  s.sampleTimer=null
  ctx.suspend().catch(()=>{})
  if(dlg.open&&!s.testing&&!s.probe.enabled&&$('#micMeter')){
    $('#micMeter').value=-90
    $('#micReading').textContent='麦克风已关闭'
  }
}
dlg.addEventListener('close',()=>{if(current)updateMeter(current)})
function startMeter(s){
  try{
    const ctx=s.context=new AudioContext()
    const probe=s.probe=s.track.clone()
    const analyser=ctx.createAnalyser()
    analyser.fftSize=2048
    ctx.createMediaStreamSource(new MediaStream([probe])).connect(analyser)
    const buffer=new Float32Array(analyser.fftSize)
    s.sample=()=>{
      if(!meterNeeded(s))return updateMeter(s)
      if(ctx.currentTime<s.meterFrom)return
      analyser.getFloatTimeDomainData(buffer)
      let sum=0
      for(const sample of buffer)sum+=sample*sample
      const db=Math.max(-90,10*Math.log10(sum/buffer.length))
      const meter=$('#micMeter')
      if(meter&&dlg.open&&!s.testing){
        meter.value=db
        $('#micReading').textContent=Math.round(db)+' dBFS'
      }
      if(!sound.gate||sound.ptt)return
      const now=performance.now()
      if(db>=sound.threshold)s.holdUntil=now+360
      const active=now<s.holdUntil
      if(active!==s.activeVoice){
        s.activeVoice=active
        s.track.enabled=transmitting(s)
        document.getElementById('member-'+s.id)?.classList.toggle('talk',s.track.enabled)
      }
    }
    updateMeter(s)
  }catch{stopMeter(s)}
}
function deviceHint(form){
  const missing=[form.input,form.output].filter(el=>el.selectedOptions[0]?.dataset.missing)
  const status=form.querySelector('#deviceHint')
  status.textContent=missing.length?missing.map(el=>el===form.input?'麦克风':'扬声器').join('、')+'暂不可用，请检查授权、重新连接或选择系统默认。':''
  return !missing.length
}
async function refreshAudioDevices(form){
  const seq=form.deviceSeq=(form.deviceSeq||0)+1
  const devices=await navigator.mediaDevices.enumerateDevices()
  if(!form.isConnected||!dlg.open||form.deviceSeq!==seq)return
  for(const select of [form.input,form.output]){
    if(select.disabled)continue
    const wanted=select.value
    const kind=select===form.input?'audioinput':'audiooutput'
    select.length=1
    for(const d of devices){
      if(d.kind!==kind||!d.deviceId||d.deviceId==='default')continue
      select.add(new Option(d.label||'设备 '+select.length,d.deviceId))
    }
    select.value=wanted
    if(wanted&&!select.value){
      const missing=new Option('所选设备不可用',wanted,false,true)
      missing.dataset.missing='1'
      select.add(missing)
    }
  }
  deviceHint(form)
}
function syncMic(s){
  if(s.silenced||s.testing)s.muted=true
  if(s.muted||s.deaf)s.holding=false
  s.activeVoice=false;s.holdUntil=0
  if(s.probe)s.probe.enabled=!s.muted&&!s.deaf&&!sound.ptt
  updateMeter(s)
  if(s.track)s.track.enabled=transmitting(s)
  send(s,{type:'mute',muted:s.muted||s.deaf||sound.ptt&&!s.holding})
  render()
  if(sound.gate&&s.track&&!s.probe)notice(s,'无法检测电平，请关闭语音激活后重新开麦。')
}
async function mic(){
  const s=current
  if(s.testing)return notice(s,'请先结束麦克风测试')
  if(s.silenced)return notice(s,'已被频道禁言，无法开麦')
  if(s.busy)return
  if(!navigator.mediaDevices?.getUserMedia)return notice(s,'请使用 HTTPS 或本机 localhost 地址打开麦克风')
  if(!s.track){
    s.busy=true
    notice(s,'请允许浏览器使用麦克风')
    try{
      const track=await getMic(sound)
      if(current!==s||s.recovering||s.silenced){track.stop();return}
      installMic(s,track)
      notice(s,'')
    }catch(e){
      if(current!==s)return
      if(e.name==='NotFoundError'||e.name==='OverconstrainedError'){s.inputLost=true;render()}
      return notice(s,e.name==='NotAllowedError'?'麦克风权限未开启，请检查系统和站点权限。':'无法打开麦克风，请检查设备。仍可收听和聊天。')
    }
    finally{s.busy=false}
  }
  s.muted=s.deaf?false:!s.muted
  if(s.deaf)setDeaf(false)
  else syncMic(s)
}
function setDeaf(value){
  const s=current
  s.deaf=value
  for(const p of s.peers.values()){
    p.audio.muted=value||!!p.user.silenced||!!p.localMuted
    if(p.mediaTrack)p.mediaTrack.enabled=!value&&!p.user.silenced
  }
  s.updateShareAudio?.()
  if(s.musicListening)playChannelMusic(s)
  syncMic(s)
}
