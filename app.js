(() => {
  "use strict";

  const WORKER_ORIGIN = "https://assembly-worker.kdy007018.workers.dev";
  const GET_TIMEOUT_MS = 8000;
  const INITIAL_RAMP_MAX_MS = 10000;
  const WAKE_JITTER_MAX_MS = 2000;
  const STALE_THRESHOLD_MS = 35000;
  const REFRESH_COOLDOWN_MS = 5000;
  const BACKOFF_MS = [15000, 30000, 60000];
  const MEDIA_ID_RE = /^[0-9]{13,15}-[0-9a-f]{16}\.(webp|jpg|png)$/;

  const $ = (id) => document.getElementById(id);
  const fmtNum = (n) => n.toLocaleString("ko-KR");
  const fmtTime = (ts) =>
    ts && Number.isFinite(ts) ? new Date(ts).toLocaleTimeString("ko-KR", { hour12: false }) : "-";

  let lastAssemblyId = null;
  let lastEpoch = 0;
  let lastRevision = 0;
  let lastDisplayPhase = null;
  let prevExpanded = false;
  let pollSec = 15;
  let errCount = 0;
  let pollTimer = null;
  let activeAbort = null;
  let cooldownUntil = 0;
  let cooldownTimer = null;
  let mediaUrl = "";
  let mediaCaption = "";

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  }

  function clear(n) {
    while (n.firstChild) n.removeChild(n.firstChild);
  }

  function toast(msg) {
    const t = $("boardToast");
    if (!t) return;
    if (t.hideTimer) clearTimeout(t.hideTimer);
    t.textContent = msg;
    t.classList.remove("hidden");
    t.hideTimer = setTimeout(() => {
      t.classList.add("hidden");
      t.hideTimer = null;
    }, 3000);
  }

  function selectTab(name) {
    const map = {
      quorum: ["tabBtnQuorum", "panelQuorum"],
      live: ["tabBtnLive", "panelLive"],
      votes: ["tabBtnVotes", "panelVotes"]
    };
    for (const [k, [bId, pId]] of Object.entries(map)) {
      const on = k === name;
      const b = $(bId);
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      $(pId).classList.toggle("hidden", !on);
    }
  }

  function phaseInfo(st, phase) {
    if (st === "PREPARING") return ["준비 중", "phase-badge phase-prep"];
    if (st === "PAUSED") return ["일시 중단", "phase-badge phase-paused"];
    if (st === "CLOSED") return ["폐회", "phase-badge phase-closed"];
    if (phase === "POST_QUORUM") return ["개의 완료 · 진행 중", "phase-badge phase-post"];
    return ["개의 전 집계", "phase-badge phase-pre"];
  }

  function renderVoteCard(box, v, latest) {
    clear(box);
    const head = el("div", "vote-head");
    const tw = el("div");
    if (latest) tw.appendChild(el("div", "card-eyebrow", "최신 개표 결과"));
    tw.appendChild(el("div", "vote-title", v.title || "-"));

    const vCls =
      v.verdict === "가결"
        ? "verdict-pill verdict-pass"
        : v.verdict === "부결"
          ? "verdict-pill verdict-fail"
          : "verdict-pill verdict-hold";
    head.append(tw, el("span", vCls, v.verdict || "보류"));
    box.appendChild(head);

    const tot = Number.isFinite(v.total) && v.total >= 0 ? v.total : 0;
    const app = Number.isFinite(v.approve) && v.approve >= 0 ? v.approve : 0;
    const opp = Number.isFinite(v.oppose) && v.oppose >= 0 ? v.oppose : 0;
    const abs = Number.isFinite(v.abstain) && v.abstain >= 0 ? v.abstain : 0;
    const pct = tot > 0 ? ((app / tot) * 100).toFixed(1) : "0.0";

    box.appendChild(el("div", "vote-summary-line", `총 ${tot}명 중 ${app}명 찬성 (${pct}%)`));

    const bar = el("div", "vote-bar");
    const sA = el("div", "seg-approve");
    const sO = el("div", "seg-oppose");
    const sB = el("div", "seg-abstain");
    const den = Math.max(tot, app + opp + abs, 1);
    sA.style.width = `${((app / den) * 100).toFixed(1)}%`;
    sO.style.width = `${((opp / den) * 100).toFixed(1)}%`;
    sB.style.width = `${((abs / den) * 100).toFixed(1)}%`;
    bar.append(sA, sO, sB);
    box.appendChild(bar);

    const leg = el("div", "vote-legend");
    leg.append(
      el("span", "", `찬성 ${app}명`),
      el("span", "", `반대 ${opp}명`),
      el("span", "", `기권 ${abs}명`),
      el("span", "", fmtTime(v.publishedAt))
    );
    box.appendChild(leg);
  }

  function updateStale(d) {
    const stale =
      typeof d.serverNow === "number" &&
      typeof d.updatedAt === "number" &&
      d.updatedAt > 0 &&
      d.serverNow - d.updatedAt > STALE_THRESHOLD_MS;
    $("staleBanner").classList.toggle("hidden", !stale);
  }

  function render(d) {
    const st = d.eventStatus || "PREPARING";
    const phase = d.displayPhase === "POST_QUORUM" || d.isOpened === true ? "POST_QUORUM" : "PRE_QUORUM";

    if (lastDisplayPhase !== phase) {
      lastDisplayPhase = phase;
      selectTab(phase === "POST_QUORUM" ? "live" : "quorum");
    }

    const [pText, pCls] = phaseInfo(st, phase);
    const pb = $("headerPhaseBadge");
    pb.textContent = pText;
    pb.className = pCls;

    $("lastUpdatedText").textContent =
      typeof d.updatedAt === "number" && d.updatedAt > 0 ? `기준 시각 ${fmtTime(d.updatedAt)}` : "현황판 준비 중";
    updateStale(d);

    const cEl = $("quorumCountValue");
    const rEl = $("quorumRatioText");
    const fEl = $("quorumProgressFill");
    const mEl = $("quorumRemainBadge");
    const pEl = $("quorumPctText");
    const hasCount = typeof d.count === "number" && d.count >= 0;
    const q = typeof d.quorum === "number" && d.quorum >= 0 ? d.quorum : 0;

    if (st === "PREPARING" || !hasCount) {
      cEl.textContent = "현황판 준비 중";
      rEl.textContent = q > 0 ? `개의정족수 ${fmtNum(q)}명` : "집계 개시 대기 중";
      fEl.style.width = "0%";
      mEl.textContent = "집계 개시 전";
      mEl.className = "quorum-pill";
      pEl.textContent = "0.0%";
      $("compactCountText").textContent = "현황판 준비 중";
    } else {
      const c = d.count;
      cEl.textContent = `${fmtNum(c)}명`;
      rEl.textContent = `현재 ${fmtNum(c)}명 / 개의정족수 ${fmtNum(q)}명`;
      const rawPct = q > 0 ? (c / q) * 100 : 0;
      fEl.style.width = `${Math.min(100, Math.max(0, rawPct)).toFixed(1)}%`;
      pEl.textContent = `${rawPct.toFixed(1)}%`;

      if (q > 0 && c >= q) {
        mEl.textContent = "개의정족수 충족";
        mEl.className = "quorum-pill is-met";
      } else if (q > 0) {
        mEl.textContent = `개의까지 ${fmtNum(q - c)}명 남음`;
        mEl.className = "quorum-pill";
      } else {
        mEl.textContent = "정족수 미설정";
        mEl.className = "quorum-pill";
      }
      $("compactCountText").textContent = q > 0 ? `${fmtNum(c)}명 (정족수 ${fmtNum(q)}명)` : `${fmtNum(c)}명`;
    }

    $("liveStatusTitle").textContent =
      typeof d.status === "string" && d.status.trim()
        ? d.status.trim()
        : st === "PREPARING"
          ? "현황판 준비 중"
          : "진행 상태 대기 중";
    $("liveSpeakerName").textContent =
      typeof d.speaker === "string" && d.speaker.trim() ? d.speaker.trim() : "발언자 대기 중";

    const notice = typeof d.notice === "string" ? d.notice.trim() : "";
    $("urgentNoticeText").textContent = notice;
    $("urgentNoticeCard").classList.toggle("hidden", !notice);

    const mCard = $("adminMediaCard");
    if (d.media && d.media.visible === true && typeof d.media.id === "string" && MEDIA_ID_RE.test(d.media.id)) {
      const nextUrl = `${WORKER_ORIGIN}/media/${d.media.id}`;
      mediaCaption = typeof d.media.caption === "string" ? d.media.caption : "";
      const cap = $("adminMediaCaption");
      cap.textContent = mediaCaption;
      cap.classList.toggle("hidden", !mediaCaption);
      if (mediaUrl !== nextUrl) {
        mediaUrl = nextUrl;
        $("adminMediaImg").src = nextUrl;
      }
      mCard.classList.remove("hidden");
    } else {
      mediaUrl = "";
      mediaCaption = "";
      mCard.classList.add("hidden");
    }

    const ul = $("liveAgendaList");
    clear(ul);
    const ag = Array.isArray(d.agenda) ? d.agenda : [];
    if (!ag.length) {
      ul.appendChild(el("li", "agenda-row", "등록된 안건이 없습니다."));
    } else {
      for (let i = 0; i < ag.length; i += 1) {
        const it = ag[i];
        const title = typeof it === "string" ? it : (it && it.title) || "-";
        const aSt = it && typeof it === "object" && ["대기", "논의 중", "종결"].includes(it.status) ? it.status : "대기";
        const li = el("li", aSt === "논의 중" ? "agenda-row is-current" : "agenda-row");
        const tCls = aSt === "논의 중" ? "agenda-tag tag-active" : aSt === "종결" ? "agenda-tag tag-done" : "agenda-tag tag-wait";
        li.append(el("span", "agenda-title", `${i + 1}. ${title}`), el("span", tCls, aSt));
        ul.appendChild(li);
      }
    }

    const votes = Array.isArray(d.voteResults) ? d.voteResults.slice() : [];
    votes.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
    const vTab = $("tabBtnVotes");
    const vCnt = $("voteTabCount");

    if (!votes.length) {
      vTab.classList.remove("has-results");
      vCnt.classList.add("hidden");
      $("voteEmptyState").classList.remove("hidden");
      $("voteResultsWrap").classList.add("hidden");
    } else {
      vTab.classList.add("has-results");
      vCnt.textContent = String(votes.length);
      vCnt.classList.remove("hidden");
      $("voteEmptyState").classList.add("hidden");
      $("voteResultsWrap").classList.remove("hidden");
      renderVoteCard($("latestVoteCard"), votes[0], true);

      const pSec = $("prevVotesSection");
      const pList = $("prevVotesList");
      clear(pList);
      if (votes.length > 1) {
        for (let i = 1; i < votes.length; i += 1) {
          const card = el("div", "card");
          renderVoteCard(card, votes[i], false);
          pList.appendChild(card);
        }
        pSec.classList.remove("hidden");
        pList.classList.toggle("hidden", !prevExpanded);
      } else {
        pSec.classList.add("hidden");
      }
    }
  }

  function stopTimers() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  }

  function schedule(ms) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    if (document.hidden) return;
    const wait =
      typeof ms === "number"
        ? ms
        : errCount > 0
          ? Math.round(BACKOFF_MS[Math.min(BACKOFF_MS.length - 1, errCount - 1)] * (0.85 + Math.random() * 0.3))
          : Math.round(pollSec * 1000 * (0.75 + Math.random() * 0.5));
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void fetchState(false);
    }, wait);
  }

  async function fetchState(manual) {
    if (activeAbort) activeAbort.abort();
    const ctrl = new AbortController();
    activeAbort = ctrl;
    const tid = setTimeout(() => ctrl.abort(), GET_TIMEOUT_MS);

    try {
      const resp = await fetch(`${WORKER_ORIGIN}/state`, {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = await resp.json();

      errCount = 0;
      $("netErrorBanner").classList.add("hidden");
      if (typeof d.pollSec === "number" && d.pollSec >= 10 && d.pollSec <= 60) pollSec = d.pollSec;

      if (typeof d.assemblyId === "string" && d.assemblyId) {
        if (lastAssemblyId !== null && d.assemblyId !== lastAssemblyId) {
          lastEpoch = 0;
          lastRevision = 0;
          lastDisplayPhase = null;
        }
        lastAssemblyId = d.assemblyId;
      }

      if (typeof d.epoch === "number" && typeof d.revision === "number") {
        if (d.epoch < lastEpoch || (d.epoch === lastEpoch && d.revision < lastRevision)) {
          schedule();
          return;
        }
        if (d.epoch === lastEpoch && d.revision === lastRevision && lastRevision > 0) {
          updateStale(d);
        } else {
          lastEpoch = d.epoch;
          lastRevision = d.revision;
          render(d);
        }
      } else if (lastEpoch === 0 && lastRevision === 0) {
        render(d);
      }

      if (manual) toast("최신 현황으로 갱신되었습니다.");
    } catch (e) {
      if (e && e.name === "AbortError" && activeAbort !== ctrl) return;
      errCount += 1;
      $("netErrorBanner").classList.remove("hidden");
      if (manual) toast("연결이 지연되고 있습니다. 자동 재시도합니다.");
    } finally {
      clearTimeout(tid);
      if (activeAbort === ctrl) activeAbort = null;
      schedule();
    }
  }

  function closeModal() {
    $("imageZoomModal").classList.add("hidden");
  }

  $("mainTabBar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) selectTab(b.dataset.tab);
  });

  $("manualRefreshBtn").addEventListener("click", () => {
    if (Date.now() < cooldownUntil) return;
    const btn = $("manualRefreshBtn");
    cooldownUntil = Date.now() + REFRESH_COOLDOWN_MS;
    btn.disabled = true;
    if (cooldownTimer) clearInterval(cooldownTimer);
    cooldownTimer = setInterval(() => {
      const rem = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (rem <= 0) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
        btn.disabled = false;
        btn.textContent = "최신화";
      } else {
        btn.textContent = `${rem}초`;
      }
    }, 250);
    errCount = 0;
    void fetchState(true);
  });

  $("togglePrevVotesBtn").addEventListener("click", () => {
    prevExpanded = !prevExpanded;
    const b = $("togglePrevVotesBtn");
    b.setAttribute("aria-expanded", prevExpanded ? "true" : "false");
    b.textContent = prevExpanded ? "이전 개표 결과 접기" : "이전 개표 결과 보기";
    $("prevVotesList").classList.toggle("hidden", !prevExpanded);
  });

  $("openMediaModalBtn").addEventListener("click", () => {
    if (!mediaUrl) return;
    $("modalZoomImg").src = mediaUrl;
    $("modalImageCaption").textContent = mediaCaption;
    $("imageZoomModal").classList.remove("hidden");
  });

  $("closeMediaModalBtn").addEventListener("click", closeModal);
  $("imageZoomModal").addEventListener("click", (e) => {
    if (e.target.id === "imageZoomModal" || e.target.classList.contains("modal-body")) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
  $("adminMediaImg").addEventListener("error", () => {
    $("adminMediaCard").classList.add("hidden");
  });

  function wake() {
    if (document.hidden) return;
    errCount = 0;
    schedule(Math.floor(Math.random() * WAKE_JITTER_MAX_MS));
  }

  window.addEventListener("pagehide", stopTimers);
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) wake();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopTimers();
    else wake();
  });
  window.addEventListener("online", wake);

  schedule(Math.floor(Math.random() * INITIAL_RAMP_MAX_MS));
})();
