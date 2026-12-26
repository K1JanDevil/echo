// Channel drag-and-drop ordering and the live channel roster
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
    const res=await poll({op:'roster',space:space.id,viewer,peopleTag:space.peopleTag},{signal:AbortSignal.timeout(6000)})
    if(!res.ok){
      if(res.status!==403||space!==activeSpace()||seq!==rosterRequest)return
      closeUnauthorizedAudit(null)
      const state=await post('/account',{op:'state'},{signal:AbortSignal.timeout(6000)})
      const next=state.ok?await state.json():null
      if(next?.me?.id!==viewer||space!==activeSpace()||next.spaces.some(v=>v.id===space.id))return
      accountState=next
      if(!current)dashboard('你已不在「'+space.label+'」中')
      return
    }
    const {channels,role,announcement,badges,people=space.people,peopleTag,music}=await res.json()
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
    if(here&&(here.readVersion>current.readVersion||here.readVersion===current.readVersion&&here.through>=current.through)){
      const changed=current.unread!==here.unread||current.mentions!==here.mentions
      current.through=here.through
      current.unread=here.unread
      current.mentions=here.mentions
      current.firstUnread=here.firstUnread
      current.readVersion=here.readVersion
      current.marked=here.marked
      if(changed)render()
    }
    for(const channel of channels){
      if(channel.id===current?.channel)continue
      const previous=space.channels.find(c=>c.id===channel.id)
      if(!previous||previous.unread===undefined)continue
      const mentioned=channel.mentions>previous.mentions
      if(mentioned||channel.unread>previous.unread)notifyChannel(channel.id,mentioned,true,channel)
    }
    const channelsChanged=JSON.stringify(space.channels)!==JSON.stringify(channels)
    const peopleChanged=JSON.stringify(space.people)!==JSON.stringify(people)
    space.peopleTag=peopleTag
    const infoChanged=space.music!==music||JSON.stringify(space.announcement)!==JSON.stringify(announcement)||JSON.stringify(space.badges)!==JSON.stringify(badges)
    if(!channelsChanged&&!peopleChanged&&!infoChanged)return
    const oldLimit=space.channels.find(c=>c.id===current?.channel)?.capacity
    Object.assign(space,{channels,announcement,badges,people,music})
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
        const row=room?.closest('.channelRow')
        let button=room
        if(focused.classList.contains('channelNotify'))button=row?.querySelector('.channelNotify')
        else if(focused.classList.contains('channelSettings'))button=row?.querySelector('.channelSettings')
        button?.focus({preventScroll:true})
      }
      if(scroll)$('aside').scrollTop=scroll
    }
  }catch{/* Keep the last roster until the next refresh. */}
}
setInterval(()=>{if(!followed.live)refreshRoster()},3000)
window.addEventListener('focus',refreshRoster)
