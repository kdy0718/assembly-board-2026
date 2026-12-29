(()=>{
"use strict";
const WORKER_ORIGIN="https://assembly-worker.kdy007018.workers.dev";
const UI_TEXT={
p0:"준비 중",p1:"개의 전 집계",p2:"개의 완료 · 진행 중",p3:"일시 중단",p4:"폐회",
conn:"실시간 데이터 연결 중...",upd:"기준 시각 ",ref:"최신화",
stale:"데이터가 35초 이상 갱신되지 않았습니다.대기해 주십시오.",
net:"연결 불안정 · 서버 재연결을 시도하고 있습니다.",
prep:"데이터 준비 중",qW:"집계 개시 대기 중",qP:"집계 개시 전",qM:"개의정족수 충족",qU:"정족수 미설정",
qA:"개의까지 ",qB:"명 남음",mA:"가결 요건: 현장 인원 과반수 찬성 (",mW:"집계 대기)",
spk:"발언자 대기 중",vD:"개표 결과 집계 대기 중",vN:"아직 논의가 진행되지 않았습니다",vX:"별도 표결",
tOk:"최신 데이터로 갱신되었습니다.",tErr:"연결이 지연되고 있습니다. 재시도합니다."
};
const T=UI_TEXT,$=(i)=>document.getElementById(i),MRE=/^[0-9]{13,15}-[0-9a-f]{16}\.(webp|jpg|png)$/;
const RS=["미논의","논의 진행중","가결","부결"],RK={"가결":"pass","부결":"fail","논의 진행중":"disc","미논의":"none"},TABS=["quorum","live","votes"];
const DEF=["제안 설명","질의응답 및 토론","표결 진행","개표 및 결과 발표"],BK=[15000,30000,60000],YTH=/^(?:(?:www|m)\.)?youtube\.com$|^youtu\.be$/;
const fn=(n)=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,","),p2=(n)=>String(n).padStart(2,"0");
const ft=(t)=>{if(!(t>0&&t<9e15))return"-";const d=new Date(t+324e5);return`${p2(d.getUTCMonth()+1)}.${p2(d.getUTCDate())}(${"일월화수목금토"[d.getUTCDay()]}) ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;};
const ytOk=(u)=>{if(typeof u!=="string")return"";const s=u.trim();if(!s||s.length>200)return"";try{const p=new URL(s);return p.protocol==="https:"&&YTH.test(p.hostname)?s:"";}catch{return"";}};
let lAsm=null,lEp=0,lRev=0,lUpd=0,lSt=null,lPh=null,pSec=15,errs=0,tm=null,ac=null,cd=0,cdt=null,mUrl="",mCap="",uTab=false,iTab=false;
const el=(g,c,x)=>{const n=document.createElement(g);if(c)n.className=c;if(x!==undefined)n.textContent=String(x);return n;};
const clr=(n)=>{while(n.firstChild)n.removeChild(n.firstChild);};
const toast=(m)=>{const t=$("boardToast");if(t.hideTimer)clearTimeout(t.hideTimer);t.textContent=m;t.classList.remove("hidden");t.hideTimer=setTimeout(()=>{t.classList.add("hidden");t.hideTimer=null;},3e3);};
const tab=(k)=>{for(const[a,b,p]of[["quorum","tabBtnQuorum","panelQuorum"],["live","tabBtnLive","panelLive"],["votes","tabBtnVotes","panelVotes"]]){$(b).classList.toggle("is-active",a===k);$(b).setAttribute("aria-selected",a===k?"true":"false");$(p).classList.toggle("hidden",a!==k);}};
const pMeta=(s,p)=>{const m=s==="PREPARING"?[T.p0,"prep"]:s==="PAUSED"?[T.p3,"paused"]:s==="CLOSED"?[T.p4,"closed"]:p==="POST_QUORUM"?[T.p2,"post"]:[T.p1,"pre"];return[m[0],`phase-badge phase-${m[1]}`];};
const agendas=(d)=>{
const a=d&&Array.isArray(d.agenda)?d.agenda.slice(0,10):[];
if(!a.length)return[1,2].map((i)=>({title:`안건 ${i}`,steps:DEF,done:0,active:false,rs:RS[0]}));
return a.map((it,i)=>{
const o=it&&typeof it==="object"?it:{title:it},active=o.active===true||(o.active===undefined&&o.status==="논의 중");
return{title:typeof o.title==="string"&&o.title?o.title:`안건 ${i+1}`,steps:Array.isArray(o.steps)?o.steps.filter((s)=>typeof s==="string").slice(0,12):[],done:Number.isInteger(o.completedSteps)?o.completedSteps:0,active,rs:RS.includes(o.resultStatus)?o.resultStatus:active?RS[1]:RS[0]};
});
};
const rMaj=(c)=>{const m=$("majorityRuleText");clr(m);m.append(T.mA);if(c>0)m.append(el("strong","majority-hl",`${fn(Math.floor(c/2)+1)}명 이상`),")");else m.append(T.mW);};
const rAg=(ls)=>{
const box=$("liveAgendaList");clr(box);
ls.forEach((a,i)=>{
const b=el("div",a.active?"agenda-box is-current":"agenda-box"),sl=el("div","step-list");
a.steps.forEach((s,k)=>{const r=el("div","step-row"),st=k<a.done?[" is-done","완료"]:a.active&&k===a.done?[" is-now","진행중"]:["","예정"];r.append(el("span","step-label",s),el("span","step-line"),el("span",`step-badge${st[0]}`,st[1]));sl.appendChild(r);});
b.append(el("div","agenda-box-title",`${i+1}. ${a.title}`),sl);box.appendChild(b);
});
};
const vCard=(ey,ti,rs,v)=>{
const k=RK[rs]||"none",card=el("div",`card v-card-${k}`),hd=el("div","vote-head"),tw=el("div");
tw.append(el("div","card-eyebrow",ey),el("div","vote-title",ti));hd.append(tw,el("span",`verdict-pill vp-${k}`,rs));card.appendChild(hd);
if(!v){card.appendChild(el("p","vote-placeholder",rs===RS[0]?T.vN:T.vD));return card;}
const nn=(x)=>x>=0?x:0,tot=nn(v.total),app=nn(v.approve),opp=nn(v.oppose),abs=nn(v.abstain),pc=(n)=>tot>0?((n/tot)*100).toFixed(1):"0.0",bar=el("div","vote-bar"),den=Math.max(tot,app+opp+abs,1);
[["approve",app],["oppose",opp],["abstain",abs]].forEach(([c,n])=>{const s=el("div",`seg-${c}`);s.style.width=`${((n/den)*100).toFixed(1)}%`;bar.appendChild(s);});
const leg=el("div","vote-legend");
leg.append(el("span","leg-item leg-app",`찬성 ${fn(app)}명 (${pc(app)}%)`),el("span","leg-item leg-opp",`반대 ${fn(opp)}명 (${pc(opp)}%)`),el("span","leg-item leg-abs",`기권 ${fn(abs)}명 (${pc(abs)}%)`),el("span","leg-time",ft(v.publishedAt)));
card.append(el("div","vote-summary-line",`총 ${fn(tot)}명 중 ${fn(app)}명 찬성 (${pc(app)}%)`),bar,leg);return card;
};
const rVt=(ls,vs)=>{
const box=$("voteResultsList"),used=new Set(),isT=(v)=>["가결","부결","보류"].includes(v.verdict);let fin=0;clr(box);
ls.forEach((a,i)=>{
const v=vs.find((x)=>(Number.isInteger(x.agendaIndex)?x.agendaIndex===i:x.title===a.title)&&isT(x)),rs=v?v.verdict:a.rs;
if(v)used.add(v.id);if(rs===RS[2]||rs===RS[3])fin+=1;box.appendChild(vCard(`안건 ${i+1}`,a.title,rs,v));
});
vs.forEach((v)=>{if(!used.has(v.id)&&isT(v))box.appendChild(vCard(T.vX,v.title,v.verdict,v));});
$("tabBtnVotes").classList.toggle("has-results",fin>0);$("voteTabCount").textContent=String(fin);$("voteTabCount").classList.toggle("hidden",!fin);
};
const uStale=(d)=>$("staleBanner").classList.toggle("hidden",!(d.updatedAt>0&&d.serverNow-d.updatedAt>35e3));
const render=(d)=>{
const st=d.eventStatus||"PREPARING",ph=d.displayPhase==="POST_QUORUM"||d.isOpened===true?"POST_QUORUM":"PRE_QUORUM";
lPh=ph;if(!iTab){iTab=true;if(!uTab)tab(TABS.includes(d.defaultTab)?d.defaultTab:"quorum");}
lSt=st;if(d.updatedAt>lUpd)lUpd=d.updatedAt;
const yb=$("youtubeLiveBar"),yu=ytOk(d.youtubeUrl);if(yu){yb.href=yu;yb.hidden=false;}else{yb.removeAttribute("href");yb.hidden=true;}
const[pt,pc]=pMeta(st,ph);$("headerPhaseBadge").textContent=pt;$("headerPhaseBadge").className=pc;
$("lastUpdatedText").textContent=d.updatedAt>0?`${T.upd}${ft(d.updatedAt)}`:T.prep;uStale(d);
const q=d.quorum>=0?d.quorum:0,off=st==="PREPARING"||!(d.count>=0),c=off?0:d.count,pct=off||q<=0?0:(c/q)*100,met=!off&&q>0&&c>=q;
$("quorumCountValue").textContent=off?T.prep:`${fn(c)}명`;
$("quorumRatioText").textContent=off?(q>0?`개의정족수 ${fn(q)}명`:T.qW):`현재 ${fn(c)}명 / 개의정족수 ${fn(q)}명`;
$("quorumProgressFill").style.width=`${Math.min(100,pct).toFixed(1)}%`;$("quorumProgressFill").classList.toggle("is-met",met);
$("quorumPctText").textContent=`${pct.toFixed(1)}%`;
$("quorumRemainBadge").textContent=off?T.qP:met?T.qM:q>0?`${T.qA}${fn(q-c)}${T.qB}`:T.qU;
$("quorumRemainBadge").className=met?"quorum-pill is-met":"quorum-pill";
$("compactCountText").textContent=off?T.prep:`${fn(c)}명`;rMaj(c);
const on=typeof d.openingNote==="string"?d.openingNote.trim():"";$("liveOpeningNote").textContent=on;$("liveOpeningNote").classList.toggle("hidden",!on);
$("liveSpeakerName").textContent=typeof d.speaker==="string"&&d.speaker.trim()?d.speaker.trim():T.spk;
const nt=typeof d.notice==="string"?d.notice.trim():"",nc=$("urgentNoticeCard"),nv=d.noticeTone==="navy";
$("urgentNoticeText").textContent=nt;$("urgentNoticeTag").textContent=nv?"안내":"긴급 공지";
nc.classList.toggle("hidden",!nt);if(nv)nc.dataset.tone="navy";else delete nc.dataset.tone;
const mc=$("adminMediaCard"),md=d.media;
if(md&&md.visible===true&&typeof md.id==="string"&&MRE.test(md.id)){
const nu=`${WORKER_ORIGIN}/media/${md.id}`;mCap=typeof md.caption==="string"?md.caption:"";
$("adminMediaCaption").textContent=mCap;$("adminMediaCaption").classList.toggle("hidden",!mCap);
if(mUrl!==nu){mUrl=nu;$("adminMediaImg").src=nu;}mc.classList.remove("hidden");
}else{mUrl="";mCap="";mc.classList.add("hidden");}
const ls=agendas(d);rAg(ls);
rVt(ls,Array.isArray(d.voteResults)?d.voteResults.filter((v)=>v&&typeof v==="object").sort((a,b)=>(b.publishedAt||0)-(a.publishedAt||0)):[]);
};
const stop=()=>{if(tm){clearTimeout(tm);tm=null;}if(ac){ac.abort();ac=null;}};
const sched=(ms)=>{if(tm)clearTimeout(tm);tm=null;if(document.hidden)return;const w=typeof ms==="number"?ms:errs>0?Math.round(BK[Math.min(2,errs-1)]*(.85+Math.random()*.3)):Math.round(pSec*1e3*(.75+Math.random()*.5));tm=setTimeout(()=>{tm=null;void load(false);},w);};
async function load(man){
if(ac)ac.abort();const c=new AbortController(),tid=setTimeout(()=>c.abort(),8e3);ac=c;
try{
const r=await fetch(`${WORKER_ORIGIN}/state`,{method:"GET",cache:"no-store",signal:c.signal});
if(!r.ok)throw new Error(`HTTP ${r.status}`);const d=await r.json();
errs=0;$("netErrorBanner").classList.add("hidden");
if(d.pollSec>=10&&d.pollSec<=60)pSec=d.pollSec;
if(typeof d.assemblyId==="string"&&d.assemblyId){if(lAsm!==null&&d.assemblyId!==lAsm){lEp=0;lRev=0;lUpd=0;lSt=null;lPh=null;}lAsm=d.assemblyId;}
if(typeof d.epoch==="number"&&typeof d.revision==="number"){
if(d.epoch<lEp||(d.epoch===lEp&&d.revision<lRev))return;
const np=d.displayPhase==="POST_QUORUM"||d.isOpened===true?"POST_QUORUM":"PRE_QUORUM",same=d.epoch===lEp&&d.revision===lRev&&lRev>0;
if(same&&!(d.updatedAt>lUpd||(d.eventStatus||"PREPARING")!==lSt||np!==lPh))uStale(d);
else{lEp=d.epoch;lRev=d.revision;render(d);}
}else if(lEp===0&&lRev===0)render(d);
if(man)toast(T.tOk);
}catch(e){if(e&&e.name==="AbortError"&&ac!==c)return;errs+=1;$("netErrorBanner").classList.remove("hidden");if(man)toast(T.tErr);}
finally{clearTimeout(tid);if(ac===c){ac=null;sched();}}
}
const closeM=()=>$("imageZoomModal").classList.add("hidden");
[["staleBanner","stale"],["netErrorBanner","net"],["lastUpdatedText","conn"],["manualRefreshBtn","ref"]].forEach(([i,k])=>{const n=$(i),t=n.textContent.trim();if(t)T[k]=t;else n.textContent=T[k];});
const l0=agendas(null);rAg(l0);rVt(l0,[]);
$("mainTabBar").addEventListener("click",(e)=>{const b=e.target.closest("[data-tab]");if(b){uTab=true;tab(b.dataset.tab);}});
$("manualRefreshBtn").addEventListener("click",()=>{if(Date.now()<cd)return;const b=$("manualRefreshBtn");cd=Date.now()+5e3;b.disabled=true;if(cdt)clearInterval(cdt);cdt=setInterval(()=>{const r=Math.ceil((cd-Date.now())/1e3);if(r<=0){clearInterval(cdt);cdt=null;b.disabled=false;b.textContent=T.ref;}else b.textContent=`${r}초`;},250);errs=0;void load(true);});
$("openMediaModalBtn").addEventListener("click",()=>{if(!mUrl)return;$("modalZoomImg").src=mUrl;$("modalImageCaption").textContent=mCap;$("imageZoomModal").classList.remove("hidden");});
$("closeMediaModalBtn").addEventListener("click",closeM);
$("imageZoomModal").addEventListener("click",(e)=>{if(e.target.id==="imageZoomModal"||e.target.classList.contains("modal-body"))closeM();});
document.addEventListener("keydown",(e)=>{if(e.key==="Escape")closeM();});
$("adminMediaImg").addEventListener("error",()=>$("adminMediaCard").classList.add("hidden"));
const wake=()=>{if(!document.hidden){errs=0;sched(Math.floor(Math.random()*2e3));}};
window.addEventListener("pagehide",stop);window.addEventListener("pageshow",(e)=>{if(e.persisted)wake();});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();else wake();});
window.addEventListener("online",wake);window.addEventListener("focus",()=>{if(!document.hidden&&!tm&&!ac)wake();});
sched(Math.floor(Math.random()*1200));
})();
