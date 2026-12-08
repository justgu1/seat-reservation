/* PROTÓTIPO DESCARTÁVEL: D compacta + painéis "Requisições" e "Transações". Usa os helpers do index.html.
   ?painel=visao|requisicoes|transacoes  &tela=auto|grande|compacta */
const P={visao:'1 · Visão geral',requisicoes:'2 · Requisições',transacoes:'3 · Transações'};
const T={auto:'auto',grande:'grande',compacta:'compacta'};
const qs=new URLSearchParams(location.search);
let painel=P[qs.get('painel')]?qs.get('painel'):'visao', tela=T[qs.get('tela')]?qs.get('tela'):'auto';
let filtro={rota:'',status:'',texto:''}, sel=0;

document.head.insertAdjacentHTML('beforeend',`<style>
header select,header input,#nav button{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:4px;padding:4px 8px}
#nav button.on{border-color:var(--s1);background:#1f3350;font-weight:600}
.spark{display:flex;align-items:center;gap:8px;min-width:0}
.spark .stat{white-space:nowrap}
.spark svg,.fit .spark svg{flex:1;height:26px;min-width:20px}
.mini{display:grid;grid-template-columns:minmax(0,1fr) 46px 44px;gap:5px;align-items:center;font-size:11px}
.mini span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mini svg,.fit .mini svg{height:14px;flex:none}
.mini b{text-align:right}
body.fit.compact #app{grid-template-rows:auto minmax(0,1.6fr) minmax(0,auto) minmax(0,1fr)}
.compact .stat{font-size:19px}
body.compact header{gap:6px}
body.compact header button,body.compact header select{padding:3px 6px;font-size:12px}
body.compact h1{font-size:13px}
.compact .p{padding:2px 6px}
.compact .p h3{font-size:11px;margin:0}
.compact .p h3 small,.compact .sub{display:none}
.compact .totals .sub{display:block;font-size:10px}
.compact .totals{gap:6px;grid-template-columns:repeat(2,minmax(0,1fr)) minmax(0,1.5fr) repeat(3,minmax(0,1fr)) minmax(0,1.5fr) minmax(0,2fr)}
.compact .tri b{font-size:14px}
body.fit.compact #app{gap:8px}
.compact .stage{padding:3px}
.compact .stage:not(:last-child)>.head::after{right:-11px}
.compact .totals .p:last-child{font-size:10px;line-height:1.25}
.compact .pipe{gap:8px}
.compact .stage{gap:4px;overflow:hidden}
.compact .stage>.p{flex:0 0 auto}
.compact .stage>.head::after{right:-8px;font-size:9px}
.compact table{font-size:11px}
.compact td,.compact th{padding:0 5px}
.compact .log{font-size:10px}
body.fit.compact #switch{top:auto;bottom:4px;opacity:.8}
.scroll{overflow:auto;min-height:0}
tr.click{cursor:pointer}
tr.sel td{background:#1f3350}
.wf{display:grid;grid-template-columns:minmax(140px,34%) 1fr 60px;gap:6px;align-items:center;font-size:11px;margin:2px 0}
.wf .track{position:relative;height:10px}
.wf .track b{position:absolute;top:0;bottom:0;background:var(--s1);border-radius:3px;min-width:2px}
@media(max-width:900px){
 body.fit.compact{height:auto;overflow:auto}
 body.compact .totals{grid-template-columns:repeat(2,minmax(0,1fr))!important}
 body.compact .totals .p:last-child{grid-column:1/-1!important}
 #switch{display:none!important}
 .scroll,.p{overflow-x:auto}
}
</style>`);

/* ---------- D compacta ---------- */
const sparkSvg=(v,c)=>{const max=Math.max(1e-9,...v)*1.1;return `<svg viewBox="0 0 100 30" preserveAspectRatio="none"><path d="${v.map((y,i)=>(i?'L':'M')+(i*100/(N-1)).toFixed(1)+' '+(29-y/max*28).toFixed(1)).join('')}" fill="none" stroke="${c||'var(--s1)'}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`};
const sstat=(t,v,unit,c)=>panel(24,t,'stat + sparkline',`<div class="spark" title="${unit}"><span class="stat" style="color:${c||'inherit'}">${f(at(v))}<small class="sub" style="display:inline"> ${unit}</small></span>${sparkSvg(v,c)}</div>`);
const mini=(t,o)=>panel(24,t,'table + sparkline',Object.entries(o).map(([n,v])=>`<div class="mini"><span title="${n}">${n}</span>${sparkSvg(v)}<b>${f(at(v))}</b></div>`).join(''));

function VDcompact(){
  const st=(name,bad,items)=>`<div class="stage ${bad?'bad':''}"><div class="head">${bad?'▲ ':'● '}${name}</div>${items}</div>`;
  const count=(a)=>Math.round(a.reduce((t,v)=>t+v*5,0)).toLocaleString('pt-BR');
  const kpi=(t,a,c)=>stat(1,t,count(a),f(at(a))+'/s',c);
  const down=cen==='worker'||cen==='rabbit';
  const totals='<div class="totals">'+kpi('Requisições',total())+stat(1,'Erro 5xx','0.0%','alerta > 1%','var(--good)')+
    tri('Pior rota',worst(D.p50),worst(D.p95),worst(D.p99),'ms')+kpi('Criadas',D.created)+
    kpi('Confirmadas',D.confirmed,color(!at(D.confirmed)))+kpi('Canceladas',D.cancelled)+
    tri('Até CONFIRMED',at(D.conf50),at(D.conf95),at(D.conf99),'s')+alertList(1)+'</div>';
  const pipe='<div class="pipe">'+
    st('API',false,sstat('Reservas',D.rate[4],'req/s')+sstat('Replays',D.replays,'/s')+mini('4xx por código',D.errs))+
    st('Outbox',cen==='rabbit',sstat('Pendentes',D.outbox,'msg',color(cen==='rabbit'))+sstat('Idade mais antiga',D.age,'s'))+
    st('Fila',cen==='rabbit'||at(D.depth)>50,sstat('Fila payment',D.depth,'msg',color(at(D.depth)>50))+sstat('Consumidores',D.consumers,'',color(down))+sstat('DLQ',D.dlq,'msg'))+
    st('Worker',down,mini('Tentativas /s',D.pay)+sstat('Descartadas',D.discarded,'/s')+sstat('Até CONFIRMED p95',D.conf95,'s'))+
    st('Resultado',false,mini('Reservations /s',{criadas:D.created,confirmadas:D.confirmed,canceladas:D.cancelled})+mini('Canceladas por reason',D.reasons))+
    '</div>';
  const routes=panel(24,'Por rota','table + sparkline',`<table><tr><th>rota</th><th>req/s</th><th></th><th>5xx %</th><th>4xx/s</th><th>p50</th><th>p95</th><th>p99 ms</th><th></th></tr>${
    ROUTES.map((r,i)=>`<tr><td>${r}</td><td>${f(at(D.rate[i]))}</td><td style="width:14%"><div style="height:13px;display:flex">${sparkSvg(D.rate[i]).replace('<svg','<svg style="width:100%;height:13px"')}</div></td><td style="color:var(--good)">0.0</td><td>${i===4?f(at(D.errs.SEAT_UNAVAILABLE)):i===2?'0.1':'0'}</td><td>${f(at(D.p50[i]))}</td><td>${f(at(D.p95[i]))}</td><td>${f(at(D.p99[i]))}</td><td style="width:14%">${sparkSvg(D[perc][i]).replace('<svg','<svg style="width:100%;height:13px"')}</td></tr>`).join('')}</table>`);
  const bottom='<div class="band" style="grid-template-columns:1.6fr 1fr;overflow:hidden">'+logs(1)+traces(1)+'</div>';
  return totals+pipe+`<div>${routes}</div>`+bottom;
}

/* ---------- 2 · Requisições (Loki) ---------- */
const CODES={409:['SEAT_UNAVAILABLE','IDEMPOTENCY_KEY_IN_PROGRESS'],412:['VERSION_MISMATCH'],400:['VALIDATION_ERROR']};
const REQ=Array.from({length:90},(_,i)=>{
  const r=[4,1,1,3,4,5,1,4,0,2][i%10];
  let status=r===4?(i%7===0?409:201):r===0?201:200, code='';
  if(r===4&&status===409)code=CODES[409][i%14===0?1:0];
  if(r===2&&i%3===0){status=412;code='VERSION_MISMATCH'}
  if(r===0&&i%19===8){status=400;code='VALIDATION_ERROR'}
  return {hora:`18:${String(59-Math.floor(i/6)).padStart(2,'0')}:${String(59-(i*7)%60).padStart(2,'0')}`,rota:ROUTES[r],status,code,
    ms:[48,14,36,44,95,11][r]+(i*37)%60,event:'ev-'+['19dd','7a02','c3f1','88be'][i%4],res:r>=4&&status<400?'rs-'+(4096+i*113).toString(16):'',
    inst:'api-'+(1+i%3),trace:(0xa91f3c+i*7919).toString(16)};
});
const pct=(a,p)=>a.length?[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))]:0;
const table=(head,rows)=>`<table><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>`;
const tr=(c,attr='')=>`<tr ${attr}>${c.map(x=>`<td>${x}</td>`).join('')}</tr>`;
function groupBy(list,key){const m={};list.forEach(x=>(m[key(x)]??=[]).push(x));return Object.entries(m).sort((a,b)=>b[1].length-a[1].length)}
const aggTable=(w,title,col,list,key)=>panel(w,title,'table · LogQL',table([col,'req','erros 4xx','p50 ms','p95 ms','p99 ms'],
  groupBy(list,key).map(([k,v])=>tr([k,v.length,v.filter(x=>x.status>=400).length,pct(v.map(x=>x.ms),.5),pct(v.map(x=>x.ms),.95),pct(v.map(x=>x.ms),.99)]))));

function Requisicoes(){
  const t=filtro.texto.toLowerCase();
  const L=REQ.filter(x=>(!filtro.rota||x.rota===filtro.rota)&&(!filtro.status||String(x.status)[0]===filtro.status)&&
    (!t||[x.trace,x.res,x.event,x.code].some(v=>v.toLowerCase().includes(t))));
  const opt=(v,n,cur)=>`<option value="${v}" ${v===cur?'selected':''}>${n}</option>`;
  const filtros=`<section class="p" style="grid-column:span 24">Variáveis do dashboard:
    <select data-f="rota">${opt('','todas as rotas',filtro.rota)}${ROUTES.map(r=>opt(r,r,filtro.rota)).join('')}</select>
    <select data-f="status">${opt('','todos os status',filtro.status)}${['2','4','5'].map(s=>opt(s,s+'xx',filtro.status)).join('')}</select>
    <input data-f="texto" placeholder="trace_id, reservationId, eventId ou código" size="40" value="${filtro.texto}"></section>`;
  const buckets=[[0,25],[25,50],[50,100],[100,200],[200,1e9]];
  const hist=panel(8,'Distribuição de latência','bar chart · LogQL',buckets.map(([a,b])=>{const n=L.filter(x=>x.ms>=a&&x.ms<b).length;
    return `<div class="bar"><span>${b>1e6?'≥ '+a:a+'–'+b} ms</span><span><b style="width:${L.length?n/L.length*100:0}%"></b></span><span>${n}</span></div>`}).join(''));
  return g(filtros+
    stat(5,'Requisições',L.length,'no filtro')+stat(5,'Com 4xx',L.filter(x=>x.status>=400).length,'no filtro')+
    stat(5,'p50',pct(L.map(x=>x.ms),.5)+' ms')+stat(5,'p95',pct(L.map(x=>x.ms),.95)+' ms')+stat(4,'p99',pct(L.map(x=>x.ms),.99)+' ms')+
    aggTable(16,'Por rota e status','rota · status',L,x=>x.rota+' · '+x.status)+hist+
    aggTable(8,'Por código de erro','código',L.filter(x=>x.code),x=>x.code)+
    aggTable(8,'Por Event','eventId',L,x=>x.event)+
    aggTable(8,'Por réplica','instância',L,x=>x.inst)+
    panel(24,'Cada requisição (clique no trace_id abre o painel 3)','logs → table · Loki',`<div class="scroll" style="max-height:340px">${table(['hora','rota','status','código','ms','eventId','reservationId','réplica','trace_id'],
      L.map(x=>tr([x.hora,x.rota,x.status,x.code,x.ms,x.event,x.res,x.inst,`<a href="#" data-trace="${x.trace}">${x.trace}</a>`])))}</div>`));
}

/* ---------- 3 · Transações (Loki para grupos, Tempo para passos) ---------- */
const STEPS=['POST /events/:id/reservations','espera no outbox','publish payment','espera na fila','gateway de pagamento','commit da transição'];
const TX=Array.from({length:30},(_,i)=>{
  const out=i%11===3?'PAYMENT_DECLINED':i%13===7?'RETRIES_EXHAUSTED':i%17===9?'HOLD_EXPIRED':'CONFIRMED';
  const tent=out==='RETRIES_EXHAUSTED'?4:out==='HOLD_EXPIRED'?0:i%9===2?2:1;
  const d=[60+i%5*12,180+i%7*40,6+i%3,15+i%6*9,420+(i*97)%900,22+i%4*5];
  const total=out==='HOLD_EXPIRED'?120000:d.reduce((a,b)=>a+b,0)+(out==='RETRIES_EXHAUSTED'?21000:tent===2?1000:0);
  return {res:'rs-'+(8192+i*277).toString(16),trace:(0xc04d9a+i*6151).toString(16),out,tent,d,total,event:'ev-'+['19dd','7a02','c3f1','88be'][i%4]};
});
const dur=(ms)=>ms>=1000?(ms/1000).toFixed(1)+' s':ms+' ms';
function Transacoes(){
  const x=TX[sel]||TX[0];
  const grupos=(w,title,col,key)=>panel(w,title,'table · LogQL',table([col,'qtde','tentativas (média)','p50 total','p95 total','p99 total'],
    groupBy(TX,key).map(([k,v])=>tr([k,v.length,(v.reduce((a,b)=>a+b.tent,0)/v.length).toFixed(1),dur(pct(v.map(y=>y.total),.5)),dur(pct(v.map(y=>y.total),.95)),dur(pct(v.map(y=>y.total),.99))]))));
  const maxStep=Math.max(...STEPS.map((_,i)=>pct(TX.map(y=>y.d[i]),.95)));
  const passos=panel(12,'Onde o tempo é gasto (por passo, todas as transações)','table · TraceQL metrics',table(['passo','p50','p95','p99','p95 relativo'],
    STEPS.map((s,i)=>tr([s,dur(pct(TX.map(y=>y.d[i]),.5)),dur(pct(TX.map(y=>y.d[i]),.95)),dur(pct(TX.map(y=>y.d[i]),.99)),`<div style="background:var(--s1);height:9px;width:${pct(TX.map(y=>y.d[i]),.95)/maxStep*110}px"></div>`]))));
  let spans, ini=0;
  if(x.out==='HOLD_EXPIRED')spans=[['POST /events/:id/reservations',0,x.d[0]],['trace próprio: hold expiration (span link)',x.total-40,40]];
  else{
    spans=STEPS.slice(0,4).map((s,i)=>{const r=[s,ini,x.d[i]];ini+=x.d[i];return r});
    for(let t=1;t<=x.tent;t++){spans.push([`gateway de pagamento (tentativa ${t})`,ini,x.d[4]]);ini+=x.d[4];
      if(t<x.tent){const w=[1000,5000,15000][t-1];spans.push([`payment.retry.${t}`,ini,w]);ini+=w}}
    spans.push([STEPS[5],ini,x.d[5]]);
  }
  const end=Math.max(...spans.map(s=>s[1]+s[2]));
  const wf=panel(24,`Trace ${x.trace} · ${x.res} · ${x.out}`,'traces · Tempo',spans.map(([n,a,d])=>`<div class="wf"><span>${n}</span><span class="track"><b style="left:${a/end*100}%;width:${d/end*100}%"></b></span><span>${dur(d)}</span></div>`).join('')+
    `<div class="sub" style="display:block">logs deste trace: reservation → PENDING · ${x.tent} tentativa(s) · ${x.out==='CONFIRMED'?'→ CONFIRMED':'→ CANCELLED ('+x.out+')'}</div>`);
  return g(
    stat(6,'Transações',TX.length,'no período')+stat(6,'CONFIRMED',Math.round(TX.filter(y=>y.out==='CONFIRMED').length/TX.length*100)+'%','das terminadas','var(--good)')+
    stat(6,'Com retry',TX.filter(y=>y.tent>1).length,'transações')+panel(6,'Criação → estado final','stat',`<div class="tri">${[['p50',.5],['p95',.95],['p99',.99]].map(([n,q])=>`<div><small>${n}</small><b>${dur(pct(TX.map(y=>y.total),q))}</b></div>`).join('')}</div>`)+
    grupos(12,'Por resultado','resultado',y=>y.out)+passos+
    grupos(12,'Por Event','eventId',y=>y.event)+grupos(12,'Por número de tentativas','tentativas',y=>String(y.tent))+
    panel(24,'Transações (clique para ver o trace)','table · Tempo search',`<div class="scroll" style="max-height:220px">${table(['reservationId','trace_id','eventId','resultado','tentativas','duração'],
      TX.map((y,i)=>tr([y.res,y.trace,y.event,y.out,y.tent,dur(y.total)],`class="click ${i===sel?'sel':''}" data-tx="${i}"`)))}</div>`)+wf);
}

/* ---------- navegação ---------- */
document.querySelector('header').insertAdjacentHTML('beforeend',
  `<span id="nav"></span><select id="perc" title="Percentil do gráfico por rota">${['p50','p95','p99'].map(k=>`<option value="${k}" ${k===perc?'selected':''}>rota: ${k}</option>`).join('')}</select><select id="tela" title="Tamanho de tela da visão geral">${Object.keys(T).map(k=>`<option value="${k}" ${k===tela?'selected':''}>tela: ${k}</option>`).join('')}</select>`);
const compacta=()=>tela==='compacta'||(tela==='auto'&&(innerWidth<1600||innerHeight<860));
render=function(){
  D=data();charts=[];
  const app=document.getElementById('app'), overview=painel==='visao', small=overview&&variant==='D'&&compacta();
  document.body.classList.toggle('fit',overview&&variant==='D');
  document.body.classList.toggle('compact',small);
  history.replaceState(null,'',`?painel=${painel}&variant=${variant}&cenario=${cen}&tela=${tela}`);
  app.innerHTML=painel==='requisicoes'?Requisicoes():painel==='transacoes'?Transacoes():small?VDcompact():{A,B,C,D:VD}[variant]();
  document.getElementById('switch').style.display=overview?'flex':'none';
  document.getElementById('tela').style.display=overview&&variant==='D'?'':'none';
  document.getElementById('vname').textContent=`${variant} · ${V[variant]}`;
  document.getElementById('perc').style.display=overview&&variant==='D'?'':'none';
  document.getElementById('nav').innerHTML=Object.entries(P).map(([k,n])=>`<button class="${k===painel?'on':''}" data-p="${k}">${n}</button> `).join('');
  document.getElementById('scen').innerHTML=Object.entries(S).map(([k,n])=>`<button class="${k===cen?'on':''}" data-s="${k}">${n}</button> `).join('');
};
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-p],[data-tx],[data-trace]');if(!el)return;
  e.preventDefault();
  if(el.dataset.p){painel=el.dataset.p;scrollTo(0,0)}
  else if(el.dataset.tx){sel=+el.dataset.tx}
  else{painel='transacoes';sel=0}
  render();
});
document.addEventListener('change',e=>{
  if(e.target.id==='tela'){tela=e.target.value;render()}
  else if(e.target.id==='perc'){perc=e.target.value;render()}
  else if(e.target.dataset.f){filtro[e.target.dataset.f]=e.target.value;render()}
});
addEventListener('resize',render);
render();
