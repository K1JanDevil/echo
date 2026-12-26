// Server dashboard, channel list, editors, invites and channel management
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
      result+=`<div class="channelItem"><div class="channelRow"><button class="room ${room===c.id?'active':''}" data-channel="${c.id}" ${manage?'draggable="true" title="拖动排序，或按 Alt + ↑ / ↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"':''} onclick="enterChannel('${c.id}')">${icon('sound')}<span>${esc(c.label)}</span>${unreadBadge([c])}${listeners?`<small class="occupancy">${listeners.length}/${c.capacity}</small>`:''}${c.access==='admins'?'<small>管理</small>':c.access==='password'?'<small>密码</small>':''}</button>${manage?`<button class="channelSettings" title="频道管理" aria-label="管理 ${esc(c.label)}" onclick="manageChannel('${c.id}')">${icon('settings')}</button>`:''}${channelNotificationButton(c)}</div>`
      if(listeners?.length)result+='<div class="listeners">'+listeners.map(p=>
        `<div title="${esc(p.name)} · ${p.silenced?'禁言':p.muted?'已静音':'麦克风开启'}">${icon(p.muted?'mute':'mic')}<span>${esc(p.name)}</span>${badgeTags(space,p.badges)}${p.silenced?'<small>禁言</small>':''}</div>`).join('')+'</div>'
      result+='</div>'
    }
    result+='</div>'
  }
  return result||'<p class="muted noChannels" role="status">没有匹配的频道或在线成员</p>'
}
function spaceNavigation(space,edit=true){
  return `<div class="line sideTitle"><h3>我的服务器</h3>${edit?'<button class="push" onclick="editor(\'accept\')">加入</button><button onclick="editor(\'create\')">新建</button>':''}</div>
    <div class="spaceList">${accountState.spaces.map(v=>`<button class="spaceItem${v===space?' on':''}" ${v===space?'aria-current="true"':''} onclick="openWorkspace('${v.id}')"><i>${esc([...v.label][0])}</i><span>${esc(v.label)}<small>${ranks[v.role]}</small></span></button>`).join('')}</div>`
}
function openWorkspace(id=''){
  if(current){
    if(id&&id===activeSpace()?.id&&current.channel)return
    if(!confirm('现在离开通话并切换页面？'))return
    leave(current,'',true)
  }
  if(dlg.open)dlg.close()
  if(id)selected=id
  dashboard('',!id)
}
function dashboard(message='',showHome=false){
  if(!accountState.me)return lobby(message)
  const {me}=accountState,space=showHome?null:activeSpace()
  const invite=invitation()
  document.body.classList.add('home')
  main.className='dashboard'
  main.innerHTML=`<div class="desk"><div class="deskSide">
    <div class="brand line">${icon('logo')}Echo</div>
    <button class="workspaceHome${space?'':' on'}" ${space?'':'aria-current="page"'} onclick="openWorkspace()">主页</button>
    ${spaceNavigation(space)}
    <button class="discoveryLink" onclick="discoveryLobby()">发现大厅</button>
    <button class="temporary" onclick="lobby()">${icon('sound')}临时房间</button>
    <div class="asideLinks">${friendsButton()}${inboxButton()}${securityButton()}${storageButton()}</div>
    <div class="me line">${avatar(me.nick,me.color,me.photo)}<div>${esc(me.nick)}<br><small>@${esc(me.login)}</small></div>${button('gear','应用设置','showSettings()','push')}</div>
    <div class="line meActions"><button onclick="editor('profile')">资料</button><button onclick="act({op:'logout'})">退出账号</button></div>
  </div><div class="deskMain">
    ${space?`<div class="line deskHead"><h2>${esc(space.label)}</h2><button id="memberCount" onclick="editor('people')">成员 ${space.people.length}</button>
    <span class="push"></span>${space.invite?`<button onclick="editor('invite')">邀请</button><button onclick="editor('channel')">新建频道</button>`:''}
    ${space.role==='owner'?`<button onclick="editor('listing')">${space.listing?.published?'编辑大厅招募':'大厅招募'}</button>`:''}
    ${space.role==='owner'?'<button onclick="spaceTools()">插件与机器人</button>':''}
    <button onclick="act({op:'state'})">刷新</button></div>`:''}
    <div id="notice" role="status"></div>
    ${invite?'<button class="primary" onclick="editor(\'accept\')">查看服务器邀请</button>':''}
    ${space?`${channelFilter(space)}<div class="channelGroup channelTree">${channelList(space)}</div>`:workspaceHome()}
  </div></div>`
  $('.deskSide .meActions').append(installButton)
  $('#notice').textContent=message
  if(!space)loadRecommendations($('#homeRecommendations'))
  updateBadge()
}
async function act(data){
  if(waiting)return
  waiting=true
  const authForm=['login','register'].includes(data.op)?$('#editor'):null
  const stayHome=data.op==='profile'&&!!$('#homeRecommendations')
  try{
    await accountAction(data)
    if(data.op==='accept')history.replaceState(null,'',location.pathname)
    dlg.close()
    if(authForm&&main.classList.contains('discovery')&&!invitation())return discoveryLobby()
    dashboard(data.op==='spaceListing'?(data.published?'已在发现大厅展示':'已保存为私有设置'):'',stayHome||!!authForm&&!invitation())
    if(invitation()&&['login','register'].includes(data.op))editor('accept')
    if(data.op==='rotate')editor('invite')
    if(['role','kick','ban','unban'].includes(data.op))editor('people')
  }catch(e){
    if(authForm&&(!authForm.isConnected||!dlg.open))return
    if(authForm&&e.retryAfter>0){
      authForm.stopCountdown?.()
      authForm.stopCountdown=authCountdown(authForm,e,data.login)
      return
    }
    const target=(dlg.open&&$('#editorError'))||$('#notice')
    if(target)target.textContent=e.message
  }finally{waiting=false}
}
function editor(op){
  const {me}=accountState,space=activeSpace()
  const titles={login:'登录 Echo',register:'注册账号',create:'新建服务器',accept:'加入服务器',profile:'个人资料',channel:'新建语音频道',invite:'邀请朋友',people:'服务器成员',listing:'大厅招募'}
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
  if(op==='listing'){
    const listing=space.listing
    content=`<label>主题分类<select name="topic">${Object.entries(accountState.discoveryTopics).map(([key,label])=>
      `<option value="${key}" ${key===(listing?.topic||'other')?'selected':''}>${esc(label)}</option>`).join('')}</select></label>
      <label>招募介绍<textarea name="description" maxlength="160" rows="4" placeholder="介绍这里聊什么、欢迎哪些成员">${esc(listing?.description||'')}</textarea></label>
      <label class="listingPublish"><input type="checkbox" name="published" ${listing?.published?'checked':''}> 在发现大厅公开招募</label>
      <small>公开后，访客可以看到域的名称、介绍和成员总数。已登录的用户可以加入，并阅读他们有权进入的频道历史。取消勾选可撤下招募。</small>`
  }
  if(op==='channel')content=field('category','分类','常用频道',20)+field('label','频道名称','',32)
  if(op==='accept')content=field('invite','服务器邀请链接或邀请码',invitation(),512)+'<small>加入后，服务器成员可以看到你的账号和昵称。</small>'
  if(op==='invite')content=`<p>持有链接的账号可以加入服务器，进入有权限访问的频道后可查看该频道的全部历史消息和附件。</p>
    <input id="share" readonly value="${esc(location.origin+location.pathname+'#space='+space.invite)}">
    <button type="button" onclick="copySpace(this)">复制链接</button>
    ${space.role==='owner'?'<button type="button" onclick="rotateInvite()">重置邀请</button>':''}
    <p class="muted">${['localhost','127.0.0.1','[::1]'].includes(location.hostname)?'当前链接仅适用于本机。':''}重置后旧链接失效，已加入的成员不受影响。</p>`
  if(op==='people'){
    content=space.people.map(p=>`<div class="line member manageRow">${avatar(p.nick,p.color,p.photo)}<div class="contactName">${esc(p.nick)}<br><small>@${esc(p.login)} · ${ranks[p.role]}</small>${badgeTags(space,space.badges?.filter(b=>b.members.includes(p.id)).map(b=>b.id))}</div>
      ${space.role==='owner'&&p.role!=='owner'?`<button type="button" onclick="act({op:'role',space:'${space.id}',target:'${p.id}',role:'${p.role==='admin'?'member':'admin'}'})">${p.role==='member'?'设为管理员':'设为成员'}</button>`:''}
      ${p.id!==me.id&&p.role!=='owner'&&(space.role==='owner'||space.role==='admin'&&p.role==='member')?`<button type="button" onclick="manageMember('kick','${p.id}')">移出</button><button type="button" onclick="manageMember('ban','${p.id}')">封禁</button>`:''}</div>`).join('')
    if(space.bans?.length)content+=`<details class="banList"><summary>已封禁 ${space.bans.length}</summary>${space.bans.map(p=>
      `<div class="line member manageRow">${avatar(p.nick,p.color)}<div class="contactName">${esc(p.nick)}<br><small>@${esc(p.login)} · ${new Date(p.created).toLocaleDateString('zh-CN')}</small></div>
      ${p.removable?`<button type="button" onclick="act({op:'unban',space:'${space.id}',target:'${p.id}'})">解除封禁</button>`:'<small>由服主封禁</small>'}</div>`).join('')}</details>`
    if(space.role!=='owner')content+='<button type="button" onclick="manageMember(\'depart\')">退出服务器</button>'
  }
  $('#panel').innerHTML=`<form id="editor">${content}<p id="editorError" role="alert"></p>${['invite','people'].includes(op)?'':'<button class="primary">'+(['profile','listing'].includes(op)?'保存':titles[op])+'</button>'}</form>`
  let photo
  const form=$('#editor')
  if(op==='invite')shareButton($('#share'),form.querySelector('button'))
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
    if(['invite','people'].includes(op)||form.querySelector('.primary')?.disabled)return
    form.stopCountdown?.()
    const data=Object.fromEntries(new FormData(e.target))
    if(op==='profile'){data.color=Number(data.color);data.photo=photo}
    if(op==='listing'){
      data.published=form.elements.published.checked
      data.viewer=me.id
      return act({...data,op:'spaceListing',space:space.id})
    }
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
