import {createServer} from './server.mjs'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'

const server=createServer([],{password:'test-only-room-passcode'})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const url='http://127.0.0.1:'+server.address().port+'/'
const processes=[]
const sockets=[]
const weakNetwork=process.argv.includes('--weak-network')
async function wait(fn,label){
  for(let i=0;i<100;i++){
    const value=await fn()
    if(value)return value
    await delay(150)
  }
  throw Error('Timed out: '+label)
}
async function browser(){
  const profile=mkdtempSync(join(tmpdir(),'echo-test-'))
  const edge=spawn(process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
    '--headless=new','--no-first-run','--disable-gpu','--disable-background-networking',
    '--remote-debugging-port=0','--user-data-dir='+profile,'--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required',
    ...(weakNetwork?['--disable-features=WebRtcHideLocalIpsWithMdns']:[]),url
  ],{windowsHide:true,stdio:'ignore'})
  processes.push(edge)
  const port=await wait(()=>{try{return parseInt(readFileSync(join(profile,'DevToolsActivePort'),'utf8'))}catch{}},'Edge')
  const target=await wait(async()=> (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url===url),'page')
  const socket=new WebSocket(target.webSocketDebuggerUrl)
  sockets.push(socket)
  await new Promise(done=>socket.onopen=done)
  let id=0
  const pending=new Map()
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    if(msg.method==='Runtime.exceptionThrown')console.error(msg.params.exceptionDetails.exception?.description)
    if(pending.has(msg.id)){pending.get(msg.id)(msg.result);pending.delete(msg.id)}
  }
  const call=(method,params={})=>new Promise(done=>{
    pending.set(++id,done)
    socket.send(JSON.stringify({id,method,params}))
  })
  await call('Runtime.enable')
  const run=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true})
    if(r.exceptionDetails)throw Error(expression+' '+r.exceptionDetails.exception?.description)
    return r.result.value
  }
  await wait(()=>run("!!document.querySelector('.lobby')"),'lobby')
  run.resize=(width,height=844)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<=800})
  run.dragChannel=async()=>{
    const [a,b]=await run(`Array.from(document.querySelectorAll('[data-channel]')).slice(0,2).map(el=>{
      const r=el.getBoundingClientRect()
      return {x:r.left+30,y:r.top+r.height*.75}
    })`)
    const mouse=(type,point,buttons)=>call('Input.dispatchMouseEvent',{type,...point,button:'left',buttons,clickCount:1})
    await mouse('mouseMoved',a,0)
    await mouse('mousePressed',a,1)
    for(let i=1;i<=12;i++)await mouse('mouseMoved',{x:a.x,y:a.y+(b.y-a.y)*i/12},1)
    await delay(180)
    await mouse('mouseMoved',b,1)
    await delay(120)
    await mouse('mouseReleased',b,0)
  }
  run.reload=async()=>{
    await run("window.beforeRefresh=true")
    await call('Page.reload')
    await wait(async()=>{
      try{return await run("!window.beforeRefresh && !!document.querySelector('.lobby')")}catch{return false}
    },'settings reload')
  }
  run.checkDownload=async()=>{
    await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:profile})
    await run("$('#messages .fileCard').click()")
    await wait(()=>{try{return readFileSync(join(profile,'echo-note.txt'),'utf8')==='hello from Echo'}catch{return false}},'downloaded text')
  }
  return run
}
async function testCall(){
  const a=await browser(),b=await browser()
  if(weakNetwork){
    const {testWeakNetwork}=await import('./test-weak-network.mjs')
    return testWeakNetwork(a,b,wait)
  }
  await b.resize(1170,760)
  await b("lobby('服务器口令不正确，请重试')")
  assert.ok(await b("$('.lobby .entry').getBoundingClientRect().bottom<=innerHeight"))
  await b.resize(320,640)
  await b("showAlertToast('W'.repeat(24)+' 发来私信')")
  assert.ok(await b(`(()=>{
    const toast=$('#alertToast'),rect=toast.getBoundingClientRect()
    return !toast.hidden&&rect.left>=0&&rect.right<=innerWidth&&toast.scrollWidth<=toast.clientWidth
  })()`))
  await b("$('#alertToast').hidden=true;lobby()")
  await a(`$('#openPrefs').click();{
    const f=$('#preferences').elements
    f.appearance.value='dark';f.quiet.checked=true;f.pttKey.value='K';f.volume.value=23;f.reduce.checked=true
    $('#preferences').requestSubmit()
  }`)
  await a.reload()
  assert.ok(await a("prefs.quiet&&prefs.pttKey==='K'&&prefs.volume===23&&document.body.matches('.dark.reduce')"))
  await a("notifyChat('dm')")
  assert.ok(await a("$('#alertToast').hidden"))
  await b.resize(390)
  await b("showSettings();document.querySelectorAll('.prefTabs button')[1].click()")
  assert.ok(await b("dlg.scrollWidth<=dlg.clientWidth&&$('#preferences').elements.volume.value==='45'"))
  assert.ok(await b("[...document.querySelectorAll('.prefTabs button')].every(el=>Math.abs(el.offsetWidth-$('.prefTabs button').offsetWidth)<=1)"))
  await b("$('#goAudio').click()")
  await wait(()=>b("!!$('#recordMic')&&!$('#recordMic').disabled"),'prejoin audio controls')
  assert.ok(await b("!current&&dlg.scrollWidth<=dlg.clientWidth"))
  await b.resize(320,480)
  await b("$('#panel').scrollTop=$('#panel').scrollHeight")
  assert.ok(await b("$('#panel').scrollTop>0&&$('#dialogTitle').getBoundingClientRect().top>=dlg.getBoundingClientRect().top&&$('#panel').scrollWidth<=$('#panel').clientWidth"))
  await b("$('#panel').scrollTop=0")
  await b.resize(390)
  await b("$('#testSpeaker').click()")
  assert.ok(await b("$('#speakerInfo').textContent==='左声道'"))
  await wait(()=>b("$('#speakerInfo').textContent==='右声道'"),'stereo right channel')
  await wait(()=>b("$('#testSpeaker').textContent==='试听扬声器'"),'tone finished')
  await b(`window.testDevices=[{kind:'audioinput',deviceId:'usb-mic',label:'USB mic'},{kind:'audiooutput',deviceId:'usb-out',label:'USB out'}]
    navigator.mediaDevices.enumerateDevices=async()=>testDevices
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))`)
  await wait(()=>b("$('#audioForm').input.length===2&&$('#audioForm').output.length===2"),'device connected')
  await b(`$('#audioForm').input.value='usb-mic';$('#audioForm').output.value='usb-out'
    window.testDevices=[];navigator.mediaDevices.dispatchEvent(new Event('devicechange'))`)
  await wait(()=>b("$('#deviceHint').textContent.includes('暂不可用')"),'device disconnected')
  await b("$('#audioForm').requestSubmit()")
  assert.ok(await b("dlg.open&&$('#audioForm').input.value==='usb-mic'&&$('#audioForm').output.value==='usb-out'"))
  await b("testDevices=[{kind:'audioinput',deviceId:'usb-mic',label:'USB mic'},{kind:'audiooutput',deviceId:'usb-out',label:'USB out'}];$('#refreshDevices').click()")
  await wait(()=>b("!$('#deviceHint').textContent&&$('#audioForm').input.selectedOptions[0].textContent==='USB mic'"),'reconnected selection')
  await b("$('#audioForm').input.value='';$('#audioForm').output.value='';delete navigator.mediaDevices.enumerateDevices;$('#refreshDevices').click()")
  console.log('PASS: speaker preview, simulated hotplug, retained device selection')
  await b("document.querySelector('[data-preset=raw]').click()")
  assert.ok(await b("!$('#audioForm').noiseSuppression.checked&&!$('#audioForm').echoCancellation.checked&&!$('#audioForm').autoGainControl.checked"))
  await b("document.querySelector('[data-preset=voice]').click();$('#recordMic').click()")
  await wait(()=>b("$('#micMeter').value>-80"),'prejoin meter')
  await wait(()=>b("!$('#playMic').disabled"),'auto stop mic test')
  assert.ok(await b("$('#trialInfo').textContent.includes('dBFS')"))
  await b("$('#playMic').click()")
  await wait(()=>b("$('#playMic').textContent==='回放'"),'local replay complete')
  assert.ok(await b("!$('#trialInfo').textContent.includes('无法')"))
  await b("$('#audioForm').bitrate.value='48000';$('#audioForm').requestSubmit()")
  await b.reload()
  assert.ok(await b("sound.bitrate==='48000'"))
  console.log('PASS: prejoin recording, meter, replay and persisted audio settings')
  await b("dlg.close();notifyChat('dm')")
  assert.ok(await b("!$('#alertToast').hidden"))
  await b.resize(960)
  console.log('PASS: preferences reload, quiet mode, message alert and mobile layout')
  await a("$('.lobby').nickname.value='Alice';$('.lobby').secret.value='wrong';$('.lobby').requestSubmit()")
  await wait(()=>a("$('#notice').textContent.includes('口令不正确')"),'incorrect passcode')
  await a("$('.lobby').secret.value='test-only-room-passcode';$('.lobby').requestSubmit()")
  const room=await wait(()=>a('location.hash'),'room')
  await a('mic()')
  await a(`window.solo=document.createElement('canvas');solo.width=320;solo.height=180
    navigator.mediaDevices.getDisplayMedia=async opts=>{window.shareOpts=opts;return solo.captureStream(10)}
    document.querySelector('[title="共享屏幕"]').click()`)
  await a("$('#shareOptions').quality.value='720';$('#shareOptions').fps.value='15';$('#shareOptions').mode.value='detail';$('#shareOptions').requestSubmit();solo.getContext('2d').fillRect(0,0,320,180)")
  await wait(()=>a("$('.localPreview video')?.videoWidth===320"),'solo preview')
  assert.ok(await a("!shareOpts.audio&&shareOpts.video.height.max===720&&shareOpts.video.frameRate.max===15&&$('.liveInfo').textContent.includes('0 人观看')"))
  await a("$('.localPreview').click()")
  await wait(()=>a("$('.viewer video')?.videoWidth===320"),'solo expanded preview')
  await wait(()=>a("current.screen.contentHint==='detail'&&$('.viewerTools small').textContent.includes('320 × 180')"),'detail mode and actual dimensions')
  await a("$('#expand').click()")
  await wait(()=>a("document.fullscreenElement===$('.viewer .stage')"),'full screen')
  await a("document.exitFullscreen()")
  await a("dlg.close()")
  await wait(()=>a('!current.watching'),'close preview')
  await a("$('.stopShare').click()")
  assert.ok(await a("!$('.localPreview')&&!current.screen"))
  console.log('PASS: solo local preview, quality selection, expand and stop')
  await a("sound.bitrate='96000'")
  await b("$('.lobby').nickname.value='Bob';$('.lobby').invite.value='"+room+"';$('.lobby').secret.value='test-only-room-passcode';$('.lobby').requestSubmit()")
  await wait(()=>b('!!current?.key'),'join')
  await b('mic()')
  const energy="(async()=>{const p=[...current.peers.values()][0];const stats=await p.pc.getReceivers().find(r=>r.track.kind==='audio'&&r.track!==p.mediaTrack).getStats();return [...stats.values()].find(r=>r.type==='inbound-rtp')?.totalAudioEnergy})()"
  for(const run of [a,b]){
    console.log('Received audio energy',await wait(async()=>{const e=await run(energy);return e>0.001&&e},'real audio'))
    assert.ok(await run("!$('audio').paused"))
  }
  await wait(()=>a("[...current.peers.values()][0].sender.getParameters().encodings[0].maxBitrate===96000"),'offerer bitrate after answer')
  assert.ok(await a(`(()=>{
    const enc=[...current.peers.values()][0].sender.getParameters().encodings[0]
    return current.track.contentHint==='speech'&&(!('priority' in enc)||enc.priority==='high')
  })()`))
  assert.ok(await a(`(()=>{
    const receiver={jitterBufferTarget:null},p={voiceReceiver:receiver}
    adaptVoiceBuffer(p,32,.05)
    if(receiver.jitterBufferTarget!==null)return false
    adaptVoiceBuffer(p,32,.05)
    if(receiver.jitterBufferTarget!==80)return false
    for(let i=0;i<4;i++)adaptVoiceBuffer(p,5,0)
    return receiver.jitterBufferTarget===null
  })()`))
  await a("networkInfo()")
  await wait(()=>a("$('#netStats').textContent.includes('ms')&&$('#netStats').textContent.includes('%')"),'network quality')
  await a(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async value=>{window.copiedQuality=value}
  }});$('#copyQuality').click()`)
  await wait(()=>a("$('#qualityCopyStatus').textContent==='诊断已复制'"),'copy network diagnostic')
  assert.ok(await a("copiedQuality.includes('语音丢包')&&copiedQuality.includes('往返延迟')&&!/Alice|Bob|127\\.0\\.0\\.1/.test(copiedQuality)"))
  assert.ok(await a(`(()=>{
    const incoming={width:320,height:180,frames:10,seconds:1,freezeSeconds:.25,freezes:1}
    const report=qualityReport([{qualityHistory:[
      {at:1000,incoming:{width:80,height:45,freezeSeconds:12}},
      {at:20000,incoming,totalSamples:100,concealed:4},
      {at:21000,incoming:{...incoming,width:640,height:360,frames:20},totalSamples:200,concealed:2}
    ]}],40000)
    return report.includes('320 × 180')&&!report.includes('80 × 45')&&report.includes('15.0 fps')&&
      report.includes('0.50 秒（2 次）')&&report.includes('语音补偿 2.0%')
  })()`))
  await a("dlg.close()")
  const share=`(async()=>{
    const canvas=document.createElement('canvas')
    canvas.width=480;canvas.height=270
    const ctx=canvas.getContext('2d')
    window.paint=setInterval(()=>{
      ctx.fillStyle='#31c287';ctx.fillRect(0,0,480,270)
      ctx.fillStyle='black';ctx.fillText(String(Date.now()),10,30)
    },65)
    window.synth=new AudioContext()
    const osc=synth.createOscillator(),dest=synth.createMediaStreamDestination()
    osc.connect(dest);osc.start()
    window.systemTrack=dest.stream.getAudioTracks()[0]
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const stream=canvas.captureStream(15)
      stream.addTrack(systemTrack)
      return stream
    }
    await toggleScreen({audio:true})
    window.sharedTrack=current.screen
  })()`
  await b("$('.peerMore').click()")
  assert.ok(await b("$('#peerMenu .quickWatch').hidden"))
  await a(share)
  await wait(()=>b("!!$('.watch')"),'screen available')
  assert.equal(await a("[...current.peers.values()][0].videoSender.track"),null)
  assert.ok(await b("!$('#peerMenu .quickWatch').hidden"))
  await b("setDeaf(true);$('.quickWatch').click()")
  await wait(()=>b("document.querySelector('video')?.videoWidth===480"),'video frames')
  await wait(()=>a("$('.liveInfo b').textContent.includes('1 人观看')"),'viewer count')
  await wait(()=>a(`(()=>{
    const p=[...current.peers.values()][0]
    const enc=p.videoSender.getParameters().encodings[0]
    return enc.maxBitrate===3600000&&enc.maxFramerate===30&&p.outgoingScreen?.width===480
  })()`),'screen sender limits and measured frames')
  await wait(()=>b("$('.viewerTools small').textContent.includes('480 × 270')&&$('.viewerTools small').textContent.includes('fps')"),'measured receive quality')
  await b(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async()=>{throw Error('clipboard blocked')}
  }});$('#copyQuality').click()`)
  await wait(()=>b("!$('#qualityReportText').hidden&&$('#qualityReportText').value.includes('接收共享')"),'manual copy fallback on viewer')
  assert.ok(await b("$('#qualityReportText').value.includes('480 × 270')&&dlg.open&&current.watching"))
  await b("$('#qualityReportText').hidden=true")
  await a("networkInfo();$('#qualityCaptureControls').open=true;$('#qualityCaptureMode').value='motion';$('#toggleQualityCapture').click();dlg.close()")
  await wait(()=>a("[...current.qualityCapture.rows.values()].some(rows=>rows.some(row=>row.outgoing?.width===480))"),'sample while network panel is closed')
  await a("networkInfo();$('#qualityCaptureControls').open=true;$('#toggleQualityCapture').click();$('#copyQualityRun').click()")
  await wait(()=>a("copiedQuality.includes('分段采集 · 动态流畅')&&copiedQuality.includes('发送共享')"),'copy completed diagnostic segment')
  await a("$('#qualityCaptureMode').value='detail';$('#toggleQualityCapture').click()")
  await wait(()=>a("current.qualityCapture.rows.size>0"),'second diagnostic segment')
  await a("current.qualityCapture.deadline=performance.now()-1")
  await wait(()=>a("!current.qualityCapture&&$('#qualityRun').options.length===2"),'automatic finish and retained earlier report')
  await a("$('#qualityRun').value='0';$('#copyQualityRun').click()")
  await wait(()=>a("copiedQuality.includes('分段采集 · 文字清晰')"),'copy second diagnostic segment')
  await a("$('#qualityRun').value='1';$('#copyQualityRun').click()")
  await wait(()=>a("copiedQuality.includes('分段采集 · 动态流畅')"),'copy retained diagnostic segment')
  await a("dlg.close()")
  assert.ok(await a(`(()=>{
    const track={}
    const p={subscribed:true,videoSender:{track},pc:{signalingState:'have-local-offer'}}
    const s={screen:track,captureHeight:720,captureFps:30,captureMode:'motion',peers:new Map()}
    const video={id:'out',type:'outbound-rtp',kind:'video',mediaSourceId:'source',remoteId:'report',
      frameWidth:320,frameHeight:180,targetBitrate:2000000}
    const pair={availableOutgoingBitrate:2200000}
    const report={roundTripTime:.01}
    const stats=new Map([['out',video],['source',{height:720}],['report',report],
      ['transport',{type:'transport',selectedCandidatePairId:'pair'}],['pair',pair]])
    for(let i=0;i<4;i++)detectScreenCongestion(s,p,stats,250*i)
    if(p.shareContent.cap!==650000||p.shareBurst||p.shareLevel)return false
    pair.availableOutgoingBitrate=450000
    report.roundTripTime=.4
    detectScreenCongestion(s,p,stats,1000)
    if(p.shareBurst?.cap!==350000||p.shareLevel)return false
    detectScreenCongestion(s,p,stats,3300)
    if(p.shareBurst)return false
    video.frameWidth=1280
    video.frameHeight=720
    for(let i=0;i<4;i++)detectScreenCongestion(s,p,stats,3500+250*i)
    return p.shareContent.cap===undefined
  })()`))
  assert.deepEqual(await a(`(async()=>{
    const s=current,p=[...s.peers.values()][0],rates=[],chosen=sound.bitrate
    sound.bitrate='auto'
    for(const extra of [3,0]){
      for(let i=0;i<3;i++)if(extra)s.peers.set('extra'+i,{work:Promise.resolve(),pc:{}});else s.peers.delete('extra'+i)
      refreshVoiceRates(s)
      await p.work
      rates.push(p.sender.getParameters().encodings[0].maxBitrate)
    }
    sound.bitrate=chosen
    refreshVoiceRates(s)
    await p.work
    return rates
  })()`),[48000,64000],'voice rate follows the room size')
  assert.ok(await a(`(()=>{
    const track={},peers=new Map(),s={screen:track,captureHeight:720,captureFps:30,captureMode:'motion',peers}
    const p={pc:{signalingState:'have-local-offer'},voiceTight:2}
    const source={width:1280,height:720},sent=(height,targetBitrate)=>({frameWidth:height*16/9,frameHeight:height,targetBitrate,framesPerSecond:30})
    const check=(outgoing,capacity,now)=>checkShareSize(s,p,{outgoing,source,capacity},now)
    warmShare(s,p,0,4000)
    check(sent(720,90000),200000,500)
    if(!p.shareWarm||p.shareShrunk)return false
    check(sent(720,2000000),4000000,1500)
    if(p.shareWarm)return false
    for(let i=0;i<4;i++)check(sent(720,90000),500000,2000+250*i)
    if(p.shareShrunk!==2)return false
    // 360p holds at a modest rate, steps up when there is room, and gives way only when it fails too
    for(let i=0;i<20;i++)check(sent(360,150000),400000,3000+250*i)
    if(p.shareShrunk!==2)return false
    for(let i=0;i<8;i++)check(sent(360,260000),400000,9000+250*i)
    if(p.shareShrunk!==720/540)return false
    for(let i=0;i<8;i++)check(sent(540,60000),200000,12000+250*i)
    if(p.shareShrunk!==2)return false
    // The estimate gets three seconds to recover after shrinking before 360p counts as failing
    for(let i=0;i<9;i++)check(sent(360,50000),100000,14000+250*i)
    if(p.shareShrunk!==2)return false
    for(let i=0;i<8;i++)check(sent(360,50000),100000,16800+250*i)
    if(p.shareShrunk!==4)return false
    s.captureFps=60
    p.shareShrunk=2
    for(let i=0;i<12;i++)check({...sent(360,140000),framesPerSecond:20},300000,18000+250*i)
    if(p.shareShrunk!==2)return false
    s.captureFps=30
    for(let i=0;i<6;i++)check(sent(180,300000),1500000,40000+250*i)
    if(p.shareShrunk||!p.shareWarm)return false
    s.captureMode='detail'
    warmShare(s,p,9000,4000)
    return !p.shareWarm
  })()`),'motion share size follows the link')
  assert.ok(await a(`(()=>{
    const p={},s={captureHeight:1080,captureFps:30,captureMode:'detail',peers:new Map()}
    const congested={capacity:1400000,bitrate:1200000}
    adaptScreenQuality(s,p,congested)
    if(p.shareLevel)return false
    adaptScreenQuality(s,p,congested)
    const detail=screenEncoding(s,p.shareLevel)
    s.captureMode='motion'
    const motion=screenEncoding(s,p.shareLevel)
    if(p.shareLevel!==1||detail.scaleResolutionDownBy!==1||detail.maxFramerate>=30||
      motion.scaleResolutionDownBy!==1||motion.maxFramerate!==30)return false
    const lowest=(captureMode,width,height)=>screenEncoding({...s,captureMode,
      screen:{getSettings:()=>({width,height})}},shareLevels.length-1).scaleResolutionDownBy
    if(lowest('detail',1920,1080)!==2.5||lowest('detail',1280,720)!==2||lowest('detail',720,1280)!==2||
      lowest('detail',480,270)!==1||lowest('motion',1920,1080)!==1)return false
    for(let i=0;i<4;i++)adaptScreenQuality(s,p,{capacity:2200000,bitrate:800000})
    if(p.shareLevel!==1)return false
    for(let i=0;i<4;i++)adaptScreenQuality(s,p,{capacity:4000000,bitrate:800000})
    return p.shareLevel===0
  })()`))
  assert.ok(await a(`(async()=>{
    const s=current,p=[...s.peers.values()][0],track=p.videoSender.track
    let updated=false
    queue(p,async()=>{
      p.shareLevel=1
      await applyScreenQuality(s,p)
      const reduced=p.videoSender.getParameters().encodings[0]
      p.shareLevel=0
      await applyScreenQuality(s,p)
      const restored=p.videoSender.getParameters().encodings[0]
      updated=reduced.maxBitrate===2340000&&reduced.maxFramerate===20&&
        restored.maxBitrate===3600000&&restored.maxFramerate===30&&p.videoSender.track===track
    })
    await p.work
    return updated
  })()`))
  console.log('PASS: voice priority, jitter buffer recovery, adaptive sharing tiers and quality stats')
  assert.ok(await b("!$('.viewer video').srcObject.getAudioTracks()[0].enabled"))
  await b('setDeaf(false)')
  assert.ok(await b("!$('.watch video')"))
  assert.ok(await b("$('.viewer video').srcObject.getAudioTracks()[0].enabled&&!$('.viewer video').muted"))
  const mediaEnergy="(async()=>{const p=[...current.peers.values()][0];const stats=await p.pc.getReceivers().find(r=>r.track===p.mediaTrack).getStats();return [...stats.values()].find(r=>r.type==='inbound-rtp')?.totalAudioEnergy})()"
  await wait(async()=>await b(mediaEnergy)>0.001,'screen audio')
  for(const run of [a,b])assert.deepEqual(await run(`(()=>{
    const {localDescription,remoteDescription}=[...current.peers.values()][0].pc
    return [localDescription,remoteDescription].map(({sdp})=>sdp.split(/(?=^m=)/m).filter(m=>m.startsWith('m=audio')).map(m=>/;stereo=1/.test(m)))
  })()`),[[false,true],[false,true]],'only shared sound is negotiated in stereo')
  await wait(()=>a("[...current.peers.values()][0].mediaSender.getParameters().encodings[0].maxBitrate===128000"),'shared sound bitrate')
  assert.ok(await b("!$('.viewer video').muted&&$('.viewer video').srcObject.getAudioTracks().length===1"))
  const before=await b(energy)
  await wait(async()=>await b(energy)>before+0.001,'audio during screen sharing')
  await b("window.voiceLevel=[...current.peers.values()][0].audio.volume;$('#shareVolume').value=31;$('#shareVolume').oninput();$('#shareMute').click()")
  assert.ok(await b("$('.viewer video').muted&&$('.viewer video').volume===.31&&[...current.peers.values()][0].audio.volume===voiceLevel"))
  await b("setDeaf(true);setDeaf(false)")
  assert.ok(await b("$('.viewer video').muted"))
  await b("$('#shareMute').click()")
  if(await b("!$('#pip').hidden")){
    await b("$('#pip').click()")
    await wait(()=>b("!!document.pictureInPictureElement||$('.viewerTools small').textContent.includes('暂不可用')"),'picture-in-picture result')
    if(await b("!!document.pictureInPictureElement")){
      await b("$('#pip').click()")
      await wait(()=>b("!document.pictureInPictureElement"),'exit picture in picture')
      console.log('PASS: native PiP enter and exit')
    }else console.log('PiP unavailable, fallback shown')
  }else console.log('PiP unsupported, fallback available')
  await b("$('#mini').click()")
  await wait(()=>b("$('.watch video')?.videoWidth===480"),'in-room thumbnail')
  await b("$('.watch').click()")
  await wait(()=>b("$('.viewer video')?.videoWidth===480"),'expand thumbnail')
  assert.ok(await b("$('.viewer video').volume===.31&&!$('.viewer video').muted"))
  await a(`window.startCapture=navigator.mediaDevices.getDisplayMedia
    navigator.mediaDevices.getDisplayMedia=async()=>{throw new DOMException('Cancel','NotAllowedError')}
    $('#switchShare').click();$('#shareOptions').requestSubmit()`)
  await wait(()=>a("!current.picking&&current.screen===sharedTrack&&current.screenAudio===systemTrack&&$('#notice').textContent.includes('仍在共享')"),'cancel source switch')
  await a(`window.second=document.createElement('canvas');second.width=320;second.height=180
    window.repaint=setInterval(()=>second.getContext('2d').fillRect(0,0,320,180),50)
    navigator.mediaDevices.getDisplayMedia=async()=>second.captureStream(15)
    $('#switchShare').click();$('#shareOptions').requestSubmit()`)
  await wait(()=>b("$('.viewer video')?.videoWidth===320&&$('.shareAudio').hidden&&$('.viewer video').muted"),'replace video without audio')
  assert.ok(await a("sharedTrack.readyState==='ended'&&systemTrack.readyState==='ended'&&[...current.peers.values()][0].viewing"))
  await a(`window.newAudio=synth.createMediaStreamDestination();window.tone=synth.createOscillator();tone.connect(newAudio);tone.start()
    window.systemTrack=newAudio.stream.getAudioTracks()[0]
    navigator.mediaDevices.getDisplayMedia=startCapture
    $('#switchShare').click();$('#shareOptions').withSound.checked=true;$('#shareOptions').requestSubmit()`)
  await wait(()=>b("$('.viewer video')?.videoWidth===480&&!$('.shareAudio').hidden&&$('.viewer video').volume===.31&&!$('.viewer video').muted"),'restore shared sound')
  const restoredAudio=await b(mediaEnergy)
  await wait(async()=>await b(mediaEnergy)>restoredAudio+.001,'receive new source audio')
  await a("clearInterval(repaint)")
  console.log('PASS: independent volume, cancel and switch source twice without resubscribing')
  const hasAv1=await a("RTCRtpSender.getCapabilities('video').codecs.some(c=>c.mimeType==='video/AV1')")
  if(hasAv1){
    await wait(()=>b("$('.viewer video')&&[...current.peers.values()][0].incomingScreen?.codec==='AV1'"),'AV1 share received')
    await a("[...current.peers.values()][0].codecStrain=0;for(let i=0;i<4;i++)checkScreenCodec(current,[...current.peers.values()][0],{sending:true,outbound:{qualityLimitationReason:'cpu'}})")
    await wait(()=>b("[...current.peers.values()][0].incomingScreen?.codec&&[...current.peers.values()][0].incomingScreen.codec!=='AV1'"),'overloaded sender leaves AV1')
    await a("current.basicCodec=false;queueScreenQuality(current,[...current.peers.values()][0])")
    await wait(()=>b("[...current.peers.values()][0].incomingScreen?.codec==='AV1'"),'AV1 again')
    await b(`(()=>{
      const p=[...current.peers.values()][0]
      const row=n=>({framesDecoded:n*10,totalDecodeTime:n*.5})
      for(let n=1;n<=4;n++)checkScreenCodec(current,p,{watching:true,inbound:row(n),previous:row(n-1)})
    })()`)
    await wait(()=>a("[...current.peers.values()][0].basicCodec===true&&[...current.peers.values()][0].subscribed"),'viewer asks for lighter codec')
    await wait(()=>b("[...current.peers.values()][0].incomingScreen?.codec&&[...current.peers.values()][0].incomingScreen.codec!=='AV1'"),'slow viewer leaves AV1')
    console.log('PASS: AV1 share with sender and viewer fallback')
  }else console.log('AV1 unsupported, browser codec kept')
  await a("window.beforeAdjust=current.screen;$('#switchShare').click();$('#shareOptions').quality.value='720';$('#shareOptions').fps.value='15';$('#shareOptions').mode.value='motion';$('#applyShare').click()")
  await wait(()=>a(`(()=>{
    const enc=[...current.peers.values()][0].videoSender.getParameters().encodings[0]
    return !current.picking&&enc.maxBitrate===1300000&&enc.maxFramerate===15
  })()`),'live quality change reaches the sender')
  assert.ok(await a("current.screen===beforeAdjust&&current.screen.readyState==='live'&&!!current.screenAudio&&current.captureHeight===720&&current.screen.contentHint==='motion'"))
  await wait(()=>b("dlg.open&&$('.viewer video').videoWidth>0&&!$('.shareAudio').hidden"),'viewer unaffected by quality change')
  await a("$('#pauseShare').click()")
  await wait(()=>b("!$('.pausedShare').hidden&&$('.viewerTools small').textContent.includes('已暂停')&&dlg.open"),'paused notice')
  await wait(()=>a("![...current.peers.values()][0].videoSender.track&&![...current.peers.values()][0].mediaSender.track&&$('.liveInfo b').textContent.includes('1 人观看')"),'nothing sent while paused')
  const frames="(async()=>[...(await [...current.peers.values()][0].pc.getStats()).values()].find(r=>r.type==='inbound-rtp'&&r.kind==='video').framesDecoded)()"
  await delay(600)
  const frozen=await b(frames)
  await delay(700)
  assert.equal(await b(frames),frozen)
  await a("$('#pauseShare').click()")
  await wait(async()=>await b(frames)>frozen+3&&await b("$('.pausedShare').hidden"),'frames resume')
  console.log('PASS: change quality in place, pause and resume')
  assert.ok(await b(`(()=>{
    const stage=$('.stage'),video=$('.viewer video'),box=stage.getBoundingClientRect()
    const at=(x,y)=>({clientX:box.left+x,clientY:box.top+y,bubbles:true,cancelable:true})
    const left=()=>video.getBoundingClientRect().left-box.left
    stage.dispatchEvent(new WheelEvent('wheel',{...at(100,50),deltaY:-120}))
    const scale=video.getBoundingClientRect().width/box.width
    if(!(scale>1.2)||Math.abs(left()-100*(1-scale))>1||video.controls)return false
    for(let i=0;i<9;i++)$('#zoomIn').click()
    if(!$('#zoomIn').disabled||$('#zoomReset').textContent!=='600%')return false
    stage.setPointerCapture=()=>{}
    stage.dispatchEvent(new PointerEvent('pointerdown',{...at(50,50),pointerId:7}))
    stage.dispatchEvent(new PointerEvent('pointermove',{...at(9000,9000),pointerId:7}))
    stage.dispatchEvent(new PointerEvent('pointerup',{...at(50,50),pointerId:7}))
    if(Math.abs(left())>1)return false
    $('#zoomReset').click()
    return !video.style.transform&&video.controls&&$('#zoomOut').disabled
  })()`))
  console.log('PASS: viewer zoom at pointer, drag limits and reset')
  await b("dlg.close()")
  await wait(()=>a("![...current.peers.values()][0].videoSender.track"),'unsubscribe')
  assert.ok(await a("!current.peers.values().next().value.mediaSender.track&&$('.liveInfo b').textContent.includes('0 人观看')"))
  await b("$('.watch').click()")
  await wait(()=>a("!![...current.peers.values()][0].videoSender.track"),'resume watching')
  await wait(()=>b("$('.viewer video')?.videoWidth>0"),'frames before stop')
  if(await b("!$('#pip').hidden")){
    await b("$('#pip').click()")
    await wait(()=>b("!!document.pictureInPictureElement||$('.viewerTools small').textContent.includes('暂不可用')"),'PiP before stopping')
  }
  await a("clearInterval(paint);toggleScreen()")
  await wait(()=>b("!dlg.open&&!$('.watch')&&!document.pictureInPictureElement&&!current.viewerCleanup"),'stop sharing and release PiP')
  assert.equal(await a("sharedTrack.readyState"),'ended')
  assert.equal(await a("systemTrack.readyState"),'ended')
  await a("synth.close()")
  await b.resize(390)
  await b(share)
  await wait(()=>b("$('.localPreview video')?.videoWidth===480"),'mobile preview')
  assert.ok(await b("$('.stopShare').getBoundingClientRect().right<=innerWidth&&$('.controls').getBoundingClientRect().bottom<=innerHeight"))
  await wait(()=>a("!!$('.watch')"),'reverse screen')
  await a("$('.watch').click()")
  await wait(()=>a("$('.viewer video')?.videoWidth===480"),'reverse frames')
  await wait(async()=>await a(mediaEnergy)>0.001,'reverse screen audio')
  await b("stopScreenAudio(current)")
  await wait(()=>a("$('.viewer video').muted&&$('.viewer video').videoWidth===480"),'audio-only stop')
  await b("clearInterval(paint);sharedTrack.dispatchEvent(new Event('ended'));synth.close()")
  await wait(()=>a("!dlg.open&&!$('.watch')"),'browser ended share')
  await b.resize(960)
  console.log('PASS: fullscreen, mobile preview, reverse sound, stop sound and native stop')
  await a("audioSettings()")
  await a("$('#testSpeaker').click()")
  await wait(()=>b("[...current.peers.values()][0].user.muted"),'local speaker test mutes outgoing mic')
  await a("dlg.close()")
  await wait(()=>a("current.muted&&!current.testing&&!current.track.enabled"),'close speaker test')
  await a("mic()")
  await a("current.track.dispatchEvent(new Event('ended'))")
  await wait(()=>a("current.muted&&!current.track&&!!$('.inputLost')&&![...current.peers.values()][0].sender.track"),'disconnected mic detached')
  await a("$('.inputLost').click()")
  await wait(()=>a("!$('#audioForm .primary').disabled"),'device recovery')
  await a("$('#audioForm').requestSubmit()")
  assert.ok(await a("current.muted&&!current.track"))
  await a("mic()")
  await wait(()=>a("current.track?.enabled&&!$('.inputLost')&&[...current.peers.values()][0].sender.track===current.track"),'manual microphone restore')
  console.log('PASS: speaker test privacy and manual mic recovery')
  await a("audioSettings()")
  await wait(()=>a("$('#micMeter').value>-80"),'microphone meter')
  await a("$('#audioForm').bitrate.value='24000';$('#audioForm').gate.checked=true;$('#audioForm').threshold.value=-60;$('#audioForm').requestSubmit()")
  await wait(()=>a("sound.gate&&current.activeVoice&&current.track.enabled"),'voice activation')
  await wait(()=>a("[...current.peers.values()][0].sender.getParameters().encodings[0].maxBitrate===24000"),'live voice rate')
  await wait(()=>b("[...current.peers.values()][0].sender.getParameters().encodings[0].maxBitrate===48000"),'initial voice rate')
  assert.ok(await a("[...current.peers.values()][0].mediaSender.getParameters().encodings[0].maxBitrate!==24000"))
  await a("current.probe.stop()")
  await wait(()=>a("!current.track.enabled"),'silence')
  console.log('PASS: network, on-demand screen video, concurrent audio, meter and voice gate')
  await a("audioSettings()")
  await a(`window.savedMic=current.track;window.originalGetMic=getMic;getMic=async o=>window.trialTrack=await originalGetMic(o);$('#recordMic').click()`)
  await wait(()=>a("window.trialTrack?.enabled&&current.testing&&current.muted&&!current.track.enabled"),'test only local capture')
  assert.ok(await a("[...current.peers.values()][0].sender.track===savedMic&&savedMic!==trialTrack"))
  await wait(()=>b("[...current.peers.values()][0].user.muted"),'mic test mutes outgoing voice')
  await a("dlg.close();getMic=originalGetMic")
  await wait(()=>a("trialTrack.readyState==='ended'&&!current.testing&&current.muted"),'dialog releases mic')
  await a("audioSettings()")
  await a("$('#audioForm').bitrate.value='auto';$('#audioForm').ptt.checked=true;$('#audioForm').noiseSuppression.checked=false;window.firstTrack=current.track;$('#audioForm').requestSubmit()")
  await wait(()=>a("!dlg.open"),'save audio settings')
  assert.equal(await a("sound.ptt && !sound.noiseSuppression && firstTrack.readyState==='ended' && !current.track.enabled"),true)
  await wait(()=>a("[...current.peers.values()][0].sender.getParameters().encodings[0].maxBitrate===64000"),'back to automatic bitrate')
  assert.ok(await a(`(()=>{
    const s={peers:new Map()},p={work:Promise.resolve(),pc:{}}
    for(const loss of [.1,undefined,undefined,undefined])adaptVoiceRate(s,p,{loss,capacity:900000})
    if(p.voiceTight)return false
    for(const loss of [.1,undefined])adaptVoiceRate(s,p,{loss,capacity:900000})
    if(!p.voiceTight||voiceRate(s,p)!==32000)return false
    for(let i=0;i<6;i++)adaptVoiceRate(s,p,{loss:0,capacity:900000})
    if(p.voiceTight||voiceRate(s,p)!==64000)return false
    // A low estimate is normal without a share, so it costs one step instead of two
    for(let i=0;i<2;i++)adaptVoiceRate(s,p,{loss:0,capacity:180000})
    if(voiceRate(s,p)!==48000)return false
    for(let i=0;i<2;i++)adaptVoiceRate(s,p,{loss:0,capacity:120000})
    if(voiceRate(s,p)!==32000)return false
    s.screen={};p.subscribed=true
    for(let i=0;i<8;i++)adaptVoiceRate(s,p,{loss:0,capacity:180000})
    return voiceRate(s,p)===32000
  })()`),'automatic voice rate steps down on a lossy link and returns')
  assert.ok(await a(`(()=>{
    const video={jitterBufferTarget:null},sound={jitterBufferTarget:null}
    const p={videoReceiver:video,mediaReceiver:sound,rtt:90}
    let last={id:'v',timestamp:0,nackCount:0,packetsLost:0,totalFreezesDuration:0}
    const sample=change=>{
      const next={...last,timestamp:last.timestamp+1000}
      for(const key in change)next[key]+=change[key]
      adaptSharePlayout(p,next,last)
      last=next
    }
    const both=target=>video.jitterBufferTarget===target&&sound.jitterBufferTarget===target
    sample({nackCount:3})
    sample({totalFreezesDuration:.4})
    if(!both(null))return false
    sample({nackCount:2,totalFreezesDuration:.4})
    if(!both(230))return false
    p.rtt=400
    sample({nackCount:2})
    if(!both(520))return false
    p.rtt=90
    for(let i=0;i<6;i++)sample({})
    if(!both(null))return false
    p.shareDetail=true
    sample({nackCount:2,totalFreezesDuration:.4})
    return both(null)
  })()`),'shared picture and sound wait together for retransmissions')
  console.log('PASS: voice-only bitrate and isolated mic test cleanup')
  if(await a('current.muted'))await a('mic()')
  await a("document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyV',bubbles:true}))")
  assert.equal(await a('current.track.enabled'),false)
  const press="document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyK',bubbles:true}))"
  await a("$('.peerMore').click()")
  await a(press)
  assert.equal(await a('current.track.enabled'),false)
  await a("$('#peerMenu .dismiss').click()")
  await a(press)
  assert.ok(await a('current.track.enabled'))
  await wait(()=>b('![...current.peers.values()][0].user.muted'),'talk')
  await a("window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyK'}))")
  assert.equal(await a('current.track.enabled'),false)
  await a(press)
  await a("window.dispatchEvent(new Event('blur'))")
  assert.equal(await a('current.track.enabled'),false)
  await a('chat()')
  await a(press)
  assert.equal(await a('current.track.enabled'),false)
  await a('dlg.close()')
  console.log('PASS: settings, track replacement, push-to-talk, blur and chat safety')
  await a("$('.volume').value=35;$('.volume').dispatchEvent(new Event('input'))")
  assert.equal(await a("$('audio').volume"),0.35)
  await a('mic()')
  await wait(()=>b('[...current.peers.values()][0].user.muted'),'mute')
  assert.equal(await a('current.track.enabled'),false)
  await b("chat();$('#panel input').value='<hi>';$('#panel form').requestSubmit();dlg.close()")
  await wait(()=>a("current.log[0]?.text==='<hi>'"),'chat')
  await wait(()=>b("current.log[0]?.text==='<hi>'"),'own chat echo')
  assert.ok(await a("Number.isSafeInteger(current.log[0].created)&&current.log[0].created>0"))
  assert.equal(await a("current.log[0].created"),await b("current.log[0].created"))
  assert.equal(await b('current.unread'),0)
  assert.equal(await a('current.unread'),1)
  const attachImage=(submit=true,width=135)=>`(async()=>{
    const canvas=document.createElement('canvas')
    canvas.width=${width};canvas.height=90
    const blob=await new Promise(done=>canvas.toBlob(done))
    const dt=new DataTransfer()
    dt.items.add(new File([blob],'测试 图片.png',{type:'image/png'}))
    const picker=document.querySelector('.composer input[type=file]')
    picker.files=dt.files
    picker.dispatchEvent(new Event('change'))
    $('.emojiToggle').click()
    $('.emojiPicker button').click()
    if($('.draftFile').hidden||!$('#panel form input').value.includes('👍'))throw Error('draft')
    if(${submit})$('#panel form').requestSubmit()
    else dlg.close()
  })()`
  await b("chat()")
  await b(attachImage())
  await wait(()=>a("current.log.at(-1)?.file?.mime==='image/png'&&current.log.at(-1).text==='👍'"),'temporary attachment')
  assert.ok(await b("$('.emojiPicker').hidden&&$('.emojiToggle').getAttribute('aria-expanded')==='false'"))
  await a("chat();$('.fileCard').click()")
  await wait(()=>a("$('.photoViewer img')?.naturalWidth===135"),'room attachment preview')
  await a("$('.photoViewer').close();dlg.close()")
  await b("$('.messageMore').click();$('.messageMenu [data-op=edit]').click();$('.messageMenu input').value='改过的文字';$('.messageMenu form').requestSubmit()")
  await wait(()=>a("current.log[0].text==='改过的文字'&&current.log[0].edited"),'live edit')
  await a("chat();$('.messageMore').click();$('.messageMenu [data-op=react]').click()")
  await wait(()=>b("!!$('#messages .vote')"),'reaction')
  await a("$('.messageMore').click();$('.messageMenu [data-op=reply]').click();$('#panel input').value='回复内容';$('#panel form').requestSubmit()")
  await wait(()=>b("$('#messages .quote')?.textContent.includes('改过的文字')"),'quote')
  await b("$('#messages .quote').click()")
  await wait(()=>b("$('.contextViewer .focusMessage')?.textContent.includes('改过的文字')"),'jump from temporary reply')
  await b("$('.contextViewer button').click()")
  await wait(()=>b("!$('.contextViewer')"),'temporary context closes')
  await b("$('.findChat').click();$('.searchChat').value='回复内容';$('.searchChat').oninput()")
  assert.equal(await b("document.querySelectorAll('#messages .chatRow').length"),1)
  await b("$('.findChat').click();$('.messageMore').click();$('.messageMenu [data-op=remove]').click();$('.messageMenu form').requestSubmit()")
  await wait(()=>a("$('#messages .quote')?.textContent==='消息已撤回'&&!$('#messages').textContent.includes('改过的文字')"),'withdraw and clear quote')
  await a('dlg.close()')
  console.log('PASS: live edit, reactions, reply, search and withdrawal')
  await b(attachImage(false))
  assert.ok(await b("$('.draftFile').hidden&&!$('.draftFile img').hasAttribute('src')"))
  await a("setDeaf(true)")
  assert.ok(await a("$('audio').muted"))
  await a('window.oldTrack=current.track;leave(current)')
  assert.equal(await a('oldTrack.readyState'),'ended')
  await wait(()=>b('current.peers.size===0'),'leave')
  console.log('PASS: voice, mute, chat, deafen, leave')
  await b('leave(current)')
  await b.resize(390)
  const submit=async(run,op,fields)=>{
    await run(`editor('${op}');for(const [k,v] of Object.entries(${JSON.stringify(fields)}))$('#editor').elements.namedItem(k).value=v;$('#editor').requestSubmit()`)
    await wait(()=>run('!waiting&&!dlg.open'),'form '+op)
  }
  await a(`editor('login');{
    const form=$('#editor')
    form.elements.login.value='TestUser'
    authCountdown(form,{retryAfter:2,perLogin:true,message:'请稍后重试'},'testuser')
  }`)
  assert.ok(await a("$('#editor .primary').disabled&&$('#editor .primary').textContent.includes('秒后重试')"))
  await a("$('#editor').elements.login.value='another';$('#editor').elements.login.dispatchEvent(new Event('input'))")
  assert.ok(await a("!$('#editor .primary').disabled"))
  await a("$('#editor').elements.login.value='TESTUSER';$('#editor').elements.login.dispatchEvent(new Event('input'))")
  assert.ok(await a("$('#editor .primary').disabled"))
  await wait(()=>a("!$('#editor .primary').disabled&&!$('#editorError').textContent"),'login cooldown ends')
  await a("dlg.close()")
  console.log('PASS: login cooldown, account switch and automatic recovery')
  for(const [run,nick] of [[a,'Alice'],[b,'Bob']]){
    await submit(run,'register',{login:nick,nick,pass:'test-password',password:'test-only-room-passcode'})
  }
  await b(`history.replaceState(null,'','${room}');home()`)
  assert.ok(await b("$('.entry').textContent.includes('我的服务器')"))
  await b("history.replaceState(null,'',location.pathname);dashboard()")
  await submit(a,'create',{label:'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'})
  await submit(a,'channel',{category:'Game',label:'Team'})
  await submit(a,'profile',{nick:'Alex',color:4})
  await a(`(async()=>{
    editor('profile')
    const canvas=document.createElement('canvas')
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#5a85be';ctx.fillRect(0,0,300,150)
    const blob=await new Promise(done=>canvas.toBlob(done))
    const transfer=new DataTransfer()
    transfer.items.add(new File([blob],'test.png',{type:'image/png'}))
    $('#picture').files=transfer.files
    await $('#picture').onchange()
    $('#editor').requestSubmit()
  })()`)
  await wait(()=>a("!dlg.open&&$('.desk .avatar img')?.naturalWidth===128"),'avatar upload')
  await a.resize(1100)
  await a("$('.categoryHead').click();dashboard()")
  assert.ok(await a("$('.categoryRows').hidden&&$('.categoryHead').getAttribute('aria-expanded')==='false'"))
  await a("$('#findChannel').value='语音大厅';$('#findChannel').oninput()")
  assert.ok(await a("!$('.categoryRows').hidden&&document.querySelectorAll('[data-channel]').length===1"))
  await a("$('#findChannel').value='game';$('#findChannel').oninput()")
  assert.ok(await a("$('.room span').textContent==='Team'"))
  await a("$('#findChannel').value='';$('#findChannel').oninput();$('.categoryHead').click()")
  await a("document.querySelector('[data-channel]').scrollIntoView({block:'center'})")
  await a.dragChannel()
  await wait(()=>a("!waiting&&activeSpace().channels[0].label==='休息室'&&!current"),'drag channel')
  await a("document.querySelector('[data-channel]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true}))")
  await wait(()=>a("!waiting&&activeSpace().channels[0].label==='语音大厅'"),'keyboard sort')
  console.log('PASS: channel drag and keyboard order')
  await a("document.querySelectorAll('.channelSettings')[2].click()")
  await wait(()=>a("!!$('#accessForm')"),'open channel settings')
  await a("$('#accessForm select').value='password';$('#accessForm select').onchange();$('#accessForm input').value='room-test';$('#accessForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&activeSpace().channels[2].access==='password'"),'set channel password')
  const invite=await a("editor('invite');$('#share').value")
  await a('dlg.close()')
  await submit(b,'accept',{invite})
  await b("editor('profile')")
  assert.deepEqual(await b("[$('.desk h3').textContent,$('dialog h3').textContent]"),['我的服务器','个人资料'])
  await b('dlg.close()')
  await submit(b,'profile',{nick:'abcdefghijklmnopqrstuvwx',color:0})
  assert.ok(await b('document.documentElement.scrollWidth<=innerWidth&&main.scrollWidth<=main.clientWidth'))
  for(const run of [a,b]){
    await run("document.querySelectorAll('[data-channel]')[2].click()")
    if(run===b){
      await b("$('#channelPassword input').value='incorrect';$('#channelPassword').requestSubmit()")
      await wait(()=>b("dlg.open&&$('#channelPassword p')?.textContent.includes('不正确')"),'wrong password retry')
      await b("$('#channelPassword input').value='room-test';$('#channelPassword').requestSubmit()")
    }
    await wait(()=>run("!!current?.key&&current.title==='Team'"),'join fixed channel')
  }
  await wait(()=>b("current.peers.size===1&&[...current.peers.values()][0].user.name==='Alex'"),'profile in channel')
  await wait(()=>b("$('.people .avatar img')?.naturalWidth===128"),'remote avatar')
  for(const nick of ['Alex更新','Alex']){
    assert.equal(await a("post('/account',{op:'profile',nick:"+JSON.stringify(nick)+",color:4}).then(r=>r.status)"),200)
    await wait(async()=>await b("$('.person[data-peer-id] .nickname').textContent")===nick,'remote live profile')
    assert.equal(await a("$('.person:not([data-peer-id]) .nickname').textContent"),nick+'（我）')
  }
  await b("mic()")
  await wait(()=>b("!!current.track&&!current.muted"),'unmute before channel silence')
  await b("$('.peerMore').click();$('#peerMenu .localMute').click();setDeaf(true);setDeaf(false)")
  assert.ok(await b("[...current.peers.values()][0].audio.muted&&!$('.quickSilence')&&$('#peerMenu').getBoundingClientRect().right<=innerWidth"))
  await b("$('#peerMenu .localMute').click();$('#peerMenu .dismiss').click()")
  assert.ok(await b("![...current.peers.values()][0].audio.muted"))
  await a("$('.person[data-peer-id]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:230,clientY:200}))")
  await wait(()=>a("!!$('.quickSilence')"),'right click actions')
  await a("$('#peerMenu input').value='64';$('#peerMenu input').oninput();$('.quickSilence').click()")
  await wait(()=>a("!waiting&&!$('#peerMenu')"),'quick moderation sent')
  assert.equal(await a("[...current.peers.values()][0].audio.volume"),.64)
  assert.ok(await a("JSON.parse(localStorage.getItem('echo.volumes'))[[...current.peers.values()][0].user.account]===.64"))
  await a("manageChannel(current.channel)")
  await wait(()=>b("current.silenced&&current.muted&&!current.track.enabled"),'live server silence')
  await wait(()=>a("[...current.peers.values()][0].audio.muted&&$('#panel [data-target]').textContent==='解除禁言'"),'remote audio muted')
  await b("mic();chat()")
  assert.ok(await b("current.muted&&$('#panel form').hidden"))
  await a("$('#panel [data-target]').click()")
  await wait(()=>b("!current.silenced&&current.muted&&!$('#panel form').hidden"),'lift without auto unmute')
  await b("dlg.close()")
  await a("dlg.close()")
  console.log('PASS: channel password retry, live silence and lift')
  await a(`chat();{
    const dt=new DataTransfer()
    dt.items.add(new File(['hello from Echo'],'echo-note.txt',{type:'text/plain'}))
    const picker=$('.composer input[type=file]')
    picker.files=dt.files
    picker.dispatchEvent(new Event('change'))
    $('#panel form').requestSubmit()
  }`)
  await wait(()=>b("current.log.at(-1)?.file?.filename==='echo-note.txt'"),'channel file')
  await b('chat()')
  await b.checkDownload()
  await b('dlg.close()')
  await a('dlg.close()')
  console.log('PASS: fixed channel upload and downloaded file contents')
  await a("$('#findChannel').focus();$('#findChannel').value='abcdefghijklmnop';$('#findChannel').oninput();render()")
  await a("refreshRoster()")
  assert.ok(await a("document.activeElement===$('#findChannel')&&$('#findChannel').value==='abcdefghijklmnop'&&document.querySelectorAll('[data-channel]').length===1"))
  await a("$('#findChannel').value='';$('#findChannel').oninput();chat()")
  await a("$('#panel form input').value='频道草稿';$('#panel form input').dispatchEvent(new Event('input'));$('.chatEar').click()")
  assert.ok(await a("current.deaf&&$('#chatCall small').textContent.includes('关闭收听')&&dlg.scrollWidth<=dlg.clientWidth"))
  await a("$('.chatEar').click();dlg.close();chat()")
  assert.ok(await a("!current.deaf&&$('#panel form input').value==='频道草稿'"))
  await a("dlg.close()")
  console.log('PASS: channel filtering, collapse, search focus and chat controls')
  await a("networkInfo();$('#qualityCaptureControls').open=true;$('#toggleQualityCapture').click();dlg.close()")
  await wait(()=>a("current.qualityCapture.rows.size>0"),'diagnostic samples before connection interruption')
  await a("window.previous=current.id;post('/event',{key:current.key,type:'leave'}).then(r=>r.status)")
  await wait(()=>a("!!current?.key&&current.id!==previous&&current.muted&&!current.screen&&current.peers.size===1"),'automatic reconnect')
  await wait(()=>b("current.peers.size===1&&[...current.peers.values()][0].pc.connectionState==='connected'"),'reconnected peer')
  assert.ok(await a("!current.qualityCapture&&current.qualityResults?.[0].report.includes('连接中断')"))
  assert.ok(await a("[...current.peers.values()][0].audio.volume===.64&&$('.volume').value==='64'"),'volume survives a reconnect')
  console.log('PASS: avatar thumbnail and muted automatic reconnect')
  assert.ok(await b("$('.controls').getBoundingClientRect().right<=innerWidth"))
  assert.ok(await b("$('.roomInfo small').scrollWidth>$('.roomInfo small').clientWidth&&getComputedStyle($('.roomInfo small')).textOverflow==='ellipsis'"))
  assert.ok(await b("$('.nickname').scrollWidth>$('.nickname').clientWidth && $('.identity svg').getBoundingClientRect().right<=$('.person').getBoundingClientRect().right"))
  await b("$('.menu').click()")
  await a("send(current,{type:'mute',muted:false})")
  await wait(()=>b("![...current.peers.values()][0].user.muted"),'remote unmute')
  assert.equal(await b("main.classList.contains('open')&&$('aside').getBoundingClientRect().width>0"),true)
  await b("$('.close').click()")
  assert.ok(await b("!main.classList.contains('open')"))
  assert.deepEqual(await b("[...document.querySelectorAll('nav button')].map(el=>el.textContent)"),['频道视图','专注模式'])
  await b("document.querySelectorAll('nav button')[1].click()")
  assert.ok(await b("main.classList.contains('focus')"))
  await b("document.querySelectorAll('nav button')[0].click()")
  assert.ok(await b("main.classList.contains('grid')"))
  await b("document.querySelectorAll('nav button')[1].click();$('.menu').click()")
  assert.ok(await b("$('.me .avatar').offsetWidth===$('.me .avatar').offsetHeight"))
  await b.resize(900)
  await b("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))")
  assert.ok(await b("main.classList.contains('open')&&$('aside').scrollWidth<=$('aside').clientWidth"))
  await b.resize(390)
  await a("document.querySelector('[data-channel]').click()")
  await wait(()=>a("current?.title==='语音大厅'&&!!current.key"),'switch channel')
  await wait(()=>b("current.peers.size===0"),'previous channel emptied')
  console.log('PASS: register, profile, server, invite, categories and channel switching')
  await a("openFriends();$('#requestFriend input').value='bob';$('#requestFriend').requestSubmit()")
  await wait(()=>a("contacts[0]?.status==='sent'"),'request sent')
  await b("$('.friendsLink').click()")
  await wait(()=>b("contacts[0]?.status==='received'"),'request received')
  await b("$('#contactList button').click()")
  await wait(()=>b("contacts[0]?.status==='friend'"),'accepted')
  await a("refreshFriends(true)")
  await a("$('.openDm').click()")
  assert.ok(await a("$('#writeDm input').value===''&&!!$('#chatCall')"))
  await a("$('#writeDm input').value='<hello>';$('#writeDm input').dispatchEvent(new Event('input'));$('#writeDm').requestSubmit()")
  await wait(()=>a("!!$('.bubble.own')"),'private send')
  assert.ok(await a("![...chatDrafts.keys()].some(k=>k.startsWith('dm:'))&&[...chatDrafts.values()].includes('频道草稿')"))
  await b("refreshFriends(true)")
  assert.equal(await b('contacts[0].unread'),1)
  assert.ok(await b("$('.menu').classList.contains('hasUpdates')&&$('.friendCount').textContent==='1'"))
  await b("$('.openDm').click()")
  await wait(()=>b("$('#thread').textContent.includes('<hello>')"),'private receive')
  assert.equal(await b("document.querySelectorAll('#thread .chatDate').length"),1)
  assert.ok(await b("$('#thread .chatTime').dateTime.endsWith('Z')"))
  assert.ok(await b("!$('#thread hello')&&$('#panel').scrollWidth<=$('#panel').clientWidth&&current.log.length===1&&current.log[0].file.filename==='echo-note.txt'"))
  await a(attachImage())
  await wait(()=>a("!!$('#thread .fileCard')"),'sent image')
  await a(attachImage(true,720))
  await wait(()=>a("document.querySelectorAll('#thread .fileCard').length===2"),'second image')
  await b('loadThread()')
  await b("$('#thread .fileCard').click()")
  await wait(()=>b("$('.photoViewer img')?.naturalWidth===135"),'private image preview')
  await b("$('.photoNext').click()")
  await wait(()=>b("$('.photoViewer img')?.naturalWidth===720"),'next image')
  await b("$('.photoZoom').click()")
  assert.ok(await b("$('.photoStage').scrollWidth>$('.photoStage').clientWidth&&!$('.photoViewer .saveFile').hidden"))
  await b("$('.photoZoom').click();$('.photoPrev').click()")
  await wait(()=>b("$('.photoViewer img')?.naturalWidth===135"),'previous image')
  await a("loadThread('预览期间的新消息')")
  await b('loadThread()')
  assert.ok(await b("$('#thread').dataset.read!==$('#thread').dataset.last"))
  assert.ok(await b("$('.photoViewer').scrollWidth<=$('.photoViewer').clientWidth&&$('#panel').scrollWidth<=$('#panel').clientWidth"))
  await b("$('.photoViewer').close();$('.findChat').click();$('.searchChat').value='hello';$('.searchChat').oninput()")
  await a("loadThread('搜索期间的新消息')")
  await b('loadThread()')
  assert.ok(await b("$('#thread').dataset.read!==$('#thread').dataset.last&&!$('#thread').textContent.includes('搜索期间')"))
  await b("$('.findChat').click()")
  await b("$('#thread .messageMore').click()")
  await a("loadThread('操作菜单期间的新消息')")
  await b('loadThread()')
  assert.ok(await b("$('#thread').dataset.read!==$('#thread').dataset.last"))
  await b("$('.messageMenu [data-op=react]').click()")
  await wait(()=>b("!!$('#thread .vote')"),'DM reaction')
  await a("loadThread()")
  assert.ok(await a("!!$('#thread .vote')"))
  console.log('PASS: room and private image, emoji, mobile preview')
  await a("dlg.close();refreshRoster()")
  await a("openStorage()")
  await wait(()=>a("$('.storageFiles')?.textContent.includes('echo-note.txt')"),'storage lists channel attachment')
  await a("[...document.querySelectorAll('.storageFile')].find(row=>row.textContent.includes('echo-note.txt')).querySelector('input').click();$('.storagePanel [data-action=ask]').click()")
  assert.ok(await a("!$('.storageConfirm').hidden"))
  await a("$('.storagePanel [data-action=delete]').click()")
  await wait(()=>a("$('.storageStatus')?.textContent==='已移除 1 个附件'"),'storage cleanup')
  await wait(()=>b("current.log.some(message=>message.fileRemoved&&!message.file)"),'live attachment removal')
  await a("$('.storagePanel [data-action=close]').click()")
  console.log('PASS: storage totals, confirmed cleanup and live attachment removal')
  await wait(()=>a("$('.channelTree').textContent.includes('abcdefghijklmnopqrstuvwx')"),'live roster')
  await b("dlg.close();mic()")
  await wait(()=>b("!current.muted"),'unmute before moving')
  await a("manageChannel(current.channel)")
  await a("$('#panel [data-target]').click()")
  await wait(()=>a("!waiting&&$('#panel [data-target]').textContent==='解除禁言'"),'set destination mute')
  await a("dlg.close();manageChannel(activeSpace().channels[2].id)")
  await a("$('.transferRow select').selectedIndex=1;$('.transferRow select').onchange();$('.transferRow button').click()")
  await wait(()=>b("current?.title==='语音大厅'&&current.key&&current.silenced&&current.muted&&!current.track&&!current.screen"),'move to lobby muted')
  await wait(()=>a("current.peers.size===1&&!dlg.open&&!waiting"),'moved member reconnected')
  await a("manageChannel(current.channel)")
  await a("document.querySelectorAll('[data-step]')[1].click()")
  await wait(()=>a("!dlg.open&&activeSpace().channels[1].id===current.channel"),'reorder without hangup')
  await b("refreshRoster()")
  await wait(()=>b("activeSpace().channels[1].id===current.channel&&current.peers.size===1"),'remote order')
  console.log('PASS: live roster, move with mic off, category sorting')
  await b("$('.peerMore').click();$('.quickDm').click()")
  await wait(()=>b("!!$('#thread')"),'quick private chat')
  await b("dlg.close()")
  console.log('PASS: member actions, local mute, channel silence, private message')
  const originalPeer=await b("current.id")
  await a("editAnnouncement();$('#announcementForm textarea').value='<hello> 集合';$('#announcementForm textarea').oninput();$('#announcementForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&!!$('.pinned')"),'publication')
  await b("refreshRoster()")
  assert.ok(await b("$('.pinned span').textContent==='<hello> 集合'&&!$('.pinned hello')"))
  await b("$('.pinned').click()")
  assert.ok(await b("$('.fullBulletin').textContent==='<hello> 集合'&&!$('#announcementForm')"))
  await b("dlg.close()")
  await a("editBadges()")
  await a.resize(320)
  assert.ok(await a("dlg.scrollWidth<=dlg.clientWidth&&$('#badgeForm [name=label]').clientWidth>=125"))
  await a.resize(1100)
  await a("$('#badgeForm [name=label]').value='先锋';$('#badgeForm [name=color]').value='2';$('#badgeForm [value=audit]').click();document.querySelectorAll('#badgeForm [name=members]')[1].click();$('#badgeForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&!!$('.listeners .tone2')"),'badge assigned')
  await b('refreshRoster()')
  assert.ok(await b("$('.listeners .roleTag').textContent==='先锋'&&activeSpace().role==='member'"))
  await a("manageChannel(current.channel)")
  await a("$('#renameForm input').value='周末小队';$('#renameForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&current.title==='周末小队'"),'rename')
  await b('refreshRoster()')
  await wait(()=>b("current.title==='周末小队'&&current.peers.size===1&&current.silenced"),'live title updated')
  assert.equal(await b("current.id"),originalPeer)
  console.log('PASS: announcement, custom badge and live channel rename')
  await a("chat();$('.mentionPick').click();document.querySelector('[data-login=bob]').click()")
  assert.ok(await a("$('#panel form input').value.includes('@bob')"))
  await a("$('#panel form').requestSubmit()")
  await wait(()=>b("current.unread>0&&current.mentions===1"),'unread mention')
  await a("Array.from(document.querySelectorAll('#messages .messageMore')).at(-1).click();$('.messageMenu [data-op=pin]').click()")
  await wait(()=>b("current.log.at(-1)?.pinned"),'live pin')
  await b("chat();$('.pins').click()")
  assert.ok(await b("$('#messages').pinsOnly&&$('#messages').innerText.includes('@我')&&$('#messages').innerText.includes('置顶')"))
  await b("$('.pins').click()")
  await wait(()=>b("current.unread===0"),'read while silenced')
  await b("dlg.close()")
  await a("dlg.close()")
  console.log('PASS: mention picker, live pin filter and channel read receipts')
  await a(`(async()=>{
    for(let i=0;i<55;i++){
      const response=await post('/event',{key:current.key,type:'chat',text:'page-'+i})
      if(!response.ok)throw Error('history fixture')
    }
  })()`)
  await wait(()=>b("current.log.at(-1)?.text==='page-54'&&current.hasMore"),'channel overflow')
  await b("chat()")
  await wait(()=>b("$('.unreadDivider')?.nextElementSibling.textContent.includes('page-0')"),'first unread outside channel latest page')
  assert.ok(await b("current.unread>=55&&!!$('.loadNewer')&&$('#messages').scrollTop>0"))
  await b("$('.loadNewer').click()")
  await wait(()=>b("!$('.loadNewer')&&$('#messages').textContent.includes('page-54')"),'continue past the first unread page')
  await b("$('.findChat').click();$('.searchChat').value='PAGE-0';$('.searchChat').oninput()")
  await wait(()=>b("$('#messages').textContent.includes('page-0')"),'server search before current page')
  assert.ok(await b("current.log.length===50&&!current.log.some(m=>m.text==='page-0')"))
  await b("$('#messages .contextLink').click()")
  await wait(()=>b("$('.contextViewer .focusMessage')?.textContent.includes('page-0')"),'context for unloaded channel message')
  assert.ok(await b("$('.contextViewer').textContent.includes('page-1')&&$('.contextViewer').scrollWidth<=$('.contextViewer').clientWidth"))
  await b("$('.contextViewer button').click()")
  await wait(()=>b("!$('.contextViewer')&&$('.searchChat').value==='PAGE-0'&&$('#messages').textContent.includes('page-0')"),'return to search results')
  await b("$('.findChat').click();dlg.close()")
  await b("{ editChannelNotification(current.channel);const box=document.querySelector('dialog[aria-label=频道通知]');box.querySelector('select').value='muted';box.querySelector('form').requestSubmit() }")
  await wait(()=>b("activeSpace().channels.find(c=>c.id===current.channel).notification==='muted'"),'channel muted')
  await b("$('#alertToast').hidden=true")
  await a("post('/event',{key:current.key,type:'chat',text:'muted @bob'}).then(r=>r.ok)")
  await wait(()=>b("current.log.at(-1)?.text==='muted @bob'"),'muted message delivered')
  assert.ok(await b("$('#alertToast').hidden&&current.unread>0&&current.mentions>0"))
  await b("chat();$('.pins').click()")
  await wait(()=>b("$('#messages').pinsOnly&&$('#messages').innerText.includes('@我')"),'old pin outside newest page')
  assert.equal(await b("current.log.length"),50)
  await b("$('.pins').click()")
  await wait(()=>b("!$('#messages').unreadPending"),'channel view available again')
  await b("$('.jumpLatest').click();$('#messages').scrollTop=0;$('.loadHistory').click()")
  await wait(()=>b("!current.hasMore&&current.log.some(m=>m.pinned)"),'channel earlier page')
  assert.ok(await b("$('#messages').scrollTop>0&&new Set(current.log.map(m=>m.mid)).size===current.log.length"))
  assert.deepEqual(await b(`(()=>{
    const area=$('#messages')
    const fixture=[
      {name:'旧消息',text:'旧记录'},
      {name:'A',text:'前一天',created:new Date(2025,11,31,23,59).getTime()},
      {name:'A',text:'新的一天',created:new Date(2026,0,1,0,1).getTime()},
      {name:'A',text:'同一天',created:new Date(2026,0,1,12,34).getTime()}
    ]
    area.draw(fixture)
    const found=[...area.querySelectorAll('.chatDate,.chatTime')].map(el=>el.textContent.trim())
    area.draw(current.log)
    return found
  })()`),['日期未知','2025年12月31日','23:59','2026年1月1日','00:01','12:34'])
  await b(`{
    const row=[...$('#messages').querySelectorAll('.chatRow')].find(row=>row.textContent.endsWith('page-0'))
    window.markedChannel=row.dataset.messageId
    row.querySelector('.messageMore').click()
    $('.messageMenu [data-op=markUnread]').click()
  }`)
  await wait(()=>b("!dlg.open&&String(current.firstUnread)===markedChannel"),'channel marked by silenced reader')
  await b("chat()")
  await wait(()=>b("$('.unreadDivider')?.nextElementSibling.dataset.messageId===markedChannel"),'channel resumes at marked message')
  await b("dlg.close()")
  await b("document.querySelector('.channelRow:has(.room.active) .channelNotify').click();$('#notifyEditor .readAllAction').click()")
  await wait(()=>b("$('#notifyEditor [role=status]').textContent==='已全部标为已读'&&current.unread===0&&current.mentions===0&&current.marked===null&&!dlg.open"),'channel mark all read without opening chat')
  await b("$('#notifyEditor .cancel').click()")
  await wait(()=>b("!$('#notifyEditor')"),'close read channel options')
  await a("post('/event',{key:current.key,type:'chat',text:'收件箱测试 @bob'}).then(response=>response.ok)")
  await b("$('.inboxLink').click();$('#unreadInbox [data-filter=mentions]').click()")
  await wait(()=>b("$('.inboxItem[data-row=\"channel:'+current.channel+'\"]')?.textContent.includes('提及我')"),'inbox lists unread mention')
  await b("$('.inboxItem[data-row=\"channel:'+current.channel+'\"] [data-action=read]').click()")
  await wait(()=>b("!$('.inboxItem[data-row=\"channel:'+current.channel+'\"]')&&current.unread===0&&!dlg.open"),'clear channel from inbox')
  await a("post('/event',{key:current.key,type:'chat',text:'批量提及 @bob'}).then(response=>response.ok)")
  await a("socialRequest({action:'send',target:contacts[0].id,text:'筛选保留的私信'})")
  await b("$('#unreadInbox [data-action=refresh]').click()")
  await wait(()=>b("!!$('.inboxItem[data-row=\"channel:'+current.channel+'\"]')&&!$('#unreadInbox [data-action=readAll]').disabled"),'bulk read ready on mentions filter')
  await b("$('#unreadInbox [data-action=readAll]').click()")
  await wait(()=>b("$('#unreadInbox .inboxStatus').textContent==='已将 1 个会话标为已读'&&$('#unreadInbox [data-action=readAll]').disabled&&current.unread===0"),'bulk read clears mentions only')
  await b("$('#unreadInbox [data-filter=dm]').click()")
  assert.ok(await b("!!$('.inboxItem[data-row=\"dm:'+contacts[0].id+'\"]')"))
  await b("$('#unreadInbox [data-action=readAll]').click()")
  await wait(()=>b("contacts[0].unread===0&&!$('.inboxItem')"),'bulk read clears private filter')
  await b("$('#unreadInbox [data-action=close]').click()")
  await wait(()=>b("!$('#unreadInbox')"),'inbox closes')
  console.log('PASS: full history, scroll retention and pin outside latest 50')
  await a("manageChannel(current.channel)")
  assert.ok(await a("$('#channelLimit option').disabled"))
  await a("$('#channelLimit').value='2';$('#capacityForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&$('.roomInfo small').textContent.includes('2 / 2')"),'save capacity')
  await b("refreshRoster()")
  await wait(()=>b("$('.roomInfo small').textContent.includes('2 / 2')&&!!$('.auditButton')"),'capacity and delegated permission sync')
  await b("$('.auditButton').click()")
  await wait(()=>b("$('#auditList')?.textContent.includes('修改人数上限')"),'delegated audit')
  assert.ok(await b("!$('#auditList').textContent.includes('room-test')&&!$('#auditList').textContent.includes('集合')"))
  await a("editBadges()")
  await a("$('#badgeForm select').selectedIndex=1;$('#badgeForm select').onchange();$('#badgeForm [value=audit]').click();$('#badgeForm').requestSubmit()")
  await wait(()=>a("!dlg.open&&!waiting"),'revoke audit')
  await b("refreshRoster()")
  await wait(()=>b("!$('.auditButton')&&!dlg.open&&!$('#auditList')"),'removed audit access')
  console.log('PASS: capacity, delegated audit access and revocation')
  await a("$('.peerMore').click()")
  await wait(()=>a("!!$('.quickAdmin select')"),'quick transfer options')
  await a.resize(320)
  await wait(()=>a("$('#peerMenu').getBoundingClientRect().right<=innerWidth&&$('#peerMenu').getBoundingClientRect().left>=0"),'member menu after resize')
  await a.resize(1100)
  await a("$('.quickAdmin select').selectedIndex=1;$('.quickAdmin select').onchange();$('.quickAdmin select').nextElementSibling.click()")
  await wait(()=>b("current?.key&&current.title==='休息室'&&current.muted&&!current.silenced"),'quick move member')
  await wait(()=>a("!waiting&&!$('#peerMenu')&&current.peers.size===0"),'closed member menu')
  await b("chat();$('#panel form input').value='离开时清除';$('#panel form input').dispatchEvent(new Event('input'))")
  assert.ok(await b("chatDrafts.has('channel:'+current.channel)&&dlg.scrollWidth<=dlg.clientWidth"))
  console.log('PASS: quick screen viewing and member transfer')
  await a("leave(current);act({op:'state'})")
  await a("act({op:'kick',space:activeSpace().id,target:contacts[0].id})")
  await wait(()=>b("!current&&!dlg.open&&accountState.spaces.length===0"),'disconnect removed member')
  assert.ok(await b("![...chatDrafts.keys()].some(k=>k.startsWith('channel:'))"))
  await b("act({op:'accept',invite:"+JSON.stringify(await a('activeSpace().invite'))+"})")
  await wait(()=>b('accountState.spaces.length===1'),'removed member returns by invite')
  await a("act({op:'state'})")
  await wait(()=>a('activeSpace().people.length===2'),'returned member listed')
  await a("window.savedConfirm=confirm;confirm=()=>true;editor('people')")
  await a("[...document.querySelectorAll('.manageRow button')].find(button=>button.textContent==='封禁').click()")
  await wait(()=>a("dlg.open&&$('.banList summary')?.textContent==='已封禁 1'"),'ban list')
  await wait(()=>b("accountState.spaces.length===0&&$('#notice')?.textContent.startsWith('你已不在')"),'banned member leaves without refreshing')
  await b("act({op:'accept',invite:"+JSON.stringify(await a('activeSpace().invite'))+"})")
  await wait(()=>b("!waiting&&/封禁/.test($('#editorError')?.textContent||$('#notice').textContent)"),'banned invite is refused')
  await a("$('.banList').open=true;$('.banList button').click()")
  await wait(()=>a("dlg.open&&!$('.banList')&&activeSpace().bans.length===0"),'ban lifted')
  await a('confirm=savedConfirm;dlg.close()')
  // Browsers slow timers to one a minute in the background, so news must arrive without any timer
  await b(`Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));
    window.savedTimers=[setTimeout];window.heldUnread=contacts[0].unread`)
  await wait(()=>b('followed.live&&followed.space===activeSpace()?.id'),'background page keeps listening')
  await b('window.setTimeout=()=>0')
  await a("socialRequest({action:'send',target:contacts[0].id,text:'后台消息'}).then(()=>1)")
  await wait(()=>b('contacts[0].unread>heldUnread'),'message reaches a background page without timers')
  assert.ok(await b('followed.live'))
  await b("window.setTimeout=savedTimers[0];delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
  console.log('PASS: friend request, approval, private chat during call, unread count and member removal')
  await a("openFriends();$('.dial').click()")
  await wait(()=>a('callBox.open&&!pendingCall.incoming'),'dial')
  await b("refreshFriends(true)")
  await wait(()=>b("callBox.open&&pendingCall.incoming"),'ring')
  await b("$('.decline').click()")
  await wait(()=>a("!callBox.open&&!current"),'declined')
  await b("changeLink('settings',contacts[0].id,undefined,{alias:'<搭档>',group:'',muted:false})")
  await a("$('.dial').click()")
  await wait(()=>a('callBox.open'),'redial')
  await b("refreshFriends(true)")
  await wait(()=>b("callBox.open"),'second ring')
  assert.ok(await b('callBox.scrollWidth<=callBox.clientWidth'))
  assert.equal(await b("$('#callBox h3').textContent"),'<搭档>')
  await b("$('.answer').click()")
  for(const run of [a,b]){
    await wait(()=>run("!!current?.direct&&current.peers.size===1&&[...current.peers.values()][0].pc.connectionState==='connected'"),'private voice connected')
    assert.ok(await run("current.muted&&!current.track&&!document.querySelector('[title=邀请朋友]')&&!location.hash"))
    await run('sound.ptt=false;sound.gate=false;mic()')
  }
  assert.deepEqual(await b("[current.title,$('.person[data-peer-id] .nickname').textContent,$('.person[data-peer-id] .peerMore').getAttribute('aria-label')]"),['<搭档>','<搭档>','操作成员 <搭档>'])
  assert.equal(await a("$('.person:not([data-peer-id]) .nickname').textContent"),'Alex（我）')
  await b("changeLink('settings',contacts[0].id,undefined,{alias:'',group:'',muted:false})")
  assert.equal(await b("$('.person[data-peer-id] .nickname').textContent"),'Alex')
  for(const run of [a,b])await wait(async()=>await run(energy)>0.001,'private audio')
  await b("chat()")
  await wait(()=>b("$('#thread').textContent.includes('<hello>')"),'in-call private history')
  assert.ok(await b("dlg.open&&!$('#panel .dial')&&$('#panel .green').textContent==='通话中'"))
  await a('leave(current)')
  await wait(()=>b("!current&&!dlg.open&&!!$('.desk')"),'remote hangup')
  console.log('PASS: friend calling, decline, answer, private audio, history and hangup')
  await b("openFriends();$('.contactOptions').click();$('#contactOptions input').value='<队友>';$('#contactOptions [name=group]').value='<游戏>';$('#contactOptions input[type=checkbox]').click();$('#contactOptions form').requestSubmit()")
  await wait(()=>b("contacts[0].muted&&$('#contactList b').textContent==='<队友>'&&!$('#contactOptions')"),'private alias')
  await a("refreshFriends(true)")
  assert.ok(await a("!contacts[0].alias&&!contacts[0].muted&&!contacts[0].group"))
  assert.ok(await b("$('#contactList h4').textContent.includes('<游戏>')"))
  await b("$('#myPresence').click();$('#presenceEditor select').value='away';$('#presenceEditor input').value='<hello> 周末开黑';$('#presenceEditor form').requestSubmit()")
  await wait(()=>b("!$('#presenceEditor')&&myPresence.mode==='away'"),'set status')
  await a("openFriends();refreshFriends(true)")
  assert.ok(await a("$('#contactList .away')&&$('.signature').textContent==='<hello> 周末开黑'&&!$('.signature hello')&&$('#panel').scrollWidth<=$('#panel').clientWidth"))
  console.log('PASS: private groups, visible status and escaped signature')
  await b("$('#alertToast').hidden=true")
  await a("socialRequest({action:'send',target:contacts[0].id,text:'quiet'})")
  await b("refreshFriends(true)")
  assert.ok(await b("contacts[0].unread>0&&$('#alertToast').hidden"))
  await b("$('.openDm').click()")
  assert.ok(await b("dlg.querySelector('h3').textContent.includes('<队友>')"))
  console.log('PASS: private alias and muted DM with unread badge')
  await b('dlg.close()')
  await a(`(async()=>{
    for(let i=0;i<102;i++)await socialRequest({action:'send',target:contacts[0].id,text:'private-'+i})
  })()`)
  await b("openConversation(contacts[0].id)")
  await wait(()=>b("!!$('#thread .loadHistory')&&$('#thread').items.length===100"),'private newest page')
  await wait(()=>b("!!$('#thread .unreadDivider')&&$('#thread').unreadWindow?.hasNewer"),'first unread outside private latest page')
  assert.ok(await b("$('.unreadDivider').nextElementSibling.dataset.messageId===String($('#thread').unreadWindow.firstUnread)"))
  await b("$('.findChat').click();$('.searchChat').value='private-0';$('.searchChat').oninput()")
  await wait(()=>b("$('#thread').textContent.includes('private-0')"),'search old private message')
  assert.ok(await b("!$('#thread').items.some(m=>m.body==='private-0')"))
  await b("$('#thread .contextLink').click()")
  await wait(()=>b("$('.contextViewer .focusMessage')?.textContent.includes('private-0')"),'context for unloaded private message')
  assert.ok(await b("$('.contextViewer').textContent.includes('private-1')"))
  await b("$('.contextViewer button').click()")
  await wait(()=>b("!$('.contextViewer')"),'private context closes')
  await b("$('.findChat').click();$('.jumpLatest').click()")
  await b("$('#thread').scrollTop=0;$('#thread .loadHistory').click()")
  await wait(()=>b("$('#thread').items.length>102&&!$('#thread .loadHistory')"),'private earlier page')
  await a("socialRequest({action:'send',target:contacts[0].id,text:'last DM'})")
  await b('loadThread()')
  assert.ok(await b("$('#thread').items.at(-1).body==='last DM'&&$('#thread').innerText.includes('<hello>')"))
  console.log('PASS: private history survives polling and incoming messages')
  await b(`{
    const message=$('#thread').items.find(row=>row.body==='private-0')
    window.markedPrivate=String(message.mid)
    $('#thread [data-message-id="'+message.mid+'"] .messageMore').click()
    $('.messageMenu [data-op=markUnread]').click()
  }`)
  await wait(()=>b("!dlg.open"),'private chat closes after marking')
  await b("openConversation(contacts[0].id)")
  await wait(()=>b("$('.unreadDivider')?.nextElementSibling.dataset.messageId===markedPrivate"),'private chat resumes at marked message')
  await b("openFriends();$('.contactOptions').click();$('#contactOptions .readAllAction').click()")
  await wait(()=>b("$('#contactOptions [role=alert]').textContent==='已全部标为已读'&&contacts[0].unread===0&&!$('#thread')&&$('.openDm').textContent==='私聊'"),'private mark all read from friend menu')
  await b("$('#contactOptions .cancel').click()")
  await wait(()=>b("!$('#contactOptions')"),'close read contact options')
  await b("dlg.close()")
  await a("socialRequest({action:'send',target:contacts[0].id,text:'收件箱私信测试'})")
  await b("$('.inboxLink').click();$('#unreadInbox [data-filter=dm]').click()")
  await wait(()=>b("$('.inboxItem[data-row=\"dm:'+contacts[0].id+'\"]')?.textContent.includes('<队友>')"),'inbox lists unread private chat')
  await b("$('.inboxItem[data-row=\"dm:'+contacts[0].id+'\"] [data-action=open]').click()")
  await wait(()=>b("!$('#unreadInbox')&&$('#thread')?.textContent.includes('收件箱私信测试')"),'open private chat from inbox')
  console.log('PASS: mark channel and private messages unread and reopen at the selected message')
  await a('dlg.close()')
  await a.resize(320)
  await a("$('.securityLink').click()")
  await wait(()=>a("document.querySelectorAll('.deviceRow').length===1"),'one device')
  await b("dlg.close();act({op:'logout'})")
  await wait(()=>b("!waiting&&!accountState.me"),'sign out second browser')
  await submit(b,'login',{login:'Alice',pass:'test-password',password:'test-only-room-passcode'})
  await a("refreshFriends(true)")
  await wait(()=>a("!!loginAlert&&!$('.securityLink span').hidden"),'new login alert')
  await wait(()=>a("document.querySelectorAll('.deviceRow').length===2"),'two devices')
  assert.ok(await a("!$('.loginWarning').hidden&&dlg.scrollWidth<=dlg.clientWidth"))
  await a("$('.loginWarning button').click()")
  await wait(()=>a("$('.loginWarning').hidden"),'acknowledged login')
  await a(`{
    const form=$('#securityPanel form')
    $('#securityPanel details').open=true
    form.elements.currentPass.value='test-password'
    form.elements.newPass.value='another-test-password'
    form.elements.again.value='different-password'
    form.requestSubmit()
  }`)
  assert.ok(await a("$('#securityPanel [role=status]').textContent.includes('不一致')"))
  await a("$('#securityPanel [name=again]').value='another-test-password';$('#securityPanel form').requestSubmit()")
  await wait(()=>a("$('#securityPanel [role=status]').textContent.includes('密码已修改')&&document.querySelectorAll('.deviceRow').length===1"),'password updated')
  await b("refreshFriends(true)")
  await wait(()=>b("!current&&!accountState.me&&!!$('.lobby')"),'session revoked')
  await submit(b,'login',{login:'Alice',pass:'another-test-password',password:'test-only-room-passcode'})
  console.log('PASS: device list, new login, password change, remote sign-out and re-login')
}
try{
  await testCall()
}finally{
  for(const socket of sockets)socket.close()
  await delay(150)
  for(const p of processes)p.kill()
  server.closeAllConnections()
  await new Promise(done=>server.close(done))
}
