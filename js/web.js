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
const talkButton=document.createElement('button')
talkButton.id='talkButton'
talkButton.type='button'
talkButton.onpointerdown=event=>{
  if(event.button||!canStartTalk(current))return
  event.preventDefault()
  current.holding=true
  syncMic(current)
}
talkButton.oncontextmenu=event=>event.preventDefault()
for(const type of ['touchend','touchcancel'])talkButton.addEventListener(type,releaseTalk)
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,releaseTalk)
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

// A page left open keeps running the old version after the server is updated
if('serviceWorker' in navigator&&isSecureContext){
  const worker=navigator.serviceWorker
  let known=!!worker.controller,checked=Date.now()
  worker.addEventListener('controllerchange',()=>{
    if(known)$('#updateBar').hidden=false
    known=true
  })
  worker.register('/sw.js').then(registration=>{
    const check=()=>{
      if(document.hidden||Date.now()-checked<600000)return
      checked=Date.now()
      registration.update().catch(()=>{})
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

// Closing the tab or pressing Back by accident would hang up
window.addEventListener('beforeunload',event=>{if(current?.key&&!inDesktop)event.preventDefault()})
window.addEventListener('offline',()=>{if(current?.key)notice(current,'网络已断开，恢复后会自动重连')})
