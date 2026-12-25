// One-to-one friend calls: ringing, answering and hanging up
// The tab that dialled or accepted owns the call. Other tabs never auto-join.
const callBox=document.createElement('dialog')
callBox.id='callBox'
callBox.setAttribute('aria-label','好友语音通话')
document.body.append(callBox)
let pendingCall=null,callBusy=false,callTimer,ringTimer,callRevision=0
let ringtone,originalTitle
function enableRingtone(){
  if(!window.AudioContext)return
  ringtone??=new AudioContext()
  if(ringtone.state==='suspended')ringtone.resume().catch(()=>{})
}
document.addEventListener('pointerdown',enableRingtone,{once:true})
function ring(){
  if(!prefs.quiet&&prefs.ring)playTone(prefs.volume,[520,660])
}
function clearCallBox(){
  clearTimeout(callTimer)
  clearInterval(ringTimer)
  callRevision++
  if(pendingCall?.incoming)clearSystemNotice('call')
  pendingCall=null
  if(originalTitle)document.title=originalTitle
  originalTitle=null
  callBox.close()
}
function showCall(call){
  if(pendingCall?.id===call.id)return
  clearCallBox()
  releaseTalk()
  pendingCall=call
  const {incoming,other}=call
  originalTitle=document.title
  document.title=(incoming?'来电 · ':'呼叫中 · ')+other.nick
  callBox.innerHTML=`<div class="caller">${avatar(other.nick,other.color,other.photo)}
    <h3>${esc(other.nick)}</h3><small>@${esc(other.login)}</small>
    <p>${incoming?'邀请你进行语音通话':'等待对方接听…'}</p>
    <small>${current?'接通后会离开当前语音并停止共享。':''}接通时麦克风默认关闭。</small>
    <div class="callActions"><button class="decline" onclick="callAction('end')">${incoming?'拒接':'取消呼叫'}</button>
    ${incoming?'<button class="answer" onclick="callAction(\'answer\')">接听</button>':''}</div></div>`
  callBox.showModal()
  if(incoming&&!prefs.quiet)systemNotify(other.nick+' 邀请你语音通话','call')
  if(incoming){ring();ringTimer=setInterval(ring,3500)}
  callTimer=setTimeout(()=>{if(pendingCall?.id===call.id)callAction('end')},(call.ring||30000)+1000)
}
callBox.oncancel=e=>{e.preventDefault();callAction('end')}
function startDirect(call){
  clearCallBox()
  dlg.close()
  if(current)leave(current,'',true)
  history.replaceState(null,'',location.pathname)
  document.body.classList.add('home')
  main.className=''
  main.innerHTML='<div class="desk"><div id="notice">正在连接好友…</div><button onclick="leave(current)">挂断</button></div>'
  join('',accountState.me.nick,call.other.nick,undefined,undefined,0,call)
}
function updateCall(call){
  if(callBusy||current?.direct)return
  if(pendingCall&&pendingCall.id!==call?.id){
    const incoming=pendingCall.incoming
    clearCallBox()
    const target=dlg.open?$('#socialError'):$('#notice')
    if(target)target.textContent=incoming?'对方已取消或来电已过期':'对方未接听或已拒接'
  }
  if(!call)return
  if(call.accepted){
    if(pendingCall?.id===call.id){
      if(call.incoming)clearCallBox()
      else startDirect(call)
    }
  }else if(call.incoming)showCall(call)
}
async function callAction(action,target){
  if(callBusy)return
  if(action==='dial'&&current?.direct)return socialError(Error('请先结束当前好友通话'))
  if(action==='dial'&&current&&!confirm('对方接听后将离开当前语音并停止共享，继续呼叫吗？'))return
  callBusy=true
  callRevision++
  const viewer=accountState.me?.id
  try{
    const res=await post('/account',{op:'call',viewer,action,target,call:pendingCall?.id},{signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw Error(await res.text()||'无法接通')
    const result=await res.json()
    if(viewer!==accountState.me?.id)return
    if(action==='answer')startDirect(result.call)
    else if(action==='dial')showCall(result.call)
    else clearCallBox()
  }catch(err){
    clearCallBox()
    const target=dlg.open?$('#socialError'):$('#notice')
    if(target)target.textContent=err.message
  }finally{callBusy=false;callRevision++}
}
window.addEventListener('pagehide',()=>{
  if(pendingCall&&!pendingCall.incoming)post('/account',{op:'call',action:'end',viewer:accountState.me.id,call:pendingCall.id},{keepalive:true}).catch(()=>{})
  clearCallBox()
})
