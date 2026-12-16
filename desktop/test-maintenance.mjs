import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {directory} from '../directory.mjs'
import {migrate} from './migrate.mjs'
import {update} from './updates.mjs'

function workspace(t){
  const dir=mkdtempSync(join(tmpdir(),'Echo 迁移-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function seed(path,login){
  directory(path,false).close()
  const db=new DatabaseSync(path)
  db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)').run('a',login,'salt',Buffer.alloc(64),login,1)
  db.exec("INSERT INTO spaces VALUES('s','Echo','invite');INSERT INTO members VALUES('s','a','owner')")
  db.exec("INSERT INTO channels(id,space,category,label) VALUES('c','s','test','room')")
  db.prepare('INSERT INTO messages(channel,nick,body) VALUES(?,?,?)').run('c',login,'hello '+login)
  db.close()
}
function inspect(path){
  const db=new DatabaseSync(path,{readOnly:true})
  try{return db.prepare('SELECT login,body FROM accounts,messages').get()}
  finally{db.close()}
}
test('import, retain source, restore backup, reject invalid input',async t=>{
  const base=workspace(t),src=join(base,'开发.sqlite'),dest=join(base,'echo.sqlite')
  seed(src,'first');seed(dest,'second')
  const before=readFileSync(src)
  const backup=await migrate(src,dest)
  assert.deepEqual(readFileSync(src),before)
  assert.equal(inspect(dest).body,'hello first')
  assert.equal(inspect(backup).login,'second')
  await migrate(backup,dest)
  assert.equal(inspect(dest).login,'second')
  const invalid=join(base,'wrong.sqlite')
  writeFileSync(invalid,'not sqlite')
  await assert.rejects(migrate(invalid,dest))
  await assert.rejects(migrate(dest,dest))
  const db=new DatabaseSync(src)
  db.exec('ALTER TABLE accounts ADD COLUMN unsupported INTEGER')
  db.close()
  await assert.rejects(migrate(src,dest))
  assert.equal(inspect(dest).login,'second')
})
test('signed update, version ordering and rejection of altered files',async t=>{
  const dir=workspace(t),cache=join(dir,'Updates')
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const bytes=Buffer.from('fixture')
  const version='0.10.0'
  const payload=JSON.stringify({version,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
  const signature=sign(null,Buffer.from(payload),privateKey).toString('base64')
  const manifest=join(dir,'latest.json'),file=join(dir,'Echo-Setup-'+version+'-x64.exe')
  writeFileSync(manifest,JSON.stringify({payload,signature}))
  writeFileSync(file,bytes)
  const check=(current,expected)=>update(dir,current,publicKey,cache,expected)
  assert.equal(await check('0.9.1'),version)
  assert.equal(await check(version),'')
  assert.equal(await check('1.0.0'),'')
  assert.equal(existsSync(cache),false)
  await assert.rejects(check('0.1.0','0.9.9'))
  assert.deepEqual(readFileSync(await check('0.9.1',version)),bytes)
  writeFileSync(file,'changed')
  await assert.rejects(check('0.1.0',version))
  writeFileSync(manifest,JSON.stringify({payload:payload+' ',signature}))
  await assert.rejects(check('0.1.0'))
  await assert.rejects(update('http://example.invalid','0.1.0',publicKey,cache))
})
