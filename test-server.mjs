import {createServer} from './server.mjs'
import {randomBytes,createHmac} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {loginGuard} from './login-guard.mjs'

test('device isolation, channel revocation and password rotation',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const base='http://127.0.0.1:'+server.address().port
  const post=(cookie,data,path='/account')=>fetch(base+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)})
  const pass='sample-pass',next='new-sample-pass'
  const login=async(op='login',name='sample',password=pass)=>{
    const res=await post('',{op,login:name,nick:name,pass:password})
    assert.equal(res.status,200)
    return {cookie:res.headers.get('set-cookie').split(';')[0],id:(await res.json()).me.id}
  }
  const {cookie:main,id}=await login('register')
  const {cookie:second}=await login()
  const other=await login('register','other')
  const request=(cookie,action,extra={})=>post(cookie,{op:'security',viewer:id,action,...extra})
  const {devices,alert}=await (await request(main,'list')).json()
  assert.equal(devices.length,2)
  assert.equal(devices[0].current,true)
  assert.equal(alert.device,devices[1].device)
  assert.equal(devices[1].network,'本机')
  assert.equal((await request(other.cookie,'list')).status,401)
  assert.equal((await request(other.cookie,'revoke',{viewer:other.id,device:alert.device})).status,409)
  assert.equal((await request(main,'revoke',{device:devices[0].device})).status,409)
  const channel=(await (await post(main,{op:'create',label:'Security'})).json()).spaces[0].channels[0].id
  async function join(cookie){
    const response=await post(cookie,{channel},'/join')
    assert.equal(response.status,200)
    const chunk=await response.body.getReader().read()
    return JSON.parse(new TextDecoder().decode(chunk.value).split('\n')[0]).key
  }
  const key=await join(main),remote=await join(second)
  const chat=key=>post('',{key,type:'chat',text:'check'},'/event')
  assert.equal((await request(main,'revoke',{device:alert.device})).status,200)
  assert.equal((await chat(remote)).status,401)
  assert.equal((await chat(key)).status,204)
  assert.equal((await request(second,'list')).status,401)
  const third=await login()
  await request(main,'others')
  assert.equal((await request(third.cookie,'list')).status,401)
  const fourth=await login(),another=await join(fourth.cookie)
  assert.equal((await request(main,'password',{currentPass:'wrong-password',newPass:next})).status,403)
  assert.equal((await chat(another)).status,204)
  const result=await request(main,'password',{currentPass:pass,newPass:next})
  assert.equal(result.status,200)
  const fresh=result.headers.get('set-cookie').split(';')[0]
  assert.notEqual(main,fresh)
  assert.equal((await request(main,'list')).status,401)
  assert.equal((await request(fourth.cookie,'list')).status,401)
  assert.equal((await chat(another)).status,401)
  assert.equal((await chat(key)).status,204)
  assert.equal((await request(fresh,'list')).status,200)
  assert.equal((await post('',{op:'login',login:'sample',pass})).status,401)
  assert.equal((await login('login','sample',next)).id,id)
  assert.equal((await post(fresh,{op:'logout'})).status,200)
  assert.equal((await chat(key)).status,401)
})

test('pin and history cursors remain stable across inserts, edits and withdrawals',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  let cookie=''
  const post=(path,data)=>fetch('http://127.0.0.1:'+server.address().port+path,{
    method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)})
  const account=await post('/account',{op:'register',login:'history',nick:'Test',pass:'test-history'})
  cookie=account.headers.get('set-cookie').split(';')[0]
  const {spaces}=await (await post('/account',{op:'create',label:'Archive'})).json()
  const joined=await post('/join',{channel:spaces[0].channels[0].id})
  const reader=joined.body.pipeThrough(new TextDecoderStream()).getReader()
  const {key}=JSON.parse((await reader.read()).value.split('\n')[0])
  const page=async(pins=false,before)=> (await post('/history',{key,pins,before})).json()
  const send=async text=>assert.equal((await post('/event',{key,type:'chat',text})).status,204)
  const change=async(mid,operation,data)=>assert.equal((await post('/change',{key,mid,operation,...data})).status,204)
  for(let i=0;i<105;i++)await send('message '+i)
  const newest=await page()
  await send('newer')
  const middle=await page(false,newest.messages[0].mid)
  const first=await page(false,middle.messages[0].mid)
  const rows=[...first.messages,...middle.messages,...newest.messages]
  assert.deepEqual(rows.map(m=>m.text),Array.from({length:105},(_,i)=>'message '+i))
  const search=async (query,before)=> (await post('/history',{key,query,before})).json()
  const matches=await search(' MESSAGE ')
  assert.equal(matches.hasMore,true)
  assert.equal(matches.messages.length,50)
  assert.equal((await search('message',matches.messages[0].mid)).messages.at(-1).text,'message 54')
  assert.deepEqual((await search('%')).messages,[])
  assert.equal(first.hasMore,false)
  for(const m of rows.slice(0,51))await change(m.mid,'pin',{pinned:true})
  const pins=await page(true)
  assert.equal(pins.hasMore,true)
  assert.equal(pins.pinCount,51)
  await change(rows[0].mid,'edit',{text:'updated'})
  const oldest=await page(true,pins.messages[0].mid)
  assert.equal(oldest.hasMore,false)
  assert.deepEqual(oldest.messages.map(m=>m.text),['updated'])
  await change(rows[0].mid,'remove')
  assert.equal((await page(true)).pinCount,50)
  assert.deepEqual((await search('updated')).messages,[])
  await post('/event',{key,type:'leave'})
  assert.equal((await post('/history',{key})).status,401)
})

test('login cooldown, bounded backoff, concurrent verification and reset',async()=>{
  let now=0
  const verify=loginGuard(()=>now)
  const fail=()=>verify('sample',()=>false)
  for(let i=0;i<4;i++)assert.equal(await fail(),false)
  for(const seconds of [30,60,120,240,300,300]){
    await assert.rejects(fail(),{status:429,retryAfter:seconds})
    now+=seconds*1000-1
    await assert.rejects(verify('sample',()=>assert.fail()),{status:429,retryAfter:1})
    assert.equal(await verify('other',()=>true),true)
    now++
  }
  assert.equal(await verify('sample',()=>true),true)
  for(let i=0;i<4;i++)assert.equal(await fail(),false)
  now+=15*60_000
  assert.equal(await fail(),false)
  const pending=Promise.withResolvers()
  const first=verify('sample',()=>pending.promise)
  await assert.rejects(verify('sample',()=>assert.fail()),{status:429,retryAfter:1})
  pending.resolve(true)
  assert.equal(await first,true)
})

test('login responses and independent room quota on an ephemeral server',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const request=(body,path='/account')=>fetch('http://127.0.0.1:'+server.address().port+path,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  const sample={op:'login',login:'sample',pass:'test-only'}
  const register={...sample,op:'register',nick:'Sample',pass:'local-test'}
  assert.equal((await request(register)).status,200)
  for(const login of ['sample','SAMPLE',' sample','sample ']){
    assert.equal((await request({...sample,login})).status,401)
  }
  const limited=await request(sample)
  assert.equal(limited.status,429)
  assert.equal(limited.headers.get('retry-after'),'30')
  assert.equal(limited.headers.get('x-echo-limit'),'login')
  assert.equal((await request({...register,op:'login'})).status,429)
  assert.equal((await request({...register,login:'other'})).status,200)
  for(let i=0;i<12;i++)assert.equal((await request({op:'login'})).status,400)
  const addressLimit=await request(sample)
  assert.equal(addressLimit.status,429)
  assert.ok(Number(addressLimit.headers.get('retry-after'))>0)
  assert.equal(addressLimit.headers.get('x-echo-limit'),null)
  assert.equal((await request({name:'Sample',title:'Test',room:'a'.repeat(24)},'/join')).status,200)
})

test('private server, room limits and temporary relay credentials',async t=>{
  const password=randomBytes(24).toString('hex')
  const turnSecret=randomBytes(32).toString('hex')
  const tls=process.env.TEST_CERT?{cert:readFileSync(process.env.TEST_CERT),key:readFileSync(process.env.TEST_KEY)}:null
  const server=createServer([],{password,turnSecret,turnUrls:['turn:relay.example.org:3478'],tls})
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const base=(tls?'https':'http')+'://127.0.0.1:'+server.address().port
  const html=await (await fetch(base)).text()
  assert.ok(html.includes('data-locked')&&!html.includes(password))
  const manifest=await fetch(base+'/manifest.webmanifest')
  assert.match(manifest.headers.get('content-type'),/^application\/manifest\+json/)
  const app=await manifest.json()
  assert.equal(app.display,'standalone')
  for(const {src,sizes} of app.icons){
    const icon=await fetch(base+src)
    assert.equal(icon.headers.get('content-type'),'image/png')
    const bytes=Buffer.from(await icon.arrayBuffer())
    assert.equal(bytes.subarray(1,4).toString(),'PNG')
    assert.equal(bytes.readUInt32BE(16)+'x'+bytes.readUInt32BE(20),sizes)
  }
  assert.match((await fetch(base+'/sw.js')).headers.get('content-type'),/^text\/javascript/)
  assert.equal((await fetch(base+'/icons/make-icons.ps1')).status,404)
  const room='a'.repeat(24)
  const post=(body,path='/join')=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  const data={room,title:'Echo',name:'Xin',password}
  assert.equal((await post({...data,password:'incorrect'})).status,401)
  const members=[]
  for(let i=0;i<6;i++){
    const res=await post(data)
    assert.ok(res.ok)
    const chunk=await res.body.getReader().read()
    const welcome=JSON.parse(new TextDecoder().decode(chunk.value).split('\n')[0])
    assert.equal(welcome.users.length,i)
    assert.ok(!JSON.stringify(welcome).includes(turnSecret))
    const {username,credential}=welcome.iceServers[0]
    assert.equal(credential,createHmac('sha1',turnSecret).update(username).digest('base64'))
    assert.ok(parseInt(username)>Date.now()/1000+3500)
    members.push(welcome)
  }
  assert.equal((await post(data)).status,409)
  assert.equal((await post({type:'leave',key:members[0].key},'/event')).status,204)
  assert.equal((await post({type:'chat',key:members[0].key,text:'old'},'/event')).status,401)
  for(let i=0;i<12;i++)assert.equal((await post({...data,password:''})).status,401)
  assert.equal((await post(data)).status,429)
})

test('relay credentials are reissued before they expire',async t=>{
  const turnSecret=randomBytes(32).toString('hex')
  const server=createServer([],{password:'p',turnSecret,turnUrls:['turn:relay.example.org:3478'],turnTtl:2})
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/join',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({room:'b'.repeat(24),title:'Echo',name:'Xin',password:'p'})})
  const reader=res.body.getReader(),events=[]
  let buffer=''
  while(events.filter(e=>e.type==='ice').length<2){
    const {value}=await reader.read()
    const lines=(buffer+new TextDecoder().decode(value)).split('\n')
    buffer=lines.pop()
    events.push(...lines.map(line=>JSON.parse(line)))
  }
  const issued=[events[0],...events.filter(e=>e.type==='ice')].map(e=>e.iceServers[0])
  for(const {username,credential} of issued)assert.equal(credential,createHmac('sha1',turnSecret).update(username).digest('base64'))
  const expiry=issued.map(({username})=>parseInt(username))
  assert.ok(expiry[1]>=expiry[0]&&expiry[2]>expiry[0],'each renewal extends the expiry')
  assert.ok(issued.every(({username})=>username.endsWith(':'+events[0].id)))
  await reader.cancel()
})

import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('durable accounts, role boundaries, channel history and restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-db-'))
  const database=join(dir,'test.sqlite')
  let server,base
  async function start(){
    server=createServer([],{database})
    await new Promise(done=>server.listen(0,'127.0.0.1',done))
    base='http://127.0.0.1:'+server.address().port
  }
  async function stop(){
    server.closeAllConnections()
    await new Promise(done=>server.close(done))
  }
  await start()
  t.after(async()=>{await stop();unlinkSync(database);rmdirSync(dir)})
  const post=(path,body,cookie='')=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)})
  function client(login){
    let cookie=''
    const api=async(data,expected=200)=>{
      const res=await post('/account',{login,nick:login,pass:'testing-only',...data},cookie)
      assert.equal(res.status,expected)
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
      if(res.ok)return res.json()
    }
    const enter=async(channel,status=200,password)=>{
      const res=await post('/join',{channel,password,name:'forged'},cookie)
      assert.equal(res.status,status)
      if(res.ok)return JSON.parse(new TextDecoder().decode((await res.body.getReader().read()).value).split('\n')[0])
    }
    const upload=(meta,body='测试附件')=>fetch(base+'/upload',{method:'POST',headers:{
      cookie,'content-type':'application/octet-stream',
      'x-echo-file':encodeURIComponent(JSON.stringify({filename:'测试.txt',text:'',...meta}))
    },body})
    const page=(key,options={})=>post('/history',{key,...options},cookie)
    return {api,enter,upload,page,download:(id,key)=>post('/download',{id,key},cookie),direct:call=>post('/join',{call},cookie)}
  }
  const a=client('owner'),b=client('guest')
  const alice=(await a.api({op:'register'})).me.id
  const bob=(await b.api({op:'register'})).me.id
  const ab={op:'friends',viewer:alice,target:bob}
  const ba={op:'friends',viewer:bob,target:alice}
  await a.api({...ab,action:'request',handle:'guest'})
  await a.api({...ab,action:'approve'},403)
  await a.api({...ab,action:'send',text:'no'},403)
  assert.equal((await b.api({...ba,action:'block'})).contacts[0].status,'blocked')
  await a.api({...ab,action:'request',handle:'guest'},403)
  assert.deepEqual((await b.api({...ba,action:'unblock'})).contacts,[])
  await a.api({...ab,action:'request',handle:'guest'})
  await b.api({...ba,action:'approve'})
  assert.equal((await a.api(ab)).contacts[0].online,true)
  for(let i=0;i<101;i++)await a.api({...ab,action:'send',text:'DM'+i})
  assert.equal((await b.api(ba)).contacts[0].unread,101)
  const outsider=client('other')
  const other=(await outsider.api({op:'register'})).me.id
  await outsider.api({...ba,viewer:other,action:'thread'},403)
  await outsider.api({...ba,action:'thread'},401)
  const dmFile=await (await a.upload({...ab,text:'DM101'})).json()
  assert.equal(await (await b.download(dmFile.id)).text(),'测试附件')
  assert.equal((await outsider.download(dmFile.id)).status,404)
  assert.equal((await outsider.upload({...ab})).status,403)
  assert.equal((await a.upload({...ab,filename:'sample.exe'})).status,400)
  assert.equal((await a.upload(ab,Buffer.alloc(5242881))).status,413)
  const dial={...ab,op:'call',action:'dial'}
  await outsider.api({...dial,viewer:other},403)
  const presence={...ba,action:'presence',signature:'周末开黑'}
  await b.api({...presence,mode:'invalid'},400)
  await b.api({...presence,mode:'online',signature:'x'.repeat(61)},400)
  await b.api({...presence,mode:'invisible'})
  const hidden=(await a.api(ab)).contacts[0]
  assert.equal(hidden.mode,'offline')
  assert.equal(hidden.online,false)
  assert.equal(hidden.signature,presence.signature)
  await a.api(dial,409)
  await b.api({...presence,mode:'busy'})
  await a.api(dial,409)
  await b.api({...presence,mode:'away'})
  await b.api({...ba,action:'settings',alias:'队友',muted:true,group:'游戏'})
  assert.equal((await a.api(ab)).contacts[0].group,'')
  assert.equal((await a.api(ab)).contacts[0].mode,'away')
  assert.equal((await a.api(ab)).contacts[0].alias,'')
  await a.api(dial)
  assert.equal((await b.api(ba)).call.other.nick,'队友')
  await b.api({...ba,action:'block'})
  assert.equal((await a.api(ab)).call,null)
  assert.equal((await b.api(ba)).contacts[0].signature,undefined)
  assert.deepEqual((await a.api(ab)).contacts,[])
  await a.api(dial,403)
  await a.api({...ab,action:'send',text:'blocked'},403)
  await b.api({...ba,action:'thread'},403)
  assert.equal((await a.upload(ab)).status,403)
  assert.equal((await b.download(dmFile.id)).status,404)
  await a.api({...ab,action:'unblock'})
  await a.api(dial,403)
  await b.api({...ba,action:'unblock'})
  assert.equal((await b.download(dmFile.id)).status,200)
  const call=(await a.api(dial)).call.id
  assert.equal((await a.direct(call)).status,403)
  await b.api({...ba,op:'call',action:'dial'},409)
  await a.api({...dial,action:'answer',call},403)
  await b.api({...ba,op:'call',action:'answer',call})
  assert.equal((await outsider.direct(call)).status,403)
  const voice=await a.direct(call)
  assert.ok(voice.ok)
  assert.equal((await a.direct(call)).status,403)
  await b.api({...ba,op:'call',action:'end',call})
  assert.equal((await a.api(ab)).call,null)
  assert.equal((await b.direct(call)).status,403)
  const {spaces:[s]}=await a.api({op:'create',label:'Test'})
  const space=s.id,channel=s.channels[0].id
  await b.enter(channel,403)
  const member=await b.api({op:'accept',invite:s.invite})
  assert.equal(member.spaces[0].invite,undefined)
  const announcement={op:'announcement',space,body:'周末集合'}
  const badge={op:'badge',space,label:'队长',color:2,members:[bob]}
  const rename={op:'rename',space,channel,label:'大厅 A'}
  for(const change of [announcement,badge,rename])await b.api(change,403)
  await a.api({...announcement,body:'x'.repeat(501)},400)
  await a.api(announcement)
  await a.api({...badge,members:[other]},400)
  await a.api({...badge,label:'管理员'},400)
  const group=(await a.api(badge)).spaces[0].badges[0]
  await a.api(badge,409)
  const edit={...badge,badge:group.id,version:group.version,label:'队长 A'}
  await a.api(edit)
  await a.api(edit,409)
  await b.api(rename,403)
  await a.api({...rename,label:s.channels[1].label},409)
  await a.api(rename)
  const snapshot=(await b.api({op:'state'})).spaces[0]
  assert.equal(snapshot.channels[0].label,rename.label)
  assert.equal(snapshot.announcement.body,announcement.body)
  assert.deepEqual(snapshot.badges[0].members,[bob])
  const create={op:'channel',space,label:'Music',category:'Fun'}
  await b.api(create,403)
  const audit={op:'audit',space}
  await outsider.api(audit,403)
  await b.api(audit,403)
  assert.deepEqual(snapshot.badges[0].permissions,[])
  const grant={...edit,version:snapshot.badges[0].version,permissions:['announcement','channel','audit']}
  await a.api({...grant,permissions:['role']},400)
  const granted=(await a.api(grant)).spaces[0].badges[0]
  await b.api(announcement)
  await b.api(create)
  assert.equal((await b.api(audit)).events[0].action,'新建频道')
  await b.api(rename,403)
  await b.api({...grant,version:granted.version},403)
  const revoked=(await a.api({...grant,version:granted.version,permissions:[]})).spaces[0].badges[0]
  await b.api(announcement,403)
  await b.api(audit,403)
  await b.api(create,403)
  const restricted=s.channels[1].id
  const limit={op:'capacity',channel:restricted,space,capacity:2}
  await b.api(limit,403)
  for(const capacity of [0,7,1.5,'2'])await a.api({...limit,capacity},400)
  await a.api(limit)
  const access={op:'access',space,channel:restricted,mode:'password',password:'password-test'}
  const silence={op:'silence',space,channel:restricted,target:bob,silenced:true}
  await b.api(access,403)
  await b.api(silence,403)
  const settings=await a.api(access)
  assert.ok(!JSON.stringify(settings).includes(access.password))
  await b.enter(restricted,401,'wrong')
  const firstJoin=await b.enter(restricted,200,access.password)
  const roster={op:'roster',space,viewer:bob}
  await outsider.api({...roster,viewer:other},403)
  assert.equal((await b.api(roster)).channels[1].listeners,undefined)
  const preview=(await a.api({...roster,viewer:alice})).channels[1].listeners
  assert.equal(preview[0].account,bob)
  assert.equal(preview[0].peer,firstJoin.id)
  const move={op:'move',space,channel:restricted,target:bob,peer:firstJoin.id,destination:channel}
  await b.api(move,403)
  await a.api({...move,peer:'stale'},409)
  await a.api({...move,destination:restricted},400)
  const order={op:'reorder',space,channel,step:1}
  await b.api(order,403)
  const drag={op:'reorder',space,channel,anchor:restricted,side:'after'}
  await b.api(drag,403)
  await a.api({...drag,side:'invalid'},400)
  await a.api({...drag,anchor:channel},400)
  await a.api({...drag,anchor:snapshot.channels[0].id+'bad'},409)
  const reordered=(await a.api(drag)).spaces[0]
  assert.equal(reordered.channels[1].id,channel)
  const different=reordered.channels.find(c=>c.category==='Fun')
  await a.api({...drag,anchor:different.id},409)
  await a.api({...drag,side:'before'})
  assert.equal((await a.api(order)).spaces[0].channels[0].id,restricted)
  await a.api(order,409)
  const secretFile=await (await b.upload({key:firstJoin.key})).json()
  await b.api({op:'storage',viewer:bob,space},403)
  await b.api({op:'storage',viewer:bob,space,files:[secretFile.id]},403)
  assert.equal((await b.download(secretFile.id)).status,404)
  assert.equal((await b.download(secretFile.id,firstJoin.key)).status,200)
  const secondJoin=await b.enter(restricted,200,access.password)
  const privateMid=secondJoin.history.at(-1).mid
  assert.equal((await post('/change',{key:firstJoin.key,mid:privateMid,operation:'pin',pinned:true})).status,403)
  assert.equal((await b.api(roster)).channels.find(c=>c.id===restricted).unread,undefined)
  await a.api(silence)
  assert.equal((await b.upload({key:firstJoin.key})).status,403)
  for(const data of [{type:'chat',text:'test'},{type:'mute',muted:false},{type:'signal',signal:{screen:true}}]){
    assert.equal((await post('/event',{...data,key:firstJoin.key})).status,403)
  }
  assert.equal((await post('/event',{key:secondJoin.key,type:'chat',text:'blocked'})).status,403)
  await a.api({...limit,capacity:1},409)
  await a.enter(restricted,409)
  await a.api({...silence,silenced:false})
  await a.api({...access,mode:'admins'})
  assert.equal((await b.download(secretFile.id,firstJoin.key)).status,404)
  assert.equal((await post('/event',{key:firstJoin.key,type:'chat',text:'stale'})).status,401)
  await b.enter(restricted,403,access.password)
  await a.api({op:'role',space,target:member.me.id,role:'admin'})
  await b.api({...grant,version:revoked.version},403)
  const protectedBadge=(await a.api({...grant,version:revoked.version})).spaces[0].badges[0]
  await b.api({...grant,version:protectedBadge.version,permissions:[]},403)
  await b.api({...grant,version:protectedBadge.version,op:'deleteBadge'},403)
  await b.api({op:'role',space,target:member.me.id,role:'member'},403)
  await a.api({op:'rotate',space})
  await b.api({op:'accept',invite:s.invite},404)
  await b.api({op:'profile',nick:'New name',color:3})
  const joined=await b.enter(channel)
  assert.equal(joined.self.name,'New name')
  await a.api({...move,channel,peer:joined.id,destination:restricted},403)
  await b.api({...move,channel,peer:joined.id,target:alice,destination:restricted},403)
  const retained=await (await b.upload({key:joined.key})).json()
  const notification={op:'channelNotification',viewer:bob,channel,mode:'mentions'}
  await b.api({...notification,mode:'nope'},400)
  await outsider.api({...notification,viewer:other},403)
  await b.api(notification)
  assert.equal((await a.api({op:'state'})).spaces[0].channels.find(c=>c.id===channel).notification,'default')
  const initialPage=await (await b.page(joined.key)).json()
  const oldPin={key:joined.key,mid:initialPage.messages.at(-1).mid,operation:'pin',pinned:true}
  assert.equal((await post('/change',oldPin)).status,204)
  assert.equal((await a.page(joined.key)).status,403)
  assert.equal((await b.page(joined.key,{before:-1})).status,400)
  assert.equal((await b.page(joined.key,{pins:'yes'})).status,400)
  for(let i=0;i<52;i++)assert.equal((await post('/event',{key:joined.key,type:'chat',text:'hello'+i})).status,204)
  assert.equal((await b.download(retained.id)).status,200)
  const channelFile=await (await b.upload({key:joined.key,text:'文档'})).json()
  assert.equal((await outsider.download(channelFile.id)).status,404)
  const temp=await post('/join',{room:channel,title:'Test',name:'test'})
  assert.ok(temp.ok)
  const first=JSON.parse(new TextDecoder().decode((await temp.body.getReader().read()).value).split('\n')[0])
  assert.deepEqual(first.users,[])
  assert.equal(first.history,undefined)
  assert.equal((await b.page(first.key)).status,403)
  const temporary=await (await b.upload({key:first.key})).json()
  assert.equal((await b.download(temporary.id,joined.key)).status,404)
  assert.equal((await b.download(temporary.id,first.key)).status,200)
  await post('/event',{key:first.key,type:'leave'})
  assert.equal((await b.download(temporary.id,first.key)).status,404)
  await stop()
  await start()
  await b.api({op:'login',pass:'not-valid'},401)
  const restored=await b.api({op:'login'})
  assert.equal(restored.spaces[0].channels.find(c=>c.id===channel).notification,'mentions')
  assert.equal(restored.me.color,3)
  assert.equal((await b.api(ba)).contacts[0].alias,'队友')
  assert.equal((await b.api(ba)).contacts[0].group,'游戏')
  assert.equal((await b.api(ba)).presence.mode,'away')
  await b.api({...ba,action:'settings',alias:'队友',muted:true,group:''})
  assert.equal((await b.api(ba)).contacts[0].group,'')
  assert.equal((await b.api(ba)).contacts[0].muted,true)
  assert.equal(restored.spaces[0].role,'admin')
  assert.equal(restored.spaces[0].channels.length,3)
  assert.equal(restored.spaces[0].announcement.body,announcement.body)
  assert.equal(restored.spaces[0].badges[0].label,edit.label)
  assert.equal(restored.spaces[0].channels.find(c=>c.id===channel).label,rename.label)
  assert.equal(restored.spaces[0].channels[0].id,restricted)
  assert.equal(restored.spaces[0].channels[0].capacity,2)
  const log=await b.api(audit)
  assert.ok(log.events.some(e=>e.action==='修改人数上限'))
  for(const value of [access.password,announcement.body,s.invite])assert.ok(!JSON.stringify(log).includes(value))
  const {history,key,hasMore,pinCount}=await b.enter(channel)
  assert.equal(hasMore,true)
  assert.equal(pinCount,1)
  const previous=await (await b.page(key,{before:history[0].mid,channel:restricted})).json()
  assert.equal(previous.hasMore,false)
  assert.deepEqual(previous.messages.slice(-3).map(m=>m.text),['hello0','hello1','hello2'])
  assert.ok(previous.messages.every(m=>m.mid<history[0].mid))
  const pinned=await (await b.page(key,{pins:true})).json()
  assert.equal(pinned.messages.length,1)
  assert.equal(pinned.messages[0].mid,oldPin.mid)
  assert.deepEqual(pinned.messages[0].file,retained)
  const matchingFiles=await (await b.page(key,{query:retained.filename})).json()
  assert.ok(matchingFiles.messages.some(m=>m.file?.id===retained.id))
  const storage={op:'storage',viewer:bob,space,channel}
  const usage=await b.api(storage)
  assert.equal(usage.count,2)
  assert.equal(usage.bytes,channelFile.size+retained.size)
  await b.api({...storage,files:[retained.id,dmFile.id]},404)
  assert.equal((await b.download(retained.id)).status,200,'invalid batch must roll back all deletions')
  assert.equal((await b.api({...storage,files:[retained.id]})).removed,1)
  const keptPin=(await (await b.page(key,{pins:true})).json()).messages[0]
  assert.equal(keptPin.mid,oldPin.mid)
  assert.equal(keptPin.fileRemoved,1)
  assert.equal(keptPin.file,undefined)
  assert.equal((await b.api(storage)).bytes,channelFile.size)
  assert.equal((await post('/change',{...oldPin,key,pinned:false})).status,204)
  assert.equal((await (await b.page(key,{pins:true})).json()).messages.length,0)
  assert.equal((await post('/change',{key,mid:oldPin.mid,operation:'remove'})).status,204)
  assert.equal((await b.download(retained.id)).status,404)
  assert.equal(history.length,50)
  assert.equal(history[0].text,'hello3')
  assert.deepEqual(history.at(-1).file,channelFile)
  assert.equal(await (await b.download(channelFile.id)).text(),'测试附件')
  const thread=await b.api({...ba,action:'thread'})
  assert.equal(thread.hasMore,true)
  const earlier=await b.api({...ba,action:'thread',before:thread.messages[0].mid})
  assert.deepEqual((await b.api({...ba,action:'thread',query:'dm0'})).messages.map(m=>m.body),['DM0'])
  await outsider.api({op:'login'})
  await outsider.api({...ba,viewer:other,action:'thread',query:'dm0'},403)
  assert.equal(earlier.hasMore,false)
  assert.deepEqual(earlier.messages.map(m=>m.body),['DM0','DM1'])
  await b.api({...ba,action:'thread',before:'invalid'},400)
  assert.equal(thread.messages[0].body,'DM2')
  assert.deepEqual(thread.messages.at(-1).file,dmFile)
  await b.api({...ba,action:'read',through:thread.messages.at(-2).id})
  assert.equal((await b.api(ba)).contacts[0].unread,1)
  assert.equal((await b.api(ba)).contacts[0].online,false)
  await a.api({op:'login'})
  const personal={op:'storage',viewer:alice}
  assert.equal((await a.api(personal)).attachments[0].id,dmFile.id)
  assert.equal((await b.api({op:'storage',viewer:bob})).count,0)
  await b.api({op:'storage',viewer:bob,files:[dmFile.id]},404)
  await b.api({op:'kick',space,target:alice},403)
  await a.api({op:'depart',space},403)
  const mid=thread.messages.at(-1).id
  await b.api({...ba,action:'change',operation:'edit',text:'forged',mid},403)
  await b.api({...ba,action:'change',operation:'remove',mid},403)
  const react={...ba,action:'change',operation:'react',emoji:'👍',mid}
  assert.equal((await b.api(react)).messages.at(-1).reactions[bob],'👍')
  assert.deepEqual((await b.api(react)).messages.at(-1).reactions,{})
  const edited=await a.api({...ab,action:'change',operation:'edit',mid,text:'updated'})
  assert.equal(edited.messages.at(-1).body,'updated')
  const reply=await b.api({...ba,action:'send',reply:mid,text:'ok'})
  assert.equal(reply.messages.at(-1).reply,mid)
  const removed=await a.api({...ab,action:'change',operation:'remove',mid})
  assert.equal(removed.messages.at(-2).body,'')
  assert.equal(removed.messages.at(-2).file,undefined)
  assert.equal((await b.download(dmFile.id)).status,404)
  await b.api(react,409)
  const disposable=await (await a.upload({...ab,text:'保留这句私信'})).json()
  const privateBefore=await b.api({...ba,action:'thread'})
  assert.equal(privateBefore.messages.at(-1).file.id,disposable.id)
  assert.equal((await a.api({...personal,files:[disposable.id]})).removed,1)
  const privateAfter=await b.api({...ba,action:'thread'})
  assert.notEqual(privateAfter.version,privateBefore.version)
  assert.equal(privateAfter.messages.at(-1).body,'保留这句私信')
  assert.equal(privateAfter.messages.at(-1).fileRemoved,1)
  assert.equal((await b.download(disposable.id)).status,404)
  const otherSession=await a.enter(channel)
  const change={mid:history[0].mid,operation:'edit',text:'after restart'}
  assert.equal((await post('/change',{...change,key:otherSession.key})).status,403)
  assert.equal((await post('/change',{...change,key})).status,204)
  assert.equal((await a.enter(channel)).history[0].text,change.text)
  const ownerCounts=async()=> (await a.api({op:'roster',space,viewer:alice})).channels.find(c=>c.id===channel)
  assert.equal((await post('/read',{key:otherSession.key,through:privateMid})).status,400)
  assert.equal((await post('/read',{key:otherSession.key,through:history.at(-1).mid})).status,204)
  assert.equal((await post('/read',{key:otherSession.key,through:history[0].mid})).status,204)
  assert.equal((await ownerCounts()).unread,0)
  assert.equal((await post('/event',{key,type:'chat',text:'@OWNER @owner @unknown'})).status,204)
  const counts=await ownerCounts()
  assert.equal(counts.unread,1)
  assert.equal(counts.mentions,1)
  const latest=(await a.enter(channel)).history.at(-1)
  assert.deepEqual(latest.mentions,['owner'])
  const pin={key:otherSession.key,mid:latest.mid,operation:'pin',pinned:true}
  assert.equal((await post('/change',pin)).status,204)
  assert.equal((await post('/change',{key,mid:latest.mid,operation:'edit',text:'x@owner.org'})).status,204)
  assert.equal((await ownerCounts()).mentions,0)
  assert.equal((await a.enter(channel)).history.at(-1).pinned,true)
  assert.equal((await post('/change',{key,mid:latest.mid,operation:'remove'})).status,204)
  assert.equal((await ownerCounts()).unread,0)
  const cleared=await a.api({...announcement,body:''})
  assert.equal(cleared.spaces[0].announcement,null)
  await a.api({op:'kick',space,target:bob})
  const afterKick=(await a.api({op:'state'})).spaces[0]
  assert.deepEqual(afterKick.badges[0].members,[])
  const afterDelete=await a.api({...edit,op:'deleteBadge',version:afterKick.badges[0].version})
  assert.deepEqual(afterDelete.spaces[0].badges,[])
  assert.equal((await b.download(channelFile.id)).status,404)
  assert.equal((await post('/event',{type:'chat',key,text:'revoked'})).status,401)
  await b.enter(channel,403)
  await b.api(audit,403)
  const extra=await a.api({op:'channel',space,category:s.channels[0].category,label:'第三个频道'})
  const last=extra.spaces[0].channels.at(-1)
  const sorted=await a.api({...drag,channel:last.id,anchor:restricted,side:'before'})
  assert.deepEqual(sorted.spaces[0].channels.filter(c=>c.category===last.category).map(c=>c.id),[last.id,restricted,channel])
  for(let i=0;i<101;i++)await a.api({...limit,capacity:i%2+1})
  const recent=(await a.api(audit)).events
  assert.equal(recent.length,100)
  assert.ok(recent.every(e=>e.action==='修改人数上限'))
  assert.ok(recent[0].detail.endsWith('1 人')&&recent.at(-1).detail.endsWith('2 人'))
  await a.api({...ab,action:'remove'})
  assert.equal((await b.download(dmFile.id)).status,404)
  await b.api({...ba,action:'thread'},403)
  await a.api({...ab,action:'request',handle:'guest'})
  await b.api({...ba,action:'approve'})
  assert.deepEqual((await b.api({...ba,action:'thread'})).messages,[])
  await b.api({op:'logout'})
  await b.enter(channel,403)
})
