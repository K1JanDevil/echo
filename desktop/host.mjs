import {createServer} from '../server.mjs'
import {fileURLToPath} from 'node:url'

const test=process.argv.includes('--self-test')
const database=test?':memory:':process.env.ECHO_DESKTOP_DB||fileURLToPath(new URL('../echo.sqlite',import.meta.url))
const server=createServer([],{database})
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(test?0:8792,'127.0.0.1',()=>console.log(String(server.address().port)))
// The pipe closes when the desktop process exits, even after a crash.
process.stdin.resume()
process.stdin.once('end',()=>{
  server.closeAllConnections()
  server.close(()=>process.exit(0))
})
