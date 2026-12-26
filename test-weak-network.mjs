import assert from 'node:assert/strict'
import {createSocket} from 'node:dgram'
import {once} from 'node:events'
import {networkInterfaces} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'

export const captureCandidates=`(()=>{
  const original=send
  window.testCandidates=[]
  window.testSignalCandidate=(to,candidate)=>original(current,{type:'signal',to,signal:{candidate}})
  send=(s,event)=>{
    const signal=event.type==='signal'&&event.signal
    if(signal?.candidate){
      testCandidates.push({to:event.to,candidate:signal.candidate.toJSON()})
      return
    }
    if(signal?.description){
      const {type,sdp}=signal.description
      event={...event,signal:{description:{type,sdp:sdp.replace(/^a=(?:candidate:.*|end-of-candidates)\\r?\\n/gm,'')}}}
    }
    return original(s,event)
  }
})()`

export async function mediaRelay(a,b,wait){
  const addresses=new Set(Object.values(networkInterfaces()).flat()
    .filter(row=>row.family==='IPv4').map(row=>row.address))
  const peers=await wait(async()=>{
    const [left,right]=(await Promise.all([a,b].map(run=>run('testCandidates')))).map(candidates=>
      candidates.map(row=>({...row,fields:row.candidate.candidate.split(' ')}))
        .filter(({fields})=>fields[2]?.toLowerCase()==='udp'&&addresses.has(fields[4])&&fields[7]==='host'))
    for(const candidate of left){
      const other=right.find(row=>row.fields[4]===candidate.fields[4])
      if(other)return [candidate,other]
    }
  },'both browsers gather ICE candidates on the same local IPv4 interface')
  const host=peers[0].fields[4]
  const sockets=peers.map(()=>createSocket('udp4'))
  const pending=new Set()
  const states=peers.map((row,i)=>({port:Number(row.fields[5]),seed:i+17,next:0}))
  let profile={}
  let counters={seen:0,randomLoss:0,queueLoss:0}
  function random(state){
    state.seed=(Math.imul(state.seed,1664525)+1013904223)>>>0
    return state.seed/2**32
  }
  function close(){
    for(const timer of pending)clearTimeout(timer)
    for(const socket of sockets)socket.close()
  }
  try{
    await Promise.all(sockets.map(socket=>{
      socket.bind(0,host)
      return once(socket,'listening')
    }))
    for(const [i,socket] of sockets.entries()){
      const destination=states[i],source=states[1-i]
      // Send from the relay socket advertised as the packet's original peer.
      socket.on('message',(data,remote)=>{
        if(remote.address!==host||remote.port!==source.port)return
        counters.seen++
        const now=performance.now()
        const queue=Math.max(0,source.next-now)
        if(random(source)<(profile.loss||0)/100){counters.randomLoss++;return}
        if(queue>120){counters.queueLoss++;return}
        source.next=now+queue+(profile.kbps?data.length*8/profile.kbps:0)
        const latency=source.next-now+(profile.latency||0)+random(source)*(profile.jitter||0)
        if(latency<1)sockets[1-i].send(data,destination.port,host)
        else{
          const timer=setTimeout(()=>{
            pending.delete(timer)
            sockets[1-i].send(data,destination.port,host)
          },latency)
          pending.add(timer)
        }
      })
    }
    await Promise.all([a,b].map((run,i)=>{
      const {to,candidate,fields}=peers[i]
      fields[5]=String(sockets[i].address().port)
      return run(`testSignalCandidate(${JSON.stringify(to)},${JSON.stringify({...candidate,candidate:fields.join(' ')})})`)
    }))
  }catch(error){
    close()
    throw error
  }
  return {
    configure(conditions={}){
      profile=conditions
      counters={seen:0,randomLoss:0,queueLoss:0}
    },
    counters:()=>({...counters}),
    close
  }
}

const getStats=`(async()=>{
  const p=[...current.peers.values()][0]
  const stats=await p.pc.getStats(),rows=[...stats.values()]
  const transport=rows.find(row=>row.type==='transport'&&row.selectedCandidatePairId)
  const pair=stats.get(transport?.selectedCandidatePairId)
  const voice=rows.find(row=>row.type==='inbound-rtp'&&row.trackIdentifier===p.voiceReceiver?.track.id)
  const video=rows.find(row=>row.type==='inbound-rtp'&&row.kind==='video')
  const sent=rows.find(row=>row.type==='outbound-rtp'&&row.kind==='video')
  const videoRr=stats.get(sent?.remoteId)
  const audioSdp=p.pc.localDescription?.sdp.split('\\r\\nm=').find(section=>section.startsWith('audio '))
  const payload=audioSdp?.split('\\r\\n')[0].split(' ')[3]
  const voiceFormat=audioSdp?.split('\\r\\n').find(line=>line.startsWith('a=rtpmap:'+payload+' '))?.split(' ')[1]
  return {at:performance.now(),state:p.pc.connectionState,protocol:stats.get(pair?.localCandidateId)?.protocol,
    voiceFormat,
    rtt:pair?.currentRoundTripTime,capacity:pair?.availableOutgoingBitrate,tier:p.shareLevel||0,
    cap:p.videoSender?.getParameters().encodings?.[0]?.maxBitrate,
    buffer:p.voiceReceiver?.jitterBufferTarget,videoTarget:p.videoReceiver?.jitterBufferTarget,
    voice,video,sent,videoRr,codec:stats.get((sent??video)?.codecId)?.mimeType}
})()`

function summarize(rows){
  const first=rows[0],last=rows.at(-1)
  const delta=(kind,key)=>Math.max(0,(last[kind]?.[key]||0)-(first[kind]?.[key]||0))
  const peak=key=>Math.max(0,...rows.map(row=>row[key]||0))
  const received=delta('voice','packetsReceived'),lost=delta('voice','packetsLost')
  const samples=delta('voice','totalSamplesReceived'),concealed=delta('voice','concealedSamples')
  const frames=delta('video','framesDecoded')
  return {
    rttMs:Math.round(peak('rtt')*1000),received,lost,
    lossPct:+(100*lost/Math.max(1,received+lost)).toFixed(1),
    concealedPct:+(100*concealed/Math.max(1,samples)).toFixed(1),
    concealedMs:Math.round(concealed/48),
    silentConcealedMs:Math.round(delta('voice','silentConcealedSamples')/48),
    bufferMs:peak('buffer'),endBufferMs:last.buffer??0,tier:peak('tier'),endTier:last.tier,
    voiceFormat:last.voiceFormat,
    videoCodec:last.codec,
    videoFps:+(frames*1000/(last.at-first.at)).toFixed(1),
    freezes:delta('video','freezeCount'),freezeMs:Math.round(delta('video','totalFreezesDuration')*1000),
    videoTargetMs:peak('videoTarget'),endVideoTargetMs:last.videoTarget??0,
    videoBufferMs:Math.round(delta('video','jitterBufferDelay')*1000/Math.max(1,delta('video','jitterBufferEmittedCount'))),
    lastVideo:[last.video?.frameWidth,last.video?.frameHeight],
    minVideoHeight:Math.min(...rows.map(row=>row.video?.frameHeight||Infinity)),
    capacityKbps:Math.round((last.capacity||0)/1000)
  }
}

async function collect(a,b,relay,stage,seconds,conditions){
  relay.configure(conditions)
  const aRows=[],bRows=[]
  const start=performance.now()
  let nextTrace=0
  while(performance.now()-start<seconds*1000){
    const [left,right]=await Promise.all([a(getStats),b(getStats)])
    aRows.push(left)
    bRows.push(right)
    const elapsed=performance.now()-start
    if(process.argv.includes('--weak-trace')&&conditions&&elapsed>=nextTrace){
      console.log(Math.round(elapsed)+' ms',JSON.stringify({
        tier:left.tier,cap:left.cap,estimate:left.capacity,iceRtt:left.rtt,rtcpRtt:left.videoRr?.roundTripTime,
        target:left.sent?.targetBitrate,sent:left.sent?.bytesSent,reason:left.sent?.qualityLimitationReason,
        decoded:right.video?.framesDecoded,freezeSeconds:right.video?.totalFreezesDuration,queueDrops:relay.counters().queueLoss
      }))
      nextTrace+=500
    }
    await delay(250)
  }
  const sender=summarize(aRows),viewer=summarize(bRows)
  const packets=relay.counters()
  console.log(stage,JSON.stringify({packets,sender,viewer}))
  return {sender,viewer,packets}
}

export async function testWeakNetwork(a,b,wait){
  await Promise.all([a,b].map(run=>run(captureCandidates)))
  await a("$('.lobby').nickname.value='Sender';$('.lobby').secret.value='test-only-room-passcode';$('.lobby').requestSubmit()")
  const room=await wait(()=>a('location.hash'),'weak-network room')
  await b(`$('.lobby').nickname.value='Viewer';$('.lobby').invite.value=${JSON.stringify(room)};
    $('.lobby').secret.value='test-only-room-passcode';$('.lobby').requestSubmit()`)
  await wait(()=>b('!!current?.key'),'weak-network join')
  const relay=await mediaRelay(a,b,wait)
  try{
    await testMedia(a,b,wait,relay)
  }finally{relay.close()}
}

async function testMedia(a,b,wait,relay){
  const detail=process.argv.includes('--weak-detail')
  for(const run of [a,b])await run('mic()')
  for(const run of [a,b])await wait(async()=>{
    const state=await run(getStats)
    return state.protocol==='udp'&&state.state==='connected'&&state.voice?.packetsReceived>15
  },'active UDP voice')
  await a(`(async()=>{
    const canvas=document.createElement('canvas')
    canvas.width=1280;canvas.height=720
    const ctx=canvas.getContext('2d')
    let tick=0
    setInterval(()=>{
      tick++
      ctx.fillStyle='#f3f5fa';ctx.fillRect(0,0,1280,720)
      for(let y=0;y<20;y++){
        ctx.fillStyle=y%2?'#34495e':'#5c6bc0'
        ctx.font='20px sans-serif'
        ctx.fillText('Echo screen share · '+(tick+y),30,y*34+25)
        for(let x=0;x<24;x++){
          ctx.fillStyle='hsl('+((x*19+y*17+tick*3)%360)+' 75% 50%)'
          ctx.fillRect((x*47+tick*2)%1128+152,y*34,38,28)
        }
      }
    },33)
    navigator.mediaDevices.getDisplayMedia=async()=>canvas.captureStream(30)
    await toggleScreen({height:720,fps:30,mode:${JSON.stringify(detail?'detail':'motion')}})
  })()`)
  await wait(()=>b("!!$('.watch')"),'weak-network share announcement')
  await b("$('.watch').click()")
  await wait(()=>b("$('.viewer video')?.videoWidth>0"),'weak-network rendered frames')
  const clean=await collect(a,b,relay,'clean',8)
  const weak=await collect(a,b,relay,'weak 180ms + 0–35ms / 6% / 750kbps',detail?30:15,{latency:180,jitter:35,loss:6,kbps:750})
  if(detail){
    const restored=await collect(a,b,relay,'restored',16)
    assert.ok(weak.viewer.rttMs>220,'simulated latency reaches the viewer')
    assert.ok(weak.viewer.lossPct>=2,'simulated loss reaches the viewer')
    assert.equal(clean.viewer.videoTargetMs,0,'text uses browser-managed buffering on a clean link')
    assert.equal(weak.viewer.videoTargetMs,520,'loss on a high-RTT link increases playback headroom')
    assert.equal(restored.viewer.endVideoTargetMs,0,'the video buffer returns to browser management')
    assert.ok(Number.isFinite(weak.viewer.minVideoHeight)&&weak.viewer.minVideoHeight>=360,'text stays at or above 360p')
    assert.ok(weak.viewer.videoFps>=4&&weak.viewer.freezeMs<12500,'text continues playing through the lossy period')
    console.log('PASS: text sharing keeps 360p and adapts playback buffering under loss')
    return
  }
  const severe=await collect(a,b,relay,'severe 275ms + 0–65ms / 12% / 420kbps',16,{latency:275,jitter:65,loss:12,kbps:420})
  const restored=await collect(a,b,relay,'restored',22)
  assert.ok(clean.viewer.videoFps>=12,'clean link renders a usable baseline')
  assert.equal(clean.viewer.bufferMs,0,'a clean link keeps the default audio buffer')
  const supportsRed=await Promise.all([a,b].map(run=>run(`RTCRtpReceiver.getCapabilities('audio').codecs
    .some(codec=>codec.mimeType.toLowerCase()==='audio/red'&&codec.clockRate===48000)`)))
  if(supportsRed.every(Boolean)){
    for(const side of [clean.sender,clean.viewer])assert.match(side.voiceFormat,/^red\//i,'voice negotiates RED')
    for(const side of [severe.sender,severe.viewer])assert.ok(side.concealedPct<6,'redundancy repairs most lost audio')
  }
  for(const {sender,viewer} of [weak,severe]){
    assert.ok(Math.max(sender.rttMs,viewer.rttMs)>220,'simulated latency reached WebRTC')
    for(const side of [sender,viewer]){
      assert.ok(side.lossPct>=2,'simulated packet loss reached voice RTP')
      assert.ok(side.received>150,'voice continues under load')
    }
    assert.ok(viewer.videoFps>1,'video continues under load')
    assert.ok(viewer.minVideoHeight>=180,'a weak link never shrinks the picture below 180p')
    assert.equal(viewer.videoTargetMs,520,'loss on a high-RTT link gives motion time for retransmissions')
  }
  // The share now starts at full size, so the sudden drop from 2 Mbps costs about a second of queue
  assert.ok(weak.packets.queueLoss<200,'switching to the 750 kbps link avoids a large send burst')
  assert.ok(restored.sender.endTier<severe.sender.endTier,'screen quality leaves the weak network tier')
  assert.equal(clean.viewer.videoTargetMs,0,'motion keeps browser-managed buffering on a clean link')
  assert.equal(restored.viewer.endVideoTargetMs,0,'motion returns to browser-managed buffering')
  assert.equal(restored.viewer.endBufferMs,0,'restored voice returns to browser-managed buffering')
  assert.ok(restored.viewer.videoFps>=8,'video stays active as quality recovers')
  assert.ok(await b("current.watching&&$('.viewer video')?.videoWidth>0"),'viewer stays open through recovery')
  console.log('PASS: bidirectional weak-link voice, shared frames and automatic recovery')
}
