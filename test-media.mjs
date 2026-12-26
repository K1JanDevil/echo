// Four people, tones instead of microphones and a time-stamped picture, so sound and image can be checked for real
import {createServer} from './server.mjs'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {captureCandidates,mediaRelay} from './test-weak-network.mjs'

const server=createServer([],{})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const url='http://127.0.0.1:'+server.address().port+'/'
const processes=[],sockets=[],problems=[]
async function wait(fn,label,tries=80){
  for(let i=0;i<tries;i++){
    const value=await fn()
    if(value)return value
    await delay(120)
  }
  throw Error('Timed out: '+label)
}
const helpers=freq=>`
  window.ctx=new AudioContext()
  navigator.mediaDevices.getUserMedia=async()=>{
    const osc=ctx.createOscillator(),gain=ctx.createGain(),out=ctx.createMediaStreamDestination()
    osc.frequency.value=${freq};gain.gain.value=.25
    osc.connect(gain).connect(out);osc.start()
    return out.stream
  }
  window.tap=async track=>{
    const src=ctx.createMediaStreamSource(new MediaStream([track])),split=ctx.createChannelSplitter(2)
    src.channelCount=2
    src.connect(split)
    const ears=[0,1].map(i=>{const a=ctx.createAnalyser();a.fftSize=8192;a.smoothingTimeConstant=0;split.connect(a,i);return a})
    await new Promise(done=>setTimeout(done,700))
    const heard=ears.map(a=>{
      const bins=new Float32Array(a.frequencyBinCount);a.getFloatFrequencyData(bins)
      let best=0;bins.forEach((v,i)=>{if(v>bins[best])best=i})
      return bins[best]>-60?Math.round(best*ctx.sampleRate/a.fftSize):0
    })
    src.disconnect()
    return heard
  }
  window.hears=async()=>{
    const out={}
    await Promise.all([...current.peers.values()].map(async p=>{out[p.user.name]=(await tap(p.audio.srcObject.getAudioTracks()[0]))[0]}))
    return out
  }
  window.source=(sound=true)=>{
    const c=document.createElement('canvas');c.width=1280;c.height=720
    const g=c.getContext('2d'),gain=ctx.createGain(),out=ctx.createMediaStreamDestination()
    out.channelCount=2
    const merge=ctx.createChannelMerger(2)
    ;[500,1400].forEach((f,i)=>{const o=ctx.createOscillator();o.frequency.value=f;o.connect(merge,0,i);o.start()})
    merge.connect(gain).connect(out);gain.gain.value=.3
    window.pulse=false
    const timer=setInterval(()=>{
      const now=Date.now(),flash=now%1000<250
      g.fillStyle='#345';g.fillRect(0,0,1280,720)
      for(let i=0;i<20;i++){g.fillStyle=now>>i&1?'#fff':'#000';g.fillRect(i*64,0,64,64)}
      g.fillStyle=flash?'#fff':'#000';g.fillRect(0,100,200,200)
      g.fillStyle='#fff';g.font='20px sans-serif';for(let y=340;y<700;y+=26)g.fillText('Echo shared text '+y+' '+now,20+(now>>5)%300,y)
      gain.gain.value=!pulse||flash?.3:0
    },1000/30)
    const stream=c.captureStream(30)
    if(sound)stream.addTrack(out.stream.getAudioTracks()[0])
    return stream
  }
  // Reads the stamp from the picture on screen
  window.look=async(video,ms=1500)=>{
    const c=document.createElement('canvas');c.width=640;c.height=360
    const g=c.getContext('2d',{willReadFrequently:true}),ages=[],stamps=new Set()
    const end=performance.now()+ms
    while(performance.now()<end){
      await new Promise(done=>setTimeout(done,12))
      if(!video.videoWidth)continue
      g.drawImage(video,0,0,640,360)
      const row=g.getImageData(0,16,640,1).data;let stamp=0
      for(let i=0;i<20;i++)if(row[(i*32+16)*4]>128)stamp|=1<<i
      if(!stamps.has(stamp)){stamps.add(stamp);ages.push((Date.now()&0xFFFFF)-stamp)}
    }
    ages.sort((a,b)=>a-b)
    return {size:video.videoWidth+'x'+video.videoHeight,fps:Math.round(stamps.size*1000/ms),age:ages[ages.length>>1]??null}
  }
  // How far the sound lags behind the picture, in ms
  window.sync=async(video,track,ms=6000)=>{
    const c=document.createElement('canvas');c.width=64;c.height=36
    const g=c.getContext('2d',{willReadFrequently:true}),a=ctx.createAnalyser();a.fftSize=256
    const src=ctx.createMediaStreamSource(new MediaStream([track]));src.connect(a)
    const buf=new Float32Array(256),seen={v:[],s:[]};let v=true,s=true
    const end=performance.now()+ms
    while(performance.now()<end){
      await new Promise(done=>setTimeout(done,4))
      const now=performance.now()
      g.drawImage(video,0,0,64,36)
      const lit=g.getImageData(4,9,1,1).data[0]>128
      a.getFloatTimeDomainData(buf)
      const loud=Math.max(...buf)>.05
      if(lit&&!v)seen.v.push(now);v=lit
      if(loud&&!s&&now-(seen.s.at(-1)||0)>500)seen.s.push(now);s=loud
    }
    src.disconnect()
    const gaps=seen.v.map(t=>seen.s.reduce((b,x)=>Math.abs(x-t)<Math.abs(b-t)?x:b,1e9)-t).filter(x=>Math.abs(x)<500).sort((a,b)=>a-b)
    return gaps.length?Math.round(gaps[gaps.length>>1]):null
  }
  window.share=async(sound=true)=>{
    navigator.mediaDevices.getDisplayMedia=async()=>source(sound)
    await toggleScreen({height:720,fps:30,mode:'motion',audio:sound})
  }
  window.idOf=name=>[...current.peers.values()].find(p=>p.user.name===name)?.user.id
  window.sees=name=>!!current.peers.get(idOf(name))?.sharing`
async function browser(name,freq,extra=[]){
  const profile=mkdtempSync(join(tmpdir(),'echo-media-'))
  const edge=spawn(process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
    '--headless=new','--no-first-run','--disable-gpu','--disable-background-networking','--remote-debugging-port=0',
    '--user-data-dir='+profile,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',...extra,url],{windowsHide:true,stdio:'ignore'})
  processes.push(edge)
  const port=await wait(()=>{try{return parseInt(readFileSync(join(profile,'DevToolsActivePort'),'utf8'))}catch{}},'Edge')
  const target=await wait(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.url===url),'page')
  const socket=new WebSocket(target.webSocketDebuggerUrl)
  sockets.push(socket)
  await new Promise(done=>socket.onopen=done)
  let id=0
  const pending=new Map()
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    if(msg.method==='Runtime.exceptionThrown')problems.push(name+': '+msg.params.exceptionDetails.exception?.description)
    if(msg.method==='Runtime.consoleAPICalled'&&msg.params.type==='warning')problems.push(name+' warned: '+msg.params.args.map(a=>a.description||a.value).join(' '))
    pending.get(msg.id)?.(msg.result);pending.delete(msg.id)
  }
  const call=(method,params={})=>new Promise(done=>{pending.set(++id,done);socket.send(JSON.stringify({id,method,params}))})
  await call('Runtime.enable')
  const run=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true})
    if(r.exceptionDetails)throw Error(name+' '+expression.slice(0,120)+' '+r.exceptionDetails.exception?.description)
    return r.result.value
  }
  await wait(()=>run("!!document.querySelector('.lobby')"),'lobby')
  await run(helpers(freq)+';0')
  run.person=name;run.freq=freq
  run.enter=async room=>{
    await run(`{const f=$('.lobby');f.nickname.value='${name}';f.invite.value='${room||''}';f.requestSubmit()}`)
    return wait(()=>run('current?.key&&location.hash.slice(1)'),name+' in room')
  }
  run.open=async()=>{await run('mic()');await wait(()=>run('!current.muted&&!!current.track'),name+' mic')}
  return run
}
const linked=(page,n)=>wait(()=>page(`[...current.peers.values()].filter(p=>p.pc.connectionState==='connected').length===${n}`),page.person+' linked to '+n)
async function everyoneHears(people,label){
  await Promise.all(people.map(async listener=>{
    const heard=await listener('hears()')
    for(const speaker of people){
      if(speaker===listener)continue
      const got=heard[speaker.person]
      assert.ok(Math.abs(got-speaker.freq)<12,`${label}: ${listener.person} should hear ${speaker.person} at ${speaker.freq}, got ${got}`)
    }
  }))
  console.log('PASS:',label)
}
const watch=async(page,name)=>{
  await wait(()=>page(`sees('${name}')&&!!current.peers.get(idOf('${name}')).video`),page.person+' sees share of '+name)
  await page(`watchScreen(idOf('${name}'))`)
  await wait(()=>page("$('#panel video')?.videoWidth>0"),page.person+' watching '+name)
}
const picture=async(page,label)=>{
  const got=await page("look($('#panel video'))")
  console.log('  ',label,JSON.stringify(got))
  assert.ok(got.fps>=8&&got.age<900,label+' is not live: '+JSON.stringify(got))
  return got
}
async function test(){
  const [a,b,c,d]=await Promise.all([['Ann',440],['Bob',660],['Cat',880],['Dan',1100]].map(v=>browser(...v)))
  const room=await a.enter()
  await b.enter(room);await c.enter(room)
  await Promise.all([a,b,c].map(p=>p.open()))
  await Promise.all([a,b,c].map(p=>linked(p,2)))
  await everyoneHears([a,b,c],'three people hear each other')
  await b('mic()')
  await wait(()=>a("current.peers.get(idOf('Bob')).user.muted"),'mute shown')
  assert.equal((await a('hears()')).Bob,0,'muted person must be silent')
  await b('mic()')

  await a('share()')
  await watch(b,'Ann')
  await delay(2500)
  await picture(b,'Bob watches Ann')
  const ears=await b("tap(current.peers.get(idOf('Ann')).mediaTrack)")
  assert.ok(Math.abs(ears[0]-500)<12&&Math.abs(ears[1]-1400)<12,'shared sound keeps its channels: '+ears)
  await a('pulse=true')
  await delay(1000)
  const [own,far]=await Promise.all([
    a("(async()=>{const v=document.createElement('video');v.muted=true;v.srcObject=new MediaStream([current.screen]);await v.play();return sync(v,current.screenAudio)})()"),
    b("sync($('#panel video'),current.peers.get(idOf('Ann')).mediaTrack)")])
  console.log('   sound behind picture: at source',own,'ms, at viewer',far,'ms')
  await a('pulse=false')

  await c('share(false)')
  await watch(a,'Cat')
  await d.enter(room)
  await d.open()
  await Promise.all([a,b,c,d].map(p=>linked(p,3)))
  await watch(d,'Ann')
  await b("$('#mini').click()")
  await watch(b,'Cat')
  await delay(2500)
  await Promise.all([picture(a,'Ann watches Cat while sharing'),picture(b,'Bob switched to Cat'),picture(d,'Dan joined late, watches Ann')])
  assert.ok(await wait(()=>a("!current.peers.get(idOf('Bob')).subscribed&&!current.peers.get(idOf('Bob')).videoSender.track"),'old viewer released'))
  console.log('PASS: two shares at once, late joiner and switching between them')
  await everyoneHears([a,b,c,d],'four people hear each other during two shares')

  await c('pauseSharing(current)')
  await wait(()=>b("!$('.pausedShare').hidden"),'pause shown')
  await c('pauseSharing(current)')
  await delay(1500)
  await picture(b,'Cat resumed')
  await Promise.all([a,b,c,d].map(p=>p("for(const p of current.peers.values())if(p.caller)restartPeer(current,p)")))
  await delay(2000)
  await Promise.all([picture(d,'after renegotiation Ann'),picture(b,'after renegotiation Cat')])
  await everyoneHears([a,b,c,d],'voice survives renegotiation during shares')

  await d('setDeaf(true)');assert.ok(await d("$('#panel video').srcObject.getAudioTracks().every(t=>!t.enabled)&&[...current.peers.values()].every(p=>p.audio.muted)"))
  await d('setDeaf(false)')
  await wait(()=>d('!current.muted||true'),'')
  await b('recover(current)')
  await wait(()=>b('current?.key&&!current.recovering'),'Bob back')
  await Promise.all([a,b,c,d].map(p=>linked(p,3)))
  await b.open()
  if(await d('current.muted'))await d.open()
  await watch(b,'Ann')
  await delay(2500)
  await picture(b,'Bob reconnected, watches Ann')
  await everyoneHears([a,b,c,d],'everyone hears each other after a reconnect')
  await a('leave(current)')
  await wait(()=>b("!current.watching&&!dlg.open&&!sees('Ann')"),'viewer closed when sharer left')
  assert.ok(await c("current.peers.size===2"))
  console.log('PASS: sharer leaving closes the viewer')
  assert.deepEqual(problems,[])
}
// Sound and picture through a slow, lossy link, then a long outage while signalling stays up
async function testLink(){
  const [a,b]=await Promise.all([['Ann',440],['Bob',660]].map(v=>browser(...v,['--disable-features=WebRtcHideLocalIpsWithMdns'])))
  await Promise.all([a,b].map(p=>p('window.plainSend=send;'+captureCandidates)))
  await b.enter(await a.enter())
  const relay=await mediaRelay(a,b,wait)
  try{
    await Promise.all([a,b].map(p=>p.open()))
    await Promise.all([a,b].map(p=>linked(p,1)))
    await a('share()')
    await watch(b,'Ann')
    await a('pulse=true')
    const gap=()=>b("sync($('#panel video'),current.peers.get(idOf('Ann')).mediaTrack)")
    await delay(2500)
    console.log('   direct: sound behind picture',await gap(),'ms')
    relay.configure({latency:150,jitter:30,loss:3})
    await delay(9000)
    for(let i=0;i<2;i++)console.log('   150 ms, 3% loss: sound behind picture',await gap(),'ms',await b("JSON.stringify([current.peers.get(idOf('Ann')).videoReceiver.jitterBufferTarget,current.peers.get(idOf('Ann')).mediaReceiver.jitterBufferTarget])"))
    await picture(b,'on the slow link')
    await a('pulse=false')
    relay.configure({loss:100})
    const state=()=>a("(p=>p.pc.connectionState+' tries '+(p.tries||0)+' failed '+!!p.failed)([...current.peers.values()][0])")
    await delay(30000)
    console.log('   outage',await state())
    await Promise.all([a,b].map(p=>p('send=plainSend;0')))
    const start=Date.now()
    await wait(()=>a("[...current.peers.values()][0].pc.connectionState==='connected'"),'connection returns after a long outage: '+await state(),240)
    console.log('   back after',Date.now()-start,'ms')
    await delay(2500)
    await picture(b,'after the outage')
    await everyoneHears([a,b],'voice and share return after a long outage')
  }finally{relay.close()}
}
// A real capture of a page that does not move: someone who opens it later must still get the picture
async function testStill(){
  const flags=['--use-fake-device-for-media-stream=display-media-type=browser']
  const [a,b,c]=await Promise.all([['Ann',440,flags],['Bob',660],['Cat',880]].map(v=>browser(...v)))
  const room=await a.enter();await b.enter(room);await c.enter(room)
  await Promise.all([a,b,c].map(p=>linked(p,2)))
  await a("current.hidePreview=true;toggleScreen({height:1080,fps:30,mode:'auto'})")
  assert.ok(await a('!!current.screen'),await a("$('#notice').textContent"))
  await a('current.hidePreview=true;render()')
  console.log('   capture',await a('JSON.stringify(current.screen.getSettings())'))
  await delay(3000)
  for(const [viewer,label] of [[b,'first viewer'],[c,'later viewer']]){
    const start=Date.now()
    await watch(viewer,'Ann')
    const first=Date.now()-start
    await delay(3000)
    console.log('   still page,',label,'first picture',first,'ms',await viewer("(v=>v.videoWidth+'x'+v.videoHeight)($('#panel video'))"))
    assert.ok(first<4000)
  }
  await b('dlg.close()');await delay(1500)
  await watch(b,'Ann')
  await a('pauseSharing(current)');await delay(800);await a('pauseSharing(current)');await delay(2500)
  assert.ok(await b("$('.pausedShare').hidden&&$('#panel video').videoWidth>0"))
  await a("adjustShare(current,{height:720,fps:15,mode:'detail'})")
  await wait(()=>b("$('#panel video').videoHeight<=720"),'smaller picture after changing quality')
  console.log('PASS: still page reaches first, later and returning viewers')
  assert.deepEqual(problems,[])
}
const part=process.argv[2]
const limit=setTimeout(()=>{console.error('Media test took too long');process.exit(1)},110000)
try{await(part==='--link'?testLink:part==='--still'?testStill:test)()}catch(e){console.error(e.message);process.exitCode=1;if(problems.length)console.error(problems.join('\n'))}
finally{clearTimeout(limit);sockets.forEach(s=>s.close());processes.forEach(p=>p.kill());server.closeAllConnections();server.close()}
