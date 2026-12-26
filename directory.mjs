import {DatabaseSync} from 'node:sqlite'
import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto'
import {promisify} from 'node:util'

import {loginGuard} from './login-guard.mjs'
import {pushService,readSubscription} from './push.mjs'

const derive=promisify(scrypt)
const token=()=>randomBytes(18).toString('base64url')
const hash=value=>createHash('sha256').update(value).digest('hex')
const discoveryTopics={gaming:'游戏开黑',learning:'学习交流',technology:'技术讨论',social:'休闲闲聊',creative:'创作分享',other:'其他'}
const desktopApp='Echo 桌面版'
function deviceInfo(req){
  const ua=req.headers['user-agent']||''
  const system=/Android/.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':
    /Macintosh/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'未知系统'
  const app=/EchoDesktop\//.test(ua)?desktopApp:/Edg[A-Za-z]*\//.test(ua)?'Edge':
    /Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':'其他客户端'
  const ip=(req.socket.remoteAddress||'').replace(/^::ffff:/,'')
  const network=ip==='::1'||ip.startsWith('127.')?'本机':ip.includes(':')?ip.split(':').slice(0,3).join(':')+':…':ip.replace(/\.\d+$/,'.*')
  return {label:app+' · '+system,network}
}
function check(ok,message='请求无效',status=400){
  if(!ok)throw Object.assign(new Error(message),{status})
}
function field(value,max){
  check(typeof value==='string'&&value.trim()&&value.length<=max,'请检查输入内容和长度')
  return value.trim()
}
export function modify(meta,actor,data){
  check(!meta.removed,'消息已撤回',409)
  if(data.operation==='react'){
    check(['👍','❤️','😂','🎉'].includes(data.emoji))
    const reactions={...meta.reactions}
    if(reactions[actor]===data.emoji)delete reactions[actor]
    else reactions[actor]=data.emoji
    return {...meta,reactions}
  }
  check(actor&&actor===meta.author,'只能修改自己的消息',403)
  if(data.operation==='remove')return {author:actor,created:meta.created,removed:true}
  check(data.operation==='edit')
  field(data.text,500)
  return {...meta,edited:true}
}
export function directory(file,secure,disconnect=()=>{},closeVoice=()=>{},moderate=()=>{},live={}){
  const verifyLogin=loginGuard()
  const db=new DatabaseSync(file)
  db.function('echo_fold',{deterministic:true},value=>String(value??'').toLowerCase())
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY,login TEXT UNIQUE,salt TEXT,secret BLOB,nick TEXT,color INTEGER);
    CREATE TABLE IF NOT EXISTS avatars(account TEXT PRIMARY KEY REFERENCES accounts,photo TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY,label TEXT,invite TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS space_tools(
      space TEXT PRIMARY KEY REFERENCES spaces ON DELETE CASCADE,music INTEGER NOT NULL,bots INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS space_bots(
      id TEXT PRIMARY KEY,space TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE,
      label TEXT NOT NULL,digest TEXT NOT NULL UNIQUE,scope TEXT NOT NULL,used INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS space_listings(
      space TEXT PRIMARY KEY REFERENCES spaces ON DELETE CASCADE,topic TEXT NOT NULL,
      description TEXT NOT NULL,published INTEGER NOT NULL CHECK(published IN (0,1)));
    CREATE TABLE IF NOT EXISTS members(
      space TEXT REFERENCES spaces,account TEXT REFERENCES accounts,role TEXT,
      PRIMARY KEY(space,account));
    CREATE TABLE IF NOT EXISTS push_key(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_devices(
      device TEXT PRIMARY KEY,account TEXT REFERENCES accounts,endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,auth TEXT NOT NULL,quiet INTEGER NOT NULL,site TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS space_bans(
      space TEXT REFERENCES spaces,account TEXT REFERENCES accounts,actor TEXT NOT NULL,created INTEGER NOT NULL,
      PRIMARY KEY(space,account));
    CREATE TABLE IF NOT EXISTS announcements(
      space TEXT PRIMARY KEY REFERENCES spaces,body TEXT NOT NULL,author TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS badges(
      id TEXT PRIMARY KEY,space TEXT REFERENCES spaces,label TEXT NOT NULL,color INTEGER NOT NULL,
      version INTEGER NOT NULL,UNIQUE(space,label),UNIQUE(space,id));
    CREATE TABLE IF NOT EXISTS badge_members(
      space TEXT,badge TEXT,account TEXT,PRIMARY KEY(space,badge,account),
      FOREIGN KEY(space,badge) REFERENCES badges(space,id) ON DELETE CASCADE,
      FOREIGN KEY(space,account) REFERENCES members(space,account) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS channels(
      id TEXT PRIMARY KEY,space TEXT REFERENCES spaces,category TEXT,label TEXT,
      UNIQUE(space,category,label));
    CREATE TABLE IF NOT EXISTS badge_grants(
      badge TEXT REFERENCES badges ON DELETE CASCADE,permission TEXT NOT NULL,PRIMARY KEY(badge,permission));
    CREATE TABLE IF NOT EXISTS channel_limits(
      channel TEXT PRIMARY KEY REFERENCES channels ON DELETE CASCADE,capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 6));
    CREATE TABLE IF NOT EXISTS space_events(
      id INTEGER PRIMARY KEY,space TEXT REFERENCES spaces,actor TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS events_by_space ON space_events(space,id);
    CREATE TABLE IF NOT EXISTS channel_positions(
      channel TEXT PRIMARY KEY REFERENCES channels ON DELETE CASCADE,position INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_access(
      channel TEXT PRIMARY KEY REFERENCES channels ON DELETE CASCADE,mode TEXT NOT NULL,salt TEXT,secret BLOB);
    CREATE TABLE IF NOT EXISTS channel_mutes(
      channel TEXT REFERENCES channels ON DELETE CASCADE,account TEXT REFERENCES accounts,PRIMARY KEY(channel,account));
    CREATE TABLE IF NOT EXISTS channel_notifications(
      channel TEXT REFERENCES channels ON DELETE CASCADE,account TEXT REFERENCES accounts,
      mode TEXT NOT NULL CHECK(mode IN ('all','mentions','muted')),PRIMARY KEY(channel,account));
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY,channel TEXT REFERENCES channels,nick TEXT,body TEXT);
    CREATE TABLE IF NOT EXISTS links(
      pair TEXT PRIMARY KEY,sender TEXT REFERENCES accounts,recipient TEXT REFERENCES accounts,
      accepted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS availability(
      account TEXT PRIMARY KEY REFERENCES accounts,mode TEXT NOT NULL,signature TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS friend_groups(
      pair TEXT REFERENCES links ON DELETE CASCADE,owner TEXT REFERENCES accounts,
      label TEXT NOT NULL,PRIMARY KEY(pair,owner));
    CREATE TABLE IF NOT EXISTS contact_settings(
      pair TEXT REFERENCES links ON DELETE CASCADE,owner TEXT REFERENCES accounts,
      alias TEXT NOT NULL,muted INTEGER NOT NULL,PRIMARY KEY(pair,owner));
    CREATE TABLE IF NOT EXISTS blocks(
      pair TEXT,owner TEXT REFERENCES accounts,target TEXT REFERENCES accounts,
      PRIMARY KEY(pair,owner));
    CREATE TABLE IF NOT EXISTS private_messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT,pair TEXT REFERENCES links ON DELETE CASCADE,
      sender TEXT REFERENCES accounts,body TEXT,created INTEGER,unread INTEGER DEFAULT 1);
    CREATE INDEX IF NOT EXISTS conversation ON private_messages(pair,id);
    CREATE TABLE IF NOT EXISTS attachments(
      id TEXT PRIMARY KEY, filename TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL,
      channel_msg INTEGER UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
      private_msg INTEGER UNIQUE REFERENCES private_messages(id) ON DELETE CASCADE,
      CHECK ((channel_msg IS NULL) != (private_msg IS NULL)));
    CREATE TABLE IF NOT EXISTS channel_unread_marks(
      channel TEXT REFERENCES channels ON DELETE CASCADE,account TEXT REFERENCES accounts,
      marked INTEGER,readVersion INTEGER NOT NULL,PRIMARY KEY(channel,account));
    CREATE TABLE IF NOT EXISTS private_unread_marks(
      pair TEXT REFERENCES links ON DELETE CASCADE,account TEXT REFERENCES accounts,
      marked INTEGER,readVersion INTEGER NOT NULL,PRIMARY KEY(pair,account));
    CREATE TABLE IF NOT EXISTS logins(
      key TEXT PRIMARY KEY,account TEXT NOT NULL REFERENCES accounts,device TEXT NOT NULL,
      label TEXT NOT NULL,network TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL,
      until INTEGER NOT NULL,alert TEXT);
  `)
  // Compiling a query costs more than running it, and open pages repeat the same few all day
  const statements=new Map()
  function statement(sql){
    let ready=statements.get(sql)
    if(!ready)statements.set(sql,ready=db.prepare(sql))
    return ready
  }
  const get=(sql,...args)=>statement(sql).get(...args)
  const all=(sql,...args)=>statement(sql).all(...args)
  const run=(sql,...args)=>statement(sql).run(...args)
  // Every query on its own locks the database file. Lists made of dozens of small queries lock it once.
  function together(read){
    if(db.isTransaction)return read()
    db.exec('BEGIN')
    try{return read()}
    finally{db.exec('COMMIT')}
  }
  for(const table of ['messages','private_messages']){
    if(!all(`PRAGMA table_info(${table})`).some(c=>c.name==='extras'))db.exec(`ALTER TABLE ${table} ADD COLUMN extras TEXT`)
  }
  db.exec('CREATE INDEX IF NOT EXISTS channel_history ON messages(channel,id)')
  db.exec("CREATE INDEX IF NOT EXISTS channel_pins ON messages(channel,id) WHERE json_extract(extras,'$.pinned')=1")
  db.exec('CREATE INDEX IF NOT EXISTS private_unread ON private_messages(pair,sender,id) WHERE unread=1')
  const threadVersions=new Map()
  if(!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='channel_reads'")){
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS channel_reads(
        channel TEXT REFERENCES channels ON DELETE CASCADE, account TEXT REFERENCES accounts,
        through INTEGER NOT NULL, PRIMARY KEY(channel,account));
      INSERT OR IGNORE INTO channel_reads
        SELECT c.id,m.account,max(t.id) FROM channels c JOIN members m ON m.space=c.space
        JOIN messages t ON t.channel=c.id GROUP BY c.id,m.account;
      COMMIT;`)
  }
  // Accounts used to start with the same colour. Spread those out once; later choices are kept.
  if(get("PRAGMA user_version").user_version<1){
    db.exec(`BEGIN IMMEDIATE;
      UPDATE accounts SET color=(SELECT count(*) FROM accounts earlier WHERE earlier.rowid<accounts.rowid)%6 WHERE color=0;
      PRAGMA user_version=1;
      COMMIT;`)
  }
  if(!all('PRAGMA table_info(push_devices)').some(c=>c.name==='dm'))db.exec('ALTER TABLE push_devices ADD COLUMN dm INTEGER NOT NULL DEFAULT 0')
  const push=pushService({get,run,all},live.push)
  const pushTests=new Map()
  // The desktop app and devices that ring while closed stay signed in; other browsers may be shared, so they get a day
  const day=86400000,lasting=s=>push.enabled(s.device)||s.label.startsWith(desktopApp),term=s=>lasting(s)?30*day:day
  const sessions=new Map()
  const passwordGuard=loginGuard()
  function revoke(key){
    const s=sessions.get(key)
    if(!s)return
    sessions.delete(key)
    run('DELETE FROM logins WHERE key=?',key)
    clearTimeout(s.timer)
    push.remove(s.device)
    live.revoke?.(s.device)
    const call=calls.get(s.id)
    if(call?.caller===s.device||call?.answerer===s.device)finishCall(call)
  }
  function issue(value,s){
    const key=hash(value)
    clearTimeout(s.timer)
    s.until=Date.now()+term(s)
    keep(key,s)
    remember(key,s)
  }
  function keep(key,s){
    // Timers hold at most 24 days, so a longer login is checked again on the way
    s.timer=setTimeout(()=>s.until>Date.now()?keep(key,s):revoke(key),Math.min(s.until-Date.now(),20*day)).unref()
    sessions.set(key,s)
  }
  // Only the hash of the cookie is stored, so the database alone cannot be used to log in.
  function remember(key,s){
    s.saved=s.seen
    run('INSERT OR REPLACE INTO logins VALUES(?,?,?,?,?,?,?,?,?)',key,s.id,s.device,s.label,s.network,s.created,s.seen,s.until,s.alert?JSON.stringify(s.alert):null)
  }
  run('DELETE FROM logins WHERE until<=?',Date.now())
  for(const {key,account:id,alert,...row} of all('SELECT * FROM logins'))keep(key,{id,...row,saved:row.seen,...(alert&&{alert:JSON.parse(alert)})})
  run('DELETE FROM push_devices WHERE device NOT IN (SELECT device FROM logins)')
  function devices(s){
    const list=[]
    for(const item of sessions.values()){
      if(item.id!==s.id||item.until<=Date.now())continue
      const {device,label,network,created,seen,until}=item
      list.push({device,label,network,created,seen,until,current:s===item})
    }
    return {devices:list.sort((a,b)=>Number(b.current)-Number(a.current)||b.created-a.created),alert:s.alert}
  }
  const calls=new Map()
  function finishCall(c,by){
    if(!c||calls.get(c.from)!==c)return
    clearTimeout(c.timer)
    calls.delete(c.from)
    calls.delete(c.to)
    closeVoice(c.id)
    // Replaces the ringing notice on phones: missed, or dealt with on another device
    if(c.accepted)return
    push.send(c.to,{kind:by?'handled':'missed',name:profile(c.from).nick,from:c.from},{ttl:by?60:43200,topic:c.id},by)
    // Leaves a line in their private chat; a declined call was seen, so it does not count as unread
    const pair=[c.from,c.to].sort().join(':')
    if(!blocked(pair)&&get('SELECT accepted FROM links WHERE pair=?',pair)?.accepted)
      run('INSERT INTO private_messages(pair,sender,body,created,extras,unread) VALUES(?,?,?,?,?,?)',pair,c.from,'未接通的语音呼叫',Date.now(),'{"call":"missed"}',by?0:1)
  }
  const blocked=pair=>!!get('SELECT 1 FROM blocks WHERE pair=?',pair)
  function callState(id){
    const c=calls.get(id)
    if(!c)return null
    const incoming=c.to===id
    const other=profile(incoming?c.from:c.to)
    const pair=[id,other.id].sort().join(':')
    if(blocked(pair)){finishCall(c);return null}
    other.nick=get('SELECT alias FROM contact_settings WHERE pair=? AND owner=?',pair,id)?.alias||other.nick
    return {id:c.id,incoming,accepted:c.accepted,ring:c.ring,other}
  }
  // Private messages are pushed after a short wait, unless they were read on some device by then.
  // A lively chat gives at most one notice a minute.
  const waiting=new Map()
  function pushPrivate(pair,from){
    const to=pair.split(':').find(id=>id!==from),key=to+from,entry=waiting.get(key)||{last:0}
    if(entry.timer||!push.reaches(to))return
    waiting.set(key,entry)
    entry.timer=setTimeout(()=>{
      entry.timer=null
      const {unread}=privateUnread(pair,to,from)
      const muted=get('SELECT muted FROM contact_settings WHERE pair=? AND owner=?',pair,to)?.muted
      if(!unread||muted||blocked(pair)||!get('SELECT accepted FROM links WHERE pair=?',pair)?.accepted){
        waiting.delete(key)
        return
      }
      entry.last=Date.now()
      push.send(to,{kind:'dm',name:profile(from).nick,from,unread},{ttl:43200,topic:'message'})
    },Math.max(live.pushDelay,entry.last+60000-Date.now())).unref()
  }
  const presence=id=>get('SELECT mode,signature FROM availability WHERE account=?',id)||{mode:'online',signature:''}
  function callAction(id,data,device){
    const c=calls.get(id)
    if(data.action==='dial'){
      const to=field(data.target,24)
      const pair=[id,to].sort().join(':')
      check(!blocked(pair)&&get('SELECT accepted FROM links WHERE pair=?',pair)?.accepted,'仅能呼叫好友',403)
      const {mode}=presence(to)
      check((online(to)||push.reaches(to))&&mode!=='invisible','好友当前不在线',409)
      check(mode!=='busy','好友正在忙，暂不接听语音',409)
      check(!c&&!calls.has(to),'正在通话中',409)
      const next={id:token(),from:id,to,caller:device,accepted:false,joined:new Set(),ring:push.reaches(to)?45000:30000}
      next.timer=setTimeout(()=>finishCall(next),next.ring)
      calls.set(id,next)
      calls.set(to,next)
      push.send(to,{kind:'call',name:profile(id).nick},{ttl:45,topic:next.id})
    }else{
      check(c&&c.id===data.call,'通话已结束',409)
      if(data.action==='answer'){
        check(c.to===id&&!c.accepted,'无法接听',403)
        c.accepted=true
        c.answerer=device
        push.send(id,{kind:'handled',name:profile(c.from).nick},{ttl:60,topic:c.id},device)
        clearTimeout(c.timer)
        c.timer=setTimeout(()=>finishCall(c),20000)
      }else if(data.action==='end')finishCall(c,c.to===id?device:undefined)
      else check(false)
    }
    return {call:callState(id)}
  }
  function enterCall(req,key){
    const {id,device}=session(req)
    const c=calls.get(id)
    if(!c?.accepted||c.id!==key||c.joined.has(id)||device!==(id===c.from?c.caller:c.answerer))return
    const me=profile(id)
    return {account:id,name:me.nick,photo:me.photo,color:me.color,title:callState(id).other.nick,
      connect(){
        c.joined.add(id)
        if(c.joined.size===2)clearTimeout(c.timer)
      },
      end:()=>finishCall(c)}
  }
  const online=id=>{
    const now=Date.now()
    for(const s of sessions.values())if(s.id===id&&s.until>now&&s.seen>now-45000)return true
    return false
  }
  function friends(id,data){
    const {action}=data
    if(action==='presence'){
      check(['online','away','busy','invisible'].includes(data.mode),'请选择有效状态')
      check(typeof data.signature==='string'&&data.signature.length<=60,'签名最多 60 个字符')
      run('INSERT OR REPLACE INTO availability VALUES(?,?,?)',id,data.mode,data.signature.trim())
      const c=calls.get(id)
      if(c?.to===id&&!c.accepted&&['busy','invisible'].includes(data.mode))finishCall(c)
    }else if(action){
      const target=action==='request'
        ?get('SELECT id FROM accounts WHERE login=?',field(data.handle,24).toLowerCase())?.id
        :field(data.target,24)
      check(target&&target!==id,'请填写其他用户的正确账号')
      const pair=[id,target].sort().join(':')
      const link=get('SELECT * FROM links WHERE pair=?',pair)
      if(action==='block'){
        check(link,'联系人已变更',409)
        run('INSERT OR IGNORE INTO blocks VALUES(?,?,?)',pair,id,target)
        if(!link.accepted)run('DELETE FROM links WHERE pair=?',pair)
        const c=calls.get(id)
        if(c&&(c.from===target||c.to===target))finishCall(c)
      }else if(action==='unblock'){
        run('DELETE FROM blocks WHERE pair=? AND owner=?',pair,id)
      }else if(blocked(pair)){
        check(false,'当前无法与该账号联系',403)
      }else if(action==='settings'){
        check(link?.accepted,'只能设置好友备注',403)
        check(typeof data.alias==='string'&&data.alias.length<=24&&typeof data.muted==='boolean','请检查备注和通知设置')
        check(data.group===undefined||typeof data.group==='string'&&data.group.length<=16,'分组名称最多 16 个字符')
        db.exec('BEGIN IMMEDIATE')
        try{
          run('INSERT OR REPLACE INTO contact_settings VALUES(?,?,?,?)',pair,id,data.alias.trim(),Number(data.muted))
          if(data.group!==undefined){
            if(data.group.trim())run('INSERT OR REPLACE INTO friend_groups VALUES(?,?,?)',pair,id,data.group.trim())
            else run('DELETE FROM friend_groups WHERE pair=? AND owner=?',pair,id)
          }
          db.exec('COMMIT')
        }catch(e){db.exec('ROLLBACK');throw e}
      }else if(action==='request'){
        check(!link,link?.accepted?'已是好友':'已有待处理的申请',409)
        run('INSERT INTO links(pair,sender,recipient) VALUES(?,?,?)',pair,id,target)
      }else if(action==='approve'){
        check(link?.recipient===id&&!link.accepted,'没有待处理的申请',403)
        run('UPDATE links SET accepted=1 WHERE pair=?',pair)
      }else if(action==='remove'||action==='cancel'){
        check(link&&!!link.accepted===(action==='remove'),'关系已变更，请刷新',409)
        run('DELETE FROM links WHERE pair=?',pair)
        threadVersions.delete(pair)
        const c=calls.get(id)
        if(c&&(c.from===target||c.to===target))finishCall(c)
      }else{
        check(link?.accepted,'只有好友可以私聊',403)
        if(action==='send'){
          recordPrivate(pair,id,field(data.text,500),data.reply)
        }else if(action==='change'){
          change('private_msg',pair,id,data)
          threadVersions.set(pair,token())
        }else if(action==='read'){
          check(reference('private_messages','pair',pair,data.through),'无效的已读位置')
          const applied=changeReadProgress(()=>{
            const mark=unreadMark('pair',pair,id)
            if(mark.readVersion!==(data.readVersion??0))return false
            advancePrivateRead(pair,id,target,data.through)
            return true
          })
          if(!applied)return {stale:true}
        }else if(action==='markAllRead'){
          return changeReadProgress(()=>readPrivateToEnd(pair,id,target))
        }else if(action==='markUnread'){
          return setUnreadMark('pair',pair,id,data.mid,()=>{
            run('UPDATE private_messages SET unread=(id>=?) WHERE pair=? AND sender=? AND unread IS NOT (id>=?)',
              data.mid,pair,target,data.mid)
          },()=>privateUnread(pair,id,target))
        }else if(action==='context'){
          return {messages:messageContext('private_msg',pair,data.mid)}
        }else check(action==='thread')
        const reading=action==='thread'
        const status=privateUnread(pair,id,target)
        const {firstUnread}=status
        const page=reading&&data.unread===true?unreadPage('private_msg',pair,firstUnread):
          reading&&data.after!==undefined?forwardPage('private_msg',pair,data.after):
          history('private_msg',pair,reading?data.before:undefined,false,reading?data.query:undefined)
        return {...page,...status,
          version:threadVersions.get(pair)||''}
      }
    }
    return together(()=>contactList(id))
  }
  function contactList(id){
    const contacts=all('SELECT * FROM links WHERE (sender=? OR recipient=?) AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocks.pair=links.pair)',id,id).map(link=>{
      const outgoing=id===link.sender
      const other=outgoing?link.recipient:link.sender
      const status=link.accepted?'friend':outgoing?'sent':'received'
      const p={...profile(other),status}
      if(link.accepted){
        const settings=get('SELECT alias,muted FROM contact_settings WHERE pair=? AND owner=?',link.pair,id)
        p.alias=settings?.alias||''
        p.muted=!!settings?.muted
        p.group=get('SELECT label FROM friend_groups WHERE pair=? AND owner=?',link.pair,id)?.label||''
        const {mode,signature}=presence(other)
        p.online=online(other)&&mode!=='invisible'
        p.mode=p.online?mode:'offline'
        p.signature=signature
        p.unread=privateUnread(link.pair,id,other).unread
        p.missed=!!p.unread&&!!get("SELECT json_extract(extras,'$.call') AS call FROM private_messages WHERE pair=? AND sender=? ORDER BY id DESC LIMIT 1",link.pair,other)?.call
      }
      return p
    })
    for(const {target} of all('SELECT target FROM blocks WHERE owner=?',id)){
      contacts.push({...profile(target),status:'blocked'})
    }
    return {contacts,presence:presence(id),call:callState(id)}
  }
  const role=(space,id)=>get('SELECT role FROM members WHERE space=? AND account=?',space,id)?.role
  const profile=id=>get('SELECT id,login,nick,color,photo FROM accounts LEFT JOIN avatars ON account=id WHERE id=?',id)
  const cookieName=req=>'echo_session_'+req.socket.localPort
  function session(req){
    const prefix=cookieName(req)+'='
    const cookie=req.headers.cookie?.split(/; */).find(v=>v.startsWith(prefix))
    const key=hash(cookie?.slice(prefix.length)||'')
    const value=sessions.get(key)
    return value?.until>Date.now()?{key,id:value.id,device:value.device,value:cookie.slice(prefix.length)}:{key,id:null}
  }
  const grantNames=new Map([['announcement','管理公告'],['channel','新建频道'],['audit','查看操作日志']])
  const capacity=channel=>get('SELECT capacity FROM channel_limits WHERE channel=?',channel)?.capacity??6
  function allowed(space,id,op){
    const rank=role(space,id)
    if(!rank)return false
    return rank!=='member'||grantNames.has(op)&&!!get(`SELECT 1 FROM badge_members m JOIN badge_grants g ON g.badge=m.badge
      WHERE m.space=? AND m.account=? AND g.permission=?`,space,id,op)
  }
  function audit(space,actor,action,detail=''){
    run('INSERT INTO space_events(space,actor,action,detail,created) VALUES(?,?,?,?,?)',space,profile(actor).login,action,detail,Date.now())
    run('DELETE FROM space_events WHERE space=? AND id NOT IN (SELECT id FROM space_events WHERE space=? ORDER BY id DESC LIMIT 100)',space,space)
  }
  function community(space,rank,viewer){
    const announcement=get('SELECT body,author,updated FROM announcements WHERE space=?',space)||null
    const badges=all('SELECT id,label,color,version FROM badges WHERE space=? ORDER BY rowid',space)
    const byAccount=new Map()
    for(const b of badges){
      b.permissions=all('SELECT permission FROM badge_grants WHERE badge=? ORDER BY permission',b.id).map(r=>r.permission)
      b.members=all('SELECT account FROM badge_members WHERE space=? AND badge=?',space,b.id).map(r=>r.account)
      for(const id of b.members){
        if(!byAccount.has(id))byAccount.set(id,[])
        byAccount.get(id).push(b.id)
      }
    }
    return {announcement,badges,channels:channelsFor(space,rank,byAccount,viewer),
      music:!!get('SELECT music FROM space_tools WHERE space=?',space)?.music}
  }
  function updateBadgeGroup(space,data,actor){
    const key=data.badge===undefined?token():field(data.badge,24)
    db.exec('BEGIN IMMEDIATE')
    try{
      const old=get('SELECT version,label FROM badges WHERE space=? AND id=?',space,key)
      const existing=all('SELECT permission FROM badge_grants WHERE badge=?',key).map(r=>r.permission)
      const permissions=data.permissions===undefined?existing:data.permissions
      check(Array.isArray(permissions)&&permissions.every(p=>grantNames.has(p)),'身份组权限无效')
      check(role(space,actor)==='owner'||!existing.length&&!permissions.length,'仅服主可管理带权限的身份组',403)
      if(data.badge!==undefined){
        check(old&&old.version===data.version,'身份组已变更，请刷新后重试',409)
      }
      if(data.op==='deleteBadge'){
        check(data.badge!==undefined)
        run('DELETE FROM badges WHERE space=? AND id=?',space,key)
        audit(space,actor,'删除身份组',old.label)
      }else{
        const label=field(data.label,16)
        check(!['服主','管理员','成员'].includes(label),'请使用系统角色以外的名称')
        check(Number.isInteger(data.color)&&data.color>=0&&data.color<6)
        check(Array.isArray(data.members)&&data.members.every(id=>typeof id==='string'&&role(space,id)),'成员名单已变化，请刷新')
        check(!get('SELECT id FROM badges WHERE space=? AND label=? AND id<>?',space,label,key),'身份组名称已存在',409)
        if(data.badge===undefined){
          run('INSERT INTO badges VALUES(?,?,?,?,1)',key,space,label,data.color)
        }else{
          run('UPDATE badges SET label=?,color=?,version=version+1 WHERE space=? AND id=?',label,data.color,space,key)
          run('DELETE FROM badge_members WHERE space=? AND badge=?',space,key)
        }
        for(const member of new Set(data.members))run('INSERT INTO badge_members VALUES(?,?,?)',space,key,member)
        run('DELETE FROM badge_grants WHERE badge=?',key)
        for(const permission of new Set(permissions))run('INSERT INTO badge_grants VALUES(?,?)',key,permission)
        const rights=permissions.map(p=>grantNames.get(p)).join('、')||'仅展示'
        audit(space,actor,old?'修改身份组':'新建身份组',label+' · '+new Set(data.members).size+' 人 · '+rights)
      }
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function channelsFor(space,rank,byAccount,viewer){
    const {login}=get('SELECT login FROM accounts WHERE id=?',viewer)
    const rows=all(`SELECT c.id,category,label,COALESCE(a.mode,'open') AS access
      FROM channels c LEFT JOIN channel_access a ON a.channel=c.id
      LEFT JOIN channel_positions p ON p.channel=c.id
      WHERE c.space=? ORDER BY COALESCE(p.position,c.rowid)`,space)
    for(const c of rows){
      c.capacity=capacity(c.id)
      c.notification=notificationMode(c.id,viewer)
      const manager=rank!=='member'
      if(manager)c.silenced=all(`SELECT m.account FROM channel_mutes m JOIN channels c ON c.id=m.channel
        JOIN members b ON b.space=c.space AND b.account=m.account WHERE m.channel=?`,c.id).map(m=>m.account)
      if(manager||c.access==='open'){
        c.listeners=live.list(c.id,manager,byAccount)
        c.through=readThrough(c.id,viewer)
        Object.assign(c,unreadCounts(login,c.id,c.through,viewer))
      }
    }
    return rows
  }
  function reorder(space,key,{step,anchor,side}){
    const drag=anchor!==undefined
    if(drag)check(typeof anchor==='string'&&anchor!==key&&['before','after'].includes(side),'排序目标无效')
    else check(step===1||step===-1,'排序方向无效')
    db.exec('BEGIN IMMEDIATE')
    try{
      const rows=all(`SELECT c.id,COALESCE(p.position,c.rowid) AS pos FROM channels c
        LEFT JOIN channel_positions p ON p.channel=c.id
        WHERE c.space=? AND c.category=(SELECT category FROM channels WHERE id=?) ORDER BY pos`,space,key)
      const index=rows.findIndex(c=>c.id===key)
      const ids=rows.map(row=>row.id)
      ids.splice(index,1)
      const target=drag?ids.indexOf(anchor):index+step
      check(index>=0&&target>=0&&target<rows.length,'仅支持同一分类内排序，请刷新',409)
      const dest=target+Number(drag&&side==='after')
      ids.splice(dest,0,key)
      for(let i=Math.min(index,dest);i<=Math.max(index,dest);i++){
        run('INSERT OR REPLACE INTO channel_positions VALUES(?,?)',ids[i],rows[i].pos)
      }
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  // Admins cannot undo a decision made by the owner
  const canUnban=(space,rank,actor)=>rank==='owner'||rank==='admin'&&role(space,actor)!=='owner'
  const info=id=>together(()=>{
    const spaces=all('SELECT s.id,s.label,m.role FROM spaces s JOIN members m ON s.id=m.space WHERE m.account=? ORDER BY m.rowid',id)
    for(const space of spaces){
      if(space.role!=='member'){
        space.invite=get('SELECT invite FROM spaces WHERE id=?',space.id).invite
        space.bans=all('SELECT a.id,a.nick,a.login,a.color,b.actor,b.created FROM space_bans b JOIN accounts a ON a.id=b.account WHERE b.space=? ORDER BY b.created DESC,b.rowid DESC',space.id)
          .map(({actor,...ban})=>({...ban,removable:canUnban(space.id,space.role,actor)}))
      }
      if(space.role==='owner'){
        const listing=get('SELECT topic,description,published FROM space_listings WHERE space=?',space.id)
        space.listing=listing?{...listing,published:!!listing.published}:null
      }
      Object.assign(space,community(space.id,space.role,id))
      space.people=members(space.id).people
    }
    return {me:profile(id),spaces,discoveryTopics}
  })
  function discover(data,id){
    if(data.recommended===true){
      const listings=all(`WITH public_spaces AS (
        SELECT s.id,s.label,l.topic,l.description,(SELECT count(*) FROM members WHERE space=s.id) AS memberCount
        FROM space_listings l JOIN spaces s ON s.id=l.space
        WHERE l.published=1 AND NOT EXISTS(SELECT 1 FROM members WHERE space=s.id AND account=?)
          AND NOT EXISTS(SELECT 1 FROM space_bans WHERE space=s.id AND account=?)),
        ranked AS (SELECT *,row_number() OVER(PARTITION BY topic ORDER BY memberCount DESC,echo_fold(label),id) AS position
          FROM public_spaces)
        SELECT id,label,topic,description,memberCount FROM ranked ORDER BY position,memberCount DESC,echo_fold(label),id LIMIT 6`,id,id)
      return {topics:discoveryTopics,listings}
    }
    const {topic='',query='',offset=0}=data
    check(topic===''||typeof topic==='string'&&Object.hasOwn(discoveryTopics,topic),'请选择有效的主题分类')
    check(typeof query==='string'&&query.length<=80,'搜索最多 80 个字符')
    check(Number.isSafeInteger(offset)&&offset>=0,'无效的分页位置')
    const term=query.trim().toLowerCase(),pageSize=18
    const listings=all(`SELECT s.id,s.label,l.topic,l.description,
      (SELECT count(*) FROM members WHERE space=s.id) AS memberCount,
      EXISTS(SELECT 1 FROM members WHERE space=s.id AND account=?) AS joined
      FROM space_listings l JOIN spaces s ON s.id=l.space
      WHERE l.published=1 AND (?='' OR l.topic=?) AND
        (?='' OR instr(echo_fold(s.label),?)>0 OR instr(echo_fold(l.description),?)>0)
      ORDER BY echo_fold(s.label),s.id LIMIT ? OFFSET ?`,id,topic,topic,term,term,term,pageSize+1,offset)
    return {topics:discoveryTopics,listings:listings.slice(0,pageSize).map(row=>({...row,joined:!!row.joined})),
      hasMore:listings.length>pageSize,pageSize}
  }
  function joinSpace(id,{space,invite}){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(invite){
        space=get('SELECT id FROM spaces WHERE invite=?',invite)?.id
        check(space,'邀请无效或已更新',404)
      }else check(get('SELECT 1 FROM space_listings WHERE space=? AND published=1',space),'这个域已从大厅撤下',404)
      check(!get('SELECT 1 FROM space_bans WHERE space=? AND account=?',space,id),'你已被这个服务器封禁，无法加入',403)
      if(run('INSERT OR IGNORE INTO members VALUES(?,?,?)',space,id,'member').changes){
        run(`INSERT OR REPLACE INTO channel_reads SELECT c.id,?,max(t.id) FROM channels c
          JOIN messages t ON t.channel=c.id WHERE c.space=? GROUP BY c.id`,id,space)
        audit(space,id,'加入服务器')
      }
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
    return {...info(id),selected:space}
  }
  function manageTools(id,{space,action='list',music,bots,label,scope,bot}){
    const sid=field(space,24)
    check(role(sid,id)==='owner','仅服主管理插件与机器人',403)
    let secret
    if(action==='config'){
      check(typeof music==='boolean'&&typeof bots==='boolean')
      run('INSERT OR REPLACE INTO space_tools VALUES(?,?,?)',sid,Number(music),Number(bots))
    }else if(action==='create'){
      check(get('SELECT bots FROM space_tools WHERE space=?',sid)?.bots,'请先启用机器人插件',403)
      check(['announcement','silence'].includes(scope),'请选择一个权限')
      check(get('SELECT count(*) AS total FROM space_bots WHERE space=?',sid).total<5,'每个服务器最多添加 5 个机器人',409)
      secret=randomBytes(32).toString('base64url')
      run('INSERT INTO space_bots VALUES(?,?,?,?,?,0)',token(),sid,field(label,24),hash(secret),scope)
    }else if(action==='revoke'){
      check(run('DELETE FROM space_bots WHERE id=? AND space=?',field(bot,24),sid).changes,'找不到机器人',404)
    }else check(action==='list')
    const config=get('SELECT music,bots FROM space_tools WHERE space=?',sid)
    return {music:!!config?.music,enabled:!!config?.bots,secret,
      bots:all('SELECT id,label,scope FROM space_bots WHERE space=? ORDER BY rowid',sid)}
  }
  function botAction(req,data){
    const key=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    const bot=key&&get(`SELECT b.id,b.space,b.label,b.scope,b.used FROM space_bots b
      JOIN space_tools c ON c.space=b.space WHERE b.digest=? AND c.bots=1`,hash(key))
    check(bot,'机器人凭证无效或已停用',401)
    check(data.op===bot.scope,'机器人没有此权限',403)
    const now=Date.now()
    check(now-bot.used>=2000,'机器人操作过于频繁',429)
    const owner=get("SELECT account FROM members WHERE space=? AND role='owner'",bot.space)?.account
    check(owner,'服务器不可用',404)
    if(data.op==='announcement'){
      const body=field(data.body,500)
      run('INSERT OR REPLACE INTO announcements VALUES(?,?,?,?)',bot.space,body,bot.label+' · 机器人',now)
    }else{
      const target=field(data.target,24),channel=field(data.channel,24)
      check(typeof data.silenced==='boolean')
      check(role(bot.space,target)==='member'&&get('SELECT space FROM channels WHERE id=?',channel)?.space===bot.space,
        '仅可管理此服务器频道内的普通成员',403)
      run(data.silenced?'INSERT OR IGNORE INTO channel_mutes VALUES(?,?)':'DELETE FROM channel_mutes WHERE channel=? AND account=?',channel,target)
      moderate(channel,account=>target===account,data.silenced)
    }
    run('UPDATE space_bots SET used=? WHERE id=?',now,bot.id)
    audit(bot.space,owner,'机器人操作',bot.label+' · '+(data.op==='announcement'?'发布公告':data.silenced?'频道禁言':'解除频道禁言'))
    return {ok:true}
  }
  function musicAction(member,id){
    const {space,account,channel}=member
    check(channel&&!member.user.silenced&&['owner','admin'].includes(role(space,account))&&
      get('SELECT music FROM space_tools WHERE space=?',space)?.music,'频道音乐未启用或当前账号无权控制',403)
    if(id===null)return null
    const file=get(`SELECT a.id,a.filename,m.id AS mid,substr(a.bytes,1,12) AS signature FROM attachments a
      JOIN messages m ON m.id=a.channel_msg WHERE a.id=? AND m.channel=?`,field(id,24),channel)
    check(file,'只可播放本频道的附件',404)
    const prefix=Buffer.from(file.signature),extension=file.filename.split('.').at(-1).toLowerCase()
    const wave=prefix.toString('ascii',0,4)==='RIFF'&&prefix.toString('ascii',8,12)==='WAVE'
    const mp3=prefix.toString('ascii',0,3)==='ID3'||prefix[0]===255&&(prefix[1]&224)===224
    check(extension==='wav'&&wave||extension==='mp3'&&mp3,'请选择 MP3 或 WAV 音频附件',400)
    return {id:file.id,filename:file.filename,mid:file.mid,mime:wave?'audio/wav':'audio/mpeg',started:Date.now()}
  }
  // Every open page asks for the same member list, photos included, so it is kept until something is written
  const lists=new Map()
  let written
  function members(space){
    const {n}=get('SELECT total_changes() AS n')
    if(n!==written)lists.clear()
    written=n
    let entry=lists.get(space)
    if(!entry){
      const people=all('SELECT a.id,a.nick,a.color,a.login,m.role,v.photo FROM accounts a JOIN members m ON a.id=m.account LEFT JOIN avatars v ON a.id=v.account WHERE m.space=? ORDER BY m.rowid',space)
      lists.set(space,entry={people,tag:hash(JSON.stringify(people))})
    }
    return entry
  }
  const policy=key=>get('SELECT * FROM channel_access WHERE channel=?',key)
  const silenced=(key,id)=>!!get('SELECT 1 FROM channel_mutes WHERE channel=? AND account=?',key,id)
  async function channel(req,key,password){
    const {id}=session(req)
    if(!id||typeof key!=='string')return
    const row=get('SELECT * FROM channels WHERE id=?',key)
    if(!row||!role(row.space,id))return
    const access=policy(key)
    if(role(row.space,id)==='member'&&access){
      check(access.mode==='password','该频道仅限管理员',403)
      check(typeof password==='string'&&password.length<=128,'请输入频道密码',401)
      const secret=await derive(password,access.salt,64)
      check(session(req).id===id&&role(row.space,id)&&policy(key)?.salt===access.salt,'权限已变更，请刷新',403)
      check(timingSafeEqual(access.secret,secret),'频道密码不正确',401)
    }
    const me=profile(id)
    const through=readThrough(key,id)
    const {messages,hasMore}=history('channel_msg',key)
    return {through,capacity:capacity(key),silenced:silenced(key,id),name:me.nick,color:me.color,photo:me.photo,title:row.label,
      history:messages,hasMore,pinCount:pinCount(key),counts:unreadCounts(me.login,key,through,id),account:id,space:row.space}
  }
  // Open pages ask for these numbers after every change, so only messages newer than the last answer are counted.
  // Starting over is needed when the reading position moves or an older message is edited or withdrawn.
  const counted=new Map(),channelEdits=new Map()
  function unreadCounts(login,key,through,id){
    const mark=unreadMark('channel',key,id),edits=channelEdits.get(key)||0,slot=key+':'+id
    const {last}=get('SELECT max(id) AS last FROM messages WHERE channel=?',key)
    let entry=counted.get(slot)
    if(!entry||entry.through!==through||entry.marked!==mark.marked||entry.edits!==edits||entry.last>last){
      if(counted.size>=20000)counted.clear()
      counted.set(slot,entry={through,marked:mark.marked,edits,last:through,unread:0,firstUnread:null,mentions:0})
    }
    if(last>entry.last){
      const added=countUnread(login,key,entry.last,id,mark.marked)
      entry.unread+=added.unread
      entry.mentions+=added.mentions
      entry.firstUnread??=added.firstUnread
      entry.last=last
    }
    const {unread,firstUnread,mentions}=entry
    return {unread,firstUnread,mentions,...mark}
  }
  function countUnread(login,key,after,id,marked){
    return get(`SELECT count(*) AS unread,min(id) AS firstUnread,
      count(CASE WHEN EXISTS (SELECT 1 FROM json_each(extras,'$.mentions') WHERE value=?) THEN 1 END) AS mentions
      FROM messages WHERE channel=? AND id>? AND (json_extract(extras,'$.author') IS NOT ? OR id=?)
      AND json_extract(extras,'$.removed') IS NOT 1`,login,key,after,id,marked)
  }
  function privateUnread(pair,id,sender){
    const mark=unreadMark('pair',pair,id)
    const counts=get(`SELECT count(*) AS unread,min(id) AS firstUnread FROM (
        SELECT id,extras FROM private_messages WHERE pair=? AND sender=? AND unread=1
        UNION SELECT id,extras FROM private_messages WHERE pair=? AND id=?)
      WHERE json_extract(extras,'$.removed') IS NOT 1`,pair,sender,pair,mark.marked)
    return {...counts,...mark}
  }
  function unreadInbox(id,device){
    const {login}=profile(id)
    const channels=all(`SELECT c.id,c.space,c.label,s.label AS spaceLabel,m.role,a.mode AS access
      FROM members m JOIN spaces s ON s.id=m.space JOIN channels c ON c.space=s.id
      LEFT JOIN channel_access a ON a.channel=c.id WHERE m.account=?
      ORDER BY m.rowid,c.rowid`,id)
    const items=[]
    for(const channel of channels){
      if(!canReadChannel(channel.id,channel.role,channel.access,device))continue
      const counts=unreadCounts(login,channel.id,readThrough(channel.id,id),id)
      if(counts.unread)items.push({kind:'channel',id:channel.id,space:channel.space,
        label:channel.label,detail:channel.spaceLabel,unread:counts.unread,mentions:counts.mentions})
    }
    const friends=all(`SELECT l.pair,a.id,COALESCE(NULLIF(p.alias,''),a.nick) AS label
      FROM links l JOIN accounts a ON a.id=CASE WHEN l.sender=? THEN l.recipient ELSE l.sender END
      LEFT JOIN contact_settings p ON p.pair=l.pair AND p.owner=?
      WHERE l.accepted=1 AND ? IN (l.sender,l.recipient)
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.pair=l.pair) ORDER BY a.nick,a.id`,id,id,id)
    for(const friend of friends){
      const {unread}=privateUnread(friend.pair,id,friend.id)
      if(unread)items.push({kind:'dm',id:friend.id,label:friend.label,detail:'私信',unread})
    }
    return {items}
  }
  function advancePrivateRead(pair,id,sender,through){
    run('UPDATE private_messages SET unread=0 WHERE pair=? AND sender=? AND unread=1 AND id<=?',pair,sender,through)
    clearUnreadMark('pair',pair,id,through)
  }
  function readPrivateToEnd(pair,id,sender){
    const through=get('SELECT max(id) AS through FROM private_messages WHERE pair=?',pair).through||0
    advancePrivateRead(pair,id,sender,through)
    return privateUnread(pair,id,sender)
  }
  const unreadMarkTable=scope=>scope==='channel'?'channel_unread_marks':'private_unread_marks'
  function unreadMark(scope,key,id){
    return get(`SELECT marked,readVersion FROM ${unreadMarkTable(scope)} WHERE ${scope}=? AND account=?`,key,id)||
      {marked:null,readVersion:0}
  }
  function clearUnreadMark(scope,key,id,through){
    run(`UPDATE ${unreadMarkTable(scope)} SET marked=NULL WHERE ${scope}=? AND account=? AND marked<=?`,key,id,through)
  }
  function changeReadProgress(update){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=update()
      db.exec('COMMIT')
      return result
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  }
  function setUnreadMark(scope,key,id,mid,updateProgress,result){
    check(Number.isSafeInteger(mid)&&mid>0,'无效的消息编号')
    const table=scope==='channel'?'messages':'private_messages'
    return changeReadProgress(()=>{
      check(get(`SELECT id FROM ${table} WHERE ${scope}=? AND id=? AND json_extract(extras,'$.removed') IS NOT 1`,key,mid),
        '消息已撤回或不在此会话中',404)
      run(`INSERT INTO ${unreadMarkTable(scope)} VALUES(?,?,?,1)
        ON CONFLICT(${scope},account) DO UPDATE SET marked=excluded.marked,readVersion=readVersion+1`,key,id,mid)
      updateProgress()
      return result()
    })
  }
  function markChannelUnread(key,id,mid){
    return setUnreadMark('channel',key,id,mid,()=>{
      run(`INSERT INTO channel_reads(channel,account,through) VALUES(?,?,?)
        ON CONFLICT(channel,account) DO UPDATE SET through=excluded.through`,key,id,mid-1)
    },()=>({through:mid-1,...unreadCounts(profile(id).login,key,mid-1,id)}))
  }
  function pinCount(key){
    return get("SELECT count(*) AS n FROM messages WHERE channel=? AND json_extract(extras,'$.pinned')=1",key).n
  }
  function notificationMode(channel,account){
    return get('SELECT mode FROM channel_notifications WHERE channel=? AND account=?',channel,account)?.mode||'default'
  }
  function readThrough(key,id){
    return get('SELECT through FROM channel_reads WHERE channel=? AND account=?',key,id)?.through||0
  }
  function canReadChannel(key,rank,access,device){
    return rank!=='member'||!access||access==='password'&&live.inChannel?.(key,device)
  }
  function markChannelAllRead(key,id,device){
    const room=get('SELECT space FROM channels WHERE id=?',key)
    const rank=room&&role(room.space,id)
    check(rank,'无法访问此频道',403)
    check(canReadChannel(key,rank,policy(key)?.mode,device),'无法访问此频道',403)
    return changeReadProgress(()=>readChannelToEnd(key,id,profile(id).login))
  }
  function readChannelToEnd(key,id,login){
    const last=get('SELECT max(id) AS last FROM messages WHERE channel=?',key).last||0
    const through=Math.max(last,readThrough(key,id))
    if(last){
      run(`INSERT INTO channel_reads(channel,account,through) VALUES(?,?,?)
        ON CONFLICT(channel,account) DO UPDATE SET through=excluded.through`,key,id,through)
      clearUnreadMark('channel',key,id,through)
    }
    return {through,...unreadCounts(login,key,through,id)}
  }
  function markInboxRead(id,device,filter){
    check(['all','mentions','channel','dm'].includes(filter),'无效的收件箱筛选')
    return changeReadProgress(()=>{
      const {login}=profile(id)
      const inbox=unreadInbox(id,device)
      const items=[],cleared=[]
      for(const item of inbox.items){
        const matches=filter==='all'||filter===item.kind||filter==='mentions'&&item.mentions>0
        if(!matches){
          items.push(item)
          continue
        }
        const state=item.kind==='channel'
          ?readChannelToEnd(item.id,id,login)
          :readPrivateToEnd([id,item.id].sort().join(':'),id,item.id)
        cleared.push({kind:item.kind,id:item.id,space:item.space,...state})
      }
      return {items,cleared}
    })
  }
  function markRead(key,id,through,readVersion=0){
    if(!key||!id||!Number.isSafeInteger(through))return 400
    return changeReadProgress(()=>{
      const mark=unreadMark('channel',key,id)
      if(mark.readVersion!==readVersion)return 409
      const changed=run(`INSERT INTO channel_reads SELECT channel,?,id FROM messages WHERE channel=? AND id=?
        ON CONFLICT(channel,account) DO UPDATE SET through=max(through,excluded.through)`,id,key,through).changes
      if(!changed)return 400
      if(mark.marked!==null&&mark.marked<=through)clearUnreadMark('channel',key,id,through)
      return 204
    })
  }
  function mentions(key,text){
    const names=new Set(Array.from(text.toLowerCase().matchAll(/(?<![a-z0-9_@.-])@([a-z0-9_-]{3,24})(?![a-z0-9_-])/g),m=>m[1]))
    return [...names].filter(login=>get(`SELECT 1 FROM accounts a JOIN members m ON m.account=a.id
      JOIN channels c ON c.space=m.space WHERE c.id=? AND a.login=?`,key,login))
  }
  function change(column,key,actor,data){
    const dm=column==='private_msg'
    const table=dm?'private_messages':'messages',scope=dm?'pair':'channel'
    check(Number.isSafeInteger(data.mid))
    db.exec('BEGIN IMMEDIATE')
    try{
      const row=get(`SELECT * FROM ${table} WHERE ${scope}=? AND id=?`,key,data.mid)
      check(row,'消息已过期',404)
      let meta={author:row.sender,...JSON.parse(row.extras)}
      check(!dm||!meta.call||!['edit','remove'].includes(data.operation),'通话记录不能编辑或撤回',403)
      if(!dm&&data.operation==='pin'){
        check(['owner','admin'].includes(role(get('SELECT space FROM channels WHERE id=?',key).space,actor)),'仅服主和管理员可以置顶',403)
        check(!meta.removed&&typeof data.pinned==='boolean')
        meta.pinned=data.pinned
      }else meta=modify(meta,actor,data)
      if(!dm&&data.operation==='edit')meta.mentions=mentions(key,data.text)
      const text=meta.removed?'':data.operation==='edit'?data.text.trim():row.body
      run(`UPDATE ${table} SET body=?,extras=? WHERE id=?`,text,JSON.stringify(meta),row.id)
      if(meta.removed)run(`DELETE FROM attachments WHERE ${column}=?`,row.id)
      const patch={text,...meta}
      if(!dm)patch.pinCount=pinCount(key)
      db.exec('COMMIT')
      if(!dm)channelEdits.set(key,(channelEdits.get(key)||0)+1)
      return patch
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function history(column,key,before=Number.MAX_SAFE_INTEGER,pins=false,search){
    check(Number.isSafeInteger(before)&&before>0,'无效的分页位置')
    const channel=column==='channel_msg',limit=channel?50:100
    const scope=channel?'m.channel':'m.pair'
    const filters=[scope+'=?','m.id<?']
    const params=[key,before]
    if(channel&&pins)filters.push("json_extract(m.extras,'$.pinned')=1")
    if(search!==undefined){
      const term=field(search,120).toLowerCase()
      const name=channel?'m.nick':'(SELECT a.nick FROM accounts a WHERE a.id=m.sender)'
      filters.push("json_extract(m.extras,'$.removed') IS NOT 1",
        `(instr(echo_fold(m.body),?)>0 OR instr(echo_fold(a.filename),?)>0 OR instr(echo_fold(${name}),?)>0)`)
      params.push(term,term,term)
    }
    const messages=messageRows(column,filters,params,limit+1,{search:search!==undefined})
    const hasMore=messages.length>limit
    if(hasMore)messages.shift()
    return {messages,hasMore}
  }
  function messageRows(column,filters,params,limit,{search=false,newer=false}={}){
    const channel=column==='channel_msg'
    const table=channel?'messages':'private_messages'
    const columns=channel?'m.id,m.extras,m.nick AS name,m.body AS text':'m.id,m.extras,m.sender,m.body,m.created'
    return all(`SELECT m.*,a.id AS fid,a.filename,a.mime,length(a.bytes) AS size
      FROM (SELECT ${columns} FROM ${table} m
        ${search?`LEFT JOIN attachments a ON a.${column}=m.id`:''}
        WHERE ${filters.join(' AND ')} ORDER BY m.id ${newer?'ASC':'DESC'} LIMIT ?) m
      LEFT JOIN attachments a ON a.${column}=m.id ORDER BY m.id`,...params,limit)
      .map(({fid,filename,mime,size,extras,...m})=>({...m,mid:m.id,author:m.sender,...JSON.parse(extras),
        ...(fid?{file:{id:fid,filename,mime,size}}:{})}))
  }
  function forwardPage(column,key,after){
    check(Number.isSafeInteger(after)&&after>=0,'无效的分页位置')
    const channel=column==='channel_msg',limit=channel?50:100
    const scope=channel?'m.channel':'m.pair'
    const messages=messageRows(column,[scope+'=?','m.id>?'],[key,after],limit+1,{newer:true})
    const hasNewer=messages.length>limit
    if(hasNewer)messages.pop()
    return {messages,hasNewer}
  }
  function unreadPage(column,key,firstUnread){
    const latest=history(column,key)
    if(!firstUnread||latest.messages[0]?.mid<=firstUnread)return {...latest,firstUnread,hasNewer:false}
    const scope=column==='channel_msg'?'m.channel':'m.pair'
    const earlier=messageRows(column,[scope+'=?','m.id<?'],[key,firstUnread],9)
    const hasMore=earlier.length>8
    if(hasMore)earlier.shift()
    const {messages,hasNewer}=forwardPage(column,key,firstUnread-1)
    return {messages:[...earlier,...messages],firstUnread,hasMore,hasNewer}
  }
  function messageContext(column,key,mid){
    check(Number.isSafeInteger(mid)&&mid>0,'无效的消息编号')
    const channel=column==='channel_msg'
    const table=channel?'messages':'private_messages'
    const scope=channel?'channel':'pair'
    check(reference(table,scope,key,mid),'找不到这条消息',404)
    const filters=['m.'+scope+'=?']
    return [
      ...messageRows(column,[...filters,'m.id<=?'],[key,mid],21),
      ...messageRows(column,[...filters,'m.id>?'],[key,mid],20,{newer:true})
    ]
  }
  function channelPage(key,id,{before,pins,query,after,unread}){
    let page
    if(unread===true){
      const through=readThrough(key,id)
      const status=unreadCounts(profile(id).login,key,through,id)
      page={...unreadPage('channel_msg',key,status.firstUnread),through,...status}
    }else if(after!==undefined)page=forwardPage('channel_msg',key,after)
    else page=history('channel_msg',key,before,pins,query)
    return {...page,pinCount:pinCount(key)}
  }
  function reference(table,scope,key,reply){
    if(Number.isSafeInteger(reply)&&get(`SELECT id FROM ${table} WHERE ${scope}=? AND id=?`,key,reply))return reply
  }
  function recordPrivate(pair,id,text,reply){
    const extras=JSON.stringify({reply:reference('private_messages','pair',pair,reply)})
    const row=run('INSERT INTO private_messages(pair,sender,body,created,extras) VALUES(?,?,?,?,?)',pair,id,text,Date.now(),extras)
    pushPrivate(pair,id)
    return row.lastInsertRowid
  }
  function record(key,name,text,author,reply){
    const extras={author,created:Date.now(),mentions:mentions(key,text),reply:reference('messages','channel',key,reply)}
    const row=run('INSERT INTO messages(channel,nick,body,extras) VALUES(?,?,?,?)',key,name,text,JSON.stringify(extras))
    return {mid:row.lastInsertRowid,...extras}
  }
  function saveFile(req,member,data,file,bytes){
    const {id}=session(req)
    const text=data.text
    let pair
    if(member){
      check(id&&member.account===id&&role(member.space,id),'已不在该频道',403)
    }else{
      check(id&&id===data.viewer&&typeof data.target==='string','请重新登录',403)
      pair=[id,data.target].sort().join(':')
      check(!blocked(pair)&&get('SELECT accepted FROM links WHERE pair=?',pair)?.accepted,'只能向好友发送文件',403)
    }
    db.exec('BEGIN IMMEDIATE')
    try{
      const cid=member?record(member.channel,member.user.name,text,id,data.reply):null
      const pid=member?null:recordPrivate(pair,id,text,data.reply)
      run('INSERT INTO attachments VALUES(?,?,?,?,?,?)',file.id,file.filename,file.mime,bytes,cid?.mid??null,pid)
      db.exec('COMMIT')
      return cid
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function download(req,fid,member){
    const {id}=session(req)
    if(!id)return
    return get(`SELECT a.bytes FROM attachments a WHERE a.id=? AND (
      EXISTS (SELECT 1 FROM messages m JOIN channels c ON c.id=m.channel
        JOIN members s ON s.space=c.space LEFT JOIN channel_access x ON x.channel=c.id
        WHERE m.id=a.channel_msg AND s.account=? AND (x.channel IS NULL OR s.role!='member' OR (x.mode='password' AND c.id=?)))
      OR EXISTS (SELECT 1 FROM private_messages p JOIN links l ON l.pair=p.pair
        WHERE p.id=a.private_msg AND l.accepted=1 AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocks.pair=l.pair) AND ? IN (l.sender,l.recipient)))`,fid,id,member?.account===id?member.channel??null:null,id)?.bytes
  }
  function storage(id,{space,channel,before=Number.MAX_SAFE_INTEGER,files}){
    const shared=space!==undefined
    let filter,params,from,location
    if(shared){
      check(['owner','admin'].includes(role(field(space,24),id)),'仅服主和管理员可管理服务器附件',403)
      from='FROM attachments a JOIN messages m ON m.id=a.channel_msg JOIN channels c ON c.id=m.channel'
      filter='c.space=?'
      params=[space]
      if(channel!==undefined){
        filter+=' AND c.id=?'
        params.push(field(channel,24))
      }
      location='c.label'
    }else{
      check(channel===undefined)
      from='FROM attachments a JOIN private_messages m ON m.id=a.private_msg'
      filter='m.sender=?'
      params=[id]
      location="'私信'"
    }
    if(files!==undefined){
      check(Array.isArray(files)&&files.length>0&&files.length<=25)
      const unique=[...new Set(files.map(file=>field(file,24)))]
      const removed=[]
      db.exec('BEGIN IMMEDIATE')
      try{
        for(const file of unique){
          const context=shared?'m.channel':'m.pair'
          const row=get(`SELECT a.id,m.id AS mid,${context} AS context ${from} WHERE ${filter} AND a.id=?`,...params,file)
          check(row,'所选附件已移除或不在当前范围，请刷新后重试',404)
          run('DELETE FROM attachments WHERE id=?',row.id)
          const table=shared?'messages':'private_messages'
          run(`UPDATE ${table} SET extras=json_set(COALESCE(extras,'{}'),'$.fileRemoved',1) WHERE id=?`,row.mid)
          removed.push(row)
        }
        db.exec('COMMIT')
      }catch(error){
        db.exec('ROLLBACK')
        throw error
      }
      for(const row of removed){
        if(shared)live.attachmentRemoved?.(row.context,row.mid,row.id)
        else threadVersions.set(row.context,token())
      }
      return {removed:removed.length}
    }
    check(Number.isSafeInteger(before)&&before>0,'无效的分页位置')
    const totals=get(`SELECT count(*) AS count,coalesce(sum(length(a.bytes)),0) AS bytes ${from} WHERE ${filter}`,...params)
    const attachments=all(`SELECT a.id,m.id AS mid,a.filename,length(a.bytes) AS size,${location} AS location
      ${from} WHERE ${filter} AND m.id<? ORDER BY m.id DESC LIMIT 26`,...params,before)
    const hasMore=attachments.length>25
    if(hasMore)attachments.pop()
    return {...totals,attachments,hasMore}
  }
  async function api(req,res,data){
    const {op}=data
    const {key,id,value:cookieValue}=session(req)
    const setCookie=(value,age)=>res.setHeader('Set-Cookie',cookieName(req)+'='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age+(secure?'; Secure':''))
    if(op==='logout'){
      revoke(key)
      setCookie('',0)
      return {me:null,spaces:[]}
    }
    if(op==='register'||op==='login'){
      const login=field(data.login,24).toLowerCase()
      check(/^[a-z0-9_-]{3,24}$/.test(login),'账号需为 3 至 24 位字母、数字、下划线或短横线')
      check(typeof data.pass==='string'&&data.pass.length>=8&&data.pass.length<=128,'密码需为 8 至 128 个字符')
      const row=get('SELECT * FROM accounts WHERE login=?',login)
      const salt=row?.salt||token()
      let uid=row?.id
      if(op==='register'){
        const secret=await derive(data.pass,salt,64)
        check(!get('SELECT id FROM accounts WHERE login=?',login),'该账号已注册',409)
        uid=token()
        run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',uid,login,salt,secret,field(data.nick,24),get('SELECT count(*) total FROM accounts').total%6)
      }else{
        const valid=await verifyLogin(login,async()=>{
          const secret=await derive(data.pass,salt,64)
          return row&&timingSafeEqual(row.secret,secret)
        })
        check(valid&&get('SELECT salt FROM accounts WHERE id=?',uid)?.salt===salt,'账号或密码错误',401)
      }
      const value=token()
      revoke(key)
      const created=Date.now(),device=token(),details=deviceInfo(req)
      for(const [k,other] of sessions)if(other.id===uid){
        other.alert={device,created,...details}
        remember(k,other)
      }
      const entry={id:uid,device,created,seen:created,...details}
      issue(value,entry)
      setCookie(value,term(entry)/1000)
      return info(uid)
    }
    if(op==='discover')return discover(data,id)
    if(op==='state'&&!id)return {me:null,spaces:[]}
    check(id,'请重新登录',401)
    const active=sessions.get(key)
    if(op==='spaceTools'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return manageTools(id,data)
    }
    active.seen=Date.now()
    if(active.seen-active.saved>60000)remember(key,active)
    const extend=()=>{
      clearTimeout(active.timer)
      active.until=Date.now()+term(active)
      keep(key,active)
      remember(key,active)
      setCookie(cookieValue,term(active)/1000)
    }
    if(op==='push'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      const {action}=data
      if(action==='on'){
        const subscription=readSubscription(data.subscription)
        check(subscription,'此浏览器的推送服务不受支持')
        push.save(active.device,id,subscription,data.quiet===true,data.dm===true,'https://'+req.headers.host)
        extend()
      }else if(action==='off'){
        push.remove(active.device)
        if(active.until>Date.now()+day)extend()
      }else if(action==='test'){
        check(!(pushTests.get(id)>Date.now()-5000),'请稍等几秒再试',429)
        pushTests.set(id,Date.now())
        return {sent:await push.test(active.device)}
      }else check(action==='key')
      return {key:push.publicKey,on:push.enabled(active.device)}
    }
    if(active.until<Date.now()+29*day&&lasting(active))extend()
    if(op==='security'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      const {action}=data
      if(action==='ack'){
        if(active.alert?.device===data.device){
          delete active.alert
          remember(key,active)
        }
      }else if(action==='password'){
        const {currentPass,newPass}=data
        check([currentPass,newPass].every(v=>typeof v==='string'&&v.length>=8&&v.length<=128),'密码需为 8 至 128 个字符')
        check(currentPass!==newPass,'请使用不同的新密码')
        const row=get('SELECT salt,secret FROM accounts WHERE id=?',id)
        const valid=await passwordGuard(id,async()=>timingSafeEqual(row.secret,await derive(currentPass,row.salt,64)))
        check(valid,'当前密码不正确',403)
        const salt=token(),secret=await derive(newPass,salt,64)
        check(session(req).id===id,'请重新登录',401)
        // Old logins must not outlive the old password, even if the server stops right here.
        db.exec('BEGIN IMMEDIATE')
        const changed=run('UPDATE accounts SET salt=?,secret=? WHERE id=? AND salt=?',salt,secret,id,row.salt).changes
        if(changed)run('DELETE FROM logins WHERE account=?',id)
        db.exec('COMMIT')
        check(changed,'密码已变更，请重试',409)
        sessions.delete(key)
        const value=token()
        issue(value,active)
        setCookie(value,term(active)/1000)
      }else check(['list','revoke','others'].includes(action))
      if(action==='revoke'||action==='others'||action==='password'){
        let removed=false
        for(const [k,s] of sessions)if(s.id===id&&s!==active&&(action!=='revoke'||data.device===s.device)){
          revoke(k)
          removed=true
        }
        check(action!=='revoke'||removed,'该登录已结束，请刷新',409)
      }
      return devices(active)
    }
    if(op==='audit'){
      const sid=field(data.space,24)
      check(allowed(sid,id,op),'无权查看操作日志',403)
      return {events:all('SELECT actor,action,detail,created FROM space_events WHERE space=? ORDER BY id DESC LIMIT 100',sid)}
    }
    if(op==='roster'){
      const sid=field(data.space,24),rank=role(sid,id)
      check(data.viewer===id&&rank,'无法查看频道',403)
      return together(()=>{
        const {people,tag}=members(sid)
        // Pages that already hold this member list do not download all its photos again
        return {role:rank,...community(sid,rank,id),peopleTag:tag,...(data.peopleTag!==tag&&data.people!==false&&{people})}
      })
    }
    if(op==='channelNotification'){
      const channel=field(data.channel,24),mode=data.mode
      const room=get('SELECT space FROM channels WHERE id=?',channel)
      check(data.viewer===id&&room&&role(room.space,id),'无法更改此频道的通知',403)
      check(['default','all','mentions','muted'].includes(mode),'无效的通知选项')
      if(mode==='default')run('DELETE FROM channel_notifications WHERE channel=? AND account=?',channel,id)
      else run('INSERT OR REPLACE INTO channel_notifications VALUES(?,?,?)',channel,id,mode)
      return {mode}
    }
    if(op==='channelReadAll'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return markChannelAllRead(field(data.channel,24),id,active.device)
    }
    if(op==='unreadInbox'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return together(()=>unreadInbox(id,active.device))
    }
    if(op==='inboxReadAll'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return markInboxRead(id,active.device,data.filter)
    }
    if(op==='storage'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return storage(id,data)
    }
    if(op==='friends'||op==='call'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      if(op==='call')return callAction(id,data,active.device)
      const result=friends(id,data)
      if(active.alert)result.loginAlert=active.alert
      return result
    }
    const {space}=data
    if(op==='profile'){
      check(Number.isInteger(data.color)&&data.color>=0&&data.color<6)
      if(data.photo!==undefined&&data.photo!==null){
        check(typeof data.photo==='string'&&data.photo.length<=16000&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(data.photo),'头像格式不正确或图片过大')
      }
      run('UPDATE accounts SET nick=?,color=? WHERE id=?',field(data.nick,24),data.color,id)
      if(data.photo===null)run('DELETE FROM avatars WHERE account=?',id)
      else if(data.photo)run('INSERT OR REPLACE INTO avatars VALUES(?,?)',id,data.photo)
    }else if(op==='create'){
      const sid=token()
      const label=field(data.label,32)
      db.exec('BEGIN')
      try{
        run('INSERT INTO spaces VALUES(?,?,?)',sid,label,token())
        run('INSERT INTO members VALUES(?,?,?)',sid,id,'owner')
        audit(sid,id,'创建服务器',label)
        for(const name of ['语音大厅','休息室'])run('INSERT INTO channels VALUES(?,?,?,?)',token(),sid,'常用频道',name)
        db.exec('COMMIT')
      }catch(e){db.exec('ROLLBACK');throw e}
      return {...info(id),selected:sid}
    }else if(op==='accept'){
      return joinSpace(id,{invite:field(data.invite,24)})
    }else if(op==='joinListing'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      return joinSpace(id,{space:field(space,24)})
    }else if(op==='spaceListing'){
      check(data.viewer===id,'账号已切换，请刷新页面',401)
      const sid=field(space,24),{topic,description,published}=data
      check(role(sid,id)==='owner','仅服主可以管理大厅招募',403)
      check(typeof topic==='string'&&Object.hasOwn(discoveryTopics,topic),'请选择有效的主题分类')
      check(typeof description==='string'&&description.length<=160,'招募介绍最多 160 个字符')
      check(typeof published==='boolean')
      run('INSERT OR REPLACE INTO space_listings VALUES(?,?,?,?)',sid,topic,description.trim(),Number(published))
    }else if(op==='kick'||op==='ban'||op==='depart'){
      const sid=field(space,24)
      const target=op==='depart'?id:field(data.target,24)
      const rank=role(sid,id),other=role(sid,target)
      check(other&&other!=='owner','服主不能退出或被移除',403)
      check(op==='depart'||(target!==id&&(rank==='owner'||rank==='admin'&&other==='member')),'权限不足',403)
      db.exec('BEGIN IMMEDIATE')
      try{
        for(const table of ['channel_reads','channel_unread_marks','channel_mutes']){
          run(`DELETE FROM ${table} WHERE account=? AND channel IN (SELECT id FROM channels WHERE space=?)`,target,sid)
        }
        run('DELETE FROM members WHERE space=? AND account=?',sid,target)
        if(op==='ban')run('INSERT OR REPLACE INTO space_bans VALUES(?,?,?,?)',sid,target,id,Date.now())
        audit(sid,id,({kick:'移出成员',ban:'封禁成员',depart:'退出服务器'})[op],'@'+profile(target).login)
        db.exec('COMMIT')
      }catch(e){db.exec('ROLLBACK');throw e}
      disconnect(sid,target)
    }else if(op==='unban'){
      const sid=field(space,24),target=field(data.target,24),rank=role(sid,id)
      check(rank==='owner'||rank==='admin','权限不足',403)
      const ban=get('SELECT actor FROM space_bans WHERE space=? AND account=?',sid,target)
      check(ban,'该用户未被封禁',404)
      check(canUnban(sid,rank,ban.actor),'服主设置的封禁只能由服主解除',403)
      run('DELETE FROM space_bans WHERE space=? AND account=?',sid,target)
      audit(sid,id,'解除封禁','@'+profile(target).login)
    }else if(op!=='state'){
      const sid=field(space,24)
      const rank=role(sid,id)
      check(allowed(sid,id,op),'没有该操作的权限',403)
      const channelName=key=>get('SELECT label FROM channels WHERE space=? AND id=?',sid,key)?.label
      if(op==='capacity'){
        const key=field(data.channel,24),limit=data.capacity
        check(channelName(key),'频道不存在',404)
        check(Number.isInteger(limit)&&limit>=1&&limit<=6,'请选择 1 至 6 人')
        check(live.count(key)<=limit,'频道当前人数超过所选上限',409)
        run('INSERT OR REPLACE INTO channel_limits VALUES(?,?)',key,limit)
        audit(sid,id,'修改人数上限',channelName(key)+' · '+limit+' 人')
      }else if(op==='announcement'){
        check(typeof data.body==='string'&&data.body.length<=500,'公告最多 500 个字符')
        if(data.body.trim())run('INSERT OR REPLACE INTO announcements VALUES(?,?,?,?)',sid,data.body.trim(),profile(id).nick,Date.now())
        else run('DELETE FROM announcements WHERE space=?',sid)
        audit(sid,id,data.body.trim()?'发布公告':'撤下公告')
      }else if(op==='badge'||op==='deleteBadge'){
        updateBadgeGroup(sid,data,id)
      }else if(op==='rename'){
        const key=field(data.channel,24),label=field(data.label,32)
        const channel=get('SELECT category,label FROM channels WHERE id=? AND space=?',key,sid)
        check(channel,'频道不存在',404)
        check(!get('SELECT id FROM channels WHERE space=? AND category=? AND label=? AND id<>?',sid,channel.category,label,key),'分类中已有同名频道',409)
        run('UPDATE channels SET label=? WHERE space=? AND id=?',label,sid,key)
        audit(sid,id,'重命名频道',channel.label+' → '+label)
      }else if(op==='reorder'||op==='move'){
        const key=field(data.channel,24)
        check(get('SELECT space FROM channels WHERE id=?',key)?.space===sid,'频道不存在',404)
        if(op==='reorder'){
          reorder(sid,key,data)
          if(data.anchor)audit(sid,id,'频道排序',channelName(key)+' → '+channelName(data.anchor)+(data.side==='after'?'之后':'之前'))
          else audit(sid,id,data.step===1?'下移频道':'上移频道',channelName(key))
        }
        else{
          const target=field(data.target,24),other=role(sid,target)
          check(target!==id&&(other==='member'||rank==='owner'&&other==='admin'),'无法移动该成员',403)
          const destination=field(data.destination,24)
          const dest=get('SELECT id,label,category FROM channels WHERE id=? AND space=?',destination,sid)
          check(dest&&destination!==key,'请选择同一服务器中的其他频道')
          check(!policy(destination),'只能移入全员开放的频道',403)
          live.move(key,target,field(data.peer,24),{...dest,capacity:capacity(destination)})
          audit(sid,id,'移动成员','@'+profile(target).login+' · '+channelName(key)+' → '+dest.label)
        }
      }else if(op==='access'||op==='silence'){
        const key=field(data.channel,24)
        check(get('SELECT space FROM channels WHERE id=?',key)?.space===sid,'频道不存在',404)
        if(op==='access'){
          check(['open','admins','password'].includes(data.mode))
          let salt=null,secret=null
          if(data.mode==='password'){
            check(typeof data.password==='string'&&data.password.trim().length>=6&&data.password.length<=128,'频道密码需为 6 至 128 位')
            salt=token()
            secret=await derive(data.password,salt,64)
            check(session(req).id===id&&['owner','admin'].includes(role(sid,id)),'权限已变更',403)
          }
          if(data.mode==='open')run('DELETE FROM channel_access WHERE channel=?',key)
          else{
            run('INSERT OR REPLACE INTO channel_access VALUES(?,?,?,?)',key,data.mode,salt,secret)
            moderate(key,account=>role(sid,account)==='member')
          }
          audit(sid,id,'调整频道权限',channelName(key)+' · '+({open:'全员',admins:'仅管理',password:'密码进入'})[data.mode])
        }else{
          const target=field(data.target,24),other=role(sid,target)
          check(typeof data.silenced==='boolean')
          check(target!==id&&(other==='member'||rank==='owner'&&other==='admin'),'无法管理该成员',403)
          run(data.silenced?'INSERT OR IGNORE INTO channel_mutes VALUES(?,?)':'DELETE FROM channel_mutes WHERE channel=? AND account=?',key,target)
          moderate(key,account=>account===target,data.silenced)
          audit(sid,id,data.silenced?'禁言':'解除禁言','@'+profile(target).login+' · '+channelName(key))
        }
      }else if(op==='channel'){
        const category=field(data.category,20),label=field(data.label,32)
        check(!get('SELECT id FROM channels WHERE space=? AND category=? AND label=?',sid,category,label),'该分类中已存在同名频道',409)
        run('INSERT INTO channels VALUES(?,?,?,?)',token(),sid,category,label)
        audit(sid,id,'新建频道',category+' / '+label)
      }else if(op==='rotate'){
        check(rank==='owner','仅服主可重置邀请',403)
        run('UPDATE spaces SET invite=? WHERE id=?',token(),sid)
        audit(sid,id,'重置邀请')
      }else if(op==='role'){
        check(rank==='owner','仅服主可以调整权限',403)
        const target=field(data.target,24)
        check(['admin','member'].includes(data.role)&&['admin','member'].includes(role(sid,target)))
        run('UPDATE members SET role=? WHERE space=? AND account=?',data.role,sid,target)
        audit(sid,id,data.role==='admin'?'设为管理员':'设为成员','@'+profile(target).login)
        for(const {id:key} of all('SELECT id FROM channels WHERE space=?',sid)){
          if(data.role==='member'&&policy(key))moderate(key,account=>account===target)
          if(data.role==='admin'&&silenced(key,target)){
            run('DELETE FROM channel_mutes WHERE channel=? AND account=?',key,target)
            moderate(key,account=>account===target,false)
          }
        }
      }else check(false)
    }
    return info(id)
  }
  return {api,botAction,musicAction,channel,channelPage,messageContext,record,markRead,markChannelUnread,change,enterCall,saveFile,download,device:req=>session(req).device,whoami:req=>session(req).id||null,close:()=>{
    for(const s of sessions.values())clearTimeout(s.timer)
    for(const c of calls.values())clearTimeout(c.timer)
    for(const {timer} of waiting.values())clearTimeout(timer)
    db.close()
  }}
}
