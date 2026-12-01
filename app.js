const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const STORE = 'nexo-local-v2';
const DB_NAME = 'nexo-local-db';
const AI_CONFIG = 'nexo-ai-config-v1';
const AI_KEY = 'nexo-ai-session-key';
const state = {data:null, selected:new Set(), nodes:[], dragging:null, moved:false};

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const normPhone = value => String(value || '').replace(/\D/g, '').replace(/^34(?=\d{9}$)/, '');
const normLocation = value => norm(value).replace(/^\d{5}\s+/, '');
const normAddress = value => norm(value)
  .replace(/\b(CALLE|CARRER|CLL?)\b/g, ' CL ')
  .replace(/\b(AVENIDA|AVINGUDA|AVG|AVDA?)\b/g, ' AV ')
  .replace(/\b(PLACA|PLAZA|PLZ|PLC)\b/g, ' PL ')
  .replace(/\b(PASEO|PASSEIG|PG)\b/g, ' PG ')
  .replace(/\s+/g, ' ').trim();
const clamp = (n,min,max) => Math.max(min, Math.min(max,n));
const pairKey = (a,b) => `${Math.min(a,b)}:${Math.max(a,b)}`;

function emptyData(){return {version:2,companies:[],relations:[],evidence:[],groups:[],positions:{},ignoredPairs:[],counters:{company:0,relation:0,evidence:0,group:0}}}
function ensureData(data){
  const clean = {...emptyData(), ...data};
  clean.companies = Array.isArray(clean.companies) ? clean.companies : [];
  clean.relations = Array.isArray(clean.relations) ? clean.relations : [];
  clean.evidence = Array.isArray(clean.evidence) ? clean.evidence : [];
  clean.groups = Array.isArray(clean.groups) ? clean.groups : [];
  clean.ignoredPairs = Array.isArray(clean.ignoredPairs) ? clean.ignoredPairs : [];
  clean.positions = clean.positions || {};
  clean.counters = {...emptyData().counters, ...(clean.counters || {})};
  clean.counters.company = Math.max(clean.counters.company, ...clean.companies.map(c=>+c.id||0), 0);
  clean.counters.relation = Math.max(clean.counters.relation, ...clean.relations.map(r=>+r.id||0), 0);
  clean.counters.evidence = Math.max(clean.counters.evidence, ...clean.evidence.map(e=>+e.id||0), 0);
  clean.counters.group = Math.max(clean.counters.group, ...clean.groups.map(g=>+g.id||0), 0);
  clean.relations.forEach(r=>{r.reasons=Array.isArray(r.reasons)?r.reasons:[]; r.score=relationScore(r,clean)});
  return clean;
}
function openDatabase(){return new Promise((resolve,reject)=>{if(!('indexedDB'in window)){resolve(null);return}const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>request.result.createObjectStore('state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}
async function readDatabase(){const db=await openDatabase();if(!db)return null;return new Promise((resolve,reject)=>{const request=db.transaction('state','readonly').objectStore('state').get('main');request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)})}
async function writeDatabase(data){const db=await openDatabase();if(!db)return;return new Promise((resolve,reject)=>{const transaction=db.transaction('state','readwrite');transaction.objectStore('state').put(data,'main');transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(transaction.error)})}
function saveLocal(data=state.data){
  try{const serialized=JSON.stringify(data);if(serialized.length<3_500_000)localStorage.setItem(STORE,serialized);else localStorage.removeItem(STORE)}catch{try{localStorage.removeItem(STORE)}catch{}}
  return writeDatabase(data).catch(error=>console.warn('No se pudo guardar en IndexedDB',error));
}
async function localData(){
  if(state.data) return state.data;
  try {const small=JSON.parse(localStorage.getItem(STORE) || 'null'),large=small?null:await readDatabase();state.data=ensureData(small||large||emptyData())}
  catch {state.data=emptyData()}
  return state.data;
}
function relationScore(relation,data=state.data){
  const reasons=(relation.reasons||[]).reduce((sum,r)=>sum+clamp(Number(r.points)||0,0,33),0);
  const evidence=(data?.evidence||[]).filter(e=>e.relation_id===relation.id).reduce((sum,e)=>sum+clamp(Number(e.weight)||0,0,33),0);
  return reasons + evidence;
}
function activeRelations(){return state.data.relations.filter(r=>r.status!=='descartada')}
function color(kind){return ({holding:'#1d6b4d',empresa:'#497d91',aie:'#dc8546'}[kind]||'#98a09c')}

function addressParts(value){
  const normalized=normAddress(value), tokens=normalized.split(' ').filter(Boolean);
  const numberIndex=tokens.findIndex(t=>/^\d/.test(t));
  const streetTypes=new Set(['CL','AV','PL','PG','CTRA','CAMINO','RONDA','RAMBLA']);
  const street=(numberIndex<0?tokens:tokens.slice(0,numberIndex)).filter(t=>!streetTypes.has(t));
  const number=numberIndex<0?'':(tokens[numberIndex].match(/^\d+/)||[''])[0];
  const rawUnit=numberIndex<0?[]:tokens.slice(numberIndex+1);
  const unit=[];
  for(let i=0;i<rawUnit.length;i++){
    const token=rawUnit[i],next=rawUnit[i+1]||'';
    if(/^\d+$/.test(token))continue; // rangos del número de calle (168-170)
    if(['BLOQUE','TORRE','BL'].includes(token)){unit.push(`B${next.replace(/^B/,'')}`);if(next)i++;continue}
    if(['PLANTA','PISO'].includes(token)){unit.push(`P${next}`);if(next)i++;continue}
    if(['PRINCIPAL','PRAL'].includes(token)){unit.push(`PR${next}`);if(next)i++;continue}
    unit.push(token);
  }
  return {normalized,street,number,unit,unitRaw:rawUnit.join(' ')};
}
function tokenSimilarity(a,b){
  const aa=new Set(a),bb=new Set(b); if(!aa.size&&!bb.size)return 1;
  const intersection=[...aa].filter(x=>bb.has(x)).length;
  return (2*intersection)/(aa.size+bb.size||1);
}
function addressScore(a,b){
  if(!a.address||!b.address)return 0;
  const na=normAddress(a.address),nb=normAddress(b.address);
  const locationPenalty=(a.city&&b.city&&normLocation(a.city)!==normLocation(b.city))||(a.province&&b.province&&norm(a.province)!==norm(b.province));
  if(na===nb)return locationPenalty?20:33;
  const pa=addressParts(a.address),pb=addressParts(b.address);
  if(!pa.number||pa.number!==pb.number)return 0;
  const street=tokenSimilarity(pa.street,pb.street);
  if(street<.5)return 0;
  let score;
  if(street>=.9){
    const unit=tokenSimilarity(pa.unit,pb.unit);
    if(!pa.unit.length&&!pb.unit.length)score=30;
    else if(!pa.unit.length||!pb.unit.length)score=25;
    else if(unit===1)score=(pa.unitRaw!==pb.unitRaw&&/\b(BLOQUE|TORRE|BL)\b/.test(`${pa.unitRaw} ${pb.unitRaw}`))?25:30;
    else if(unit>=.65)score=25;
    else score=10;
  } else score=Math.round(12+street*18);
  return locationPenalty?Math.min(score,10):clamp(score,10,30);
}
function addressBucket(company){
  const p=addressParts(company.address);
  if(!p.number||!p.street.length)return '';
  return `${normLocation(company.city)}|${p.number}|${p.street.slice(0,3).sort().join('-')}`;
}
function upsertAutomaticRelation(data,a,b,reason){
  if(a.id===b.id)return;
  const key=pairKey(a.id,b.id);
  if(data.ignoredPairs.includes(key))return;
  let relation=data.relations.find(r=>pairKey(r.source_id,r.target_id)===key);
  if(!relation){relation={id:++data.counters.relation,source_id:Math.min(a.id,b.id),target_id:Math.max(a.id,b.id),status:'sugerida',relation_type:'indicio',origin:'automatic',reasons:[],created_at:new Date().toISOString()};data.relations.push(relation)}
  if(!relation.reasons.some(r=>r.automatic&&r.type===reason.type))relation.reasons.push({...reason,automatic:true});
  relation.score=relationScore(relation,data);
}
function linkMatches(data,companies,reasonFactory){
  if(companies.length<2)return;
  if(companies.length<=60){for(let i=0;i<companies.length;i++)for(let j=i+1;j<companies.length;j++)upsertAutomaticRelation(data,companies[i],companies[j],reasonFactory(companies[i],companies[j]))}
  else {for(let i=1;i<companies.length;i++)upsertAutomaticRelation(data,companies[0],companies[i],reasonFactory(companies[0],companies[i]))}
}
function rebuildAutomatic(data){
  for(const relation of data.relations)relation.reasons=(relation.reasons||[]).filter(r=>!r.automatic);
  data.relations=data.relations.filter(r=>r.origin!=='automatic'||r.reasons.length||data.evidence.some(e=>e.relation_id===r.id));
  const exactAddresses=new Map(),phones=new Map(),buckets=new Map();
  for(const company of data.companies){
    const exact=`${normAddress(company.address)}|${normLocation(company.city)}|${norm(company.province)}|${norm(company.country)}`;
    if(company.address){if(!exactAddresses.has(exact))exactAddresses.set(exact,[]);exactAddresses.get(exact).push(company)}
    for(const rawPhone of [company.phone,company.phone2,company.mobile]){const phone=normPhone(rawPhone);if(phone.length>=7){if(!phones.has(phone))phones.set(phone,[]);phones.get(phone).push(company)}}
    const bucket=addressBucket(company);if(bucket){if(!buckets.has(bucket))buckets.set(bucket,[]);buckets.get(bucket).push(company)}
  }
  for(const list of exactAddresses.values())linkMatches(data,list,()=>({type:'domicilio_exacto',label:'Domicilio fiscal idéntico',points:33,automatic:true}));
  for(const list of phones.values())linkMatches(data,[...new Map(list.map(c=>[c.id,c])).values()],()=>({type:'telefono',label:'Teléfono coincidente',points:20,automatic:true}));
  for(const list of buckets.values()){
    if(list.length>100)continue;
    for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
      if(normAddress(list[i].address)===normAddress(list[j].address))continue;
      const points=addressScore(list[i],list[j]);
      if(points>=10)upsertAutomaticRelation(data,list[i],list[j],{type:'domicilio_similar',label:`Domicilio similar (${points}/33)`,points,automatic:true});
    }
  }
  data.relations.forEach(r=>r.score=relationScore(r,data));
}

async function load(options={}){
  await localData();
  renderStats();renderList();
  layout(Boolean(options.resetLayout));draw();renderDetail();updateSelectionActions();
  if(!state.data.companies.length&&!sessionStorage.getItem('nexo-welcome-seen'))$('#welcomeDialog').showModal();
}
function renderStats(){
  const suggested=state.data.relations.filter(r=>r.status==='sugerida').length,confirmed=state.data.relations.filter(r=>r.status==='confirmada').length;
  $('#stats').innerHTML=`<div class="stat"><b>${state.data.companies.length.toLocaleString('es')}</b><small>empresas</small></div><div class="stat"><b>${state.data.relations.length.toLocaleString('es')}</b><small>relaciones</small></div><div class="stat"><b>${suggested.toLocaleString('es')}</b><small>por revisar</small></div><div class="stat"><b>${confirmed.toLocaleString('es')}</b><small>confirmadas</small></div>`;
}
function toggleSelection(id,additive=true){
  if(!additive)state.selected.clear();
  if(state.selected.has(id))state.selected.delete(id);else state.selected.add(id);
  renderList();draw();renderDetail();updateSelectionActions();
}
function updateSelectionActions(){
  $('#createRelation').disabled=state.selected.size!==2;
  $('#createGroup').disabled=state.selected.size<2;
  $('#viewSubtitle').textContent=state.selected.size?`${state.selected.size} empresa${state.selected.size===1?'':'s'} seleccionada${state.selected.size===1?'':'s'}`:'Selecciona dos empresas para relacionarlas';
}
function renderList(){
  const query=norm($('#search').value),all=state.data.companies.filter(c=>!query||norm(`${c.legal_name} ${c.trade_name||''} ${c.tax_id||''} ${c.address||''} ${c.city||''}`).includes(query));
  const visible=all.slice(0,250),counts=new Map();for(const relation of state.data.relations){counts.set(relation.source_id,(counts.get(relation.source_id)||0)+1);counts.set(relation.target_id,(counts.get(relation.target_id)||0)+1)}
  $('#companyList').innerHTML=visible.map(c=>`<div class="company-row ${state.selected.has(c.id)?'selected':''}" data-id="${c.id}" data-kind="${esc(c.kind)}"><span class="dot"></span><div><b>${esc(c.legal_name)}</b><small>${esc(c.tax_id||'Sin identificación')} · ${esc(c.city||'Sin población')}</small></div><small>${counts.get(c.id)||0}</small></div>`).join('');
  $('#listLimit').textContent=all.length>250?`Mostrando 250 de ${all.length.toLocaleString('es')}. Usa el buscador para acotar.`:'';
  $$('.company-row').forEach(row=>row.onclick=()=>toggleSelection(+row.dataset.id,true));
}
function graphComponents(){
  const adjacency=new Map(state.data.companies.map(c=>[c.id,new Set()]));
  for(const relation of activeRelations()){adjacency.get(relation.source_id)?.add(relation.target_id);adjacency.get(relation.target_id)?.add(relation.source_id)}
  for(const group of state.data.groups){const [first,...rest]=group.company_ids;if(first)for(const id of rest){adjacency.get(first)?.add(id);adjacency.get(id)?.add(first)}}
  const seen=new Set(),components=[];
  for(const company of state.data.companies){if(seen.has(company.id))continue;const stack=[company.id],ids=[];seen.add(company.id);while(stack.length){const id=stack.pop();ids.push(id);for(const n of adjacency.get(id)||[])if(!seen.has(n)){seen.add(n);stack.push(n)}}components.push(ids)}
  return components.sort((a,b)=>b.length-a.length);
}
function layout(reset=false){
  const canvas=$('#graph'),rect=canvas.getBoundingClientRect(),width=Math.max(rect.width,500),height=Math.max(rect.height,400);
  if(reset){state.data.positions={};saveLocal()}
  const companies=new Map(state.data.companies.map(c=>[c.id,c])),components=graphComponents(),nodes=[];
  const cols=Math.max(1,Math.ceil(Math.sqrt(components.length*width/height))),cellW=width/cols,rows=Math.ceil(components.length/cols),cellH=height/Math.max(1,rows);
  components.forEach((ids,index)=>{
    const col=index%cols,row=Math.floor(index/cols),cx=cellW*(col+.5),cy=cellH*(row+.5),radius=Math.min(cellW,cellH)*.34;
    ids.forEach((id,i)=>{
      const company=companies.get(id),saved=state.data.positions[id],angle=(i/Math.max(1,ids.length))*Math.PI*2+(index*.61),ring=Math.max(0,Math.floor(Math.sqrt(i))),distance=ids.length===1?0:Math.min(radius,22+ring*22);
      nodes.push({...company,x:clamp(saved?.x??cx+Math.cos(angle)*distance,25,width-25),y:clamp(saved?.y??cy+Math.sin(angle)*distance,70,height-25),r:company.kind==='holding'?15:company.kind==='aie'?11:10});
    });
  });
  state.nodes=nodes;
  if(!Object.keys(state.data.positions).length&&nodes.length<=500)relaxLayout(width,height,70);
}
function relaxLayout(width,height,iterations){
  const byId=new Map(state.nodes.map(n=>[n.id,n])),relations=activeRelations();
  for(let step=0;step<iterations;step++){
    for(const relation of relations){const a=byId.get(relation.source_id),b=byId.get(relation.target_id);if(!a||!b)continue;const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||1,target=55+Math.max(0,100-Math.min(relation.score,100))*.35,force=(d-target)*.018;a.x+=dx/d*force;a.y+=dy/d*force;b.x-=dx/d*force;b.y-=dy/d*force}
    for(let i=0;i<state.nodes.length;i++)for(let j=i+1;j<state.nodes.length;j++){const a=state.nodes[i],b=state.nodes[j],dx=b.x-a.x,dy=b.y-a.y,d2=dx*dx+dy*dy;if(d2>6400||d2===0)continue;const d=Math.sqrt(d2),push=(80-d)*.015;if(push>0){a.x-=dx/d*push;a.y-=dy/d*push;b.x+=dx/d*push;b.y+=dy/d*push}}
    for(const node of state.nodes){node.x=clamp(node.x,25,width-25);node.y=clamp(node.y,70,height-25)}
  }
}
function prep(){const canvas=$('#graph'),dpr=devicePixelRatio||1,rect=canvas.getBoundingClientRect();if(canvas.width!==Math.round(rect.width*dpr)||canvas.height!==Math.round(rect.height*dpr)){canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr)}const context=canvas.getContext('2d');context.setTransform(dpr,0,0,dpr,0,0);context.clearRect(0,0,rect.width,rect.height);return context}
function draw(){
  if(!state.data)return;const context=prep(),byId=new Map(state.nodes.map(n=>[n.id,n]));
  for(const relation of activeRelations()){
    const a=byId.get(relation.source_id),b=byId.get(relation.target_id);if(!a||!b)continue;
    context.beginPath();context.moveTo(a.x,a.y);context.lineTo(b.x,b.y);context.strokeStyle=relation.status==='confirmada'?'#355d4d':'#9aa7a1';context.lineWidth=1+Math.min(relation.score,100)/55;context.setLineDash(relation.status==='confirmada'?[]:[6,5]);context.stroke();
  }
  context.setLineDash([]);
  for(const node of state.nodes){
    const selected=state.selected.has(node.id);context.beginPath();context.arc(node.x,node.y,node.r+(selected?5:0),0,Math.PI*2);context.fillStyle=color(node.kind);context.fill();
    if(selected){context.strokeStyle='#132d24';context.lineWidth=2;context.stroke()}
    if(state.nodes.length<180||selected){context.fillStyle='#25332e';context.font=selected?'600 11px system-ui':'11px system-ui';context.textAlign='center';context.fillText(node.legal_name.length>25?node.legal_name.slice(0,23)+'…':node.legal_name,node.x,node.y+node.r+16)}
  }
}
function companyGroups(id){return state.data.groups.filter(g=>g.company_ids.includes(id))}
function renderDetail(){
  const detail=$('#detail'),ids=[...state.selected],companies=ids.map(id=>state.data.companies.find(c=>c.id===id)).filter(Boolean);
  detail.classList.toggle('open',companies.length>0);
  if(!companies.length){detail.innerHTML='<div class="empty"><div class="empty-icon">◎</div><h2>Selecciona empresas</h2><p>Puedes elegir varias para compararlas y crear relaciones.</p></div>';return}
  if(companies.length>1){
    const selectedSet=new Set(ids),between=state.data.relations.filter(r=>selectedSet.has(r.source_id)&&selectedSet.has(r.target_id));
    detail.innerHTML=`<span class="pill">Selección múltiple</span><h2>${companies.length} empresas</h2><div class="selected-companies">${companies.map(c=>`<article><b>${esc(c.legal_name)}</b><small>${esc(c.tax_id)}</small><button onclick="toggleSelection(${c.id},true)">×</button></article>`).join('')}</div>${ids.length===2?'<button class="primary wide" onclick="openRelationDialog()">＋ Crear relación entre ambas</button>':''}<h3>Relaciones entre la selección (${between.length})</h3>${between.length?between.map(r=>relationCard(r)).join(''):'<p class="muted">No hay relaciones registradas entre estas empresas.</p>'}`;
    return;
  }
  const company=companies[0],relations=state.data.relations.filter(r=>r.source_id===company.id||r.target_id===company.id),groups=companyGroups(company.id);
  detail.innerHTML=`<span class="pill">${esc(company.kind||'empresa')}</span><h2>${esc(company.legal_name)}</h2><p class="muted">${esc(company.trade_name||'')}</p>${groups.length?`<div class="group-tags">${groups.map(g=>`<span>${esc(g.name)}</span>`).join('')}</div>`:''}<div class="facts"><div class="fact"><small>CIF / DNI / VAT</small>${esc(company.tax_id||'No informado')}</div><div class="fact"><small>Domicilio fiscal</small>${esc(company.address||'No informado')}<br>${esc([company.city,company.province,company.country].filter(Boolean).join(' · '))}</div><div class="fact"><small>Teléfonos</small>${esc([company.phone,company.phone2,company.mobile].filter(Boolean).join(' · ')||'No informado')}</div></div><a class="link" target="_blank" rel="noopener" href="https://www.boe.es/buscar/borme.php?campo%5B0%5D=TIT&dato%5B0%5D=${encodeURIComponent(company.legal_name)}">Buscar en BORME ↗</a><h3>Relaciones (${relations.length})</h3>${relations.length?relations.map(r=>relationCard(r,company.id)).join(''):'<p class="muted">Todavía no hay vínculos detectados.</p>'}<div class="warning">Las coincidencias automáticas son indicios. Confirma una relación únicamente cuando exista experiencia o evidencia suficiente.</div>`;
}
function relationCard(relation,focusId){
  const a=state.data.companies.find(c=>c.id===relation.source_id),b=state.data.companies.find(c=>c.id===relation.target_id),other=focusId?(relation.source_id===focusId?b:a):null;
  const title=other?.legal_name||`${a?.legal_name||'?'} ↔ ${b?.legal_name||'?'}`,reasons=(relation.reasons||[]).map(r=>`<li><span>${esc(r.label||r.type)}</span><b>+${r.points}</b></li>`).join('');
  const evidence=state.data.evidence.filter(e=>e.relation_id===relation.id).map(e=>`<div class="evidence"><b>${esc(e.source_type)}${e.official?' · oficial':''}</b><br>${e.source_url?`<a target="_blank" rel="noopener" href="${esc(e.source_url)}">${esc(e.title)}</a>`:esc(e.title)}</div>`).join('');
  return `<article class="relation"><div class="relation-head"><b>${esc(title)}</b><span class="score">${relation.score} pt</span></div><div class="bar"><i style="width:${Math.min(relation.score,100)}%"></i></div><p>${esc(relation.rationale||'Relación detectada')} · <b>${esc(relation.status)}</b></p><ul class="reason-list">${reasons}</ul>${relation.author?`<small>Registrada por ${esc(relation.author)}${relation.date?` · ${esc(relation.date)}`:''}</small>`:''}${evidence}<div class="relation-actions"><button onclick="setStatus(${relation.id},'confirmada')">Confirmar</button><button onclick="setStatus(${relation.id},'descartada')">Descartar</button><button onclick="openRelationEditor(${relation.id})">Editar</button><button onclick="addEvidence(${relation.id})">＋ Evidencia</button><button class="danger" onclick="deleteRelation(${relation.id})">Eliminar</button></div></article>`;
}

async function setStatus(id,status){const relation=state.data.relations.find(r=>r.id===id);if(relation){relation.status=status;await saveLocal();await load()}}
async function deleteRelation(id){if(!confirm('¿Eliminar esta relación y sus evidencias?'))return;const relation=state.data.relations.find(r=>r.id===id);if(relation&&(relation.reasons||[]).some(r=>r.automatic)){const key=pairKey(relation.source_id,relation.target_id);if(!state.data.ignoredPairs.includes(key))state.data.ignoredPairs.push(key)}state.data.relations=state.data.relations.filter(r=>r.id!==id);state.data.evidence=state.data.evidence.filter(e=>e.relation_id!==id);await saveLocal();await load()}
function addEvidence(id){$('#evidenceForm').reset();$('#evidenceForm [name=relation_id]').value=id;$('#evidenceDialog').showModal()}

const reasonOptions=[['experiencia_comercial','Mismo grupo / experiencia comercial'],['documentacion_oficial','Empresa vinculada / documentación oficial'],['facturacion','Facturación entre empresas'],['administradores','Mismos administradores'],['domicilio','Mismo domicilio o similar'],['relacion_comercial','Relación comercial conocida'],['otra','Otra relación']];
let editingRelationId=null;
function addReasonRow(reason={type:'experiencia_comercial',points:20,note:''}){
  const row=document.createElement('div');row.className='reason-row';row.innerHTML=`<select class="reason-type">${reasonOptions.map(([value,label])=>`<option value="${value}" ${reason.type===value?'selected':''}>${label}</option>`).join('')}</select><input class="reason-note" placeholder="Detalle" value="${esc(reason.note||'')}"><input class="reason-points" type="number" min="0" max="33" value="${clamp(+reason.points||0,0,33)}" aria-label="Puntos"><button type="button" class="remove-reason" aria-label="Eliminar">×</button>`;$('#reasonRows').appendChild(row);row.querySelector('.remove-reason').onclick=()=>{row.remove();updateManualScore()};row.querySelector('.reason-points').oninput=updateManualScore;updateManualScore();
}
function updateManualScore(){$('#manualScore').textContent=$$('.reason-points').reduce((sum,input)=>sum+clamp(+input.value||0,0,33),0)}
function openRelationDialog(){
  if(state.selected.size!==2)return;editingRelationId=null;const form=$('#relationForm');form.reset();$('#reasonRows').innerHTML='';addReasonRow();const companies=[...state.selected].map(id=>state.data.companies.find(c=>c.id===id));$('#relationBetween').textContent=`${companies[0].legal_name} ↔ ${companies[1].legal_name}`;$('#relationDialog h2').textContent='Crear relación manual';$('#relationDialog').showModal();
}
function openRelationEditor(id){
  const relation=state.data.relations.find(r=>r.id===id);if(!relation)return;editingRelationId=id;state.selected=new Set([relation.source_id,relation.target_id]);const form=$('#relationForm');form.reset();form.rationale.value=relation.rationale||'';form.author.value=relation.author||'';form.date.value=relation.date||'';form.status.value=relation.status==='descartada'?'sugerida':relation.status;form.comments.value=relation.comments||'';form.links.value=(relation.links||[]).join('\n');$('#reasonRows').innerHTML='';const manual=(relation.reasons||[]).filter(r=>!r.automatic);(manual.length?manual:[{type:'otra',points:0}]).forEach(addReasonRow);const companies=[relation.source_id,relation.target_id].map(cid=>state.data.companies.find(c=>c.id===cid));$('#relationBetween').textContent=`${companies[0]?.legal_name} ↔ ${companies[1]?.legal_name}`;$('#relationDialog h2').textContent='Editar relación';$('#relationDialog').showModal();renderList();draw();renderDetail();
}

function openGroupDialog(){if(state.selected.size<2)return;$('#groupForm').reset();$('#groupSelection').textContent=`El grupo incluirá ${state.selected.size} empresas seleccionadas.`;$('#groupDialog').showModal()}

function nodeAt(x,y){let best=null,distance=Infinity;for(const node of state.nodes){const d=Math.hypot(node.x-x,node.y-y);if(d<node.r+9&&d<distance){best=node;distance=d}}return best}
function pointerPosition(event){const rect=$('#graph').getBoundingClientRect();return{x:event.clientX-rect.left,y:event.clientY-rect.top}}

const aliases={
  code:['CODIGO','CODE','ID'],legal_name:['NOMBRE','RAZON SOCIAL','NOMBRE FISCAL','LEGAL NAME','EMPRESA'],address:['DOMICILIO','DIRECCION','DIRECCION FISCAL','ADDRESS'],city:['POBLACION','CIUDAD','CITY'],province:['PROVINCIA','PROVINCE'],country:['PAIS','COUNTRY'],tax_id:['CIF','NIF','CIF NIF','CIF DNI VAT PASAPORTE','TAX ID'],phone:['TELEFONO','PHONE'],phone2:['TELEFONO 2','PHONE 2'],mobile:['TEL MOVIL','TELEFONO MOVIL','MOVIL','MOBILE'],fax:['FAX'],trade_name:['NOMBRE COMERCIAL','MARCA','TRADE NAME'],kind:['TIPO','TYPE','KIND']
};
function mappedValue(row,names){const found=Object.entries(row).find(([key])=>names.includes(norm(key)));return found?found[1]:''}
function mapImportRows(rows){
  const valid=[],invalid=[];
  rows.forEach((row,index)=>{const company={};for(const [field,names] of Object.entries(aliases))company[field]=String(mappedValue(row,names)??'').trim();company.kind=company.kind?(norm(company.kind).includes('HOLDING')?'holding':norm(company.kind).includes('AIE')?'aie':'empresa'):/\bAIE(?:C)?\b/i.test(company.legal_name)?'aie':'empresa';company.country=company.country||'España';if(!company.legal_name||!company.tax_id||!company.address)invalid.push({index:index+2,company});else valid.push(company)});
  return {valid,invalid};
}
let pendingImport=null;
async function previewImport(mapped,backup=null){
  const data=await localData();
  if(backup){pendingImport={backup};$('#importSummary').innerHTML='<div class="import-badges"><span>Copia completa de Nexo</span></div>Al confirmar se reemplazarán los datos locales.';$('#importPreview').innerHTML='';$('#duplicateHelp').textContent='Esta acción sustituirá la base local actual.';$('#confirmImport').textContent='Restaurar copia';$('#importDialog').showModal();return}
  const existingByTax=new Map(data.companies.map(c=>[norm(c.tax_id),c])),incomingByTax=new Map(),fresh=[],duplicates=[];
  for(const company of mapped.valid){const key=norm(company.tax_id),existing=existingByTax.get(key)||incomingByTax.get(key);if(existing)duplicates.push({key,existing,incoming:company,existingIsLocal:Boolean(existing.id)});else{fresh.push(company);incomingByTax.set(key,company)}}
  pendingImport={fresh,duplicates,invalid:mapped.invalid};
  const duplicateRows=duplicates.slice(0,1000).map((d,index)=>`<tr><td>${esc(d.incoming.tax_id)}</td><td>${esc(d.existing.legal_name)}</td><td>${esc(d.incoming.legal_name)}</td><td><select data-duplicate="${index}"><option value="existing">Conservar existente</option><option value="incoming">Usar nueva entrada</option></select></td></tr>`).join('');
  const sample=fresh.slice(0,100).map(c=>`<tr><td>Nueva</td><td>${esc(c.legal_name)}</td><td>${esc(c.tax_id)}</td><td>${esc(c.address)}</td><td>${esc(c.city)}</td></tr>`).join('');
  $('#importSummary').innerHTML=`<div class="import-badges"><span>${mapped.valid.length.toLocaleString('es')} válidas</span><span>${fresh.length.toLocaleString('es')} nuevas</span><span>${duplicates.length.toLocaleString('es')} CIF duplicados</span><span>${mapped.invalid.length.toLocaleString('es')} incompletas</span></div>`;
  $('#importPreview').innerHTML=`${duplicates.length?`<h3>Elige la entrada válida para cada CIF duplicado</h3><table><thead><tr><th>CIF/ID</th><th>Existente</th><th>Nueva</th><th>Decisión</th></tr></thead><tbody>${duplicateRows}</tbody></table>`:''}<h3>Muestra de nuevas empresas</h3><table><thead><tr><th>Estado</th><th>Nombre</th><th>CIF/ID</th><th>Dirección</th><th>Población</th></tr></thead><tbody>${sample}</tbody></table>`;
  $('#duplicateHelp').textContent=duplicates.length>1000?'Hay más de 1.000 duplicados. Se muestran los primeros 1.000; el resto conservará la entrada existente.':'Las filas sin Nombre, CIF/identificación o domicilio no se importarán. Cada CIF solo puede existir una vez.';
  $('#confirmImport').textContent='Importar y analizar';$('#importDialog').showModal();
}
async function readImportFile(file){
  if(file.name.toLowerCase().endsWith('.json')){const parsed=JSON.parse(await file.text());if(Array.isArray(parsed))return previewImport(mapImportRows(parsed));if(Array.isArray(parsed.companies)&&Array.isArray(parsed.relations))return previewImport(null,ensureData(parsed));throw new Error('El JSON no es una lista de empresas ni una copia de Nexo')}
  if(typeof XLSX==='undefined')throw new Error('No se ha podido cargar el lector de Excel');
  const workbook=XLSX.read(await file.arrayBuffer(),{type:'array'}),sheet=workbook.Sheets[workbook.SheetNames[0]],rows=XLSX.utils.sheet_to_json(sheet,{defval:'',raw:false});return previewImport(mapImportRows(rows));
}
async function handleImport(event){const file=event.target.files[0];if(!file)return;try{await readImportFile(file)}catch(error){alert('No se pudo leer el archivo: '+error.message)}finally{event.target.value=''}}

$('#search').oninput=renderList;
$('#addCompany').onclick=()=>{$('#companyForm').reset();$('#companyForm [name=country]').value='España';$('#companyDialog').showModal()};
$('#createRelation').onclick=openRelationDialog;$('#createGroup').onclick=openGroupDialog;$('#resetLayout').onclick=async()=>{await load({resetLayout:true})};
$('#addReason').onclick=()=>addReasonRow({type:'otra',points:10});
$('#importData').onchange=handleImport;$('#welcomeImport').onchange=async event=>{await handleImport(event);if($('#welcomeDialog').open)$('#welcomeDialog').close();sessionStorage.setItem('nexo-welcome-seen','1')};
$('#welcomeManual').onclick=()=>{$('#welcomeDialog').close();sessionStorage.setItem('nexo-welcome-seen','1');$('#addCompany').click()};

$('#companyForm').addEventListener('submit',async event=>{
  if(event.submitter?.value==='cancel')return;event.preventDefault();const company=Object.fromEntries(new FormData(event.target)),tax=norm(company.tax_id),duplicate=state.data.companies.find(c=>norm(c.tax_id)===tax);
  if(duplicate){if(!confirm(`Ya existe ${duplicate.legal_name} con esa identificación.\n\nAceptar: sustituirla por la nueva entrada.\nCancelar: conservar la existente.`))return;Object.assign(duplicate,company);}
  else state.data.companies.push({...company,id:++state.data.counters.company,created_at:new Date().toISOString()});
  rebuildAutomatic(state.data);await saveLocal();$('#companyDialog').close();event.target.reset();await load({resetLayout:true});
});
$('#relationForm').addEventListener('submit',async event=>{
  if(event.submitter?.value==='cancel')return;event.preventDefault();const form=Object.fromEntries(new FormData(event.target)),ids=[...state.selected];if(ids.length!==2)return;
  const reasons=$$('.reason-row').map(row=>{const type=row.querySelector('.reason-type').value,option=reasonOptions.find(x=>x[0]===type);return{type,label:option?.[1]||type,note:row.querySelector('.reason-note').value.trim(),points:clamp(+row.querySelector('.reason-points').value||0,0,33),automatic:false}}).filter(r=>r.points>0);
  let relation=editingRelationId?state.data.relations.find(r=>r.id===editingRelationId):null;
  if(!relation){const key=pairKey(ids[0],ids[1]),existing=state.data.relations.find(r=>pairKey(r.source_id,r.target_id)===key);state.data.ignoredPairs=state.data.ignoredPairs.filter(item=>item!==key);relation=existing||{id:++state.data.counters.relation,source_id:Math.min(...ids),target_id:Math.max(...ids),reasons:[],created_at:new Date().toISOString()};if(!existing)state.data.relations.push(relation)}
  relation.reasons=[...(relation.reasons||[]).filter(r=>r.automatic),...reasons];Object.assign(relation,{relation_type:'manual',origin:relation.origin==='automatic'?'mixed':'manual',status:form.status,rationale:form.rationale,author:form.author,date:form.date,comments:form.comments,links:form.links.split('\n').map(s=>s.trim()).filter(Boolean)});relation.score=relationScore(relation,state.data);await saveLocal();$('#relationDialog').close();editingRelationId=null;await load();
});
$('#groupForm').addEventListener('submit',async event=>{if(event.submitter?.value==='cancel')return;event.preventDefault();const {name}=Object.fromEntries(new FormData(event.target));state.data.groups.push({id:++state.data.counters.group,name,company_ids:[...state.selected],created_at:new Date().toISOString()});await saveLocal();$('#groupDialog').close();await load({resetLayout:true})});
$('#evidenceForm').addEventListener('submit',async event=>{if(event.submitter?.value==='cancel')return;event.preventDefault();const fd=new FormData(event.target),evidence=Object.fromEntries(fd);evidence.id=++state.data.counters.evidence;evidence.relation_id=+evidence.relation_id;evidence.weight=clamp(+evidence.weight||0,0,33);evidence.official=fd.has('official');evidence.created_at=new Date().toISOString();state.data.evidence.push(evidence);const relation=state.data.relations.find(r=>r.id===evidence.relation_id);if(relation)relation.score=relationScore(relation,state.data);await saveLocal();$('#evidenceDialog').close();await load()});
$('#importForm').addEventListener('submit',async event=>{
  if(event.submitter?.value==='cancel')return;event.preventDefault();if(!pendingImport)return;$('#confirmImport').disabled=true;$('#confirmImport').textContent='Analizando…';await new Promise(resolve=>requestAnimationFrame(resolve));
  try{
    if(pendingImport.backup){state.data=ensureData(pendingImport.backup)}
    else{
      for(const company of pendingImport.fresh)state.data.companies.push({...company,id:++state.data.counters.company,created_at:new Date().toISOString()});
      $$('#importPreview [data-duplicate]').forEach(select=>{if(select.value!=='incoming')return;const duplicate=pendingImport.duplicates[+select.dataset.duplicate];if(duplicate.existingIsLocal)Object.assign(duplicate.existing,duplicate.incoming);else Object.assign(duplicate.existing,duplicate.incoming)});
      rebuildAutomatic(state.data);
    }
    await saveLocal();state.selected.clear();$('#importDialog').close();pendingImport=null;await load({resetLayout:true});alert(`Importación completada: ${state.data.companies.length.toLocaleString('es')} empresas y ${state.data.relations.length.toLocaleString('es')} relaciones.`)
  }catch(error){alert('No se pudo completar la importación: '+error.message)}finally{$('#confirmImport').disabled=false;$('#confirmImport').textContent='Importar y analizar'}
});
$('#exportData').onclick=async()=>{const blob=new Blob([JSON.stringify(await localData(),null,2)],{type:'application/json'}),link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`nexo-copia-${new Date().toISOString().slice(0,10)}.json`;link.click();URL.revokeObjectURL(link.href)};

const canvas=$('#graph');
canvas.addEventListener('pointerdown',event=>{const point=pointerPosition(event),node=nodeAt(point.x,point.y);if(!node)return;canvas.setPointerCapture(event.pointerId);state.dragging={node,offsetX:point.x-node.x,offsetY:point.y-node.y,startX:point.x,startY:point.y};state.moved=false});
canvas.addEventListener('pointermove',event=>{if(!state.dragging)return;const point=pointerPosition(event);if(Math.hypot(point.x-state.dragging.startX,point.y-state.dragging.startY)>4)state.moved=true;state.dragging.node.x=point.x-state.dragging.offsetX;state.dragging.node.y=point.y-state.dragging.offsetY;draw()});
canvas.addEventListener('pointerup',event=>{if(!state.dragging)return;const {node}=state.dragging;if(state.moved){state.data.positions[node.id]={x:node.x,y:node.y};saveLocal()}else toggleSelection(node.id,event.shiftKey||event.metaKey||event.ctrlKey||state.selected.size>0);state.dragging=null});
window.addEventListener('resize',()=>{layout();draw()});

// Asistente opcional con proveedor elegido por el usuario.
const pendingActions=[];
function getAIConfig(){try{return JSON.parse(localStorage.getItem(AI_CONFIG)||'null')}catch{return null}}
function setAIState(){const config=getAIConfig(),ready=Boolean(config&&sessionStorage.getItem(AI_KEY));$('#aiStatus').textContent=ready?`${config.label} · ${config.model}`:config?'Introduce de nuevo la clave':'Sin conectar';$('#aiInput').disabled=!ready;$('#aiForm button').disabled=!ready;return ready}
function openAISettings(){const config=getAIConfig()||{provider:'openai',model:'',base_url:''},form=$('#aiConfigForm');form.provider.value=config.provider;form.model.value=config.model;form.base_url.value=config.base_url||'';form.api_key.value='';$('#aiDialog').showModal()}
function addMessage(role,text,actions=[]){$('.ai-welcome')?.remove();const box=document.createElement('div');box.className=`msg ${role}`;box.textContent=text;$('#aiMessages').appendChild(box);for(const action of actions){const index=pendingActions.push(action)-1,card=document.createElement('div');card.className='ai-action';card.innerHTML=`<b>Cambio propuesto</b><br>${esc(actionDescription(action))}<br><button data-ai-action="${index}">Confirmar cambio</button>`;$('#aiMessages').appendChild(card)}$('#aiMessages').scrollTop=$('#aiMessages').scrollHeight}
function actionDescription(action){if(action.type==='add_company')return`Añadir empresa: ${action.payload?.legal_name||'sin nombre'}`;if(action.type==='create_relation')return`Crear relación entre IDs ${action.payload?.source_id} y ${action.payload?.target_id}`;if(action.type==='set_relation_status')return`Cambiar la relación ${action.payload?.relation_id} a ${action.payload?.status}`;return'Acción no compatible'}
async function applyAIAction(action,button){try{if(action.type==='add_company'){const p=action.payload;if(!p.legal_name||!p.tax_id||!p.address)throw new Error('Faltan nombre, identificación o domicilio');if(state.data.companies.some(c=>norm(c.tax_id)===norm(p.tax_id)))throw new Error('La identificación ya existe');state.data.companies.push({...p,id:++state.data.counters.company,created_at:new Date().toISOString()});rebuildAutomatic(state.data)}else if(action.type==='set_relation_status'){const relation=state.data.relations.find(r=>r.id===+action.payload.relation_id);if(relation)relation.status=action.payload.status}else if(action.type==='create_relation'){const p=action.payload,a=+p.source_id,b=+p.target_id;if(!state.data.companies.some(c=>c.id===a)||!state.data.companies.some(c=>c.id===b)||a===b)throw new Error('IDs no válidos');state.data.relations.push({id:++state.data.counters.relation,source_id:Math.min(a,b),target_id:Math.max(a,b),relation_type:'manual',origin:'ai',score:clamp(+p.score||20,0,100),status:'sugerida',rationale:p.rationale||'Propuesta por el asistente',reasons:[{type:'ia',label:'Propuesta por IA',points:clamp(+p.score||20,0,33)}],created_at:new Date().toISOString()})}else throw new Error('Acción no permitida');await saveLocal();button.disabled=true;button.textContent='Aplicado';await load({resetLayout:true})}catch(error){button.textContent='Error: '+error.message}}
function aiSystem(){const selected=state.selected.size?state.data.companies.filter(c=>state.selected.has(c.id)):state.data.companies.slice(0,500),ids=new Set(selected.map(c=>c.id)),compact={companies:selected.map(({id,legal_name,tax_id,address,city,province,kind})=>({id,legal_name,tax_id,address,city,province,kind})),relations:state.data.relations.filter(r=>ids.has(r.source_id)||ids.has(r.target_id)).slice(0,1000).map(({id,source_id,target_id,score,status,rationale,reasons})=>({id,source_id,target_id,score,status,rationale,reasons}))};return`Eres el asistente de Nexo. Responde en español, con prudencia jurídica, y no presentes indicios como hechos. Devuelve SIEMPRE JSON válido sin markdown: {"reply":"respuesta","actions":[]}. Acciones posibles: add_company, create_relation y set_relation_status. Nunca ejecutes cambios sin confirmación. Se incluyen las empresas seleccionadas o, si no hay selección, un máximo de 500. DATOS: ${JSON.stringify(compact)}`}
async function callAI(question){const config=getAIConfig(),key=sessionStorage.getItem(AI_KEY),system=aiSystem();if(!config||!key)throw new Error('Configura primero una conexión');let response;if(config.provider==='openai'){response=await fetch(config.base_url||'https://api.openai.com/v1/responses',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${key}`},body:JSON.stringify({model:config.model,instructions:system,input:question,store:false})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||`OpenAI respondió ${response.status}`);return body.output_text||body.output?.flatMap(x=>x.content||[]).find(x=>x.type==='output_text')?.text||''}if(config.provider==='anthropic'){response=await fetch(config.base_url||'https://api.anthropic.com/v1/messages',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},body:JSON.stringify({model:config.model,max_tokens:1400,system,messages:[{role:'user',content:question}]})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||`Anthropic respondió ${response.status}`);return body.content?.map(x=>x.text||'').join('')||''}response=await fetch(config.base_url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${key}`},body:JSON.stringify({model:config.model,messages:[{role:'system',content:system},{role:'user',content:question}],temperature:.2})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||`El endpoint respondió ${response.status}`);return body.choices?.[0]?.message?.content||body.output_text||''}
function parseAI(raw){const cleaned=raw.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');try{const object=JSON.parse(cleaned);return{reply:String(object.reply||'Sin respuesta'),actions:Array.isArray(object.actions)?object.actions.filter(a=>['add_company','create_relation','set_relation_status'].includes(a.type)):[]}}catch{return{reply:raw||'El proveedor no devolvió texto.',actions:[]}}}
$('#aiToggle').onclick=()=>{$('#aiPanel').classList.add('open');setAIState()};$('#aiClose').onclick=()=>$('#aiPanel').classList.remove('open');$('#aiSettings').onclick=openAISettings;$('#aiConnect').onclick=openAISettings;
$('#aiProvider').onchange=event=>{const form=$('#aiConfigForm'),provider=event.target.value;if(provider==='openai'){form.base_url.value='https://api.openai.com/v1/responses';form.model.placeholder='Modelo disponible en tu cuenta'}else if(provider==='anthropic'){form.base_url.value='https://api.anthropic.com/v1/messages';form.model.placeholder='Modelo Claude disponible'}else{form.base_url.value='https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';form.model.placeholder='gemini-2.5-flash, qwen3:4b…'}};
$('#aiConfigForm').addEventListener('submit',event=>{if(event.submitter?.value==='cancel')return;event.preventDefault();const object=Object.fromEntries(new FormData(event.target)),labels={openai:'OpenAI',anthropic:'Claude',compatible:'Compatible'};sessionStorage.setItem(AI_KEY,object.api_key);localStorage.setItem(AI_CONFIG,JSON.stringify({provider:object.provider,model:object.model.trim(),base_url:object.base_url.trim(),label:labels[object.provider]}));$('#aiDialog').close();setAIState();if($('.ai-welcome'))$('.ai-welcome').innerHTML='<span>✓</span><h2>Conexión preparada</h2><p>Haz una pregunta. Los cambios siempre exigirán confirmación.</p>'});
$('#aiForm').addEventListener('submit',async event=>{event.preventDefault();const input=$('#aiInput'),question=input.value.trim();if(!question)return;input.value='';addMessage('user',question);input.disabled=true;$('#aiForm button').disabled=true;const thinking=document.createElement('div');thinking.className='msg assistant';thinking.textContent='Analizando el mapa…';$('#aiMessages').appendChild(thinking);try{const result=parseAI(await callAI(question));thinking.remove();addMessage('assistant',result.reply,result.actions)}catch(error){thinking.remove();addMessage('error',`${error.message}. Revisa la clave, el modelo, el endpoint y los permisos CORS.`)}finally{setAIState()}});
$('#aiMessages').addEventListener('click',event=>{const index=event.target.dataset.aiAction;if(index!==undefined)applyAIAction(pendingActions[+index],event.target)});

window.toggleSelection=toggleSelection;window.setStatus=setStatus;window.deleteRelation=deleteRelation;window.openRelationEditor=openRelationEditor;window.openRelationDialog=openRelationDialog;window.addEvidence=addEvidence;
if(location.hostname==='127.0.0.1'||location.hostname==='localhost')window.__nexoTest={addressScore};
setAIState();load();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js');
