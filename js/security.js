// Login notices belong to the current browser session, not to local storage.
let loginAlert=null
function securityButton(){
  return accountState.me?'<button class="securityLink" onclick="openSecurity()">账号安全<span '+(loginAlert?'':'hidden')+'> · 新登录</span></button>':''
}
function loginNotice(alert){
  const fresh=alert&&alert.device!==loginAlert?.device
  const changed=alert?.device!==loginAlert?.device
  loginAlert=alert||null
  for(const badge of document.querySelectorAll('.securityLink span'))badge.hidden=!alert
  if(changed&&dlg.open)$('#securityPanel')?.refreshDevices?.()
  if(!fresh)return
  const toast=$('#alertToast')
  toast.textContent='账号有新登录，请在「账号安全」中确认'
  toast.hidden=false
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>{toast.hidden=true},6000)
  if(!prefs.quiet)window.echoDesktop?.notify()
}
function signedOut(){
  if(!accountState.me)return
  revision++
  clearCallBox()
  if(current)leave(current,'',true)
  for(const box of document.querySelectorAll('dialog[open]'))box.close()
  accountState={me:null,spaces:[]}
  selected=conversation=''
  contacts=[]
  myPresence=loginAlert=null
  chatDrafts.clear()
  $('#alertToast').hidden=true
  $('#panel').replaceChildren()
  lobby('此设备已退出账号，请重新登录')
}
function openSecurity(){
  const viewer=accountState.me?.id
  if(!viewer)return
  releaseTalk()
  dlg.querySelector('h3').textContent='账号安全'
  $('#panel').innerHTML=`<div id="securityPanel">
    <small>@${esc(accountState.me.login)}</small>
    <div class="loginWarning" hidden><b>其他设备登录了你的账号</b><p></p><button data-action="ack">我知道了</button></div>
    <div class="line"><b>登录设备</b><button data-action="list" class="push">刷新</button></div>
    <div class="devices">正在读取登录记录…</div>
    <small>同一浏览器的多个标签页共用一次登录。网络地址已隐藏部分数字。</small>
    <button data-action="others" hidden>退出其他所有设备</button>
    <details><summary>修改密码</summary><form>
      <input type="hidden" autocomplete="username" value="${esc(accountState.me.login)}">
      <label>当前密码<input type="password" name="currentPass" required minlength="8" maxlength="128" autocomplete="current-password"></label>
      <label>新密码 · 8 至 128 个字符<input type="password" name="newPass" required minlength="8" maxlength="128" autocomplete="new-password"></label>
      <label>确认新密码<input type="password" name="again" required minlength="8" maxlength="128" autocomplete="new-password"></label>
      <small>修改成功后，其他设备将退出账号并断开语音。</small>
      <button class="primary">保存新密码</button>
    </form></details>
    <p role="status"></p>
  </div>`
  const panel=$('#securityPanel'),form=panel.querySelector('form'),status=panel.querySelector('[role=status]')
  const active=()=>panel.isConnected&&dlg.open&&viewer===accountState.me?.id
  const time=ms=>new Date(ms).toLocaleString('zh-CN',{hour12:false})
  let busy=false,sequence=0
  function draw({devices,alert}){
    loginNotice(alert)
    const warning=panel.querySelector('.loginWarning')
    warning.hidden=!alert
    if(alert){
      warning.querySelector('p').textContent=alert.label+' · '+alert.network+' · '+time(alert.created)+'。若非本人操作，请修改密码。'
      warning.querySelector('button').dataset.device=alert.device
    }
    panel.querySelector('.devices').innerHTML=devices.map(d=>`<div class="deviceRow">
      <div><b>${esc(d.label)}</b> ${d.current?'<small>当前设备</small>':'<button data-action="revoke" data-device="'+esc(d.device)+'">退出</button>'}</div>
      <small>${esc(d.network)} · 登录于 ${time(d.created)}</small>
      <small>最近活动 ${time(d.seen)}</small></div>`).join('')
    panel.querySelector('[data-action=others]').hidden=devices.length<2
  }
  async function request(action,fields={},background=false){
    if(busy||!active())return
    const ticket=++sequence
    busy=!background
    if(!background)status.textContent=''
    for(const el of panel.querySelectorAll(background?'button[data-action]':'button,input'))el.disabled=true
    try{
      const res=await post('/account',{op:'security',viewer,action,...fields},{signal:AbortSignal.timeout(15000)})
      if(!active()||ticket!==sequence)return
      if(res.status===401)return signedOut()
      if(!res.ok){
        const retry=res.headers.get('Retry-After')
        throw Error((await res.text()||'操作失败')+(retry?'，请在 '+retry+' 秒后重试':''))
      }
      const data=await res.json()
      if(!active()||ticket!==sequence)return
      draw(data)
      if(action==='password'){
        form.reset()
        panel.querySelector('details').open=false
        status.textContent='密码已修改，其他设备已退出'
      }else if(action==='others'||action==='revoke')status.textContent='已退出所选设备'
    }catch(error){if(active()&&ticket===sequence)status.textContent=error.message}
    finally{
      if(ticket===sequence){
        busy=false
        for(const el of panel.querySelectorAll('button,input'))el.disabled=false
      }
    }
  }
  panel.refreshDevices=()=>request('list',{},true)
  panel.onclick=e=>{
    const button=e.target.closest('[data-action]')
    if(!button)return
    const {action,device}=button.dataset
    if(action==='others'&&!confirm('退出其他所有设备并断开它们的语音连接？'))return
    if(action==='revoke'&&!confirm('退出这台设备并断开它的语音连接？'))return
    request(action,{device})
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const {currentPass,newPass,again}=Object.fromEntries(new FormData(form))
    if(newPass!==again)return status.textContent='两次输入的新密码不一致'
    if(currentPass===newPass)return status.textContent='请使用不同的新密码'
    request('password',{currentPass,newPass})
  }
  dlg.showModal()
  dlg.addEventListener('close',()=>form.reset(),{once:true})
  request('list')
}
