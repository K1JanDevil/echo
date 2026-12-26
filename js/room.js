// Member menu, the room view, invites, unread counts and the chat entry point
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
    setVoiceVolume(s,p,Number(slider.value)/100)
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
  const peers=[...s.peers.values()],space=s.channel?activeSpace():null
  const muted=s.muted||s.deaf
  const canInvite=!s.direct&&(!s.channel||space.invite)
  const roomType=s.direct?'好友通话':s.channel?space.label:'临时房间'
  const limit=s.direct?2:space?.channels.find(c=>c.id===s.channel)?.capacity??6
  const linked=peers.filter(p=>p.pc.connectionState==='connected').length
  const cards=[{user:{silenced:s.silenced,name:s.name+'（我）',color:s.color,photo:s.photo,muted:muted||sound.ptt&&!s.holding}},...peers]
  const menuOpen=!closeMenu&&main.classList.contains('open')
  main.className=['grid','focus'][mode]+(s.channel?'':' solo')+(menuOpen?' open':'')
  if(!$('section .top'))main.innerHTML='<aside></aside><section><div class="top line"></div><div id="notice" role="status"></div><div class="alerts"></div><div id="musicPanel"></div><div class="shareArea"></div><div class="people"></div><div class="controls"></div></section>'

  const aside=$('aside'),search=$('#findChannel')
  const selection=search&&document.activeElement===search?[search.selectionStart,search.selectionEnd]:null
  const channelScroll=$('aside .channelTree')?.scrollTop||0
  if(patch(aside,`<div class="brand line">${icon('logo')}<b>${space?esc(space.label):'Echo'}</b>${button('cross','关闭','render(true)','push close')}</div>
    ${space?`<details class="callWorkspaces"${$('.callWorkspaces')?.open?' open':''}><summary>切换服务器</summary><button onclick="openWorkspace()">主页</button>${spaceNavigation(space,false)}</details>`:''}
    ${space?channelFilter(space)+'<div class="channelTree">'+channelList(space,s.channel)+'</div>':''}
    <div class="asideLinks">${friendsButton()}${inboxButton()}${securityButton()}${storageButton()}</div>
    <div class="me line">${avatar(s.name,s.color??0,s.photo)}<div>${esc(s.name)}<br><small>${muted?'已静音':sound.ptt?(s.holding?'正在发言':talkHint()+'发言'):'麦克风已打开'}</small></div>${button('gear','应用设置','showSettings()','push')}</div>`)){
    if(selection&&$('#findChannel')&&!closeMenu){
      $('#findChannel').focus({preventScroll:true})
      $('#findChannel').setSelectionRange(...selection)
    }
    if(channelScroll&&$('aside .channelTree'))$('aside .channelTree').scrollTop=channelScroll
  }

  patch($('.top'),`${button('menu','菜单',"main.classList.add('open')",'menu')}
    <div class="roomInfo"><h1 title="${esc(s.title)}">${esc(s.title)}</h1><small title="${esc(roomType)}">${cards.length} / ${limit} 人 · ${esc(roomType)}</small></div>
    <button class="linkState${linked<peers.length?' waiting':''}" title="通话质量" aria-label="通话质量" onclick="networkInfo()"><i></i><span>${peers.length?linked+' / '+peers.length+' 已连通':'网络'}</span></button>
    <nav aria-label="选择布局">${[['频道视图','panels'],['专注模式','focus']].map(([name,key],i)=>`<button class="${mode===i?'on':''}" title="${name}" aria-pressed="${mode===i}" onclick="mode=${i};render(true)">${icon(key)}<span>${name}</span></button>`).join('')}</nav>
    ${canInvite?button('add','邀请朋友','invite()'):''}${button('chat',s.direct?'好友私聊':'聊天','chat()')}${s.unread?'<span class="unreadCount" aria-label="'+s.unread+' 条未读消息">'+s.unread+'</span>':''}`)
  patch($('.alerts'),(s.inputLost?'<button class="inputLost" onclick="audioSettings()">麦克风已断开 · 重新选择设备 ›</button>':'')+
    (s.blocked?'<button class="primary" onclick="playAudio()">点击播放房间声音</button>':''))
  patch($('#musicPanel'),musicPanel(s,space))
  if(s.musicManual&&s.musicAudio?.parentNode!==$('#musicPanel'))$('#musicPanel').append(s.musicAudio)
  const shares=$('.shareArea'),sources=[s.screen?.id,s.watching,s.peers.get(s.watching)?.video?.id].join()
  if(patch(shares,shareStrip(s,peers))||shares.sources!==sources)bindPreviews(s)
  shares.sources=sources

  const people=$('.people'),inviting=canInvite&&!peers.length
  people.dataset.count=cards.length+inviting
  if(patch(people,cards.map(({user,pc,failed,audio,localMuted},i)=>{
    const name=audio?peerName(s,user):user.name
    const state=failed?'failed':pc?.connectionState
    const status=user.silenced?'频道禁言':({new:'连接中',connecting:'连接中',failed:'语音连接失败',disconnected:'语音已中断'})[state]
    return `<div id="member-${user.id||s.id}" class="person" style="--tint:#${colors[(user.color??i)%6].replace(' ',';--deep:#')}" ${audio?`data-peer-id="${user.id}"`:''}>${audio?`<button class="peerMore" aria-label="操作成员 ${esc(name)}" aria-haspopup="dialog">${localMuted?icon('mute'):'•••'}</button>`:''}${avatar(user.name,user.color??i,user.photo)}${status?'<small>'+status+'</small>':''}
      <div class="tileBar"><span class="identity" title="${esc(name)}">${icon(user.muted?'mute':'mic')}<span class="nickname">${esc(name)}</span></span>${audio&&!status?'<input class="volume" type="range" aria-label="成员音量" title="成员音量" min="0" max="100">':''}</div></div>`
  }).join('')+(inviting?'<button class="inviteTile" onclick="invite()">'+icon('add')+'<b>邀请朋友加入</b><small>把链接发给朋友，对方打开就能进来</small></button>':'')))
    for(const card of people.querySelectorAll('[data-peer-id]')){
      const id=card.dataset.peerId,more=card.querySelector('.peerMore'),volume=card.querySelector('.volume')
      more.onclick=()=>{
        const rect=more.getBoundingClientRect()
        peerMenu(id,rect.left,rect.bottom)
      }
      card.oncontextmenu=e=>{
        e.preventDefault()
        peerMenu(id,e.clientX,e.clientY)
      }
      if(volume)volume.oninput=()=>{setVoiceVolume(current,current.peers.get(id),volume.value/100)}
    }
  for(const p of peers){
    const volume=document.getElementById('member-'+p.user.id)?.querySelector('.volume')
    if(volume)volume.value=Math.round(p.audio.volume*100)
  }
  patch($('.controls'),`${button(muted?'mute':'mic',muted?'开启麦克风':'静音','mic()',muted?'off':'')}${button('ear',s.deaf?'恢复收听':'关闭收听并静音','setDeaf(!current.deaf)',s.deaf?'off':'')}${button('screen',s.screen?'停止共享':'共享屏幕','shareOptions()',s.screen?'off':'')}${button('settings','语音设置','audioSettings()')}${button('leave','离开房间','leave(current)','leave')}`)
  placeTalkButton(s)
  keepAwake()
  updateCallBar(s)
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
  shareButton(input,$('#panel button'))
  dlg.showModal()
}
function mentionsMe(m){
  return !!m.mentions?.includes(accountState.me?.login)
}
function updateUnread(s){
  const unread=s.log.filter(m=>m.mid>s.through&&!m.removed&&(m.author!==accountState.me?.id||m.mid===s.marked))
  const changed=s.unread!==unread.length
  s.unread=unread.length
  s.mentions=unread.filter(mentionsMe).length
  return changed
}
async function readChannel(s){
  if(!s.channel||s.reading||Date.now()<s.retryRead)return
  const area=$('#messages')
  const through=(area?.unreadWindow?.messages||s.log).at(-1)?.mid
  if(!through||through<=s.through||!readingChat(area))return
  s.reading=true
  try{
    const res=await post('/read',{key:s.key,through,readVersion:area.readVersion},{signal:AbortSignal.timeout(6000)})
    if(res.status===409){area.readBlocked=true;return}
    if(!res.ok)throw Error()
    if(s!==current||area.readVersion!==s.readVersion||area.markingUnread)return
    s.through=Math.max(s.through,through)
    if(s.marked<=s.through)s.marked=null
    if(s.firstUnread<=s.through)s.firstUnread=null
    if(updateUnread(s))render()
    refreshRoster()
  }catch{s.retryRead=Date.now()+3000}
  finally{s.reading=false}
}
function readingChat(area){
  return !!area&&!area.pinsOnly&&!area.unreadPending&&!area.unreadFailed&&!area.markingUnread&&!area.readBlocked&&
    !area.hasNewerUnread?.()&&dlg.open&&!document.hidden&&document.hasFocus()&&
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
  const jumping=area.jumpOnDraw
  area.draw(current.log)
  if(bottom&&!jumping&&!area.pinsOnly&&!area.unreadWindow&&!area.unreadPending&&!$('.searchChat')?.value.trim())area.scrollTop=area.scrollHeight
}
function updateChatLock(s){
  const area=$('#messages')
  if(!area)return
  const form=$('#panel form')
  form.hidden=!!s.silenced
  $('#panel .composer').classList.toggle('readOnly',!!s.silenced)
  dlg.querySelector('h3').textContent=s.silenced?'频道聊天 · 已被禁言':s.channel?'频道聊天':'房间聊天'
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
  if(current.channel)$('#messages').startUnread()
  if(!current.silenced)$('#panel input').focus()
}
