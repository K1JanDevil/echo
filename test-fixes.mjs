// Regression coverage for the fixes in this round (backend + protocol).
// Run: node test-fixes.mjs
import {createServer} from './server.mjs'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import http from 'node:http'

const dir=mkdtempSync(join(tmpdir(),'echo-fix-'))
const database=join(dir,'test.sqlite')
const server=createServer([],{database})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const port=server.address().port
const base='http://127.0.0.1:'+port
const post=(path,body,cookie='')=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)})

function client(login){
  let cookie=''
  const api=async(data,expected=200)=>{
    const res=await post('/account',{login,nick:login,pass:'testing-only',...data},cookie)
    const text=await res.text()
    assert.equal(res.status,expected,`${login} ${data.op||''} ${data.action||''}: ${text}`)
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
    if(res.ok)return JSON.parse(text)
  }
  const enter=async body=>{
    const res=await post('/join',body,cookie)
    assert.ok(res.ok,'join '+body.channel+' '+res.status)
    const reader=res.body.getReader(),decoder=new TextDecoder()
    let buffer='',welcome,mark
    const ready=new Promise(r=>{mark=r})
    const events=[]
    ;(async()=>{
      try{
        for(;;){
          const {value,done}=await reader.read()
          if(done)break
          buffer+=decoder.decode(value,{stream:true})
          let i
          while((i=buffer.indexOf('\n'))>=0){
            const line=buffer.slice(0,i);buffer=buffer.slice(i+1)
            if(!line.trim())continue
            const msg=JSON.parse(line)
            if(!welcome){welcome=msg;mark()}
            else events.push(msg)
          }
        }
      }catch{/* listener closed */}
    })()
    await ready
    return {key:welcome.key,id:welcome.id,welcome,events,close:()=>reader.cancel().catch(()=>{})}
  }
  return {
    api,enter,
    upload:(meta,body='测试附件')=>fetch(base+'/upload',{method:'POST',headers:{cookie,'content-type':'application/octet-stream','x-echo-file':encodeURIComponent(JSON.stringify({filename:'测试.txt',text:'',...meta}))},body}),
    download:(id,key)=>post('/download',{id,key},cookie)
  }
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(check,label,timeout=4000){
  const stop=Date.now()+timeout
  while(Date.now()<stop){if(check())return;await sleep(30)}
  assert.fail('timeout: '+label)
}
try{
  const a=client('owner'),b=client('guest')
  const alice=(await a.api({op:'register'})).me.id
  const bob=(await b.api({op:'register'})).me.id
  const ab={op:'friends',viewer:alice,target:bob}
  const ba={op:'friends',viewer:bob,target:alice}

  // 1. withdrawn direct messages must not keep the unread badge
  await a.api({...ab,action:'request',handle:'guest'})
  await b.api({...ba,action:'approve'})
  let sent=await a.api({...ab,action:'send',text:'撤回前的私信'})
  const firstMid=sent.messages.at(-1).mid
  assert.equal((await b.api(ba)).contacts[0].unread,1,'fresh DM is unread')
  await a.api({...ab,action:'change',mid:firstMid,operation:'remove'})
  assert.equal((await b.api(ba)).contacts[0].unread,0,'withdrawn DM cleared from unread')
  sent=await a.api({...ab,action:'send',text:'照常计未读'})
  assert.equal((await b.api(ba)).contacts[0].unread,1,'normal DM still unread')
  await b.api({...ba,action:'read',through:sent.messages.at(-1).mid})
  assert.equal((await b.api(ba)).contacts[0].unread,0,'reading clears unread')
  console.log('PASS: withdrawn DM no longer counts as unread')

  // 2. roster carries people, live profile updates reach the other side
  const created=await a.api({op:'create',label:'测试空间'})
  const spaceId=created.selected
  const space=created.spaces.find(s=>s.id===spaceId)
  const channel=space.channels[0].id
  await b.api({op:'accept',invite:space.invite})
  const sa=await a.enter({channel,name:'owner'})
  const sb=await b.enter({channel,name:'guest'})
  let roster=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.deepEqual(roster.people.map(p=>p.id),[alice,bob],'roster lists members')
  assert.equal((await b.api({op:'roster',space:spaceId,viewer:bob})).people.length,2)

  await a.api({op:'profile',nick:'新名字',color:2,space:spaceId})
  await until(()=>sb.events.some(e=>e.type==='profile'&&e.id===alice&&e.name==='新名字'&&e.color===2),'profile event delivered')
  const updated=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.equal(updated.people.find(p=>p.id===alice).nick,'新名字','roster reflects new nickname')
  const chat=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.ok(chat.people.every(p=>p.nick&&p.login&&p.role),'roster people carry full profile')
  console.log('PASS: roster people + live profile broadcast')

  // 3. silenced list only contains current members; kicked/departed mutes are hidden
  await a.api({op:'silence',space:spaceId,channel,target:bob,silenced:true})
  roster=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.ok(roster.channels.find(c=>c.id===channel).silenced.includes(bob),'muted member listed')
  await b.api({op:'depart',space:spaceId})
  roster=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.ok(!roster.channels.find(c=>c.id===channel).silenced.includes(bob),'departed member no longer listed as silenced')
  assert.deepEqual(roster.people.map(p=>p.id),[alice],'roster people updates after depart')
  await b.api({op:'accept',invite:space.invite})
  roster=await a.api({op:'roster',space:spaceId,viewer:alice})
  assert.ok(!roster.channels.find(c=>c.id===channel).silenced.includes(bob),'rejoined member starts unsilenced')
  console.log('PASS: silenced list follows membership; departed members lose stale silence')
  await sa.close();await sb.close()

  // 4. transient room: 200-message eviction releases the attachment, not just the row
  const room1='r'.repeat(24),room2='s'.repeat(24)
  const t1=await a.enter({room:room1,name:'A',title:'房间一'})
  const t2=await a.enter({room:room2,name:'B',title:'房间二'})
  const upload=async(key,filename,body,text='')=>{
    const res=await fetch(base+'/upload',{method:'POST',headers:{'content-type':'application/octet-stream','x-echo-file':encodeURIComponent(JSON.stringify({key,filename,text}))},body})
    const raw=await res.text()
    let json
    try{json=JSON.parse(raw)}catch{/* error responses are plain text */}
    return {res,json,text:raw}
  }
  const sendChat=(key,extra={})=>post('/event',{type:'chat',key,text:'消息',...extra})
  const f=await upload(t1.key,'note.txt','附件内容')
  assert.equal(f.res.status,200,'upload publishes the attachment message')
  assert.equal(await (await post('/download',{id:f.json.id,key:t1.key})).text(),'附件内容')
  for(let i=0;i<199;i++)assert.equal((await sendChat(t1.key)).status,204)
  assert.equal((await post('/download',{id:f.json.id,key:t1.key})).status,200,'attachment kept while its message is in history')
  assert.equal((await sendChat(t1.key)).status,204)
  assert.equal((await post('/download',{id:f.json.id,key:t1.key})).status,404,'evicted message attachment is released')
  console.log('PASS: transient history eviction forgets attachment bytes')

  // 5. the 64 MB transient budget is shared by all rooms; evicting a file also removes its message consistently
  const g=await upload(t2.key,'keep.txt','房间二的附件')
  assert.equal(g.res.status,200)
  await until(()=>t2.events.some(e=>e.type==='chat'&&e.file?.id===g.json.id),'room two upload chat event')
  const gMid=t2.events.find(e=>e.type==='chat'&&e.file?.id===g.json.id).mid
  const big=Buffer.alloc(5*1024*1024,7)
  const ids=[]
  for(let i=0;i<13;i++){
    const up=await upload(t1.key,'big.txt',big)
    assert.equal(up.res.status,200,'big upload '+i)
    ids.push(up.json.id)
  }
  assert.equal((await post('/download',{id:g.json.id,key:t2.key})).status,404,'oldest upload across rooms is expired')
  assert.equal((await post('/download',{id:ids[0],key:t1.key})).status,404,'the next oldest upload is expired')
  assert.equal((await post('/download',{id:ids[1],key:t1.key})).status,200,'recent uploads stay available')
  assert.equal((await post('/download',{id:ids[12],key:t1.key})).status,200,'newest upload is available')
  await until(()=>t1.events.some(e=>e.type==='chat'&&e.file?.id===ids[0]),'room one upload chat event')
  const expiredMid=t1.events.find(e=>e.type==='chat'&&e.file?.id===ids[0]).mid
  await until(()=>t2.events.some(e=>e.type==='changed'&&e.mid===gMid&&e.removed),'room two file message removed')
  await until(()=>t1.events.some(e=>e.type==='changed'&&e.mid===expiredMid&&e.removed),'room one file message removed')
  console.log('PASS: transient 64 MB budget stays global; evicted files remove their messages')

  // 6. stalled uploads: anonymous ones are refused before a slot; authenticated ones are per uploader
  function rawUpload(headers,partial=true){
    let settle
    const done=new Promise(resolve=>{settle=resolve})
    const req=http.request({host:'127.0.0.1',port,path:'/upload',method:'POST',headers:{'content-type':'application/octet-stream','content-length':100,...headers}},res=>{
        let body='';res.on('data',c=>body+=c);res.on('end',()=>settle({req,status:res.statusCode,body}))
      })
    req.on('error',()=>settle({req,status:-1,body:''}))
    if(partial)req.write('x')
    else req.end()
    return {req,done}
  }
  const anonReq=rawUpload({'x-echo-file':encodeURIComponent(JSON.stringify({filename:'stall.txt',text:''}))})
  const anon=await anonReq.done
  assert.equal(anon.status,401,'anonymous upload rejected before body/slot');anon.req.destroy()
  const t3=await a.enter({room:'t'.repeat(24),name:'A',title:'房间三'})
  const t4=await a.enter({room:'u'.repeat(24),name:'A',title:'房间四'})
  const stalled=Array.from({length:4},()=>rawUpload({'x-echo-file':encodeURIComponent(JSON.stringify({key:t3.key,filename:'stall.txt',text:''}))}).req)
  await sleep(250)
  const fifth=await upload(t3.key,'fifth.txt','第五次上传')
  assert.equal(fifth.res.status,429,'one uploader cannot hold unlimited slots')
  const otherRoom=await upload(t4.key,'other.txt','另一个房间不受影响')
  assert.equal(otherRoom.res.status,200,'other uploader is not blocked by the stalled client')
  for(const req of stalled)req.destroy()
  await sleep(300)
  const retried=await upload(t3.key,'again.txt','重试成功')
  assert.equal(retried.res.status,200,'slot released after the stalled request ends')
  await t3.close();await t4.close();await t1.close();await t2.close();sa.close();sb.close()
  console.log('PASS: stalled upload slots are bounded per uploader and released')
  console.log('ALL FIX REGRESSIONS PASSED')
}finally{
  server.closeAllConnections()
  await new Promise(done=>server.close(done))
  rmSync(dir,{recursive:true,force:true})
}
