// Web Push: tells a phone about a call while Echo is closed.
// Messages are encrypted for the receiving browser (RFC 8291) and signed with this server's own key (RFC 8292).
import {createCipheriv,createECDH,createPrivateKey,generateKeyPairSync,hkdfSync,randomBytes,sign} from 'node:crypto'

const curve='prime256v1'
const b64=value=>Buffer.from(value).toString('base64url')
const hkdf=(salt,key,info,size)=>Buffer.from(hkdfSync('sha256',key,salt,info,size))
// The server posts to addresses that browsers hand in, so only the real push services are accepted
const services=[/^fcm\.googleapis\.com$/,/^([\w-]+\.)*push\.apple\.com$/,/^([\w-]+\.)*push\.services\.mozilla\.com$/,/^([\w-]+\.)*notify\.windows\.com$/]

export function readSubscription(value){
  try{
    const url=new URL(value.endpoint)
    const p256dh=Buffer.from(value.keys.p256dh,'base64url'),auth=Buffer.from(value.keys.auth,'base64url')
    if(url.protocol!=='https:'||url.port||url.username||url.href.length>1000||!services.some(host=>host.test(url.hostname)))return null
    if(p256dh.length!==65||auth.length!==16)return null
    const probe=createECDH(curve)
    probe.generateKeys()
    probe.computeSecret(p256dh) // Throws when the key is not a point on the curve
    return {endpoint:url.href,p256dh:b64(p256dh),auth:b64(auth)}
  }catch{return null}
}

export function encrypt(text,{p256dh,auth}){
  const receiver=Buffer.from(p256dh,'base64url'),salt=randomBytes(16),own=createECDH(curve)
  const sender=own.generateKeys()
  const key=hkdf(Buffer.from(auth,'base64url'),own.computeSecret(receiver),Buffer.concat([Buffer.from('WebPush: info\0'),receiver,sender]),32)
  const cipher=createCipheriv('aes-128-gcm',hkdf(salt,key,'Content-Encoding: aes128gcm\0',16),hkdf(salt,key,'Content-Encoding: nonce\0',12))
  const size=Buffer.alloc(4)
  size.writeUInt32BE(4096)
  return Buffer.concat([salt,size,Buffer.from([sender.length]),sender,cipher.update(text+'\x02'),cipher.final(),cipher.getAuthTag()])
}

export function pushService({get,run,all},request=fetch){
  let saved=get('SELECT value FROM push_key')?.value
  if(!saved){
    saved=JSON.stringify(generateKeyPairSync('ec',{namedCurve:curve}).privateKey.export({format:'jwk'}))
    run('INSERT INTO push_key VALUES(1,?)',saved)
  }
  const jwk=JSON.parse(saved),privateKey=createPrivateKey({key:jwk,format:'jwk'})
  const publicKey=b64(Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]))
  const queues=new Map()
  function authorization(endpoint,site){
    const body=b64('{"typ":"JWT","alg":"ES256"}')+'.'+b64(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+43200,sub:site}))
    return `vapid t=${body}.${b64(sign('sha256',Buffer.from(body),{key:privateKey,dsaEncoding:'ieee-p1363'}))}, k=${publicKey}`
  }
  async function deliver(row,message,{ttl,topic}){
    for(let attempt=0;;attempt++){
      let status=0
      try{
        const response=await request(row.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),body:encrypt(JSON.stringify(message),row),headers:{
          Authorization:authorization(row.endpoint,row.site),TTL:String(ttl),Urgency:'high','Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',...(topic&&{Topic:topic})}})
        status=response.status
        await response.body?.cancel()
      }catch{/* Unreachable: tried once more below */}
      if(status>=200&&status<300)return true
      if(status===404||status===410)run('DELETE FROM push_devices WHERE device=? AND endpoint=?',row.device,row.endpoint)
      if(attempt||status&&status<500){
        console.warn('Push refused by '+new URL(row.endpoint).hostname+': '+(status||'unreachable'))
        return false
      }
    }
  }
  // One at a time for each device, so "missed call" cannot overtake the call itself
  function post(row,message,options){
    const sent=(queues.get(row.device)||Promise.resolve()).then(()=>deliver(row,message,options)).catch(()=>false)
    queues.set(row.device,sent)
    sent.then(()=>{if(queues.get(row.device)===sent)queues.delete(row.device)})
    return sent
  }
  return {
    publicKey,
    enabled:device=>!!get('SELECT 1 FROM push_devices WHERE device=?',device),
    reaches:account=>!!get('SELECT 1 FROM push_devices WHERE account=? AND quiet=0',account),
    remove:device=>run('DELETE FROM push_devices WHERE device=?',device),
    save(device,account,{endpoint,p256dh,auth},quiet,dm,site){
      run('DELETE FROM push_devices WHERE endpoint=? AND device<>?',endpoint,device)
      run('INSERT OR REPLACE INTO push_devices(device,account,endpoint,p256dh,auth,quiet,dm,site) VALUES(?,?,?,?,?,?,?,?)',device,account,endpoint,p256dh,auth,quiet?1:0,dm?1:0,site)
    },
    send(account,message,options,except){
      for(const row of all('SELECT * FROM push_devices WHERE account=? AND quiet=0',account))if(row.device!==except&&(message.kind!=='dm'||row.dm))post(row,message,options)
    },
    test(device){
      const row=get('SELECT * FROM push_devices WHERE device=?',device)
      return row?post(row,{kind:'test'},{ttl:60}):false
    }
  }
}
