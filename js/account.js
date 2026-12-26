// Account state, sign-in and the home page entry point
let accountState={me:null,spaces:[]}, selected='', waiting=false
const ranks={owner:'服主',admin:'管理员',member:'成员'}
const activeSpace=()=>accountState.spaces.find(v=>v.id===selected)||accountState.spaces[0]
const invitation=()=>location.hash.match(/^#space=([\w-]{24})$/)?.[1]||''
async function accountAction(data){
  const res=await post('/account',data,{signal:AbortSignal.timeout(15000)})
  if(!res.ok){
    const error=Error((await res.text())||'请求过于频繁，请稍后重试')
    if(res.status===429){
      error.retryAfter=Number(res.headers.get('Retry-After'))
      error.perLogin=res.headers.get('X-Echo-Limit')==='login'
    }
    throw error
  }
  const next=await res.json()
  if(next.me?.id!==accountState.me?.id){
    loginAlert=null
    clearCallBox()
    contacts=[]
    polled.clear()
    chatDrafts.clear()
    clearThumbs()
    myPresence=null
    conversation=''
    revision++
  }
  const available=new Set(next.spaces.flatMap(space=>space.channels.map(c=>'channel:'+c.id)))
  for(const key of chatDrafts.keys())if(key.startsWith('channel:')&&!available.has(key))chatDrafts.delete(key)
  accountState=next
  selected=next.selected||activeSpace()?.id||''
  if(next.me)refreshFriends(true)
  syncPush()
}
function authCountdown(form,error,login){
  const until=Date.now()+error.retryAfter*1000
  const button=form.querySelector('.primary'),field=form.elements.login
  const message=form.querySelector('#editorError')
  const label=button.textContent
  function tick(){
    const left=Math.max(0,Math.ceil((until-Date.now())/1000))
    if(!left||!form.isConnected||!dlg.open){
      clearInterval(timer)
      field.removeEventListener('input',tick)
      button.disabled=false
      button.textContent=label
      if(message.textContent===error.message)message.textContent=''
      return
    }
    button.disabled=!error.perLogin||field.value.trim().toLowerCase()===login.trim().toLowerCase()
    button.textContent=button.disabled?left+' 秒后重试':label
    message.textContent=button.disabled?error.message:''
  }
  const timer=setInterval(tick,500)
  field.addEventListener('input',tick)
  tick()
  return ()=>{clearInterval(timer);field.removeEventListener('input',tick)}
}
function accountEntry(){
  const link=invitation()
  const me=accountState.me
  const target=$('.lobby')
  if(!target)return
  target.querySelector('.entry')?.remove()
  target.insertAdjacentHTML('beforeend',`<div class="entry">
    <span>${link?'收到服务器邀请':me?esc(me.nick):'保存你的频道和好友小队'}</span>
    <button type="button" onclick="discoveryLobby()">发现大厅</button>
    ${me?'<button type="button" onclick="dashboard()">我的服务器</button>':'<button type="button" onclick="editor(\'login\')">登录</button><button type="button" onclick="editor(\'register\')">注册</button>'}
  </div>`)
}
async function home(){
  lobby()
  try{await accountAction({op:'state'})}catch{return}
  if(current||dlg.open)return
  if(main.classList.contains('discovery'))return discoveryLobby()
  if(accountState.me&&inviteId(location.hash))accountEntry()
  else if(accountState.me){
    dashboard('',!invitation())
    if(invitation())editor('accept')
  }
}
