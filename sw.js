// Makes Echo installable and lets the shell open without a network.
// Network first: online visits always get the current files; the cache is only a fallback.
// Calls, chat and uploads are POST requests and never pass through here.
const CACHE_PREFIX='echo-shell-'
const CACHE=CACHE_PREFIX+'v42'
const SHELL=['/','/css/style.css',...['account','security','channels','community','dashboard','discovery','space-tools','friends','calls','base','settings','session','peers','screen','voice','mic','audio-settings','levels','room','chat','storage','inbox','web','main'].map(name=>'/js/'+name+'.js'),
  '/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png','/icons/icon-maskable-512.png','/icons/apple-touch-icon.png']

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()))
})

self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()))
})

self.addEventListener('fetch',event=>{
  const {request}=event
  if(request.method!=='GET')return
  const url=new URL(request.url)
  if(url.origin!==location.origin)return
  const shell=request.mode==='navigate'?'/':url.pathname
  if(!SHELL.includes(shell))return
  event.respondWith((async()=>{
    try{
      const response=await fetch(request)
      if(response.ok){
        const copy=response.clone()
        event.waitUntil(caches.open(CACHE).then(cache=>cache.put(shell,copy)))
      }
      return response
    }catch(error){
      const cached=await caches.match(shell)
      if(cached)return cached
      throw error
    }
  })())
})

// Calls and private messages that arrive while Echo is closed. Every push must show something, or browsers withdraw the permission;
// only a page that is on screen already shows the call itself.
self.addEventListener('push',event=>{
  let data={}
  try{data=event.data.json()}catch{}
  const name=String(data.name||'好友')
  const [title,body]={
    call:[name+' 来电','邀请你语音通话，点按打开 Echo 接听'],
    missed:['未接来电',name+' 呼叫过你'],
    handled:['来电已处理','已在其他设备上接听或拒绝'],
    dm:[name,data.unread>1?`有 ${Number(data.unread)} 条未读私信`:'发来一条私信'],
    test:['Echo','测试成功，此设备能收到通知']
  }[data.kind]||['Echo','有新动态']
  event.waitUntil((async()=>{
    const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const apple=/iPhone|iPad|Macintosh.*Safari/.test(navigator.userAgent)&&!/Chrom/.test(navigator.userAgent)
    if(data.kind!=='test'&&!apple&&pages.some(page=>page.visibilityState==='visible')){
      for(const shown of await self.registration.getNotifications({tag:'call'}))shown.close()
      return
    }
    const call=data.kind==='call',tag=data.kind==='dm'?'message':'call',silent=data.kind==='handled'
    await self.registration.showNotification(title,{body,tag,data:{from:['dm','missed'].includes(data.kind)?data.from:''},renotify:!silent,silent,requireInteraction:call,
      icon:'/icons/icon-192.png',...(call&&{vibrate:[500,300,500,300,500,300,500]})})
  })())
})

self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const [open]=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const from=event.notification.data?.from
    if(!open)return self.clients.openWindow(from?'/#dm='+from:'/')
    if(from)open.postMessage({openDm:from})
    return open.focus()
  })())
})
