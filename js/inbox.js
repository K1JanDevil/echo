function inboxButton(){
  if(!accountState.me)return ''
  return '<button type="button" class="inboxLink" title="未读收件箱" onclick="openInbox()">'+icon('inbox')+'<b>未读</b></button>'
}

function openInbox(){
  const viewer=accountState.me?.id
  if(!viewer||$('#unreadInbox')?.open)return
  releaseTalk()
  const box=document.createElement('dialog')
  box.id='unreadInbox'
  box.setAttribute('aria-labelledby','inboxTitle')
  box.innerHTML=`<div class="line"><h3 id="inboxTitle">未读收件箱</h3><button class="push" type="button" data-action="close">关闭</button></div>
    <div class="line inboxFilters" role="group" aria-label="筛选未读会话">
      <button type="button" data-filter="all" aria-pressed="true">全部</button>
      <button type="button" data-filter="mentions" aria-pressed="false">@我</button>
      <button type="button" data-filter="channel" aria-pressed="false">频道</button>
      <button type="button" data-filter="dm" aria-pressed="false">私信</button>
    </div>
    <div class="line inboxToolbar">
      <button type="button" class="readAllAction" data-action="readAll" disabled>一键全部已读</button>
      <button type="button" class="push" data-action="refresh">刷新</button>
    </div>
    <div class="inboxItems" aria-label="未读会话"></div>
    <p class="inboxStatus" role="status">正在读取未读会话…</p>`
  const list=box.querySelector('.inboxItems'),status=box.querySelector('.inboxStatus')
  const bulk=box.querySelector('[data-action=readAll]')
  let items=[],filter='all',request,busy=false,rendered,loadError
  const active=()=>box.open&&accountState.me?.id===viewer

  function draw(){
    const matches=items.filter(item=>filter==='all'||filter==='mentions'&&item.mentions>0||filter===item.kind)
    bulk.disabled=busy||!matches.length
    const rows=matches.map(item=>{
      const label=esc(item.label)
      const joined=item.kind==='channel'&&current?.channel===item.id&&current.key
      const action=item.kind==='dm'?'打开私信':joined?'打开聊天':'进入频道'
      return `<div class="inboxItem" data-row="${item.kind}:${esc(item.id)}">
        <div class="inboxName"><b>${label}</b><small>${esc(item.detail)}</small></div>
        <span class="inboxUnread"><b>${item.unread} 条未读</b>${item.mentions?`<small>${item.mentions} 条提及我</small>`:''}</span>
        <div class="line inboxActions">
          <button type="button" data-action="open" aria-label="${action} · ${label}">${action}</button>
          <button type="button" data-action="read" aria-label="全部标为已读 · ${label}">全部标为已读</button>
        </div>
      </div>`
    }).join('')
    const html=rows||`<p class="muted">${filter==='all'?'没有未读会话':'此分类没有未读会话'}</p>`
    if(rendered===html)return
    const focused=document.activeElement
    const row=focused?.closest('[data-row]')?.dataset.row
    const action=focused?.dataset.action
    list.innerHTML=html
    rendered=html
    if(row&&action){
      const next=list.querySelector(`[data-row="${CSS.escape(row)}"] [data-action="${CSS.escape(action)}"]`)
        ||box.querySelector('[aria-pressed=true]')
      next.focus({preventScroll:true})
    }
  }

  async function readCurrentFilter(){
    if(busy||bulk.disabled)return
    busy=bulk.disabled=true
    const filters=box.querySelectorAll('[data-filter]')
    for(const button of filters)button.disabled=true
    request?.abort()
    request=null
    status.textContent='正在标为已读…'
    const ticket=toastTimer
    try{
      const response=await post('/account',{op:'inboxReadAll',viewer,filter},{signal:AbortSignal.timeout(10000)})
      if(!response.ok)throw Error(await response.text()||'无法全部标为已读')
      const result=await response.json()
      if(accountState.me?.id!==viewer)return
      applyChannelReadStates(result.cleared.filter(item=>item.kind==='channel'))
      applyPrivateReadStates(result.cleared.filter(item=>item.kind==='dm'))
      for(const item of result.cleared)dismissReadToast(item.kind+':'+item.id,ticket)
      if(active()){
        items=result.items
        const count=result.cleared.length
        status.textContent=count?`已将 ${count} 个会话标为已读`:'当前筛选已没有未读会话'
      }
    }catch(error){
      if(active())status.textContent=error.message
    }finally{
      busy=false
      if(active()){
        for(const button of filters)button.disabled=false
        draw()
        box.querySelector('[aria-pressed=true]').focus({preventScroll:true})
        refresh()
      }
    }
  }

  async function refresh(manual=false){
    if(request||busy||!active())return
    const controller=new AbortController()
    request=controller
    if(manual)status.textContent='正在读取未读会话…'
    try{
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])
      const response=await post('/account',{op:'unreadInbox',viewer},{signal})
      if(!response.ok)throw Error(await response.text()||'无法读取未读会话')
      const data=await response.json()
      if(!active()||request!==controller||busy)return
      items=data.items
      draw()
      if(manual||status.textContent===loadError)status.textContent=''
    }catch(error){
      if(active()&&manual&&request===controller){
        status.textContent=loadError=error.message
      }
    }finally{
      if(request===controller)request=null
    }
  }

  async function actOnItem(item,action,button){
    if(busy)return
    busy=button.disabled=true
    bulk.disabled=true
    request?.abort()
    request=null
    try{
      if(action==='read'){
        if(item.kind==='dm')await readAllPrivate(item.id)
        else await readAllChannel(item.id,item.space)
        if(!active())return
        items=items.filter(entry=>entry!==item)
        draw()
        status.textContent='已全部标为已读'
      }else if(item.kind==='dm'){
        if(!contacts.some(contact=>contact.id===item.id&&contact.status==='friend')){
          const result=await socialRequest()
          if(!active())return
          updateContacts(result)
        }
        if(!contacts.some(contact=>contact.id===item.id&&contact.status==='friend'))throw Error('该私信已不可用')
        box.close()
        openConversation(item.id)
      }else{
        if(current&&!current.key)throw Error('正在进入频道，请稍候')
        let space=accountState.spaces.find(value=>value.id===item.space)
        if(!space?.channels.some(channel=>channel.id===item.id)){
          await accountAction({op:'state'})
          if(!active())return
          space=accountState.spaces.find(value=>value.id===item.space)
        }
        if(!space?.channels.some(channel=>channel.id===item.id))throw Error('该频道已不可用')
        box.close()
        selected=space.id
        if(current?.channel===item.id)chat()
        else enterChannel(item.id)
      }
    }catch(error){
      if(active())status.textContent=error.message
    }finally{
      busy=button.disabled=false
      if(active()){
        draw()
        if(action==='read')refresh()
      }
    }
  }

  box.onclick=event=>{
    const button=event.target.closest('button')
    if(!button)return
    const {action,filter:mode}=button.dataset
    if(action==='close')return box.close()
    if(action==='refresh')return refresh(true)
    if(action==='readAll')return readCurrentFilter()
    if(mode){
      filter=mode
      for(const tab of box.querySelectorAll('[data-filter]'))tab.setAttribute('aria-pressed',String(tab===button))
      draw()
      return
    }
    const row=button.closest('[data-row]')?.dataset.row
    const item=items.find(entry=>entry.kind+':'+entry.id===row)
    if(item)actOnItem(item,action,button)
  }
  const timer=setInterval(()=>{if(!document.hidden)refresh()},5000)
  showChildDialog(box,()=>{
    clearInterval(timer)
    request?.abort()
  })
  refresh(true)
}
