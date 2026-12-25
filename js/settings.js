// App preferences, notification sounds, the settings dialog and theme
const defaults={quiet:false,ring:true,dm:true,channel:true,tone:true,volume:45,pttKey:'V',reduce:false,system:false}
let prefs={...defaults}
try{
  const saved=JSON.parse(localStorage.getItem('echo.preferences'))
  for(const key in defaults)if(typeof saved?.[key]===typeof defaults[key])prefs[key]=saved[key]
}catch{}
if(!/^[A-Z0-9]$/.test(prefs.pttKey))prefs.pttKey='V'
prefs.volume=Math.min(100,Math.max(0,prefs.volume))
document.body.classList.toggle('reduce',prefs.reduce)
const keyCode=()=> (/\d/.test(prefs.pttKey)?'Digit':'Key')+prefs.pttKey
let toastTimer,lastTone=0,lastNote=0
function playTone(volume,notes){
  if(!volume||ringtone?.state!=='running')return
  for(const [i,hz] of notes.entries()){
    const wave=ringtone.createOscillator(),gain=ringtone.createGain()
    const start=ringtone.currentTime+i*.18
    wave.frequency.value=hz
    gain.gain.setValueAtTime(0,start)
    gain.gain.linearRampToValueAtTime(volume*.0012,start+.015)
    gain.gain.exponentialRampToValueAtTime(.0001,start+.17)
    wave.connect(gain).connect(ringtone.destination)
    wave.start(start);wave.stop(start+.18)
  }
}
const channelNotificationLabels={
  default:'跟随全局设置',all:'所有新消息',mentions:'仅提及我',muted:'静音'
}
function notifyChannel(id,mentioned,background=false,channel=activeSpace()?.channels.find(c=>c.id===id)){
  const mode=channel?.notification||'default'
  if(mode==='muted'||(!mentioned&&(mode==='mentions'||background&&mode==='default')))return
  notifyChat('channel',channel?.label,mentioned,true,id)
}
function showAlertToast(text,{conversation='',duration=3500}={}){
  const toast=$('#alertToast')
  toast.textContent=text
  toast.dataset.conversation=conversation
  toast.hidden=false
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>{toast.hidden=true},duration)
}
function dismissReadToast(conversation,ticket){
  const toast=$('#alertToast')
  if(ticket===toastTimer&&toast.dataset.conversation===conversation)toast.hidden=true
}
function notifyChat(kind,sender,mentioned=false,fixed=false,id,missed=false){
  if(prefs.quiet||!prefs[kind]||callBox.open)return
  let text=kind==='dm'?(sender?sender+' 发来私信':'收到新的好友私信'):fixed?'频道有新消息':'房间有新消息'
  if(missed)text='未接来电 · '+sender
  if(mentioned)text='有人在频道中提到了你'
  if(fixed&&sender)text+=' · '+sender
  showAlertToast(text,{conversation:id?kind+':'+id:''})
  systemNotify(text)
  if(prefs.tone&&Date.now()-lastTone>1800){
    playTone(prefs.volume,[760])
    lastTone=Date.now()
  }
  if(window.echoDesktop&&Date.now()-lastNote>1800){
    window.echoDesktop.notify()
    lastNote=Date.now()
  }
}
function channelNotificationButton(channel){
  const mode=channel.notification||'default'
  const name=esc(channel.label+'通知设置 · '+channelNotificationLabels[mode])
  return `<button type="button" class="channelNotify" title="${name}" aria-label="${name}"
    onclick="editChannelNotification('${channel.id}')">${icon(mode==='muted'?'bellOff':'bell')}<span>${mode==='muted'?'已静音':'通知'}</span></button>`
}
async function readAllChannel(id,spaceId){
  const viewer=accountState.me?.id
  const ticket=toastTimer
  const response=await post('/account',{op:'channelReadAll',viewer,channel:id},{signal:AbortSignal.timeout(10000)})
  if(!response.ok)throw Error(await response.text()||'无法标为已读')
  const updated=await response.json()
  if(accountState.me?.id!==viewer)return
  applyChannelReadStates([{...updated,id,space:spaceId}])
  dismissReadToast('channel:'+id,ticket)
}
function applyChannelReadStates(states){
  if(!states.length)return
  const viewer=accountState.me?.id,spaceId=activeSpace()?.id
  const isCurrent=(state,saved)=>saved.readVersion===undefined||state.readVersion>saved.readVersion||
    state.readVersion===saved.readVersion&&state.through>=saved.through
  let refreshRoom=false
  rosterRequest++
  for(const {id,space,kind,...updated} of states){
    const saved=accountState.spaces.find(item=>item.id===space)?.channels.find(item=>item.id===id)
    if(saved&&isCurrent(updated,saved))Object.assign(saved,updated)
    if(current?.channel===id&&current.key&&isCurrent(updated,current)){
      Object.assign(current,updated)
      updateUnread(current)
      current.firstUnread=current.log.find(message=>message.mid>current.through&&!message.removed&&message.author!==viewer)?.mid??null
      refreshRoom=true
    }
  }
  if(refreshRoom)render()
  else if(states.some(state=>state.space===spaceId))filterChannels()
  if(states.some(state=>state.space===spaceId))refreshRoster()
}
function editChannelNotification(id){
  const viewer=accountState.me?.id,space=activeSpace()
  const channel=space?.channels.find(c=>c.id===id)
  if(!viewer||!channel)return
  releaseTalk()
  const box=document.createElement('dialog')
  box.id='notifyEditor'
  box.setAttribute('aria-label','频道通知')
  const canRead=space.role!=='member'||channel.access==='open'||channel.access==='password'&&current?.channel===id&&current.key
  box.innerHTML=`<h3>${esc(channel.label)}</h3>
    ${canRead?'<button class="readAllAction" type="button">全部标为已读</button>':''}<form>
    <label>消息通知<select name="mode">${Object.entries(channelNotificationLabels)
      .map(([mode,label])=>`<option value="${mode}">${label}</option>`).join('')}</select></label>
    <p class="muted">全局关闭频道通知或开启勿扰时，此频道也会静音。未读数仍会更新。</p>
    <button type="submit" class="primary">保存</button> <button type="button" class="cancel">取消</button>
    <p role="status"></p></form>`
  const form=box.querySelector('form'),status=form.querySelector('[role=status]')
  const save=form.querySelector('.primary')
  const readAll=box.querySelector('.readAllAction')
  form.elements.mode.value=channel.notification||'default'
  form.querySelector('.cancel').onclick=()=>box.close()
  if(readAll)readAll.onclick=async()=>{
    if(box.busy)return
    box.busy=readAll.disabled=true
    status.textContent=''
    try{
      await readAllChannel(id,space.id)
      status.textContent='已全部标为已读'
    }catch(error){status.textContent=error.message}
    finally{box.busy=readAll.disabled=false}
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    if(box.busy)return
    box.busy=save.disabled=true
    status.textContent=''
    try{
      const response=await post('/account',{op:'channelNotification',viewer,channel:id,mode:form.elements.mode.value},{
        signal:AbortSignal.timeout(10000)
      })
      if(!response.ok)throw Error(await response.text()||'保存失败')
      const {mode}=await response.json()
      if(accountState.me?.id!==viewer)return
      const saved=space.channels.find(c=>c.id===id)
      if(saved)saved.notification=mode
      if(space===activeSpace()){
        rosterRequest++
        filterChannels()
      }
      box.close()
    }catch(error){status.textContent=error.message}
    finally{box.busy=save.disabled=false}
  }
  showChildDialog(box)
  box.addEventListener('close',()=>{
    document.querySelector(`.channelRow:has([data-channel="${id}"]) .channelNotify`)?.focus({preventScroll:true})
  },{once:true})
}
function showSettings(){
  releaseTalk()
  const native=window.echoDesktop
  const codeOptions=key=>[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(k=>'<option '+(k===key?'selected':'')+'>'+k+'</option>').join('')
  const toggle=(k,title)=>`<label>${title}<input type="checkbox" name="${k}" ${prefs[k]?'checked':''}></label>`
  const keyFields=['麦克风','收听','悬浮窗','按住发言']
  dlg.querySelector('h3').textContent='应用设置'
  $('#panel').innerHTML=`<form id="preferences">
    <div class="prefTabs">${['通用','通知','快捷键'].map((name,i)=>`<button type="button" aria-pressed="${!i}">${name}</button>`).join('')}</div>
    <div class="prefPane">
      <label>外观<select name="appearance"><option value="auto">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
      ${toggle('reduce','减少动画')}
      <p class="muted">设置保存在当前设备的浏览器或桌面客户端中。</p>
      ${isIos&&!isInstalled()?'<p class="muted">安装到主屏幕：在 Safari 中点分享按钮，选「添加到主屏幕」。</p>':''}
      <button type="button" id="goAudio">语音设置与麦克风测试 ›</button>
    </div>
    <div class="prefPane" hidden>
      ${toggle('quiet','勿扰模式')}
      <small>关闭消息横幅、来电铃声和托盘提醒，保留未读数与接听界面。</small>
      ${toggle('dm','好友私信提醒')}${toggle('channel','频道消息提醒')}
      ${toggle('tone','消息提示音')}${toggle('ring','好友来电铃声')}
      <div ${canNotify?'':'hidden'}>${toggle('system','后台时显示系统通知')}</div>
      ${canPush&&accountState.me?`<label>关闭 Echo 后也接收来电和私信<input type="checkbox" id="pushCalls" ${pushAccount===accountState.me.id?'checked':''}></label>
      <small>立即生效。会保持登录 30 天，仅在自己的设备上开启。关闭「好友私信提醒」时只接收来电。</small>`:''}
      ${isIos&&!isInstalled()?'<p class="muted">iPhone 需先把 Echo 添加到主屏幕，再从主屏幕打开，才能接收来电推送。</p>':''}
      <label>提示音量<input name="volume" type="range" value="${prefs.volume}" min="0" max="100"><output id="prefVolume"></output></label>
      <button type="button" id="tryTone">试听提示音</button>
      <button type="button" id="testPush" ${canPush&&accountState.me&&pushAccount===accountState.me.id?'':'hidden'}>测试推送</button>
    </div>
    <div class="prefPane" hidden>
      <label>前台按住发言<select name="pttKey">${codeOptions(prefs.pttKey)}</select></label>
      <small>在语音设置启用按键说话并开麦后生效。输入文字时不会触发。</small>
      ${native?`<h4>Windows 全局快捷键</h4>${keyFields.map((title,i)=>`<label>${title}<span>Ctrl + Alt + <select aria-label="${title}" class="binding">${codeOptions(native.keys[i])}</select></span></label>`).join('')}<small>托盘菜单可关闭全局快捷键。关闭主窗口后通话仍会继续。</small>`:'<p class="muted">Windows 桌面版还支持后台全局快捷键。</p>'}
    </div>
    <div id="prefStatus" role="status"></div>
    <div class="line"><button type="button" id="resetPrefs">恢复默认</button><button class="primary push">保存设置</button></div>
  </form>`
  const form=$('#preferences'),f=form.elements
  const status=$('#prefStatus'),tabs=form.querySelectorAll('.prefTabs button')
  function tab(n){
    tabs.forEach((btn,i)=>btn.setAttribute('aria-pressed',i===n))
    form.querySelectorAll('.prefPane').forEach((pane,i)=>pane.hidden=i!==n)
  }
  tabs.forEach((btn,i)=>btn.onclick=()=>tab(i))
  f.appearance.value=theme.value
  f.volume.oninput=()=>$('#prefVolume').value=f.volume.value+'%'
  f.volume.oninput()
  $('#tryTone').onclick=async()=>{
    enableRingtone()
    if(ringtone?.state==='suspended')await ringtone.resume()
    playTone(Number(f.volume.value),[520,660])
  }
  f.system.onchange=()=>askNotify(f.system,status)
  const pushBox=$('#pushCalls')
  if(pushBox){
    pushBox.onchange=()=>togglePush(pushBox,status)
    $('#testPush').onclick=event=>testPush(event.target,status)
  }
  $('#goAudio').onclick=()=>audioSettings()
  const bindings=[...form.querySelectorAll('.binding')]
  $('#resetPrefs').onclick=()=>{
    for(const [k,v] of Object.entries(defaults)){
      if(typeof v==='boolean')f[k].checked=v
      else f[k].value=v
    }
    f.appearance.value='auto'
    bindings.forEach((el,i)=>el.value='MDOV'[i])
    f.volume.oninput()
    status.textContent='点击保存后恢复默认设置'
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(form.dataset.busy)return
    const keys=bindings.map(el=>el.value).join('')
    if(new Set(keys).size!==keys.length){
      tab(2);status.textContent='全局快捷键不能重复，请选择不同的按键。';return
    }
    const next={...defaults}
    for(const [k,v] of Object.entries(defaults))next[k]=typeof v==='boolean'?f[k].checked:typeof v==='number'?Number(f[k].value):f[k].value
    const appearance=f.appearance.value
    form.dataset.busy='1'
    try{
      if(native&&keys!==native.keys)await native.save(keys)
      const pushChanged=prefs.quiet!==next.quiet||prefs.dm!==next.dm
      prefs=next
      if(pushChanged){pushSynced='';syncPush()}
      saveTheme(appearance)
      document.body.classList.toggle('reduce',prefs.reduce)
      if(prefs.quiet)$('#alertToast').hidden=true
      if(current?.key)render()
      localStorage.setItem('echo.preferences',JSON.stringify(next))
      if(form.isConnected)dlg.close()
    }catch(err){status.textContent=err.message;tab(native?2:0)}
    finally{delete form.dataset.busy}
  }
  dlg.showModal()
}

const theme={value:'auto'},systemDark=matchMedia('(prefers-color-scheme: dark)')
function applyTheme(){
  const dark=theme.value==='dark'||(theme.value==='auto'&&systemDark.matches)
  document.body.classList.toggle('dark',dark)
  // Installed app: the phone's status bar takes this colour
  $('meta[name=theme-color]')?.setAttribute('content',dark?'#0c0e12':'#eceef6')
}
try{
  const saved=localStorage.getItem('echo.theme')
  if(['auto','light','dark'].includes(saved))theme.value=saved
}catch{}
function saveTheme(value){
  theme.value=value
  applyTheme()
  try{localStorage.setItem('echo.theme',value)}catch{}
}
systemDark.addEventListener('change',applyTheme)
applyTheme()
