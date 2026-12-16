let accountState={me:null,spaces:[]}, selected='', waiting=false
const ranks={owner:'服主',admin:'管理员',member:'成员'}
const activeSpace=()=>accountState.spaces.find(v=>v.id===selected)||accountState.spaces[0]
const invitation=()=>location.hash.match(/^#space=([\w-]{24})$/)?.[1]||''
async function accountAction(data){
  const res=await post('/account',data,{signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw Error((await res.text())||'请求过于频繁，请稍后重试')
  const next=await res.json()
  if(next.me?.id!==accountState.me?.id){
    clearCallBox()
    contacts=[]
    chatDrafts.clear()
    myPresence=null
    conversation=''
    revision++
  }
  const available=new Set(next.spaces.flatMap(space=>space.channels.map(c=>'channel:'+c.id)))
  for(const key of chatDrafts.keys())if(key.startsWith('channel:')&&!available.has(key))chatDrafts.delete(key)
  accountState=next
  selected=next.selected||activeSpace()?.id||''
  if(next.me)refreshFriends(true)
}
function accountEntry(){
  const link=invitation()
  const me=accountState.me
  const target=$('.lobby')
  if(!target)return
  target.querySelector('.entry')?.remove()
  target.insertAdjacentHTML('beforeend',`<div class="entry">
    <span>${link?'收到服务器邀请':me?esc(me.nick):'保存你的频道和好友小队'}</span>
    ${me?'<button type="button" onclick="dashboard()">我的服务器</button>':'<button type="button" onclick="editor(\'login\')">登录</button><button type="button" onclick="editor(\'register\')">注册</button>'}
  </div>`)
}
async function home(){
  lobby()
  try{await accountAction({op:'state'})}catch{return}
  if(current||dlg.open)return
  if(accountState.me&&inviteId(location.hash))accountEntry()
  else if(accountState.me){
    dashboard()
    if(invitation())editor('accept')
  }
}
let rosterRequest=0,channelDrag=null
function clearChannelDrag(){
  channelDrag=null
  document.querySelectorAll('.dragSource,.dropBefore,.dropAfter').forEach(el=>el.classList.remove('dragSource','dropBefore','dropAfter'))
}
async function shiftChannel(channel,change){
  const space=activeSpace()
  if(waiting||!space||space.role==='member')return
  waiting=true
  try{
    const res=await post('/account',{op:'reorder',space:space.id,channel,...change},{signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw Error(await res.text()||'排序失败')
    const state=await res.json()
    if(space!==activeSpace()||state.me?.id!==accountState.me?.id)return
    const updated=state.spaces.find(v=>v.id===space.id)
    if(!updated)return
    rosterRequest++
    space.channels=updated.channels
    const tree=$('.channelTree')
    if(!tree)return
    tree.innerHTML=channelList(space,current?.channel)
    tree.querySelector('[data-channel="'+channel+'"]')?.focus({preventScroll:!change.step})
  }catch(e){if($('#notice'))$('#notice').textContent=e.message}
  finally{waiting=false}
}
document.addEventListener('dragstart',e=>{
  const room=e.target.closest('.room[draggable=true]')
  if(!room||waiting)return
  const space=activeSpace()
  const source=space.channels.find(c=>c.id===room.dataset.channel)
  if(!source)return
  channelDrag={space,source}
  room.classList.add('dragSource')
  e.dataTransfer.effectAllowed='move'
  e.dataTransfer.setData('application/x-echo-channel',source.id)
})
function channelDrop(e){
  if(!channelDrag)return
  const {space,source}=channelDrag
  const row=e.target.closest('.channelRow')
  const id=row?.querySelector('[data-channel]')?.dataset.channel
  const dest=space.channels.find(c=>c.id===id)
  document.querySelectorAll('.dropBefore,.dropAfter').forEach(el=>el.classList.remove('dropBefore','dropAfter'))
  if(space!==activeSpace()||!dest||source.id===id||dest.category!==source.category)return
  e.preventDefault()
  const rect=row.getBoundingClientRect()
  const after=e.clientY>=rect.top+rect.height/2
  if(e.type==='dragover'){
    e.dataTransfer.dropEffect='move'
    row.classList.add(after?'dropAfter':'dropBefore')
  }else{
    clearChannelDrag()
    shiftChannel(source.id,{anchor:id,side:after?'after':'before'})
  }
}
document.addEventListener('dragover',channelDrop)
document.addEventListener('drop',channelDrop)
document.addEventListener('dragend',clearChannelDrag)
window.addEventListener('blur',clearChannelDrag)
document.addEventListener('keydown',e=>{
  const room=e.target.closest?.('.room[draggable=true]')
  if(!room||!e.altKey||e.ctrlKey||e.metaKey||!['ArrowUp','ArrowDown'].includes(e.key))return
  e.preventDefault()
  if(!e.repeat)shiftChannel(room.dataset.channel,{step:e.key==='ArrowUp'?-1:1})
})
async function refreshRoster(){
  const space=activeSpace(),viewer=accountState.me?.id
  if(channelDrag||!space||!viewer||!document.querySelector('.channelTree'))return
  const seq=++rosterRequest
  try{
    const res=await post('/account',{op:'roster',space:space.id,viewer},{signal:AbortSignal.timeout(6000)})
    if(!res.ok){
      if(res.status===403&&space===activeSpace()&&seq===rosterRequest)closeUnauthorizedAudit(null)
      return
    }
    const {channels,role,announcement,badges,people}=await res.json()
    if(channelDrag||seq!==rosterRequest||space!==activeSpace()||viewer!==accountState.me?.id)return
    if(role!==space.role){
      const state=await post('/account',{op:'state'},{signal:AbortSignal.timeout(6000)})
      if(!state.ok)return
      const next=await state.json()
      if(space!==activeSpace()||seq!==rosterRequest||viewer!==next.me?.id)return
      accountState=next
      closeUnauthorizedAudit(activeSpace())
      if(current?.key)render()
      else if(!current)dashboard()
      return
    }
    const here=channels.find(c=>c.id===current?.channel)
    if(here&&here.through>current.through){
      current.through=here.through
      if(updateUnread(current))render()
    }
    if(channels.some(c=>c.id!==current?.channel&&c.mentions>(space.channels.find(old=>old.id===c.id)?.mentions??0)))notifyChat('channel',null,true)
    const channelsChanged=JSON.stringify(space.channels)!==JSON.stringify(channels)
    const peopleChanged=JSON.stringify(space.people)!==JSON.stringify(people)
    const infoChanged=JSON.stringify(space.announcement)!==JSON.stringify(announcement)||JSON.stringify(space.badges)!==JSON.stringify(badges)
    if(!channelsChanged&&!peopleChanged&&!infoChanged)return
    const oldLimit=space.channels.find(c=>c.id===current?.channel)?.capacity
    Object.assign(space,{channels,announcement,badges,people})
    const count=$('#memberCount')
    if(count)count.textContent='成员 '+people.length
    closeUnauthorizedAudit(space)
    const joined=channels.find(c=>c.id===current?.channel)
    if(joined&&current.key&&(current.title!==joined.label||joined.capacity!==oldLimit)){
      current.title=joined.label
      render()
      return
    }
    if(!channelsChanged&&!infoChanged)return
    const tree=$('.channelTree')
    if(tree){
      const scroll=$('aside')?.scrollTop
      const focused=document.activeElement
      const channel=focused?.closest('.channelRow')?.querySelector('[data-channel]')?.dataset.channel
      tree.innerHTML=channelList(space,current?.channel)
      if(channel){
        const room=tree.querySelector('[data-channel="'+channel+'"]')
        const button=focused.classList.contains('channelSettings')?room?.nextElementSibling:room
        button?.focus({preventScroll:true})
      }
      if(scroll)$('aside').scrollTop=scroll
    }
  }catch{/* Keep the last roster until the next refresh. */}
}
setInterval(refreshRoster,3000)
window.addEventListener('focus',refreshRoster)
function badgeTags(space,ids=[]){
  return (space.badges||[]).filter(b=>ids.includes(b.id)).map(b=>
    `<span class="roleTag tone${b.color}">${esc(b.label)}</span>`).join('')
}
function canManage(space,permission){
  return space.role!=='member'||space.badges?.some(b=>b.permissions?.includes(permission)&&b.members.includes(accountState.me.id))
}
function closeUnauthorizedAudit(space){
  const list=$('#auditList')
  if(list&&(!space||space.id!==list.dataset.space||!canManage(space,'audit'))){
    list.remove()
    dlg.close()
  }
}
async function showAudit(){
  const space=activeSpace()
  if(!space||!canManage(space,'audit'))return
  main.classList.remove('open')
  dlg.querySelector('h3').textContent='服务器操作日志'
  $('#panel').innerHTML='<div class="line"><small>最近 100 条管理和成员变动记录</small><button class="push" onclick="showAudit()">刷新</button></div><div id="auditList" role="status">正在读取…</div>'
  const list=$('#auditList')
  list.dataset.space=space.id
  if(!dlg.open)dlg.showModal()
  try{
    const res=await post('/account',{op:'audit',space:space.id},{signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw Error(await res.text()||'无法读取操作日志')
    const {events}=await res.json()
    if(space!==activeSpace()||!list.isConnected)return
    list.innerHTML=events.map(e=>`<article><b>${esc(e.action)}</b> <small>@${esc(e.actor)} · ${new Date(e.created).toLocaleString('zh-CN')}</small>${e.detail?`<div>${esc(e.detail)}</div>`:''}</article>`).join('')||'暂无操作记录'
  }catch(e){list.textContent=e.message}
}
function bulletin(space){
  const a=space.announcement
  return `<div class="bulletin">
    ${a?`<button class="pinned" onclick="editAnnouncement()"><strong>服务器公告</strong><span>${esc(a.body)}</span><small>${esc(a.author)} · ${new Date(a.updated).toLocaleDateString('zh-CN')}</small></button>`:''}
    <div class="line">
      ${canManage(space,'announcement')?`<button onclick="editAnnouncement()">${a?'编辑公告':'发布公告'}</button>`:''}
      ${space.role!=='member'?'<button onclick="editBadges()">身份组</button>':''}
      ${space.role==='member'&&canManage(space,'channel')?`<button class="delegatedCreate" onclick="editor('channel')">新建频道</button>`:''}
      ${canManage(space,'audit')?'<button class="auditButton" onclick="showAudit()">操作日志</button>':''}
    </div>
  </div>`
}
async function saveCommunity(form,space,data){
  if(waiting||space!==activeSpace())return
  waiting=true
  const error=form.querySelector('[role=alert]')
  try{
    await accountAction({...data,space:space.id})
    selected=space.id
    if(current)render()
    else dashboard()
    if(form.isConnected&&dlg.open)dlg.close()
  }catch(e){error.textContent=e.message}
  finally{waiting=false}
}
function editAnnouncement(){
  const space=activeSpace(),a=space.announcement
  main.classList.remove('open')
  dlg.querySelector('h3').textContent='服务器公告'
  const author=a?`<p class="muted">${esc(a.author)} · ${new Date(a.updated).toLocaleString('zh-CN')}</p>`:''
  if(!canManage(space,'announcement')){
    $('#panel').innerHTML=author+'<p class="fullBulletin">'+esc(a?.body||'暂无公告')+'</p>'
  }else{
    $('#panel').innerHTML=author+`<form id="announcementForm">
      <textarea name="body" aria-label="公告内容" rows="6" maxlength="500" placeholder="输入公告内容，所有服务器成员可见" required></textarea>
      <div class="line"><small></small><button class="primary push">${a?'保存公告':'发布公告'}</button>${a?'<button type="button">撤下</button>':''}</div>
      <p role="alert"></p></form>`
    const form=$('#announcementForm'),input=form.elements.body
    input.value=a?.body||''
    input.oninput=()=>{
      form.querySelector('small').textContent=input.value.length+' / 500'
      form.querySelector('.primary').disabled=!input.value.trim()
    }
    input.oninput()
    form.onsubmit=e=>{e.preventDefault();saveCommunity(form,space,{op:'announcement',body:input.value})}
    if(a)form.querySelector('[type=button]').onclick=()=>{
      if(confirm('撤下这条服务器公告？'))saveCommunity(form,space,{op:'announcement',body:''})
    }
  }
  if(!dlg.open)dlg.showModal()
}
async function editBadges(){
  const space=activeSpace()
  if(!space||space.role==='member')return
  try{
    const res=await post('/account',{op:'state'},{signal:AbortSignal.timeout(10000)})
    const state=await res.json()
    if(space!==activeSpace()||state.me?.id!==accountState.me?.id)return
    const fresh=state.spaces.find(s=>s.id===space.id)
    if(!fresh||fresh.role==='member')throw Error('身份组管理权限已变更，请刷新')
    Object.assign(space,fresh)
  }catch(e){$('#notice').textContent=e.message;return}
  main.classList.remove('open')
  dlg.querySelector('h3').textContent='自定义身份组'
  $('#panel').innerHTML=`<form id="badgeForm">
    <p class="muted">权限默认关闭。仅服主可授权或修改带权限的身份组，成员拥有所属各组的全部授权。</p>
    <select name="key" aria-label="选择身份组"><option value="">＋ 新建身份组</option>${space.badges.map(b=>`<option value="${b.id}" ${b.permissions?.length&&space.role!=='owner'?'disabled':''}>${esc(b.label)} · ${b.members.length} 人${b.permissions?.length?' · 已授权':''}</option>`).join('')}</select>
    <div class="line"><input name="label" placeholder="身份组名称" aria-label="身份组名称" maxlength="16" required>
    <select name="color" aria-label="身份组颜色">${['蓝色','紫色','绿色','橙色','粉色','青色'].map((v,i)=>`<option value="${i}">${v}</option>`).join('')}</select></div>
    <span class="roleTag"></span>
    ${space.role==='owner'?`<fieldset class="badgeMembers permissions"><legend>身份组权限</legend>
      <label><input type="checkbox" name="permissions" value="announcement">管理公告</label>
      <label><input type="checkbox" name="permissions" value="channel">新建频道</label>
      <label><input type="checkbox" name="permissions" value="audit">查看操作日志</label></fieldset>`:''}
    <h4>分配成员</h4><div class="badgeMembers">${space.people.map(p=>`<label><input type="checkbox" name="members" value="${p.id}"><span>${esc(p.nick)} <small>@${esc(p.login)}</small></span></label>`).join('')}</div>
    <p role="alert"></p><button class="primary">保存身份组</button><button type="button" hidden>删除身份组</button>
    </form>`
  const form=$('#badgeForm'),{key,label,color}=form.elements
  const remove=form.querySelector('[type=button]'),preview=form.querySelector('.roleTag')
  const groups=space.badges
  let group
  label.oninput=color.onchange=()=>{
    preview.className='roleTag tone'+color.value
    preview.textContent=label.value.trim()||'预览'
  }
  key.onchange=()=>{
    group=groups.find(b=>b.id===key.value)
    label.value=group?.label||''
    color.value=group?.color??0
    remove.hidden=!group
    for(const check of form.querySelectorAll('[name=permissions]'))check.checked=!!group?.permissions?.includes(check.value)
    for(const check of form.querySelectorAll('[name=members]'))check.checked=!!group?.members.includes(check.value)
    label.oninput()
  }
  key.onchange()
  form.onsubmit=e=>{
    e.preventDefault()
    saveCommunity(form,space,{op:'badge',badge:group?.id,version:group?.version,label:label.value,color:Number(color.value),permissions:new FormData(form).getAll('permissions'),members:new FormData(form).getAll('members')})
  }
  remove.onclick=()=>{
    if(group&&confirm('删除「'+group.label+'」并移除所有成员的该标识？'))saveCommunity(form,space,{op:'deleteBadge',badge:group.id,version:group.version})
  }
  if(!dlg.open)dlg.showModal()
}
function channelFilter(space){
  const old=$('#findChannel')
  const value=old?.dataset.space===space.id?old.value:''
  return `<input type="search" id="findChannel" data-space="${space.id}" value="${esc(value)}" placeholder="搜索频道、分类或在线成员" aria-label="搜索频道、分类或在线成员" autocomplete="off" oninput="filterChannels()">`
}
function filterChannels(){
  const tree=$('.channelTree'),space=activeSpace()
  if(tree&&space)tree.innerHTML=channelList(space,current?.channel)
}
function collapseKey(space){
  return 'echo.collapsed.'+accountState.me.id+'.'+space.id
}
function collapsedGroups(space){
  try{return new Set(JSON.parse(localStorage.getItem(collapseKey(space))))}catch{return new Set()}
}
function toggleCategory(button){
  const space=activeSpace(),groups=collapsedGroups(space),name=button.dataset.category
  if(groups.has(name))groups.delete(name)
  else groups.add(name)
  try{localStorage.setItem(collapseKey(space),JSON.stringify([...groups]))}catch{}
  button.setAttribute('aria-expanded',String(!groups.has(name)))
  button.nextElementSibling.hidden=groups.has(name)
}
function unreadBadge(channels){
  let unread=0,mentions=0
  for(const c of channels){
    const source=current?.channel===c.id&&current.key?current:c
    unread+=source.unread||0
    mentions+=source.mentions||0
  }
  return unread?'<b class="channelUnread" aria-label="'+unread+' 条未读，'+mentions+' 条提及我">'+(mentions?'@ ':'')+unread+'</b>':''
}
function channelList(space,room){
  const input=$('#findChannel')
  const query=input?.dataset.space===space.id?input.value.trim().toLowerCase():''
  const collapsed=collapsedGroups(space)
  let result=query?'':bulletin(space)
  for(const category of new Set(space.channels.map(c=>c.category))){
    const channels=space.channels.filter(c=>c.category===category&&(!query||
      [c.label,c.category,...(c.listeners||[]).map(p=>p.name)].some(text=>text.toLowerCase().includes(query))))
    if(!channels.length)continue
    const folded=!query&&collapsed.has(category)
    result+=`<button class="categoryHead" data-category="${esc(category)}" aria-expanded="${!folded}" onclick="toggleCategory(this)" ${query?'disabled':''}><span>${esc(category)}</span>${folded?unreadBadge(channels):''}<small>${channels.length}</small></button><div class="categoryRows" ${folded?'hidden':''}>`
    for(const c of channels){
      const manage=space.role!=='member'
      const listeners=c.listeners
      result+=`<div class="channelRow"><button class="room ${room===c.id?'active':''}" data-channel="${c.id}" ${manage?'draggable="true" title="拖动排序，或按 Alt + ↑ / ↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"':''} onclick="enterChannel('${c.id}')">${icon('sound')}<span>${esc(c.label)}</span>${unreadBadge([c])}${listeners?`<small class="occupancy">${listeners.length}/${c.capacity}</small>`:''}${c.access==='admins'?'<small>管理</small>':c.access==='password'?'<small>密码</small>':''}</button>${manage?`<button class="channelSettings" title="频道管理" aria-label="管理 ${esc(c.label)}" onclick="manageChannel('${c.id}')">${icon('settings')}</button>`:''}</div>`
      if(listeners?.length)result+='<div class="listeners">'+listeners.map(p=>
        `<div title="${esc(p.name)} · ${p.silenced?'禁言':p.muted?'已静音':'麦克风开启'}">${icon(p.muted?'mute':'mic')}<span>${esc(p.name)}</span>${badgeTags(space,p.badges)}${p.silenced?'<small>禁言</small>':''}</div>`).join('')+'</div>'
    }
    result+='</div>'
  }
  return result||'<p class="muted noChannels" role="status">没有匹配的频道或在线成员</p>'
}
function dashboard(message=''){
  if(!accountState.me)return lobby(message)
  const {me,spaces}=accountState,space=activeSpace()
  const invite=invitation()
  document.body.classList.add('home')
  main.className='dashboard'
  main.innerHTML=`<div class="desk">
    <div class="line">${avatar(me.nick,me.color,me.photo)}<b>${esc(me.nick)}</b><button class="push" onclick="editor('profile')">资料</button><button onclick="act({op:'logout'})">退出账号</button></div>
    <div class="line socialBar">${friendsButton()}<small class="push">@${esc(me.login)}</small></div>
    <div id="notice" role="status"></div>
    ${invite?'<button class="primary" onclick="editor(\'accept\')">查看服务器邀请</button>':''}
    <div class="line"><h3>我的服务器</h3><button class="push" onclick="editor('accept')">加入</button><button class="primary" onclick="editor('create')">新建</button></div>
    ${space?`<select id="spaceSelect" aria-label="切换服务器" onchange="selected=this.value;dashboard()">${spaces.map(v=>`<option value="${v.id}" ${v.id===space.id?'selected':''}>${esc(v.label)} · ${ranks[v.role]}</option>`).join('')}</select>
    <div class="line actions"><button id="memberCount" onclick="editor('people')">成员 ${space.people.length}</button>
    ${space.invite?`<button onclick="editor('invite')">邀请</button><button onclick="editor('channel')">新建频道</button>`:''}
    <button class="push" onclick="act({op:'state'})">刷新</button></div>
    ${channelFilter(space)}<div class="channelGroup channelTree">${channelList(space)}</div>`:`<div class="hero">${art}<h1>一起聊聊</h1><span>创建服务器，或用朋友的邀请加入</span></div>`}
    <button class="temporary" onclick="lobby()">进入临时房间大厅</button>
  </div>`
  $('#notice').textContent=message
  updateBadge()
  $('#hint').textContent='选择频道进入语音 · 入场默认静音'
}
async function act(data){
  if(waiting)return
  waiting=true
  try{
    await accountAction(data)
    if(data.op==='accept')history.replaceState(null,'',location.pathname)
    dlg.close()
    dashboard()
    if(invitation()&&['login','register'].includes(data.op))editor('accept')
    if(data.op==='rotate')editor('invite')
    if(data.op==='role'||data.op==='kick')editor('people')
  }catch(e){
    const target=(dlg.open&&$('#editorError'))||$('#notice')
    if(target)target.textContent=e.message
  }finally{waiting=false}
}
function editor(op){
  const {me}=accountState,space=activeSpace()
  const titles={login:'登录 Echo',register:'注册账号',create:'新建服务器',accept:'加入服务器',profile:'个人资料',channel:'新建语音频道',invite:'邀请朋友',people:'服务器成员'}
  dlg.querySelector('h3').textContent=titles[op]
  const field=(key,title,value='',max=24,type='text')=>`<label>${title}<input name="${key}" type="${type}" maxlength="${max}" required value="${esc(value)}"></label>`
  let content=''
  const auth=op==='login'||op==='register'
  if(auth)content=field('login','账号 · 字母、数字、下划线或短横线')+field('pass','密码 · 至少 8 位','',128,'password')+(locked?field('password','服务器口令','',256,'password'):'')
  if(op==='register'||op==='profile')content+=field('nick','昵称',me?.nick||'')
  if(op==='profile')content+='<label>头像颜色<select name="color">'+['蓝莓','杏橙','紫藤','薄荷','桃粉','麦黄'].map((name,i)=>`<option value="${i}" ${me.color===i?'selected':''}>${name}</option>`).join('')+'</select></label>'
  if(op==='profile')content+=`<div class="photoEditor"><div id="preview">${avatar(me.nick,me.color,me.photo)}</div>
    <label>选择头像<input type="file" id="picture" accept="image/jpeg,image/png,image/webp"></label></div>
    <small>仅保存居中裁剪后的缩略图，原图最大 5 MB。</small>
    <button type="button" id="clearPhoto">恢复首字头像</button>`
  if(op==='create')content=field('label','服务器名称','',32)
  if(op==='channel')content=field('category','分类','常用频道',20)+field('label','频道名称','',32)
  if(op==='accept')content=field('invite','服务器邀请链接或邀请码',invitation(),512)+'<small>加入后，服务器成员可以看到你的账号和昵称。</small>'
  if(op==='invite')content=`<p>持有链接的账号可以加入服务器，进入有权限访问的频道后可查看最近 50 条消息。</p>
    <input id="share" readonly value="${esc(location.origin+location.pathname+'#space='+space.invite)}">
    <button type="button" onclick="copySpace(this)">复制链接</button>
    ${space.role==='owner'?'<button type="button" onclick="rotateInvite()">重置邀请</button>':''}
    <p class="muted">${['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'当前链接仅适用于本机。':''}重置后旧链接失效，已加入的成员不受影响。</p>`
  if(op==='people'){
    content=space.people.map(p=>`<div class="line member manageRow">${avatar(p.nick,p.color,p.photo)}<div class="contactName">${esc(p.nick)}<br><small>@${esc(p.login)} · ${ranks[p.role]}</small>${badgeTags(space,space.badges?.filter(b=>b.members.includes(p.id)).map(b=>b.id))}</div>
      ${space.role==='owner'&&p.role!=='owner'?`<button type="button" onclick="act({op:'role',space:'${space.id}',target:'${p.id}',role:'${p.role==='admin'?'member':'admin'}'})">${p.role==='member'?'设为管理员':'设为成员'}</button>`:''}
      ${p.id!==me.id&&p.role!=='owner'&&(space.role==='owner'||space.role==='admin'&&p.role==='member')?`<button type="button" onclick="manageMember('kick','${p.id}')">移出</button>`:''}</div>`).join('')
    if(space.role!=='owner')content+='<button type="button" onclick="manageMember(\'depart\')">退出服务器</button>'
  }
  $('#panel').innerHTML=`<form id="editor">${content}<p id="editorError" role="alert"></p>${['invite','people'].includes(op)?'':'<button class="primary">'+(op==='profile'?'保存':titles[op])+'</button>'}</form>`
  let photo
  const form=$('#editor')
  if($('#picture')){
    const picker=$('#picture'),save=form.querySelector('.primary'),clear=$('#clearPhoto')
    const preview=$('#preview'),error=$('#editorError')
    clear.onclick=()=>{
      photo=null
      picker.value=''
      preview.innerHTML=avatar(me.nick,me.color)
      error.textContent=''
    }
    picker.onchange=async()=>{
      const file=picker.files[0]
      if(!file)return
      save.disabled=picker.disabled=clear.disabled=true
      try{
        photo=await thumbnail(file)
        preview.innerHTML=avatar(me.nick,me.color,photo)
        error.textContent=''
      }catch{error.textContent='无法读取头像，请选择 5 MB 以内的 JPEG、PNG 或 WebP 图片。'}
      finally{save.disabled=picker.disabled=clear.disabled=false}
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(['invite','people'].includes(op))return
    const data=Object.fromEntries(new FormData(e.target))
    if(op==='profile'){data.color=Number(data.color);data.photo=photo}
    if(op==='accept')data.invite=data.invite.trim().split('#space=').pop()
    act({...data,op,space:space?.id})
  }
  dlg.showModal()
}
async function thumbnail(file){
  if(file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error()
  const bitmap=await createImageBitmap(file)
  try{
    const size=Math.min(bitmap.width,bitmap.height)
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=128
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#edf1ff'
    ctx.fillRect(0,0,128,128)
    ctx.drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,128,128)
    for(const quality of [.84,.65,.4]){
      const photo=canvas.toDataURL('image/jpeg',quality)
      if(photo.length<=16000)return photo
    }
    throw Error()
  }finally{bitmap.close()}
}
function rotateInvite(){
  if(confirm('重置后，已有的邀请链接将失效。继续吗？'))act({op:'rotate',space:activeSpace().id})
}
async function copySpace(btn){
  const input=$('#share')
  try{await navigator.clipboard.writeText(input.value);btn.textContent='已复制'}
  catch{input.select();btn.textContent='请手动复制'}
}
async function manageChannel(id){
  const space=activeSpace()
  if(!space||space.role==='member')return
  try{
    const res=await post('/account',{op:'state'},{signal:AbortSignal.timeout(10000)})
    const state=await res.json()
    if(space!==activeSpace()||state.me?.id!==accountState.me?.id)return
    const fresh=state.spaces.find(v=>v.id===space.id)
    if(!fresh||fresh.role==='member')throw Error('频道管理权限已变更，请刷新')
    Object.assign(space,fresh)
  }catch(e){$('#notice').textContent=e.message;return}
  const c=space.channels.find(v=>v.id===id)
  if(!c)return
  main.classList.remove('open')
  dlg.querySelector('h3').textContent=c.label+' · 频道管理'
  const people=space.people.filter(p=>p.id!==accountState.me.id&&(p.role==='member'||space.role==='owner'&&p.role==='admin'))
  const siblings=space.channels.filter(v=>v.category===c.category)
  const destinations=space.channels.filter(v=>v.id!==id&&v.access==='open')
  const movable=c.listeners.filter(p=>people.some(person=>person.id===p.account))
  $('#panel').innerHTML=`<div class="line sortChannel">
    <small>分类内排序</small>
    <button class="push" data-step="-1" ${siblings[0]===c?'disabled':''}>↑ 上移</button>
    <button data-step="1" ${siblings.at(-1)===c?'disabled':''}>↓ 下移</button></div>
    ${movable.length?`<div id="transfer"><h4>移动在线成员</h4>
    <small>仅可移至开放频道。移动后停止共享，麦克风保持关闭。</small>
    ${movable.map(p=>`<div class="transferRow">
      <span>${esc(p.name)} · @${esc(people.find(v=>v.id===p.account).login)}</span>
      <select aria-label="移动到频道"><option value="">选择目标频道</option>${destinations.map(v=>`<option value="${v.id}" ${v.listeners.length>=v.capacity?'disabled':''}>${esc(v.category)} / ${esc(v.label)} · ${v.listeners.length}/${v.capacity}</option>`).join('')}</select>
      <button data-peer="${p.peer}" disabled>移动</button></div>`).join('')}</div>`:''}
    <form id="renameForm" class="line"><input aria-label="频道名称" maxlength="32" required value="${esc(c.label)}"><button>重命名</button></form>
    <form id="capacityForm" class="line"><label for="channelLimit">人数上限</label><select id="channelLimit" class="push">${[1,2,3,4,5,6].map(n=>`<option value="${n}" ${n===c.capacity?'selected':''} ${n<c.listeners.length?'disabled':''}>${n} 人</option>`).join('')}</select><button>保存上限</button></form>
    <form id="accessForm">
    <label>进入权限<select name="mode"><option value="open">全部服务器成员</option><option value="password">密码进入</option><option value="admins">仅服主和管理员</option></select></label>
    <label class="passField">新频道密码<input type="password" name="password" minlength="6" maxlength="128" autocomplete="new-password" placeholder="6 至 128 位"></label>
    <small>服主和管理员可直接进入。设置密码或改为仅管理可进时，已在频道的普通成员会断开连接。</small>
    <button class="primary">保存权限</button></form>
    <p role="alert" id="accessError"></p><h4>频道禁言</h4>
    <small>禁言期间只可收听、观看和阅读，不能开麦、共享或发言。</small>
    ${people.map(p=>`<div class="line member manageRow">${avatar(p.nick,p.color,p.photo)}<div class="contactName">${esc(p.nick)}<small>@${esc(p.login)}</small></div>
      <button data-target="${p.id}">${c.silenced.includes(p.id)?'解除禁言':'禁言'}</button></div>`).join('')||'<p class="muted">暂无可管理的成员</p>'}`
  const form=$('#accessForm'),{mode,password}=form.elements
  mode.value=c.access
  mode.onchange=()=>{
    password.disabled=mode.value!=='password'
    password.required=!password.disabled
    $('.passField').hidden=password.disabled
  }
  mode.onchange()
  async function save(data){
    if(waiting)return
    waiting=true
    const error=$('#accessError')
    try{
      await accountAction({...data,space:space.id,channel:id})
      selected=space.id
      if(data.op==='rename'&&current?.channel===id)current.title=activeSpace().channels.find(v=>v.id===id).label
      if(current)render()
      else dashboard()
      if(!form.isConnected||!dlg.open)return
      if(['access','reorder','move','rename','capacity'].includes(data.op)){
        password.value=''
        dlg.close()
        if(data.op==='move')$('#notice').textContent='已发出移动指令，成员将以静音状态重新连接'
      }
      else{
        const button=form.parentNode.querySelector('[data-target="'+data.target+'"]')
        c.silenced=activeSpace().channels.find(v=>v.id===id).silenced
        button.textContent=c.silenced.includes(data.target)?'解除禁言':'禁言'
        error.textContent=''
      }
    }catch(e){error.textContent=e.message}
    finally{waiting=false}
  }
  $('#capacityForm').onsubmit=e=>{
    e.preventDefault()
    save({op:'capacity',capacity:Number($('#channelLimit').value)})
  }
  $('#renameForm').onsubmit=e=>{
    e.preventDefault()
    save({op:'rename',label:$('#renameForm input').value.trim()})
  }
  for(const btn of $('#panel').querySelectorAll('[data-step]')){
    btn.onclick=()=>save({op:'reorder',step:Number(btn.dataset.step)})
  }
  for(const btn of $('#panel').querySelectorAll('[data-peer]')){
    const select=btn.previousElementSibling
    const peer=btn.dataset.peer,target=movable.find(p=>p.peer===peer).account
    select.onchange=()=>btn.disabled=!select.value
    btn.onclick=()=>save({op:'move',peer,target,destination:select.value})
  }
  form.onsubmit=e=>{
    e.preventDefault()
    save({op:'access',mode:mode.value,password:password.disabled?undefined:password.value})
  }
  for(const button of $('#panel').querySelectorAll('[data-target]')){
    const target=button.dataset.target
    button.onclick=()=>save({op:'silence',target,silenced:!c.silenced.includes(target)})
  }
  if(!dlg.open)dlg.showModal()
}
function askChannelPassword(c,message=''){
  dlg.querySelector('h3').textContent=c.label
  $('#panel').innerHTML='<form id="channelPassword"><label>频道密码<input type="password" required maxlength="128" autocomplete="off"></label><p role="alert"></p><button class="primary">进入频道</button></form>'
  $('#channelPassword p').textContent=message
  $('#channelPassword').onsubmit=e=>{
    e.preventDefault()
    const password=$('#channelPassword input').value
    $('#channelPassword input').value=''
    dlg.close()
    enterChannel(c.id,password)
  }
  if(!dlg.open)dlg.showModal()
  $('#channelPassword input').focus()
}
function enterChannel(id,password){
  const space=activeSpace(),c=space.channels.find(v=>v.id===id)
  if(!c||current&&!current.key)return
  main.classList.remove('open')
  if(current?.channel===id)return
  if(space.role==='member'&&c.access==='password'&&password===undefined)return askChannelPassword(c)
  if(space.role==='member'&&c.access==='admins'){
    $('#notice').textContent='仅服主和管理员可进入此频道，如权限已变更请刷新。'
    return
  }
  if(current)leave(current,'',true)
  history.replaceState(null,'',location.pathname)
  main.innerHTML='<div class="desk"><div id="notice">正在进入频道…</div></div>'
  join(id,accountState.me.nick,c.label,password,id)
}

let contacts=[],conversation='',revision=0,refreshing=false
function friendsButton(){
  if(!accountState.me)return ''
  return '<button class="friendsLink" onclick="openFriends()">好友 <span class="friendCount"></span></button>'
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
  const response=await post('/account',{op:'friends',viewer,...fields},{signal:AbortSignal.timeout(10000)})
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
function contactOptions(id){
  const p=contacts.find(c=>c.id===id&&c.status==='friend')
  if(!p)return
  const box=document.createElement('dialog')
  box.id='contactOptions'
  box.innerHTML=`<h3>好友设置</h3><p>${esc(p.nick)} · @${esc(p.login)}</p>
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
    <div class="line"><small>服务器保存最近 100 条消息</small><span class="push">${dialControl(p.id,'语音呼叫')}</span></div><div id="thread" role="log"></div><div id="socialError" role="status"></div>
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
  loadThread().catch(socialError)
  input.focus()
}
async function loadThread(text,reply){
  const area=$('#thread'),target=conversation
  if(!area||!target||!dlg.open)return
  const request=area.request=(area.request||0)+1
  const {messages}=await socialRequest({action:text?'send':'thread',target,text,reply})
  if(!area.isConnected||!dlg.open||target!==conversation)return
  const last=messages.at(-1)?.id||0
  if(last<Number(area.dataset.last||0)||request<area.applied&&last===Number(area.dataset.last))return
  area.applied=request
  const snapshot=JSON.stringify(messages)
  if(snapshot!==area.snapshot){
    area.snapshot=snapshot
    const bottom=!area.dataset.last||text||area.scrollHeight-area.scrollTop-area.clientHeight<35
    area.dataset.last=last
    area.draw(messages)
    if(bottom)area.scrollTop=area.scrollHeight
  }
  $('#socialError').textContent=''
  if(last&&area.dataset.read!==String(last)&&readingChat(area)){
    await socialRequest({action:'read',target,through:last})
    area.dataset.read=String(last)
    const contact=contacts.find(c=>c.id===target)
    if(contact){contact.unread=0;updateBadge()}
  }
}
async function refreshFriends(force=false){
  if(!accountState.me||(!force&&refreshing))return
  const seq=revision
  const version=callRevision
  refreshing=true
  try{
    const result=await socialRequest()
    if(version===callRevision)updateCall(result.call)
    if(seq!==revision)return
    const newMessage=result.contacts.find(c=>{
      const previous=contacts.find(p=>p.id===c.id&&p.status==='friend')
      const reading=conversation===c.id&&readingChat($('#thread'))
      return previous&&!c.muted&&c.unread>previous.unread&&!reading
    })
    if(newMessage)notifyChat('dm',newMessage.alias||newMessage.nick)
    const friends=new Set(result.contacts.filter(c=>c.status==='friend').map(c=>'dm:'+c.id))
    for(const key of chatDrafts.keys())if(key.startsWith('dm:')&&!friends.has(key))chatDrafts.delete(key)
    updateContacts(result)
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
  const text=op==='depart'?'退出服务器后需通过邀请重新加入，确定退出吗？':'将该成员移出服务器并断开其频道连接？对方仍能通过有效邀请重新加入。'
  if(confirm(text))act({op,space:activeSpace().id,target})
}
setInterval(()=>refreshFriends(),4000)
setInterval(()=>{if(pendingCall)refreshFriends()},1000)
window.addEventListener('focus',()=>refreshFriends())

// The tab that dialled or accepted owns the call. Other tabs never auto-join.
const callBox=document.createElement('dialog')
callBox.id='callBox'
callBox.setAttribute('aria-label','好友语音通话')
document.body.append(callBox)
let pendingCall=null,callBusy=false,callTimer,ringTimer,callRevision=0
let ringtone,originalTitle
function enableRingtone(){
  if(!window.AudioContext)return
  ringtone??=new AudioContext()
  if(ringtone.state==='suspended')ringtone.resume().catch(()=>{})
}
document.addEventListener('pointerdown',enableRingtone,{once:true})
function ring(){
  if(!prefs.quiet&&prefs.ring)playTone(prefs.volume,[520,660])
}
function clearCallBox(){
  clearTimeout(callTimer)
  clearInterval(ringTimer)
  callRevision++
  pendingCall=null
  if(originalTitle)document.title=originalTitle
  originalTitle=null
  callBox.close()
}
function showCall(call){
  if(pendingCall?.id===call.id)return
  clearCallBox()
  releaseTalk()
  pendingCall=call
  const {incoming,other}=call
  originalTitle=document.title
  document.title=(incoming?'来电 · ':'呼叫中 · ')+other.nick
  callBox.innerHTML=`<div class="caller">${avatar(other.nick,other.color,other.photo)}
    <h3>${esc(other.nick)}</h3><small>@${esc(other.login)}</small>
    <p>${incoming?'邀请你进行语音通话':'等待对方接听…'}</p>
    <small>${current?'接通后会离开当前语音并停止共享。':''}接通时麦克风默认关闭。</small>
    <div class="callActions"><button class="decline" onclick="callAction('end')">${incoming?'拒接':'取消呼叫'}</button>
    ${incoming?'<button class="answer" onclick="callAction(\'answer\')">接听</button>':''}</div></div>`
  callBox.showModal()
  if(incoming){ring();ringTimer=setInterval(ring,3500)}
  callTimer=setTimeout(()=>{if(pendingCall?.id===call.id)callAction('end')},31000)
}
callBox.oncancel=e=>{e.preventDefault();callAction('end')}
function startDirect(call){
  clearCallBox()
  dlg.close()
  if(current)leave(current,'',true)
  history.replaceState(null,'',location.pathname)
  document.body.classList.add('home')
  main.className=''
  main.innerHTML='<div class="desk"><div id="notice">正在连接好友…</div><button onclick="leave(current)">挂断</button></div>'
  join('',accountState.me.nick,call.other.nick,undefined,undefined,0,call)
}
function updateCall(call){
  if(callBusy||current?.direct)return
  if(pendingCall&&pendingCall.id!==call?.id){
    const incoming=pendingCall.incoming
    clearCallBox()
    const target=dlg.open?$('#socialError'):$('#notice')
    if(target)target.textContent=incoming?'对方已取消或来电已过期':'对方未接听或已拒接'
  }
  if(!call)return
  if(call.accepted){
    if(pendingCall?.id===call.id){
      if(call.incoming)clearCallBox()
      else startDirect(call)
    }
  }else if(call.incoming)showCall(call)
}
async function callAction(action,target){
  if(callBusy)return
  if(action==='dial'&&current?.direct)return socialError(Error('请先结束当前好友通话'))
  if(action==='dial'&&current&&!confirm('对方接听后将离开当前语音并停止共享，继续呼叫吗？'))return
  callBusy=true
  callRevision++
  const viewer=accountState.me?.id
  try{
    const res=await post('/account',{op:'call',viewer,action,target,call:pendingCall?.id},{signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw Error(await res.text()||'无法接通')
    const result=await res.json()
    if(viewer!==accountState.me?.id)return
    if(action==='answer')startDirect(result.call)
    else if(action==='dial')showCall(result.call)
    else clearCallBox()
  }catch(err){
    clearCallBox()
    const target=dlg.open?$('#socialError'):$('#notice')
    if(target)target.textContent=err.message
  }finally{callBusy=false;callRevision++}
}
window.addEventListener('pagehide',()=>{
  if(pendingCall&&!pendingCall.incoming)post('/account',{op:'call',action:'end',viewer:accountState.me.id,call:pendingCall.id},{keepalive:true}).catch(()=>{})
  clearCallBox()
})
