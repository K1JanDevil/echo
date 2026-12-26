import http from 'node:http'
import {directory,modify} from './directory.mjs'
import https from 'node:https'
import {randomBytes,createHmac,timingSafeEqual,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {pathToFileURL} from 'node:url'

const token=()=>randomBytes(18).toString('base64url')
const scripts=['account','security','channels','community','dashboard','discovery','space-tools','friends','calls','base','settings','session','peers','screen','voice','mic','audio-settings','levels','room','chat','storage','inbox','web','main']
const files=new Map([['/','index.html'],['/css/style.css','css/style.css'],['/sw.js','sw.js'],
  ...scripts.map(name=>['/js/'+name+'.js','js/'+name+'.js']),
  ['/manifest.webmanifest','manifest.webmanifest'],...['icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'].map(name=>['/icons/'+name,'icons/'+name])])
const types={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',webmanifest:'application/manifest+json; charset=utf-8',png:'image/png'}
const safe=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n
const hash=value=>createHash('sha256').update(value).digest()
const packed=new Map()
// Compresses each file once and again only after it changes on disk
function pack(path,content){
  const last=packed.get(path)
  if(last?.content.equals(content))return last
  const zipped=/\.png$/.test(path)?null:gzipSync(content)
  const entry={content,zipped,tag:'W/"'+hash(content).toString('base64url')+'"'}
  packed.set(path,entry)
  return entry
}
const maxUpload=5*1024*1024
// Names this version of the page files, so open pages can tell when they are out of date
const build=createHash('sha256')
for(const file of files.values())build.update(readFileSync(new URL(file,import.meta.url)))
const buildTag=build.digest('base64url').slice(0,16)
const played=track=>track&&{...track,elapsed:Date.now()-track.started}
function mediaType(bytes){
  const prefix=bytes.subarray(0,12).toString('hex')
  if(prefix.startsWith('89504e470d0a1a0a'))return 'image/png'
  if(prefix.startsWith('ffd8ff'))return 'image/jpeg'
  if(prefix.startsWith('52494646')&&prefix.endsWith('57454250'))return 'image/webp'
  if(/^47494638(37|39)61/.test(prefix))return 'image/gif'
  return 'application/octet-stream'
}
export function createServer(iceServers=[],{tls,password='',turnSecret='',turnUrls=[],turnTtl=3600,database=':memory:',push,pushDelay=8000}={}){
  if(!Array.isArray(iceServers)||!Array.isArray(turnUrls)||Boolean(turnSecret)!==Boolean(turnUrls.length))
    throw Error('检查 ICE_SERVERS、TURN_SECRET 和 TURN_URLS 配置')
  if(turnUrls.some(url=>typeof url!=='string'||!/^turns?:[^\s]+$/.test(url)))throw Error('TURN_URLS 需要 turn: 或 turns: 地址')
  const digest=hash(password)
  const accounts=directory(database,!!tls,(space,account)=>{
    for(const m of sessions.values())if(m.space===space&&m.account===account){
      m.send({type:'removed',space})
      m.close()
    }
  },call=>{
    const group=rooms.get('direct:'+call)
    if(!group)return
    for(const m of group.members.values()){
      m.send({type:'callEnded'})
      m.close()
    }
  },(channel,matches,silenced)=>{
    const group=rooms.get('channel:'+channel)
    if(!group)return
    for(const m of group.members.values()){
      if(!matches(m.account))continue
      if(silenced===undefined){
        m.send({type:'accessChanged'})
        m.close()
      }else{
        m.user.silenced=silenced
        m.user.muted=true
        m.broadcast({type:'silence',id:m.user.id,silenced})
      }
    }
  },{
    push,pushDelay,
    attachmentRemoved(channel,mid,fileId){
      const group=rooms.get('channel:'+channel)
      if(group?.music?.id===fileId)clearMusic(group)
      const peers=group?.members
      for(const member of peers?.values()||[])member.send({type:'attachmentRemoved',mid,fileId})
    },
    revoke(device){
      for(const member of sessions.values())if(member.device===device){
        member.send({type:'signedOut'})
        member.close()
      }
    },
    count(channel){return rooms.get('channel:'+channel)?.members.size||0},
    inChannel(channel,device){
      const members=rooms.get('channel:'+channel)?.members
      return [...members?.values()||[]].some(member=>member.device===device)
    },
    list(channel,manager,byAccount){
      const peers=rooms.get('channel:'+channel)?.members
      return Array.from(peers?.values()||[],({account,user})=>({
        name:user.name,badges:byAccount.get(account)||[],muted:user.muted,silenced:user.silenced,...(manager?{account,peer:user.id}:{})
      }))
    },
    move(source,target,peer,destination){
      const member=rooms.get('channel:'+source)?.members.get(peer)
      const peers=rooms.get('channel:'+destination.id)?.members
      const conflict=message=>{throw Object.assign(new Error(message),{status:409})}
      if(!member||member.account!==target)conflict('该成员已离开，请刷新')
      if(peers?.size>=destination.capacity)conflict('目标频道已满')
      if(peers&&[...peers.values()].some(m=>m.account===target))conflict('该成员已在目标频道')
      member.send({type:'moved',destination:{...destination,access:'open'}})
      member.close()
    }
  })
  // Open pages wait here and are answered as soon as something they show has changed
  const waits=new Set(),reading=new Set(['wait','roster','state','discover','audit','unreadInbox','storage'])
  let nudged=null
  function clearMusic(group){
    group.music=null
    for(const member of group.members.values())member.send({type:'music',track:null})
  }
  function nudge(){
    if(nudged||!waits.size)return
    nudged=setTimeout(()=>{
      nudged=null
      for(const wait of waits)wait.check()
    },40)
  }
  async function pageVersion(req,res,{viewer,space}){
    const parts=[JSON.stringify(await accounts.api(req,res,{op:'friends',viewer}))]
    if(space!==undefined){
      try{parts.push(JSON.stringify(await accounts.api(req,res,{op:'roster',viewer,space,people:false})))}
      catch(e){
        if(!e.status)throw e
        parts.push('refused '+e.status)
      }
    }
    return hash(parts.join('\n')).toString('base64url')
  }
  async function waitForChange(req,res,data){
    let version=await pageVersion(req,res,data)
    if(version!==data.known){
      if(data.known===undefined)return version
      // Already changed again: let a busy moment settle so that one answer covers it
      await new Promise(done=>setTimeout(done,400))
      if(res.destroyed)return null
      version=await pageVersion(req,res,data)
      if(version!==data.known)return version
    }
    const device=accounts.device(req)
    const own=[...waits].filter(wait=>wait.device===device)
    if(own.length>=4)own[0].done(null)
    return new Promise((resolve,reject)=>{
      let busy=false,again=false
      const finish=(settle,value)=>{
        clearInterval(timer)
        clearTimeout(limit)
        if(waits.delete(wait))settle(value)
      }
      const wait={device,done:value=>finish(resolve,value),async check(){
        if(busy){again=true;return}
        busy=true
        try{
          do{
            again=false
            const next=await pageVersion(req,res,data)
            if(next!==data.known)return wait.done(next)
          }while(again&&waits.has(wait))
        }catch(e){finish(reject,e)}
        finally{busy=false}
      }}
      waits.add(wait)
      // Presence and unanswered calls run out by time alone, without a request to announce it
      const timer=setInterval(wait.check,5000),limit=setTimeout(()=>wait.done(null),20000)
      res.once('close',()=>wait.done(null))
    })
  }
  const joins=new Map(),authAttempts=new Map()
  function credentials(id){
    if(!turnSecret)return iceServers
    const username=(Math.floor(Date.now()/1000)+turnTtl)+':'+id
    const credential=createHmac('sha1',turnSecret).update(username).digest('base64')
    return [...iceServers,{urls:turnUrls,username,credential}]
  }
  const rooms=new Map(), sessions=new Map()
  const transient=new Map(), uploads=new Map()
  let uploading=0, held=0
  function forget(id){
    const entry=transient.get(id)
    if(!entry)return
    transient.delete(id)
    held-=entry.bytes.length
  }
  function dropEntry(group,mid){
    const item=group.log.get(mid)
    if(!item)return
    group.log.delete(mid)
    if(item.fid)forget(item.fid)
  }
  function expireFile(id){
    const entry=transient.get(id)
    if(!entry)return
    const {group,mid}=entry
    if(group&&mid&&group.log.get(mid)?.fid===id){
      dropEntry(group,mid)
      for(const m of group.members.values())m.send({type:'changed',mid,removed:true})
    }else forget(id)
  }
  function syncProfile(me){
    for(const group of rooms.values()){
      let changed=false
      for(const m of group.members.values())if(m.account===me.id){
        Object.assign(m.user,{name:me.nick,color:me.color,photo:me.photo})
        changed=true
      }
      if(changed)for(const m of group.members.values())m.send({type:'profile',id:me.id,name:me.nick,color:me.color,photo:me.photo})
    }
  }
  const handler=async(req,res)=>{
    const end=(code,msg='')=>{res.writeHead(code);res.end(msg)}
    res.setHeader('Cache-Control','no-store, no-transform')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('X-Content-Type-Options','nosniff')
    try{
      if(req.method==='GET'&&files.has(req.url)){
        const file=files.get(req.url)
        res.setHeader('Content-Type',types[file.split('.').pop()])
        let content=readFileSync(new URL(file,import.meta.url))
        const gated=password&&req.url==='/'
        if(req.url==='/')content=Buffer.from(content.toString('utf8').replace('<html lang="zh-CN">',`<html lang="zh-CN" data-build="${buildTag}"${gated?' data-locked':''}>`))
        const {zipped,tag}=pack((gated?'locked:':'')+file,content)
        // Browsers keep a copy but check it on every visit, so updates still show at once
        res.setHeader('Cache-Control','no-cache, no-transform')
        res.setHeader('ETag',tag)
        res.setHeader('Vary','Accept-Encoding')
        if(req.headers['if-none-match']===tag)return end(304)
        if(!zipped||!/\bgzip\b/.test(req.headers['accept-encoding']||''))return res.end(content)
        res.setHeader('Content-Encoding','gzip')
        return res.end(zipped)
      }
      if(req.method!=='POST')return end(404)
      if(req.url==='/upload')res.once('finish',nudge)
      if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return end(403)
      if(req.url==='/upload'&&req.headers['content-type']==='application/octet-stream'){
        let uploader='',counted=false
        try{
          const meta=JSON.parse(decodeURIComponent(req.headers['x-echo-file']))
          if(!safe(meta.filename,120)||/[\\/\x00-\x1f\x7f\u202a-\u202e]/u.test(meta.filename)||
            !/\.(png|jpe?g|gif|webp|pdf|txt|md|csv|docx|xlsx|pptx|zip|mp3|wav|mp4|webm)$/i.test(meta.filename))
            return end(400,'不支持此文件类型或文件名')
          if(typeof meta.text!=='string'||meta.text.length>500)return end(400,'说明最多 500 个字符')
          const member=sessions.get(meta.key)
          if(meta.key!==undefined&&(!member||member.direct))return end(403,'当前会话不可用')
          const account=member?.account||accounts.whoami(req)
          if(!member&&!account)return end(401,'请重新登录')
          if(member?.user.silenced)return end(403,'已被频道禁言')
          uploader=member?.key||account
          if((uploads.get(uploader)||0)>=4||uploading>=32)return end(429,'正在处理其他上传，请稍后重试')
          uploads.set(uploader,(uploads.get(uploader)||0)+1)
          uploading++
          counted=true
          req.setTimeout(20000,()=>req.destroy(Object.assign(new Error('上传超时'),{status:408})))
          const parts=[]
          let size=0
          for await(const chunk of req){
            size+=chunk.length
            if(size>maxUpload)return end(413,'文件不能超过 5 MB')
            parts.push(chunk)
          }
          if(!size)return end(400,'不能发送空文件')
          if(meta.key!==undefined&&sessions.get(meta.key)!==member)return end(403,'当前会话不可用')
          const bytes=Buffer.concat(parts,size)
          const file={id:token(),filename:meta.filename,size,mime:mediaType(bytes)}
          let saved
          if(member&&!member.channel){
            const group=member.group
            while(held+size>64*1024*1024&&transient.size)expireFile(transient.keys().next().value)
            transient.set(file.id,{bytes,group,mid:null})
            held+=size
          }else saved=accounts.saveFile(req,member,meta,file,bytes)
          if(member)member.publish(meta.text,meta.reply,file,saved)
          return end(200,JSON.stringify(file))
        }catch(e){return end(e.status||400,e.status?e.message:'上传失败，请检查附件')}
        finally{
          if(counted){
            const left=(uploads.get(uploader)||1)-1
            if(left>0)uploads.set(uploader,left)
            else uploads.delete(uploader)
            uploading--
          }
        }
      }
      if(req.headers['content-type']!=='application/json')return end(404)
      let body=''
      req.setEncoding('utf8')
      for await(const part of req){
        body+=part
        if(body.length>32000)return end(413)
      }
      const data=JSON.parse(body)
      if(!data||typeof data!=='object')return end(400)
      if(req.url==='/download'){
        if(typeof data.id!=='string')return end(400)
        const temp=transient.get(data.id)
        const bytes=temp?(temp.group===sessions.get(data.key)?.group?temp.bytes:null):accounts.download(req,data.id,sessions.get(data.key))
        if(!bytes)return end(404,'文件已过期或无权访问')
        res.setHeader('Content-Type','application/octet-stream')
        res.setHeader('Content-Disposition','attachment')
        return end(200,bytes)
      }
      const quiet=req.url==='/history'||req.url==='/bot'||req.url==='/event'&&data.type==='signal'||
        req.url==='/account'&&(reading.has(data.op)||data.op==='friends'&&!data.action)
      if(!quiet)res.once('finish',nudge)
      const auth=req.url==='/account'&&['login','register'].includes(data.op)
      const changing=req.url==='/account'&&data.op==='security'&&data.action==='password'
      const now=Date.now()
      if(auth||changing||req.url==='/join'){
        const attempts=auth||changing?authAttempts:joins
        const address=req.socket.remoteAddress
        for(const [key,limit] of attempts)if(limit.until<=now)attempts.delete(key)
        const limit=attempts.get(address)??{count:0,until:now+60000}
        if(limit.count>=20||attempts.size>=4096&&!attempts.has(address)){
          res.setHeader('Retry-After',Math.ceil((limit.until-now)/1000))
          return end(429,'请求过于频繁，请稍后重试')
        }
        limit.count++
        attempts.set(address,limit)
        if(!changing&&(auth||(data.channel===undefined&&data.call===undefined))&&password&&(typeof data.password!=='string'||!timingSafeEqual(digest,hash(data.password))))return end(401,'服务器口令不正确')
      }
      if(req.url==='/bot'){
        try{
          const result=accounts.botAction(req,data)
          nudge()
          res.setHeader('Content-Type','application/json')
          return end(200,JSON.stringify(result))
        }catch(error){return end(error.status||500,error.status?error.message:'机器人操作失败')}
      }
      if(req.url==='/account'){
        try{
          if(data.op==='wait'){
            const version=await waitForChange(req,res,data)
            if(res.destroyed)return
            if(!version)return end(204)
            res.setHeader('Content-Type','application/json')
            return end(200,JSON.stringify({version}))
          }
          const state=await accounts.api(req,res,data)
          if(data.op==='spaceTools'&&data.action==='config'&&!state.music){
            for(const group of rooms.values())if(group.music&&[...group.members.values()].some(member=>member.space===data.space))clearMusic(group)
          }
          if(data.op==='profile'&&state?.me)syncProfile(state.me)
          res.setHeader('Content-Type','application/json')
          const text=JSON.stringify(state)
          if(data.op==='roster'||data.op==='friends'&&!data.action){
            const version=hash(text).toString('base64url')
            res.setHeader('X-Echo-Version',version)
            if(data.known===version)return end(204)
          }
          return end(200,text)
        }catch(e){
          if(e.retryAfter){
            res.setHeader('Retry-After',e.retryAfter)
            res.setHeader('X-Echo-Limit','login')
          }
          return end(e.status||500,e.status?e.message:'暂时无法完成操作')
        }
      }
      if(req.url==='/join'){
        const direct=data.call!==undefined
        const fixed=data.channel!==undefined
        if(direct&&fixed)return end(400)
        let channel
        try{channel=direct?accounts.enterCall(req,data.call):fixed?await accounts.channel(req,data.channel,data.password):null}
        catch(e){return end(e.status||500,e.status?e.message:'无法进入频道')}
        const device=accounts.device(req)
        if((fixed||direct)&&(!channel||!device))return end(403)
        const room=direct?'direct:'+data.call:fixed?'channel:'+data.channel:data.room
        const {name,title}=channel||data
        if(!direct&&!fixed&&(typeof room!=='string'||!/^[\w-]{24}$/.test(room)||!safe(name,24)||!safe(title,36)))return end(400)
        const group=rooms.get(room)??{title:title.trim(),members:new Map(),log:new Map()}
        const peers=group.members
        if(peers.size>=(channel?.capacity??6)||sessions.size>=120)return end(409,'房间或服务器已满')
        if(res.destroyed)return
        if(direct)channel.connect()
        rooms.set(room,group)
        const id=token(),key=token(),user={id,account:fixed?channel.account:undefined,name:name.trim(),muted:true,silenced:!!channel?.silenced,color:channel?.color,photo:channel?.photo}
        res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Accel-Buffering':'no'})
        const send=event=>{
          if(res.writableLength>262144)return res.destroy()
          res.write(JSON.stringify(event)+'\n')
        }
        const broadcast=event=>{for(const member of peers.values())member.send(event)}
        const close=()=>{
          if(!sessions.delete(key))return
          peers.delete(id)
          clearInterval(timer)
          clearInterval(renew)
          broadcast({type:'left',id})
          if(!peers.size){
            rooms.delete(room)
            for(const {fid} of group.log.values())if(fid)forget(fid)
          }
          if(direct)channel.end()
          res.end()
          nudge()
        }
        const timer=setInterval(()=>send({type:'ping'}),12000)
        // Reissue relay credentials at three quarters of their lifetime so they never lapse mid-call
        const renew=turnSecret?setInterval(()=>send({type:'ice',iceServers:credentials(id)}),turnTtl*750):undefined
        res.on('close',close)
        send({type:'welcome',key,id,title:channel?title:group.title,self:user,through:channel?.through,history:channel?.history,
          hasMore:channel?.hasMore,pinCount:channel?.pinCount,counts:channel?.counts,music:played(group.music),iceServers:credentials(id),users:Array.from(peers.values(),p=>p.user)})
        broadcast({type:'joined',user})
        const {log}=group
        function publish(text,reply,file,saved){
          if(!saved&&fixed)saved=accounts.record(data.channel,user.name,text,channel.account,reply)
          if(!saved){
            saved={mid:token(),author:id,created:Date.now(),reply:log.has(reply)?reply:undefined}
            log.set(saved.mid,{meta:saved,fid:file?.id})
            if(file?.id&&transient.has(file.id))transient.get(file.id).mid=saved.mid
            while(log.size>200)dropEntry(group,log.keys().next().value)
          }
          broadcast({type:'chat',id,name:user.name,text,file,...saved})
        }
        const member={key,device,send,close,user,peers,broadcast,publish,log,group,since:now,count:0,direct,channel:data.channel,space:channel?.space,account:channel?.account}
        peers.set(id,member)
        sessions.set(key,member)
        nudge()
        return
      }
      if(!['/event','/change','/read','/history','/unread'].includes(req.url))return end(404)
      const member=sessions.get(data.key)
      if(!member)return end(req.url==='/event'&&data.type==='leave'?204:401)
      const {user,peers,broadcast}=member
      const {type,to,signal,text,muted}=data
      if(Date.now()-member.since>=10000){member.since=Date.now();member.count=0}
      if((req.url!=='/event'||type!=='leave')&&++member.count>240)return end(429)
      if(req.url==='/history'){
        if(!member.channel||!member.device||member.device!==accounts.device(req))return end(403)
        if(data.pins!==undefined&&typeof data.pins!=='boolean')return end(400)
        try{
          const page=data.around===undefined
            ?accounts.channelPage(member.channel,member.account,data)
            :{messages:accounts.messageContext('channel_msg',member.channel,data.around)}
          res.setHeader('Content-Type','application/json')
          return end(200,JSON.stringify(page))
        }catch(e){return end(e.status||500,e.status?e.message:'读取消息失败')}
      }
      if(req.url==='/read')return end(accounts.markRead(member.channel,member.account,data.through,data.readVersion))
      if(req.url==='/unread'){
        if(!member.channel||!member.device||member.device!==accounts.device(req))return end(403)
        try{
          const updated=accounts.markChannelUnread(member.channel,member.account,data.mid)
          res.setHeader('Content-Type','application/json')
          return end(200,JSON.stringify(updated))
        }catch(error){return end(error.status||500,error.status?error.message:'无法标为未读')}
      }
      if(user.silenced&&(req.url==='/change'||type==='chat'||type==='mute'&&!muted||type==='signal'&&signal?.screen===true))return end(403,'已被频道禁言')
      if(req.url==='/change'){
        if(member.direct)return end(403)
        try{
          const {mid}=data
          let patch
          if(member.channel)patch=accounts.change('channel_msg',member.channel,member.account,data)
          else{
            const item=member.log.get(mid)
            if(!item)return end(404,'消息已过期')
            patch=item.meta=modify(item.meta,user.id,data)
            if(patch.removed&&item.fid)forget(item.fid)
            if(data.operation==='edit')patch={...patch,text:data.text.trim()}
          }
          if(patch.removed&&member.group.music?.mid===mid)clearMusic(member.group)
          broadcast({type:'changed',mid,...patch})
          return end(204)
        }catch(e){return end(e.status||500,e.status?e.message:'修改失败')}
      }
      if(type==='leave')member.close()
      else if(type==='mute'&&typeof muted==='boolean'){
        user.muted=muted
        broadcast({type,id:user.id,muted})
      }else if(type==='chat'&&safe(text,500)){
        if(member.direct)return end(403)
        member.publish(text.trim(),data.reply)
      }else if(type==='music'){
        if(!member.device||member.device!==accounts.device(req))return end(403)
        try{
          member.group.music=accounts.musicAction(member,data.file)
          broadcast({type,track:played(member.group.music)})
        }catch(error){return end(error.status||500,error.status?error.message:'无法播放音乐')}
      }else if(type==='signal'&&signal&&to!==user.id){
        peers.get(to)?.send({type,id:user.id,signal})
      }else return end(400)
      end(204)
    }catch{if(!res.headersSent)end(400);else res.destroy()}
  }
  const server=tls?https.createServer(tls,handler):http.createServer(handler)
  server.once('close',()=>{
    clearTimeout(nudged)
    for(const wait of waits)wait.done(null)
    accounts.close()
  })
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8787)
  const {TLS_CERT,TLS_KEY,ECHO_PASSWORD:password='',TURN_SECRET:turnSecret,TURN_URLS}=process.env
  const tls=TLS_CERT||TLS_KEY?{cert:readFileSync(TLS_CERT),key:readFileSync(TLS_KEY)}:null
  if(!['localhost','127.0.0.1','::1'].includes(host)&&(!tls||password.trim().length<16))
    throw Error('对外监听需要 TLS_CERT、TLS_KEY 和至少 16 个字符的 ECHO_PASSWORD')
  if(turnSecret&&!password)throw Error('使用 TURN 临时凭证需要 ECHO_PASSWORD')
  createServer(JSON.parse(process.env.ICE_SERVERS||'[]'),{tls,password,turnSecret,turnUrls:JSON.parse(TURN_URLS||'[]'),database:process.env.ECHO_DB||'echo.sqlite'})
    .listen(port,host,()=>console.log('Echo '+(tls?'https':'http')+'://'+host+':'+port))
}
