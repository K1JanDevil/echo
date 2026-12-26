(()=>{
  if(window!==top)return
  const host=window.chrome.webview
  let previous='',pushing=false
  let saving
  window.echoDesktop={
    keys:'MDOV',
    links:true,
    notify:()=>host.postMessage('newMessage'),
    save(keys){
      return new Promise((resolve,reject)=>{
        if(saving)return reject(Error('正在保存快捷键'))
        saving={resolve,reject}
        saving.timeout=setTimeout(()=>{saving=null;reject(Error('未收到桌面端响应，请重新打开设置。'))},5000)
        host.postMessage('saveKeys:'+keys)
      })
    }
  }
  function status(){
    if(typeof current==='undefined')return
    const s=current?.key?current:null
    const armed=!!(s?.track&&!s.deaf&&!s.muted&&sound.ptt)
    const label=!s?'未加入语音':s.deaf?'已关闭收听':s.muted?'已静音':
      sound.ptt?(s.holding?'正在发言':'按键待命'):sound.gate?(s.activeVoice?'正在发言':'语音激活'):'麦克风开启'
    const speakers=s?[...document.querySelectorAll('.person.talk .nickname')].map(node=>node.textContent).join('、'):''
    const ringing=!prefs.quiet&&pendingCall?.incoming?pendingCall.id:''
    const state=JSON.stringify({armed,joined:!!s,label,room:s?.title||'Echo',speakers,sharing:!!s?.screen,ringing})
    if(previous!==state){previous=state;host.postMessage(state)}
  }
  host.addEventListener('message',async event=>{
    const msg=event.data
    if(msg.startsWith('bindings:')||msg.startsWith('saved:')||msg.startsWith('error:')){
      const text=msg.slice(msg.indexOf(':')+1)
      if(!msg.startsWith('error:'))window.echoDesktop.keys=text
      if(saving&&!msg.startsWith('bindings:')){
        clearTimeout(saving.timeout)
        if(msg.startsWith('error:'))saving.reject(Error(text))
        else saving.resolve()
        saving=null
      }
      return
    }
    const s=current
    if(!s?.key)return
    switch(event.data){
      case 'mic':
        if(!s.track&&document.hidden)return
        await mic()
        break
      case 'deaf':setDeaf(!s.deaf);break
      case 'down':
        if(canStartTalk(s,true)){
          pushing=true
          s.holding=true
          syncMic(s)
        }
        break
      case 'up':
        if(pushing)releaseTalk()
        pushing=false
        break
      case 'stop':if(s.screen)stopSharing(s);break
    }
    status()
  })
  window.addEventListener('DOMContentLoaded',()=>{
    const heading=document.querySelector('header span')
    if(heading)heading.textContent='Echo　/　桌面版'
    host.postMessage('bindings')
    function refresh(){
      status()
      setTimeout(refresh,current?.key?250:1000)
    }
    refresh()
  })
})()
