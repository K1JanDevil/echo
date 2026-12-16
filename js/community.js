// Role badges, permissions, the audit log and announcements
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
