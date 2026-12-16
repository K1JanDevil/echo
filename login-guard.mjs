// One guard per server. Only normalized login names and timing data are retained.
export function loginGuard(now=Date.now){
  const entries=new Map()
  const windowMs=15*60_000
  function wait(seconds){
    throw Object.assign(new Error('登录尝试过于频繁'),{status:429,retryAfter:seconds})
  }
  return async function verify(login,checkPassword){
    const start=now()
    for(const [key,item] of entries){
      if(!item.busy&&item.expires<=start)entries.delete(key)
    }
    const item=entries.get(login)??{failures:0,until:0}
    if(item.until>start)wait(Math.ceil((item.until-start)/1000))
    if(item.busy||(!entries.has(login)&&entries.size>=4096))wait(1)
    item.busy=true
    entries.set(login,item)
    try{
      if(await checkPassword()){
        entries.delete(login)
        return true
      }
      const time=now()
      item.expires=time+windowMs
      item.failures++
      if(item.failures>=5){
        const delay=Math.min(300,30*2**(item.failures-5))
        item.until=time+delay*1000
        wait(delay)
      }
      return false
    }finally{
      item.busy=false
      if(!item.failures)entries.delete(login)
    }
  }
}
