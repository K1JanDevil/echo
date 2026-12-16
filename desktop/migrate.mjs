import {DatabaseSync,backup} from 'node:sqlite'
import {existsSync,mkdirSync,renameSync,rmSync,statSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {directory} from '../directory.mjs'

function checked(file){
  const db=new DatabaseSync(file,{readOnly:true,timeout:3000})
  try{
    db.exec('PRAGMA trusted_schema=OFF')
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') OR sql LIKE 'CREATE VIRTUAL%'").get())
      throw Error('不支持的数据库结构')
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
      throw Error('数据库完整性检查失败')
    for(const table of ['accounts','members','spaces','channels','messages','private_messages','attachments'])
      db.prepare('SELECT * FROM '+table+' LIMIT 0').all()
    db.prepare('SELECT id,login,nick,salt,secret,color FROM accounts LIMIT 0').all()
    return db
  }catch(error){db.close();throw error}
}

async function snapshot(source,destination){
  const db=checked(source)
  try{await backup(db,destination)}
  finally{db.close()}
  checked(destination).close()
}

export async function migrate(source,target){
  const folder=dirname(target),id=randomUUID()
  if(resolve(source).toLowerCase()===resolve(target).toLowerCase())throw Error('请选择其他数据库')
  const staging=join(folder,id+'.sqlite')
  const reference=join(folder,id+'-schema.sqlite')
  const saved=join(folder,'Backups','echo-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+id+'.sqlite')
  const original=existsSync(target)?statSync(target):null
  try{
    await snapshot(source,staging)
    // Apply supported Echo schema upgrades to the disposable copy only.
    directory(staging,false).close()
    directory(reference,false).close()
    const schema=file=>{
      const db=checked(file)
      try{return JSON.stringify(db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' ORDER BY name").all())}
      finally{db.close()}
    }
    if(schema(staging)!==schema(reference))throw Error('数据版本不匹配，请先升级 Echo')
    if(original){
      mkdirSync(dirname(saved),{recursive:true})
      await snapshot(target,saved)
    }
    if((existsSync(target)?statSync(target).mtimeMs:null)!==(original?.mtimeMs??null)||
      ['-wal','-shm','-journal'].some(ext=>existsSync(target+ext)))throw Error('目标数据库正在使用，请关闭其他服务后重试')
    renameSync(staging,target)
    return original?saved:''
  }finally{
    for(const file of [staging,reference])for(const ext of ['','-journal','-wal','-shm'])rmSync(file+ext,{force:true})
  }
}
