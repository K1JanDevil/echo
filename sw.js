// Makes Echo installable and lets the shell open without a network.
// Network first: online visits always get the current files; the cache is only a fallback.
// Calls, chat and uploads are POST requests and never pass through here.
const CACHE_PREFIX='echo-shell-'
const CACHE=CACHE_PREFIX+'v37'
const SHELL=['/','/css/style.css',...['account','security','channels','community','dashboard','discovery','friends','calls','base','settings','session','peers','screen','voice','mic','audio-settings','levels','room','chat','storage','inbox','web','main'].map(name=>'/js/'+name+'.js'),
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

self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const [open]=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    return open?open.focus():self.clients.openWindow('/')
  })())
})
