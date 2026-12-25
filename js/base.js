// Shared helpers, icons, page state and the request helper
const $=s=>document.querySelector(s),dlg=$('dialog'),main=$('main')
const paths={friends:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 14 0v1M16 3.5a4 4 0 0 1 0 7M18 14.5a6 6 0 0 1 4 5.5v1',inbox:'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',shield:'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM9 12l2 2 4-4',disk:'M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0',gear:'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',panels:'M3 4h18v16H3zM9 4v16',focus:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',screen:'M3 4h18v13H3zM12 17v4M7 21h10M9 10l3-3 3 3M12 7v7',settings:'M3 6h5m4 0h9M3 18h9m4 0h5M3 12h11m4 0h3M8 4h4v4H8zM12 16h4v4h-4zM14 10h4v4h-4z',logo:'M3 10v4M8 6v12M13 2v20M18 7v10M23 10v4',sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0M12 18v4',mute:'M3 3l18 18M9 5a3 3 0 0 1 6 0v6M9 10v2a3 3 0 0 0 4 3M5 11a7 7 0 0 0 11 6M12 18v4',ear:'M3 17v-5a9 9 0 0 1 18 0v5M3 14h4v7H5q-2 0-2-2zM21 14h-4v7h2q2 0 2-2z',chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',leave:'M2 14q10-11 20 0l-3 4-4-3v-3H9v3l-4 3z',menu:'M3 6h18M3 12h18M3 18h18',add:'M12 5v14M5 12h14',cross:'M5 5l14 14M5 19L19 5',bell:'M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8M10 21a2.3 2.3 0 0 0 4 0',bellOff:'M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8M10 21a2.3 2.3 0 0 0 4 0M3 3l18 18'}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
const art=`<svg viewBox="520 -90 340 350" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="690" cy="85" r="52" opacity=".42"/><circle cx="690" cy="85" r="86" opacity=".3"/><circle cx="690" cy="85" r="124" opacity=".2"/><circle cx="690" cy="85" r="168" opacity=".13"/><circle cx="690" cy="85" r="218" opacity=".08"/><circle cx="690" cy="85" r="274" opacity=".05"/></g><circle cx="690" cy="85" r="26" fill="currentColor"/><g stroke="#fff" stroke-width="3.2" stroke-linecap="round"><path d="M680 79v12M690 72v26M700 79v12"/></g></svg>`
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const colors=['c9dcff 355b9b','ffdbbf 9a552f','dbd3ff 6654a7','bde8dd 236f65','ffd4df a04964','f5e4b6 84622a']
const avatar=(name,i,photo)=>photo?`<div class="avatar"><img alt="" src="${esc(photo)}"></div>`:`<div class="avatar" style="--bg:#${colors[i%6].replace(' ',';--fg:#')}">${esc([...name][0])}</div>`
const button=(key,title,action,cls='')=>`<button class="${cls}" aria-label="${title}" title="${title}" onclick="${action}">${icon(key)}</button>`
// Writes a part of the page only when its content changed, so untouched parts keep
// their focus, scroll position and running video
function patch(el,html){
  if(el.drawn===html)return false
  el.innerHTML=el.drawn=html
  return true
}
async function post(path,data,options={}){
  try{
    return await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),...options})
  }catch(error){
    if(error.name==='AbortError')throw error
    // The browser's own messages are English and most callers show them to the user
    throw Error(error.name==='TimeoutError'?'请求超时，请稍后重试':'无法连接到 Echo，请检查网络',{cause:error})
  }
}
// Repeats a background refresh; the server answers 204 while nothing has changed
const polled=new Map()
async function poll(data,options){
  const key=JSON.stringify(data),saved=polled.get(data.op)
  const known=saved?.key===key?saved:null
  const response=await post('/account',known?{...data,known:known.version}:data,options)
  if(response.status===204&&known)return new Response(known.text)
  const version=response.headers.get('X-Echo-Version')
  if(response.ok&&version)polled.set(data.op,{key,version,text:await response.clone().text()})
  return response
}
// One page keeps a request open and the server answers it when something changed. This also works in
// the background, where browsers slow timers down to one a minute and an incoming call would be missed.
// Other open pages and failed connections refresh on a timer.
const followed={live:false,busy:false,retry:0,claim:!document.hidden}
function followChanges(){
  const viewer=accountState.me?.id,space=activeSpace()?.id
  if(followed.busy){
    if(viewer!==followed.viewer||space!==followed.space)followed.stop.abort()
    return
  }
  if(!viewer||Date.now()<followed.retry)return
  const stop=new AbortController()
  Object.assign(followed,{busy:true,viewer,space,stop})
  const run=()=>follow(viewer,space,stop)
  const done=()=>{if(followed.stop===stop)followed.busy=false}
  if(!navigator.locks)return run().finally(done)
  // Browsers allow six connections per site, so open pages take turns: the one just brought to the
  // front takes over, the others queue until it closes
  const options=followed.claim?{steal:true}:{signal:stop.signal}
  followed.claim=false
  navigator.locks.request('echo-follow',options,run).catch(()=>stop.abort()).finally(done)
}
async function follow(viewer,space,stop){
  const {signal}=stop
  let known
  try{
    while(!signal.aborted){
      const limit=setTimeout(()=>stop.abort(),30000)
      const response=await post('/account',{op:'wait',viewer,space,known},{signal}).finally(()=>clearTimeout(limit))
      if(!response.ok)throw Error()
      if(response.status===200)known=(await response.json()).version
      if(signal.aborted)break
      followed.live=true
      await Promise.all([refreshRoster(),refreshFriends(true)])
    }
  }catch{
    if(!signal.aborted)followed.retry=Date.now()+5000
  }finally{if(followed.stop===stop)followed.live=false}
}
setInterval(followChanges,1000)
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||followed.live)return
  followed.claim=true
  followed.retry=0
  followed.stop?.abort()
  setTimeout(followChanges,50)
})
window.addEventListener('online',()=>{followed.retry=0;followChanges()})
let current=null, mode=0
matchMedia('(max-width:800px)').addEventListener('change',event=>{
  if(!event.matches&&mode===0)main.classList.remove('open')
})
const locked=document.documentElement.hasAttribute('data-locked')
