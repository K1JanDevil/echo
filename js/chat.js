// Attachments, message tools and the composer
function sizeLabel(n){
  if(n>=1073741824)return (n/1073741824).toFixed(2)+' GB'
  if(n>=1048576)return (n/1048576).toFixed(1)+' MB'
  return n<1024?n+' B':(n/1024).toFixed(1)+' KB'
}
// Turns web addresses in a message into links; everything else stays plain text
function linkify(text){
  let html='',from=0
  for(const match of text.matchAll(/https?:\/\/[^\s<>"'`，。！？；：、（）《》【】“”‘’]+/gi)){
    let link=match[0].replace(/[.,!?;:]+$/,'')
    if(link.endsWith(')')&&!link.includes('('))link=link.slice(0,-1)
    if(!URL.canParse(link))continue
    html+=esc(text.slice(from,match.index))+`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" onclick="return openLink(this)">${esc(link)}</a>`
    from=match.index+link.length
  }
  return html+esc(text.slice(from))
}
function openLink(link){
  // Desktop builds before 0.15.3 cannot hand links to the browser
  if(!window.echoDesktop||window.echoDesktop.links)return true
  navigator.clipboard.writeText(link.href).then(()=>showAlertToast('链接已复制，请在浏览器里打开'),()=>showAlertToast('请手动复制链接：'+link.href))
  return false
}

// Small previews of chat pictures, kept for this page only. An empty entry is a picture that could not be read.
const thumbs=new Map(),thumbQueue=[]
let thumbsLoading=0,thumbEpoch=0
const thumbWatcher=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting&&target.isConnected)continue
    thumbWatcher.unobserve(target)
    if(isIntersecting)thumbQueue.push(target)
  }
  loadThumbs()
})
function watchThumbs(area){
  for(const box of area.querySelectorAll('.thumb:empty'))if(!thumbs.has(box.dataset.thumb))thumbWatcher.observe(box)
}
function loadThumbs(){
  while(thumbsLoading<2&&thumbQueue.length){
    const box=thumbQueue.pop(),id=box.dataset.thumb
    // Large pictures wait for a click during a call, so they never compete with voices
    if(!box.isConnected||thumbs.has(id)||navigator.connection?.saveData||current?.key&&Number(box.dataset.size)>2097152)continue
    thumbsLoading++
    makeThumb(id,box.dataset.mime,thumbEpoch).finally(()=>{thumbsLoading--;loadThumbs()})
  }
}
async function makeThumb(id,mime,epoch){
  const store=url=>{
    if(epoch!==thumbEpoch||thumbs.get(id)!=='')return url&&URL.revokeObjectURL(url)
    thumbs.set(id,url)
    if(thumbs.size>60)dropThumb(thumbs.keys().next().value)
    for(const box of document.querySelectorAll('.thumb:empty'))if(box.dataset.thumb===id)box.innerHTML=thumbImage(id)
  }
  thumbs.set(id,'')
  let source
  try{
    const blob=await readAttachment(id,mime,current?.key,AbortSignal.timeout(30000))
    source=URL.createObjectURL(blob)
    const image=new Image()
    await new Promise((done,fail)=>{image.onload=done;image.onerror=fail;image.src=source})
    const {naturalWidth:width,naturalHeight:height}=image
    // A small file can still unpack to an enormous picture
    if(width*height>50000000)return
    const scale=Math.min(1,Math.max(440/width,300/height)),canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.min(1200,Math.round(width*scale)))
    canvas.height=Math.max(1,Math.min(1200,Math.round(height*scale)))
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
    const small=await new Promise(done=>canvas.toBlob(done,'image/webp',.8))
    if(small)store(URL.createObjectURL(small))
  }catch{
    setTimeout(()=>{if(thumbs.get(id)==='')thumbs.delete(id)},30000)
  }finally{if(source)URL.revokeObjectURL(source)}
}
function thumbImage(id){
  const url=thumbs.get(id)
  return url?`<img src="${url}" alt="">`:''
}
function dropThumb(id){
  if(thumbs.get(id))URL.revokeObjectURL(thumbs.get(id))
  thumbs.delete(id)
}
function clearThumbs(){
  thumbEpoch++
  for(const id of [...thumbs.keys()])dropThumb(id)
}
document.addEventListener('fileRemoved',event=>dropThumb(event.detail),true)

function attachmentCard(file){
  if(!file)return ''
  const image=file.mime.startsWith('image/')
  return `<button type="button" class="fileCard${image?' photoCard':''}" data-id="${file.id}" data-name="${esc(file.filename)}" data-mime="${file.mime}" onclick="openFile(this)">
    ${image?`<span class="thumb" data-thumb="${file.id}" data-mime="${file.mime}" data-size="${file.size}">${thumbImage(file.id)}</span>`:'<span class="fileGlyph">⇩</span>'}<span><b>${esc(file.filename)}</b>
    <small>${sizeLabel(file.size)} · ${image?'查看图片':'下载文件'}</small></span></button>`
}
async function openFile(btn){
  const {id,name,mime}=btn.dataset
  const area=btn.closest('#messages,#thread,.contextMessages')
  if(mime.startsWith('image/'))return openPhotoGallery(area,id)
  const label=btn.querySelector('small'),old=label.textContent
  btn.disabled=true
  label.textContent='正在读取…'
  let url
  try{
    const blob=await readAttachment(id,mime,current?.key,AbortSignal.timeout(30000))
    if(!dlg.open||!area?.isConnected||!area.visibleRows?.some(m=>m.file?.id===id)){label.textContent=old;return}
    url=URL.createObjectURL(blob)
    const link=document.createElement('a')
    link.href=url;link.download=name
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    label.textContent=old
  }catch{
    if(url)URL.revokeObjectURL(url)
    label.textContent='附件已过期、无权查看或网络异常'
  }finally{btn.disabled=false}
}
async function readAttachment(id,mime,key,signal){
  const response=await post('/download',{id,key},{signal})
  if(!response.ok)throw Error('附件不可用，请检查权限或网络。')
  return new Blob([await response.arrayBuffer()],{type:mime})
}

function openPhotoGallery(area,id){
  const images=area.visibleRows.map(message=>message.file).filter(file=>file?.mime.startsWith('image/'))
  let index=images.findIndex(file=>file.id===id)
  if(index<0)return
  const key=current?.key
  const viewer=document.createElement('dialog')
  viewer.className='photoViewer'
  viewer.setAttribute('aria-label','图片预览')
  viewer.innerHTML=`<div class="line"><b class="photoName"></b><button type="button" class="push photoClose">关闭</button></div>
    <div class="photoStage"><img hidden draggable="false"></div>
    <p class="photoStatus muted" role="status"></p>
    <div class="line photoTools">
      <button type="button" class="photoPrev" aria-label="上一张图片">‹ 上一张</button>
      <small class="photoCount"></small>
      <button type="button" class="photoNext" aria-label="下一张图片">下一张 ›</button>
      <button type="button" class="photoZoom push" aria-pressed="false" disabled>原始大小</button>
      <a class="saveFile" hidden>保存到本机</a>
    </div>`
  const el=selector=>viewer.querySelector(selector)
  const stage=el('.photoStage'),img=el('img'),status=el('.photoStatus')
  const prev=el('.photoPrev'),next=el('.photoNext'),zoom=el('.photoZoom'),save=el('.saveFile')
  let controller,url

  function clearImage(){
    controller?.abort()
    img.onload=img.onerror=null
    img.hidden=true
    img.removeAttribute('src')
    if(url)URL.revokeObjectURL(url)
    url=null
    save.hidden=true
    save.removeAttribute('href')
    zoom.disabled=true
    stage.classList.remove('photoNative')
    zoom.textContent='原始大小'
    zoom.setAttribute('aria-pressed','false')
  }
  async function show(indexToShow){
    if(indexToShow<0||indexToShow>=images.length)return
    index=indexToShow
    clearImage()
    const file=images[index]
    const request=controller=new AbortController()
    const active=()=>viewer.open&&dlg.open&&area.isConnected&&controller===request
    el('.photoName').textContent=file.filename
    el('.photoCount').textContent=(index+1)+' / '+images.length
    prev.disabled=index===0
    next.disabled=index===images.length-1
    status.textContent='正在读取图片…'
    try{
      const blob=await readAttachment(file.id,file.mime,key,AbortSignal.any([request.signal,AbortSignal.timeout(30000)]))
      if(!active())return
      url=URL.createObjectURL(blob)
      save.href=url
      save.download=file.filename
      save.hidden=false
      img.onload=()=>{
        if(!active())return
        img.hidden=false
        zoom.disabled=false
        status.textContent=img.naturalWidth+' × '+img.naturalHeight+' · '+sizeLabel(file.size)
      }
      img.onerror=()=>{
        if(active())status.textContent='无法显示此图片，可以保存到本机查看。'
      }
      img.alt=file.filename
      img.src=url
    }catch(error){
      if(active())status.textContent=error.name==='TimeoutError'?'读取图片超时。':error.message
    }
  }
  el('.photoClose').onclick=()=>viewer.close()
  prev.onclick=()=>show(index-1)
  next.onclick=()=>show(index+1)
  zoom.onclick=()=>{
    const native=stage.classList.toggle('photoNative')
    zoom.textContent=native?'适应窗口':'原始大小'
    zoom.setAttribute('aria-pressed',String(native))
    if(!native)stage.scrollTo(0,0)
    else stage.focus()
  }
  stage.tabIndex=0
  stage.setAttribute('aria-label','图片区域')
  viewer.addEventListener('keydown',event=>{
    if(stage.classList.contains('photoNative')&&event.target===stage)return
    if(!['ArrowLeft','ArrowRight'].includes(event.key))return
    event.preventDefault()
    show(index+(event.key==='ArrowLeft'?-1:1))
  })
  const remove=event=>{
    if(images[index].id!==event.detail)return
    clearImage()
    status.textContent='此图片的附件已被移除。'
  }
  area.addEventListener('fileRemoved',remove)
  showChildDialog(viewer,()=>{
    clearImage()
    area.removeEventListener('fileRemoved',remove)
  },area.closest('dialog'))
  show(index)
}
function showChildDialog(box,cleanup,parent=dlg){
  const close=()=>box.close()
  if(parent.open)parent.addEventListener('close',close)
  box.onclose=()=>{
    parent.removeEventListener('close',close)
    box.remove()
    cleanup?.()
  }
  document.body.append(box)
  box.showModal()
}
function historyControls(area,tools,target,room){
  let sequence=0,loading=false,failed=false
  const valid=()=>dlg.open&&area.isConnected&&(target?conversation===target:room===current)
  const latest=document.createElement('button')
  latest.type='button'
  latest.className='jumpLatest'
  latest.textContent='↓ 最新'
  latest.hidden=true
  latest.onclick=()=>{
    area.cancelPage()
    area.unreadFailed=area.jumpOnDraw=false
    area.unreadWindow=null
    area.draw()
    area.scrollTop=area.scrollHeight
  }
  tools.querySelector('.line').append(latest)
  area.hasNewerUnread=()=>!!area.unreadWindow&&(area.unreadWindow.hasNewer||
    area.unreadWindow.messages.at(-1)?.mid<area.items?.at(-1)?.mid)
  const updateJump=()=>{
    latest.hidden=!!area.pinsOnly||!!tools.querySelector('.searchChat').value.trim()||
      !area.unreadWindow&&!area.unreadFailed&&area.scrollHeight-area.scrollTop-area.clientHeight<80
  }
  area.addEventListener('scroll',updateJump)
  if(!target)dlg.addEventListener('close',()=>{
    if(room!==current||dlg.open||room.log.length<=50)return
    room.log.splice(0,room.log.length-50)
    room.hasMore=true
  },{once:true})
  area.resetPins=()=>{
    sequence++
    failed=loading=false
    area.pinRows=room.log.filter(m=>m.pinned)
    area.morePins=area.pinRows.length<room.pinCount
    if(area.pinsOnly&&area.morePins){
      area.pinRows=[]
      load()
    }
  }
  area.pageHeader=()=>{
    const more=area.pinsOnly?area.morePins:area.unreadWindow?area.unreadWindow.hasMore:target?area.hasMore:room.hasMore
    queueMicrotask(updateJump)
    if(!area.pinsOnly&&area.unreadPending)return '<p class="muted" role="status">正在定位未读消息…</p>'
    if(!area.pinsOnly&&area.unreadFailed)return '<button class="loadHistory" data-unread-retry type="button">未读定位失败，点击重试</button>'
    if(!more)return ''
    const label=loading?'正在加载…':failed?'加载失败，点击重试':area.pinsOnly?'加载更早的置顶消息':'加载更早的消息'
    return '<button class="loadHistory" type="button" '+(loading?'disabled':'')+'>'+label+'</button>'
  }
  async function requestPage(fields,isCurrent){
    if(target)return socialRequest({action:'thread',target,...fields})
    for(let attempt=0;attempt<3;attempt++){
      const changes=room.changes
      const res=await post('/history',{key:room.key,...fields},{signal:AbortSignal.timeout(12000)})
      if(!res.ok)throw Error()
      const page=await res.json()
      if(!isCurrent()||changes===room.changes)return page
    }
    throw Error()
  }
  function showUnread(page){
    area.readVersion=page.readVersion
    area.readBlocked=false
    area.unreadBoundary=page.firstUnread
    area.jumpOnDraw=!!page.firstUnread
    if(page.hasNewer)area.unreadWindow=page
    if(!target&&(page.readVersion>room.readVersion||page.readVersion===room.readVersion&&page.through>=room.through)){
      const changed=room.unread!==page.unread||room.mentions!==page.mentions
      const {through,unread,mentions,firstUnread,readVersion,marked}=page
      Object.assign(room,{through,unread,mentions,firstUnread,readVersion,marked})
      if(changed)render()
    }
    area.draw()
    if(!page.firstUnread&&!area.pinsOnly&&!tools.querySelector('.searchChat').value.trim())area.scrollTop=area.scrollHeight
  }
  area.startUnread=async()=>{
    if(!valid()||area.unreadPending)return
    const active=valid
    area.unreadPending=true
    area.unreadFailed=false
    area.draw()
    try{
      const page=await requestPage({unread:true},active)
      if(!active())return
      area.unreadPending=false
      showUnread(page)
    }catch{
      if(!active())return
      area.unreadPending=false
      area.unreadFailed=true
      area.draw()
    }
  }
  async function load(newer=false){
    if(loading||area.unreadPending&&!area.pinsOnly||!valid())return
    const pinned=!!area.pinsOnly,ticket=++sequence
    const window=pinned?null:area.unreadWindow
    const rows=pinned?area.pinRows:window?window.messages:area.items
    const before=rows[0]?.mid
    const active=()=>ticket===sequence&&valid()&&pinned===!!area.pinsOnly&&(pinned||window===area.unreadWindow)
    loading=true
    failed=false
    area.draw()
    try{
      const page=await requestPage(newer?{after:rows.at(-1)?.mid}:{before,pins:pinned},active)
      if(!active())return
      if(target&&!window&&(page.version!==area.threadVersion||before!==area.items[0]?.mid)){
        await loadThread()
        return
      }
      const height=area.scrollHeight,top=area.scrollTop
      if(pinned){
        area.pinRows.unshift(...page.messages)
        area.morePins=page.hasMore
      }else if(window){
        if(newer){
          window.messages.push(...page.messages)
          window.hasNewer=page.hasNewer
        }else{
          window.messages.unshift(...page.messages)
          window.hasMore=page.hasMore
        }
      }else if(target){
        area.items.unshift(...page.messages)
        area.hasMore=page.hasMore
      }else{
        room.log.unshift(...page.messages)
        room.hasMore=page.hasMore
      }
      loading=false
      area.draw()
      area.scrollTop=newer?top:before?top+area.scrollHeight-height:area.scrollHeight
    }catch{
      if(active())failed=true
    }finally{
      if(ticket===sequence){
        loading=false
        if(active()&&area.querySelector('.loadHistory:disabled'))area.draw()
      }
    }
  }
  area.loadOlder=()=>load()
  area.loadNewer=()=>load(true)
  area.cancelPage=()=>{sequence++;loading=failed=false}
  area.refreshUnreadWindow=async()=>{
    const window=area.unreadWindow,version=area.threadVersion
    if(!target||!window||loading||window.refreshing||window.version===version||version===undefined)return
    const ticket=sequence
    const active=()=>ticket===sequence&&valid()&&area.unreadWindow===window&&area.threadVersion===version
    let after=window.messages[0].mid-1
    const last=window.messages.at(-1).mid,messages=[]
    window.refreshing=true
    try{
      while(after<last){
        const page=await requestPage({after},active)
        if(!active()||page.version!==version||!page.messages.length)return
        messages.push(...page.messages.filter(message=>message.mid<=last))
        after=page.messages.at(-1).mid
      }
      window.messages=messages
      window.version=version
      if(!area.pinsOnly&&!tools.querySelector('.searchChat').value.trim())area.draw()
    }catch{/* A later refresh retries the visible historical page. */}
    finally{window.refreshing=false}
  }
  area.unreadFooter=()=>{
    if(!area.hasNewerUnread())return ''
    const label=loading?'正在加载…':failed?'加载失败，点击重试':'加载更新的消息'
    return `<button type="button" class="loadHistory loadNewer" ${loading?'disabled':''}>${label}</button>`
  }
}
const messageDay=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'})
const messageClock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const messageClockFull=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})

function messageTimestamp(created){
  if(!Number.isSafeInteger(created)||created<=0)return {day:'日期未知',time:''}
  const date=new Date(created)
  if(Number.isNaN(date.getTime()))return {day:'日期未知',time:''}
  const day=messageDay.format(date)
  const full=day+' '+messageClockFull.format(date)
  return {day,time:`<time class="chatTime" datetime="${date.toISOString()}" title="${esc(full)}"
    aria-label="${esc(full)}">${messageClock.format(date)}</time>`}
}

function messageSummary(message){
  if(!message)return '查看原消息'
  if(message.removed)return '消息已撤回'
  const text=message.body||message.text||message.file?.filename||(message.fileRemoved?'附件已移除':'原消息')
  return (message.name?message.name+' · ':'')+text.slice(0,70)
}

function renderChatRows(rows,{target,actor,lookup,actions=false,contextLinks=false,highlight,unreadBoundary}){
  let previousDay
  return rows.map(message=>{
    const {mid,created}=message
    const {day,time}=messageTimestamp(created)
    const separator=day===previousDay?'':`<div class="chatDate"><span>${esc(day)}</span></div>`
    previousDay=day
    const className=target?'bubble'+(message.sender===actor?' own':''):'chatRow'
    const focus=highlight===mid&&mid!==undefined?' focusMessage':''
    let body='<span class="muted">消息已撤回</span>'
    if(!message.removed){
      const quote=message.reply?`<button type="button" class="quote" data-context="${esc(message.reply)}"
        aria-label="查看引用：${esc(messageSummary(lookup(message.reply)))}">${esc(messageSummary(lookup(message.reply)))}</button>`:''
      const more=mid&&actions?`<button class="messageMore" aria-label="消息操作" data-mid="${esc(mid)}">•••</button>`:''
      const votes=Object.values(message.reactions||{})
      const badges=[...new Set(votes)].map(v=>'<span class="vote">'+esc(v)+' '+votes.filter(x=>x===v).length+'</span>').join('')
      const tags=(message.pinned?'<small class="msgTag">置顶</small>':'')+(mentionsMe(message)?'<small class="msgTag">@我</small>':'')
      const attachment=message.fileRemoved?'<div class="muted attachmentRemoved">附件已移除</div>':attachmentCard(message.file)
      const space=!target&&current?.channel&&!current.silenced?activeSpace():null
      const music=space?.music&&space.role!=='member'&&/\.(mp3|wav)$/i.test(message.file?.filename||'')&&!message.fileRemoved
        ?`<button type="button" class="musicAttachment" data-file="${esc(message.file.id)}" onclick="announceMusic(this.dataset.file)">在频道播放</button>`:''
      body=more+tags+quote+(message.call?`<span class="callNote">${message.sender===actor?'对方未接听':'未接来电'}</span>`:linkify(message.body??message.text??''))+(message.edited?' <span class="muted">已编辑</span>':'')+attachment+music+badges
    }
    if(mid&&contextLinks)body+=`<button type="button" class="contextLink" data-context="${esc(mid)}">查看上下文</button>`
    const meta=target?'':`<div class="chatMeta"><b>${esc(message.name)}</b>${time}</div>`
    const unread=unreadBoundary&&mid===unreadBoundary&&!message.removed
      ?'<div class="unreadDivider"><span>以下为未读消息</span></div>':''
    return separator+unread+`<div class="${className}${focus}" data-message-id="${esc(mid??'')}"${focus?' tabindex="-1"':''}>${meta}${body}${target?time:''}</div>`
  }).join('')
}

function openMessageContext(source,button,target,room,actor){
  const box=document.createElement('dialog')
  box.className='contextViewer'
  box.setAttribute('aria-label','消息上下文')
  box.innerHTML='<div class="line"><h3>消息上下文</h3><button class="push" type="button">返回聊天</button></div>'+
    '<div class="contextMessages"></div><p role="status" class="contextStatus"></p>'
  const area=box.querySelector('.contextMessages'),status=box.querySelector('[role=status]')
  const sourceTop=source.scrollTop
  let requested,sequence=0,loading=false

  async function load(mid,center=true){
    requested=mid
    const request=++sequence
    const active=()=>box.open&&source.isConnected&&dlg.open&&request===sequence
    const top=area.scrollTop
    loading=true
    status.textContent='正在读取消息…'
    try{
      let messages
      if(target){
        ({messages}=await socialRequest({action:'context',target,mid:Number(mid)}))
      }else if(room.channel){
        const response=await post('/history',{key:room.key,around:Number(mid)},{signal:AbortSignal.timeout(10000)})
        if(!response.ok)throw Error(await response.text()||'无法读取消息')
        const page=await response.json()
        messages=page.messages
      }else{
        const index=room.log.findIndex(message=>message.mid===mid)
        if(index<0)throw Error('原消息已不在本次通话记录中')
        messages=room.log.slice(Math.max(0,index-20),index+21)
      }
      if(!active())return
      const highlight=messages.find(message=>String(message.mid)===mid)?.mid
      if(highlight===undefined)throw Error('找不到这条消息')
      for(const old of area.visibleRows||[]){
        if(old.file&&messages.some(message=>message.mid===old.mid&&!message.file)){
          area.dispatchEvent(new CustomEvent('fileRemoved',{detail:old.file.id}))
        }
      }
      area.visibleRows=messages
      area.innerHTML=renderChatRows(messages,{target,actor,lookup:id=>messages.find(message=>message.mid===id),highlight})
      watchThumbs(area)
      status.textContent=''
      const focused=area.querySelector('.focusMessage')
      const offset=focused.getBoundingClientRect().top-area.getBoundingClientRect().top+area.scrollTop
      area.scrollTop=center?offset-(area.clientHeight-focused.offsetHeight)/2:top
      if(center)focused.focus({preventScroll:true})
    }catch(error){
      if(!active())return
      area.visibleRows=[]
      area.replaceChildren()
      status.textContent=error.message
    }finally{
      if(request===sequence)loading=false
    }
  }
  const refresh=event=>{
    if(!requested)return
    if(loading||event.detail===null||area.visibleRows?.some(message=>message.mid===event.detail))load(requested,false)
  }
  box.querySelector('button').onclick=()=>box.close()
  area.onclick=event=>{
    const quote=event.target.closest('[data-context]')
    if(quote)load(quote.dataset.context)
  }
  source.addEventListener('historyChange',refresh)
  showChildDialog(box,()=>{
    source.removeEventListener('historyChange',refresh)
    if(!source.isConnected||!dlg.open)return
    source.scrollTop=sourceTop
    if(button.isConnected)button.focus({preventScroll:true})
  })
  load(button.dataset.context)
}

function messageTools(area,form,tools,target,room){
  const actor=target||room.channel?accountState.me?.id:room.id
  const input=form.querySelector('input')
  const search=tools.querySelector('.searchChat')
  const persistent=!!(target||room.channel)
  let results=[],moreResults=false,searching=false,searchError=false,searchTimer,searchRequest=0
  let normalScroll=0
  const queryText=()=>search.value.trim()
  const isSearching=()=>persistent&&!!queryText()
  const searchValid=()=>dlg.open&&area.isConnected&&(target?conversation===target:room===current)
  async function findHistory(older=false){
    const query=queryText()
    if(!query||!searchValid())return
    const request=++searchRequest
    const before=older?results[0]?.mid:undefined
    searching=true
    searchError=false
    area.draw()
    try{
      let page
      if(target)page=await socialRequest({action:'thread',target,before,query})
      else{
        const response=await post('/history',{key:room.key,before,pins:!!area.pinsOnly,query},{
          signal:AbortSignal.timeout(10000)
        })
        if(!response.ok)throw Error('无法搜索消息')
        page=await response.json()
      }
      if(request!==searchRequest||!searchValid())return
      const height=area.scrollHeight,top=area.scrollTop
      results=older?[...page.messages,...results]:page.messages
      moreResults=page.hasMore
      searching=false
      area.draw()
      area.scrollTop=older?Math.max(0,top+area.scrollHeight-height):0
    }catch{
      if(request!==searchRequest||!searchValid())return
      searching=false
      searchError=true
      area.draw()
    }
  }
  function changeQuery(){
    clearTimeout(searchTimer)
    searchRequest++
    results=[]
    moreResults=searchError=false
    searching=isSearching()
    if(searching)searchTimer=setTimeout(findHistory,250)
    area.draw()
    area.scrollTop=queryText()?0:normalScroll
  }
  area.refreshSearch=(mid)=>{
    if(isSearching()&&(mid===undefined||searching||results.some(row=>row.mid===mid)))changeQuery()
  }
  const preview=document.createElement('div')
  preview.className='replyDraft line'
  preview.hidden=true
  preview.innerHTML='<small></small><button type="button" aria-label="取消回复">×</button>'
  form.before(preview)
  const lookup=id=>area.unreadWindow?.messages.find(m=>m.mid===id)||area.items?.find(m=>m.mid===id)||
    area.pinRows?.find(m=>m.mid===id)||results.find(m=>m.mid===id)
  function reply(id){
    form.replyId=id
    preview.hidden=!id
    preview.firstChild.textContent=id?'回复 · '+messageSummary(lookup(id)):''
  }
  preview.lastChild.onclick=()=>reply()
  tools.querySelector('.findChat').onclick=()=>{
    search.hidden=!search.hidden
    if(search.hidden){search.value='';changeQuery()}
    else{normalScroll=area.scrollTop;search.focus()}
  }
  search.oninput=changeQuery
  if(persistent)historyControls(area,tools,target,room)
  let pins
  if(!target&&room.channel){
    const actions=tools.querySelector('.line')
    actions.querySelector('small').insertAdjacentHTML('beforebegin','<button class="mentionPick" type="button">@成员</button><button class="pins" type="button" hidden></button>')
    pins=actions.querySelector('.pins')
    pins.onclick=()=>{
      if(!area.pinsOnly)area.previousTop=area.scrollTop
      area.pinsOnly=!area.pinsOnly
      const jumping=area.jumpOnDraw
      area.resetPins()
      area.refreshSearch()
      area.draw()
      if(area.pinsOnly||!jumping)area.scrollTop=area.pinsOnly?area.scrollHeight:area.previousTop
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
      const count=room.pinCount
      pins.hidden=!count&&!area.pinsOnly
      pins.textContent=area.pinsOnly?'返回全部':'置顶 '+count
      pins.setAttribute('aria-pressed',String(!!area.pinsOnly))
    }
    const timeline=!area.pinsOnly&&!query
    const rows=isSearching()?results:(area.pinsOnly?area.pinRows:area.unreadWindow?.messages||items).filter(m=>
      !query||(!m.removed&&[m.name,m.text,m.body,m.file?.filename].join(' ').toLowerCase().includes(query)))
    area.visibleRows=rows
    let header
    if(isSearching()){
      const label=searching?'正在搜索…':searchError?'搜索失败，点击重试':moreResults?'加载更早的搜索结果':''
      header=label?'<button class="loadHistory" data-search type="button" '+(searching?'disabled':'')+'>'+label+'</button>':''
    }else header=area.pageHeader?.()||''
    let unreadBoundary=timeline?area.unreadBoundary:null
    if(unreadBoundary&&rows.some(message=>message.mid===unreadBoundary&&message.removed)){
      unreadBoundary=rows.find(message=>message.mid>unreadBoundary&&!message.removed&&message.author!==actor)?.mid
    }
    const content=renderChatRows(rows,{target,actor,lookup,actions:persistent||!room.silenced,contextLinks:!!query||area.pinsOnly,unreadBoundary})
    const footer=timeline?area.unreadFooter?.()||'':''
    area.innerHTML=header+(content||(header?'':'<p class="muted">'+(query?'没有匹配的消息':area.pinsOnly?'暂无置顶消息':'还没有消息')+'</p>'))+footer
    watchThumbs(area)
    if(timeline&&area.jumpOnDraw){
      const marker=area.querySelector('.unreadDivider')
      if(marker){
        const offset=marker.getBoundingClientRect().top-area.getBoundingClientRect().top
        area.scrollTop=Math.max(0,area.scrollTop+offset-4)
        area.jumpOnDraw=false
      }
    }
  }
  area.onclick=e=>{
    const context=e.target.closest('[data-context]')
    if(context)return openMessageContext(area,context,target,room,actor)
    if(e.target.closest('[data-unread-retry]'))return area.startUnread()
    if(e.target.closest('.loadNewer'))return area.loadNewer()
    if(e.target.closest('[data-search]'))return findHistory(moreResults)
    if(e.target.closest('.loadHistory'))return area.loadOlder()
    const btn=e.target.closest('.messageMore')
    if(!btn||input.disabled)return
    const m=area.visibleRows.find(v=>String(v.mid)===btn.dataset.mid)
    if(!m)return
    const canRespond=target||!room.silenced
    const box=document.createElement('dialog')
    box.className='messageMenu'
    box.setAttribute('aria-label','消息操作')
    box.innerHTML='<h3>消息操作</h3><p></p><div class="line"></div>'+
      (canRespond?'<button data-op="reply">回复</button>':'')+
      (persistent?'<button data-op="markUnread">标为未读</button>':'')+
      (canRespond&&pins&&['owner','admin'].includes(activeSpace().role)?'<button data-op="pin">'+(m.pinned?'取消置顶':'置顶')+'</button>':'')+
      (canRespond&&actor&&m.author===actor&&!m.call?'<button data-op="edit">编辑</button><button data-op="remove">撤回</button>':'')+
      '<button data-op="cancel">取消</button><small role="alert"></small>'
    box.querySelector('p').textContent=messageSummary(m)
    for(const emoji of canRespond?['👍','❤️','😂','🎉']:[]){
      const b=document.createElement('button')
      b.textContent=emoji
      b.dataset.op='react'
      b.setAttribute('aria-pressed',String(m.reactions?.[actor]===emoji))
      box.querySelector('.line').append(b)
    }
    async function markUnread(){
      if(box.busy||!area.isConnected||!dlg.open)return
      box.busy=area.markingUnread=true
      const control=box.querySelector('[data-op=markUnread]')
      control.disabled=true
      try{
        let status
        if(target){
          status=await socialRequest({action:'markUnread',target,mid:m.mid})
          const contact=contacts.find(person=>person.id===target)
          if(contact){contact.unread=status.unread;updateBadge()}
        }else{
          const res=await post('/unread',{key:room.key,mid:m.mid},{signal:AbortSignal.timeout(10000)})
          if(!res.ok)throw Error(await res.text()||'无法标为未读')
          status=await res.json()
          if(room===current&&status.readVersion>=room.readVersion){
            Object.assign(room,status)
            render()
          }
        }
        if(area.isConnected&&dlg.open){
          dlg.close()
          box.close()
          showAlertToast('已标为未读，下次打开时从这里继续')
        }
      }catch(error){
        box.querySelector('[role=alert]').textContent=error.message
      }finally{
        box.busy=area.markingUnread=false
        control.disabled=false
      }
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
      if(box.busy)return
      if(op==='markUnread')return markUnread()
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
    if(area.unreadWindow){
      area.cancelPage()
      area.unreadWindow=null
      area.draw()
    }
    if(!search.hidden||area.pinsOnly){
      if(area.pinsOnly)area.cancelPage()
      area.pinsOnly=false
      search.hidden=true
      search.value=''
      changeQuery()
    }
    area.scrollTop=area.scrollHeight
  }
}
// Files dropped anywhere on the page go to the open chat, and never replace the page
let dropFiles=null
function fileDrop(event){
  if(!event.dataTransfer?.types.includes('Files')||event.target.matches?.('input[type=file]'))return
  event.preventDefault()
  const ready=dropFiles?.ready()
  event.dataTransfer.dropEffect=ready?'copy':'none'
  dlg.classList.toggle('dropping',!!ready&&event.type==='dragover')
  if(ready&&event.type==='drop')dropFiles.take(event.dataTransfer.files)
}
document.addEventListener('dragover',fileDrop)
document.addEventListener('drop',fileDrop)
document.addEventListener('dragleave',event=>{if(!event.relatedTarget)dlg.classList.remove('dropping')})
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
    <input hidden class="searchChat" type="search" maxlength="120" placeholder="${target||room.channel?'搜索历史消息、发言人或文件名':'搜索房间消息'}" aria-label="搜索消息">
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
  const drop=dropFiles={
    ready:()=>form.isConnected&&dlg.open&&!form.hidden&&!input.disabled&&document.querySelectorAll('dialog[open]').length===1,
    take(files){
      select(files[0])
      if(file&&files.length>1)note.textContent='一次只能发送一个附件，已选择第一个'
    }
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
    if(!form.isConnected||!dlg.open){
      reset()
      observer.disconnect()
      if(dropFiles===drop)dropFiles=null
      dlg.classList.remove('dropping')
    }
  })
  observer.observe($('#panel'),{childList:true})
  observer.observe(dlg,{attributes:true,attributeFilter:['open']})
}
