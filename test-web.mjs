// Phone and browser features, checked in one touch-emulating Edge with real touch input and a real offline switch.
// SHOTS=<folder> also saves screenshots.
import {createServer} from './server.mjs'
import {spawn} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'

const server=createServer([])
// Pretends the server was updated by serving a changed worker script
let updated=false
const [handle]=server.listeners('request')
server.removeAllListeners('request')
server.on('request',(req,res)=>{
  if(updated&&req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(
    readFileSync('index.html','utf8').replace('<html lang="zh-CN">','<html lang="zh-CN" data-build="next-version">'))
  if(!updated||req.url!=='/sw.js')return handle.call(server,req,res)
  res.writeHead(200,{'Content-Type':'text/javascript'}).end(readFileSync('sw.js','utf8')+'\n// next version')
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const url='http://127.0.0.1:'+server.address().port+'/'
const profile=mkdtempSync(join(tmpdir(),'echo-web-'))
const edge=spawn(process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
  '--headless=new','--no-first-run','--disable-gpu','--disable-background-networking','--remote-debugging-port=0',
  '--user-data-dir='+profile,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required','about:blank'],{windowsHide:true,stdio:'ignore'})
async function wait(fn,label){
  for(let i=0;i<100;i++){
    try{const value=await fn();if(value)return value}catch{}
    await delay(100)
  }
  throw Error('Timed out: '+label)
}
let socket
try{
  const port=await wait(()=>parseInt(readFileSync(join(profile,'DevToolsActivePort'),'utf8')),'Edge')
  const target=await wait(async()=>(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'),'page')
  socket=new WebSocket(target.webSocketDebuggerUrl)
  await new Promise(done=>socket.onopen=done)
  let id=0
  const pending=new Map(),events=[],errors=[]
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    if(msg.method)events.push(msg)
    if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.exception?.description)
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  }
  const call=(method,params={})=>new Promise((done,fail)=>{
    pending.set(++id,msg=>msg.error?fail(Error(method+': '+msg.error.message)):done(msg.result))
    socket.send(JSON.stringify({id,method,params}))
  })
  const run=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true})
    if(r.exceptionDetails)throw Error(expression+' '+r.exceptionDetails.exception?.description)
    return r.result.value
  }
  const shot=async name=>{
    if(process.env.SHOTS)writeFileSync(join(process.env.SHOTS,name+'.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
  }
  await call('Runtime.enable')
  await call('Page.enable')
  await call('Network.enable')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:780,deviceScaleFactor:1,mobile:true})
  await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
    navigator.share=async data=>{window.shared=data}`})
  await call('Browser.grantPermissions',{origin:url.slice(0,-1),permissions:['notifications','audioCapture','wakeLockScreen']})
  await call('Page.navigate',{url})
  await wait(()=>run("!!document.querySelector('.lobby')&&!!navigator.serviceWorker.controller"),'lobby and worker')
  assert.ok(await run("$('#updateBar').hidden"),'no update notice on a first visit')
  // Edge may offer the real prompt here too, which only proves the page is installable
  if(await run('!!installPrompt'))console.log('PASS: Edge offers to install the page')

  await run("{const p=new Event('beforeinstallprompt',{cancelable:true});p.prompt=async()=>{window.prompted=true};window.dispatchEvent(p)}")
  assert.ok(await run("!$('#installApp').hidden"))
  await shot('home')
  await run("$('#installApp').click()")
  assert.ok(await run("window.prompted&&$('#installApp').hidden"))
  console.log('PASS: install button')

  await run("{const f=$('.lobby');f.nickname.value='小林';f.requestSubmit()}")
  await wait(()=>run('!!current?.key'),'room')
  await wait(()=>run('!!wakeLock&&!wakeLock.released'),'wake lock')
  console.log('PASS: screen stays awake in a room')

  await run("invite();$('.shareInvite').click()")
  assert.equal(await run('window.shared.url'),await run('location.href'))
  await shot('invite')
  await run('dlg.close()')
  console.log('PASS: invite through the share sheet')

  await run('sound.ptt=true;mic()')
  await wait(()=>run("!!current.track&&!!$('#talkButton')"),'talk button')
  assert.equal(await run('current.track.enabled'),false)
  await run("$('#talkButton').scrollIntoView({block:'nearest'})")
  assert.ok(await run("(()=>{const r=$('#talkButton').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()"))
  await shot('talk-idle')
  const point=()=>run("(()=>{const r=$('#talkButton').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()")
  await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await point()]})
  await wait(()=>run('current.holding&&current.track.enabled'),'talking')
  await shot('talk-held')
  // Drawing the room again, as happens when someone joins, must not cut the speaker off
  await run('render()')
  await delay(700)
  assert.ok(await run('current.holding&&current.track.enabled'))
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await wait(()=>run('!current.holding&&!current.track.enabled'),'released')
  await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{code:keyCode(),bubbles:true}))")
  await call('Input.dispatchMouseEvent',{type:'mousePressed',x:195,y:300,button:'left',buttons:1,clickCount:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:195,y:300,button:'left',buttons:0,clickCount:1})
  assert.ok(await run('current.holding'),'a mouse click must not end a key press')
  await run('releaseTalk()')
  await run('mic()')
  assert.ok(await run("!$('#talkButton')"))
  await run('sound.ptt=false;render()')
  console.log('PASS: hold to talk by touch')

  // Headless pages never report hidden, so only that flag is replaced
  await run("Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.away??false})")
  const shown=()=>run("navigator.serviceWorker.ready.then(r=>r.getNotifications()).then(n=>n.map(x=>x.tag+':'+x.body))")
  await run("window.away=true;notifyChat('dm','小周')")
  await delay(300)
  assert.deepEqual(await shown(),[])
  await run("prefs.system=true;notifyChat('dm','小周')")
  await wait(async()=>(await shown()).join()==='message:小周 发来私信','system notification')
  await run("showCall({id:'x',incoming:true,other:{nick:'小周',login:'zhou',color:0}})")
  await wait(async()=>(await shown()).some(v=>v.startsWith('call:小周')),'call notification')
  await run("clearCallBox();window.away=false;document.dispatchEvent(new Event('visibilitychange'))")
  await wait(async()=>!(await shown()).length,'notifications cleared')
  await run("showSettings();document.querySelectorAll('.prefTabs button')[1].click()")
  assert.ok(await run("$('#preferences').system.checked&&dlg.scrollWidth<=dlg.clientWidth"))
  await shot('settings')
  await run('dlg.close()')
  console.log('PASS: opt-in background notifications')

  // Chat: links, picture previews and dropped files
  await run("chat();$('#panel input').value='看 https://example.com/a?b=1&c=2。还有(http://x.test/y) <b>javascript:alert(1)</b> https://';$('#panel form').requestSubmit()")
  await wait(()=>run("document.querySelectorAll('#messages .chatRow a').length===2"),'links')
  assert.deepEqual(await run("[...document.querySelectorAll('#messages .chatRow a')].map(a=>[a.getAttribute('href'),a.rel,a.target].join(' '))"),
    ['https://example.com/a?b=1&c=2 noopener noreferrer _blank','http://x.test/y noopener noreferrer _blank'])
  assert.ok(await run("!$('#messages .chatRow b:not(.chatMeta b)')&&$('#messages').textContent.includes('。还有(http://x.test/y) <b>javascript:alert(1)</b> https://')"))
  await run("window.echoDesktop={};window.copied='';navigator.clipboard.writeText=async text=>{copied=text}")
  assert.ok(await run("openLink($('#messages a'))===false&&copied==='https://example.com/a?b=1&c=2'"),'older desktop builds copy the link')
  await run('delete window.echoDesktop')
  const drop=(type,names)=>`(async()=>{
    const canvas=document.createElement('canvas'),dt=new DataTransfer()
    canvas.width=1600;canvas.height=900
    const c=canvas.getContext('2d'),g=c.createLinearGradient(0,0,1600,900)
    g.addColorStop(0,'#5b6cff');g.addColorStop(1,'#ffb36b');c.fillStyle=g;c.fillRect(0,0,1600,900)
    const blob=await new Promise(done=>canvas.toBlob(done))
    for(const name of ${JSON.stringify(names)})dt.items.add(new File([blob],name,{type:'image/png'}))
    const event=new DragEvent('${type}',{dataTransfer:dt,bubbles:true,cancelable:true})
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  })()`
  assert.ok(await run(drop('dragover',['a.png'])))
  assert.ok(await run("dlg.classList.contains('dropping')"))
  await shot('drop')
  assert.ok(await run(drop('drop',['晚霞.png','b.png'])))
  assert.ok(await run("!dlg.classList.contains('dropping')&&!$('.draftFile').hidden&&$('.uploadNote').textContent.includes('第一个')"))
  await run("window.reads=0;{const real=readAttachment;readAttachment=(...args)=>{reads++;return real(...args)}};$('#panel form').requestSubmit()")
  await wait(()=>run("$('#messages .thumb img')?.naturalWidth===533"),'picture preview')
  await run("$('#panel input').value='再发一条';$('#panel form').requestSubmit()")
  await wait(()=>run("$('#messages').textContent.includes('再发一条')"),'redraw')
  assert.ok(await run("!!$('#messages .thumb img')&&reads===1&&dlg.scrollWidth<=dlg.clientWidth&&$('#messages').scrollWidth<=$('#messages').clientWidth"),'preview is reused')
  await shot('chat')
  await run("[...document.querySelectorAll('.messageMore')].find(b=>b.closest('.chatRow').querySelector('.thumb')).click();$('.messageMenu [data-op=remove]').click();$('.messageMenu form').requestSubmit()")
  await wait(()=>run("!$('#messages .thumb')&&![...thumbs.values()].some(Boolean)"),'withdrawn picture is forgotten')
  await run('dlg.close()')
  assert.ok(await run(drop('drop',['c.png'])),'a stray drop must not replace the page')
  assert.ok(await run("!!current?.key&&!dropFiles"))
  console.log('PASS: chat links, picture previews and dropped files')

  await run("window.dispatchEvent(new Event('offline'))")
  assert.ok(await run("$('#notice').textContent.includes('网络已断开')"))
  await run("window.dispatchEvent(new Event('online'))")
  assert.equal(await run("$('#notice').textContent"),'')
  // Earlier failed tries must not make it give up while there is no network
  await run('current.attempt=3')
  const previous=await run('current.id')
  await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  await run('recover(current)')
  await delay(3500)
  assert.ok(await run("!!current&&!current.key&&navigator.onLine===false&&$('#notice').textContent.includes('恢复后自动重连')"))
  assert.ok(await run('!wakeLock'))
  await shot('offline')
  await call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  await wait(()=>run(`!!current?.key&&current.id!==${JSON.stringify(previous)}&&current.muted`),'rejoined')
  console.log('PASS: waits for the network, then rejoins muted')

  updated=true
  await run('navigator.serviceWorker.ready.then(r=>r.update()).then(()=>true)')
  await wait(()=>run("!$('#updateBar').hidden"),'update notice')
  assert.ok(await run("(()=>{const r=$('#updateBar').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()"))
  await shot('update')
  console.log('PASS: update notice')

  await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:200,y:300}]})
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  call('Page.reload').catch(()=>{})
  await wait(()=>events.some(e=>e.method==='Page.javascriptDialogOpening'&&e.params.type==='beforeunload'),'leave warning')
  await call('Page.handleJavaScriptDialog',{accept:false})
  assert.ok(await run('!!current?.key'))
  await run('leave(current)')
  assert.ok(await run('!wakeLock'))
  console.log('PASS: warns before closing during a call')
  await run("act({op:'register',login:'lobby-owner',pass:'test-lobby-password',nick:'服主'})")
  await run("act({op:'create',label:'星图工作室'})")
  await run(`editor('listing');{
    const form=$('#editor')
    form.elements.topic.value='creative'
    form.elements.description.value='周末一起画星图'
    form.elements.published.checked=true
    form.requestSubmit()
  }`)
  await wait(()=>run('activeSpace()?.listing?.published&&!dlg.open'),'published space')
  await run('spaceTools()')
  await wait(()=>run("!!$('#spaceTools .toolForm')"),'owner tool manager')
  await run(`{
    const form=$('#spaceTools .toolForm')
    form.elements.music.checked=form.elements.bots.checked=true
    form.requestSubmit()
  }`)
  await wait(()=>run("!!$('#spaceTools .botCreate')"),'enable integrated tools')
  await run(`{
    const form=$('#spaceTools .botCreate')
    form.elements.label.value='公告管家'
    form.requestSubmit()
  }`)
  await wait(()=>run("$('#botSecret')?.value.length===43"),'create one-time bot key')
  await run("dlg.close();enterChannel(activeSpace().channels[0].id)")
  await wait(()=>run('!!current?.key'),'owner enters the music channel')
  await run(`(async()=>{
    const bits=new Uint8Array(44+8000*2*15),header=new DataView(bits.buffer)
    const ascii=(offset,text)=>bits.set(new TextEncoder().encode(text),offset)
    ascii(0,'RIFF');header.setUint32(4,bits.length-8,true);ascii(8,'WAVEfmt ')
    header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true)
    header.setUint32(24,8000,true);header.setUint32(28,16000,true)
    header.setUint16(32,2,true);header.setUint16(34,16,true)
    ascii(36,'data');header.setUint32(40,bits.length-44,true)
    const res=await fetch('/upload',{method:'POST',headers:{'Content-Type':'application/octet-stream',
      'X-Echo-File':encodeURIComponent(JSON.stringify({filename:'silent.wav',key:current.key,text:''}))},body:bits})
    if(!res.ok)throw Error(await res.text())
    await announceMusic((await res.json()).id)
  })()`)
  await wait(()=>run("$('.musicLine')?.textContent.includes('收听音乐')"),'channel shares audio metadata')
  await run('current.music.began-=20000;toggleChannelMusic()')
  await wait(()=>run("$('#notice').textContent.includes('播放完')&&!current.musicListening"),'finished track says so')
  await run('current.music.began+=20000')
  assert.ok(await run('!current.musicAudio'))
  await run("$('.musicLine button').click()")
  await wait(()=>run("current.musicAudio?.readyState>=2&&!current.musicAudio.paused"),'member opts in to music playback')
  await run('setDeaf(true)')
  assert.ok(await run('!current.musicAudio'))
  await run('leave(current)')
  await run("act({op:'logout'})")
  await run("$('.entry button[onclick=\"discoveryLobby()\"]').click()")
  await wait(()=>run("$('.discoveryCard')?.textContent.includes('星图工作室')"),'anonymous lobby listing')
  assert.ok(await run("document.documentElement.scrollWidth<=innerWidth"))
  await run(`{
    const form=$('#discoveryFilters')
    form.elements.topic.value='gaming'
    form.elements.topic.dispatchEvent(new Event('change'))
  }`)
  await wait(()=>run("$('#notice').textContent.includes('没有找到')"),'category filters out unrelated spaces')
  await run(`{
    const form=$('#discoveryFilters')
    form.elements.topic.value='creative'
    form.elements.query.value='一起画'
    form.requestSubmit()
  }`)
  await wait(()=>run("$('.discoveryCard button')?.textContent==='登录后加入'"),'discovery search')
  await run("$('.discoveryCard button').click()")
  assert.equal(await run("$('#dialogTitle').textContent"),'登录 Echo')
  await run("dlg.close();editor('register')")
  await run(`{
    const form=$('#editor')
    form.elements.login.value='lobby-guest'
    form.elements.pass.value='test-lobby-password'
    form.elements.nick.value='访客'
    form.requestSubmit()
  }`)
  await wait(()=>run("$('.discoveryCard button')?.textContent==='加入域'"),'visitor returns to filtered lobby after signing in')
  await run('openWorkspace()')
  await wait(()=>run("$('#homeRecommendations .discoveryCard')?.textContent.includes('星图工作室')"),'home recommends an unfamiliar server')
  assert.ok(await run("$('.workspaceHome').getAttribute('aria-current')==='page'&&document.documentElement.scrollWidth<=innerWidth"))
  await shot('workspace-home')
  await run("$('#homeRecommendations .discoveryCard button').click()")
  await wait(()=>run("main.classList.contains('dashboard')&&activeSpace()?.label==='星图工作室'"),'public join opens the server')
  assert.equal(await run('activeSpace().role'),'member')
  assert.equal(await run("$('.spaceList .spaceItem[aria-current]')?.textContent.includes('星图工作室')"),true)
  await run("$('.workspaceHome').click()")
  await wait(()=>run("$('#homeRecommendations').textContent.includes('暂无可推荐')"),'already-joined servers leave recommendations')
  await run("$('.spaceList .spaceItem').click()")
  assert.equal(await run("$('.deskHead h2').textContent"),'星图工作室')
  console.log('PASS: mobile home navigation, recommendations, owner tools and channel music')
  assert.deepEqual(errors,[])
}finally{
  socket?.close()
  edge.kill()
  server.closeAllConnections()
  await new Promise(done=>server.close(done))
}
