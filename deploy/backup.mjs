// 用法：node backup.mjs 数据库文件 备份目录。服务运行时也可以执行。
import {DatabaseSync} from 'node:sqlite'
import {existsSync,readdirSync,renameSync,rmSync} from 'node:fs'
import {join} from 'node:path'

const keep=14
const [source,folder]=process.argv.slice(2)
if(!source||!folder)throw Error('用法：node backup.mjs 数据库文件 备份目录')
if(!existsSync(source))throw Error('找不到数据库：'+source)
const target=join(folder,'echo-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite')
const partial=target+'.partial'
const db=new DatabaseSync(source)
try{
  db.exec('PRAGMA busy_timeout=10000')
  db.prepare('VACUUM INTO ?').run(partial)
}catch(error){
  rmSync(partial,{force:true})
  throw error
}finally{db.close()}
const copy=new DatabaseSync(partial,{readOnly:true})
const {integrity_check:result}=copy.prepare('PRAGMA integrity_check').get()
copy.close()
if(result!=='ok'){
  rmSync(partial,{force:true})
  throw Error('备份校验失败：'+result)
}
renameSync(partial,target)
const saved=readdirSync(folder).filter(name=>/^echo-.*\.sqlite$/.test(name)).sort()
for(const name of saved.slice(0,-keep))rmSync(join(folder,name))
console.log('已备份到 '+target)
