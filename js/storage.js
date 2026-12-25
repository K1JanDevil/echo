function storageButton(){
  return accountState.me?'<button type="button" class="storageLink" title="存储空间" onclick="openStorage()">'+icon('disk')+'<b>存储</b></button>':''
}

function openStorage(){
  const viewer=accountState.me?.id,space=activeSpace()
  if(!viewer)return
  releaseTalk()
  const managed=space&&['owner','admin'].includes(space.role)
  const box=document.createElement('dialog')
  box.className='storagePanel'
  box.setAttribute('aria-label','存储空间')
  box.innerHTML=`<div class="line"><h3>存储空间</h3><button type="button" class="push" data-action="close">关闭</button></div>
    <div class="storageFilters"><label>统计范围<select name="scope">
      ${managed?'<option value="server">'+esc(space.label)+'</option>':''}
      <option value="private">我发送的私信附件</option></select></label>
      <label class="storageChannel" ${managed?'':'hidden'}>频道<select name="channel">
        <option value="">全部频道</option>${managed?space.channels.map(c=>'<option value="'+c.id+'">'+esc(c.label)+'</option>').join(''):''}
      </select></label>
    </div>
    <p class="storageTotals" aria-live="polite"></p>
    <div class="storageFiles"></div>
    <div class="line storagePaging">
      <button type="button" data-action="back" hidden>上一页</button>
      <button type="button" data-action="next" hidden>下一页</button>
      <button type="button" class="push" data-action="refresh">刷新</button>
      <button type="button" data-action="ask" disabled>移除所选</button>
    </div>
    <div class="storageConfirm" hidden>
      <p></p>
      <button type="button" data-action="delete" class="danger">确认移除</button>
      <button type="button" data-action="cancel">取消</button>
    </div>
    <p class="storageStatus" role="status"></p>
    <small class="muted">移除后会释放可供数据库复用的空间，原消息与置顶仍会保留。</small>`
  const scope=box.querySelector('[name=scope]'),channel=box.querySelector('[name=channel]')
  const list=box.querySelector('.storageFiles'),totals=box.querySelector('.storageTotals')
  const confirmation=box.querySelector('.storageConfirm'),status=box.querySelector('.storageStatus')
  const button=action=>box.querySelector('[data-action='+action+']')
  const active=()=>box.open&&accountState.me?.id===viewer
  const selected=()=>[...list.querySelectorAll('input:checked')].map(input=>input.value)
  let cursors=[undefined],page=null,busy=false

  function controls(){
    scope.disabled=channel.disabled=busy
    for(const input of list.querySelectorAll('input'))input.disabled=busy
    button('back').hidden=cursors.length<=1
    button('next').hidden=!page?.hasMore
    for(const action of ['back','next','refresh','delete'])button(action).disabled=busy
    button('ask').disabled=busy||!selected().length
  }

  async function request(fields){
    const shared=scope.value==='server'
    const res=await post('/account',{op:'storage',viewer,space:shared?space.id:undefined,
      channel:shared?channel.value||undefined:undefined,...fields},{signal:AbortSignal.timeout(15000)})
    if(!res.ok)throw Error(await res.text()||'无法读取附件')
    return res.json()
  }

  async function load(nextCursors=cursors,files){
    if(busy||!active())return
    busy=true
    controls()
    confirmation.hidden=true
    status.textContent=files?'正在移除附件…':'正在读取附件…'
    let removed=0
    try{
      if(files){
        removed=(await request({files})).removed
        if(!active())return
        list.replaceChildren()
        page=null
      }
      const result=await request({before:nextCursors.at(-1)})
      if(!active())return
      page=result
      cursors=nextCursors
      totals.textContent=`${result.count} 个附件 · ${sizeLabel(result.bytes)}`
      list.innerHTML=result.attachments.map(file=>`<label class="storageFile">
        <input type="checkbox" value="${esc(file.id)}">
        <span><b>${esc(file.filename)}</b><small>${esc(file.location)} · ${sizeLabel(file.size)}</small></span>
      </label>`).join('')||'<p class="muted">此范围内没有附件</p>'
      status.textContent=removed?'已移除 '+removed+' 个附件':''
    }catch(error){
      if(active())status.textContent=removed?'附件已移除，刷新列表失败。请点击「刷新」。':error.message
    }finally{
      busy=false
      if(active())controls()
    }
  }

  function reset(){
    box.querySelector('.storageChannel').hidden=scope.value!=='server'
    cursors=[undefined]
    page=null
    list.replaceChildren()
    totals.textContent=''
    load()
  }
  scope.onchange=channel.onchange=reset
  list.onchange=()=>{
    confirmation.hidden=true
    controls()
  }
  button('close').onclick=()=>box.close()
  button('refresh').onclick=()=>load([undefined])
  button('back').onclick=()=>load(cursors.slice(0,-1))
  button('next').onclick=()=>load([...cursors,page.attachments.at(-1).mid])
  button('ask').onclick=()=>{
    const count=selected().length
    if(!count)return
    confirmation.querySelector('p').textContent=`移除选中的 ${count} 个附件？会话成员将无法再次下载这些文件。`
    confirmation.hidden=false
    button('cancel').focus()
  }
  button('cancel').onclick=()=>{confirmation.hidden=true;button('ask').focus()}
  button('delete').onclick=()=>load([undefined],selected())
  showChildDialog(box)
  load()
}
