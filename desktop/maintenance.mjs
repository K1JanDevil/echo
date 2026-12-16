import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {migrate} from './migrate.mjs'
import {update} from './updates.mjs'

try{
  const {action,source,folder,expected}=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  const asset=name=>readFileSync(new URL(name,import.meta.url),'utf8').trim()
  if(action==='import')console.log(await migrate(source,join(folder,'echo.sqlite')))
  else if(action==='update')console.log(await update(source,asset('version.txt'),asset('release.pub'),join(folder,'Updates'),expected))
  else throw Error('不支持此操作')
}catch(error){
  console.error(error.message)
  process.exitCode=1
}
