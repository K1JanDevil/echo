// Lobby, joining a room, the event stream and incoming events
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
    <div class="hero">${art}<h1>和朋友一起聊聊</h1><p>入场时麦克风关闭<br>最多 6 人同时通话<br>${locked?'需要服务器口令':'任何持有链接的人都可以加入'}</p></div>
    <div class="fields"><div id="notice" role="status"></div>
    <label>你的昵称<input name="nickname" required maxlength="24" placeholder="朋友们怎么称呼你？" value="${esc(name)}"></label>
    <label>邀请链接或房间码<input name="invite" placeholder="留空创建新房间" value="${invited}"></label>
    <label id="titleField">房间名称<input name="roomTitle" maxlength="36" value="周末开黑"></label>
    ${locked?'<label>服务器口令<input name="secret" type="password" required autocomplete="current-password" placeholder="向服务器管理员获取"></label>':''}
    <button class="primary">创建房间</button></div>
  </form>`
  $('footer').append(installButton)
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
  // Tries made without a network prove nothing, so keep waiting for it
  if(s.attempt>=3&&navigator.onLine!==false)return leave(s,'重连失败，请检查网络后重新加入')
  if(s.qualityCapture)finishQualityCapture(s,performance.now(),true)
  s.recovering=true
  leave(s,'',true)
  current={...s,key:null,peers:new Map()}
  s=current
  const delay=2**s.attempt,offline=navigator.onLine===false
  document.body.classList.add('home')
  main.className=''
  main.innerHTML=`<div class="desk"><h3>连接中断</h3><p id="notice">${offline?'网络已断开，恢复后自动重连':`${delay} 秒后尝试重连 · 第 ${s.attempt+1} / 3 次`}</p><button class="primary" onclick="leave(current)">取消并退出</button></div>`
  $('#hint').textContent='已停止共享，重连后默认静音'
  const retry=()=>{if(current===s)join(s.room,s.name,s.title,s.password,s.channel,s.attempt+1)}
  if(offline){
    window.addEventListener('online',retry,{once:true})
    s.timer=setTimeout(()=>leave(s,'网络长时间未恢复，请重新加入'),180000)
  }else s.timer=setTimeout(retry,delay*1000)
}
function leave(s,message='',switching=false){
  if(!s||current!==s)return
  current=null
  keepAwake()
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
  stopMusicAudio(s)
  stopMeter(s)
  for(const p of s.peers.values())drop(p)
  dlg.close()
  if(!message&&!switching)history.replaceState(null,'',location.pathname)
  if(!switching){if(s.channel||s.direct)dashboard(message);else lobby(message)}
}
window.addEventListener('pagehide',()=>leave(current))
async function join(room,name,title,password,channel,attempt=0,direct){
  const retrying=attempt>0&&current?.recovering&&current.room===room&&current.channel===channel?current:null
  const s=current={room,name,title,password,channel,attempt,direct,controller:new AbortController(),peers:new Map(),log:[],out:Promise.resolve(),unread:0,muted:true,deaf:false,
    qualityResults:retrying?.qualityResults,qualityCaptureMessage:retrying?.qualityCaptureMessage}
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
        if(!error)return signedOut()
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
  if(type==='signedOut')return signedOut()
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
    s.music=timedMusic(event.music)
    Object.assign(s,{key:event.key,id,silenced:!!event.self.silenced,title:event.title,iceServers:event.iceServers})
    s.stable=setTimeout(()=>{s.attempt=0},30000)
    if(s.channel||s.direct){
      s.name=event.self.name
      s.color=event.self.color
      s.photo=event.self.photo
      s.log=event.history||[]
      if(s.channel){
        s.through=event.through||0
        s.hasMore=event.hasMore
        s.pinCount=event.pinCount
        s.changes=0
        Object.assign(s,event.counts)
      }
    }else history.replaceState(null,'','#'+s.room)
    try{localStorage.setItem('echo.name',s.name)}catch{}
    document.body.classList.remove('home')
    s.meter=setInterval(()=>listenIn(s),55)
    for(const u of event.users)peer(s,u,false)
    render()
    if(s.channel)refreshRoster()
    if(s.moved)notice(s,'管理员已将你移至「'+s.title+'」，麦克风已关闭')
    if(s.attempt){
      notice(s,'已重新连接，麦克风已关闭')
      checkUpdate()
    }
    if(!navigator.mediaDevices?.getUserMedia)notice(s,'麦克风需要 HTTPS 或本机 localhost 地址')
  }
  if(type==='music'){
    s.music=timedMusic(event.track)
    if(!s.music)s.musicListening=false
    playChannelMusic(s)
    render()
  }
  if(type==='ice'&&Array.isArray(event.iceServers))renewRelay(s,event.iceServers)
  if(type==='joined'){peer(s,user,true);refreshVoiceRates(s);render()}
  const p=s.peers.get(id)
  if(type==='left'&&p){if(s.watching===id)endWatch(s);drop(p);s.peers.delete(id);refreshVoiceRates(s);render()}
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
      p.sharePaused=screen&&!!event.signal.paused
      p.shareDetail=screen&&event.signal.detail===true
      if(p.sharePaused)setSharePlayout(p,null)
      if(!screen)p.askedLightCodec=false
      if(screen&&s.watching===id)s.updateShareAudio?.()
      if(screen&&s.watching===id)s.updateShareQuality?.()
      if(!screen&&s.watching===id)endWatch(s)
      render()
      return
    }
    if(typeof watch==='boolean'){
      if(!p.videoSender)return
      if(event.signal.lightCodec){
        p.basicCodec=true
        return applyScreenQuality(s,p)
      }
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
      preferResilientVoice(tx)
      p.sender=tx.sender
      if(s.track)await p.sender.replaceTrack(s.track)
      await describe(s,p)
      if(s.screen&&video)screenSignal(s,p,{screen:true})
    }
    await applyVoiceRate(s,p)
    p.appliedScreenQuality=null
    await applyScreenQuality(s,p)
  })
  if(type==='attachmentRemoved'){
    s.changes++
    const area=dlg.open&&$('#messages')
    for(const rows of [s.log,area?.pinRows,area?.unreadWindow?.messages,area?.visibleRows]){
      const message=rows?.find(row=>row.mid===event.mid)
      if(message)Object.assign(message,{file:null,fileRemoved:true})
    }
    if(area){
      area.dispatchEvent(new CustomEvent('fileRemoved',{detail:event.fileId}))
      area.dispatchEvent(new CustomEvent('historyChange',{detail:event.mid}))
      area.refreshSearch(event.mid)
      messages()
    }
    return
  }
  if(type==='changed'){
    const area=dlg.open&&$('#messages')
    const m=s.log.find(m=>m.mid===event.mid)
    const pin=area?.pinRows?.find(v=>v.mid===event.mid)
    const unreadRow=area?.unreadWindow?.messages.find(v=>v.mid===event.mid)
    const {type,pinCount,...patch}=event
    const changedPins=s.channel&&pinCount!==s.pinCount
    if(s.channel){
      s.changes++
      s.pinCount=pinCount
      if(event.mid>s.through&&(event.author!==accountState.me?.id||event.mid===s.marked)){
        if(event.removed)s.unread=Math.max(0,s.unread-1)
        if(m||pin)s.mentions=Math.max(0,s.mentions+Number(mentionsMe(event))-Number(mentionsMe(m||pin)))
        if(event.removed||m||pin)render()
      }
    }
    if(patch.removed){
      const file=m?.file||pin?.file||unreadRow?.file||area?.visibleRows?.find(row=>row.mid===event.mid)?.file
      if(file&&area)area.dispatchEvent(new CustomEvent('fileRemoved',{detail:file.id}))
      Object.assign(patch,{text:'',file:null,reply:null,reactions:null,pinned:false,mentions:[]})
    }
    if(m)Object.assign(m,patch)
    if(pin)Object.assign(pin,patch)
    if(unreadRow)Object.assign(unreadRow,patch)
    if(s.firstUnread===event.mid&&patch.removed)s.firstUnread=null
    if(area){
      area.dispatchEvent(new CustomEvent('historyChange',{detail:event.mid}))
      if(changedPins)area.resetPins()
      area.refreshSearch(event.mid)
      messages()
    }
    return
  }
  if(type==='chat'){
    s.log.push(event)
    if(!s.channel&&s.log.length>200)s.log.shift()
    if(s.channel&&s.log.length>50&&!(dlg.open&&$('#messages'))){
      s.log.splice(0,s.log.length-50)
      s.hasMore=true
    }
    if(id!==s.id&&!readingChat($('#messages'))){
      if(s.channel)notifyChannel(s.channel,mentionsMe(event))
      else notifyChat('channel')
    }
    if(s.channel&&event.author!==accountState.me?.id&&event.mid>s.through){
      if(!s.unread)s.firstUnread=event.mid
      s.unread++
      if(mentionsMe(event))s.mentions++
      render()
    }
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
  const description=await(p.pc.signalingState==='have-remote-offer'?p.pc.createAnswer():p.pc.createOffer())
  try{await p.pc.setLocalDescription({type:description.type,sdp:stereoShareSound(description.sdp)})}
  catch{await p.pc.setLocalDescription()}
  send(s,{type:'signal',to:p.user.id,signal:{description:p.pc.localDescription}})
}
