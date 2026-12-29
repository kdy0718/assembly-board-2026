(() => {
  "use strict";

  const WORKER_ORIGIN = "https://assembly-worker.kdy007018.workers.dev";

  // Centralized editable Korean UI text labels
  const UI_TEXT = {
    phasePreparing: "준비 중",
    phasePreQuorum: "개의 전 집계",
    phasePostQuorum: "개의 완료 · 진행 중",
    phasePaused: "일시 중단",
    phaseClosed: "폐회",
    connecting: "실시간 데이터 연결 중...",
    updatedPrefix: "기준 시각 ",
    refreshBtn: "최신화",
    staleBanner: "데이터가 35초 이상 갱신되지 않았습니다.대기해 주십시오.",
    netErrorBanner: "연결 불안정 · 서버 재연결을 시도하고 있습니다.",
    preparingFallback: "데이터 준비 중",
    quorumWaitingOpen: "집계 개시 대기 중",
    quorumPreOpenBadge: "집계 개시 전",
    quorumMetBadge: "개의정족수 충족",
    quorumUnsetBadge: "정족수 미설정",
    quorumRemainPrefix: "개의까지 ",
    quorumRemainSuffix: "명 남음",
    statusWaiting: "진행 상태 대기 중",
    speakerWaiting: "발언자 대기 중",
    agendaEmpty: "등록된 안건이 없습니다.",
    votesEmpty: "아직 게시된 개표 결과가 없습니다.",
    latestVoteEyebrow: "최신 개표 결과",
    prevVotesShow: "이전 개표 결과 보기",
    prevVotesHide: "이전 개표 결과 접기",
    toastRefreshed: "최신 데이터로 갱신되었습니다.",
    toastRetrying: "연결이 지연되고 있습니다. 재시도합니다."
  };

  const GET_TIMEOUT = 8000, INIT_JITTER = 1200, WAKE_JITTER = 2000, STALE_MS = 35000, COOLDOWN_MS = 5000;
  const BACKOFF = [15000, 30000, 60000];
  const MEDIA_RE = /^[0-9]{13,15}-[0-9a-f]{16}\.(webp|jpg|png)$/;
  const $ = (id) => document.getElementById(id);
  const fn = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const DAYS = "일월화수목금토";
  const p2 = (n) => String(n).padStart(2, "0");
  const ft = (ts) => {
    if (!ts || !Number.isFinite(ts) || ts <= 0) return "-";
    const d = new Date(ts + 32400000);
    return `${p2(d.getUTCMonth() + 1)}.${p2(d.getUTCDate())}(${DAYS[d.getUTCDay()]}) ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  };

  let lastAsm = null, lastEp = 0, lastRev = 0, lastUpd = 0, lastSt = null, lastPh = null;
  let prevOpen = false, pollSec = 15, errs = 0, timer = null, abortCtrl = null, cdUntil = 0, cdTimer = null, mUrl = "", mCap = "";

  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt !== undefined) n.textContent = String(txt);
    return n;
  };
  const clr = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };

  function toast(msg) {
    const t = $("boardToast");
    if (!t) return;
    if (t.hideTimer) clearTimeout(t.hideTimer);
    t.textContent = msg;
    t.classList.remove("hidden");
    t.hideTimer = setTimeout(() => { t.classList.add("hidden"); t.hideTimer = null; }, 3000);
  }

  function selectTab(name) {
    const m = { quorum: ["tabBtnQuorum", "panelQuorum"], live: ["tabBtnLive", "panelLive"], votes: ["tabBtnVotes", "panelVotes"] };
    for (const [k, [bId, pId]] of Object.entries(m)) {
      const on = k === name, b = $(bId);
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      $(pId).classList.toggle("hidden", !on);
    }
  }

  function phaseMeta(st, ph) {
    if (st === "PREPARING") return [UI_TEXT.phasePreparing, "phase-badge phase-prep"];
    if (st === "PAUSED") return [UI_TEXT.phasePaused, "phase-badge phase-paused"];
    if (st === "CLOSED") return [UI_TEXT.phaseClosed, "phase-badge phase-closed"];
    return ph === "POST_QUORUM" ? [UI_TEXT.phasePostQuorum, "phase-badge phase-post"] : [UI_TEXT.phasePreQuorum, "phase-badge phase-pre"];
  }

  function voteCard(box, v, latest) {
    clr(box);
    const head = el("div", "vote-head"), tw = el("div");
    if (latest) tw.appendChild(el("div", "card-eyebrow", UI_TEXT.latestVoteEyebrow));
    tw.appendChild(el("div", "vote-title", v.title || "-"));
    const vc = v.verdict === "가결" ? "verdict-pill verdict-pass" : v.verdict === "부결" ? "verdict-pill verdict-fail" : "verdict-pill verdict-hold";
    head.append(tw, el("span", vc, v.verdict || "보류"));
    box.appendChild(head);

    const tot = v.total >= 0 ? v.total : 0, app = v.approve >= 0 ? v.approve : 0, opp = v.oppose >= 0 ? v.oppose : 0, abs = v.abstain >= 0 ? v.abstain : 0;
    const pct = tot > 0 ? ((app / tot) * 100).toFixed(1) : "0.0";
    box.appendChild(el("div", "vote-summary-line", `총 ${tot}명 중 ${app}명 찬성 (${pct}%)`));

    const bar = el("div", "vote-bar"), sA = el("div", "seg-approve"), sO = el("div", "seg-oppose"), sB = el("div", "seg-abstain");
    const den = Math.max(tot, app + opp + abs, 1);
    sA.style.width = `${((app / den) * 100).toFixed(1)}%`;
    sO.style.width = `${((opp / den) * 100).toFixed(1)}%`;
    sB.style.width = `${((abs / den) * 100).toFixed(1)}%`;
    bar.append(sA, sO, sB);
    box.appendChild(bar);

    const leg = el("div", "vote-legend");
    leg.append(el("span", "", `찬성 ${app}명`), el("span", "", `반대 ${opp}명`), el("span", "", `기권 ${abs}명`), el("span", "", ft(v.publishedAt)));
    box.appendChild(leg);
  }

  function updateStale(d) {
    const stale = typeof d.serverNow === "number" && typeof d.updatedAt === "number" && d.updatedAt > 0 && d.serverNow - d.updatedAt > STALE_MS;
    $("staleBanner").classList.toggle("hidden", !stale);
  }

  function render(d) {
    const st = d.eventStatus || "PREPARING";
    const ph = d.displayPhase === "POST_QUORUM" || d.isOpened === true ? "POST_QUORUM" : "PRE_QUORUM";
    if (lastPh !== ph) { lastPh = ph; selectTab(ph === "POST_QUORUM" ? "live" : "quorum"); }
    lastSt = st;
    if (typeof d.updatedAt === "number" && d.updatedAt > lastUpd) lastUpd = d.updatedAt;

    const [pText, pCls] = phaseMeta(st, ph), pb = $("headerPhaseBadge");
    pb.textContent = pText; pb.className = pCls;
    $("lastUpdatedText").textContent = typeof d.updatedAt === "number" && d.updatedAt > 0 ? `${UI_TEXT.updatedPrefix}${ft(d.updatedAt)}` : UI_TEXT.preparingFallback;
    updateStale(d);

    const cEl = $("quorumCountValue"), rEl = $("quorumRatioText"), fEl = $("quorumProgressFill"), mEl = $("quorumRemainBadge"), pEl = $("quorumPctText");
    const hasC = typeof d.count === "number" && d.count >= 0, q = typeof d.quorum === "number" && d.quorum >= 0 ? d.quorum : 0;

    if (st === "PREPARING" || !hasC) {
      cEl.textContent = UI_TEXT.preparingFallback;
      rEl.textContent = q > 0 ? `개의정족수 ${fn(q)}명` : UI_TEXT.quorumWaitingOpen;
      fEl.style.width = "0%";
      mEl.textContent = UI_TEXT.quorumPreOpenBadge; mEl.className = "quorum-pill";
      pEl.textContent = "0.0%";
      $("compactCountText").textContent = UI_TEXT.preparingFallback;
    } else {
      const c = d.count, pct = q > 0 ? (c / q) * 100 : 0;
      cEl.textContent = `${fn(c)}명`;
      rEl.textContent = `현재 ${fn(c)}명 / 개의정족수 ${fn(q)}명`;
      fEl.style.width = `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`;
      pEl.textContent = `${pct.toFixed(1)}%`;
      if (q > 0 && c >= q) { mEl.textContent = UI_TEXT.quorumMetBadge; mEl.className = "quorum-pill is-met"; }
      else if (q > 0) { mEl.textContent = `${UI_TEXT.quorumRemainPrefix}${fn(q - c)}${UI_TEXT.quorumRemainSuffix}`; mEl.className = "quorum-pill"; }
      else { mEl.textContent = UI_TEXT.quorumUnsetBadge; mEl.className = "quorum-pill"; }
      $("compactCountText").textContent = q > 0 ? `${fn(c)}명 (정족수 ${fn(q)}명)` : `${fn(c)}명`;
    }

    $("liveStatusTitle").textContent = typeof d.status === "string" && d.status.trim() ? d.status.trim() : st === "PREPARING" ? UI_TEXT.preparingFallback : UI_TEXT.statusWaiting;
    $("liveSpeakerName").textContent = typeof d.speaker === "string" && d.speaker.trim() ? d.speaker.trim() : UI_TEXT.speakerWaiting;

    const notice = typeof d.notice === "string" ? d.notice.trim() : "";
    $("urgentNoticeText").textContent = notice;
    $("urgentNoticeCard").classList.toggle("hidden", !notice);

    const mCard = $("adminMediaCard");
    if (d.media && d.media.visible === true && typeof d.media.id === "string" && MEDIA_RE.test(d.media.id)) {
      const nextUrl = `${WORKER_ORIGIN}/media/${d.media.id}`;
      mCap = typeof d.media.caption === "string" ? d.media.caption : "";
      const cap = $("adminMediaCaption");
      cap.textContent = mCap; cap.classList.toggle("hidden", !mCap);
      if (mUrl !== nextUrl) { mUrl = nextUrl; $("adminMediaImg").src = nextUrl; }
      mCard.classList.remove("hidden");
    } else { mUrl = ""; mCap = ""; mCard.classList.add("hidden"); }

    const ul = $("liveAgendaList"); clr(ul);
    const ag = Array.isArray(d.agenda) ? d.agenda : [];
    if (!ag.length) ul.appendChild(el("li", "agenda-row", UI_TEXT.agendaEmpty));
    else for (let i = 0; i < ag.length; i += 1) {
      const it = ag[i], title = typeof it === "string" ? it : (it && it.title) || "-";
      const aSt = it && typeof it === "object" && ["대기", "논의 중", "종결"].includes(it.status) ? it.status : "대기";
      const li = el("li", aSt === "논의 중" ? "agenda-row is-current" : "agenda-row");
      const tc = aSt === "논의 중" ? "agenda-tag tag-active" : aSt === "종결" ? "agenda-tag tag-done" : "agenda-tag tag-wait";
      li.append(el("span", "agenda-title", `${i + 1}. ${title}`), el("span", tc, aSt));
      ul.appendChild(li);
    }

    const votes = Array.isArray(d.voteResults) ? d.voteResults.slice().sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)) : [];
    const vTab = $("tabBtnVotes"), vCnt = $("voteTabCount");
    if (!votes.length) {
      vTab.classList.remove("has-results"); vCnt.classList.add("hidden");
      $("voteEmptyState").classList.remove("hidden"); $("voteResultsWrap").classList.add("hidden");
    } else {
      vTab.classList.add("has-results"); vCnt.textContent = String(votes.length); vCnt.classList.remove("hidden");
      $("voteEmptyState").classList.add("hidden"); $("voteResultsWrap").classList.remove("hidden");
      voteCard($("latestVoteCard"), votes[0], true);
      const pSec = $("prevVotesSection"), pList = $("prevVotesList"); clr(pList);
      if (votes.length > 1) {
        for (let i = 1; i < votes.length; i += 1) { const card = el("div", "card"); voteCard(card, votes[i], false); pList.appendChild(card); }
        pSec.classList.remove("hidden"); pList.classList.toggle("hidden", !prevOpen);
      } else pSec.classList.add("hidden");
    }
  }

  function stopTimers() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (abortCtrl) { abortCtrl.abort(); abortCtrl = null; }
  }

  function schedule(ms) {
    if (timer) clearTimeout(timer);
    timer = null;
    if (document.hidden) return;
    const wait = typeof ms === "number" ? ms
      : errs > 0 ? Math.round(BACKOFF[Math.min(BACKOFF.length - 1, errs - 1)] * (0.85 + Math.random() * 0.3))
      : Math.round(pollSec * 1000 * (0.75 + Math.random() * 0.5));
    timer = setTimeout(() => { timer = null; void fetchState(false); }, wait);
  }

  async function fetchState(manual) {
    if (abortCtrl) abortCtrl.abort();
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    const tid = setTimeout(() => ctrl.abort(), GET_TIMEOUT);

    try {
      const resp = await fetch(`${WORKER_ORIGIN}/state`, { method: "GET", cache: "no-store", signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = await resp.json();

      errs = 0;
      $("netErrorBanner").classList.add("hidden");
      if (typeof d.pollSec === "number" && d.pollSec >= 10 && d.pollSec <= 60) pollSec = d.pollSec;

      if (typeof d.assemblyId === "string" && d.assemblyId) {
        if (lastAsm !== null && d.assemblyId !== lastAsm) { lastEp = 0; lastRev = 0; lastUpd = 0; lastSt = null; lastPh = null; }
        lastAsm = d.assemblyId;
      }

      if (typeof d.epoch === "number" && typeof d.revision === "number") {
        if (d.epoch < lastEp || (d.epoch === lastEp && d.revision < lastRev)) return;
        const nextSt = d.eventStatus || "PREPARING";
        const nextPh = d.displayPhase === "POST_QUORUM" || d.isOpened === true ? "POST_QUORUM" : "PRE_QUORUM";
        const sameVer = d.epoch === lastEp && d.revision === lastRev && lastRev > 0;
        const changed = (typeof d.updatedAt === "number" && d.updatedAt > lastUpd) || nextSt !== lastSt || nextPh !== lastPh;
        if (sameVer && !changed) updateStale(d);
        else { lastEp = d.epoch; lastRev = d.revision; render(d); }
      } else if (lastEp === 0 && lastRev === 0) render(d);

      if (manual) toast(UI_TEXT.toastRefreshed);
    } catch (e) {
      if (e && e.name === "AbortError" && abortCtrl !== ctrl) return;
      errs += 1;
      $("netErrorBanner").classList.remove("hidden");
      if (manual) toast(UI_TEXT.toastRetrying);
    } finally {
      clearTimeout(tid);
      if (abortCtrl === ctrl) { abortCtrl = null; schedule(); }
    }
  }

  const closeModal = () => $("imageZoomModal").classList.add("hidden");

  const syncText = (id, key) => {
    const n = $(id), t = n && n.textContent ? n.textContent.trim() : "";
    if (t) UI_TEXT[key] = t;
    else if (n) n.textContent = UI_TEXT[key];
  };
  syncText("staleBanner", "staleBanner");
  syncText("netErrorBanner", "netErrorBanner");
  syncText("lastUpdatedText", "connecting");
  syncText("manualRefreshBtn", "refreshBtn");
  syncText("voteEmptyState", "votesEmpty");
  syncText("togglePrevVotesBtn", "prevVotesShow");

  $("mainTabBar").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) selectTab(b.dataset.tab); });
  $("manualRefreshBtn").addEventListener("click", () => {
    if (Date.now() < cdUntil) return;
    const btn = $("manualRefreshBtn");
    cdUntil = Date.now() + COOLDOWN_MS; btn.disabled = true;
    if (cdTimer) clearInterval(cdTimer);
    cdTimer = setInterval(() => {
      const rem = Math.ceil((cdUntil - Date.now()) / 1000);
      if (rem <= 0) { clearInterval(cdTimer); cdTimer = null; btn.disabled = false; btn.textContent = UI_TEXT.refreshBtn; }
      else btn.textContent = `${rem}초`;
    }, 250);
    errs = 0; void fetchState(true);
  });
  $("togglePrevVotesBtn").addEventListener("click", () => {
    prevOpen = !prevOpen;
    const b = $("togglePrevVotesBtn");
    b.setAttribute("aria-expanded", prevOpen ? "true" : "false");
    b.textContent = prevOpen ? UI_TEXT.prevVotesHide : UI_TEXT.prevVotesShow;
    $("prevVotesList").classList.toggle("hidden", !prevOpen);
  });
  $("openMediaModalBtn").addEventListener("click", () => {
    if (!mUrl) return;
    $("modalZoomImg").src = mUrl; $("modalImageCaption").textContent = mCap; $("imageZoomModal").classList.remove("hidden");
  });
  $("closeMediaModalBtn").addEventListener("click", closeModal);
  $("imageZoomModal").addEventListener("click", (e) => { if (e.target.id === "imageZoomModal" || e.target.classList.contains("modal-body")) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  $("adminMediaImg").addEventListener("error", () => $("adminMediaCard").classList.add("hidden"));

  const wake = () => { if (!document.hidden) { errs = 0; schedule(Math.floor(Math.random() * WAKE_JITTER)); } };
  window.addEventListener("pagehide", stopTimers);
  window.addEventListener("pageshow", (e) => { if (e.persisted) wake(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopTimers(); else wake(); });
  window.addEventListener("online", wake);
  window.addEventListener("focus", () => { if (!document.hidden && !timer && !abortCtrl) wake(); });

  schedule(Math.floor(Math.random() * INIT_JITTER));
})();
