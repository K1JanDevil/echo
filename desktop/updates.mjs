import {createHash,verify,randomUUID} from 'node:crypto'
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'

async function fetchFile(source,name,limit){
  if(isAbsolute(source)&&!source.startsWith('\\\\')){
    const path=join(source,name)
    if((await stat(path)).size>limit)throw Error('文件超出大小限制')
    return readFile(path)
  }
  const base=new URL(source)
  if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)throw Error('更新源必须是 HTTPS 目录或本地文件夹')
  if(!base.pathname.endsWith('/'))base.pathname+='/'
  const res=await fetch(new URL(name,base),{redirect:'error',signal:AbortSignal.timeout(limit>16384?180000:15000)})
  if(!res.ok||!res.body)throw Error('更新源不可用')
  let size=0
  const buffers=[]
  for await(const chunk of res.body){
    size+=chunk.length
    if(size>limit)throw Error('下载超出大小限制')
    buffers.push(chunk)
  }
  return Buffer.concat(buffers)
}

function rank(version){
  if(typeof version!=='string'||!/^(\d{1,5}\.){2}\d{1,5}$/.test(version))throw Error('版本号无效')
  return version.split('.').reduce((n,v)=>n*100000+Number(v),0)
}

export async function update(source,current,key,folder,expected){
  const {payload,signature}=JSON.parse(await fetchFile(source,'latest.json',16384))
  if(typeof payload!=='string'||!verify(null,Buffer.from(payload),key,Buffer.from(signature,'base64')))throw Error('更新签名无效')
  const {version,size,sha256}=JSON.parse(payload)
  if(!Number.isSafeInteger(size)||size<1||size>200*1024*1024||!/^[a-f0-9]{64}$/.test(sha256))throw Error('更新信息无效')
  if(rank(version)<=rank(current))return ''
  if(!expected)return version
  if(expected!==version)throw Error('版本已变化，请重新检查')
  const bytes=await fetchFile(source,'Echo-Setup-'+version+'-x64.exe',size)
  if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('安装包校验失败')
  await mkdir(folder,{recursive:true})
  const path=join(folder,'Echo-'+version+'-'+randomUUID()+'.exe')
  await writeFile(path,bytes,{flag:'wx'})
  return path
}
