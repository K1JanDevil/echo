// Public space directory and recruitment
function workspaceHome(){
  return `<div class="homeHero">${art}<h1>主页</h1><div class="line">
    <button class="primary" onclick="discoveryLobby()">浏览发现大厅</button>
    <button onclick="editor('create')">新建服务器</button></div></div>
    <h2 class="recommendHeading">推荐服务器</h2>
    <div id="homeRecommendations" class="discoveryGrid" role="status">正在查找公开域…</div>`
}
function listingCard(entry,topics){
  const action=entry.joined?'打开':accountState.me?'加入域':'登录后加入'
  return `<article class="discoveryCard">
    <div class="line"><div class="discoveryInitial" aria-hidden="true">${esc([...entry.label][0])}</div>
      <div><h2>${esc(entry.label)}</h2><small>${esc(topics[entry.topic])} · ${entry.memberCount} 位成员</small></div></div>
    ${entry.description?`<p>${esc(entry.description)}</p>`:''}
    <button class="primary" data-space="${esc(entry.id)}" aria-label="${action} ${esc(entry.label)}">${action}</button>
  </article>`
}
function openListing(button){
  if(!accountState.me)return editor('login')
  const space=button.dataset.space
  if(accountState.spaces.some(v=>v.id===space))return openWorkspace(space)
  act({op:'joinListing',space,viewer:accountState.me.id})
}
async function loadRecommendations(target){
  try{
    const res=await post('/account',{op:'discover',recommended:true},{signal:AbortSignal.timeout(8000)})
    if(!res.ok)throw Error()
    const {listings,topics}=await res.json()
    if(!target.isConnected)return
    target.innerHTML=listings.map(entry=>listingCard(entry,topics)).join('')||'<p class="muted">暂无可推荐的公开服务器。</p>'
    target.onclick=event=>{
      const button=event.target.closest('button[data-space]')
      if(button)openListing(button)
    }
  }catch{if(target.isConnected)target.textContent='暂时无法加载推荐，可打开「发现大厅」重试。'}
}
function discoveryLobby(){
  const previous=$('#discoveryFilters')
  const query=previous?.elements.query.value||''
  const topic=previous?.elements.topic.value||''
  document.body.classList.add('home')
  main.className='discovery'
  main.innerHTML=`<section class="discoveryPage" aria-labelledby="discoveryTitle">
    <div class="line discoveryHeading"><h1 id="discoveryTitle">发现大厅</h1>
      <button class="push" id="leaveDiscovery">${accountState.me?'我的服务器':'返回首页'}</button>
      ${accountState.me?'':'<button onclick="editor(\'register\')">注册</button>'}</div>
    <form id="discoveryFilters">
      <label>搜索公开域<input type="search" name="query" maxlength="80" placeholder="输入域名或招募关键词" value="${esc(query)}"></label>
      <label>主题分类<select name="topic"><option value="">全部主题</option></select></label>
      <button class="primary">搜索</button>
    </form>
    <p id="notice" role="status"></p>
    <div id="discoveryResults" class="discoveryGrid" aria-busy="true"></div>
    <div class="line discoveryPages" hidden><button id="discoveryPrevious">上一页</button><button id="discoveryNext">下一页</button></div>
  </section>`
  $('#hint').textContent=''
  $('#leaveDiscovery').onclick=()=>accountState.me?openWorkspace():lobby()
  const form=$('#discoveryFilters'),select=form.elements.topic,results=$('#discoveryResults'),notice=$('#notice')
  const back=$('#discoveryPrevious'),next=$('#discoveryNext')
  let request=0,offset=0,pageSize=0
  async function load(start,category=select.value){
    const currentRequest=++request
    results.setAttribute('aria-busy','true')
    next.disabled=back.disabled=true
    notice.textContent='正在查找公开域…'
    try{
      const response=await post('/account',{op:'discover',topic:category,query:form.elements.query.value,offset:start},
        {signal:AbortSignal.timeout(10000)})
      if(!response.ok)throw Error((await response.text())||'暂时无法打开大厅')
      const {topics,listings,hasMore,pageSize:size}=await response.json()
      if(!form.isConnected||request!==currentRequest)return
      if(select.options.length===1){
        for(const [key,label] of Object.entries(topics))select.add(new Option(label,key))
        select.value=category
      }
      offset=start
      pageSize=size
      notice.textContent=listings.length?'':category||form.elements.query.value.trim()?'没有找到符合条件的公开域':'暂无公开招募的域'
      results.innerHTML=listings.map(entry=>listingCard(entry,topics)).join('')
      back.disabled=!offset
      next.disabled=!hasMore
      back.parentNode.hidden=!offset&&!hasMore
    }catch(error){
      if(form.isConnected&&request===currentRequest){
        notice.textContent=error.message
        results.replaceChildren()
        back.parentNode.hidden=true
      }
    }finally{
      if(form.isConnected&&request===currentRequest)results.setAttribute('aria-busy','false')
    }
  }
  form.onsubmit=event=>{event.preventDefault();load(0)}
  select.onchange=()=>load(0)
  back.onclick=()=>load(Math.max(0,offset-pageSize))
  next.onclick=()=>load(offset+pageSize)
  results.onclick=event=>{
    const button=event.target.closest('button[data-space]')
    if(!button||results.getAttribute('aria-busy')==='true')return
    openListing(button)
  }
  load(0,topic)
}
