let csrf='',players=[],editing=null;const $=id=>document.getElementById(id);const form=$('playerForm');
async function api(path,method='GET',data){
  let r;
  try{
    r=await fetch('/api/'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:data===undefined?undefined:JSON.stringify(data),cache:'no-store'});
  }catch{
    throw Error('Não foi possível conectar ao servidor');
  }
  let payload={};
  try{payload=await r.json()}catch{}
  if(!r.ok){
    const detail=typeof payload.detail==='string'?payload.detail:'Dados inválidos';
    const error=Error(detail);error.status=r.status;throw error;
  }
  return payload;
}
function status(t,state='ok'){
  const el=$('message');el.dataset.state=state;el.textContent=t;
}
function admin(on){$('admin').hidden=!on;$('logout').hidden=!on;$('login').hidden=on;render()}
function render(){
  const q=$('search').value.trim().toLowerCase(),list=$('list');
  list.replaceChildren();
  const filtered=players.filter(p=>(p.name+' '+p.nickname).toLowerCase().includes(q));
  if(!filtered.length){
    const empty=document.createElement('p');empty.textContent=q?'Nenhum jogador encontrado.':'Nenhum jogador cadastrado.';list.append(empty);return;
  }
  for(const p of filtered){
    const card=document.createElement('article'),av=document.createElement(p.photo?'img':'span');
    if(p.photo){av.src=p.photo;av.alt='';}else{av.className='avatar';av.textContent=p.nickname[0].toUpperCase()}
    const info=document.createElement('div');info.className='info';
    const name=document.createElement('strong');name.textContent=p.nickname;
    const detail=document.createElement('small');detail.textContent=p.name+' • '+p.position+' • '+(p.active?'Ativo':'Inativo');
    const link=document.createElement('a');link.className='profile-link';link.href='/profile.html?id='+p.id;link.textContent='Ver perfil';
    info.append(name,detail,link);card.append(av,info);
    if(csrf){
      const b=document.createElement('button');b.type='button';b.textContent='Editar';b.setAttribute('aria-label','Editar '+p.nickname);
      b.onclick=()=>{editing=p.id;for(const k of ['name','nickname','position','photo'])form.elements[k].value=p[k]||'';form.elements.active.checked=p.active;$('formTitle').textContent='Editar jogador';form.scrollIntoView({behavior:'smooth'})};
      card.append(b);
    }
    list.append(card);
  }
}
async function load(){
  const list=$('list');list.setAttribute('aria-busy','true');
  try{players=await api('players');render()}finally{list.removeAttribute('aria-busy')}
}
function reset(){editing=null;form.reset();$('formTitle').textContent='Cadastrar jogador'}
$('cancel').onclick=reset;$('search').oninput=render;
$('loginForm').onsubmit=async e=>{
  e.preventDefault();const submit=e.submitter||e.target.querySelector('button');submit.disabled=true;
  try{csrf=(await api('login','POST',Object.fromEntries(new FormData(e.target)))).csrf;admin(true);window.showWelcome?.();await load();e.target.reset();status('Login realizado')}
  catch(e){status(e.message,'error')}
  finally{submit.disabled=false}
};
$('logout').onclick=async()=>{
  try{await api('logout','POST');csrf='';players=players.map(p=>({...p,name:p.nickname,photo:null}));reset();admin(false);await load();status('Sessão encerrada')}
  catch(e){status(e.message,'error')}
};
form.onsubmit=async e=>{
  e.preventDefault();const submit=e.submitter||e.target.querySelector('button');submit.disabled=true;
  const d=Object.fromEntries(new FormData(form));d.active=form.elements.active.checked;d.photo=d.photo||null;
  try{await api('players'+(editing?'/'+editing:''),editing?'PUT':'POST',d);reset();await load();status('Jogador salvo')}
  catch(e){status(e.message,'error')}
  finally{submit.disabled=false}
};
(async()=>{
  try{csrf=(await api('me')).csrf;admin(true)}
  catch(e){if(e.status!==401)status(e.message,'error')}
  try{await load()}catch(e){status(e.message,'error')}
})();
