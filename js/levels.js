// Speaking detection and the call quality panel
function sameStats(now,previous){
  return now&&previous&&now.id===previous.id&&now.timestamp>previous.timestamp
}
function screenStats(entry,previous,frameKey){
  if(!entry)return null
  const seconds=sameStats(entry,previous)?(entry.timestamp-previous.timestamp)/1000:0
  const byteKey=frameKey==='framesSent'?'bytesSent':'bytesReceived'
  const bitrate=seconds?Math.max(0,entry[byteKey]-previous[byteKey])*8/seconds:0
  const fps=seconds&&Number.isFinite(entry[frameKey])&&Number.isFinite(previous[frameKey])?
    Math.max(0,entry[frameKey]-previous[frameKey])/seconds:entry.framesPerSecond
  return {width:entry.frameWidth,height:entry.frameHeight,bitrate,fps}
}
function adaptVoiceBuffer(p,jitter,loss){
  const receiver=p.voiceReceiver
  if(!receiver||!('jitterBufferTarget' in receiver))return
  const unstable=jitter>=25||loss>=.045
  const stable=jitter<13&&loss<.02
  p.voiceBad=unstable?(p.voiceBad||0)+1:0
  p.voiceGood=stable?(p.voiceGood||0)+1:0
  try{
    const target=jitter>=40||loss>=.10?120:80
    if(p.voiceBad>=2&&(receiver.jitterBufferTarget??0)<target)receiver.jitterBufferTarget=target
    if(p.voiceGood>=4&&receiver.jitterBufferTarget!==null)receiver.jitterBufferTarget=null
  }catch{/* The browser can retain its own audio buffering. */}
}
function measureQuality(s,p,stats,now){
  const previous=p.qualitySample
  const sample=p.qualitySample={at:now}
  let pair
  for(const entry of stats.values()){
    if(entry.type==='transport')pair=stats.get(entry.selectedCandidatePairId)||pair
    if(entry.type==='inbound-rtp'&&entry.kind==='audio'&&
      (entry.trackIdentifier?entry.trackIdentifier===p.voiceReceiver?.track.id:p.voiceMid!=null&&entry.mid===p.voiceMid)){
      sample.voice=entry
    }
    if(entry.type==='inbound-rtp'&&entry.kind==='video')sample.inbound=entry
    if(entry.type==='outbound-rtp'&&entry.kind==='video')sample.outbound=entry
    if(entry.type==='outbound-rtp'&&entry.kind==='audio'&&s.track?.enabled&&
      stats.get(entry.mediaSourceId)?.trackIdentifier===s.track.id){
      sample.remoteVoice=stats.get(entry.remoteId)
    }
  }
  const rtt=pair?.currentRoundTripTime
  p.rtt=sample.rtt=Number.isFinite(rtt)?Math.round(rtt*1000):null
  const voice=sample.voice
  p.jitter=Number.isFinite(voice?.jitter)?voice.jitter*1000:null
  if(sameStats(voice,previous?.voice)){
    const received=voice.packetsReceived-previous.voice.packetsReceived
    const lost=Math.max(0,voice.packetsLost-previous.voice.packetsLost)
    if(received>=0&&received+lost>0){
      const loss=lost/(received+lost)
      p.loss=(100*loss).toFixed(1)
      if(p.jitter!=null)adaptVoiceBuffer(p,p.jitter,loss)
    }
  }
  const watching=s.watching===p.user.id
  p.incomingScreen=watching?screenStats(sample.inbound,previous?.inbound,'framesDecoded'):null
  const sending=s.screen&&p.subscribed&&p.videoSender?.track===s.screen
  p.outgoingScreen=sending?screenStats(sample.outbound,previous?.outbound,'framesSent'):null
  if(!sending)return
  const report=sample.remoteVoice
  const voiceLoss=sameStats(report,previous?.remoteVoice)?report.fractionLost:undefined
  adaptScreenQuality(s,p,{
    capacity:pair?.availableOutgoingBitrate,
    voiceLoss,
    latencySpike:p.rtt!=null&&previous?.rtt!=null&&p.rtt-previous.rtt>=150,
    limited:sample.outbound?.qualityLimitationReason==='bandwidth',
    bitrate:p.outgoingScreen?.bitrate
  })
  queueScreenQuality(s,p)
}
// Reads the level carried by the voice packets themselves, far cheaper than a full getStats().
// Returns undefined when the browser does not expose it.
function hearing(p,now){
  const receiver=p.voiceReceiver
  if(!receiver)return false
  if(!receiver.getSynchronizationSources)return undefined
  const [source]=receiver.getSynchronizationSources()
  if(source&&source.audioLevel===undefined)return undefined
  // An unchanged timestamp means no new packet arrived
  if(source&&source.rtpTimestamp!==p.voiceStamp&&source.audioLevel>0.005)p.voiceUntil=now+600
  p.voiceStamp=source?.rtpTimestamp
  return now<p.voiceUntil
}
// One packet covers about 20 ms, so short sounds are missed unless packets are sampled often
function listenIn(s){
  if(s!==current)return
  const now=performance.now()
  for(const p of s.peers.values())p.speaking=p.user.muted?false:hearing(p,now)
  s.beat=((s.beat||0)+1)%4
  if(!s.beat)levels(s)
}
async function levels(s){
  if(s!==current||s.measuring)return
  s.measuring=true
  let local=false
  try{
    const peers=[...s.peers.values()]
    // One connection is enough to read the level of our own microphone
    const own=transmitting(s)&&!sound.gate?peers.find(p=>p.pc.connectionState==='connected'):null
    await Promise.allSettled(peers.map(async p=>{
      const at=performance.now()
      let speaking=p.speaking
      const sharing=s.screen&&p.subscribed
      const card=()=>document.getElementById('member-'+p.user.id)?.classList.toggle('talk',!!speaking&&!p.user.muted&&!s.deaf)
      if(speaking!==undefined&&p!==own&&!sharing&&p.qualitySample&&at-p.qualitySample.at<900)return card()
      const stats=await p.pc.getStats()
      if(s!==current||s.peers.get(p.user.id)!==p)return
      const now=performance.now()
      detectScreenCongestion(s,p,stats,now)
      if(!p.qualitySample||now-p.qualitySample.at>=900)measureQuality(s,p,stats,now)
      const direct=speaking!==undefined
      for(const entry of stats.values()){
        if(entry.trackIdentifier&&(entry.trackIdentifier===p.mediaTrack?.id||entry.trackIdentifier===s.screenAudio?.id))continue
        if(entry.kind==='audio'&&entry.audioLevel>0.016){
          if(entry.type==='inbound-rtp'&&!direct)speaking=true
          if(entry.type==='media-source')local=true
        }
      }
      card()
    }))
    if(s===current)s.updateShareQuality?.()
    if(s===current&&dlg.open&&$('#netStats'))networkRows(s)
    if(s===current&&dlg.open){updateCallBar(s);readChannel(s)}
    if(s===current)document.getElementById('member-'+s.id)?.classList.toggle('talk',(local||sound.gate)&&transmitting(s))
  }finally{s.measuring=false}
}
function qualityVideo(label,stats){
  if(!stats?.width||!stats.height)return ''
  const detail=[`${stats.width} × ${stats.height}`]
  if(Number.isFinite(stats.fps))detail.push(Math.round(stats.fps)+' fps')
  if(stats.bitrate>0)detail.push(Math.round(stats.bitrate/1000)+' kbps')
  return label+' '+detail.join(' · ')
}
function networkRows(s){
  const box=$('#netStats')
  const html=[...s.peers.values()].map(p=>{
    const detail=[
      p.voiceReceiver?.jitterBufferTarget?'语音缓冲目标 '+p.voiceReceiver.jitterBufferTarget+' ms':'',
      qualityVideo('发送共享',p.outgoingScreen),
      qualityVideo('接收共享',p.incomingScreen),
      s.screen&&p.subscribed&&p.shareLevel?'共享已降档':''
    ].filter(Boolean).join(' · ')
    return `<div class="quality"><b>${esc(peerName(s,p.user))}</b><span>${p.rtt==null?'—':p.rtt+' ms'}</span>
      <span>${p.loss==null?'—':p.loss+'%'}</span><span>${p.jitter==null?'—':Math.round(p.jitter)+' ms'}</span>
      ${detail?'<small class="qualityMedia">'+detail+'</small>':''}</div>`
  }).join('')||'<p>等待其他成员加入…</p>'
  if(box.rendered!==html)box.innerHTML=box.rendered=html
}
function networkInfo(){
  dlg.querySelector('h3').textContent='通话质量'
  $('#panel').innerHTML='<div class="quality"><small>成员</small><small>往返延迟</small><small>近期丢包</small><small>语音抖动</small></div><div id="netStats"></div><p class="muted">丢包率按最近一次有语音包的采样计算。横线表示暂时没有数据。</p>'
  networkRows(current)
  dlg.showModal()
}
