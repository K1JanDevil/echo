import {generateKeyPairSync,createPublicKey,createHash,sign} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync,readFileSync,renameSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const [action,version]=process.argv.slice(2)
const key='signing/release.pem'
if(action==='init'){
  mkdirSync('signing',{recursive:true})
  if(existsSync('release.pub')||existsSync(key))throw Error('Signing identity already exists')
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  writeFileSync(key,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600})
  writeFileSync('release.pub',publicKey.export({format:'pem',type:'spki'}),{flag:'wx'})
}else{
  if(!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))throw Error('Invalid version')
  const secret=readFileSync(key)
  if(!createPublicKey(secret).equals(createPublicKey(readFileSync('release.pub'))))throw Error('Unexpected release key')
  if(action==='prepare')writeFileSync('build/version.txt',version)
  else if(action==='sign'){
    const bytes=readFileSync('dist/Echo-Setup-'+version+'-x64.exe')
    const payload=JSON.stringify({version,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
    const signature=sign(null,Buffer.from(payload),secret).toString('base64')
    writeFileSync('dist/latest.tmp',JSON.stringify({payload,signature}))
    renameSync('dist/latest.tmp','dist/latest.json')
  }else throw Error('Unknown command')
}
