// Speaking detection and the call quality panel
async function levels(s){
  if(s!==current||s.measuring)return
  s.measuring=true
  let local=false
  try{
    await Promise.allSettled([...s.peers.values()].map(async p=>{
      const stats=await p.pc.getStats()
      if(s!==current)return
      let speaking=false
      for(const entry of stats.values()){
          if(entry.trackIdentifier&&(entry.trackIdentifier===p.mediaTrack?.id||entry.trackIdentifier===s.screenAudio?.id))continue
        if(entry.type==='transport'){
          const rtt=stats.get(entry.selectedCandidatePairId)?.currentRoundTripTime
          if(Number.isFinite(rtt))p.rtt=Math.round(rtt*1000)
        }
        if(entry.type==='inbound-rtp'&&entry.kind==='audio'){
          const lost=Math.max(0,entry.packetsLost)
          if(entry.packetsReceived+lost>0)p.loss=(100*lost/(entry.packetsReceived+lost)).toFixed(1)
        }
        if(entry.kind==='audio'&&entry.audioLevel>0.016){
          if(entry.type==='inbound-rtp')speaking=true
          if(entry.type==='media-source')local=true
        }
      }
      document.getElementById('member-'+p.user.id)?.classList.toggle('talk',speaking&&!p.user.muted&&!s.deaf)
    }))
    if(s===current&&dlg.open&&$('#netStats'))networkRows(s)
    if(s===current&&dlg.open){updateCallBar(s);readChannel(s)}
    if(s===current)document.getElementById('member-'+s.id)?.classList.toggle('talk',(local||sound.gate)&&transmitting(s))
  }finally{s.measuring=false}
}
function networkRows(s){
  $('#netStats').innerHTML=[...s.peers.values()].map(p=>
    '<div class="quality"><b>'+esc(peerName(s,p.user))+'</b><span>'+(p.rtt==null?'—':p.rtt+' ms')+'</span><span>'+(p.loss==null?'—':p.loss+'%')+'</span></div>'
  ).join('')||'<p>等待其他成员加入…</p>'
}
function networkInfo(){
  dlg.querySelector('h3').textContent='通话质量'
  $('#panel').innerHTML='<div class="quality"><small>成员</small><small>往返延迟</small><small>音频丢包</small></div><div id="netStats"></div><p class="muted">丢包率按本次接收的音频包累计计算。横线表示暂时没有数据。</p>'
  networkRows(current)
  dlg.showModal()
}
