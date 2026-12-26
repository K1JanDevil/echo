import {createServer} from './server.mjs'
import {createDecipheriv,createECDH,createHmac,createPublicKey,hkdfSync,randomBytes,verify} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {loginGuard} from './login-guard.mjs'
import {directory} from './directory.mjs'
import {DatabaseSync} from 'node:sqlite'

test('space discovery publishes only opted-in spaces and joins by current listing',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const url='http://127.0.0.1:'+server.address().port+'/account'
  const post=(data,cookie='')=>fetch(url,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)})
  async function register(login){
    const response=await post({op:'register',login,nick:login,pass:'test-discovery-password'})
    assert.equal(response.status,200)
    return {cookie:response.headers.get('set-cookie').split(';')[0],id:(await response.json()).me.id}
  }
  const owner=await register('discovery-owner'),guest=await register('discovery-guest')
  const {selected:space,spaces}=await (await post({op:'create',label:'星图 Workshop'},owner.cookie)).json()
  const invite=spaces[0].invite
  const publish={op:'spaceListing',space,viewer:owner.id,topic:'creative',description:'周末一起画星图',published:true}
  const find=async (filter={},cookie='')=>(await (await post({op:'discover',...filter},cookie)).json()).listings
  const join={op:'joinListing',space,viewer:guest.id}
  assert.deepEqual(await find(),[])
  assert.equal((await post(join,guest.cookie)).status,404)
  assert.equal((await post({...publish,topic:'toString'},owner.cookie)).status,400)
  assert.equal((await post({...publish,published:false},owner.cookie)).status,200)
  assert.deepEqual(await find(),[])
  assert.equal((await post(publish,owner.cookie)).status,200)
  assert.equal((await find({recommended:true},guest.cookie))[0].id,space)
  assert.deepEqual(await find({recommended:true},owner.cookie),[])
  assert.deepEqual(await find(),[{id:space,label:'星图 Workshop',topic:'creative',description:'周末一起画星图',memberCount:1,joined:false}])
  assert.deepEqual(await find({topic:'gaming'}),[])
  assert.deepEqual(await find({query:'other space'}),[])
  assert.equal((await find({query:'WORKSHOP'}))[0].id,space)
  assert.equal((await find({query:'一起画',topic:'creative'}))[0].id,space)
  assert.equal((await post({op:'discover',offset:-1})).status,400)
  assert.equal((await post(join)).status,401)
  const joined=await (await post(join,guest.cookie)).json()
  assert.equal(joined.selected,space)
  assert.equal(joined.spaces[0].role,'member')
  assert.equal(joined.spaces[0].invite,undefined)
  assert.equal((await post(join,guest.cookie)).status,200)
  assert.deepEqual((await find({},guest.cookie)).map(row=>[row.memberCount,row.joined]),[[2,true]])
  assert.equal((await post({op:'role',space,target:guest.id,role:'admin'},owner.cookie)).status,200)
  assert.equal((await post({...publish,viewer:guest.id,published:false},guest.cookie)).status,403)
  // Bans close both ways in, and an admin cannot lift what the owner decided
  const helper=await register('discovery-helper'),visitor=await register('discovery-visitor')
  const act=async(data,who,status=200)=>{
    const response=await post({space,viewer:who.id,...data},who.cookie)
    assert.equal(response.status,status,JSON.stringify(data))
    return status===200?response.json():null
  }
  await act({op:'joinListing'},helper)
  await act({op:'joinListing'},visitor)
  await act({op:'ban',target:helper.id},visitor,403)
  await act({op:'ban',target:owner.id},guest,403)
  await act({op:'ban',target:guest.id},guest,403)
  const banned=await act({op:'ban',target:visitor.id},guest)
  assert.deepEqual(banned.spaces[0].bans.map(row=>[row.login,row.removable,row.actor]),[['discovery-visitor',true,undefined]])
  assert.ok(!banned.spaces[0].people.some(person=>person.id===visitor.id))
  await act({op:'joinListing'},visitor,403)
  await act({op:'accept',invite},visitor,403)
  assert.equal((await act({op:'state'},helper)).spaces[0].bans,undefined)
  await act({op:'unban',target:visitor.id},helper,403)
  await act({op:'unban',target:visitor.id},visitor,403)
  assert.deepEqual((await act({op:'unban',target:visitor.id},guest)).spaces[0].bans,[])
  await act({op:'unban',target:visitor.id},guest,404)
  await act({op:'accept',invite},visitor)
  await act({op:'ban',target:visitor.id},owner)
  assert.equal((await act({op:'state'},guest)).spaces[0].bans[0].removable,false)
  await act({op:'unban',target:visitor.id},guest,403)
  await act({op:'unban',target:visitor.id},owner)
  await act({op:'kick',target:helper.id},owner)
  const withdrawn=await (await post({...publish,published:false},owner.cookie)).json()
  assert.deepEqual(withdrawn.spaces[0].listing,{topic:'creative',description:'周末一起画星图',published:false})
  assert.deepEqual(await find(),[])
  assert.equal((await post(join,guest.cookie)).status,404)
  assert.equal((await post({op:'accept',invite},guest.cookie)).status,200)
})

test('owner-scoped bots and opt-in channel music',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const base='http://127.0.0.1:'+server.address().port
  const post=(path,data,cookie='',headers={})=>fetch(base+path,{method:'POST',
    headers:{cookie,'content-type':'application/json',...headers},body:JSON.stringify(data)})
  async function register(login){
    const res=await post('/account',{op:'register',login,nick:login,pass:'tools-test-pass'})
    assert.equal(res.status,200)
    return {cookie:res.headers.get('set-cookie').split(';')[0],id:(await res.json()).me.id}
  }
  const owner=await register('tools-owner'),member=await register('tools-member')
  const {spaces:[space]}=await (await post('/account',{op:'create',label:'Tool test'},owner.cookie)).json()
  assert.equal((await post('/account',{op:'accept',invite:space.invite},member.cookie)).status,200)
  const tools=(actor,data)=>post('/account',{op:'spaceTools',space:space.id,viewer:actor.id,...data},actor.cookie)
  const config={action:'config',music:true,bots:true}
  assert.equal((await tools(member,config)).status,403)
  assert.equal((await tools(owner,{action:'create',label:'Test',scope:'announcement'})).status,403)
  assert.equal((await tools(owner,config)).status,200)
  const {secret,bots}=await (await tools(owner,{action:'create',label:'Test',scope:'announcement'})).json()
  assert.ok(secret)
  const state=await (await tools(owner,{})).json()
  assert.equal(state.secret,undefined)
  assert.deepEqual(state.bots,bots)
  const bot=(data)=>post('/bot',data,'',{authorization:'Bearer '+secret})
  assert.equal((await bot({op:'state'})).status,403)
  assert.equal((await bot({op:'announcement',body:'测试公告'})).status,200)
  assert.equal((await bot({op:'announcement',body:'太频繁'})).status,429)
  assert.equal((await (await post('/account',{op:'state'},member.cookie)).json()).spaces[0].announcement.body,'测试公告')
  assert.equal((await tools(owner,{action:'revoke',bot:bots[0].id})).status,200)
  assert.equal((await bot({op:'announcement',body:'旧凭证'})).status,401)
  const {secret:moderator}=await (await tools(owner,{action:'create',label:'Moderation',scope:'silence'})).json()
  const channel=space.channels[0].id
  const moderate=(target,key=channel)=>post('/bot',{op:'silence',target,channel:key,silenced:true},'',
    {authorization:'Bearer '+moderator})
  assert.equal((await moderate(owner.id)).status,403)
  assert.equal((await moderate(member.id,space.id)).status,403)
  assert.equal((await moderate(member.id)).status,200)
  async function enter(actor,room=channel){
    const res=await post('/join',{channel:room},actor.cookie)
    assert.equal(res.status,200)
    const reader=res.body.getReader()
    return JSON.parse(new TextDecoder().decode((await reader.read()).value).split('\n')[0])
  }
  const host=await enter(owner)
  const guest=await enter(member)
  assert.equal(guest.self.silenced,true)
  const waveform=Buffer.alloc(46)
  waveform.write('RIFF',0);waveform.writeUInt32LE(38,4);waveform.write('WAVEfmt ',8)
  waveform.writeUInt32LE(16,16);waveform.writeUInt16LE(1,20);waveform.writeUInt16LE(1,22)
  waveform.writeUInt32LE(8000,24);waveform.writeUInt32LE(16000,28);waveform.writeUInt16LE(2,32)
  waveform.writeUInt16LE(16,34);waveform.write('data',36);waveform.writeUInt32LE(2,40)
  const upload=async key=>(await (await fetch(base+'/upload',{method:'POST',headers:{
    cookie:owner.cookie,'content-type':'application/octet-stream',
    'x-echo-file':encodeURIComponent(JSON.stringify({filename:'silent.wav',text:'',key}))},body:waveform})).json()).id
  const file=await upload(host.key)
  const elsewhere=await upload((await enter(owner,space.channels[1].id)).key)
  const music=(key,id,cookie)=>post('/event',{type:'music',key,file:id},cookie)
  assert.equal((await music(guest.key,file,member.cookie)).status,403)
  assert.equal((await music(host.key,file,member.cookie)).status,403)
  assert.equal((await music(host.key,elsewhere,owner.cookie)).status,404)
  assert.equal((await music(host.key,file,owner.cookie)).status,204)
  assert.equal((await enter(member)).music.id,file)
  assert.equal((await tools(owner,{...config,music:false,bots:false})).status,200)
  assert.equal((await enter(member)).music,null)
  assert.equal((await music(host.key,file,owner.cookie)).status,403)
})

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
  const context=await (await post('/history',{key,around:rows[50].mid})).json()
  assert.deepEqual(context.messages.map(m=>m.mid),rows.slice(30,71).map(m=>m.mid))
  assert.equal((await post('/history',{key,around:'invalid'})).status,400)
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
    const unread=(key,mid)=>post('/unread',{key,mid},cookie)
    return {api,enter,upload,page,unread,download:(id,key)=>post('/download',{id,key},cookie),direct:call=>post('/join',{call},cookie)}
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
  const readRestricted={op:'channelReadAll',viewer:bob,channel:restricted}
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
  assert.equal((await b.api(readRestricted)).unread,0)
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
  await b.api(readRestricted,403)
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
  assert.equal((await a.unread(joined.key,oldPin.mid)).status,403)
  assert.equal((await b.unread(joined.key,privateMid)).status,404)
  const savedUnread=await (await b.unread(joined.key,oldPin.mid)).json()
  assert.equal(savedUnread.firstUnread,oldPin.mid)
  assert.equal(savedUnread.unread,1,'the selected own message counts as unread')
  assert.equal((await post('/read',{key:joined.key,through:oldPin.mid})).status,409)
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
  const resumed=await (await b.page(key,{unread:true})).json()
  assert.equal(resumed.firstUnread,oldPin.mid)
  assert.equal(resumed.readVersion,savedUnread.readVersion)
  assert.equal((await post('/read',{key,through:history.at(-1).mid,readVersion:resumed.readVersion})).status,204)
  assert.equal((await (await b.page(key,{unread:true})).json()).firstUnread,null)
  assert.equal((await b.page(key,{around:privateMid})).status,404)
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
  assert.ok(Number.isSafeInteger(pinned.messages[0].created)&&pinned.messages[0].created>0)
  assert.equal(pinned.messages[0].created,initialPage.messages.at(-1).created)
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
  assert.equal(keptPin.created,pinned.messages[0].created)
  assert.equal(keptPin.fileRemoved,1)
  assert.equal(keptPin.file,undefined)
  assert.equal((await b.api(storage)).bytes,channelFile.size)
  assert.equal((await post('/change',{...oldPin,key,pinned:false})).status,204)
  assert.equal((await (await b.page(key,{pins:true})).json()).messages.length,0)
  assert.equal((await post('/change',{key,mid:oldPin.mid,operation:'remove'})).status,204)
  const tombstone=(await (await b.page(key,{before:history[0].mid})).json()).messages.find(m=>m.mid===oldPin.mid)
  assert.equal(tombstone.created,pinned.messages[0].created)
  assert.equal(tombstone.removed,true)
  assert.equal((await b.download(retained.id)).status,404)
  assert.equal(history.length,50)
  assert.equal(history[0].text,'hello3')
  assert.deepEqual(history.at(-1).file,channelFile)
  assert.equal(await (await b.download(channelFile.id)).text(),'测试附件')
  const thread=await b.api({...ba,action:'thread'})
  assert.equal(thread.hasMore,true)
  const earlier=await b.api({...ba,action:'thread',before:thread.messages[0].mid})
  const unreadThread=await b.api({...ba,action:'thread',unread:true})
  assert.equal(unreadThread.firstUnread,earlier.messages[0].mid)
  assert.equal(unreadThread.hasNewer,true)
  const newerThread=await b.api({...ba,action:'thread',after:unreadThread.messages.at(-1).mid})
  assert.equal(newerThread.hasNewer,false)
  assert.deepEqual(newerThread.messages.map(m=>m.body),['DM100','DM101'])
  const privateContext=await b.api({...ba,action:'context',mid:earlier.messages[0].mid})
  assert.equal(privateContext.messages[0].body,'DM0')
  assert.equal(privateContext.messages[20].body,'DM20')
  assert.deepEqual((await b.api({...ba,action:'thread',query:'dm0'})).messages.map(m=>m.body),['DM0'])
  await outsider.api({op:'login'})
  await outsider.api({...ba,viewer:other,action:'thread',query:'dm0'},403)
  await outsider.api({...ba,viewer:other,action:'context',mid:earlier.messages[0].mid},403)
  assert.equal(earlier.hasMore,false)
  assert.deepEqual(earlier.messages.map(m=>m.body),['DM0','DM1'])
  await b.api({...ba,action:'thread',before:'invalid'},400)
  assert.equal(thread.messages[0].body,'DM2')
  assert.deepEqual(thread.messages.at(-1).file,dmFile)
  await b.api({...ba,action:'read',through:thread.messages.at(-2).id})
  assert.equal((await b.api(ba)).contacts[0].unread,1)
  assert.equal((await b.api(ba)).contacts[0].online,true,'recent activity counts across a restart')
  await a.api({op:'login'})
  await a.api({op:'security',viewer:alice,action:'others'})
  await a.api({op:'logout'})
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
  const bookmark={...ab,action:'markUnread',mid:privateAfter.messages.at(-1).mid}
  const markedPrivate=await a.api(bookmark)
  assert.equal(markedPrivate.firstUnread,bookmark.mid)
  assert.equal(markedPrivate.unread,1)
  assert.equal((await a.api({...ab,action:'read',through:bookmark.mid})).stale,true)
  assert.equal((await a.api({...ab,action:'thread',unread:true})).firstUnread,bookmark.mid)
  const review=await a.api({...ab,action:'read',through:bookmark.mid,readVersion:markedPrivate.readVersion})
  assert.equal(review.firstUnread,null)
  await a.api(bookmark)
  const allPrivate=await a.api({...ab,action:'markAllRead'})
  assert.equal(allPrivate.marked,null)
  assert.equal(allPrivate.unread,0)
  assert.equal((await a.api({...ab,action:'thread',unread:true})).firstUnread,null)
  await b.api({...ba,action:'send',text:'清除后收到的新私信'})
  assert.equal((await a.api(ab)).contacts.find(p=>p.id===bob).unread,1)
  const otherSession=await a.enter(channel)
  const change={mid:history[0].mid,operation:'edit',text:'after restart'}
  assert.equal((await post('/change',{...change,key:otherSession.key})).status,403)
  assert.equal((await post('/change',{...change,key})).status,204)
  assert.equal((await a.enter(channel)).history[0].text,change.text)
  assert.equal((await b.page(key).then(r=>r.json())).messages[0].created,history[0].created)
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
  const unreadChannel=await (await a.page(otherSession.key,{unread:true})).json()
  assert.equal(unreadChannel.firstUnread,latest.mid)
  assert.equal(unreadChannel.hasNewer,false)
  const inbox={op:'unreadInbox',viewer:alice}
  const beforeClear=(await a.api(inbox)).items
  assert.ok(beforeClear.some(item=>item.kind==='dm'&&item.id===bob&&item.unread===1))
  assert.ok(beforeClear.some(item=>item.kind==='channel'&&item.id===channel&&item.mentions===1))
  await outsider.api(inbox,401)
  assert.deepEqual((await outsider.api({...inbox,viewer:other})).items,[])
  const clearChannel={op:'channelReadAll',viewer:alice,channel}
  await outsider.api({...clearChannel,viewer:other},403)
  const allChannel=await a.api(clearChannel)
  assert.equal(allChannel.through,latest.mid)
  assert.equal(allChannel.unread,0)
  assert.equal(allChannel.mentions,0)
  assert.equal(allChannel.firstUnread,null)
  const afterClear=(await a.api(inbox)).items
  assert.ok(!afterClear.some(item=>item.id===channel))
  assert.ok(afterClear.some(item=>item.kind==='dm'&&item.id===bob))
  assert.equal((await a.api(ab)).contacts.find(p=>p.id===bob).unread,1)
  assert.equal((await post('/event',{key,type:'chat',text:'清除后收到的频道消息'})).status,204)
  assert.equal((await ownerCounts()).unread,1)
  assert.deepEqual(latest.mentions,['owner'])
  const pin={key:otherSession.key,mid:latest.mid,operation:'pin',pinned:true}
  assert.equal((await post('/change',pin)).status,204)
  assert.equal((await post('/change',{key,mid:latest.mid,operation:'edit',text:'x@owner.org'})).status,204)
  assert.equal((await ownerCounts()).mentions,0)
  assert.equal((await a.enter(channel)).history.find(message=>message.mid===latest.mid).pinned,true)
  assert.equal((await post('/change',{key,mid:latest.mid,operation:'remove'})).status,204)
  assert.equal((await ownerCounts()).unread,1)
  assert.equal((await a.api(clearChannel)).firstUnread,null)
  const {key:otherChannelKey}=await b.enter(restricted)
  const sendChannel=(channelKey,text)=>post('/event',{key:channelKey,type:'chat',text})
  assert.equal((await sendChannel(otherChannelKey,'另一个频道')).status,204)
  assert.equal((await sendChannel(key,'批量处理 @owner')).status,204)
  const clearInbox={op:'inboxReadAll',viewer:alice}
  await a.api({...clearInbox,filter:'invalid'},400)
  await outsider.api({...clearInbox,filter:'all'},401)
  const unrelatedChannel=(await a.api(inbox)).items.find(item=>item.id===restricted)
  assert.ok(unrelatedChannel?.unread>0)
  const mentionsCleared=await a.api({...clearInbox,filter:'mentions'})
  assert.deepEqual(mentionsCleared.cleared.map(item=>item.id),[channel])
  assert.deepEqual(mentionsCleared.items.find(item=>item.id===restricted),unrelatedChannel)
  assert.ok(mentionsCleared.items.some(item=>item.id===bob&&item.unread===1))
  const dmsCleared=await a.api({...clearInbox,filter:'dm'})
  assert.deepEqual(dmsCleared.cleared.map(item=>item.id),[bob])
  assert.ok(dmsCleared.items.some(item=>item.id===restricted))
  const channelsCleared=await a.api({...clearInbox,filter:'channel'})
  assert.deepEqual(channelsCleared.cleared.map(item=>item.id),[restricted])
  assert.deepEqual(channelsCleared.items,[])
  await b.api({...ba,action:'send',text:'批量私信'})
  assert.equal((await sendChannel(key,'批量频道')).status,204)
  const inboxCleared=await a.api({...clearInbox,filter:'all'})
  assert.deepEqual(inboxCleared.cleared.map(item=>item.kind),['channel','dm'])
  assert.equal((await sendChannel(key,'批量处理之后')).status,204)
  assert.equal((await ownerCounts()).unread,1)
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

test('page files are compressed and revalidated, unchanged refreshes carry no body',async t=>{
  const server=createServer([],{password:'test-only-room-passcode'})
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const base='http://127.0.0.1:'+server.address().port
  const page=await fetch(base+'/')
  assert.equal(page.headers.get('content-encoding'),'gzip')
  assert.match(await page.text(),/data-locked/)
  const again=await fetch(base+'/',{headers:{'if-none-match':page.headers.get('etag')}})
  assert.equal(again.status,304)
  const plain=await fetch(base+'/js/main.js',{headers:{'accept-encoding':'identity'}})
  assert.equal(plain.headers.get('content-encoding'),null)
  assert.equal(await plain.text(),readFileSync(new URL('js/main.js',import.meta.url),'utf8'))
  const icon=await fetch(base+'/icons/icon-192.png')
  assert.equal(icon.headers.get('content-encoding'),null)
  let cookie=''
  const post=data=>fetch(base+'/account',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)})
  const joined=await post({op:'register',login:'poller',nick:'poller',pass:'sample-pass',password:'test-only-room-passcode'})
  cookie=joined.headers.get('set-cookie').split(';')[0]
  const viewer=(await joined.json()).me.id
  const space=(await (await post({op:'create',label:'Poll'})).json()).spaces[0]
  for(const data of [{op:'roster',space:space.id,viewer},{op:'friends',viewer}]){
    const first=await post(data),known=first.headers.get('x-echo-version')
    assert.equal(first.status,200)
    const same=await post({...data,known})
    assert.equal(same.status,204)
    assert.equal(await same.text(),'')
    assert.equal((await post({...data,known:'stale'})).status,200)
  }
  const roster={op:'roster',space:space.id,viewer}
  const known=(await post(roster)).headers.get('x-echo-version')
  await post({op:'profile',nick:'renamed',color:1})
  const changed=await post({...roster,known})
  assert.equal(changed.status,200)
  const {people,peopleTag}=await changed.json()
  assert.equal(people[0].nick,'renamed')
  // A page that holds the current member list gets everything else without it
  const brief=await (await post({...roster,peopleTag})).json()
  assert.equal(brief.people,undefined)
  assert.equal(brief.peopleTag,peopleTag)
  assert.equal(brief.channels.length,2)
  await post({op:'profile',nick:'renamed again',color:1})
  assert.equal((await (await post({...roster,peopleTag})).json()).people[0].nick,'renamed again')
})

test('accounts get different avatar colours, older ones are spread out once',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-colors-')),file=join(dir,'echo.sqlite')
  const open=async()=>{
    const server=createServer([],{database:file})
    await new Promise(done=>server.listen(0,'127.0.0.1',done))
    const url='http://127.0.0.1:'+server.address().port+'/account'
    const call=async(data,cookie='')=>{
      const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(data)})
      return {state:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]}
    }
    return {call,close:()=>{server.closeAllConnections();return new Promise(done=>server.close(done))}}
  }
  const color=async(app,login)=>(await app.call({op:'login',login,pass:'password-1'})).state.me.color
  let app=await open()
  const colors=[]
  for(let i=0;i<7;i++)colors.push((await app.call({op:'register',login:'user'+i,pass:'password-1',nick:'U'+i})).state.me.color)
  assert.deepEqual(colors,[0,1,2,3,4,5,0])
  await app.close()
  const db=new DatabaseSync(file)
  db.exec("UPDATE accounts SET color=0;UPDATE accounts SET color=4 WHERE login='user1';PRAGMA user_version=0")
  db.close()
  app=await open()
  assert.deepEqual([await color(app,'user0'),await color(app,'user1'),await color(app,'user2')],[0,4,2])
  const {cookie}=await app.call({op:'login',login:'user2',pass:'password-1'})
  await app.call({op:'profile',nick:'U2',color:0},cookie)
  await app.close()
  app=await open()
  assert.equal(await color(app,'user2'),0,'a chosen colour survives restarts')
  await app.close()
  unlinkSync(file)
  rmdirSync(dir)
})

test('logins survive a restart, ended and expired ones do not',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-logins-')),file=join(dir,'echo.sqlite')
  let server,port=0
  t.after(async()=>{if(server.listening)await stop();unlinkSync(file);rmdirSync(dir)})
  const start=async()=>{
    server=createServer([],{database:file})
    await new Promise(done=>server.listen(port,'127.0.0.1',done))
    port=server.address().port
  }
  const stop=()=>{server.closeAllConnections();return new Promise(done=>server.close(done))}
  const call=async(data,cookie='')=>{
    const res=await fetch('http://127.0.0.1:'+port+'/account',{method:'POST',headers:{'content-type':'application/json',connection:'close',cookie},body:JSON.stringify(data)})
    return {status:res.status,state:res.ok?await res.json():null,cookie:res.headers.get('set-cookie')?.split(';')[0]}
  }
  const pass='password-1',login=async()=>(await call({op:'login',login:'keeper',pass})).cookie
  const first=await (async()=>{await start();return call({op:'register',login:'keeper',pass,nick:'K'})})()
  const viewer=first.state.me.id,main=first.cookie
  const security=(cookie,action,extra)=>call({op:'security',viewer,action,...extra},cookie)
  const out=await login(),revoked=await login(),expired=await login(),phone=await login()
  await call({op:'logout'},out)
  const {device}=(await security(revoked,'list')).state.devices.find(d=>d.current)
  await security(main,'revoke',{device})
  const before=(await security(main,'list')).state
  assert.equal(before.devices.length,3)
  await stop()
  const db=new DatabaseSync(file)
  const raw=JSON.stringify(db.prepare('SELECT * FROM logins').all())
  for(const cookie of [main,phone])assert.ok(!raw.includes(cookie.split('=')[1]),'the cookie itself is never stored')
  const {createHash}=await import('node:crypto')
  db.prepare('UPDATE logins SET until=? WHERE key=?').run(Date.now()-1,createHash('sha256').update(expired.split('=')[1]).digest('hex'))
  db.close()
  await start()
  assert.equal((await call({op:'state'},main)).state.me.login,'keeper')
  const after=(await security(main,'list')).state
  assert.equal(after.devices.length,2)
  assert.deepEqual(after.alert,before.alert,'the new login notice is kept')
  assert.deepEqual(after.devices.map(d=>d.until).sort(),before.devices.filter(d=>after.devices.some(x=>x.device===d.device)).map(d=>d.until).sort(),'a restart does not extend a login')
  for(const cookie of [out,revoked,expired])assert.equal((await security(cookie,'list')).status,401)
  await security(main,'ack',{device:after.alert.device})
  const changed=await security(main,'password',{currentPass:pass,newPass:'password-2'})
  assert.equal(changed.status,200)
  await stop()
  await start()
  assert.equal((await security(main,'list')).status,401)
  assert.equal((await security(phone,'list')).status,401)
  const last=(await security(changed.cookie,'list')).state
  assert.equal(last.devices.length,1)
  assert.equal(last.alert,undefined)
})

test('open pages are told about changes at once and refused ones stop waiting',async t=>{
  const server=createServer()
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();server.close()})
  const url='http://127.0.0.1:'+server.address().port+'/account'
  const post=(data,who,signal)=>fetch(url,{method:'POST',signal,headers:{cookie:who?.cookie||'','content-type':'application/json'},body:JSON.stringify(data)})
  const act=async(data,who)=>{
    const response=await post({viewer:who.id,...data},who)
    assert.equal(response.status,200,JSON.stringify(data))
    return response.json()
  }
  async function register(login){
    const response=await post({op:'register',login,nick:login,pass:'test-waiting-password'})
    return {cookie:response.headers.get('set-cookie').split(';')[0],id:(await response.json()).me.id}
  }
  const owner=await register('wait-owner'),guest=await register('wait-guest')
  const {selected:space,spaces}=await act({op:'create',label:'等待'},owner)
  await act({op:'accept',invite:spaces[0].invite},guest)
  const version=async who=>(await act({op:'wait',space},who)).version
  // Resolves with the answer and how long it took, or null while the page is still waiting
  const follow=async(who,known)=>{
    let answer=null
    const started=Date.now(),request=post({op:'wait',viewer:who.id,space,known},who).then(async response=>
      answer={status:response.status,took:Date.now()-started,...(response.status===200&&await response.json())})
    await new Promise(done=>setTimeout(done,150))
    return {request,get answer(){return answer}}
  }
  assert.equal((await post({op:'wait',viewer:owner.id})).status,401)
  assert.equal((await post({op:'wait',viewer:owner.id},guest)).status,401)
  let known=await version(guest)
  assert.equal(await version(guest),known)
  let page=await follow(guest,known)
  assert.equal(page.answer,null,'nothing changed, so the page keeps waiting')
  await act({op:'channel',space,category:'新分类',label:'新频道'},owner)
  let answer=await page.request
  assert.equal(answer.status,200)
  assert.notEqual(answer.version,known)
  assert.ok(answer.took<1500,'a new channel is announced at once')
  const late=await follow(guest,known)
  answer=await late.request
  assert.ok(answer.status===200&&answer.took>=350,'a page that is already behind gets one settled answer')
  known=await version(guest)
  page=await follow(guest,known)
  await act({op:'friends',action:'request',handle:'wait-guest'},owner)
  answer=await page.request
  assert.ok(answer.status===200&&answer.took<1500,'a friend request is announced at once')
  known=await version(guest)
  const older=await Promise.all(Array.from({length:4},()=>follow(guest,known)))
  page=await follow(guest,known)
  await Promise.any(older.map(entry=>entry.request))
  assert.equal(older.filter(entry=>entry.answer?.status===204).length,1,'one device holds at most four requests')
  await act({op:'kick',space,target:guest.id},owner)
  assert.equal((await page.request).status,200)
  const refused=await version(guest)
  page=await follow(guest,refused)
  assert.equal(page.answer,null,'a refused space does not answer in a loop')
  await act({op:'logout'},guest)
  assert.equal((await page.request).status,401)
})

test('calls reach a closed phone through encrypted push',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-push-')),file=join(dir,'echo.sqlite')
  const phones=new Map(),got=[]
  let server,port=0,status=201
  const phone=name=>{
    const keys=createECDH('prime256v1'),auth=randomBytes(16)
    keys.generateKeys()
    const endpoint='https://fcm.googleapis.com/fcm/send/'+name
    phones.set(endpoint,{name,keys,auth})
    return {endpoint,keys:{p256dh:keys.getPublicKey('base64url'),auth:auth.toString('base64url')}}
  }
  const read=(body,{keys,auth})=>{
    const hkdf=(salt,key,info,size)=>Buffer.from(hkdfSync('sha256',key,salt,info,size))
    const salt=body.subarray(0,16),sender=body.subarray(21,86),data=body.subarray(86)
    const key=hkdf(auth,keys.computeSecret(sender),Buffer.concat([Buffer.from('WebPush: info\0'),keys.getPublicKey(),sender]),32)
    const open=createDecipheriv('aes-128-gcm',hkdf(salt,key,'Content-Encoding: aes128gcm\0',16),hkdf(salt,key,'Content-Encoding: nonce\0',12))
    open.setAuthTag(data.subarray(-16))
    const text=Buffer.concat([open.update(data.subarray(0,-16)),open.final()]).toString()
    assert.equal(text.at(-1),'\x02')
    return JSON.parse(text.slice(0,-1))
  }
  const push=async(url,{headers,body})=>{
    const target=phones.get(url),[,token,key]=headers.Authorization.match(/^vapid t=(.+), k=(.+)$/)
    const [head,claims,signature]=token.split('.'),point=Buffer.from(key,'base64url')
    const jwk={kty:'EC',crv:'P-256',x:point.subarray(1,33).toString('base64url'),y:point.subarray(33).toString('base64url')}
    assert.ok(verify('sha256',Buffer.from(head+'.'+claims),{key:createPublicKey({key:jwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')))
    assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,'https://fcm.googleapis.com')
    got.push({to:target.name,ttl:headers.TTL,topic:headers.Topic,...read(body,target)})
    return new Response(null,{status})
  }
  const start=async()=>{
    server=createServer([],{database:file,push,pushDelay:120})
    await new Promise(done=>server.listen(port,'127.0.0.1',done))
    port=server.address().port
  }
  const stop=()=>{server.closeAllConnections();return new Promise(done=>server.close(done))}
  t.after(async()=>{if(server.listening)await stop();unlinkSync(file);rmdirSync(dir)})
  const call=async(data,cookie='')=>{
    const res=await fetch('http://127.0.0.1:'+port+'/account',{method:'POST',headers:{'content-type':'application/json',connection:'close',cookie},body:JSON.stringify(data)})
    const set=res.headers.get('set-cookie')
    return {status:res.status,body:res.ok?await res.json():await res.text(),cookie:set?.split(';')[0],age:Number(set?.match(/Max-Age=(\d+)/)?.[1])}
  }
  const settle=()=>new Promise(done=>setTimeout(done,80))
  const take=async()=>{await settle();return got.splice(0).map(({to,kind,name})=>[to,kind,name].filter(Boolean).join(' ')).sort()}
  await start()
  const a=await call({op:'register',login:'caller',pass:'password-1',nick:'小明'}),b=await call({op:'register',login:'callee',pass:'password-1',nick:'B'})
  const [from,to]=[a.body.me.id,b.body.me.id],second=(await call({op:'login',login:'callee',pass:'password-1'})).cookie
  const asA=(op,data)=>call({op,viewer:from,...data},a.cookie),asB=(op,data,cookie=b.cookie)=>call({op,viewer:to,...data},cookie)
  await asA('friends',{action:'request',handle:'callee'})
  await asB('friends',{action:'approve',target:from})
  const dial=async()=>{const r=await asA('call',{action:'dial',target:to});assert.equal(r.status,200,r.body);return r.body.call}
  let ringing=await dial()
  assert.equal(ringing.ring,30000)
  await asA('call',{action:'end',call:ringing.id})
  assert.deepEqual(await take(),[],'nothing is sent before push is switched on')

  const good=phone('phone')
  for(const endpoint of ['https://127.0.0.1/x','http://fcm.googleapis.com/x','https://fcm.googleapis.com.example.org/x','https://fcm.googleapis.com:8443/x'])
    assert.equal((await asB('push',{action:'on',subscription:{...good,endpoint}})).status,400,endpoint)
  assert.equal((await asB('push',{action:'on',subscription:{...good,keys:{...good.keys,p256dh:Buffer.alloc(65,4).toString('base64url')}}})).status,400)
  const on=await asB('push',{action:'on',subscription:good})
  assert.deepEqual([on.status,on.age,on.cookie],[200,2592000,b.cookie],'the login lasts 30 days')
  await asB('push',{action:'on',subscription:phone('tablet')},second)
  assert.equal((await asB('state')).status,200,'a long login is not ended by timer overflow')

  ringing=await dial()
  assert.equal(ringing.ring,45000)
  await settle()
  assert.ok(got.every(m=>m.ttl==='45'&&m.topic===ringing.id))
  assert.deepEqual(await take(),['phone call 小明','tablet call 小明'])
  await asA('call',{action:'end',call:ringing.id})
  assert.deepEqual(await take(),['phone missed 小明','tablet missed 小明'])
  ringing=await dial();await take()
  await asB('call',{action:'end',call:ringing.id})
  assert.deepEqual(await take(),['tablet handled 小明'],'declining clears the other devices only')
  ringing=await dial();await take()
  await asB('call',{action:'answer',call:ringing.id})
  assert.deepEqual(await take(),['tablet handled 小明'])
  await asA('call',{action:'end',call:ringing.id})
  assert.deepEqual(await take(),[],'an answered call is not reported as missed')
  await asB('push',{action:'on',subscription:good,quiet:true})
  ringing=await dial()
  assert.deepEqual(await take(),['tablet call 小明'],'do not disturb is respected')
  await asA('call',{action:'end',call:ringing.id});await take()
  await asB('push',{action:'on',subscription:good})

  // Offline for hours: still reachable, with the same key, and use extends the login
  await stop()
  const db=new DatabaseSync(file)
  db.prepare('UPDATE logins SET seen=? WHERE account=?').run(Date.now()-7200000,to)
  db.prepare('UPDATE logins SET until=? WHERE account=?').run(Date.now()+5*86400000,to)
  db.close()
  await start()
  assert.equal((await asA('friends',{})).body.contacts[0].online,false)
  ringing=await dial()
  assert.deepEqual(await take(),['phone call 小明','tablet call 小明'])
  await asA('call',{action:'end',call:ringing.id});await take()
  assert.equal((await asB('push',{action:'key'})).body.key,on.body.key)
  assert.equal((await asB('push',{action:'on',subscription:good})).age,2592000)
  const late=await asB('state',{},second)
  assert.deepEqual([late.age,late.cookie],[2592000,second],'ordinary use extends a push login')
  await asB('friends',{action:'presence',mode:'invisible',signature:''})
  assert.equal((await asA('call',{action:'dial',target:to})).status,409,'invisible stays unreachable')
  await asB('friends',{action:'presence',mode:'online',signature:''})

  assert.deepEqual((await asB('push',{action:'test'})).body,{sent:true})
  assert.equal((await asB('push',{action:'test'})).status,429)
  assert.deepEqual(await take(),['phone test'])
  await call({op:'logout'},second)
  assert.equal((await asB('push',{action:'off'})).age,86400,'switching off returns to a one day login')
  await asB('push',{action:'on',subscription:good})
  status=410
  ringing=await dial();await settle()
  await asA('call',{action:'end',call:ringing.id})
  assert.deepEqual(await take(),['phone call 小明'],'logged out and expired addresses get nothing more')
  assert.equal((await asB('push',{action:'key'})).body.on,false)

  // Every unanswered call left a line in the private chat; declined ones count as read
  status=201
  let thread=(await asB('friends',{action:'thread',target:from})).body
  assert.ok(thread.messages.length>5&&thread.messages.every(m=>m.call==='missed'&&m.sender===from))
  assert.equal(thread.unread,thread.messages.length-1)
  const contact=async()=>(await asB('friends',{})).body.contacts[0]
  assert.equal((await contact()).missed,true)
  const mid=thread.messages[0].mid
  for(const operation of ['edit','remove'])assert.equal((await asA('friends',{action:'change',target:to,mid,operation,text:'x'})).status,403)
  await asB('friends',{action:'markAllRead',target:from})
  assert.equal((await contact()).missed,false)

  // Private messages: only when switched on, unread after a moment, and not muted
  const pause=()=>new Promise(done=>setTimeout(done,300)),say=()=>asA('friends',{action:'send',target:to,text:'hi'})
  await asB('push',{action:'on',subscription:good})
  await say();await pause()
  assert.deepEqual(await take(),[],'calls only')
  await asB('push',{action:'on',subscription:good,dm:true})
  await asB('friends',{action:'markAllRead',target:from})
  // The first message above started the one-minute pause for this friend, so start afresh
  await stop();await start()
  await say()
  await asB('friends',{action:'markAllRead',target:from});await pause()
  assert.deepEqual(await take(),[],'read in time')
  await asB('friends',{action:'settings',target:from,alias:'',muted:true})
  await say();await pause()
  assert.deepEqual(await take(),[],'muted friend')
  await asB('friends',{action:'settings',target:from,alias:'',muted:false})
  await say();await say();await pause()
  assert.equal(got[0].unread,3)
  assert.equal(got[0].from,from)
  assert.deepEqual(await take(),['phone dm 小明'],'several messages give one notice')
  await say();await pause()
  assert.deepEqual(await take(),[],'at most one a minute')
})

test('desktop logins last 30 days and renew with use',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-login-')),file=join(dir,'test.sqlite')
  let server,port=0
  const start=async()=>{
    server=createServer([],{database:file})
    await new Promise(done=>server.listen(port,'127.0.0.1',done))
    port=server.address().port
  }
  const stop=()=>{server.closeAllConnections();return new Promise(done=>server.close(done))}
  t.after(async()=>{if(server.listening)await stop();unlinkSync(file);rmdirSync(dir)})
  const call=async(data,agent,cookie='')=>{
    const res=await fetch('http://127.0.0.1:'+port+'/account',{method:'POST',headers:{'content-type':'application/json',connection:'close','user-agent':agent,cookie},body:JSON.stringify(data)})
    const set=res.headers.get('set-cookie')
    return {body:await res.json(),cookie:set?.split(';')[0],age:Number(set?.match(/Max-Age=(\d+)/)?.[1])}
  }
  const edge='Mozilla/5.0 (Windows NT 10.0) Chrome/140 Edg/140',desktop=edge+' EchoDesktop/1',month=2592000
  const account={login:'desk',pass:'password-1',nick:'D'}
  await start()
  const app=await call({op:'register',...account},desktop),web=await call({op:'login',...account},edge)
  assert.deepEqual([app.age,web.age],[month,86400])
  assert.ok(Number.isNaN((await call({op:'state'},desktop,app.cookie)).age),'a fresh login is not renewed on every request')
  const age=async days=>{
    await stop()
    const db=new DatabaseSync(file)
    db.prepare('UPDATE logins SET until=?').run(Date.now()+days*86400000)
    db.close()
    await start()
  }
  await age(.5)
  const used=await call({op:'state'},desktop,app.cookie)
  assert.deepEqual([used.body.me.login,used.age,used.cookie],['desk',month,app.cookie])
  assert.ok(Number.isNaN((await call({op:'state'},edge,web.cookie)).age),'a browser login still ends after a day')
  await age(-1)
  assert.equal((await call({op:'state'},desktop,app.cookie)).body.me,null,'an unused login does end')
})

test('unread numbers always match a full recount',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'echo-unread-')),file=join(dir,'test.sqlite')
  const open=()=>directory(file,false,undefined,undefined,undefined,{list:()=>[]})
  let book=open()
  const db=new DatabaseSync(file)
  t.after(()=>{book.close();db.close();unlinkSync(file);rmdirSync(dir)})
  const people=[]
  const ask=async(person,data)=>{
    const res={setHeader:(name,value)=>{if(name==='Set-Cookie')person.cookie=value.split(';')[0]}}
    return book.api({headers:{cookie:person.cookie},socket:{localPort:1,remoteAddress:'127.0.0.1'}},res,{viewer:person.id,...data})
  }
  for(const login of ['anna','bert','cleo']){
    const person={login};people.push(person)
    person.id=(await ask(person,{op:'register',login,nick:login,pass:'password-1'})).me.id
  }
  const [anna,bert]=people
  const made=await ask(anna,{op:'create',label:'Test'}),space=made.selected,channel=made.spaces[0].channels[0].id
  for(const person of people.slice(1))await ask(person,{op:'accept',invite:made.spaces[0].invite})
  await ask(anna,{op:'friends',action:'request',handle:'bert'})
  await ask(bert,{op:'friends',action:'approve',target:anna.id})
  const pair=[anna.id,bert.id].sort().join(':')
  const recount=person=>{
    const through=db.prepare('SELECT through FROM channel_reads WHERE channel=? AND account=?').get(channel,person.id)?.through||0
    const marked=db.prepare('SELECT marked FROM channel_unread_marks WHERE channel=? AND account=?').get(channel,person.id)?.marked??null
    const rows=db.prepare('SELECT id,extras FROM messages WHERE channel=? AND id>? ORDER BY id').all(channel,through)
      .map(row=>({id:row.id,...JSON.parse(row.extras)})).filter(m=>!m.removed&&(m.author!==person.id||m.id===marked))
    return {unread:rows.length,firstUnread:rows[0]?.id??null,mentions:rows.filter(m=>m.mentions?.includes(person.login)).length}
  }
  const recountPrivate=(person,other)=>{
    const marked=db.prepare('SELECT marked FROM private_unread_marks WHERE pair=? AND account=?').get(pair,person.id)?.marked??null
    return db.prepare('SELECT id,sender,unread,extras FROM private_messages WHERE pair=?').all(pair)
      .filter(m=>(m.sender===other.id&&m.unread||m.id===marked)&&!JSON.parse(m.extras).removed).length
  }
  let seed=7
  const pick=n=>(seed=(seed*48271)%2147483647)%n,sent=[],told=[]
  const quietly=async run=>{try{await run()}catch(e){if(!e.status)throw e}}
  for(let step=0;step<500;step++){
    const person=people[pick(3)],friend=people[pick(2)],other=friend===anna?bert:anna
    const mid=sent[pick(sent.length||1)],note=told[pick(told.length||1)]
    const action=pick(14)
    if(action<4)sent.push(book.record(channel,person.login,['hi','@bert hello','@cleo @anna'][pick(3)],person.id).mid)
    else if(action===4&&mid)await quietly(()=>book.change('channel_msg',channel,person.id,{mid,operation:'remove'}))
    else if(action===5&&mid)await quietly(()=>book.change('channel_msg',channel,person.id,{mid,operation:'edit',text:'@anna edited'}))
    else if(action===6&&mid)book.markRead(channel,person.id,mid,db.prepare('SELECT readVersion v FROM channel_unread_marks WHERE channel=? AND account=?').get(channel,person.id)?.v||0)
    else if(action===7&&mid)await quietly(()=>book.markChannelUnread(channel,person.id,mid))
    else if(action===8&&!pick(3))await ask(person,{op:'channelReadAll',channel})
    else if(action<11){
      const page=await ask(friend,{op:'friends',action:'send',target:other.id,text:'note'})
      told.push(page.messages.at(-1).mid)
    }
    else if(action===11&&note)await quietly(()=>ask(friend,{op:'friends',action:'markUnread',target:other.id,mid:note}))
    else if(action===12&&note)await quietly(()=>ask(friend,{op:'friends',action:'change',target:other.id,mid:note,operation:'remove'}))
    else if(action===13&&!pick(3))await ask(friend,{op:'friends',action:'markAllRead',target:other.id})
    if(step===250){book.close();book=open()}
    for(const reader of people){
      const {unread,firstUnread,mentions}=(await ask(reader,{op:'roster',space})).channels[0]
      assert.deepEqual({unread,firstUnread,mentions},recount(reader),'channel, step '+step+' action '+action)
    }
    for(const [reader,writer] of [[anna,bert],[bert,anna]])
      assert.equal((await ask(reader,{op:'friends'})).contacts[0].unread,recountPrivate(reader,writer),'private, step '+step+' action '+action)
  }
  const count=(table,flag)=>db.prepare(`SELECT count(*) n FROM ${table} WHERE json_extract(extras,?)=1`).get('$.'+flag).n
  assert.ok(sent.length>50&&told.length>30&&count('messages','removed')>5&&count('messages','edited')>5&&count('private_messages','removed')>5)
})
