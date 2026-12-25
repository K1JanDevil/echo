// Friends, presence, contact options and private messages
let contacts=[],conversation='',revision=0,refreshing=false
function friendsButton(){
  if(!accountState.me)return ''
  return '<button type="button" class="friendsLink" title="好友" onclick="openFriends()">'+icon('friends')+'<b>好友</b><span class="friendCount"></span></button>'
}
function updateBadge(){
  const count=contacts.reduce((n,c)=>n+(c.status==='received'?1:c.unread||0),0)
  for(const el of document.querySelectorAll('.friendCount'))el.textContent=count||''
  const menu=main.querySelector('.menu')
  if(menu){
    menu.classList.toggle('hasUpdates',count>0)
    menu.setAttribute('aria-label',count?'菜单，有 '+count+' 条好友动态':'菜单')
  }
}
async function socialRequest(fields={}){
  const viewer=accountState.me?.id
  const generation=revision
  const data={op:'friends',viewer,...fields},options={signal:AbortSignal.timeout(10000)}
  const response=await (fields.action?post('/account',data,options):poll(data,options))
  if(response.status===401&&viewer&&viewer===accountState.me?.id&&generation===revision){
    // A request already in flight during a password change may carry the previous cookie.
    const check=await post('/account',{op:'state'},{signal:AbortSignal.timeout(6000)})
    if(check.ok&&(await check.json()).me?.id!==viewer&&generation===revision&&viewer===accountState.me?.id)signedOut()
  }
  if(!response.ok)throw Error(await response.text()||'暂时无法连接')
  if(accountState.me?.id!==viewer)throw Error('账号已切换')
  return response.json()
}
function socialError(e){
  const target=$('#socialError')
  if(target)target.textContent=e.message
}
function dialControl(id,label){
  if(!current?.direct)return `<button class="dial" onclick="callAction('dial','${id}')">${label}</button>`
  return current.direct.other.id===id?'<small class="green">通话中</small>':''
}
let myPresence=null
const modes={online:'在线',away:'离开',busy:'忙碌',invisible:'隐身',offline:'离线'}
function statusLabel(mode){
  return `<span class="statusLabel ${mode}">${modes[mode]}</span>`
}
function editPresence(){
  if(!myPresence)return
  const box=document.createElement('dialog')
  box.id='presenceEditor'
  box.innerHTML=`<h3>我的状态</h3><form>
    <label>在线状态<select name="mode">${['online','away','busy','invisible'].map(k=>'<option value="'+k+'">'+modes[k]+'</option>').join('')}</select></label>
    <small class="modeHint"></small>
    <label>个性签名<input maxlength="60" name="signature" placeholder="说说你在做什么"></label>
    <small>签名仅好友可见，离线和隐身时仍显示。留空可清除。</small>
    <p role="alert"></p><button class="primary">保存</button><button type="button">取消</button></form>`
  const form=box.querySelector('form')
  const {mode,signature}=form.elements
  mode.value=myPresence.mode
  signature.value=myPresence.signature
  mode.onchange=()=>{
    box.querySelector('.modeHint').textContent={
      online:'可以接听好友来电。',
      away:'告诉好友你暂时离开，仍可接听来电。',
      busy:'暂时拒绝新的好友来电，私信照常送达。',
      invisible:'好友列表显示离线，拒绝新的好友来电。共同频道内仍可见。'
    }[mode.value]
  }
  mode.onchange()
  form.querySelector('[type=button]').onclick=()=>box.close()
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=form.querySelector('.primary')
    button.disabled=true
    try{
      if(await changeLink('presence',null,undefined,{mode:mode.value,signature:signature.value}))box.close()
    }catch(e){box.querySelector('[role=alert]').textContent=e.message}
    finally{button.disabled=false}
  }
  showChildDialog(box)
}
function friendGroups(){
  return [...new Set(contacts.filter(c=>c.status==='friend'&&c.group).map(c=>c.group))].sort((a,b)=>a.localeCompare(b,'zh-CN'))
}
function contactRows(){
  const target=$('#contactList')
  if(!target)return
  const mine=$('#myPresence')
  mine.hidden=!myPresence
  if(myPresence){
    mine.innerHTML=statusLabel(myPresence.mode)+'<small>'+esc(myPresence.signature||'设置个性签名')+'</small><span>编辑</span>'
  }
  const groups=friendGroups()
  const sections=[['received','收到的申请'],...groups.map(name=>['friend',name,name]),
    ['friend',groups.length?'未分组':'我的好友',''],['sent','已发送'],['blocked','黑名单']]
  const html=sections.map(([status,title,label])=>{
    const group=contacts.filter(c=>c.status===status&&(status!=='friend'||(c.group||'')===label))
    if(!group.length)return ''
    return '<h4>'+esc(title)+' · '+group.length+'</h4>'+group.map(p=>{
      const action=(op,text)=>`<button onclick="changeLink('${op}','${p.id}')">${text}</button>`
      const labels=status==='blocked'?action('unblock','解除拉黑'):status==='received'?action('approve','同意')+action('cancel','拒绝')+action('block','拉黑'):status==='sent'?action('cancel','撤回'):
        `${dialControl(p.id,'呼叫')}<button class="openDm" onclick="openConversation('${p.id}')">私聊${p.unread?' ('+p.unread+')':''}</button><button class="contactOptions" aria-label="好友设置" onclick="contactOptions('${p.id}')">•••</button>`
      return `<div class="line member manageRow">${avatar(p.nick,p.color,p.photo)}<div class="contactName"><b>${esc(p.alias||p.nick)}</b>${p.muted?'<small>消息免打扰</small>':''}
        <small>@${esc(p.login)} ${status==='friend'?statusLabel(p.mode||(p.online?'online':'offline')):''}</small>${p.signature?'<small class="signature">'+esc(p.signature)+'</small>':''}</div>${labels}</div>`
    }).join('')
  }).join('')||'<p class="muted">还没有好友。输入朋友的登录账号，发送第一条申请。</p>'
  if(target.dataset.rendered!==html){
    target.innerHTML=html
    target.dataset.rendered=html
  }
}
function openFriends(){
  conversation=''
  revision++
  main.classList.remove('open')
  dlg.querySelector('h3').textContent='好友与私聊'
  $('#panel').innerHTML=`<button id="myPresence" hidden onclick="editPresence()" aria-label="编辑我的状态"></button><form class="line" id="requestFriend"><input required maxlength="24" placeholder="朋友的登录账号" aria-label="朋友的登录账号"><button class="primary">添加</button></form>
    <p id="socialError" role="status"></p><div id="contactList"></div>`
  $('#requestFriend').onsubmit=e=>{
    e.preventDefault()
    changeLink('request',null,$('#requestFriend input').value.trim())
  }
  if(!dlg.open)dlg.showModal()
  contactRows()
  refreshFriends(true)
}
async function readAllPrivate(id){
  const ticket=toastTimer
  const result=await socialRequest({action:'markAllRead',target:id})
  applyPrivateReadStates([{id,unread:result.unread}])
  dismissReadToast('dm:'+id,ticket)
}
function applyPrivateReadStates(states){
  if(!states.length)return
  revision++
  for(const {id,unread} of states){
    const contact=contacts.find(item=>item.id===id&&item.status==='friend')
    if(contact)contact.unread=unread
  }
  updateBadge()
  contactRows()
  refreshFriends(true)
}
function contactOptions(id){
  const p=contacts.find(c=>c.id===id&&c.status==='friend')
  if(!p)return
  const box=document.createElement('dialog')
  box.id='contactOptions'
  box.innerHTML=`<h3>好友设置</h3><p>${esc(p.nick)} · @${esc(p.login)}</p>
    <button class="readAllAction" type="button">全部标为已读</button>
    <form><label>好友备注<input name="alias" placeholder="仅自己可见，留空恢复昵称" maxlength="24"></label>
    <label>好友分组<input name="group" maxlength="16" list="friendGroups" placeholder="选择或输入新分组，留空移出"></label>
    <datalist id="friendGroups">${friendGroups().map(g=>'<option value="'+esc(g)+'"></option>').join('')}</datalist>
    <label class="line"><input type="checkbox" name="muted">私信免打扰</label>
    <small>保留未读数，关闭这位好友的私信弹窗和提示音。语音来电仍会响铃。</small>
    <p role="alert"></p><button class="primary">保存</button><button type="button" class="cancel">取消</button>
    <button type="button" class="block">拉黑</button></form>`
  const form=box.querySelector('form')
  form.elements.group.value=p.group
  form.elements.alias.value=p.alias||''
  form.elements.muted.checked=p.muted
  box.querySelector('.cancel').onclick=()=>box.close()
  box.querySelector('.block').onclick=()=>save('block')
  const readAll=box.querySelector('.readAllAction')
  readAll.onclick=async()=>{
    if(box.busy)return
    box.busy=readAll.disabled=true
    const status=box.querySelector('[role=alert]')
    status.textContent=''
    try{
      await readAllPrivate(id)
      status.textContent='已全部标为已读'
    }catch(error){status.textContent=error.message}
    finally{box.busy=readAll.disabled=false}
  }
  form.onsubmit=e=>{e.preventDefault();save('settings')}
  async function save(action){
    if(box.busy)return
    box.busy=true
    try{
      const ok=await changeLink(action,id,undefined,{alias:form.elements.alias.value,group:form.elements.group.value,muted:form.elements.muted.checked})
      if(ok)box.close()
    }catch(e){box.querySelector('[role=alert]').textContent=e.message}
    finally{box.busy=false}
  }
  showChildDialog(box)
}
function updateContacts(result){
  contacts=result.contacts
  myPresence=result.presence
  updateBadge()
  if(!current?.direct)return
  const friend=contacts.find(c=>c.id===current.direct.other.id)
  if(!friend)return
  const title=friend.alias||friend.nick
  if(current.title!==title){
    current.title=title
    render()
  }
}
async function changeLink(action,target,handle,settings){
  if(action==='block'&&!confirm('拉黑后将结束双方的私聊通话，禁止申请、私信和呼叫。已有私聊记录会保留，解除拉黑后恢复原好友关系。共同频道不受影响。确认拉黑吗？'))return
  if(action==='remove'&&!confirm('移除这位好友会永久清除双方的私聊记录。确认移除吗？'))return
  const seq=++revision
  try{
    const result=await socialRequest({action,target,handle,...settings})
    if(seq!==revision)return
    updateContacts(result)
    if(action==='remove'||action==='block'){
      chatDrafts.delete('dm:'+target)
      openFriends()
      return true
    }
    const contact=contacts.find(c=>c.id===target)
    if(contact&&$('#thread')&&conversation===target)dlg.querySelector('h3').textContent='与 '+(contact.alias||contact.nick)+' 私聊'
    if($('#socialError'))$('#socialError').textContent=action==='request'?'申请已发送':''
    if(action==='request'&&$('#requestFriend'))$('#requestFriend').reset()
    contactRows()
    return true
  }catch(e){if(settings)throw e;socialError(e)}
}
function openConversation(id){
  const p=contacts.find(c=>c.id===id&&c.status==='friend')
  if(!p)return openFriends()
  main.classList.remove('open')
  conversation=id
  revision++
  dlg.querySelector('h3').textContent='与 '+(p.alias||p.nick)+' 私聊'
  $('#panel').innerHTML=`<div class="line"><button onclick="openFriends()">‹ 好友</button><small>@${esc(p.login)}</small><button class="push" onclick="contactOptions('${id}')">设置</button><button onclick="changeLink('remove','${p.id}')">移除</button></div>
    <div class="line"><small>私信记录</small><span class="push">${dialControl(p.id,'语音呼叫')}</span></div><div id="thread" role="log"></div><div id="socialError" role="status"></div>
    <form id="writeDm" class="line"><input maxlength="500" required placeholder="发送私信" aria-label="发送私信"><button class="primary">发送</button></form>`
  const form=$('#writeDm'),input=$('#writeDm input')
  const area=$('#thread')
  area.onscroll=()=>{
    if(area.scrollHeight-area.scrollTop-area.clientHeight<40&&area.dataset.last!==area.dataset.read){
      clearTimeout(area.readDelay)
      area.readDelay=setTimeout(()=>{if(area.isConnected)loadThread().catch(socialError)},250)
    }
  }
  composer(form,id)
  if(!dlg.open)dlg.showModal()
  area.startUnread()
  loadThread().catch(socialError)
  input.focus()
}
async function loadThread(text,reply){
  const area=$('#thread'),target=conversation
  if(!area||!target||!dlg.open)return
  const request=area.request=(area.request||0)+1
  const {messages,hasMore,version}=await socialRequest({action:text?'send':'thread',target,text,reply})
  if(!area.isConnected||!dlg.open||target!==conversation)return
  const last=messages.at(-1)?.id||0
  if(last<Number(area.dataset.last||0)||request<area.applied&&last===Number(area.dataset.last))return
  area.applied=request
  const snapshot=JSON.stringify(messages)
  if(snapshot!==area.snapshot||version!==area.threadVersion){
    const first=area.items?.[0]?.mid
    const continuous=area.items?.length&&messages.some(m=>m.mid===area.items.at(-1).mid)
    let more=hasMore
    if(continuous&&hasMore&&first<messages[0].mid){
      if(version===area.threadVersion){
        messages.unshift(...area.items.filter(m=>m.mid<messages[0].mid))
        more=area.hasMore
      }else{
        // An edit or withdrawal can affect an older page already on screen.
        while(more&&messages[0].mid>first){
          const older=await socialRequest({action:'thread',target,before:messages[0].mid})
          if(!area.isConnected||!dlg.open||request!==area.applied||older.version!==version)return
          messages.unshift(...older.messages)
          more=older.hasMore
        }
      }
    }
    area.hasMore=more
    const edited=area.threadVersion!==undefined&&version!==area.threadVersion
    if(edited){
      const oldFiles=new Map(area.items.filter(message=>message.file).map(message=>[message.mid,message.file.id]))
      for(const message of messages){
        const removed=oldFiles.get(message.mid)
        if(removed&&!message.file)area.dispatchEvent(new CustomEvent('fileRemoved',{detail:removed}))
      }
    }
    area.threadVersion=version
    area.snapshot=snapshot
    const bottom=!area.dataset.last||text||area.scrollHeight-area.scrollTop-area.clientHeight<35
    const jumping=area.jumpOnDraw
    area.dataset.last=last
    area.draw(messages)
    if(edited){
      area.refreshSearch()
      area.dispatchEvent(new CustomEvent('historyChange'))
    }
    if(bottom&&!jumping&&!area.unreadWindow&&!area.unreadPending&&!$('.searchChat')?.value.trim())area.scrollTop=area.scrollHeight
  }
  area.refreshUnreadWindow()
  $('#socialError').textContent=''
  const viewedLast=area.unreadWindow?.messages.at(-1)?.mid||last
  if(viewedLast&&Number(area.dataset.read||0)<viewedLast&&readingChat(area)){
    const {unread,stale}=await socialRequest({action:'read',target,through:viewedLast,readVersion:area.readVersion})
    if(stale){area.readBlocked=true;return}
    if(area.markingUnread||!area.isConnected)return
    area.dataset.read=String(viewedLast)
    const contact=contacts.find(c=>c.id===target)
    if(contact){contact.unread=unread;updateBadge()}
  }
}
// A tapped notification names the friend, in the address of a new page or by message to an open one
let noticeFrom=location.hash.match(/^#dm=([\w-]{24})$/)?.[1]
if(noticeFrom)history.replaceState(null,'',location.pathname)
function openFromNotice(){
  if(!noticeFrom||callBox.open)return
  const id=noticeFrom
  noticeFrom=''
  if(contacts.some(c=>c.id===id&&c.status==='friend'))openConversation(id)
}
navigator.serviceWorker?.addEventListener('message',event=>{
  if(!event.data?.openDm)return
  noticeFrom=event.data.openDm
  openFromNotice()
})
async function refreshFriends(force=false){
  if(!accountState.me||(!force&&refreshing))return
  const seq=revision
  const version=callRevision
  refreshing=true
  try{
    const result=await socialRequest()
    if(version===callRevision)updateCall(result.call)
    if(seq!==revision)return
    loginNotice(result.loginAlert)
    const newMessage=result.contacts.find(c=>{
      const previous=contacts.find(p=>p.id===c.id&&p.status==='friend')
      const reading=conversation===c.id&&readingChat($('#thread'))
      return previous&&!c.muted&&c.unread>previous.unread&&!reading
    })
    if(newMessage)notifyChat('dm',newMessage.alias||newMessage.nick,false,false,newMessage.id,newMessage.missed)
    const friends=new Set(result.contacts.filter(c=>c.status==='friend').map(c=>'dm:'+c.id))
    for(const key of chatDrafts.keys())if(key.startsWith('dm:')&&!friends.has(key))chatDrafts.delete(key)
    updateContacts(result)
    openFromNotice()
    if(!dlg.open)return
    contactRows()
    if($('#thread')){
      if(!contacts.some(c=>c.id===conversation&&c.status==='friend')){openFriends();return}
      if(!document.hidden)await loadThread()
    }
  }catch(e){socialError(e)}
  finally{refreshing=false}
}
function manageMember(op,target){
  const text={
    depart:'退出服务器后，需要通过邀请或发现大厅重新加入。确定退出吗？',
    kick:'将该成员移出服务器并断开其频道连接？对方仍能通过有效邀请或发现大厅重新加入。',
    ban:'封禁后，该成员会被移出服务器，也不能再通过邀请或发现大厅加入，直到解除封禁。确定封禁吗？'
  }[op]
  if(confirm(text))act({op,space:activeSpace().id,target})
}
setInterval(()=>{if(!followed.live)refreshFriends()},4000)
setInterval(()=>{if(pendingCall&&!followed.live)refreshFriends()},1000)
window.addEventListener('focus',()=>refreshFriends())
