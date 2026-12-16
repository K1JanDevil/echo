// Voice settings, push-to-talk, microphone, meters and network quality
const soundDefaults={bitrate:'auto',input:'',output:'',noiseSuppression:true,echoCancellation:true,autoGainControl:true,ptt:false,gate:false,threshold:-45}
let sound={...soundDefaults}
try{
  const saved=JSON.parse(localStorage.getItem('echo.audio'))
  for(const key in sound)if(typeof saved?.[key]===typeof sound[key])sound[key]=saved[key]
}catch{}
if(!['auto','24000','48000','96000'].includes(sound.bitrate))sound.bitrate='auto'
async function applyVoiceRate(s,p){
  if(current!==s||!p.sender||p.pc.signalingState!=='stable')return
  try{
    const params=p.sender.getParameters()
    if(!params.encodings?.length)return
    const limit=sound.bitrate==='auto'?undefined:Number(sound.bitrate)
    if(params.encodings.every(v=>v.maxBitrate===limit))return
    for(const encoding of params.encodings){
      if(limit===undefined)delete encoding.maxBitrate
      else encoding.maxBitrate=limit
    }
    await p.sender.setParameters(params)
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

async function getMic(options){
  const {input,echoCancellation,noiseSuppression,autoGainControl}=options
  const stream=await navigator.mediaDevices.getUserMedia({audio:{
    echoCancellation,noiseSuppression,autoGainControl,...(input?{deviceId:{exact:input}}:{})
  }})
  const [track]=stream.getAudioTracks()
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
  s.probe?.stop()
  s.context?.close().catch(()=>{})
  s.probe=null;s.context=null;s.activeVoice=false;s.holdUntil=0
}
function startMeter(s){
  try{
    const ctx=s.context=new AudioContext()
    const probe=s.probe=s.track.clone()
    const analyser=ctx.createAnalyser()
    analyser.fftSize=2048
    ctx.createMediaStreamSource(new MediaStream([probe])).connect(analyser)
    const buffer=new Float32Array(analyser.fftSize)
    s.sampleTimer=setInterval(()=>{
      if(s!==current)return
      analyser.getFloatTimeDomainData(buffer)
      let sum=0
      for(const sample of buffer)sum+=sample*sample
      const db=probe.enabled?Math.max(-90,10*Math.log10(sum/buffer.length)):-90
      const meter=$('#micMeter')
      if(meter&&dlg.open&&!s.testing){
        meter.value=db
        $('#micReading').textContent=probe.enabled?Math.round(db)+' dBFS':'麦克风已关闭'
      }
      if(!sound.gate||sound.ptt||!probe.enabled)return
      const now=performance.now()
      if(db>=sound.threshold)s.holdUntil=now+360
      const active=now<s.holdUntil
      if(active!==s.activeVoice){
        s.activeVoice=active
        s.track.enabled=transmitting(s)
        document.getElementById('member-'+s.id)?.classList.toggle('talk',s.track.enabled)
      }
    },40)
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
// Two short PCM tones, one per stereo channel, routed through the selected output.
function stereoSample(){
  const rate=24000,frames=rate*2
  const bytes=new ArrayBuffer(44+frames*4),view=new DataView(bytes)
  function tag(offset,text){for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i))}
  tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data')
  for(const [offset,value] of [[4,bytes.byteLength-8],[16,16],[24,rate],[28,rate*4],[40,frames*4]])view.setUint32(offset,value,true)
  for(const [offset,value] of [[20,1],[22,2],[32,4],[34,16]])view.setUint16(offset,value,true)
  for(let channel=0;channel<2;channel++){
    const hz=channel?660:440
    for(let i=0;i<rate*.75;i++){
      const t=i/rate,fade=Math.min(1,t*40,(.75-t)*12)
      view.setInt16(44+(channel*rate+i)*4+channel*2,Math.round(3600*fade*Math.sin(2*Math.PI*hz*t)),true)
    }
  }
  return new Blob([bytes],{type:'audio/wav'})
}
function setupMicTest(form,s,read){
  const record=$('#recordMic'),play=$('#playMic'),info=$('#trialInfo')
  const meter=$('#micMeter'),reading=$('#micReading')
  const player=new Audio(),speaker=$('#testSpeaker'),speakerInfo=$('#speakerInfo')
  let trial=null,url='',playing=false,tone='',playSeq=0
  const visible=()=>form.isConnected&&dlg.open&&current===s&&!document.hidden
  function muteCall(){
    if(!s)return true
    if(s.busy||s.screenAudio){
      info.textContent=s.screenAudio?'请先停止共享声音，避免测试音频传给其他人。':'请先完成麦克风切换。'
      return false
    }
    s.testing=true
    s.muted=true
    syncMic(s)
    return true
  }
  function release(t){
    clearInterval(t.timer)
    clearTimeout(t.timeout)
    t.track?.stop()
    t.ctx?.close().catch(()=>{})
    if(t.recorder?.state==='recording')t.recorder.stop()
  }
  function reset(){
    if(trial)release(trial)
    trial=null
    playing=false
    playSeq++
    player.pause()
    if(tone){
      player.removeAttribute('src')
      URL.revokeObjectURL(tone)
      tone=''
      speaker.textContent='试听扬声器'
      speakerInfo.textContent=''
    }
    speaker.disabled=false
    if(s)s.testing=false
    meter.value=-90
    reading.textContent='未在测试'
    record.textContent='录音测试 · 5 秒'
    play.textContent='回放'
    play.disabled=!url
  }
  function discard(){
    reset()
    player.removeAttribute('src')
    if(url)URL.revokeObjectURL(url)
    url=''
    play.disabled=true
  }
  function finish(t){
    if(trial!==t||t.finished)return
    t.finished=true
    record.disabled=true
    release(t)
    info.textContent='正在准备回放…'
  }
  function fail(t){
    if(trial!==t)return
    discard()
    record.disabled=false
    info.textContent='录音失败，请检查麦克风权限和所选输入设备。'
  }
  record.disabled=!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder
  if(record.disabled)info.textContent='当前环境不支持录音测试。'
  record.onclick=async()=>{
    if(trial){
      if(trial.recorder)finish(trial)
      else{discard();info.textContent='已取消测试。'}
      return
    }
    if(!visible())return
    reset()
    if(!muteCall())return
    speaker.disabled=true
    const t=trial={peak:-90}
    record.textContent='取消测试'
    play.disabled=true
    info.textContent='正在打开麦克风…'
    try{
      const options=read()
      const track=await getMic(options)
      if(t!==trial||!visible()){track.stop();if(t===trial)discard();return}
      t.track=track
      track.enabled=true
      const stream=new MediaStream([track]),parts=[]
      const ctx=t.ctx=new AudioContext()
      const analyser=ctx.createAnalyser()
      ctx.createMediaStreamSource(stream).connect(analyser)
      const samples=new Float32Array(analyser.fftSize)
      const recorder=t.recorder=new MediaRecorder(stream)
      recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
      recorder.onerror=()=>fail(t)
      track.onended=()=>fail(t)
      recorder.onstop=()=>{
        if(trial!==t)return
        if(!parts.length)return fail(t)
        discard()
        record.disabled=false
        if(!visible())return
        url=URL.createObjectURL(new Blob(parts,{type:recorder.mimeType||parts[0].type}))
        play.disabled=false
        const level=t.peak<-55?'声音偏小，请靠近麦克风。':t.peak>-5?'输入偏响，请调低输入增益。':'可以回放检查音质。'
        info.textContent='最高电平 '+Math.round(t.peak)+' dBFS · '+level
      }
      recorder.start()
      record.textContent='停止录音'
      info.textContent='请正常说话，5 秒后自动停止。'
      const started=performance.now()
      t.timer=setInterval(()=>{
        analyser.getFloatTimeDomainData(samples)
        let sum=0
        for(const v of samples)sum+=v*v
        const db=Math.max(-90,10*Math.log10(sum/samples.length))
        t.peak=Math.max(t.peak,db)
        meter.value=db
        reading.textContent=Math.round(db)+' dBFS · '+Math.max(0,5-Math.floor((performance.now()-started)/1000))+' 秒'
      },60)
      t.timeout=setTimeout(()=>finish(t),5000)
      refreshAudioDevices(form).then(()=>{
        if(form.input.length>1&&form.isConnected)form.querySelector('#audioNote').textContent=''
      }).catch(()=>{})
    }catch{fail(t)}
  }
  async function listen(test){
    if(playing){
      const same=test===!!tone
      reset()
      if(same)return
    }
    if(trial||!visible()||(!test&&!url)||form.output.selectedOptions[0]?.dataset.missing||!muteCall())return
    const seq=++playSeq
    playing=true
    if(test){
      tone=URL.createObjectURL(stereoSample())
      speaker.textContent='停止试听'
      speakerInfo.textContent='左声道'
    }else play.textContent='停止回放'
    try{
      if(player.setSinkId)await player.setSinkId(form.output.value)
      if(seq!==playSeq||!visible())return
      player.src=test?tone:url
      await player.play()
    }catch{
      if(seq===playSeq){reset();info.textContent='播放失败，请检查输出设备。'}
    }
  }
  player.ontimeupdate=()=>{
    if(tone)speakerInfo.textContent=player.currentTime<1?'左声道':'右声道'
  }
  player.onended=()=>{if(player.ended)reset()}
  play.onclick=()=>listen(false)
  speaker.onclick=()=>listen(true)
  form.output.onchange=()=>{if(playing)reset();deviceHint(form)}
  form.input.onchange=()=>deviceHint(form)
  const refresh=async()=>{
    try{
      await refreshAudioDevices(form)
      if(playing&&form.output.selectedOptions[0]?.dataset.missing)reset()
    }catch{form.querySelector('#deviceHint').textContent='无法刷新设备，请检查权限。'}
  }
  form.querySelector('#refreshDevices').onclick=refresh
  navigator.mediaDevices?.addEventListener('devicechange',refresh)
  speaker.disabled=false
  function dispose(){
    discard()
    observer.disconnect()
    navigator.mediaDevices?.removeEventListener('devicechange',refresh)
    window.removeEventListener('pagehide',dispose)
    document.removeEventListener('visibilitychange',hidden)
  }
  function hidden(){
    if(document.hidden&&(trial||playing)){
      discard()
      record.disabled=false
      info.textContent='切换到后台，已停止测试。'
    }
  }
  const observer=new MutationObserver(()=>{if(!form.isConnected||!dlg.open)dispose()})
  observer.observe(dlg,{attributes:true,attributeFilter:['open'],childList:true,subtree:true})
  window.addEventListener('pagehide',dispose)
  document.addEventListener('visibilitychange',hidden)
  return discard
}
async function audioSettings(){
  const s=current
  if(s?.busy)return notice(s,'请先完成麦克风授权')
  if(s&&!s.key)return
  releaseTalk()
  main.classList.remove('open')
  dlg.querySelector('h3').textContent='语音设置'
  $('#panel').innerHTML=`<form id="audioForm">
    <label>麦克风<select name="input"><option value="">系统默认输入</option></select></label>
    <label>扬声器<select name="output"><option value="">系统默认输出</option></select></label>
    <div class="line deviceActions"><button type="button" id="testSpeaker" disabled>试听扬声器</button><button type="button" id="refreshDevices">刷新设备</button></div>
    <small class="deviceText">先左后右 · 通话中试听会静音，结束后需手动开麦。<strong id="speakerInfo" role="status"></strong></small>
    <small id="deviceHint" role="status"></small>
    <label>输入电平<small id="micReading">请先开启麦克风</small></label>
    <meter id="micMeter" aria-label="麦克风电平" min="-90" max="0" value="-90"></meter>
    <div class="micTrial">
      <div class="line"><button type="button" id="recordMic" disabled>录音测试 · 5 秒</button><button type="button" id="playMic" disabled>回放</button></div>
      <small id="trialInfo" role="status">录音仅在本机回放。测试时通话会静音，结束后需手动开麦。</small>
    </div>
    <label>语音码率上限<select name="bitrate">
      <option value="auto">自动</option><option value="24000">省流量 · 24 kbps</option>
      <option value="48000">标准 · 48 kbps</option><option value="96000">高音质 · 96 kbps</option></select></label>
    <small>上限按每位接收者计算，实际码率随网络变化。屏幕共享音频单独传输。</small>
    <label>语音激活<input type="checkbox" name="gate"></label>
    <label>启动阈值<output id="thresholdValue"></output></label>
    <input type="range" name="threshold" aria-label="启动阈值" min="-65" max="-15" step="1">
    <small>阈值越低越灵敏。低于阈值约 0.36 秒后停止发送声音。</small>
    <fieldset><legend>音频处理</legend>
    <div class="line presets"><button type="button" data-preset="voice">日常通话</button><button type="button" data-preset="headset">耳机</button><button type="button" data-preset="raw">原声</button></div>
    <label>背景降噪<input type="checkbox" name="noiseSuppression"></label>
    <label>回声消除<input type="checkbox" name="echoCancellation"></label>
    <label>自动增益<input type="checkbox" name="autoGainControl"></label></fieldset>
    <label>按住 ${prefs.pttKey} 说话<input type="checkbox" name="ptt"></label>
    <small>仅在当前网页获得焦点且麦克风已开启时有效。松键或切换窗口会静音。</small>
    <p id="audioNote" class="muted" role="status"></p>
    <button class="primary" disabled>保存设置</button>
  </form>`
  const form=$('#audioForm'),note=$('#audioNote'),save=form.querySelector('.primary')
  if(!dlg.open)dlg.showModal()
  form.bitrate.value=sound.bitrate
  const supports=navigator.mediaDevices?.getSupportedConstraints?.()||{}
  for(const box of form.querySelectorAll('input[type=checkbox]')){
    box.checked=sound[box.name]
    box.disabled=!['ptt','gate'].includes(box.name)&&!supports[box.name]
    if(box.disabled)box.checked=false
  }
  const processing=['noiseSuppression','echoCancellation','autoGainControl']
  const presets={voice:[true,true,true],headset:[true,false,true],raw:[false,false,false]}
  for(const btn of form.querySelectorAll('[data-preset]'))btn.onclick=()=>{
    processing.forEach((key,i)=>{if(!form[key].disabled)form[key].checked=presets[btn.dataset.preset][i]})
    note.textContent=btn.dataset.preset==='voice'?'已选择日常通话，保存后生效。':'回声消除已关闭，建议佩戴耳机。'
  }
  form.threshold.value=sound.threshold
  form.threshold.oninput=()=>$('#thresholdValue').textContent=form.threshold.value+' dBFS'
  form.threshold.oninput()
  form.gate.onchange=()=>{if(form.gate.checked)form.ptt.checked=false}
  form.ptt.onchange=()=>{if(form.ptt.checked)form.gate.checked=false}
  form.output.disabled=typeof HTMLMediaElement.prototype.setSinkId!=='function'
  try{
    for(const select of [form.input,form.output]){
      const saved=sound[select.name]
      if(saved&&!select.disabled){
        const option=new Option('已保存的设备',saved,false,true)
        option.dataset.missing='1'
        select.add(option)
      }
    }
    await refreshAudioDevices(form)
    if(form.input.length===1)note.textContent='请先开启麦克风授权，再查看完整设备列表。'
    if(form.output.disabled)note.textContent+=' 当前浏览器使用系统默认扬声器。'
  }catch{note.textContent='无法读取音频设备，请检查浏览器权限。'}
  if(!form.isConnected||!dlg.open||s!==current)return
  const read=()=>Object.fromEntries(Object.keys(soundDefaults).map(key=>[key,typeof soundDefaults[key]==='boolean'?form[key].checked:form[key].value]))
  const cleanup=setupMicTest(form,s,read)
  save.disabled=false
  form.onsubmit=async event=>{
    event.preventDefault()
    if(s!==current||s?.busy||save.disabled||!deviceHint(form))return
    cleanup()
    const next=read()
    next.threshold=Number(next.threshold)
    if(next.ptt)next.gate=false
    const changeSource=['input',...processing].some(k=>sound[k]!==next[k])
    if(!s){
      sound=next
      try{localStorage.setItem('echo.audio',JSON.stringify(sound))}catch{}
      dlg.close()
      return
    }
    save.disabled=true;s.busy=true
    let replacement
    const previous=sound
    const outputs=[...s.peers.values()].map(p=>p.audio)
    const viewer=$('.viewer video')
    if(viewer?.setSinkId)outputs.push(viewer)
    try{
      if(s.track&&changeSource)replacement=await getMic(next)
      if(s!==current||s.recovering||!dlg.open||!form.isConnected)return
      if(previous.output!==next.output){
        for(const output of outputs)await output.setSinkId(next.output)
      }
      if(s!==current||s.recovering||!dlg.open||!form.isConnected)throw Error()
      sound=next
      if(replacement){installMic(s,replacement);replacement=null}
      else if(previous.bitrate!==next.bitrate)for(const p of s.peers.values())queue(p,()=>applyVoiceRate(s,p))
      if(previous.ptt&&!next.ptt||previous.gate&&!next.gate)s.muted=true
      syncMic(s)
      try{localStorage.setItem('echo.audio',JSON.stringify(sound))}catch{}
      dlg.close()
      notice(s,next.ptt?'按键说话已启用，打开麦克风后按住 '+prefs.pttKey+' 发言':'')
    }catch{
      if(next.output!==previous.output)for(const output of outputs)output.setSinkId?.(previous.output).catch(()=>{})
      note.textContent='无法使用所选设备，请改用系统默认设备或检查权限。'
    }finally{
      replacement?.stop()
      s.busy=false;save.disabled=false
    }
  }
}

function syncMic(s){
  if(s.silenced||s.testing)s.muted=true
  if(s.muted||s.deaf)s.holding=false
  s.activeVoice=false;s.holdUntil=0
  if(s.probe)s.probe.enabled=!s.muted&&!s.deaf&&!sound.ptt
  if(s.probe?.enabled&&s.context.state==='suspended')s.context.resume().catch(()=>{})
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
  syncMic(s)
}
async function levels(s){
  if(s!==current||s.measuring)return
  s.measuring=true
  let local=false
  try{
    await Promise.allSettled([...s.peers.values()].map(async p=>{
      const stats=await p.pc.getStats()
      if(s!==current)return
      let speaking=false
      for(const entry of stats.values()){
          if(entry.trackIdentifier&&(entry.trackIdentifier===p.mediaTrack?.id||entry.trackIdentifier===s.screenAudio?.id))continue
        if(entry.type==='transport'){
          const rtt=stats.get(entry.selectedCandidatePairId)?.currentRoundTripTime
          if(Number.isFinite(rtt))p.rtt=Math.round(rtt*1000)
        }
        if(entry.type==='inbound-rtp'&&entry.kind==='audio'){
          const lost=Math.max(0,entry.packetsLost)
          if(entry.packetsReceived+lost>0)p.loss=(100*lost/(entry.packetsReceived+lost)).toFixed(1)
        }
        if(entry.kind==='audio'&&entry.audioLevel>0.016){
          if(entry.type==='inbound-rtp')speaking=true
          if(entry.type==='media-source')local=true
        }
      }
      document.getElementById('member-'+p.user.id)?.classList.toggle('talk',speaking&&!p.user.muted&&!s.deaf)
    }))
    if(s===current&&dlg.open&&$('#netStats'))networkRows(s)
    if(s===current&&dlg.open){updateCallBar(s);readChannel(s)}
    if(s===current)document.getElementById('member-'+s.id)?.classList.toggle('talk',(local||sound.gate)&&transmitting(s))
  }finally{s.measuring=false}
}
function networkRows(s){
  $('#netStats').innerHTML=[...s.peers.values()].map(p=>
    '<div class="quality"><b>'+esc(peerName(s,p.user))+'</b><span>'+(p.rtt==null?'—':p.rtt+' ms')+'</span><span>'+(p.loss==null?'—':p.loss+'%')+'</span></div>'
  ).join('')||'<p>等待其他成员加入…</p>'
}
function networkInfo(){
  dlg.querySelector('h3').textContent='通话质量'
  $('#panel').innerHTML='<div class="quality"><small>成员</small><small>往返延迟</small><small>音频丢包</small></div><div id="netStats"></div><p class="muted">丢包率按本次接收的音频包累计计算。横线表示暂时没有数据。</p>'
  networkRows(current)
  dlg.showModal()
}
