// Screen sharing and watching
// detail and motion are frame rate factors
const shareLevels=[
  {rate:1,detail:1,motion:1},
  {rate:.65,detail:.67,motion:1},
  {rate:.4,maxBitrate:850000,detail:.4,motion:.8},
  {rate:.22,maxBitrate:300000,maxFramerate:20,detail:.33,motion:.67,detailScale:2.5}
]
const detailFloor=360
// Heights a struggling motion share steps back up through
const shareSizes=[180,360,540,720]
function shareMotion(s){
  return s.captureMode==='motion'||s.captureMode==='auto'&&s.captureFps>=50
}
function screenScale(s,motion,tier){
  // In motion mode the browser shrinks frames itself, to about 180p at the lowest.
  // Scaling here as well would multiply with that and leave an unreadable picture.
  if(motion||!tier.detailScale)return 1
  const {width,height}=s.screen?.getSettings?.()||{}
  const side=width&&height?Math.min(width,height):s.captureHeight
  return Math.min(tier.detailScale,Math.max(1,side/detailFloor))
}
function screenEncoding(s,level=0){
  const tier=shareLevels[level]
  const motion=shareMotion(s)
  const fps=motion?tier.motion:tier.detail
  const viewers=[...s.peers.values()].filter(peer=>peer.subscribed&&peer.pc.connectionState==='connected').length
  const ceiling=({720:2000000,1080:3600000,1440:5500000})[s.captureHeight]||3600000
  const fpsFactor=s.captureFps>=50?1.6:s.captureFps<=15?.65:1
  const budget=Math.min(ceiling*fpsFactor,10000000/Math.max(1,viewers))
  return {maxBitrate:Math.min(Math.round(budget*tier.rate),tier.maxBitrate??Infinity),
    maxFramerate:Math.min(Math.max(5,Math.round(s.captureFps*fps)),tier.maxFramerate??Infinity),
    scaleResolutionDownBy:screenScale(s,motion,tier),degradationPreference:motion?'maintain-framerate':'maintain-resolution'}
}
// AV1 keeps shared text sharp at a fraction of the bitrate. Without it, or when a device
// cannot keep up, the first common codec is used.
function screenCodec(s,p,codecs){
  if(p.codecUnsupported)return undefined
  const find=test=>codecs?.find(codec=>test.test(codec.mimeType))
  const av1=find(/\/av1$/i)
  // Clearing the choice would leave a running encoder on AV1, so name the replacement
  return av1&&(s.basicCodec||p.basicCodec)?find(/\/(vp8|h264|vp9)$/i):av1
}
function captureLimits(height,fps){
  return {height:{ideal:height,max:height},width:{max:Math.round(height*16/9)},frameRate:{ideal:fps,max:fps}}
}
function setCapture(s,{height,fps,mode}){
  s.captureHeight=height
  s.captureFps=fps
  s.captureMode=mode
  if('contentHint' in s.screen)s.screen.contentHint=shareMotion(s)?'motion':'detail'
}
async function applyScreenQuality(s,p){
  const sender=p.videoSender
  if(s!==current||!s.screen||!p.subscribed||sender?.track!==s.screen||p.pc.signalingState!=='stable')return
  const {degradationPreference:preference,...encoding}=screenEncoding(s,p.shareLevel)
  const degradationPreference=p.shareWarm||p.shareShrunk?'maintain-resolution':preference
  if(p.shareShrunk)encoding.scaleResolutionDownBy=p.shareShrunk
  if(p.shareContent?.track===s.screen)encoding.maxBitrate=Math.min(encoding.maxBitrate,p.shareContent.cap??Infinity)
  if(p.shareBurst?.track===s.screen)encoding.maxBitrate=Math.min(encoding.maxBitrate,p.shareBurst.cap)
  const signature=JSON.stringify([encoding,degradationPreference,!!s.basicCodec,!!p.basicCodec])
  if(p.appliedScreenQuality===signature)return
  if(s.screenAudio&&p.mediaSender)await applyShareSoundRate(p)
  async function configure(extended){
    const params=sender.getParameters()
    if(!params.encodings?.length)return false
    const codec=extended?screenCodec(s,p,params.codecs):undefined
    for(const enc of params.encodings){
      enc.maxBitrate=encoding.maxBitrate
      enc.maxFramerate=encoding.maxFramerate
      if(extended)enc.scaleResolutionDownBy=encoding.scaleResolutionDownBy
      if(codec)enc.codec=codec
      else delete enc.codec
    }
    if(extended)params.degradationPreference=degradationPreference
    await sender.setParameters(params)
    return true
  }
  try{
    const applied=await configure(!p.screenOptionsUnsupported)
    if(applied)p.appliedScreenQuality=signature
  }catch{
    if(s!==current||sender.track!==s.screen||p.pc.signalingState!=='stable')return
    // Give up the codec choice first, then the other optional settings
    for(const option of ['codecUnsupported','screenOptionsUnsupported']){
      if(p[option])continue
      p[option]=true
      try{
        if(await configure(!p.screenOptionsUnsupported))p.appliedScreenQuality=signature
        return
      }catch{/* The browser can retain its own adaptation on unsupported senders. */}
      if(s!==current||sender.track!==s.screen||p.pc.signalingState!=='stable')return
    }
  }
}
function queueScreenQuality(s,p){
  if(p.qualityQueued||p.pc.signalingState!=='stable')return
  p.qualityQueued=true
  queue(p,async()=>{
    try{await applyScreenQuality(s,p)}finally{p.qualityQueued=false}
  })
}
// Motion mode leaves the picture size to the browser, which is slow in both directions: a share opens
// tiny because a voice call has only proven a few hundred kbps, and after a link collapses it keeps a
// large picture at one frame per second. Hold the size while the estimate climbs, and shrink at once
// when the bitrate cannot carry the current size.
function warmShare(s,p,now,duration){
  p.shareShrunk=p.shareSmall=p.shareStarved=p.shareRoom=0
  p.shareWarm=shareMotion(s)?{track:s.screen,from:now,until:now+duration}:null
}
function checkShareSize(s,p,{outgoing,source,capacity},now){
  if(!shareMotion(s)||!source?.height){
    p.shareWarm=null
    p.shareShrunk=0
    return
  }
  const load=source.width*source.height*s.captureFps
  const warm=p.shareWarm
  if(warm){
    const proven=capacity>=Math.min(load*.045,screenEncoding(s).maxBitrate*.6)
    if(warm.track===s.screen&&now<warm.until&&!(proven&&now-warm.from>=1200))return
    p.shareWarm=null
    return queueScreenQuality(s,p)
  }
  const side=Math.min(source.width,source.height)
  const size=p.shareShrunk?Math.round(side/p.shareShrunk):Math.min(outgoing.frameWidth,outgoing.frameHeight)
  // The lowest level caps a 60 fps share at 20 fps, which is not a sign of a failing link
  const fps=Math.min(s.captureFps,30)
  const pixelRate=height=>source.width*source.height*(height/side)**2*fps
  const {targetBitrate:target,framesPerSecond:sentFps}=outgoing
  // 180p is the last resort: text is lost there, so the link has to fail at 360p first
  const starved=size>360?target<pixelRate(size)*.006||!!p.shareShrunk&&sentFps<fps*.4:
    size>180&&(target<70000||target<150000&&sentFps<fps*.4)
  // Right after shrinking, the estimate is still recovering from the drop that caused it
  const settling=p.shareShrunk&&now-p.shareShrunkAt<3000
  p.shareStarved=starved&&!settling?(p.shareStarved||0)+1:0
  if(p.shareStarved>=(p.shareShrunk?8:4)){
    // A size that just failed is tried again later and later
    p.shareStepWait=Math.min(60000,(p.shareStepWait||2000)*2)
    p.shareStepAgain=now+p.shareStepWait
    p.shareShrunkAt=now
    p.shareShrunk=side/(size>360?360:180)
    p.shareStarved=p.shareSmall=p.shareRoom=0
    setVoiceTight(s,p,2)
    return queueScreenQuality(s,p)
  }
  const larger=p.shareShrunk&&shareSizes.find(step=>step>size&&step<side)
  p.shareRoom=larger&&!starved&&target>=pixelRate(larger)*.014?(p.shareRoom||0)+1:0
  if(p.shareRoom>=8&&now>=(p.shareStepAgain||0)){
    p.shareShrunk=side/larger
    p.shareRoom=0
    return queueScreenQuality(s,p)
  }
  const small=capacity>=load*.025&&!(p.shareLevel>2)&&outgoing.frameHeight<source.height*.9
  p.shareSmall=small?(p.shareSmall||0)+1:0
  if(p.shareSmall<6||now<(p.shareWarmAgain||0))return
  // Content that really needs a smaller picture is tried less and less often
  p.shareWarmWait=Math.min(60000,(p.shareWarmWait||4000)*2)
  p.shareWarmAgain=now+p.shareWarmWait
  warmShare(s,p,now,1500)
  queueScreenQuality(s,p)
}
function detectScreenCongestion(s,p,stats,now){
  if(!s.screen||!p.subscribed||p.videoSender?.track!==s.screen){
    p.shareFeedback=p.shareBurst=p.shareContent=p.shareWarm=null
    p.shareShrunk=0
    return
  }
  let outgoing,pair
  for(const entry of stats.values()){
    if(entry.type==='outbound-rtp'&&entry.kind==='video')outgoing=entry
    if(entry.type==='transport')pair=stats.get(entry.selectedCandidatePairId)||pair
  }
  if(!outgoing)return
  const source=stats.get(outgoing.mediaSourceId)
  const content=p.shareContent?.track===s.screen?p.shareContent:(p.shareContent={track:s.screen})
  if(shareMotion(s)&&!p.shareLevel&&outgoing.frameHeight>0&&source?.height){
    const reduced=outgoing.frameHeight<=source.height/2
    // Avoid sending a full-size bitrate when the encoder is already producing small frames.
    const pixels=outgoing.frameWidth*outgoing.frameHeight
    const cap=reduced?Math.max(600000,Math.ceil(pixels*s.captureFps*.35/50000)*50000):undefined
    content.samples=cap===content.last?(content.samples||0)+1:1
    content.last=cap
    if(content.samples>=4&&content.cap!==cap){
      content.cap=cap
      queueScreenQuality(s,p)
    }
  }
  const remote=stats.get(outgoing.remoteId)
  const {availableOutgoingBitrate:capacity}=pair||{}
  checkShareSize(s,p,{outgoing,source,capacity},now)
  const rtt=remote?.roundTripTime??pair?.currentRoundTripTime
  const previous=p.shareFeedback
  p.shareFeedback={track:s.screen,id:outgoing.id,rtt,capacity,target:outgoing.targetBitrate}
  if(p.shareBurst?.track!==s.screen||now>=p.shareBurst.until)p.shareBurst=null
  if(previous?.track!==s.screen||previous.id!==outgoing.id)return
  const cap=Math.min(screenEncoding(s,p.shareLevel).maxBitrate,content.cap??Infinity)
  // RTP feedback can show a sudden bottleneck before the next ICE RTT update.
  const highTraffic=Math.max(outgoing.targetBitrate||0,previous.target||0)>500000
  const delayJump=highTraffic&&rtt-previous.rtt>=.12
  const budgetDrop=capacity>0&&capacity<previous.capacity*.65&&capacity<cap*.85+100000
  if(!delayJump&&!budgetDrop)return
  const temporaryCap=capacity>0?Math.min(500000,Math.max(180000,Math.floor((capacity-100000)/50000)*50000)):500000
  if(temporaryCap<(p.shareBurst?.cap??cap)){
    // Reduce the payload first and let sustained pressure change the frame size later.
    p.shareBurst={track:s.screen,cap:temporaryCap,until:now+2200}
    queueScreenQuality(s,p)
  }
}
function adaptScreenQuality(s,p,{capacity,voiceLoss,latencySpike,limited,bitrate}){
  if(!bitrate&&!limited&&!(voiceLoss>=.055))return
  const level=p.shareLevel||0
  const contentCap=p.shareContent?.track===s.screen?p.shareContent?.cap:undefined
  const cap=Math.min(screenEncoding(s,level).maxBitrate,contentCap??Infinity)
  const nextCap=level>0?screenEncoding(s,level-1).maxBitrate:cap
  const estimated=Number.isFinite(capacity)&&capacity>0
  const voiceReserve=100000
  // The encoder may still report bandwidth limitation when Echo's own cap is active.
  const tight=estimated&&capacity<cap*.85+voiceReserve
  const bad=voiceLoss>=.055||latencySpike&&limited||
    (estimated?tight&&(limited||bitrate+voiceReserve>=capacity*.85):limited)
  const recovered=!bad&&!(voiceLoss>=.03)&&
    (!estimated||capacity>=Math.min(nextCap*.8,cap*1.45)+voiceReserve)
  // A low estimate says nothing about the link while it is still climbing
  p.shareBad=bad&&(!p.shareWarm||voiceLoss>=.055)?(p.shareBad||0)+1:0
  p.shareGood=recovered?(p.shareGood||0)+1:0
  // The estimate barely grows while little is sent, and raising the limit makes the browser probe again.
  // So a share on a link without loss tries a step up, waiting longer after each attempt.
  // Loss is reported every few seconds; samples in between say nothing.
  const lowest=level===shareLevels.length-1
  if(bad&&!lowest||latencySpike||voiceLoss>=.02)p.shareCalm=0
  else if(voiceLoss!==undefined)p.shareCalm=(p.shareCalm||0)+1
  if(p.shareBurst&&p.shareBurst.track===s.screen)return
  if((p.shareBad>=2||latencySpike&&limited)&&level<shareLevels.length-1){
    let next=level+1
    if(tight&&limited){
      while(next<shareLevels.length-1&&screenEncoding(s,next).maxBitrate>capacity-voiceReserve)next++
    }
    p.shareLevel=next
    p.shareBad=p.shareGood=0
  }else if((p.shareGood>=4||p.shareCalm>=(p.shareCalmWait||2))&&level>0){
    p.shareLevel=level-1
    p.shareCalmWait=level===1?2:lowest?Math.min(16,(p.shareCalmWait||2)*2):p.shareCalmWait
    p.shareBad=p.shareGood=p.shareCalm=0
  }
}
function setSharePlayout(p,target){
  if(!p)return
  if(target===null)p.sharePlayoutGood=0
  // Shared sound is a separate stream, so it waits as long as the picture to stay in step
  for(const receiver of [p.videoReceiver,p.mediaReceiver]){
    if(!receiver||!('jitterBufferTarget' in receiver))continue
    try{
      if(receiver.jitterBufferTarget!==target)receiver.jitterBufferTarget=target
    }catch{/* Keep browser-managed buffering when the receiver cannot apply a hint. */}
  }
}
function adaptSharePlayout(p,inbound,previous){
  if(p.sharePaused||!sameStats(inbound,previous))return
  const froze=qualityDelta(inbound,previous,'totalFreezesDuration')>=.25
  const missing=qualityDelta(inbound,previous,'nackCount')>0||qualityDelta(inbound,previous,'packetsLost')>0
  const held=p.videoReceiver?.jitterBufferTarget||0
  // Leave enough playout time for a retransmission. Below 250 ms the browser usually manages,
  // so a motion share only gets a little more once missing packets have really frozen it.
  const target=p.rtt>=250?(missing||froze)&&Math.min(520,Math.max(350,Math.ceil((p.rtt+120)/40)*40)):
    !p.shareDetail&&p.rtt!=null&&froze&&missing&&Math.min(360,Math.max(200,p.rtt+140))
  if(target){
    p.sharePlayoutGood=0
    if(target>held)setSharePlayout(p,target)
  }else if(held){
    p.sharePlayoutGood=(p.sharePlayoutGood||0)+1
    if(p.sharePlayoutGood>=(held<520?20:6))setSharePlayout(p,null)
  }
}
function checkScreenCodec(s,p,{sending,watching,inbound,outbound,previous}){
  // Encoding is shared work, so one overloaded connection moves every viewer to the lighter codec
  p.codecStrain=sending&&!s.basicCodec&&outbound?.qualityLimitationReason==='cpu'?(p.codecStrain||0)+1:0
  if(p.codecStrain>=4){
    s.basicCodec=true
    for(const peer of s.peers.values())if(peer.subscribed)queueScreenQuality(s,peer)
  }
  const frames=watching?qualityDelta(inbound,previous,'framesDecoded'):0
  const cost=frames>0?1000*qualityDelta(inbound,previous,'totalDecodeTime')/frames:0
  p.decodeStrain=cost>28?(p.decodeStrain||0)+1:0
  if(p.decodeStrain>=4&&!p.askedLightCodec){
    p.askedLightCodec=true
    screenSignal(s,p,{watch:true,lightCodec:true})
  }
}
async function syncShareSender(s,p){
  if(current!==s||!p.videoSender)return
  const track=p.subscribed&&!s.screenPaused?s.screen:null
  try{
    await p.videoSender.replaceTrack(track||null)
    if(p.mediaSender)await p.mediaSender.replaceTrack(track&&track===s.screen&&s.screenAudio||null)
    p.viewing=p.subscribed&&!!s.screen
    p.appliedScreenQuality=null
    p.shareWarmWait=p.shareWarmAgain=p.shareStepWait=p.shareStepAgain=p.shareCalm=p.shareCalmWait=0
    if(track)warmShare(s,p,performance.now(),3000)
    if(track)await applyScreenQuality(s,p)
  }catch{
    p.viewing=p.subscribed=false
    await Promise.allSettled([p.videoSender.replaceTrack(null),p.mediaSender?.replaceTrack(null)])
    screenSignal(s,p,{unavailable:true})
    notice(s,'有成员无法接收共享，请尝试降低画质后重新共享。')
  }
  if(current===s)render()
}
function shareOptions(switching=false){
  const s=current
  if(s.silenced)return notice(s,'已被频道禁言，无法共享')
  if(s.screen&&!switching)return stopSharing(s)
  if(s.picking)return
  const original=s.screen
  if(!navigator.mediaDevices?.getDisplayMedia)return notice(s,'当前浏览器不支持发起共享，请用桌面版 Edge 或 Chrome 打开相同房间。')
  dlg.querySelector('h3').textContent=switching?'来源与画质':'共享屏幕'
  $('#panel').innerHTML=`<form id="shareOptions">
    <label>画质上限<select name="quality"><option value="720">720p · 节省带宽</option><option selected value="1080">1080p · 高清</option><option value="1440">1440p · 高画质</option></select></label>
    <label>帧率上限<select name="fps"><option value="15">15 fps · 文档</option><option selected value="30">30 fps · 日常</option><option value="60">60 fps · 游戏</option></select></label>
    <label>画面优化<select name="mode"><option value="auto">自动</option><option value="detail">文字清晰</option><option value="motion">动态流畅</option></select></label>
    <label>共享标签页或系统声音<input name="withSound" type="checkbox"></label>
    <small>如需声音，请在浏览器选择器里也勾选音频。麦克风静音不会停止共享音频。实际画质与声音支持取决于设备和共享来源。</small>
    <p>当前及后来加入的成员均可观看。建议选择单个窗口，避免共享 Echo 自身造成画面重复。</p>
    ${switching?'<button id="applyShare" type="button">只改画质，继续共享当前画面</button>':''}
    <button class="primary">选择共享内容</button></form>`
  const form=$('#shareOptions')
  form.mode.value=s.captureMode||'auto'
  if(switching){
    form.quality.value=s.captureHeight||1080
    form.fps.value=s.captureFps||30
    form.querySelector('p').textContent='只改画质时，画面、声音和观看的成员都不变。选择新来源期间继续共享原画面，新来源的声音需重新勾选。'
    form.querySelector('.primary').textContent='选择新来源'
    $('#applyShare').onclick=()=>{
      dlg.close()
      if(current===s&&s.screen===original)adjustShare(s,{height:Number(form.quality.value),fps:Number(form.fps.value),mode:form.mode.value})
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const options={height:Number(form.quality.value),fps:Number(form.fps.value),mode:form.mode.value,audio:form.withSound.checked}
    dlg.close()
    if(current===s&&s.screen===original)toggleScreen(options,switching)
  }
  dlg.showModal()
}
async function adjustShare(s,options){
  const track=s.screen
  if(s!==current||!track||s.picking)return
  s.picking=true
  try{
    await track.applyConstraints(captureLimits(options.height,options.fps))
    if(s!==current||s.screen!==track)return
    setCapture(s,options)
    for(const p of s.peers.values())if(p.videoSender){
      p.shareLevel=p.shareBad=p.shareGood=0
      p.shareContent=p.shareBurst=null
      p.shareCalm=p.shareCalmWait=0
      warmShare(s,p,performance.now(),1500)
      if(p.subscribed)queue(p,()=>applyScreenQuality(s,p))
    }
    notice(s,'')
    render()
  }catch{
    if(s===current&&s.screen===track)notice(s,'当前来源不支持直接改画质，请点「选择新来源」重新共享。')
  }finally{s.picking=false}
}
// Viewers keep the last picture and stay subscribed. Nothing new leaves this device while paused.
function pauseSharing(s){
  if(s!==current||!s.screen)return
  s.screenPaused=!s.screenPaused
  for(const p of s.peers.values())if(p.videoSender){
    if(p.subscribed)queue(p,()=>syncShareSender(s,p))
    screenSignal(s,p,{screen:true})
  }
  render()
}
async function toggleScreen({height=1080,fps=30,mode='auto',audio=false}={},switching=false){
  const s=current
  const old=s.screen
  if(old&&!switching)return stopSharing(s)
  if(s.picking||s.silenced||switching&&!old)return
  s.picking=true
  let stream
  try{
    stream=await navigator.mediaDevices.getDisplayMedia({
      video:captureLimits(height,fps),
      audio:audio?{suppressLocalAudioPlayback:false,echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:2}}:false
    })
    const [track]=stream.getVideoTracks()
    if(s!==current||s.recovering||s.silenced||s.screen!==old||!track||track.readyState==='ended'){
      stream.getTracks().forEach(t=>t.stop())
      return
    }
    const oldAudio=s.screenAudio
    s.screen=track
    setCapture(s,{height,fps,mode})
    if(!old)s.hidePreview=s.screenPaused=false
    const media=s.screenAudio=audio?stream.getAudioTracks().find(t=>t.readyState==='live')||null:null
    for(const t of stream.getTracks())if(t!==track&&t!==media)t.stop()
    if(media&&'contentHint' in media)media.contentHint='music'
    if(media)media.onended=()=>{if(s.screenAudio===media)stopScreenAudio(s)}
    track.onended=()=>{if(s.screen===track)stopSharing(s)}
    if(old&&old!==track)old.stop()
    if(oldAudio&&oldAudio!==media)oldAudio.stop()
    for(const p of s.peers.values())if(p.videoSender){
      p.shareLevel=p.shareBad=p.shareGood=0
      if(old&&p.subscribed)queue(p,()=>syncShareSender(s,p))
      screenSignal(s,p,{screen:true})
    }
    notice(s,audio&&!s.screenAudio?'已共享画面，但所选来源没有提供声音。可重新选择带音频的标签页。':'')
    render()
  }catch(e){
    stream?.getTracks().forEach(t=>t.stop())
    if(old&&old===s.screen)return notice(s,'未切换来源，仍在共享原画面。')
    notice(s,e.name==='NotAllowedError'?'未授权或已取消共享。请允许访问并选择要共享的窗口。':'无法启动共享，请检查系统权限，或在桌面版 Edge / Chrome 中重试。')
  }finally{s.picking=false}
}
function stopScreenAudio(s){
  if(s!==current||!s.screenAudio)return
  s.screenAudio.stop()
  s.screenAudio=null
  for(const p of s.peers.values()){
    if(p.mediaSender)queue(p,()=>p.mediaSender.replaceTrack(null))
    if(p.videoSender)screenSignal(s,p,{screen:true})
  }
  render()
}
function stopSharing(s){
  if(!s.screen)return
  s.screen.stop()
  s.screenAudio?.stop()
  s.screen=s.screenAudio=null
  s.screenPaused=false
  if(s!==current)return
  if(s.watching===s.id)endWatch(s)
  for(const p of s.peers.values())if(p.videoSender){
    p.viewing=p.subscribed=false
    queue(p,async()=>{
      await p.videoSender.replaceTrack(null)
      if(p.mediaSender)await p.mediaSender.replaceTrack(null)
    })
    screenSignal(s,p,{screen:false})
  }
  notice(s,'')
  render()
}
function endWatch(s){
  const id=s.watching
  const p=s.peers.get(id)
  s.watching=null
  setSharePlayout(p,null)
  if(dlg.classList.contains('viewer'))dlg.close()
  if(s.viewerCleanup)s.viewerCleanup()
  if(p)screenSignal(s,p,{watch:false})
}
function peerName(s,user){
  return s.direct?s.title:user.name
}
function watchScreen(id){
  const s=current,p=s.peers.get(id),own=id===s.id
  const track=own?s.screen:p?.video
  if(!track||!own&&!p?.sharing)return notice(s,'正在连接共享画面，请稍后重试。')
  if(s.watching&&s.watching!==id)endWatch(s)
  const expanding=s.watching===id
  if(!own&&!expanding)screenSignal(s,p,{watch:true})
  s.watching=id
  dlg.querySelector('h3').textContent=own?'我的共享预览':peerName(s,p.user)+' 的屏幕'
  $('#panel').innerHTML=`<div class="stage"><video muted autoplay playsinline controls disablepictureinpicture></video><span class="pausedShare" hidden>画面已暂停</span></div>
    <div class="shareAudio line" hidden><button id="shareMute">静音</button><input id="shareVolume" aria-label="共享音量" type="range" min="0" max="100"><output for="shareVolume"></output></div>
    <div class="viewerTools"><small role="status">正在加载画面…</small>
    <button id="pip" hidden>画中画</button>
    ${own?'':'<button id="mini">小窗观看</button><button id="copyQuality">复制诊断</button>'}
    <span class="zoomTools" role="group" aria-label="缩放画面"><button id="zoomOut" aria-label="缩小">−</button><button id="zoomReset" title="恢复原始大小">100%</button><button id="zoomIn" aria-label="放大">＋</button></span>
    <button id="expand">全屏</button></div>${own?'':qualityReportOutput}`
  const video=$('#panel video'),label=$('.viewerTools small')
  if(!own)bindQualityReport(s,p)
  const stream=new MediaStream([track])
  const audioBar=$('.shareAudio'),volume=$('#shareVolume'),mute=$('#shareMute'),pip=$('#pip')
  const miniButton=$('#mini')
  const stage=$('.stage')
  bindZoom(stage,video)
  function status(){
    const soundLabel=own?'本机预览 · 不回放自身声音':audioBar.hidden?'仅画面':s.deaf?'已关闭收听':'含共享声音'
    const fps=own?track.getSettings().frameRate:p.incomingScreen?.fps
    const size=video.videoWidth?`${video.videoWidth} × ${video.videoHeight}`:''
    const paused=own?s.screenPaused:p.sharePaused
    stage.querySelector('.pausedShare').hidden=!paused
    const message=[paused?(own?'已暂停，成员看不到新画面':'对方已暂停画面'):'',size,!paused&&Number.isFinite(fps)?Math.round(fps)+' fps':'',soundLabel].filter(Boolean).join(' · ')
    if(label.textContent!==message)label.textContent=message
  }
  function showVolume(){
    if(audioBar.hidden)return
    const amount=Math.round(video.volume*100)
    volume.value=amount
    audioBar.querySelector('output').value=amount+'%'
    mute.textContent=video.muted?'恢复声音':'静音共享'
    mute.setAttribute('aria-pressed',String(video.muted))
    p.shareVolume=video.volume
    p.shareMuted=video.muted
  }
  volume.oninput=()=>{
    video.volume=Number(volume.value)/100
    if(video.volume>0)video.muted=false
    showVolume()
  }
  mute.onclick=()=>{
    if(video.muted&&video.volume===0)video.volume=1
    video.muted=!video.muted
    showVolume()
  }
  video.onvolumechange=showVolume
  s.updateShareAudio=()=>{
    const media=!own&&p.hasSound?p.mediaTrack:null
    audioBar.hidden=!media
    for(const t of stream.getAudioTracks())if(t!==media)stream.removeTrack(t)
    if(media){
      media.enabled=!s.deaf&&!p.user.silenced
      if(!stream.getAudioTracks().includes(media))stream.addTrack(media)
      video.volume=p.shareVolume??1
      video.muted=!!p.shareMuted
      showVolume()
    }else video.muted=true
    if(miniButton)miniButton.textContent=media?'静音小窗':'小窗观看'
    if(video.videoWidth)status()
  }
  s.updateShareAudio()
  video.srcObject=stream
  if(!own&&sound.output&&video.setSinkId)video.setSinkId(sound.output).catch(()=>{})
  if(document.pictureInPictureEnabled&&video.requestPictureInPicture){
    video.disablePictureInPicture=false
    pip.hidden=false
    video.onenterpictureinpicture=()=>{pip.textContent='退出画中画'}
    video.onleavepictureinpicture=()=>{pip.textContent='画中画'}
    pip.onclick=async()=>{
      try{
        if(document.pictureInPictureElement===video)await document.exitPictureInPicture()
        else await video.requestPictureInPicture()
      }catch{label.textContent=own?'画中画暂不可用，可使用全屏。':'画中画暂不可用，可使用房间内小窗。'}
    }
  }
  dlg.classList.add('viewer')
  dlg.showModal()
  video.play().catch(()=>{label.textContent='点击播放以开始观看'})
  video.onplaying=status
  video.onresize=status
  s.updateShareQuality=()=>{if(video.videoWidth||p?.sharePaused)status()}
  s.updateShareQuality()
  const timer=setTimeout(()=>{
    if(video.videoWidth===0&&!p?.sharePaused)label.textContent='仍未收到画面，请检查网络，或关闭后重新观看。'
  },7000)
  $('#expand').onclick=async()=>{
    try{
      if(stage.requestFullscreen)await stage.requestFullscreen()
      else video.webkitEnterFullscreen()
    }catch{label.textContent='当前浏览器不支持全屏，可使用播放器控件放大。'}
  }
  let mini=false
  if(miniButton)miniButton.onclick=()=>{mini=true;dlg.close()}
  const cleanup=()=>{
    clearTimeout(timer)
    dlg.removeEventListener('close',cleanup)
    dlg.classList.remove('viewer')
    if(document.pictureInPictureElement===video)document.exitPictureInPicture().catch(()=>{})
    s.updateShareAudio=null
    s.updateShareQuality=null
    video.onvolumechange=null
    video.onresize=null
    video.pause()
    video.srcObject=null
    s.viewerCleanup=null
    if(current===s&&s.watching===id){
      if(!mini)endWatch(s)
      render()
    }
  }
  s.viewerCleanup=cleanup
  dlg.addEventListener('close',cleanup,{once:true})
  if(expanding)render()
}
// Wheel or pinch to zoom at the pointer, drag to move around
function bindZoom(stage,video){
  const pointers=new Map()
  let zoom=1,x=0,y=0
  function place(){
    x=Math.min(0,Math.max(stage.clientWidth*(1-zoom),x))
    y=Math.min(0,Math.max(stage.clientHeight*(1-zoom),y))
    video.style.transform=zoom===1?'':`translate(${x}px,${y}px) scale(${zoom})`
    // Native controls would be scaled along with the picture
    video.controls=zoom===1
    stage.classList.toggle('zoomed',zoom>1)
    $('#zoomReset').textContent=Math.round(zoom*100)+'%'
    $('#zoomOut').disabled=zoom===1
    $('#zoomIn').disabled=zoom===6
  }
  function zoomTo(next,clientX,clientY){
    next=Math.min(6,Math.max(1,next))
    if(next<1.02)next=1
    const box=stage.getBoundingClientRect()
    const px=(clientX??box.left+box.width/2)-box.left,py=(clientY??box.top+box.height/2)-box.top
    x=px-(px-x)*next/zoom
    y=py-(py-y)*next/zoom
    zoom=next
    place()
  }
  const spread=()=>{
    const [a,b]=[...pointers.values()]
    return {size:Math.hypot(a.x-b.x,a.y-b.y),x:(a.x+b.x)/2,y:(a.y+b.y)/2}
  }
  stage.addEventListener('wheel',e=>{
    e.preventDefault()
    zoomTo(zoom*Math.exp(-Math.max(-120,Math.min(120,e.deltaY))*.002),e.clientX,e.clientY)
  },{passive:false})
  stage.onpointerdown=e=>{
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(zoom>1||pointers.size===2)stage.setPointerCapture(e.pointerId)
  }
  stage.onpointermove=e=>{
    const last=pointers.get(e.pointerId)
    if(!last)return
    const before=pointers.size===2&&spread()
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(before){
      const after=spread()
      x+=after.x-before.x
      y+=after.y-before.y
      zoomTo(zoom*after.size/Math.max(1,before.size),after.x,after.y)
    }else if(zoom>1){
      x+=e.clientX-last.x
      y+=e.clientY-last.y
      place()
    }
  }
  stage.onpointerup=stage.onpointercancel=e=>pointers.delete(e.pointerId)
  stage.onfullscreenchange=()=>{zoom=1;place()}
  $('#zoomIn').onclick=()=>zoomTo(zoom*1.5)
  $('#zoomOut').onclick=()=>zoomTo(zoom/1.5)
  $('#zoomReset').onclick=()=>{zoom=1;place()}
  place()
}
function shareStrip(s,peers){
  if(!s.screen&&!peers.some(p=>p.sharing))return ''
  const count=peers.filter(p=>p.viewing&&p.pc.connectionState==='connected').length
  const spec=s.screen?.getSettings()
  return `<div class="shares">
    ${s.screen?`<div class="liveCard">
      <button class="localPreview" onclick="watchScreen(current.id)" title="放大预览">${s.hidePreview?'放大预览':'<video muted autoplay playsinline></video>'}</button>
      <div class="liveInfo"><b>${s.screenPaused?'共享已暂停':'我的共享'} · ${count} 人观看</b>
      <small>${spec.height?spec.height+'p':''} ${spec.frameRate?Math.round(spec.frameRate)+' fps':''} · ${s.screenAudio?'含声音':'仅画面'}</small>
      <button onclick="current.hidePreview=!current.hidePreview;render()">${s.hidePreview?'显示':'隐藏'}预览</button>
      <button id="switchShare" onclick="shareOptions(true)">来源与画质</button>
      <button id="pauseShare" onclick="pauseSharing(current)" aria-pressed="${!!s.screenPaused}">${s.screenPaused?'继续共享':'暂停画面'}</button>
      ${s.screenAudio?'<button onclick="stopScreenAudio(current)">停止声音</button>':''}
      <button class="stopShare" onclick="stopSharing(current)">停止共享</button></div></div>`:''}
    ${peers.filter(p=>p.sharing).map(p=>{
      const mini=s.watching===p.user.id&&!s.viewerCleanup
      return `<div class="liveCard"><button class="watch" onclick="watchScreen('${p.user.id}')">
      ${mini?'<video muted autoplay playsinline></video>':icon('screen')}
      <span>${p.sharePaused?'已暂停 · ':''}${mini?'放大':'观看'} · ${esc(peerName(s,p.user))}</span></button>
      ${mini?'<button class="stopShare" onclick="endWatch(current);render()">退出观看</button>':p.hasSound?'<small>含声音</small>':''}</div>`
    }).join('')}
  </div>`
}
function bindPreviews(s){
  const preview=$('.localPreview video'),mini=$('.watch video')
  if(preview)preview.srcObject=new MediaStream([s.screen])
  const p=s.peers.get(s.watching)
  if(mini&&p?.video)mini.srcObject=new MediaStream([p.video])
  previewPlayback()
}
function previewPlayback(){
  for(const video of main.querySelectorAll('.localPreview video,.watch video')){
    if(document.hidden)video.pause()
    else if(video.srcObject)video.play().catch(()=>{})
  }
}
document.addEventListener('visibilitychange',previewPlayback)
function playAudio(){
  const s=current
  s.blocked=false
  for(const p of s.peers.values())if(p.audio.srcObject)p.audio.play().catch(()=>notice(s,'浏览器未允许播放，请检查站点声音设置'))
  render()
}
