// Space-owned tools and opt-in playback of existing channel audio attachments.
async function spaceTools(){
  const space=activeSpace(),viewer=accountState.me?.id
  if(space?.role!=='owner')return
  dlg.querySelector('h3').textContent='插件与机器人'
  $('#panel').innerHTML='<div id="spaceTools" role="status">正在加载…</div>'
  const panel=$('#spaceTools')
  dlg.showModal()
  async function load(data){
    try{
      const res=await post('/account',{op:'spaceTools',space:space.id,viewer,...data},{signal:AbortSignal.timeout(10000)})
      if(!res.ok)throw Error(await res.text())
      const status=await res.json()
      if(!panel.isConnected||!dlg.open)return
      space.music=status.music
      panel.innerHTML=`<form class="toolForm">
        <label><input type="checkbox" name="music" ${status.music?'checked':''}> 频道音乐</label>
        <label><input type="checkbox" name="bots" ${status.enabled?'checked':''}> 机器人接口</label>
        <button class="primary">保存插件</button>
      </form>
      <p class="muted">频道音乐可播放本频道的 MP3 或 WAV 附件。成员自行选择收听。</p>
      <h4>我的机器人</h4>
      ${status.secret?'<label>机器人凭证 · 仅显示一次<input id="botSecret" type="password" readonly></label><button id="copyBot" type="button">复制凭证</button>':''}
      ${status.bots.map(bot=>`<div class="line botRow"><div><b>${esc(bot.label)}</b><small>${bot.scope==='announcement'?'发布公告':'频道禁言'}</small></div>
        <button class="push" data-revoke="${bot.id}">撤销</button></div>`).join('')||'<p class="muted">还没有机器人。</p>'}
      ${status.enabled?`<form class="toolForm botCreate"><label>机器人名称<input name="label" maxlength="24" required></label>
      <label>授权<select name="scope"><option value="announcement">发布公告</option><option value="silence">频道禁言</option></select></label>
      <button class="primary">添加机器人</button></form>`:''}
      ${status.enabled?`<details><summary>接入参数</summary>
        <p>POST /bot · Authorization: Bearer &lt;机器人凭证&gt;</p>
        <p>「频道禁言」填写下方频道和成员的编号。</p>
        <label>频道编号<select>${space.channels.map(channel=>`<option>${esc(channel.label)} · ${channel.id}</option>`).join('')}</select></label>
        <label>普通成员编号<select>${space.people.filter(person=>person.role==='member').map(person=>
          `<option>${esc(person.nick)} · ${person.id}</option>`).join('')}</select></label></details>`:''}
      <p class="muted">机器人运行在你自己的设备上。凭证仅可调用本服务器授予的一项操作。</p><p id="toolsError" role="alert"></p>`
      const forms=panel.querySelectorAll('form')
      forms[0].onsubmit=event=>{
        event.preventDefault()
        const options=event.currentTarget.elements
        apply({action:'config',music:options.music.checked,bots:options.bots.checked})
      }
      if(forms[1])forms[1].onsubmit=event=>{
        event.preventDefault()
        const options=event.currentTarget.elements
        apply({action:'create',label:options.label.value,scope:options.scope.value})
      }
      for(const button of panel.querySelectorAll('[data-revoke]'))button.onclick=()=>{
        if(confirm('撤销此机器人的凭证？'))apply({action:'revoke',bot:button.dataset.revoke})
      }
      if(status.secret){
        const secret=panel.querySelector('#botSecret'),copy=panel.querySelector('#copyBot')
        secret.value=status.secret
        copy.onclick=async()=>{
          try{await navigator.clipboard.writeText(secret.value);copy.textContent='已复制'}
          catch{secret.type='text';secret.select()}
        }
      }
    }catch(error){
      if(panel.isConnected)(panel.querySelector('#toolsError')||panel).textContent=error.message
    }
  }
  let busy=false
  async function apply(data){
    if(busy)return
    busy=true
    try{await load(data)}finally{busy=false}
  }
  await apply({})
}
// The server says how long a track has been playing, because clocks on phones can be minutes off
function timedMusic(track){
  return track&&{...track,began:performance.now()-track.elapsed}
}
async function announceMusic(id){
  const s=current
  if(!s?.channel)return
  try{
    const res=await post('/event',{type:'music',key:s.key,file:id},{signal:AbortSignal.timeout(8000)})
    if(!res.ok)throw Error(await res.text())
  }catch(error){notice(s,error.message)}
}
function stopMusicAudio(s){
  s.musicRequest?.abort()
  s.musicRequest=null
  if(s.musicAudio){
    s.musicAudio.pause()
    s.musicAudio.removeAttribute('src')
    s.musicAudio.load()
    s.musicAudio.remove()
    s.musicAudio=null
  }
  s.musicManual=false
  if(s.musicUrl)URL.revokeObjectURL(s.musicUrl)
  s.musicUrl=null
}
async function playChannelMusic(s){
  stopMusicAudio(s)
  const track=s.music
  if(!s.musicListening||!track||s.deaf)return
  const request=s.musicRequest=new AbortController()
  try{
    const blob=await readAttachment(track.id,track.mime,s.key,AbortSignal.any([request.signal,AbortSignal.timeout(20000)]))
    if(s!==current||s.musicRequest!==request||s.deaf)return
    const audio=s.musicAudio=new Audio()
    audio.volume=.35
    if(sound.output&&audio.setSinkId)await audio.setSinkId(sound.output).catch(()=>{})
    if(s!==current||s.musicRequest!==request||s.deaf)return
    s.musicUrl=URL.createObjectURL(blob)
    const ended=message=>{
      if(s!==current||s.musicRequest!==request)return
      s.musicListening=false
      stopMusicAudio(s)
      render()
      if(message)notice(s,message)
    }
    audio.onended=()=>ended()
    audio.onerror=()=>ended('无法播放该音频文件。')
    audio.src=s.musicUrl
    audio.onloadedmetadata=()=>{
      const elapsed=(performance.now()-track.began)/1000
      if(elapsed>=audio.duration)return ended('这首已经播放完了。')
      if(Number.isFinite(audio.duration))audio.currentTime=elapsed
      audio.play().catch(()=>{
        if(s!==current||s.musicRequest!==request)return
        s.musicManual=true
        audio.controls=true
        render()
        notice(s,'请点击播放器的播放按钮。')
      })
    }
  }catch(error){
    if(s!==current||request.signal.aborted)return
    s.musicListening=false
    render()
    notice(s,error.message)
  }
}
function toggleChannelMusic(){
  const s=current
  if(!s?.music)return
  if(s.deaf)return notice(s,'请先恢复收听')
  s.musicListening=!s.musicListening
  playChannelMusic(s)
  render()
}
function musicPanel(s,space){
  return s.music?`<div class="line musicLine"><b>${esc(s.music.filename)}</b>
    <button class="push" onclick="toggleChannelMusic()">${s.musicListening?'停止收听':'收听音乐'}</button>
    ${space?.music&&space.role!=='member'?'<button onclick="announceMusic(null)">结束播放</button>':''}</div>`:''
}
