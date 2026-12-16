// Account state, sign-in and the home page entry point
let accountState={me:null,spaces:[]}, selected='', waiting=false
const ranks={owner:'服主',admin:'管理员',member:'成员'}
const activeSpace=()=>accountState.spaces.find(v=>v.id===selected)||accountState.spaces[0]
const invitation=()=>location.hash.match(/^#space=([\w-]{24})$/)?.[1]||''
async function accountAction(data){
  const res=await post('/account',data,{signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw Error((await res.text())||'请求过于频繁，请稍后重试')
  const next=await res.json()
  if(next.me?.id!==accountState.me?.id){
    clearCallBox()
    contacts=[]
    chatDrafts.clear()
    myPresence=null
    conversation=''
    revision++
  }
  const available=new Set(next.spaces.flatMap(space=>space.channels.map(c=>'channel:'+c.id)))
  for(const key of chatDrafts.keys())if(key.startsWith('channel:')&&!available.has(key))chatDrafts.delete(key)
  accountState=next
  selected=next.selected||activeSpace()?.id||''
  if(next.me)refreshFriends(true)
}
function accountEntry(){
  const link=invitation()
  const me=accountState.me
  const target=$('.lobby')
  if(!target)return
  target.querySelector('.entry')?.remove()
  target.insertAdjacentHTML('beforeend',`<div class="entry">
    <span>${link?'收到服务器邀请':me?esc(me.nick):'保存你的频道和好友小队'}</span>
    ${me?'<button type="button" onclick="dashboard()">我的服务器</button>':'<button type="button" onclick="editor(\'login\')">登录</button><button type="button" onclick="editor(\'register\')">注册</button>'}
  </div>`)
}
async function home(){
  lobby()
  try{await accountAction({op:'state'})}catch{return}
  if(current||dlg.open)return
  if(accountState.me&&inviteId(location.hash))accountEntry()
  else if(accountState.me){
    dashboard()
    if(invitation())editor('accept')
  }
}
