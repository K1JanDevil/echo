// Run the installed server on an ephemeral port with a disposable account.
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'

const [mode,db]=process.argv.slice(2)
assert.equal(existsSync(db),mode!=='create')
if(mode==='inspect'){
  const stored=new DatabaseSync(db,{readOnly:true})
  assert.equal(stored.prepare('SELECT login FROM accounts').get().login,'installcheck')
  stored.close()
}else{
  const root=dirname(process.execPath)
  const {createServer}=await import(pathToFileURL(join(root,'server.mjs')))
  const server=createServer([],{database:db})
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  try{
    const result=await fetch('http://127.0.0.1:'+server.address().port+'/account',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({op:mode==='create'?'register':'login',login:'installcheck',nick:'Test',pass:'test-only-local'})
    })
    assert.equal(result.status,200)
    assert.equal((await result.json()).me.login,'installcheck')
  }finally{
    server.close()
  }
}
