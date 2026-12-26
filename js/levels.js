// Speaking detection and the call quality panel
const qualityHistoryMs=30000
const qualityCaptureMs=120000
const qualityModes={motion:'动态流畅',detail:'文字清晰'}
function sameStats(now,previous){
  return now&&previous&&now.id===previous.id&&now.timestamp>previous.timestamp
}
function qualityDelta(entry,previous,key){
  const now=entry?.[key],then=previous?.[key]
  return Number.isFinite(now)&&Number.isFinite(then)&&now>=then?now-then:null
}
function screenStats(entry,previous,frameKey){
  if(!entry)return null
  const seconds=sameStats(entry,previous)?(entry.timestamp-previous.timestamp)/1000:0
  const byteKey=frameKey==='framesSent'?'bytesSent':'bytesReceived'
  const bitrate=seconds?Math.max(0,entry[byteKey]-previous[byteKey])*8/seconds:0
  const frames=seconds?qualityDelta(entry,previous,frameKey):null
  const fps=frames==null?entry.framesPerSecond:frames/seconds
  return {width:entry.frameWidth,height:entry.frameHeight,bitrate,fps,frames,
    seconds:frames==null?null:seconds,
    freezes:seconds?qualityDelta(entry,previous,'freezeCount'):null,
    freezeSeconds:seconds?qualityDelta(entry,previous,'totalFreezesDuration'):null}
}
function rememberQuality(s,p,sample,previous){
  const voice=sample.voice
  const elapsed=previous?sample.at-previous.at:Infinity
  const raw=sameStats(voice,previous?.voice)&&elapsed<=4000
  const lastVoice=raw?previous.voice:null
  const received=qualityDelta(voice,lastVoice,'packetsReceived')
  const lost=received==null?null:Math.max(0,voice.packetsLost-lastVoice.packetsLost)
  const row={at:sample.at,rtt:p.rtt,jitter:p.jitter,received,lost,
    totalSamples:qualityDelta(voice,lastVoice,'totalSamplesReceived'),
    concealed:qualityDelta(voice,lastVoice,'concealedSamples'),
    incoming:p.incomingScreen,outgoing:p.outgoingScreen}
  const history=p.qualityHistory??=[]
  history.push(row)
  while(history[0].at<sample.at-qualityHistoryMs)history.shift()
  const run=s.qualityCapture
  if(!run||previous?.at==null||previous.at<run.started||sample.at>run.deadline||
    (run.peerId&&run.peerId!==p.user.id))return
  if(!run.rows.has(p.user.id))run.rows.set(p.user.id,[])
  run.rows.get(p.user.id).push(row)
}
function adaptVoiceBuffer(p,jitter,loss){
  const receiver=p.voiceReceiver
  if(!receiver||!('jitterBufferTarget' in receiver))return
  const unstable=jitter>=25||loss>=.045
  const stable=jitter<13&&loss<.02
  p.voiceBad=unstable?(p.voiceBad||0)+1:0
  p.voiceGood=stable?(p.voiceGood||0)+1:0
  p.voiceModerate=jitter<32&&loss<.075?(p.voiceModerate||0)+1:0
  try{
    const target=jitter>=40||loss>=.10?120:80
    if(p.voiceBad>=2&&(receiver.jitterBufferTarget??0)<target)receiver.jitterBufferTarget=target
    if(p.voiceGood>=4&&receiver.jitterBufferTarget!==null)receiver.jitterBufferTarget=null
    else if(p.voiceModerate>=4&&receiver.jitterBufferTarget>80)receiver.jitterBufferTarget=80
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
  sample.watching=s.watching===p.user.id
  sample.sending=!!s.screen&&p.subscribed&&p.videoSender?.track===s.screen
  const recent=previous&&now-previous.at<=4000?previous:null
  p.incomingScreen=sample.watching?screenStats(sample.inbound,recent?.watching?recent.inbound:null,'framesDecoded'):null
  p.outgoingScreen=sample.sending?screenStats(sample.outbound,recent?.sending?recent.outbound:null,'framesSent'):null
  if(sample.watching)adaptSharePlayout(p,sample.inbound,recent?.watching?recent.inbound:null)
  for(const [media,entry] of [[p.incomingScreen,sample.inbound],[p.outgoingScreen,sample.outbound]]){
    if(media)media.codec=stats.get(entry?.codecId)?.mimeType?.split('/')[1]
  }
  checkScreenCodec(s,p,{...sample,previous:recent?.watching?recent.inbound:null})
  rememberQuality(s,p,sample,previous)
  const report=sample.remoteVoice
  const voiceLoss=sameStats(report,previous?.remoteVoice)?report.fractionLost:undefined
  if(sample.remoteVoice)adaptVoiceRate(s,p,{loss:voiceLoss,capacity:pair?.availableOutgoingBitrate})
  if(!sample.sending)return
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
    const sending=transmitting(s)
    const diagnostics=s.qualityCapture||dlg.open&&$('#netStats')
    // One connection is enough to read the level of our own microphone
    const own=sending&&!sound.gate?peers.find(p=>p.pc.connectionState==='connected'):null
    await Promise.allSettled(peers.map(async p=>{
      const at=performance.now()
      let speaking=p.speaking
      const sharing=s.screen&&p.subscribed
      const card=()=>document.getElementById('member-'+p.user.id)?.classList.toggle('talk',!!speaking&&!p.user.muted&&!s.deaf)
      const watching=s.watching===p.user.id
      const idle=document.hidden&&!sending&&p.user.muted&&!watching&&!diagnostics
      const interval=idle?2700:900
      if(speaking!==undefined&&p!==own&&!sharing&&p.qualitySample&&at-p.qualitySample.at<interval)return card()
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
    if(s===current){
      const now=performance.now()
      if(s.qualityCapture&&now>=s.qualityCapture.deadline)finishQualityCapture(s,now)
      if(dlg.open)refreshQualityCapture(s,now)
    }
    if(s===current&&dlg.open){updateCallBar(s);readChannel(s)}
    if(s===current)document.getElementById('member-'+s.id)?.classList.toggle('talk',(local||sound.gate)&&transmitting(s))
  }finally{s.measuring=false}
}
function qualityVideo(label,stats){
  if(!stats?.width||!stats.height)return ''
  const detail=[`${stats.width} × ${stats.height}`]
  if(Number.isFinite(stats.fps))detail.push(Math.round(stats.fps)+' fps')
  if(stats.bitrate>0)detail.push(Math.round(stats.bitrate/1000)+' kbps')
  if(stats.codec)detail.push(stats.codec)
  return label+' '+detail.join(' · ')
}
function qualityTotal(rows,key){
  const values=rows.map(row=>row[key]).filter(Number.isFinite)
  return values.length?values.reduce((total,value)=>total+value,0):null
}
function reportedVideo(label,rows){
  if(!rows.length)return ''
  const known=rows.filter(row=>row.width>0&&row.height>0)
  const lowest=known.reduce((best,row)=>!best||Math.min(row.width,row.height)<Math.min(best.width,best.height)?row:best,null)
  const parts=[]
  if(lowest)parts.push('最低采样分辨率 '+lowest.width+' × '+lowest.height)
  const seconds=qualityTotal(rows,'seconds')
  if(seconds>0)parts.push('平均 '+(qualityTotal(rows,'frames')/seconds).toFixed(1)+' fps')
  const codecs=[...new Set(rows.map(row=>row.codec).filter(Boolean))]
  if(codecs.length)parts.push('编码 '+codecs.join('、'))
  const freezeSeconds=qualityTotal(rows,'freezeSeconds')
  const freezes=qualityTotal(rows,'freezes')
  if(freezeSeconds!=null)parts.push('冻结 '+freezeSeconds.toFixed(2)+' 秒'+(freezes==null?'':'（'+freezes+' 次）'))
  return parts.length?label+'　'+parts.join(' · '):''
}
function formatQualityReport(groups,heading,stamp){
  const lines=[heading,stamp]
  for(const [index,rows] of groups.entries()){
    if(!rows.length)continue
    lines.push('', '连接 '+(index+1)+' · '+((rows.at(-1).at-rows[0].at)/1000).toFixed(1)+' 秒采样')
    const latency=rows.map(row=>row.rtt).filter(Number.isFinite)
    if(latency.length)lines.push('往返延迟 '+Math.min(...latency)+'–'+Math.max(...latency)+' ms')
    const jitter=rows.map(row=>row.jitter).filter(Number.isFinite)
    if(jitter.length)lines.push('语音抖动峰值 '+Math.round(Math.max(...jitter))+' ms')
    const packets=rows.filter(row=>Number.isFinite(row.received)&&Number.isFinite(row.lost))
    const lost=qualityTotal(packets,'lost'),received=qualityTotal(packets,'received')
    if(lost+received>0)lines.push('语音丢包 '+(100*lost/(lost+received)).toFixed(1)+'%')
    const voice=rows.filter(row=>row.totalSamples>0&&Number.isFinite(row.concealed))
    if(voice.length)lines.push('语音补偿 '+(100*qualityTotal(voice,'concealed')/qualityTotal(voice,'totalSamples')).toFixed(1)+'%')
    for(const [key,label] of [['outgoing','发送共享'],['incoming','接收共享']]){
      const line=reportedVideo(label,rows.map(row=>row[key]).filter(Boolean))
      if(line)lines.push(line)
    }
  }
  return lines.length>2?lines.join('\n'):''
}
function qualityReport(peers,now=performance.now()){
  const groups=peers.map(p=>(p.qualityHistory||[]).filter(row=>row.at>=now-qualityHistoryMs))
  return formatQualityReport(groups,'Echo 通话质量 · 最近约 30 秒',new Date().toISOString())
}
function beginQualityCapture(s,mode,peer){
  const started=performance.now()
  s.qualityCapture={started,deadline:started+qualityCaptureMs,stamp:new Date(),mode,peerId:peer?.user.id,rows:new Map()}
  s.qualityCaptureMessage=''
}
function finishQualityCapture(s,now,interrupted=false){
  const run=s.qualityCapture
  s.qualityCapture=null
  const seconds=((Math.min(now,run.deadline)-run.started)/1000).toFixed(1)
  const label=qualityModes[run.mode]||'未标注'
  const ending=interrupted?' · 连接中断':''
  const report=formatQualityReport([...run.rows.values()],
    'Echo 通话质量 · 分段采集 · '+label+' · '+seconds+' 秒'+ending,run.stamp.toISOString())
  if(report){
    const time=run.stamp.toLocaleTimeString('zh-CN',{hour12:false})
    s.qualityResults=[{label:time+' · '+label+ending,report},...(s.qualityResults||[])].slice(0,2)
    s.qualityCaptureMessage=interrupted?'连接中断，已保留采集':'采集完成'
  }else s.qualityCaptureMessage='本轮暂无可用采样'
}
function refreshQualityCapture(s,now=performance.now()){
  const toggle=$('#toggleQualityCapture')
  if(!toggle)return
  const run=s.qualityCapture
  const action=run?'结束采集':'开始采集'
  if(toggle.textContent!==action)toggle.textContent=action
  const mode=$('#qualityCaptureMode')
  mode.disabled=!!run
  if(run&&mode.value!==run.mode)mode.value=run.mode
  const status=$('#qualityCaptureStatus')
  const state=run?'已采集 '+Math.floor((now-run.started)/1000)+' 秒 / 120 秒':s.qualityCaptureMessage||'最长 2 分钟'
  if(status.textContent!==state)status.textContent=state
  const results=s.qualityResults
  const select=$('#qualityRun')
  if(select.results!==results){
    select.replaceChildren(...(results||[]).map((item,index)=>new Option(item.label,index)))
    select.results=results
  }
  $('#qualityResults').hidden=!results?.length
}
const qualityReportOutput=`<details id="qualityCaptureControls">
  <summary>分段诊断</summary>
  <div class="line qualityActions">
    <select id="qualityCaptureMode" aria-label="本轮共享模式"><option value="">未标注</option><option value="motion">动态流畅</option><option value="detail">文字清晰</option></select>
    <button id="toggleQualityCapture">开始采集</button><small id="qualityCaptureStatus"></small>
  </div>
  <div id="qualityResults" class="line qualityActions" hidden><select id="qualityRun" aria-label="已完成的采集"></select><button id="copyQualityRun">复制结果</button></div>
</details><p id="qualityCopyStatus" class="muted" role="status" hidden></p><textarea id="qualityReportText" aria-label="通话质量报告" rows="5" readonly hidden></textarea>`
function bindQualityReport(s,peer){
  const button=$('#copyQuality')
  if(!button)return
  const status=$('#qualityCopyStatus'),fallback=$('#qualityReportText')
  async function copyReport(report){
    status.hidden=false
    fallback.hidden=true
    if(!report){
      status.textContent='还没有可用的通话数据。'
      return
    }
    try{
      await navigator.clipboard.writeText(report)
      status.textContent='诊断已复制'
    }catch{
      if(!fallback.isConnected||!dlg.open)return
      status.textContent='请选择并手动复制报告。'
      fallback.value=report
      fallback.hidden=false
      fallback.focus()
      fallback.select()
    }
  }
  button.onclick=()=>{if(s===current)copyReport(qualityReport(peer?[peer]:[...s.peers.values()]))}
  $('#toggleQualityCapture').onclick=()=>{
    if(s!==current)return
    if(s.qualityCapture)finishQualityCapture(s,performance.now())
    else beginQualityCapture(s,$('#qualityCaptureMode').value,peer)
    refreshQualityCapture(s)
  }
  $('#copyQualityRun').onclick=()=>{
    if(s===current)copyReport(s.qualityResults?.[Number($('#qualityRun').value)]?.report)
  }
  const mode=$('#qualityCaptureMode')
  if(s.screen)mode.value=s.captureMode==='auto'?(s.captureFps>=50?'motion':'detail'):s.captureMode
  refreshQualityCapture(s)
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
  $('#panel').innerHTML='<div class="quality"><small>成员</small><small>往返延迟</small><small>近期丢包</small><small>语音抖动</small></div><div id="netStats"></div><p class="muted">丢包率按最近一次有语音包的采样计算。横线表示暂时没有数据。</p><button id="copyQuality">复制诊断</button>'+qualityReportOutput
  networkRows(current)
  bindQualityReport(current)
  dlg.showModal()
}
