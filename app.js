
const $=s=>document.querySelector(s),dlg=$('dialog'),main=$('main')
const paths={screen:'M3 4h18v13H3zM12 17v4M7 21h10M9 10l3-3 3 3M12 7v7',settings:'M3 6h5m4 0h9M3 18h9m4 0h5M3 12h11m4 0h3M8 4h4v4H8zM12 16h4v4h-4zM14 10h4v4h-4z',logo:'M3 10v4M8 6v12M13 2v20M18 7v10M23 10v4',sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0M12 18v4',mute:'M3 3l18 18M9 5a3 3 0 0 1 6 0v6M9 10v2a3 3 0 0 0 4 3M5 11a7 7 0 0 0 11 6M12 18v4',ear:'M3 17v-5a9 9 0 0 1 18 0v5M3 14h4v7H5q-2 0-2-2zM21 14h-4v7h2q2 0 2-2z',chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',leave:'M2 14q10-11 20 0l-3 4-4-3v-3H9v3l-4 3z',menu:'M3 6h18M3 12h18M3 18h18',add:'M12 5v14M5 12h14',cross:'M5 5l14 14M5 19L19 5'}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
const art=`<svg viewBox="0 0 800 170" preserveAspectRatio="xMaxYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="690" cy="85" r="52" opacity=".42"/><circle cx="690" cy="85" r="86" opacity=".3"/><circle cx="690" cy="85" r="124" opacity=".2"/><circle cx="690" cy="85" r="168" opacity=".13"/><circle cx="690" cy="85" r="218" opacity=".08"/><circle cx="690" cy="85" r="274" opacity=".05"/></g><circle cx="690" cy="85" r="26" fill="currentColor"/><g stroke="#fff" stroke-width="3.2" stroke-linecap="round"><path d="M680 79v12M690 72v26M700 79v12"/></g></svg>`
// Application preferences and notifications
const defaults={quiet:false,ring:true,dm:true,channel:true,tone:true,volume:45,pttKey:'V',reduce:false}
let prefs={...defaults}
try{
  const saved=JSON.parse(localStorage.getItem('echo.preferences'))
  for(const key in defaults)if(typeof saved?.[key]===typeof defaults[key])prefs[key]=saved[key]
}catch{}
if(!/^[A-Z0-9]$/.test(prefs.pttKey))prefs.pttKey='V'
prefs.volume=Math.min(100,Math.max(0,prefs.volume))
document.body.classList.toggle('reduce',prefs.reduce)
const keyCode=()=> (/\d/.test(prefs.pttKey)?'Digit':'Key')+prefs.pttKey
let toastTimer,lastTone=0,lastNote=0
function playTone(volume,notes){
  if(!volume||ringtone?.state!=='running')return
  for(const [i,hz] of notes.entries()){
    const wave=ringtone.createOscillator(),gain=ringtone.createGain()
    const start=ringtone.currentTime+i*.18
    wave.frequency.value=hz
    gain.gain.setValueAtTime(0,start)
    gain.gain.linearRampToValueAtTime(volume*.0012,start+.015)
    gain.gain.exponentialRampToValueAtTime(.0001,start+.17)
    wave.connect(gain).connect(ringtone.destination)
    wave.start(start);wave.stop(start+.18)
  }
}
function notifyChat(kind,sender,mentioned=false){
  if(prefs.quiet||!prefs[kind]||callBox.open)return
  const text=mentioned?'有人在频道中提到了你':kind==='dm'?(sender?sender+' 发来私信':'收到新的好友私信'):current?.channel?'频道有新消息':'房间有新消息'
  const toast=document.getElementById('alertToast')
  toast.textContent=text
  toast.hidden=false
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>{toast.hidden=true},3500)
  if(prefs.tone&&Date.now()-lastTone>1800){
    playTone(prefs.volume,[760])
    lastTone=Date.now()
  }
  if(window.echoDesktop&&Date.now()-lastNote>1800){
    window.echoDesktop.notify()
    lastNote=Date.now()
  }
}
function showSettings(){
  releaseTalk()
  const native=window.echoDesktop
  const codeOptions=key=>[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(k=>'<option '+(k===key?'selected':'')+'>'+k+'</option>').join('')
  const toggle=(k,title)=>`<label>${title}<input type="checkbox" name="${k}" ${prefs[k]?'checked':''}></label>`
  const keyFields=['麦克风','收听','悬浮窗','按住发言']
  dlg.querySelector('h3').textContent='应用设置'
  $('#panel').innerHTML=`<form id="preferences">
    <div class="prefTabs">${['通用','通知','快捷键'].map((name,i)=>`<button type="button" aria-pressed="${!i}">${name}</button>`).join('')}</div>
    <div class="prefPane">
      <label>外观<select name="appearance">${theme.innerHTML}</select></label>
      ${toggle('reduce','减少动画')}
      <p class="muted">设置保存在当前设备的浏览器或桌面客户端中。</p>
      <button type="button" id="goAudio">语音设置与麦克风测试 ›</button>
    </div>
    <div class="prefPane" hidden>
      ${toggle('quiet','勿扰模式')}
      <small>关闭消息横幅、来电铃声和托盘提醒，保留未读数与接听界面。</small>
      ${toggle('dm','好友私信提醒')}${toggle('channel','频道消息提醒')}
      ${toggle('tone','消息提示音')}${toggle('ring','好友来电铃声')}
      <label>提示音量<input name="volume" type="range" value="${prefs.volume}" min="0" max="100"><output id="prefVolume"></output></label>
      <button type="button" id="tryTone">试听提示音</button>
    </div>
    <div class="prefPane" hidden>
      <label>前台按住发言<select name="pttKey">${codeOptions(prefs.pttKey)}</select></label>
      <small>在语音设置启用按键说话并开麦后生效。输入文字时不会触发。</small>
      ${native?`<h4>Windows 全局快捷键</h4>${keyFields.map((title,i)=>`<label>${title}<span>Ctrl + Alt + <select aria-label="${title}" class="binding">${codeOptions(native.keys[i])}</select></span></label>`).join('')}<small>托盘菜单可关闭全局快捷键。关闭主窗口后通话仍会继续。</small>`:'<p class="muted">Windows 桌面版还支持后台全局快捷键。</p>'}
    </div>
    <div id="prefStatus" role="status"></div>
    <div class="line"><button type="button" id="resetPrefs">恢复默认</button><button class="primary push">保存设置</button></div>
  </form>`
  const form=$('#preferences'),f=form.elements
  const status=$('#prefStatus'),tabs=form.querySelectorAll('.prefTabs button')
  function tab(n){
    tabs.forEach((btn,i)=>btn.setAttribute('aria-pressed',i===n))
    form.querySelectorAll('.prefPane').forEach((pane,i)=>pane.hidden=i!==n)
  }
  tabs.forEach((btn,i)=>btn.onclick=()=>tab(i))
  f.appearance.value=theme.value
  f.volume.oninput=()=>$('#prefVolume').value=f.volume.value+'%'
  f.volume.oninput()
  $('#tryTone').onclick=async()=>{
    enableRingtone()
    if(ringtone?.state==='suspended')await ringtone.resume()
    playTone(Number(f.volume.value),[520,660])
  }
  $('#goAudio').onclick=()=>audioSettings()
  const bindings=[...form.querySelectorAll('.binding')]
  $('#resetPrefs').onclick=()=>{
    for(const [k,v] of Object.entries(defaults)){
      if(typeof v==='boolean')f[k].checked=v
      else f[k].value=v
    }
    f.appearance.value='auto'
    bindings.forEach((el,i)=>el.value='MDOV'[i])
    f.volume.oninput()
    status.textContent='点击保存后恢复默认设置'
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(form.dataset.busy)return
    const keys=bindings.map(el=>el.value).join('')
    if(new Set(keys).size!==keys.length){
      tab(2);status.textContent='全局快捷键不能重复，请选择不同的按键。';return
    }
    const next={...defaults}
    for(const [k,v] of Object.entries(defaults))next[k]=typeof v==='boolean'?f[k].checked:typeof v==='number'?Number(f[k].value):f[k].value
    const appearance=f.appearance.value
    form.dataset.busy='1'
    try{
      if(native&&keys!==native.keys)await native.save(keys)
      prefs=next
      theme.value=appearance
      theme.onchange()
      document.body.classList.toggle('reduce',prefs.reduce)
      if(prefs.quiet)$('#alertToast').hidden=true
      if(current?.key)render()
      localStorage.setItem('echo.preferences',JSON.stringify(next))
      if(form.isConnected)dlg.close()
    }catch(err){status.textContent=err.message;tab(native?2:0)}
    finally{delete form.dataset.busy}
  }
  dlg.showModal()
}

const theme=$('#theme'),systemDark=matchMedia('(prefers-color-scheme: dark)')
function applyTheme(){
  const dark=theme.value==='dark'||(theme.value==='auto'&&systemDark.matches)
  document.body.classList.toggle('dark',dark)
  // Installed app: the phone's status bar takes this colour
  $('meta[name=theme-color]')?.setAttribute('content',dark?'#0c0e12':'#f3f4f7')
}
if('serviceWorker' in navigator&&isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{})
try{
  const saved=localStorage.getItem('echo.theme')
  if(['auto','light','dark'].includes(saved))theme.value=saved
}catch{}
theme.onchange=()=>{
  applyTheme()
  try{localStorage.setItem('echo.theme',theme.value)}catch{}
}
systemDark.addEventListener('change',applyTheme)
applyTheme()
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const colors=['c9dcff 355b9b','ffdbbf 9a552f','dbd3ff 6654a7','bde8dd 236f65','ffd4df a04964','f5e4b6 84622a']
const avatar=(name,i,photo)=>photo?`<div class="avatar"><img alt="" src="${esc(photo)}"></div>`:`<div class="avatar" style="--bg:#${colors[i%6].replace(' ',';--fg:#')}">${esc([...name][0])}</div>`
const button=(key,title,action,cls='')=>`<button class="${cls}" aria-label="${title}" title="${title}" onclick="${action}">${icon(key)}</button>`
const post=(path,data,options={})=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),...options})
let current=null, mode=0
matchMedia('(max-width:800px)').addEventListener('change',event=>{
  if(!event.matches&&mode===0)main.classList.remove('open')
})
const locked=document.documentElement.hasAttribute('data-locked')
function inviteId(value){
  const id=value.trim().split('#').pop()
  return /^[\w-]{24}$/.test(id)?id:''
}
function lobby(message=''){
  document.body.classList.add('home')
  const invited=inviteId(location.hash)
  let name=''
  try{name=localStorage.getItem('echo.name')||''}catch{}
  main.className=''
  main.innerHTML=`<form class="lobby">
    <div class="hero">${art}<h1>Echo</h1><span>和朋友一起聊聊</span></div>
    <div id="notice" role="status"></div>
    <label>你的昵称<input name="nickname" required maxlength="24" placeholder="朋友们怎么称呼你？" value="${esc(name)}"></label>
    <label>邀请链接或房间码<input name="invite" placeholder="留空创建新房间" value="${invited}"></label>
    <label id="titleField">房间名称<input name="roomTitle" maxlength="36" value="周末开黑"></label>
    ${locked?'<label>服务器口令<input name="secret" type="password" required autocomplete="current-password" placeholder="向服务器管理员获取"></label>':''}
    <button class="primary">创建房间</button>
    <p class="muted">入场时麦克风关闭 · 最多 6 人 · ${locked?'需要服务器口令':'任何持有链接的人都可以加入'}</p>
  </form>`
  $('#hint').textContent='临时房间 · 聊天记录仅在本次通话中显示'
  $('#notice').textContent=message
  const form=$('.lobby')
  form.invite.oninput=()=>{
    const joining=!!form.invite.value.trim()
    $('#titleField').hidden=joining
    form.querySelector('button').textContent=joining?'加入房间':'创建房间'
  }
  form.invite.oninput()
  accountEntry()
  form.onsubmit=e=>{
    e.preventDefault()
    const name=form.nickname.value.trim(),value=form.invite.value.trim()
    if(!name)return $('#notice').textContent='请输入昵称'
    if(value&&!inviteId(value))return $('#notice').textContent='请检查邀请链接或房间码'
    const room=inviteId(value)||Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('')
    form.querySelector('button').disabled=true
    $('#notice').textContent='正在连接…'
    join(room,name,value?'语音房间':form.roomTitle.value.trim()||'周末开黑',form.secret?.value)
  }
}
function notice(s,text){
  if(s===current&&$('#notice'))$('#notice').textContent=text
}
function send(s,event){
  if(s!==current||!s.key)return
  s.out=s.out.then(async()=>{
    for(let attempt=0;;attempt++){
      if(s!==current||!s.key)return
      let res
      try{res=await post('/event',{key:s.key,...event},{signal:AbortSignal.timeout(12000)})}
      catch(error){
        if(event.type==='signal'||attempt>=2){error.fatal=event.type==='signal';throw error}
        await new Promise(done=>setTimeout(done,500*2**attempt))
        continue
      }
      if(res.status===403&&s.channel)return notice(s,'已被频道禁言')
      if(res.status===401){const error=Error('HTTP 401');error.fatal=true;throw error}
      if(res.ok)return
      if((res.status===429||res.status>=500)&&event.type!=='signal'&&attempt<3){
        await new Promise(done=>setTimeout(done,500*2**attempt))
        continue
      }
      const error=Error('HTTP '+res.status)
      error.status=res.status
      throw error
    }
  }).catch(error=>{
    if(s!==current)return
    if(error.fatal)return recover(s)
    if(error.status===429)return notice(s,'操作过于频繁，请稍后重试')
    notice(s,event.type==='chat'?'消息发送失败，请检查网络后重试':'状态同步失败，请检查网络')
  })
}
function recover(s){
  if(current!==s||s.recovering)return
  if(s.direct)return leave(s,'好友通话已断开')
  if(s.attempt>=3)return leave(s,'重连失败，请检查网络后重新加入')
  s.recovering=true
  leave(s,'',true)
  current={...s,key:null,peers:new Map()}
  s=current
  const delay=2**s.attempt
  document.body.classList.add('home')
  main.className=''
  main.innerHTML=`<div class="desk"><h3>连接中断</h3><p id="notice">${delay} 秒后尝试重连 · 第 ${s.attempt+1} / 3 次</p><button class="primary" onclick="leave(current)">取消并退出</button></div>`
  $('#hint').textContent='已停止共享，重连后默认静音'
  s.timer=setTimeout(()=>{
    if(current===s)join(s.room,s.name,s.title,s.password,s.channel,s.attempt+1)
  },delay*1000)
}
function leave(s,message='',switching=false){
  if(!s||current!==s)return
  current=null
  if(!switching&&!s.channel&&!s.direct)chatDrafts.delete('room:'+s.room)
  clearTimeout(s.timer)
  clearTimeout(s.stable)
  if(s.key)post('/event',{type:'leave',key:s.key},{keepalive:true}).catch(()=>{})
  else if(s.direct)post('/account',{op:'call',viewer:accountState.me?.id,action:'end',call:s.direct.id},{keepalive:true}).catch(()=>{})
  clearInterval(s.meter)
  s.controller.abort()
  s.track?.stop()
  s.screen?.stop()
  s.screenAudio?.stop()
  stopMeter(s)
  for(const p of s.peers.values())drop(p)
  dlg.close()
  if(!message&&!switching)history.replaceState(null,'',location.pathname)
  if(!switching){if(s.channel||s.direct)dashboard(message);else lobby(message)}
}
window.addEventListener('pagehide',()=>leave(current))
async function join(room,name,title,password,channel,attempt=0,direct){
  const s=current={room,name,title,password,channel,attempt,direct,controller:new AbortController(),peers:new Map(),log:[],out:Promise.resolve(),unread:0,muted:true,deaf:false}
  function watchdog(){
    clearTimeout(s.timer)
    s.timer=setTimeout(()=>recover(s),s.key?35000:15000)
  }
  watchdog()
  try{
    const res=await post('/join',{room,name,title,password,channel,call:direct?.id},{signal:s.controller.signal})
    if(s!==current||s.recovering)return
    if(direct&&!res.ok)return leave(s,'好友通话已结束或无法接通')
    if(res.status>=500)return recover(s)
    if(channel&&!res.ok){
      if(res.status===401||res.status===403){
        const error=await res.text()
        if(current!==s)return
        if(!error){accountState={me:null,spaces:[]};return leave(s,'请重新登录后进入频道')}
        leave(s,error)
        const c=activeSpace()?.channels.find(c=>c.id===channel)
        if(res.status===401&&c){c.access='password';askChannelPassword(c,error)}
        return
      }
      return leave(s,({403:'请重新登录后进入频道',409:'频道已满',429:'切换过于频繁，请稍后重试'})[res.status]||'无法加入频道')
    }
    if(res.status===401||res.status===429){
      if(attempt)return leave(s,'重连未成功，请检查口令或稍后重新加入')
      clearTimeout(s.timer)
      notice(s,res.status===401?'服务器口令不正确，请重试':'加入过于频繁，请稍后重试')
      current=null
      $('.lobby button').disabled=false
      $('.lobby').secret?.select()
      return
    }
    if(!res.ok)return leave(s,res.status===409?'房间或服务器已满':'加入失败，请检查房间信息')
    let buffer=''
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
    while(current===s){
      const {value,done}=await reader.read()
      if(done||s!==current||s.recovering)break
      watchdog()
      const lines=(buffer+value).split('\n')
      buffer=lines.pop()
      for(const line of lines)receive(s,JSON.parse(line))
    }
  }catch(error){if(current===s)console.warn(error)}
  recover(s)
}
function receive(s,event){
  const {type,id,user}=event
  if(type==='callEnded')return leave(s,'对方已挂断')
  if(type==='moved'&&s.channel&&current===s){
    const dest=event.destination,space=activeSpace()
    const known=space.channels.find(c=>c.id===dest.id)
    if(known)Object.assign(known,dest)
    else space.channels.push(dest)
    leave(s,'',true)
    main.innerHTML='<div class="desk"><div id="notice">管理员正在移动你…</div></div>'
    join(dest.id,accountState.me.nick,dest.label,undefined,dest.id)
    current.moved=true
    return
  }
  if(type==='accessChanged'){
    leave(s,'频道权限已更新，请刷新后重新进入')
    return
  }
  if(type==='removed'){
    const removed=accountState.spaces.find(space=>space.id===event.space)
    for(const c of removed?.channels||[])chatDrafts.delete('channel:'+c.id)
    accountState.spaces=accountState.spaces.filter(v=>v.id!==event.space)
    leave(s,'你已离开该服务器')
    return
  }
  if(type==='welcome'){
    Object.assign(s,{key:event.key,id,silenced:!!event.self.silenced,title:event.title,iceServers:event.iceServers})
    s.stable=setTimeout(()=>{s.attempt=0},30000)
    if(s.channel||s.direct){
      s.name=event.self.name
      s.color=event.self.color
      s.photo=event.self.photo
      s.log=event.history||[]
      if(s.channel){s.through=event.through||0;updateUnread(s)}
    }else history.replaceState(null,'','#'+s.room)
    try{localStorage.setItem('echo.name',s.name)}catch{}
    document.body.classList.remove('home')
    s.meter=setInterval(()=>levels(s),220)
    for(const u of event.users)peer(s,u,false)
    render()
    if(s.channel)refreshRoster()
    if(s.moved)notice(s,'管理员已将你移至「'+s.title+'」，麦克风已关闭')
    if(s.attempt)notice(s,'已重新连接，麦克风已关闭')
    if(!navigator.mediaDevices?.getUserMedia)notice(s,'麦克风需要 HTTPS 或本机 localhost 地址')
  }
  if(type==='ice'&&Array.isArray(event.iceServers))renewRelay(s,event.iceServers)
  if(type==='joined'){peer(s,user,true);render()}
  const p=s.peers.get(id)
  if(type==='left'&&p){if(s.watching===id)endWatch(s);drop(p);s.peers.delete(id);render()}
  if(type==='silence'){
    if(id===s.id){
      s.silenced=event.silenced
      s.muted=true
      if(s.silenced)stopSharing(s)
      syncMic(s)
      updateChatLock(s)
      notice(s,s.silenced?'已被频道禁言，可继续收听':'已解除禁言，可手动开麦')
    }else if(p){
      p.user.silenced=event.silenced
      p.user.muted=true
      p.audio.muted=s.deaf||event.silenced||!!p.localMuted
      if(event.silenced){
        p.sharing=false
        if(p.mediaTrack)p.mediaTrack.enabled=false
        if(s.watching===id)endWatch(s)
      }
      p.menu?.refresh()
      render()
    }
    return
  }
  if(type==='mute'){
    if(!p||p.user.muted===event.muted)return
    p.user.muted=event.muted
    render()
  }
  if(type==='profile'){
    const patch={name:event.name,color:event.color,photo:event.photo}
    // Profile broadcasts identify an account, which can have multiple connections.
    if(id===accountState.me?.id){
      Object.assign(s,patch)
      Object.assign(accountState.me,{nick:event.name,color:event.color,photo:event.photo})
    }
    for(const peer of s.peers.values()){
      if((s.direct?.other.id||peer.user.account)===id)Object.assign(peer.user,patch)
    }
    const contact=contacts.find(c=>c.id===id)
    if(contact)Object.assign(contact,{nick:event.name,color:event.color,photo:event.photo})
    if(id===s.direct?.other.id)s.title=contact?.alias||event.name
    if(s.channel)refreshRoster()
    render()
    if(dlg.open&&$('#messages'))messages()
  }
  if(type==='signal'&&p)queue(p,async()=>{
    const {description,candidate,screen,watch}=event.signal
    if(typeof screen==='boolean'){
      if(p.user.silenced&&screen)return
      p.sharing=screen
      p.menu?.refresh()
      p.hasSound=!!event.signal.withSound
      if(screen&&s.watching===id)s.updateShareAudio?.()
      if(!screen&&s.watching===id)endWatch(s)
      render()
      return
    }
    if(typeof watch==='boolean'){
      if(!p.videoSender)return
      p.subscribed=!!(watch&&s.screen)
      await syncShareSender(s,p)
      return
    }
    if(event.signal.renew){
      if(p.caller)restartPeer(s,p)
      return
    }
    if(event.signal.unavailable){
      if(s.watching===id){
        endWatch(s)
        render()
        notice(s,'未能接收共享画面，请重新观看。')
      }
      return
    }
    if(candidate)return p.pc.addIceCandidate(candidate)
    await p.pc.setRemoteDescription(description)
    if(description.type==='offer'){
      const [tx,media]=p.pc.getTransceivers().filter(t=>t.receiver.track.kind==='audio')
      if(media){
        media.direction='sendrecv'
        p.mediaSender=media.sender
      }
      const video=p.pc.getTransceivers().find(t=>t.receiver.track.kind==='video')
      if(video){
        video.direction='sendrecv'
        p.videoSender=video.sender
      }
      tx.direction='sendrecv'
      p.sender=tx.sender
      if(s.track)await p.sender.replaceTrack(s.track)
      await describe(s,p)
      if(s.screen&&video)screenSignal(s,p,{screen:true})
    }
    await applyVoiceRate(s,p)
  })
  if(type==='changed'){
    const m=s.log.find(m=>m.mid===event.mid)
    if(!m)return
    const {type,...patch}=event
    Object.assign(m,patch)
    if(m.removed)Object.assign(m,{text:'',file:null,reply:null,reactions:null,pinned:false,mentions:[]})
    if(s.channel&&updateUnread(s))render()
    if(dlg.open&&$('#messages'))messages()
    return
  }
  if(type==='chat'){
    s.log.push(event)
    if(s.log.length>(s.channel?50:200))s.log.shift()
    if(id!==s.id&&!readingChat($('#messages')))notifyChat('channel',null,mentionsMe(event))
    if(s.channel&&updateUnread(s))render()
    if(dlg.open&&$('#messages'))messages()
    else if(!s.channel&&id!==s.id){s.unread++;render()}
  }
}
function drop(p){
  p.menu?.close()
  clearTimeout(p.retry)
  p.pc.onconnectionstatechange=null
  p.pc.close()
  p.audio.srcObject=null
  p.audio.remove()
}
function queue(p,fn){
  p.work=p.work.then(fn).catch(error=>{
    console.warn(error)
    if(p.pc.signalingState!=='closed'){p.failed=true;render()}
  })
}
async function describe(s,p){
  await p.pc.setLocalDescription()
  send(s,{type:'signal',to:p.user.id,signal:{description:p.pc.localDescription}})
}
function peer(s,user,caller){
  const pc=new RTCPeerConnection({iceServers:s.iceServers})
  const audio=document.createElement('audio')
  if(sound.output&&audio.setSinkId)audio.setSinkId(sound.output).catch(()=>notice(s,'无法使用指定的扬声器，已回到默认输出'))
  audio.muted=s.deaf||!!user.silenced
  document.body.append(audio)
  const sender=caller?pc.addTransceiver('audio',{direction:'sendrecv'}).sender:null
  const p={pc,audio,user,sender,caller,work:Promise.resolve()}
  if(caller){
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
    if(track.kind==='video'){p.video=track;if(p.sharing)render();return}
    if(transceiver!==pc.getTransceivers().find(t=>t.receiver.track.kind==='audio')){
      p.mediaTrack=track
      if(s.watching===user.id)s.updateShareAudio?.()
      return
    }
    audio.srcObject=new MediaStream([track])
    audio.play().catch(()=>{if(current===s){s.blocked=true;render()}})
  }
  if(sender&&s.track)queue(p,()=>sender.replaceTrack(s.track))
  if(caller)queue(p,async()=>{
    await describe(s,p)
    if(s.screen)screenSignal(s,p,{screen:true})
  })
}
function scheduleRecovery(s,p){
  if(p.retry||p.tries>=3)return
  p.retry=setTimeout(()=>{
    p.retry=null
    if(current!==s||!['failed','disconnected','connecting'].includes(p.pc.connectionState))return
    p.tries=(p.tries||0)+1
    restartPeer(s,p)
    scheduleRecovery(s,p)
  },p.tries?8000:3000)
}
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
  if(signal.screen)signal.withSound=!!s.screenAudio&&!!p.mediaSender
  send(s,{type:'signal',to:p.user.id,signal})
}
async function syncShareSender(s,p){
  if(current!==s||!p.videoSender)return
  const track=p.subscribed?s.screen:null
  try{
    await p.videoSender.replaceTrack(track||null)
    if(p.mediaSender)await p.mediaSender.replaceTrack(track&&track===s.screen&&s.screenAudio||null)
    p.viewing=!!track&&track===s.screen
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
  dlg.querySelector('h3').textContent=switching?'切换共享源':'共享屏幕'
  $('#panel').innerHTML=`<form id="shareOptions">
    <label>画质上限<select name="quality"><option value="720">720p · 节省带宽</option><option selected value="1080">1080p · 高清</option><option value="1440">1440p · 高画质</option></select></label>
    <label>帧率上限<select name="fps"><option value="15">15 fps · 文档</option><option selected value="30">30 fps · 日常</option><option value="60">60 fps · 游戏</option></select></label>
    <label>共享标签页或系统声音<input name="withSound" type="checkbox"></label>
    <small>如需声音，请在浏览器选择器里也勾选音频。麦克风静音不会停止共享音频。实际画质与声音支持取决于设备和共享来源。</small>
    <p>当前及后来加入的成员均可观看。建议选择单个窗口，避免共享 Echo 自身造成画面重复。</p>
    <button class="primary">选择共享内容</button></form>`
  const form=$('#shareOptions')
  if(switching){
    form.quality.value=s.captureHeight||1080
    form.fps.value=s.captureFps||30
    form.querySelector('p').textContent='选择期间继续共享原画面。确认后，正在观看的成员会看到新画面。新来源的声音需重新勾选。'
    form.querySelector('button').textContent='选择新来源'
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const options={height:Number(form.quality.value),fps:Number(form.fps.value),audio:form.withSound.checked}
    dlg.close()
    if(current===s&&s.screen===original)toggleScreen(options,switching)
  }
  dlg.showModal()
}
async function toggleScreen({height=1080,fps=30,audio=false}={},switching=false){
  const s=current
  const old=s.screen
  if(old&&!switching)return stopSharing(s)
  if(s.picking||s.silenced||switching&&!old)return
  s.picking=true
  let stream
  try{
    stream=await navigator.mediaDevices.getDisplayMedia({
      video:{height:{ideal:height,max:height},width:{max:Math.round(height*16/9)},frameRate:{ideal:fps,max:fps}},
    audio:audio?{suppressLocalAudioPlayback:false}:false
    })
    const [track]=stream.getVideoTracks()
    if(s!==current||s.recovering||s.silenced||s.screen!==old||!track||track.readyState==='ended'){
      stream.getTracks().forEach(t=>t.stop())
      return
    }
    const oldAudio=s.screenAudio
    s.screen=track
    s.captureHeight=height
    s.captureFps=fps
    if(!old)s.hidePreview=false
    const media=s.screenAudio=audio?stream.getAudioTracks().find(t=>t.readyState==='live')||null:null
    for(const t of stream.getTracks())if(t!==track&&t!==media)t.stop()
    if(media)media.onended=()=>{if(s.screenAudio===media)stopScreenAudio(s)}
    track.onended=()=>{if(s.screen===track)stopSharing(s)}
    if(old&&old!==track)old.stop()
    if(oldAudio&&oldAudio!==media)oldAudio.stop()
    for(const p of s.peers.values())if(p.videoSender){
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
  s.watching=null
  if(dlg.classList.contains('viewer'))dlg.close()
  if(s.viewerCleanup)s.viewerCleanup()
  if(id&&s.peers.has(id))screenSignal(s,s.peers.get(id),{watch:false})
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
  $('#panel').innerHTML=`<video muted autoplay playsinline controls disablepictureinpicture></video>
    <div class="shareAudio line" hidden><button id="shareMute">静音</button><input id="shareVolume" aria-label="共享音量" type="range" min="0" max="100"><output for="shareVolume"></output></div>
    <div class="viewerTools"><small role="status">正在加载画面…</small>
    <button id="pip" hidden>画中画</button>
    ${own?'':'<button id="mini">小窗观看</button>'}
    <button id="expand">全屏</button></div>`
  const video=$('#panel video'),label=$('.viewerTools small')
  const stream=new MediaStream([track])
  const audioBar=$('.shareAudio'),volume=$('#shareVolume'),mute=$('#shareMute'),pip=$('#pip')
  const miniButton=$('#mini')
  function status(){
    label.textContent=own?'本机预览 · 不回放自身声音':audioBar.hidden?'仅画面':s.deaf?'已关闭收听':'含共享声音'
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
  const timer=setTimeout(()=>{
    if(video.videoWidth===0)label.textContent='仍未收到画面，请检查网络，或关闭后重新观看。'
  },7000)
  $('#expand').onclick=async()=>{
    try{
      if(video.requestFullscreen)await video.requestFullscreen()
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
    video.onvolumechange=null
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
function shareStrip(s,peers){
  if(!s.screen&&!peers.some(p=>p.sharing))return ''
  const count=peers.filter(p=>p.viewing&&p.pc.connectionState==='connected').length
  const spec=s.screen?.getSettings()
  return `<div class="shares">
    ${s.screen?`<div class="liveCard">
      <button class="localPreview" onclick="watchScreen(current.id)" title="放大预览">${s.hidePreview?'放大预览':'<video muted autoplay playsinline></video>'}</button>
      <div class="liveInfo"><b>我的共享 · ${count} 人观看</b>
      <small>${spec.height?spec.height+'p':''} ${spec.frameRate?Math.round(spec.frameRate)+' fps':''} · ${s.screenAudio?'含声音':'仅画面'}</small>
      <button onclick="current.hidePreview=!current.hidePreview;render()">${s.hidePreview?'显示':'隐藏'}预览</button>
      <button id="switchShare" onclick="shareOptions(true)">切换来源</button>
      ${s.screenAudio?'<button onclick="stopScreenAudio(current)">停止声音</button>':''}
      <button class="stopShare" onclick="stopSharing(current)">停止共享</button></div></div>`:''}
    ${peers.filter(p=>p.sharing).map(p=>{
      const mini=s.watching===p.user.id&&!s.viewerCleanup
      return `<div class="liveCard"><button class="watch" onclick="watchScreen('${p.user.id}')">
      ${mini?'<video muted autoplay playsinline></video>':icon('screen')}
      <span>${mini?'放大':'观看'} · ${esc(peerName(s,p.user))}</span></button>
      ${mini?'<button class="stopShare" onclick="endWatch(current);render()">退出观看</button>':p.hasSound?'<small>含声音</small>':''}</div>`
    }).join('')}
  </div>`
}
function bindPreviews(s){
  const preview=$('.localPreview video'),mini=$('.watch video')
  if(preview)preview.srcObject=new MediaStream([s.screen])
  const p=s.peers.get(s.watching)
  if(mini&&p?.video)mini.srcObject=new MediaStream([p.video])
}
function playAudio(){
  const s=current
  s.blocked=false
  for(const p of s.peers.values())if(p.audio.srcObject)p.audio.play().catch(()=>notice(s,'浏览器未允许播放，请检查站点声音设置'))
  render()
}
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
async function peerMenu(id,x,y){
  const s=current,p=s?.peers.get(id)
  if(!p||dlg.open||callBox.open)return
  releaseTalk()
  $('#peerMenu')?.close()
  const box=document.createElement('dialog')
  p.menu=box
  box.id='peerMenu'
  box.setAttribute('aria-label','成员操作')
  const target=s.direct?.other.id||p.user.account
  const friend=target&&contacts.find(c=>c.id===target&&c.status==='friend')
  box.innerHTML=`<div class="line"><b>${esc(friend?.alias||peerName(s,p.user))}</b><button class="push dismiss" aria-label="关闭成员操作">×</button></div>
    <label class="line">语音音量 <output class="push"></output></label>
    <input aria-label="语音音量" type="range" min="0" max="100" value="${Math.round(p.audio.volume*100)}">
    <button class="localMute"></button>
    ${friend?'<button class="quickDm">发送私信</button>':''}
    <button class="quickWatch" hidden>观看共享</button>
    <div class="quickAdmin"></div><small role="status"></small>`
  const close=()=>box.close()
  box.onclose=()=>{window.removeEventListener('resize',position);if(p.menu===box)p.menu=null;box.remove()}
  box.querySelector('.dismiss').onclick=close
  box.onclick=e=>{
    if(e.target!==box)return
    const r=box.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
  }
  const slider=box.querySelector('input'),mute=box.querySelector('.localMute')
  function update(){
    box.querySelector('.quickWatch').hidden=!p.sharing
    const silence=box.querySelector('.quickSilence')
    if(silence)silence.textContent=p.user.silenced?'解除频道禁言':'频道禁言'
    box.querySelector('output').textContent=slider.value+'%'
    mute.textContent=p.localMuted?'恢复收听此人':'仅在我这里静音'
    mute.setAttribute('aria-pressed',String(!!p.localMuted))
  }
  box.refresh=update
  slider.oninput=()=>{
    p.audio.volume=Number(slider.value)/100
    const volume=document.getElementById('member-'+id)?.querySelector('.volume')
    if(volume)volume.value=slider.value
    update()
  }
  mute.onclick=()=>{
    p.localMuted=!p.localMuted
    p.audio.muted=!!(p.localMuted||s.deaf||p.user.silenced)
    update()
    render()
  }
  update()
  if(friend)box.querySelector('.quickDm').onclick=()=>{close();openConversation(target)}
  box.querySelector('.quickWatch').onclick=()=>{close();watchScreen(id)}
  document.body.append(box)
  box.showModal()
  function position(){
    if(innerWidth<560||!x&&!y){
      box.style.margin=box.style.left=box.style.top=''
      return
    }
    box.style.margin='0'
    box.style.left=Math.max(8,Math.min(x,innerWidth-box.offsetWidth-10))+'px'
    box.style.top=Math.max(8,Math.min(y,innerHeight-box.offsetHeight-10))+'px'
  }
  window.addEventListener('resize',position)
  position()
  const space=activeSpace()
  if(!s.channel||!target||!space||space.role==='member'||target===accountState.me.id)return
  const note=box.querySelector('[role=status]')
  try{
    const res=await post('/account',{op:'state'},{signal:AbortSignal.timeout(6000)})
    if(!res.ok)return
    const state=await res.json()
    if(!box.open||s!==current||state.me?.id!==accountState.me?.id)return
    const fresh=state.spaces.find(v=>v.id===space.id)
    const person=fresh?.people.find(v=>v.id===target)
    if(!person||!(fresh.role==='owner'&&person.role==='admin'||fresh.role!=='member'&&person.role==='member'))return
    const destinations=fresh.channels.filter(c=>c.id!==s.channel&&c.access==='open')
    const panel=box.querySelector('.quickAdmin')
    panel.innerHTML=`<small>频道管理 · @${esc(person.login)}</small><button class="quickSilence">${p.user.silenced?'解除频道禁言':'频道禁言'}</button>
      ${destinations.length?`<div class="line"><select aria-label="选择目标频道"><option value="">移至频道…</option>${destinations.map(c=>`<option value="${c.id}" ${c.listeners.length>=c.capacity?'disabled':''}>${esc(c.category)} / ${esc(c.label)} · ${c.listeners.length}/${c.capacity}</option>`).join('')}</select><button disabled>移动</button></div>`:''}`
    async function apply(data){
      if(waiting||current!==s||!box.open)return
      waiting=true
      try{
        const response=await post('/account',{...data,target,space:space.id,channel:s.channel,peer:id},{signal:AbortSignal.timeout(10000)})
        if(!response.ok)throw Error(await response.text()||'操作失败')
        close()
        refreshRoster()
      }catch(e){note.textContent=e.message}
      finally{waiting=false}
    }
    panel.querySelector('.quickSilence').onclick=()=>apply({op:'silence',silenced:!p.user.silenced})
    const select=panel.querySelector('select')
    if(select){
      select.onchange=()=>select.nextElementSibling.disabled=!select.value
      select.nextElementSibling.onclick=()=>apply({op:'move',destination:select.value})
    }
    position()
  }catch{note.textContent='未能读取管理选项，请稍后重试'}
}
function render(closeMenu=false){
  const s=current
  if(!s?.key)return
  const info=!main.querySelector('section')?'':$('#notice')?.textContent||''
  const peers=[...s.peers.values()]
  const muted=s.muted||s.deaf
  const canInvite=!s.direct&&(!s.channel||activeSpace().invite)
  const roomType=s.direct?'好友通话':s.channel?activeSpace().label:'临时房间'
  const cards=[{user:{silenced:s.silenced,name:s.name+'（我）',color:s.color,photo:s.photo,muted:muted||sound.ptt&&!s.holding}},...peers]
  $('nav').innerHTML=['频道视图','专注模式'].map((v,i)=>`<button class="${mode===i?'on':''}" onclick="mode=${i};render(true)">${v}</button>`).join('')
  $('#hint').textContent=(sound.ptt?(muted?'麦克风关闭':s.holding?'正在发言':'按住 '+prefs.pttKey+' 发言'):'点对点语音')+' · '+peers.filter(p=>p.pc.connectionState==='connected').length+' / '+peers.length+' 位成员已连通'
  const menuOpen=!closeMenu&&main.classList.contains('open')
  const search=$('#findChannel')
  const selection=search&&document.activeElement===search?[search.selectionStart,search.selectionEnd]:null
  const channelScroll=$('aside .channelTree')?.scrollTop||0
  const scrollTop=$('aside')?.scrollTop||0
  const peopleScroll=$('.people')?.scrollTop||0
  main.className=['grid','focus'][mode]+(menuOpen?' open':'')
  main.innerHTML=`<aside><div class="brand line">${icon('logo')}Echo${button('cross','关闭','render(true)','push close')}</div>
    ${s.channel?'<b>'+esc(activeSpace().label)+'</b>'+channelFilter(activeSpace())+'<div class="channelTree">'+channelList(activeSpace(),s.channel)+'</div>':`<div class="label">${s.direct?'好友通话':'当前房间'}</div>
    <button class="room active" onclick="render(true)">${icon('sound')}<b style="overflow-wrap:anywhere">${esc(s.title)}</b></button>
    `}
    ${canInvite?'<button onclick="invite()">'+icon('add')+'邀请朋友</button>':''}
    <button onclick="chat()">${icon('chat')}${s.direct?'好友私聊':'房间聊天'}</button>
    ${friendsButton()}
    <div class="me line">${avatar(s.name,s.color??0,s.photo)}<div>${esc(s.name)}<br><small>${muted?'已静音':sound.ptt?(s.holding?'正在发言':'按住 '+prefs.pttKey+' 发言'):'麦克风已打开'}</small></div></div></aside>
    <section><div class="top line">${button('menu','菜单',"main.classList.add('open')",'menu')}<b>${mode===1?esc(s.title):'语音空间'}</b>
    <button class="push green" title="通话质量" onclick="networkInfo()" style="white-space:nowrap">● 网络</button>${canInvite?button('add','邀请朋友','invite()'):''}${button('chat','聊天','chat()')}${s.unread?'<span class="unreadCount" aria-label="'+s.unread+' 条未读消息">'+s.unread+'</span>':''}</div>
    <div id="notice" role="status"></div>
    ${s.inputLost?'<button class="inputLost" onclick="audioSettings()">麦克风已断开 · 重新选择设备 ›</button>':''}
    ${shareStrip(s,peers)}
    ${s.blocked?'<button class="primary" onclick="playAudio()">点击播放房间声音</button>':''}
    <div class="hero">${art}<h1>${esc(s.title)}</h1><span title="${esc(roomType)}">${cards.length} / ${s.direct?2:s.channel?(activeSpace().channels.find(c=>c.id===s.channel)?.capacity??6):6} 人　·　${esc(roomType)}</span></div>
    <div class="label caption">${s.direct?'通话成员':'频道成员'}　${cards.length}</div>
    <div class="people">${cards.map(({user,pc,failed,audio,localMuted},i)=>{
      const name=audio?peerName(s,user):user.name
      const state=failed?'failed':pc?.connectionState
      const status=user.silenced?'频道禁言':({new:'连接中',connecting:'连接中',failed:'语音连接失败',disconnected:'语音已中断'})[state]
      return `<div id="member-${user.id||s.id}" class="person" ${audio?`data-peer-id="${user.id}"`:''}>${audio?`<button class="peerMore" aria-label="操作成员 ${esc(name)}" aria-haspopup="dialog">${localMuted?icon('mute'):'•••'}</button>`:''}${avatar(user.name,user.color??i,user.photo)}<span class="identity" title="${esc(name)}"><span class="nickname">${esc(name)}</span>${icon(user.muted?'mute':'mic')}</span>${status?'<small>'+status+'</small>':''}${audio&&!status?`<input class="volume" type="range" aria-label="成员音量" title="成员音量" min="0" max="100" value="${Math.round(audio.volume*100)}" oninput="current.peers.get('${user.id}').audio.volume=this.value/100">`:''}</div>`
    }).join('')}</div>
    <div class="controls">${button(muted?'mute':'mic',muted?'开启麦克风':'静音','mic()',muted?'off':'')}${button('ear',s.deaf?'恢复收听':'关闭收听并静音','setDeaf(!current.deaf)',s.deaf?'off':'')}${button('screen',s.screen?'停止共享':'共享屏幕','shareOptions()',s.screen?'off':'')}${button('settings','语音设置','audioSettings()')}${button('leave','离开房间','leave(current)','leave')}</div></section>`
  for(const card of main.querySelectorAll('[data-peer-id]')){
    const button=card.querySelector('.peerMore')
    button.onclick=()=>{
      const rect=button.getBoundingClientRect()
      peerMenu(card.dataset.peerId,rect.left,rect.bottom)
    }
    card.oncontextmenu=e=>{
      e.preventDefault()
      peerMenu(card.dataset.peerId,e.clientX,e.clientY)
    }
  }
  bindPreviews(s)
  updateCallBar(s)
  if(selection&&$('#findChannel')&&!closeMenu){
    $('#findChannel').focus({preventScroll:true})
    $('#findChannel').setSelectionRange(...selection)
  }
  if(channelScroll&&$('aside .channelTree'))$('aside .channelTree').scrollTop=channelScroll
  $('aside').scrollTop=scrollTop
  $('.people').scrollTop=peopleScroll
  notice(s,info)
  updateBadge()
}
function invite(){
  if(current.channel)return editor('invite')
  dlg.querySelector('h3').textContent='邀请朋友'
  $('#panel').innerHTML='<p>仅分享给信任的朋友。房间使用点对点语音，参与者之间可能看到彼此的网络地址。</p><input readonly aria-label="邀请链接"><button class="primary">复制链接</button><p class="muted"></p>'
  const input=$('#panel input')
  input.value=location.href
  if(locked)$('#panel .muted').textContent='邀请链接不含服务器口令，请另行告知朋友。'
  if(['127.0.0.1','localhost','[::1]'].includes(location.hostname))$('#panel .muted').textContent='本机地址仅能在这台电脑使用。远程邀请需要先部署 HTTPS 服务。'
  $('#panel button').onclick=async e=>{
    const btn=e.currentTarget
    try{await navigator.clipboard.writeText(input.value);btn.textContent='已复制'}
    catch{input.select();btn.textContent='请手动复制'}
  }
  dlg.showModal()
}
function mentionsMe(m){
  return !!m.mentions?.includes(accountState.me?.login)
}
function updateUnread(s){
  const unread=s.log.filter(m=>m.mid>s.through&&!m.removed&&m.author!==accountState.me?.id)
  const changed=s.unread!==unread.length
  s.unread=unread.length
  s.mentions=unread.filter(mentionsMe).length
  return changed
}
async function readChannel(s){
  if(!s.channel||s.reading||Date.now()<s.retryRead)return
  const through=s.log.at(-1)?.mid
  if(!through||through<=s.through||!readingChat($('#messages')))return
  s.reading=true
  try{
    const res=await post('/read',{key:s.key,through},{signal:AbortSignal.timeout(6000)})
    if(!res.ok)throw Error()
    if(s!==current)return
    s.through=Math.max(s.through,through)
    if(updateUnread(s))render()
    refreshRoster()
  }catch{s.retryRead=Date.now()+3000}
  finally{s.reading=false}
}
function readingChat(area){
  return !!area&&!area.pinsOnly&&dlg.open&&!document.hidden&&document.hasFocus()&&
    document.querySelectorAll('dialog[open]').length===1&&!$('.searchChat')?.value.trim()&&
    area.scrollHeight-area.scrollTop-area.clientHeight<40
}
const chatDrafts=new Map()
function updateCallBar(s){
  const bar=$('#chatCall')
  if(!bar||!s?.key||!dlg.open)return
  const muted=s.muted||s.deaf||s.silenced
  const speakers=Array.from(main.querySelectorAll('.person.talk .nickname'),el=>el.textContent)
  const state=s.silenced?'频道禁言':s.deaf?'已关闭收听':muted?'已静音':sound.ptt?'按键发言':'麦克风已开'
  const label=bar.querySelector('b'),detail=bar.querySelector('small')
  const title=s.title+' · '+(s.peers.size+1)+' 人'
  const summary=state+(speakers.length?' · '+speakers.join('、')+' 正在说话':'')
  if(label.textContent!==title)label.textContent=title
  if(detail.textContent!==summary){detail.textContent=summary;detail.title=summary}
  for(const [button,key,text,off] of [
    [bar.querySelector('.chatMic'),muted?'mute':'mic',s.silenced?'频道禁言':muted?'开启麦克风':'静音',muted],
    [bar.querySelector('.chatEar'),'ear',s.deaf?'恢复收听':'关闭收听并静音',s.deaf]
  ]){
    if(button.title===text)continue
    button.title=text
    button.setAttribute('aria-label',text)
    button.classList.toggle('off',!!off)
    button.innerHTML=icon(key)
  }
  bar.querySelector('.chatMic').disabled=!!s.silenced
}
function messages(){
  const area=$('#messages')
  const bottom=!area.items||area.scrollHeight-area.scrollTop-area.clientHeight<40
  area.draw(current.log)
  if(bottom)area.scrollTop=area.scrollHeight
}
function updateChatLock(s){
  const area=$('#messages')
  if(!area)return
  const form=$('#panel form')
  form.hidden=!!s.silenced
  $('#panel .composer').classList.toggle('readOnly',!!s.silenced)
  dlg.querySelector('h3').textContent=s.silenced?'频道聊天 · 已被禁言':s.channel?'频道聊天 · 保存最近 50 条':'房间聊天'
  messages()
}
function chat(){
  if(current.direct)return openConversation(current.direct.other.id)
  if(!current.channel)current.unread=0
  render(true)
  $('#panel').innerHTML='<div id="messages"></div><form class="line"><input required maxlength="500" placeholder="输入消息" aria-label="消息"><button>发送</button></form>'
  composer($('#panel form'))
  dlg.showModal()
  updateChatLock(current)
  if(!current.silenced)$('#panel input').focus()
}
home()

function sizeLabel(n){
  return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(n/1024))+' KB'
}
function attachmentCard(file){
  if(!file)return ''
  const image=file.mime.startsWith('image/')
  return `<button type="button" class="fileCard" data-id="${file.id}" data-name="${esc(file.filename)}" data-mime="${file.mime}" onclick="openFile(this)">
    <span class="fileGlyph">${image?'▧':'⇩'}</span><span><b>${esc(file.filename)}</b>
    <small>${sizeLabel(file.size)} · ${image?'查看图片':'下载文件'}</small></span></button>`
}
async function openFile(btn){
  const {id,name,mime}=btn.dataset
  const area=btn.closest('#messages,#thread')
  const label=btn.querySelector('small'),old=label.textContent
  btn.disabled=true
  label.textContent='正在读取…'
  let url
  try{
    const res=await post('/download',{id,key:current?.key},{signal:AbortSignal.timeout(30000)})
    if(!res.ok)throw Error()
    const blob=new Blob([await res.arrayBuffer()],{type:mime})
    if(!dlg.open||!area?.isConnected||!area.items.some(m=>m.file?.id===id)){label.textContent=old;return}
    url=URL.createObjectURL(blob)
    const link=document.createElement('a')
    link.href=url;link.download=name;link.textContent='保存到本机';link.className='saveFile'
    if(mime.startsWith('image/')){
      const viewer=document.createElement('dialog')
      viewer.className='photoViewer'
      viewer.setAttribute('aria-label',name||'图片查看')
      viewer.innerHTML='<div class="line"><b></b><button class="push" type="button">关闭</button></div><img><p class="muted"></p>'
      viewer.querySelector('b').textContent=name
      viewer.querySelector('button').onclick=()=>viewer.close()
      const img=viewer.querySelector('img')
      img.onerror=()=>{img.hidden=true;viewer.querySelector('p').textContent='无法显示图片，仍可保存文件。'}
      img.src=url;img.alt=name
      viewer.append(link)
      showChildDialog(viewer,()=>URL.revokeObjectURL(url))
    }else{
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    }
    label.textContent=old
  }catch{
    if(url)URL.revokeObjectURL(url)
    label.textContent='附件已过期、无权查看或网络异常'
  }finally{btn.disabled=false}
}
function showChildDialog(box,cleanup){
  const close=()=>box.close()
  dlg.addEventListener('close',close)
  box.onclose=()=>{
    dlg.removeEventListener('close',close)
    box.remove()
    cleanup?.()
  }
  document.body.append(box)
  box.showModal()
}
function messageTools(area,form,tools,target,room){
  const actor=target||room.channel?accountState.me?.id:room.id
  const input=form.querySelector('input')
  const search=tools.querySelector('.searchChat')
  const preview=document.createElement('div')
  preview.className='replyDraft line'
  preview.hidden=true
  preview.innerHTML='<small></small><button type="button" aria-label="取消回复">×</button>'
  form.before(preview)
  const summary=m=>!m?'原消息已不在记录中':m.removed?'消息已撤回':(m.name?m.name+' · ':'')+(m.body||m.text||m.file?.filename||'').slice(0,70)
  const lookup=id=>area.items?.find(m=>m.mid===id)
  function reply(id){
    form.replyId=id
    preview.hidden=!id
    preview.firstChild.textContent=id?'回复 · '+summary(lookup(id)):''
  }
  preview.lastChild.onclick=()=>reply()
  tools.querySelector('.findChat').onclick=()=>{
    search.hidden=!search.hidden
    if(search.hidden){search.value='';area.draw();area.scrollTop=area.scrollHeight}
    else search.focus()
  }
  search.oninput=()=>{area.draw();area.scrollTop=0}
  let pins
  if(!target&&room.channel){
    const actions=tools.querySelector('.line')
    actions.querySelector('small').insertAdjacentHTML('beforebegin','<button class="mentionPick" type="button">@成员</button><button class="pins" type="button" hidden></button>')
    pins=actions.querySelector('.pins')
    pins.onclick=()=>{
      area.pinsOnly=!area.pinsOnly
      area.draw()
      area.scrollTop=area.pinsOnly?0:area.scrollHeight
    }
    actions.querySelector('.mentionPick').onclick=()=>{
      const box=document.createElement('dialog')
      box.className='messageMenu'
      box.setAttribute('aria-label','提及成员')
      box.innerHTML='<h3>提及成员</h3><small role="status"></small>'
      const people=(activeSpace().people||[]).filter(p=>p.id!==actor)
      box.querySelector('small').textContent=people.length?'选择成员后，会在光标处插入账号':'还没有其他成员'
      for(const p of people){
        const btn=document.createElement('button')
        btn.textContent=p.nick+' · @'+p.login
        btn.dataset.login=p.login
        btn.onclick=()=>{
          const value=(input.selectionStart?' ':'')+'@'+p.login+' '
          if(input.value.length+value.length-input.selectionEnd+input.selectionStart>input.maxLength){
            box.querySelector('small').textContent='消息长度不能超过 500 字'
            return
          }
          input.setRangeText(value,input.selectionStart,input.selectionEnd,'end')
          input.dispatchEvent(new Event('input'))
          box.close()
          input.focus()
        }
        box.append(btn)
      }
      box.insertAdjacentHTML('beforeend','<button type="button">取消</button>')
      box.lastChild.onclick=()=>box.close()
      showChildDialog(box)
    }
  }
  area.draw=(items=area.items||[])=>{
    area.items=items
    reply(form.replyId)
    const query=search.value.trim().toLowerCase()
    if(pins){
      const count=items.filter(m=>m.pinned).length
      pins.hidden=!count&&!area.pinsOnly
      pins.textContent=area.pinsOnly?'返回全部':'置顶 '+count
      pins.setAttribute('aria-pressed',String(!!area.pinsOnly))
    }
    const rows=items.filter(m=>!area.pinsOnly||m.pinned).filter(m=>!query||(!m.removed&&[m.name,m.text,m.body,m.file?.filename].join(' ').toLowerCase().includes(query)))
    area.innerHTML=rows.map(m=>{
      const name=target?'':'<b>'+esc(m.name)+'</b>　'
      const time=target?'<small>'+new Date(m.created).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+'</small>':''
      let body='<span class="muted">消息已撤回</span>'
      if(!m.removed){
        const quote=m.reply?'<div class="quote">'+esc(summary(lookup(m.reply)))+'</div>':''
        const more=m.mid&&(target||!room.silenced)?'<button class="messageMore" aria-label="消息操作" data-mid="'+m.mid+'">•••</button>':''
        const votes=Object.values(m.reactions||{})
        const badges=[...new Set(votes)].map(v=>'<span class="vote">'+esc(v)+' '+votes.filter(x=>x===v).length+'</span>').join('')
        const tags=(m.pinned?'<small class="msgTag">置顶</small>':'')+(mentionsMe(m)?'<small class="msgTag">@我</small>':'')
        body=more+tags+quote+esc(m.body??m.text??'')+(m.edited?' <span class="muted">已编辑</span>':'')+attachmentCard(m.file)+badges
      }
      return '<div class="'+(target?'bubble'+(m.sender===actor?' own':''):'chatRow')+'">'+name+body+time+'</div>'
    }).join('')||'<p class="muted">'+(query?'没有匹配的消息':area.pinsOnly?'暂无置顶消息':'还没有消息')+'</p>'
  }
  area.onclick=e=>{
    const btn=e.target.closest('.messageMore')
    if(!btn||input.disabled)return
    const m=area.items.find(v=>String(v.mid)===btn.dataset.mid)
    if(!m)return
    const box=document.createElement('dialog')
    box.className='messageMenu'
    box.setAttribute('aria-label','消息操作')
    box.innerHTML='<h3>消息操作</h3><p></p><div class="line"></div><button data-op="reply">回复</button>'+
      (pins&&['owner','admin'].includes(activeSpace().role)?'<button data-op="pin">'+(m.pinned?'取消置顶':'置顶')+'</button>':'')+
      (actor&&m.author===actor?'<button data-op="edit">编辑</button><button data-op="remove">撤回</button>':'')+
      '<button data-op="cancel">取消</button><small role="alert"></small>'
    box.querySelector('p').textContent=summary(m)
    for(const emoji of ['👍','❤️','😂','🎉']){
      const b=document.createElement('button')
      b.textContent=emoji
      b.dataset.op='react'
      b.setAttribute('aria-pressed',String(m.reactions?.[actor]===emoji))
      box.querySelector('.line').append(b)
    }
    async function change(operation,fields={}){
      if(box.busy||!area.isConnected||!dlg.open)return
      box.busy=true
      try{
        const data={mid:m.mid,operation,...fields}
        if(target){
          await socialRequest({action:'change',target,...data})
          if(area.isConnected)await loadThread()
        }else{
          const res=await post('/change',{key:room.key,...data},{signal:AbortSignal.timeout(10000)})
          if(!res.ok)throw Error(await res.text()||'修改失败')
        }
        box.close()
      }catch(err){box.querySelector('small').textContent=err.message}
      finally{box.busy=false}
    }
    box.onclick=e=>{
      const op=e.target.dataset.op
      if(op==='cancel')box.close()
      if(op==='reply'){box.close();reply(m.mid);input.focus()}
      if(op==='pin')change(op,{pinned:!m.pinned})
      if(op==='react')change(op,{emoji:e.target.textContent})
      if(op==='edit'||op==='remove'){
        const edit=op==='edit'
        box.innerHTML='<h3>'+(edit?'编辑消息':'撤回这条消息？')+'</h3><form>'+
          (edit?'<input required maxlength="500" aria-label="编辑消息">':'<p>撤回后，消息和附件将从会话中移除。</p>')+
          '<button class="primary">'+(edit?'保存':'确认撤回')+'</button><button type="button" data-op="cancel">取消</button></form><small role="alert"></small>'
        const field=box.querySelector('input')
        if(edit){field.value=m.text??m.body??'';field.focus()}
        box.querySelector('form').onsubmit=ev=>{ev.preventDefault();change(op,{text:field?.value})}
      }
    }
    showChildDialog(box)
  }
  return ()=>{
    reply()
    if(!search.hidden||area.pinsOnly){
      area.pinsOnly=false
      search.hidden=true
      search.value=''
      area.draw()
    }
    area.scrollTop=area.scrollHeight
  }
}
function composer(form,target){
  const input=form.querySelector('input')
  const room=current
  if(room?.key){
    const bar=document.createElement('div')
    bar.className='line'
    bar.id='chatCall'
    bar.innerHTML='<div><b></b><small></small></div><button class="chatMic" type="button" onclick="mic()"></button><button class="chatEar" type="button" onclick="setDeaf(!current.deaf)"></button>'
    $('#panel').prepend(bar)
    queueMicrotask(()=>{if(bar.isConnected&&current===room)updateCallBar(room)})
  }
  const draftKey=target?'dm:'+target:room.channel?'channel:'+room.channel:'room:'+room.room
  input.value=chatDrafts.get(draftKey)||''
  const remember=()=>{
    chatDrafts.delete(draftKey)
    if(input.value)chatDrafts.set(draftKey,input.value)
    if(chatDrafts.size>50)chatDrafts.delete(chatDrafts.keys().next().value)
  }
  input.addEventListener('input',remember)
  const tools=document.createElement('div')
  tools.className='composer'
  tools.innerHTML=`<div class="line"><button type="button" class="attach">＋ 附件</button><button type="button" class="emojiToggle" aria-expanded="false">☺ 表情</button><button type="button" class="findChat">搜索</button><small class="push">最大 5 MB</small></div>
    <input hidden class="searchChat" type="search" placeholder="搜索当前记录中的文字或文件名" aria-label="搜索消息">
    <input type="file" hidden accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.csv,.docx,.xlsx,.pptx,.zip,.mp3,.wav,.mp4,.webm">
    <div class="emojiPicker" hidden>${['👍','❤️','😂','🎉','🔥','👏','😄','🤔','👀','👌','😭','🎮','🎧','🚀','✅','🙌'].map(v=>'<button type="button">'+v+'</button>').join('')}</div>
    <div class="draftFile" hidden><img hidden alt="预览"><span></span><button type="button" aria-label="取消附件">×</button></div>
    <small class="uploadNote" role="status"></small>`
  form.after(tools)
  const clearReply=messageTools($(target?'#thread':'#messages'),form,tools,target,room)
  const sent=()=>{
    if(form.isConnected||chatDrafts.get(draftKey)===input.value)chatDrafts.delete(draftKey)
    clearReply()
  }
  const picker=tools.querySelector('input[type=file]'),draft=tools.querySelector('.draftFile'),image=draft.querySelector('img')
  const note=tools.querySelector('.uploadNote'),emojis=tools.querySelector('.emojiPicker'),toggle=tools.querySelector('.emojiToggle')
  let file=null,url=''
  const reset=()=>{
    if(url)URL.revokeObjectURL(url)
    url='';file=null;picker.value='';draft.hidden=true;image.hidden=true
    image.removeAttribute('src')
    input.required=true;note.textContent=''
  }
  function select(next){
    if(!next||input.disabled)return
    reset()
    if(next.size>5242880||!next.size){note.textContent='请选择非空且不超过 5 MB 的文件';return}
    if(next.name.length>120||!picker.accept.split(',').some(ext=>next.name.toLowerCase().endsWith(ext))){
      note.textContent='请选择常用图片、文档、音视频或 ZIP 文件，文件名最多 120 字符'
      return
    }
    file=next
    draft.hidden=false
    input.required=false
    draft.querySelector('span').textContent=file.name+' · '+sizeLabel(file.size)
    if(/^image\/(png|jpeg|webp|gif)$/.test(file.type)){
      url=URL.createObjectURL(file)
      image.src=url
      image.hidden=false
    }
    input.focus()
  }
  draft.querySelector('button').onclick=reset
  tools.querySelector('.attach').onclick=()=>picker.click()
  picker.onchange=()=>select(picker.files[0])
  input.onpaste=e=>{
    if(e.clipboardData.files.length){e.preventDefault();select(e.clipboardData.files[0])}
  }
  function showEmojis(open){
    emojis.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
  }
  toggle.onclick=()=>showEmojis(emojis.hidden)
  emojis.onclick=e=>{
    if(e.target.tagName!=='BUTTON'||input.disabled)return
    const value=e.target.textContent
    if(input.value.length+value.length-(input.selectionEnd-input.selectionStart)>500)return
    input.setRangeText(value,input.selectionStart,input.selectionEnd,'end')
    remember()
    input.focus()
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    const text=input.value.trim()
    if(input.disabled||(!target&&room.silenced)||(!file&&!text))return
    showEmojis(false)
    if(!file&&!target){
      send(room,{type:'chat',text,reply:form.replyId})
      sent()
      input.value=''
      return
    }
    input.disabled=true
    const buttons=[form.querySelector('button'),...tools.querySelectorAll('button')]
    for(const b of buttons)b.disabled=true
    try{
      if(!file){
        await loadThread(text,form.replyId)
        sent()
        input.value=''
        return
      }
      note.textContent='正在发送…'
      const meta={filename:file.name,text,reply:form.replyId,...(target?{viewer:accountState.me.id,target}:{key:room.key})}
      const res=await fetch('/upload',{method:'POST',body:file,headers:{'Content-Type':'application/octet-stream','X-Echo-File':encodeURIComponent(JSON.stringify(meta))},signal:AbortSignal.timeout(60000)})
      if(!res.ok){note.textContent=(await res.text())||'附件发送失败';return}
      reset();sent();input.value=''
      if(target&&target===conversation&&form.isConnected&&dlg.open)await loadThread().catch(socialError)
    }catch(err){note.textContent=file?'连接异常，请检查消息是否已送达':err.message}
    finally{
      input.disabled=false
      for(const b of buttons)b.disabled=false
      if(form.isConnected&&dlg.open&&!callBox.open)input.focus()
    }
  }
  const observer=new MutationObserver(()=>{
    if(!form.isConnected||!dlg.open){reset();observer.disconnect()}
  })
  observer.observe($('#panel'),{childList:true})
  observer.observe(dlg,{attributes:true,attributeFilter:['open']})
}
