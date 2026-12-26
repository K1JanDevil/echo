// Browser and phone features: install, screen wake, touch talk button, system notifications, sharing, updates
const inDesktop=!!window.echoDesktop
const touchScreen=matchMedia('(any-pointer:coarse)').matches
const isIos=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1
const isInstalled=()=>matchMedia('(display-mode:standalone)').matches||navigator.standalone===true

// Screen wake: a phone that locks itself suspends the page and drops the call
let wakeLock=null,wakePending=false
async function keepAwake(){
  const wanted=()=>!!current?.key&&!document.hidden
  if(!navigator.wakeLock||inDesktop||wakePending)return
  if(!wanted()){
    wakeLock?.release().catch(()=>{})
    wakeLock=null
    return
  }
  if(wakeLock&&!wakeLock.released)return
  wakePending=true
  try{wakeLock=await navigator.wakeLock.request('screen')}catch{/* Refused on low battery */}
  finally{wakePending=false}
  if(!wanted())keepAwake()
}
document.addEventListener('visibilitychange',keepAwake)

// Push to talk by touch. One button is kept and moved into every new room view,
// because drawing the room again must not end a press that is still held down.
const talkHint=()=>touchScreen?'按住下方按钮':'按住 '+prefs.pttKey
let touchTalking=false
const talkButton=document.createElement('button')
talkButton.id='talkButton'
talkButton.type='button'
talkButton.onpointerdown=event=>{
  if(event.button||!canStartTalk(current))return
  event.preventDefault()
  touchTalking=true
  current.holding=true
  syncMic(current)
}
talkButton.oncontextmenu=event=>event.preventDefault()
// Only ends a press that began on the button: a mouse click must not cut off someone holding the key
function endTouchTalk(){
  if(!touchTalking)return
  touchTalking=false
  releaseTalk()
}
for(const type of ['touchend','touchcancel'])talkButton.addEventListener(type,endTouchTalk)
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,endTouchTalk)
function placeTalkButton(s){
  if(!touchScreen||!sound.ptt||!s.track||s.muted||s.deaf||s.silenced)return talkButton.remove()
  talkButton.textContent=s.holding?'正在发言，松开结束':'按住说话'
  talkButton.classList.toggle('on',!!s.holding)
  const controls=main.querySelector('.controls')
  if(controls.previousElementSibling!==talkButton)controls.before(talkButton)
}

// System notifications while the page is in the background; the desktop app has its own
const canNotify=!inDesktop&&'Notification' in window&&'serviceWorker' in navigator&&isSecureContext
async function systemNotify(body,tag='message'){
  if(!canNotify||!prefs.system||!document.hidden||Notification.permission!=='granted')return
  try{
    const worker=await navigator.serviceWorker.ready
    await worker.showNotification('Echo',{body,tag,renotify:true,icon:'/icons/icon-192.png',requireInteraction:tag==='call'})
  }catch{}
}
async function clearSystemNotice(tag){
  if(!canNotify||Notification.permission!=='granted')return
  try{
    const worker=await navigator.serviceWorker.ready
    for(const shown of await worker.getNotifications({tag}))shown.close()
  }catch{}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)clearSystemNotice('message')})
async function askNotify(box,status){
  if(!box.checked)return
  const answer=Notification.permission==='default'?await Notification.requestPermission():Notification.permission
  if(answer==='granted')return
  box.checked=false
  status.textContent='浏览器未允许通知，请在网站权限中开启后重试。'
}

// Calls while Echo is closed: the browser's push service wakes the service worker.
// Chosen per account on this device, so another person logging in here is not switched on too.
const canPush=canNotify&&'PushManager' in window
let pushAccount=''
try{pushAccount=localStorage.getItem('echo.push')||''}catch{}
function rememberPush(account){
  pushAccount=account
  try{localStorage.setItem('echo.push',account)}catch{}
}
async function pushRequest(action,extra){
  const response=await post('/account',{op:'push',viewer:accountState.me?.id,action,...extra},{signal:AbortSignal.timeout(20000)})
  if(!response.ok)throw Error(await response.text()||'推送设置失败')
  return response.json()
}
async function subscribePush(){
  const {pushManager}=await navigator.serviceWorker.ready
  const {key}=await pushRequest('key')
  const wanted=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  let subscription=await pushManager.getSubscription()
  const used=new Uint8Array(subscription?.options.applicationServerKey||0)
  if(subscription&&String(used)!==String(wanted)){
    await subscription.unsubscribe()
    subscription=null
  }
  try{subscription??=await pushManager.subscribe({userVisibleOnly:true,applicationServerKey:wanted})}
  catch{throw Error('无法连接浏览器的推送服务，此设备暂时不能接收推送')}
  await pushRequest('on',{subscription,quiet:prefs.quiet,dm:prefs.dm})
}
// Push addresses change now and then, so every visit hands in the current one
let pushSynced=''
async function syncPush(){
  const id=accountState.me?.id
  if(!id){pushSynced='';return}
  if(!canPush||pushAccount!==id||pushSynced===id||Notification.permission!=='granted')return
  pushSynced=id
  try{await subscribePush()}catch{pushSynced=''}
}
async function togglePush(box,status){
  const wanted=box.checked,id=accountState.me?.id
  if(box.busy)return
  box.busy=box.disabled=true
  try{
    if(wanted){
      await askNotify(box,status)
      if(!box.checked)return
      status.textContent='正在开启…'
      await subscribePush()
      rememberPush(id)
      status.textContent='已开启，建议点「测试推送」确认能收到。'
    }else{
      await pushRequest('off')
      rememberPush('')
      status.textContent='已关闭推送。'
      navigator.serviceWorker.ready.then(worker=>worker.pushManager.getSubscription()).then(old=>old?.unsubscribe()).catch(()=>{})
    }
  }catch(error){box.checked=!wanted;status.textContent=error.message}
  finally{
    box.busy=box.disabled=false
    if(box.isConnected)$('#testPush').hidden=!box.checked
  }
}
async function testPush(button,status){
  button.disabled=true
  try{
    const {sent}=await pushRequest('test')
    status.textContent=sent?'已发出，几秒内应弹出通知。没有弹出说明系统或网络拦截了推送。':'推送服务没有接受，请关闭后重新开启。'
  }catch(error){status.textContent=error.message}
  finally{button.disabled=false}
}

// Invitations through the phone's own share sheet
function shareButton(input,after){
  if(!navigator.share||inDesktop)return
  const button=document.createElement('button')
  button.type='button'
  button.className='shareInvite'
  button.textContent='分享…'
  button.onclick=()=>navigator.share({title:'Echo 语音邀请',url:input.value}).catch(()=>{})
  after.after(button)
}

// Install
let installPrompt=null
const installButton=$('#installApp')
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault()
  installPrompt=event
  installButton.hidden=inDesktop
})
window.addEventListener('appinstalled',()=>{installPrompt=null;installButton.hidden=true})
installButton.onclick=async()=>{
  const prompt=installPrompt
  installPrompt=null
  installButton.hidden=true
  await prompt?.prompt()
}

// A page left open keeps running the old version after the server is updated.
// The page carries the version it was built from; a visit that already got the new one shows nothing.
const build=document.documentElement.dataset.build
let newest=build
async function checkUpdate(){
  if(!build)return
  try{
    const response=await fetch('/',{cache:'no-store',signal:AbortSignal.timeout(10000)})
    const found=(await response.text()).match(/data-build="([\w-]+)"/)?.[1]
    if(!found||found===newest)return
    newest=found
    $('#updateBar').hidden=found===build
  }catch{}
}
if('serviceWorker' in navigator&&isSecureContext){
  const worker=navigator.serviceWorker
  let checked=Date.now()
  worker.addEventListener('controllerchange',checkUpdate)
  worker.register('/sw.js').then(registration=>{
    const check=()=>{
      if(document.hidden||Date.now()-checked<600000)return
      checked=Date.now()
      registration.update().catch(()=>{})
      checkUpdate()
    }
    setInterval(check,600000)
    document.addEventListener('visibilitychange',check)
  }).catch(()=>{})
}
$('#updateBar button').onclick=()=>{
  // Browsers ask through beforeunload below; the desktop app has to ask here
  if(inDesktop&&current?.key&&!confirm('刷新会挂断当前通话，继续吗？'))return
  location.reload()
}
$('#updateBar .later').onclick=()=>{$('#updateBar').hidden=true}

// Closing the tab or pressing Back by accident would hang up
window.addEventListener('beforeunload',event=>{if(current?.key&&!inDesktop)event.preventDefault()})
const offlineNotice='网络已断开，恢复后会自动重连'
window.addEventListener('offline',()=>{if(current?.key)notice(current,offlineNotice)})
window.addEventListener('online',()=>{if(current?.key&&$('#notice')?.textContent===offlineNotice)notice(current,'')})
