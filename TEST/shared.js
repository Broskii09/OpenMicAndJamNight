/**
 * OMJN - Shared state + persistence + realtime channel
 * Static site friendly: BroadcastChannel for live sync, localStorage for state, IndexedDB for images.
 */
const OMJN = (() => {
  const LEGACY_STORAGE_KEY = "omjn.showState.v1";
  // Release tooling stamps the exact source commit into packaged shared.js.
  const LOADED_RELEASE_SOURCE = "f6c9c97eae0baa134c70cf063917379179506654";

// Dedicated hosted TEST namespace; never migrate original-site records.
const APP_SCOPE = "openmicandjamnight-test";

const CHANNEL_NAME = `omjn_${APP_SCOPE}_channel_v1`;
const STORAGE_KEY = `omjn.${APP_SCOPE}.showState.v1`;
const COMMAND_KEY = scopedKey("command.v1");
const ASSET_DB = { name: `omjn_${APP_SCOPE}_assets_v1`, store: "assets" };

  function scopedKey(suffix){
    const s = String(suffix || "").replace(/^\.+/, "");
    return "omjn." + APP_SCOPE + "." + s;
  }

  // ---- Operator authority (same origin / storage partition / environment) ----
  // Cooperating TEST Operators hold an exclusive Web Lock for the lifetime of
  // their control session. Never steal a lock from a potentially live show.
  let operatorOwnership = "idle";
  let operatorAttempt = 0;
  let releaseOwnerLock = null;
  let pendingOwnerResolve = null;
  let pendingOwnerRequest = null;
  let pendingOwnerRetryTimer = null;
  const ownerMediaTransactions = new Set();
  const OWNER_TOKEN_KEY = scopedKey("operator.owner.token.v1");
  let ownerToken = null;

  function getOperatorOwnershipStatus(){ return operatorOwnership; }
  function hasOperatorOwnership(){ return operatorOwnership === "active"; }
  function getOperatorSession(){ return hasOperatorOwnership() ? operatorAttempt : null; }
  function isOperatorSession(session){ return session !== null && session === getOperatorSession(); }

  function requestOperatorOwnership({waitForRelease=false}={}){
    if(hasOperatorOwnership()) return Promise.resolve(true);
    if(operatorOwnership === "pending") return pendingOwnerRequest;
    if(!globalThis.navigator?.locks?.request){
      operatorOwnership = "unsupported";
      return Promise.resolve(false);
    }
    const attempt = ++operatorAttempt;
    operatorOwnership = "pending";
    pendingOwnerRequest = new Promise(resolve => {
      pendingOwnerResolve = resolve;
      // Closing a page can precede native lock release. Retry only after
      // deliberate Take control, using nonqueued requests and no stealing.
      const retryUntil=performance.now()+(waitForRelease?2000:0);
      const settle = (status, value) => {
        if(attempt !== operatorAttempt) return;
        if(pendingOwnerRetryTimer!==null)clearTimeout(pendingOwnerRetryTimer);
        pendingOwnerRetryTimer=null;
        operatorOwnership = status;
        pendingOwnerResolve = null;
        resolve(value);
      };
      const tryAcquire=()=>{
        if(attempt!==operatorAttempt||operatorOwnership!=="pending")return;
        pendingOwnerRetryTimer=null;
        try{
          navigator.locks.request(scopedKey("operator.owner.v1"), { mode:"exclusive", ifAvailable:true }, async lock => {
            if(attempt !== operatorAttempt) return;
            if(waitForRelease&&performance.now()>=retryUntil){
              settle("standby",false);
              return;
            }
            if(!lock){
              if(waitForRelease){
                pendingOwnerRetryTimer=setTimeout(()=>{
                  if(attempt!==operatorAttempt)return;
                  if(performance.now()>=retryUntil){settle("standby",false);return;}
                  tryAcquire();
                },100);
              }else settle("standby",false);
              return;
            }
            const held = new Promise(unlock => { releaseOwnerLock = unlock; });
            settle("active", true);
            await held;
          }).catch(error => {
            if(attempt !== operatorAttempt) return;
            releaseOwnerLock = null;
            console.error("Operator lock failed:", error);
            settle("error", false);
          });
        }catch(error){
          console.error("Operator lock request failed:", error);
          settle("error", false);
        }
      };
      tryAcquire();
    });
    return pendingOwnerRequest;
  }

  function releaseOperatorOwnership(){
    ++operatorAttempt;
    if(pendingOwnerRetryTimer!==null)clearTimeout(pendingOwnerRetryTimer);
    pendingOwnerRetryTimer=null;
    try{ if(ownerToken && localStorage.getItem(OWNER_TOKEN_KEY) === ownerToken) localStorage.removeItem(OWNER_TOKEN_KEY); }catch(_){}
    ownerToken = null;
    // Abort uncommitted media transactions before relinquishing authority.
    for(const tx of ownerMediaTransactions){ try{ tx.abort(); }catch(_){} }
    ownerMediaTransactions.clear();
    const unlock = releaseOwnerLock;
    const settle = pendingOwnerResolve;
    releaseOwnerLock = null;
    pendingOwnerResolve = null;
    pendingOwnerRequest = null;
    operatorOwnership = "standby";
    if(settle) settle(false);
    if(unlock) unlock();
  }

  window.addEventListener("pagehide", () => {
    if(operatorOwnership === "active" || operatorOwnership === "pending") releaseOperatorOwnership();
  });

  // ---- Site update prompt ----
  const SITE_VERSION_URL = "./site-version.json";
  const SITE_UPDATE_POLL_MS = 15000;
  const SITE_UPDATE_DISMISS_KEY = scopedKey("siteUpdate.dismissedVersion");
  const SITE_UPDATE_COMMAND_PROMPT = "OMJN_SITE_UPDATE_PROMPT";
  const SITE_UPDATE_COMMAND_CHECK = "OMJN_SITE_UPDATE_CHECK";

  let siteVersionBaseline = "";
  let siteVersionCheckBusy = false;
  let siteVersionPollTimer = 0;
  let siteUpdatePrompt = null;
  let siteUpdateVersion = "";
  let siteVersionLatest = "";
  let siteVersionLastCheckedAt = 0;
  let siteVersionLastError = "";
  let siteVersionLastReason = "";

  const TAB_DIAGNOSTIC_PREFIX=scopedKey("tabDiagnostics.v1.");
  const TAB_DIAGNOSTIC_TTL=8000, TAB_DIAGNOSTIC_LIMIT=64;
  const runtimeProtocol="omjn-3f2", tabId=uid("tab");
  const tabRole=(()=>{const p=String(location.pathname).split("/").pop().toLowerCase();return p==="operator.html"?"operator":p==="viewer.html"?"viewer":p==="soundboard.html"?"soundboard":"landing";})();
  let diagnosticProvider=null, diagnosticSuspended=false, refreshGuard=null;
  function getLoadedReleaseSource(){return /^[a-f0-9]{40}$/.test(LOADED_RELEASE_SOURCE)?LOADED_RELEASE_SOURCE:"";}
  function markerSource(version){return /^([a-f0-9]{40})-[a-f0-9]{16}-(test|prod)$/.exec(String(version||""))?.[1]||"";}
  function loadedSourceMismatch(){const loaded=getLoadedReleaseSource(),latest=markerSource(siteVersionLatest);return !!(loaded&&latest&&loaded!==latest);}
  function getRefreshSafety(){
    try{
      const raw=localStorage.getItem(STORAGE_KEY);
      if(raw!==null){
        const s=JSON.parse(raw);assertSnapshotShape(s,true);
        if(s.phase!=="SPLASH"||s.currentSlotId!=null||s.timer?.running!==false)return {safe:false,reason:"Wait until the show is off air (Splash)."};
        if(s.viewerPrefs?.crowdPrompts?.enabled)return {safe:false,reason:"Turn off the active Crowd Prompt first."};
      }else if(localStorage.getItem(STATE_BACKUP_KEY)!==null||localStorage.getItem(STATE_INVALID_KEY)!==null){
        return {safe:false,reason:"Saved show unavailable; verify recovery before refreshing."};
      }
      if(hasOperatorOwnership()&&(persistence.save==="failed"||persistence.conflict))return {safe:false,reason:"Resolve the saved-state warning before refreshing."};
      if(ownerMediaTransactions.size||pendingCommands.size)return {safe:false,reason:"Wait for pending media or remote commands."};
      if(refreshGuard){const reason=refreshGuard();if(reason)return {safe:false,reason:String(reason)};}
      return {safe:true,reason:"Off air; refresh manually when ready."};
    }catch(_){return {safe:false,reason:"Show or local operation status unknown; verify before refreshing."};}
  }
  function setRefreshGuard(guard){refreshGuard=typeof guard==="function"?guard:null;updateRefreshSafety();}
  function updateRefreshSafety(){
    if(!siteUpdatePrompt||siteUpdatePrompt.hidden)return;
    const s=getRefreshSafety(),button=siteUpdatePrompt.querySelector('[data-action="refresh"]'),note=siteUpdatePrompt.querySelector('[data-role="safety"]');
    if(button){button.disabled=!s.safe;button.title=s.reason;}
    if(note&&note.textContent!==s.reason)note.textContent=s.reason;
  }
  function writeTabDiagnostic(){
    if(diagnosticSuspended)return;
    try{
      const info={id:tabId,role:tabRole,at:now(),visible:!document.hidden,runtimeProtocol,
        loadedSource:getLoadedReleaseSource(),observedVersion:siteVersionBaseline,latestVersion:siteVersionLatest,
        detail:null,clockWarning:!!getClockStatus().issue};
      try{info.detail=diagnosticProvider?diagnosticProvider():null;}catch(_){info.providerError=true;}
      const raw=JSON.stringify(info);if(raw.length<=4096)localStorage.setItem(TAB_DIAGNOSTIC_PREFIX+tabId,raw);
    }catch(_){}
  }
  function setTabDiagnosticProvider(provider){diagnosticProvider=typeof provider==="function"?provider:null;writeTabDiagnostic();}
  function getTabDiagnostics(){
    const result={available:true,partial:false,stale:0,tabs:[]};
    try{
      const stamp=now(),loaded=getLoadedReleaseSource(),count=localStorage.length;
      if(getClockStatus().issue)result.partial=true;
      if(count>4096)result.partial=true;
      for(let i=0;i<Math.min(count,4096);i++){
        const key=localStorage.key(i);if(!key?.startsWith(TAB_DIAGNOSTIC_PREFIX))continue;
        try{
          const raw=localStorage.getItem(key);if(!raw||raw.length>4096){result.partial=true;continue;}
          const r=JSON.parse(raw);
          if(!r||typeof r.id!=="string"||r.id.length>160||key!==TAB_DIAGNOSTIC_PREFIX+r.id||!["operator","viewer","soundboard","landing"].includes(r.role)||!Number.isFinite(r.at)){result.partial=true;continue;}
          const age=stamp-r.at;if(age>TAB_DIAGNOSTIC_TTL||age< -2000){result.stale++;continue;}
          if(result.tabs.length>=TAB_DIAGNOSTIC_LIMIT){result.partial=true;continue;}
          const other=/^[a-f0-9]{40}$/.test(r.loadedSource||"")?r.loadedSource:"";
          let versionState="unknown";
          if(typeof r.runtimeProtocol==="string"&&r.runtimeProtocol!==runtimeProtocol)versionState="different";
          else if(loaded&&other)versionState=loaded===other?"same":"different";
          else if(siteVersionBaseline&&typeof r.observedVersion==="string"&&r.observedVersion&&r.observedVersion!==siteVersionBaseline)versionState="marker-diff";
          result.tabs.push({...r,loadedSource:other,age:Math.max(0,age),versionState});
        }catch(_){result.partial=true;}
      }
    }catch(_){result.available=false;result.partial=true;}
    result.tabs.sort((a,b)=>a.role.localeCompare(b.role)||a.id.localeCompare(b.id));return result;
  }
  function initTabDiagnostics(){
    writeTabDiagnostic();
    setInterval(()=>{writeTabDiagnostic();updateRefreshSafety();},1000);
    window.addEventListener("pagehide",()=>{diagnosticSuspended=true;try{localStorage.removeItem(TAB_DIAGNOSTIC_PREFIX+tabId);}catch(_){}});
    window.addEventListener("pageshow",()=>{diagnosticSuspended=false;writeTabDiagnostic();updateRefreshSafety();});
    window.addEventListener("omjn:site-version",()=>{writeTabDiagnostic();updateRefreshSafety();});
    document.addEventListener("visibilitychange",writeTabDiagnostic);
  }

  function readDismissedSiteUpdateVersion(){
    try{
      return String(localStorage.getItem(SITE_UPDATE_DISMISS_KEY) || "").trim();
    }catch(_){
      return "";
    }
  }

  function canCheckForSiteUpdate(){
    return typeof window !== "undefined"
      && typeof document !== "undefined"
      && typeof fetch === "function"
      && /^https?:$/i.test(String(location.protocol || ""));
  }

  function getSiteVersionProbeUrl(){
    const url = new URL(SITE_VERSION_URL, location.href);
    url.searchParams.set("_omjnv", Date.now().toString(36));
    return url.href;
  }

  function syncSiteVersionAttributes(){
    try{
      const root = document?.documentElement;
      if(!root) return;
      if(siteVersionBaseline) root.setAttribute("data-omjn-site-version", siteVersionBaseline);
      else root.removeAttribute("data-omjn-site-version");
      const latest = siteVersionLatest || siteVersionBaseline;
      if(latest) root.setAttribute("data-omjn-site-version-latest", latest);
      else root.removeAttribute("data-omjn-site-version-latest");
    }catch(_){}
  }

  function getSiteUpdateStatus(){
    const dismissedVersion = readDismissedSiteUpdateVersion();
    const currentVersion = siteVersionBaseline || "";
    const latestVersion = siteVersionLatest || siteVersionBaseline || "";
    const updateAvailable = loadedSourceMismatch() || !!(currentVersion && latestVersion && latestVersion !== currentVersion);
    const promptVisible = !!(siteUpdatePrompt && siteUpdatePrompt.isConnected && !siteUpdatePrompt.hidden && siteUpdatePrompt.classList.contains("isVisible"));
    return {
      currentVersion,
      latestVersion,
      loadedSource:getLoadedReleaseSource(),
      loadedSourceMismatch:loadedSourceMismatch(),
      dismissedVersion,
      updateAvailable,
      promptVisible,
      appScope: APP_SCOPE,
      canCheck: canCheckForSiteUpdate(),
      protocol: String(location.protocol || ""),
      lastCheckedAt: siteVersionLastCheckedAt || 0,
      lastError: siteVersionLastError || "",
      lastReason: siteVersionLastReason || ""
    };
  }

  function dispatchSiteVersionEvent(updateAvailable){
    if(typeof window === "undefined" || typeof window.dispatchEvent !== "function" || typeof CustomEvent === "undefined") return;
    try{
      const status = getSiteUpdateStatus();
      window.dispatchEvent(new CustomEvent("omjn:site-version", {
        detail: {
          ...status,
          updateAvailable: (updateAvailable === undefined) ? !!status.updateAvailable : !!updateAvailable
        }
      }));
    }catch(_){}
  }

  async function fetchSiteVersion(){
    const res = await fetch(getSiteVersionProbeUrl(), {
      cache: "no-store",
      credentials: "same-origin"
    });
    if(!res.ok) throw new Error(`site-version ${res.status}`);
    const data = await res.json();
    return String(data?.version || data?.updatedAt || "").trim();
  }

  function ensureSiteUpdatePrompt(){
    if(siteUpdatePrompt && siteUpdatePrompt.isConnected) return siteUpdatePrompt;
    const prompt = document.createElement("aside");
    prompt.className = "omjnRefreshPrompt";
    prompt.hidden = true;
    prompt.setAttribute("role", "status");
    prompt.setAttribute("aria-live", "polite");
    prompt.innerHTML = [
      '<div class="omjnRefreshPromptBody">',
      '  <div class="omjnRefreshPromptTitle" data-role="title">Refresh available</div>',
      '  <div class="omjnRefreshPromptText" data-role="text">A newer version of this page is ready.</div>',
      '  <div class="small" data-role="safety"></div>',
      '  <div class="omjnRefreshPromptActions">',
      '    <button class="btn primary tiny" type="button" data-action="refresh">Refresh</button>',
      '    <button class="btn tiny" type="button" data-action="dismiss">Dismiss</button>',
      '  </div>',
      '</div>'
    ].join("");
    prompt.addEventListener("click", (e) => {
      const action = e.target?.closest?.("[data-action]")?.getAttribute("data-action");
      if(action === "refresh"){
        if(!getRefreshSafety().safe){updateRefreshSafety();return;}
        location.reload();
        return;
      }
      if(action === "dismiss"){
        dismissSiteUpdatePrompt(prompt.dataset.dismissVersion || "");
      }
    });
    // Operator uses a reserved, non-operational refresh dock. Viewer and
    // Soundboard retain their existing refresh placement.
    (document.getElementById("operatorRefreshDock") || document.body || document.documentElement).appendChild(prompt);
    siteUpdatePrompt = prompt;
    return prompt;
  }

  function setSiteUpdatePromptCopy(options = {}){
    const prompt = ensureSiteUpdatePrompt();
    const titleEl = prompt.querySelector('[data-role="title"]');
    const textEl = prompt.querySelector('[data-role="text"]');
    const mode = (options.mode === "request") ? "request" : "update";
    const sourceLabel = String(options.sourceLabel || "").trim();
    const title = (mode === "request")
      ? "Refresh suggested"
      : "Refresh available";
    const text = (mode === "request")
      ? (sourceLabel
          ? `${sourceLabel} asked this page to refresh when safe.`
          : "Another OMJN tab asked this page to refresh when safe.")
      : "A newer version of this page is ready.";
    prompt.dataset.mode = mode;
    if(titleEl) titleEl.textContent = title;
    if(textEl) textEl.textContent = text;
  }

  function hideSiteUpdatePrompt(){
    const prompt = ensureSiteUpdatePrompt();
    prompt.classList.remove("isVisible");
    prompt.hidden = true;
    prompt.dataset.mode = "";
    prompt.dataset.dismissVersion = "";
    dispatchSiteVersionEvent();
  }

  function dismissSiteUpdatePrompt(version){
    try{
      if(version) localStorage.setItem(SITE_UPDATE_DISMISS_KEY, version);
    }catch(_){}
    hideSiteUpdatePrompt();
  }

  function showSiteUpdatePrompt(version, options = {}){
    siteUpdateVersion = String(version || "").trim();
    const mode = (options.mode === "request") ? "request" : "update";
    const dismissed = readDismissedSiteUpdateVersion();
    const dismissVersion = (mode === "update") ? siteUpdateVersion : String(options.dismissVersion || "").trim();
    if(mode === "update" && !options.ignoreDismissal && siteUpdateVersion && dismissed === siteUpdateVersion){
      dispatchSiteVersionEvent(true);
      return;
    }
    const prompt = ensureSiteUpdatePrompt();
    setSiteUpdatePromptCopy({
      mode,
      sourceLabel: options.sourceLabel || ""
    });
    prompt.dataset.dismissVersion = dismissVersion;
    prompt.hidden = false;
    prompt.classList.add("isVisible");
    updateRefreshSafety();
    dispatchSiteVersionEvent(mode === "update");
  }

  async function checkForSiteUpdate(options = {}){
    siteVersionLastReason = String(options.reason || "poll").trim() || "poll";
    if(!canCheckForSiteUpdate() || siteVersionCheckBusy) return getSiteUpdateStatus();
    siteVersionCheckBusy = true;
    try{
      const version = await fetchSiteVersion();
      siteVersionLastCheckedAt = now();
      siteVersionLastError = "";
      if(!version) return;
      siteVersionLatest = version;
      if(!siteVersionBaseline){
        siteVersionBaseline = version;
        syncSiteVersionAttributes();
        if(loadedSourceMismatch())showSiteUpdatePrompt(version,{mode:"update"});
        else {dispatchSiteVersionEvent(false);hideSiteUpdatePrompt();}
        return getSiteUpdateStatus();
      }
      syncSiteVersionAttributes();
      if(version !== siteVersionBaseline || loadedSourceMismatch()){
        dispatchSiteVersionEvent(true);
        showSiteUpdatePrompt(version, { mode: "update" });
      }else{
        dispatchSiteVersionEvent(false);
        hideSiteUpdatePrompt();
      }
      return getSiteUpdateStatus();
    }catch(err){
      siteVersionLastCheckedAt = now();
      siteVersionLastError = String(err?.message || err || "Site version check failed.");
      dispatchSiteVersionEvent();
      // Ignore transient network/cache errors and try again on the next poll.
      return getSiteUpdateStatus();
    }finally{
      siteVersionCheckBusy = false;
    }
  }

  function resetSiteUpdateDismissal(){
    try{
      localStorage.removeItem(SITE_UPDATE_DISMISS_KEY);
    }catch(_){}
    const status = getSiteUpdateStatus();
    if(status.updateAvailable){
      showSiteUpdatePrompt(status.latestVersion, { mode: "update", ignoreDismissal: true });
    }else{
      dispatchSiteVersionEvent();
    }
    return getSiteUpdateStatus();
  }

  async function promptOpenTabsToRefresh(options = {}){
    const sourceLabel = String(options.sourceLabel || "").trim();
    const status = await checkForSiteUpdate({ reason: "prompt-request" });
    const nextStatus = status || getSiteUpdateStatus();
    if(nextStatus.updateAvailable){
      showSiteUpdatePrompt(nextStatus.latestVersion, { mode: "update", ignoreDismissal: true });
    }else{
      showSiteUpdatePrompt(nextStatus.latestVersion || nextStatus.currentVersion || "", {
        mode: "request",
        sourceLabel,
        ignoreDismissal: true
      });
    }
    if(options.broadcast !== false){
      sendCommand(SITE_UPDATE_COMMAND_PROMPT, {
        sourceLabel
      });
    }
    return getSiteUpdateStatus();
  }

  async function handleInternalSiteUpdateCommand(message){
    const cmd = String(message?.cmd || "");
    if(cmd === SITE_UPDATE_COMMAND_CHECK){
      await checkForSiteUpdate({ reason: "remote-check" });
      return true;
    }
    if(cmd === SITE_UPDATE_COMMAND_PROMPT){
      const sourceLabel = String(message?.payload?.sourceLabel || "").trim();
      const status = await checkForSiteUpdate({ reason: "remote-prompt" });
      const nextStatus = status || getSiteUpdateStatus();
      if(nextStatus.updateAvailable){
        showSiteUpdatePrompt(nextStatus.latestVersion, { mode: "update", ignoreDismissal: true });
      }else{
        showSiteUpdatePrompt(nextStatus.latestVersion || nextStatus.currentVersion || "", {
          mode: "request",
          sourceLabel,
          ignoreDismissal: true
        });
      }
      return true;
    }
    return false;
  }

  function scheduleSiteUpdateCheck(delay){
    clearTimeout(siteVersionPollTimer);
    siteVersionPollTimer = setTimeout(async () => {
      await checkForSiteUpdate({ reason: "poll" });
      scheduleSiteUpdateCheck(SITE_UPDATE_POLL_MS);
    }, Math.max(1000, Number(delay) || SITE_UPDATE_POLL_MS));
  }

  function initSiteUpdatePrompt(){
    if(!canCheckForSiteUpdate()) return;
    checkForSiteUpdate({ reason: "init" });
    scheduleSiteUpdateCheck(SITE_UPDATE_POLL_MS);
    document.addEventListener("visibilitychange", () => {
      if(!document.hidden) checkForSiteUpdate({ reason: "visibility" });
    });
    window.addEventListener("pageshow", () => {
      checkForSiteUpdate({ reason: "pageshow" });
    });
  }


  // ---- House Band ----
  // Default instrument list (intentionally excludes fiddle/violin and horns).
  // UI should offer a "Custom" option that uses member.customInstrument.
  const HOUSE_BAND_INSTRUMENTS = [
    { id:"guitar",      label:"Guitar" },
    { id:"acoustic",    label:"Acoustic Guitar" },
    { id:"electric",    label:"Electric Guitar" },
    { id:"bass",        label:"Bass" },
    { id:"drums",       label:"Drums" },
    { id:"keys",        label:"Keys" },
    { id:"piano",       label:"Piano" },
    { id:"vocals",      label:"Vocals" },
    { id:"percussion",  label:"Percussion" },
    { id:"harmonica",   label:"Harmonica" },
    { id:"mandolin",    label:"Mandolin" },
    { id:"banjo",       label:"Banjo" },
    { id:"ukulele",     label:"Ukulele" },
    { id:"other",       label:"Other" },
    { id:"custom",      label:"Custom" },
  ];

  // Fixed/predetermined categories for House Band rotation + viewer display.
  // Each category is its own queue; "Rotate" moves a member to the end of *their* category.
  const HOUSE_BAND_CATEGORIES = [
    { key:"drums",      label:"Drums" },
    { key:"vocals",     label:"Vocals" },
    { key:"keys",       label:"Keys" },
    { key:"guitar",     label:"Guitar" },
    { key:"bass",       label:"Bass" },
    { key:"percussion", label:"Percussion" },
    { key:"other",      label:"Other" },
  ];

  const now = () => Date.now();

  // Wall-clock anchors remain canonical across tabs and ordinary reloads.
  // The monotonic clock is only a local diagnostic, never persisted.
  const CLOCK_DRIFT_LIMIT=2000, CLOCK_GAP_LIMIT=5000;
  let clockSample=null, clockIssue=null, clockSequence=0, clockGap=null;
  function sampleClock(reason="tick"){
    const next={wall:now(),mono:performance.now()};
    const previous=clockSample;clockSample=next;
    if(!previous)return getClockStatus();
    const wall=next.wall-previous.wall,mono=next.mono-previous.mono,drift=wall-mono;
    if(!Number.isFinite(wall)||!Number.isFinite(mono))return getClockStatus();
    if(mono<0||Math.abs(drift)>CLOCK_DRIFT_LIMIT){
      clockIssue={id:++clockSequence,at:next.wall,reason,wallDelta:wall,monotonicDelta:mono,driftMs:drift};
      reconcileState();writeTabDiagnostic();updateRefreshSafety();
      window.dispatchEvent(new CustomEvent("omjn:clock-discontinuity",{detail:{...clockIssue}}));
    }else if(Math.max(wall,mono)>CLOCK_GAP_LIMIT){
      clockGap={at:next.wall,reason,elapsedMs:Math.max(wall,mono)};
      reconcileState();writeTabDiagnostic();updateRefreshSafety();
      window.dispatchEvent(new CustomEvent("omjn:clock-gap",{detail:{...clockGap}}));
    }
    return getClockStatus();
  }
  function getClockStatus(){return {issue:clockIssue?{...clockIssue}:null,gap:clockGap?{...clockGap}:null};}
  function acknowledgeClockIssue(){clockIssue=null;return getClockStatus();}
  function initClockMonitoring(){
    sampleClock("init");
    setInterval(()=>sampleClock(),1000);
    const wake=reason=>{sampleClock(reason);reconcileState();writeTabDiagnostic();updateRefreshSafety();};
    window.addEventListener("focus",()=>wake("focus"));
    window.addEventListener("pageshow",()=>wake("pageshow"));
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)wake("visible");});
  }
  function timerAnchor(s){
    if(!s?.timer?.running||!s.currentSlotId||!Number.isFinite(s.timer.startedAt))return null;
    return JSON.stringify([s.stateLineage||null,s.currentSlotId,s.timer.startedAt,s.timer.elapsedMs||0]);
  }
  function captureHistorySnapshot(s,at=now()){
    const snapshot=JSON.parse(JSON.stringify(s));
    if(timerAnchor(snapshot))snapshot.historyTimerCapturedAt=at;
    return JSON.stringify(snapshot);
  }
  function prepareHistoryTimer(next,current){
    const captured=next.historyTimerCapturedAt;delete next.historyTimerCapturedAt;
    if(!next.timer?.running)return next;
    const anchor=timerAnchor(next);
    if(anchor&&anchor===timerAnchor(current))return next;
    // Returning to an earlier running segment must not charge the time
    // spent away from it. Legacy entries use their last saved timestamp.
    const started=next.timer.startedAt,at=Number.isFinite(captured)?captured:next.lastSavedAt;
    if(!Number.isFinite(started)||!Number.isFinite(at)||at<started)throw Error("Historical running timer has no reliable capture time.");
    next.timer.elapsedMs=Math.max(0,Number(next.timer.elapsedMs||0)+at-started);
    next.timer.running=false;next.timer.startedAt=null;next.timer.pausedAt=now();next.phase="PAUSED";
    return next;
  }

  function uid(prefix="id"){
    return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
  }

  function defaultState(){
    return {
      version: 1,
      // Updated automatically on every publish()
      lastSavedAt: null,
      showTitle: "Open Mic & Jam Night",
      phase: "SPLASH", // SPLASH | LIVE | PAUSED
operatorPrefs: { startGuard:true, endGuard:true, hotkeysEnabled:true, editCollapsed:false, quickAddStickyType:false, quickAddLastTypeId:"", armedNextSlotId:null },
      transitionForecast: {
        defaultBufferSec: 300,
        manualAdjustSec: 0,
        autoLearn: true,
        observedSamplesSec: [],
        pendingStartedAt: null,
        pendingFromSlotId: null,
      },
        splash: { showNextTwo: true },
      viewerPrefs: {
        warnAtSec: 120,
        finalAtSec: 30,
        showOvertime: true,
        showProgressBar: true,
        showTimer: true,
        showHouseBandFooter:true,
        hbFooterFormat:"categoryFirst",
        houseBandDisplayMode:"fullRosterByCategory",
        uiScale: 1.0, // manual font scale multiplier (Operator slider)
        nameScale: 2.10, // performer names multiplier (default ~2.1×)
        hbLineupScale: 1.00, // house band lineup text multiplier
        hbRosterTransitionSec: 1.10, // roster ticker slide duration
        upcomingScale: 1.00, // splash/live upcoming cards multiplier
        framePaddingPx: 48, // viewer edge padding (helps avoid browser zoom hacks on projectors)
        mediaPaneScale: 1.00, // right-side media pane width multiplier

        // Mic-based audio visualizer (Viewer)
        visualizerEnabled: false,
        visualizerSensitivity: 1.0,
        // eq (spectrum) or volume (level)
        visualizerMode: "eq",
        // mirror (center-out) or ltr (left-to-right)
        visualizerDirection: "mirror",

        sponsorBug: {
          enabled: false,
          showLiveOnly: true,
          sourceType: "url", // upload | url
          uploadAssetId: null,
          url: "./assets/InSeitz Media Logo.png",
          position: "TR", // TL | TR | BL | BR
          scale: 1.0,
          maxSizePct: 18,
          opacity: 1.0,
          safeMargin: 16,
        },

        // Full-screen Crowd Prompts slides (House Rules + hype prompts)
        crowdPrompts: {
          enabled: false,
          activePresetId: "house_rules",
          presets: [
            {
              id: "house_rules",
              name: "House Rules",
              title: "HOUSE RULES",
              lines: [
                "Be respectful — cheer for everyone.",
                "Keep it moving — set up fast.",
                "No hate speech or harassment.",
                "Tip your host & bartenders."
              ],
              footer: "Thanks for being here!",
              autoHideSeconds: 0
            },
            {
              id: "cheer",
              name: "Cheer",
              title: "CHEER!",
              lines: ["Make some noise for the next performer!"],
              footer: "",
              autoHideSeconds: 5
            },
            {
              id: "applause",
              name: "Applause",
              title: "APPLAUSE",
              lines: ["Give it up!"],
              footer: "",
              autoHideSeconds: 4
            },
            {
              id: "noise",
              name: "Make Some Noise",
              title: "MAKE SOME NOISE",
              lines: [],
              footer: "",
              autoHideSeconds: 4
            },
            {
              id: "custom",
              name: "Custom",
              title: "CUSTOM PROMPT",
              lines: [""],
              footer: "",
              autoHideSeconds: 0
            }
          ]
        },
      },
      settings: {
        theme: {
          vars: { bg:"#0b172e", panel:"#0f2140", panel2:"#132a52", text:"#e7eefb", muted:"#a5b4d6", accent:"#00c2ff" },
          viewerCard: { hex:"#000000", opacity:0.90 }
        },
        viewerCues: {
          warnHex:"#00c2ff", warnAlpha:0.12, warnDurSec:3.2,
          finalHex:"#2dd4bf", finalAlpha:0.18, finalDurSec:1.4,
          overtimeHex:"#ff0000", overtimeAlpha:0.85
        }
      },
      slotTypes: [
        { id:"musician", label:"Musician", defaultMinutes:15, isJamMode:false, color:"#00c2ff", enabled:true },
        { id:"comedian", label:"Comedian", defaultMinutes:10, isJamMode:false, color:"#2dd4bf", enabled:true },
        { id:"comedian5", label:"Comedian", defaultMinutes:5, isJamMode:false, color:"#2dd4bf", enabled:true },
        { id:"jamaoke", label:"Jamaoke", defaultMinutes:10, isJamMode:false, color:"#f97316", enabled:true },
        { id:"poetry", label:"Poetry", defaultMinutes:10, isJamMode:false, color:"#fbbf24", enabled:true },
        { id:"custom", label:"Custom", defaultMinutes:15, isJamMode:false, color:"#a3a3a3", enabled:true },
        { id:"ad_graphic", label:"Ad (Graphic)", defaultMinutes:0, isJamMode:false, color:"#ef4444", enabled:false, special:true },
        { id:"ad_video", label:"Ad (Video)", defaultMinutes:0, isJamMode:false, color:"#ef4444", enabled:false, special:true },
        { id:"allstarjam", label:"All Star Jam", defaultMinutes:0, isJamMode:false, color:"#f59e0b", enabled:false, special:true },
        { id:"houseband", label:"House Band", defaultMinutes:15, isJamMode:false, color:"#22c55e", enabled:false, special:true },
        { id:"intermission", label:"Intermission", defaultMinutes:10, isJamMode:false, color:"#a855f7", enabled:false, special:true },
      ],
      // House Band: independent per-instrument queues.
      // Viewer roster follows this category order and each category's queue order.
      houseBandQueues: {
        drums: [],
        vocals: [],
        keys: [],
        guitar: [],
        bass: [],
        percussion: [],
        other: [],
      },
      queue: [],
      currentSlotId: null,
      timer: { running:false, startedAt:null, pausedAt:null, elapsedMs:0, baseDurationMs:null },
      assetsIndex: {} // assetId -> { mime, w, h, bytes, createdAt }
    };
  }

  // Keep the v1 primary key and existing field migrations compatible with saved shows.
  const STATE_BACKUP_KEY = scopedKey("showState.lastGood.v1");
  const STATE_INVALID_KEY = scopedKey("showState.invalid.v1");
  const STATE_BACKUP_MAX_CHARS = 256 * 1024;
  const persistence = { load:"initial", save:"idle", backup:"idle", invalidPreserved:false, conflict:false };
  let invalidPrimaryRaw = null;
  // Cache only a validated primary string, never a default or recovered copy.
  let lastValidatedPrimaryRaw;
  let expectedPrimaryRaw;
  let baselineOwnerSession = null;
  let committedRevision = 0;
  let committedLineage = null;
  let saveAttemptCount = 0;
  function getCommittedRevision(){ return committedRevision; }
  // A lightweight identity for pairing history with the exact primary bytes.
  // This is an accidental-mismatch detector, not a cryptographic signature.
  function getCommittedStateIdentity(){
    if(typeof expectedPrimaryRaw !== "string") return null;
    let h = 2166136261;
    for(let i=0;i<expectedPrimaryRaw.length;i++){
      h = Math.imul(h ^ expectedPrimaryRaw.charCodeAt(i), 16777619);
    }
    return committedRevision + ":" + expectedPrimaryRaw.length + ":" + (h >>> 0).toString(16);
  }

  function getPersistenceStatus(){
    return { ...persistence };
  }

  function isRecord(value){
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function assertSnapshotShape(s, requireQueue=false){
    if(!isRecord(s)) throw new Error("Show state must be a JSON object.");
    if(s.version != null && s.version !== 1 && s.version !== "1"){
      const error = new Error("Unsupported show state version.");
      error.code = "UNSUPPORTED_STATE_VERSION";
      throw error;
    }
    if((requireQueue || s.queue !== undefined) && !Array.isArray(s.queue)){
      throw new Error("Show state queue must be an array.");
    }
    if(Array.isArray(s.queue) && s.queue.some(slot => !isRecord(slot))){
      throw new Error("Show state contains an invalid queue entry.");
    }
    if(s.phase != null && !["SPLASH","LIVE","PAUSED"].includes(s.phase)){
      throw new Error("Invalid show phase.");
    }
    for(const key of ["operatorPrefs","viewerPrefs","timer","settings","assetsIndex","transitionForecast","splash"]){
      if(s[key] != null && !isRecord(s[key])) throw new Error("Invalid show state field: " + key);
    }
    // Reject nested scalar/array containers that legacy migration would treat
    // as mutable objects. Missing containers remain supported for old v1 saves.
    const nestedRecords = [
      s.viewerPrefs?.sponsorBug, s.viewerPrefs?.crowdPrompts,
      s.settings?.theme, s.settings?.theme?.vars, s.settings?.theme?.viewerCard,
      s.settings?.viewerCues, s.houseBandQueues
    ];
    if(nestedRecords.some(value => value != null && !isRecord(value))){
      throw new Error("Invalid nested show state field.");
    }
    if(s.slotTypes != null && (!Array.isArray(s.slotTypes) || s.slotTypes.some(type => !isRecord(type)))){
      throw new Error("Invalid show slot types.");
    }
  }

  function normalizeStateSnapshot(s){
    assertSnapshotShape(s);
    const d = defaultState();
    try{ delete s.profiles; }catch(_){ }

      if(!s.version) s.version = 1;
      if(s.lastSavedAt === undefined) s.lastSavedAt = null;
if(!s.operatorPrefs) s.operatorPrefs = { startGuard:true, endGuard:true, hotkeysEnabled:true, editCollapsed:false, quickAddStickyType:false, quickAddLastTypeId:"", armedNextSlotId:null };
      if(s.operatorPrefs.editCollapsed === undefined) s.operatorPrefs.editCollapsed = false;
      if(s.operatorPrefs.quickAddStickyType === undefined) s.operatorPrefs.quickAddStickyType = false;
      if(s.operatorPrefs.quickAddLastTypeId === undefined) s.operatorPrefs.quickAddLastTypeId = "";
      if(s.operatorPrefs.armedNextSlotId === undefined) s.operatorPrefs.armedNextSlotId = null;
      if(!s.transitionForecast) s.transitionForecast = JSON.parse(JSON.stringify(d.transitionForecast));
      if(!Number.isFinite(Number(s.transitionForecast.defaultBufferSec))) s.transitionForecast.defaultBufferSec = d.transitionForecast.defaultBufferSec;
      if(!Number.isFinite(Number(s.transitionForecast.manualAdjustSec))) s.transitionForecast.manualAdjustSec = d.transitionForecast.manualAdjustSec;
      s.transitionForecast.defaultBufferSec = Math.max(0, Math.min(900, Math.round(Number(s.transitionForecast.defaultBufferSec))));
      s.transitionForecast.manualAdjustSec = Math.max(-300, Math.min(300, Math.round(Number(s.transitionForecast.manualAdjustSec))));
      if(s.transitionForecast.autoLearn === undefined) s.transitionForecast.autoLearn = true;
      if(!Array.isArray(s.transitionForecast.observedSamplesSec)) s.transitionForecast.observedSamplesSec = [];
      s.transitionForecast.observedSamplesSec = s.transitionForecast.observedSamplesSec
        .map(v => Math.round(Number(v)))
        .filter(v => Number.isFinite(v) && v >= 0 && v <= 1200)
        .slice(-8);
      if(!Number.isFinite(Number(s.transitionForecast.pendingStartedAt))) s.transitionForecast.pendingStartedAt = null;
      if(s.transitionForecast.pendingFromSlotId === undefined) s.transitionForecast.pendingFromSlotId = null;

      if (!s.splash) s.splash = { showNextTwo: true };
      if(s.splash.showNextTwo === undefined) s.splash.showNextTwo = true;
      try{ delete s.splash.backgroundAssetPath; }catch(_){ s.splash.backgroundAssetPath = undefined; }
      if(!s.viewerPrefs) s.viewerPrefs = d.viewerPrefs;
      if(s.viewerPrefs.visualizerEnabled === undefined) s.viewerPrefs.visualizerEnabled = false;
      if(s.viewerPrefs.showTimer === undefined) s.viewerPrefs.showTimer = true;
      if(s.viewerPrefs.visualizerSensitivity === undefined) s.viewerPrefs.visualizerSensitivity = 1.0;
      if(s.viewerPrefs.visualizerMode === undefined) s.viewerPrefs.visualizerMode = "eq";
      if(s.viewerPrefs.visualizerDirection === undefined) s.viewerPrefs.visualizerDirection = "mirror";
      if(s.viewerPrefs.houseBandDisplayMode === undefined) s.viewerPrefs.houseBandDisplayMode = "fullRosterByCategory";
      if(s.viewerPrefs.uiScale === undefined) s.viewerPrefs.uiScale = 1.0;
      if(s.viewerPrefs.nameScale === undefined) s.viewerPrefs.nameScale = 2.10;
      if(s.viewerPrefs.hbLineupScale === undefined) s.viewerPrefs.hbLineupScale = 1.00;
      if(s.viewerPrefs.hbRosterTransitionSec === undefined) s.viewerPrefs.hbRosterTransitionSec = 1.10;
      if(s.viewerPrefs.upcomingScale === undefined) s.viewerPrefs.upcomingScale = 1.00;
      if(s.viewerPrefs.framePaddingPx === undefined) s.viewerPrefs.framePaddingPx = 48;
      if(s.viewerPrefs.mediaPaneScale === undefined) s.viewerPrefs.mediaPaneScale = 1.00;

      // Transition (Splash -> Live)
      // Video stinger support removed; defaults target the CSS stinger.
      if(s.viewerPrefs.transitionEnabled === undefined) s.viewerPrefs.transitionEnabled = true;
      if(s.viewerPrefs.transitionStyle === undefined) s.viewerPrefs.transitionStyle = "flashZoom"; // flashZoom | off
      // Legacy: video-based stinger removed; treat old value as flashZoom
      if(String(s.viewerPrefs.transitionStyle).toLowerCase() == "video") s.viewerPrefs.transitionStyle = "flashZoom";
      if(s.viewerPrefs.transitionDurSec === undefined) s.viewerPrefs.transitionDurSec = 0.65; // used for flashZoom
      if(s.viewerPrefs.transitionCutSec === undefined) s.viewerPrefs.transitionCutSec = 0.22;
      // If cut time is an old long stinger value, normalize to a sensible CSS stinger cut.
      {
        const cs = Number(s.viewerPrefs.transitionCutSec);
        if(!Number.isFinite(cs) || cs > 1.5) s.viewerPrefs.transitionCutSec = 0.22;
      }

      if(!s.viewerPrefs.sponsorBug) s.viewerPrefs.sponsorBug = d.viewerPrefs.sponsorBug;
      else {
        const b = s.viewerPrefs.sponsorBug;
        const bd = d.viewerPrefs.sponsorBug;
        for(const k of Object.keys(bd)){
          if(b[k] === undefined) b[k] = bd[k];
        }
      }
      if(s.viewerPrefs.sponsorBug){
        const b = s.viewerPrefs.sponsorBug;
        if(b.sourceType === undefined) b.sourceType = "url";
        if(!String(b.url || "").trim()) b.url = "./assets/InSeitz Media Logo.png";
      }
      // Crowd Prompts migration
      if(!s.viewerPrefs.crowdPrompts) s.viewerPrefs.crowdPrompts = d.viewerPrefs.crowdPrompts;
      else {
        const c = s.viewerPrefs.crowdPrompts;
        const cd = d.viewerPrefs.crowdPrompts;
        for(const k of Object.keys(cd)){
          if(c[k] === undefined) c[k] = cd[k];
        }
        if(!Array.isArray(c.presets) || !c.presets.length) c.presets = cd.presets;
        // Ensure preset shapes (merge defaults by id)
        const byId = new Map((cd.presets || []).map(p => [p.id, p]));
        c.presets = (c.presets || []).map(p => Object.assign({}, byId.get(p.id) || {}, p || {}));
        if(!c.activePresetId || !c.presets.some(p => p.id === c.activePresetId)){
          c.activePresetId = (c.presets[0] && c.presets[0].id) ? c.presets[0].id : cd.activePresetId;
        }
      }
      // Timer migration: normalize shape
      if(!s.timer) s.timer = { running:false, startedAt:null, pausedAt:null, elapsedMs:0, baseDurationMs:null };
      if(typeof s.timer.elapsedMs !== "number") s.timer.elapsedMs = 0;
      if(s.timer.startedAt === 0) s.timer.startedAt = null;
      if(s.timer.pausedAt === 0) s.timer.pausedAt = null;
      if(s.timer.baseDurationMs === 0) s.timer.baseDurationMs = null;

      if(!s.settings) s.settings = d.settings;

      if(!s.assetsIndex) s.assetsIndex = {};
      if(!Array.isArray(s.queue)) s.queue = [];
      if(!s.timer) s.timer = { running:false, startedAt:0, pausedAt:0, accumulatedPauseMs:0, baseDurationMs:0 };
      if(!s.phase) s.phase = "SPLASH";
      if(s.currentSlotId === undefined) s.currentSlotId = null;
if(!s.history) s.history = { undo:[], redo:[] };

      // House Band migration (Step 4)
      // New schema: houseBandQueues (fixed categories, each with its own queue).
      // Migrate from any legacy schema by collecting known lists and distributing into categories.
      if(!s.houseBandQueues || typeof s.houseBandQueues !== "object"){
        s.houseBandQueues = {
          drums: [],
          vocals: [],
          keys: [],
          guitar: [],
          bass: [],
          percussion: [],
          other: [],
        };
      }
      for(const cat of HOUSE_BAND_CATEGORIES){
        if(!Array.isArray(s.houseBandQueues[cat.key])) s.houseBandQueues[cat.key] = [];
      }

      // Gather candidates from older versions
      const legacyLists = [];
      if(Array.isArray(s.houseBand)) legacyLists.push(s.houseBand);
      if(Array.isArray(s.houseBandQueue)) legacyLists.push(s.houseBandQueue);
      if(Array.isArray(s.houseBandCooldown)) legacyLists.push(s.houseBandCooldown);
      if(s.houseBandCurrent && typeof s.houseBandCurrent === "object") legacyLists.push([s.houseBandCurrent]);

      const seen = new Set();
      for(const list of legacyLists){
        for(const rawMember of list){
          if(!rawMember || typeof rawMember !== "object") continue;
          normalizeHouseBandMember(rawMember);
          if(!rawMember.id) rawMember.id = uid("hb");
          if(seen.has(rawMember.id)) continue;
          seen.add(rawMember.id);
          const catKey = houseBandCategoryKeyForMember(rawMember);
          if(!Array.isArray(s.houseBandQueues[catKey])) s.houseBandQueues[catKey] = [];
          s.houseBandQueues[catKey].push(rawMember);
        }
      }

      // Normalize members in the new schema
      for(const cat of HOUSE_BAND_CATEGORIES){
        for(const m of s.houseBandQueues[cat.key]) normalizeHouseBandMember(m);
      }

      // Slot types + migration from older templates
      if(!Array.isArray(s.slotTypes) || !s.slotTypes.length){
        s.slotTypes = d.slotTypes;
      }

      const isOldDefaults =
        Array.isArray(s.slotTypes) &&
        s.slotTypes.length >= 5 &&
        s.slotTypes.some(t=>t.id==="standard" && t.label==="Standard") &&
        s.slotTypes.some(t=>t.id==="feature" && t.label==="Feature");

      if(isOldDefaults){
        s.slotTypes = d.slotTypes;
        const map = { standard:"musician", band:"musician", quick:"musician", feature:"comedian", custom:"custom", jam:"musician" };
        for(const slot of s.queue){
          if(map[slot.slotTypeId]) slot.slotTypeId = map[slot.slotTypeId];
          if(!s.slotTypes.find(t=>t.id===slot.slotTypeId)){
            slot.slotTypeId = "musician";
          }
        }
      }

      // Ensure core types exist (custom included)
      for(const core of d.slotTypes){
        if(!s.slotTypes.some(t=>t.id===core.id)){
          s.slotTypes.push({ ...core });
        }
      }

      // Drop legacy Jam type if present
      s.slotTypes = s.slotTypes.filter(t => t.id !== "jam");

      // Normalize ordering so dropdowns match the default order.
      // Prevents newly-added core types (like "poetry") from always appearing at the end
      // when a user already has slotTypes saved in localStorage.
      {
        const coreOrder = (d.slotTypes || []).map(t => t.id);
        const coreSet = new Set(coreOrder);

        const byId = new Map();
        for(const t of (s.slotTypes || [])){
          if(t && t.id) byId.set(t.id, t);
        }

        const ordered = [];
        for(const id of coreOrder){
          const t = byId.get(id);
          if(t){
            ordered.push(t);
            byId.delete(id);
          }
        }

        // Keep any extra (non-core) types in their existing relative order.
        const extras = (s.slotTypes || []).filter(t => t && t.id && !coreSet.has(t.id));
        s.slotTypes = [...ordered, ...extras];
      }

      // Ensure slotType fields exist
      for(const t of s.slotTypes){
        if(t.enabled === undefined) t.enabled = true;
        if(!t.color) t.color = "#00c2ff";
        if(t.defaultMinutes === undefined) t.defaultMinutes = 15;
        if(t.isJamMode === undefined) t.isJamMode = false;
        if(!t.label) t.label = t.id;
      }

      // Normalize queue slots and fix unknown type ids
      for(const slot of s.queue){
        normalizeSlot(slot);
        if(slot.slotTypeId === "jam"){
          slot.slotTypeId = "musician";
          if(slot.jam) delete slot.jam;
        }
        if(!s.slotTypes.find(t=>t.id===slot.slotTypeId)){
          slot.slotTypeId = "musician";
        }
      }
    return s;
  }

  function parseStoredState(raw){
    const parsed = JSON.parse(raw);
    assertSnapshotShape(parsed, true);
    if(parsed.stateLineage !== undefined && (typeof parsed.stateLineage !== "string" || !parsed.stateLineage || parsed.stateLineage.length > 128)){
      throw new Error("Invalid persisted state lineage.");
    }
    if(parsed.stateRevision !== undefined && (!Number.isSafeInteger(parsed.stateRevision) || parsed.stateRevision < 0)){
      throw new Error("Invalid persisted state revision.");
    }
    return normalizeStateSnapshot(parsed);
  }

  // Never replace a quarantined record with another corrupt record. If storage
  // cannot preserve it, retain the primary bytes by refusing to overwrite them.
  function preserveInvalidPrimary(raw){
    try{
      const existing = localStorage.getItem(STATE_INVALID_KEY);
      if(existing !== null && existing !== raw) return false;
      if(existing === null) localStorage.setItem(STATE_INVALID_KEY, raw);
      return localStorage.getItem(STATE_INVALID_KEY) === raw;
    }catch(_){ return false; }
  }

  // Observer reads must not rebase the active writer, even if a developer
  // console, diagnostics or another caller asks for the latest snapshot.
  function observeState(){
    let raw;
    try{
      raw = localStorage.getItem(STORAGE_KEY);
      if(raw === null){
        const legacy = APP_SCOPE === "prod" ? localStorage.getItem(LEGACY_STORAGE_KEY) : null;
        return legacy ? parseStoredState(legacy) : defaultState();
      }
      const snapshot = parseStoredState(raw);
      seedObserverCursor(raw, snapshot);
      return snapshot;
    }catch(error){
      if(typeof raw === "string" && error.code !== "UNSUPPORTED_STATE_VERSION"){
        try{ const backup = localStorage.getItem(STATE_BACKUP_KEY); if(backup) return parseStoredState(backup); }catch(_){}
      }
      return defaultState();
    }
  }

  function loadState(options = {}){
    const session = getOperatorSession();
    if(options.freshOwner !== true || session === null || session === baselineOwnerSession) return observeState();
    baselineOwnerSession = session;
    ownerToken = uid("owner");
    try{ localStorage.setItem(OWNER_TOKEN_KEY,ownerToken); }catch(_){ /* lock still authoritative */ }
    committedRevision = 0;
    committedLineage = null;
    {
      Object.assign(persistence, {load:"initial",save:"idle",backup:"idle",invalidPreserved:false,conflict:false});
      invalidPrimaryRaw = null;
      lastValidatedPrimaryRaw = undefined;
      expectedPrimaryRaw = undefined;
    }
    let raw;
    try{
      raw = localStorage.getItem(STORAGE_KEY);
      expectedPrimaryRaw = raw;
      // Preserve the historical production-only legacy migration.
      if(raw === null && APP_SCOPE === "prod"){
        const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
        if(legacy){
          const migrated = parseStoredState(legacy);
          try{
            localStorage.setItem(STORAGE_KEY, legacy);
            localStorage.removeItem(LEGACY_STORAGE_KEY);
            lastValidatedPrimaryRaw = legacy;
            expectedPrimaryRaw = legacy;
          }catch(_){}
          persistence.load = "ok";
          committedRevision = revisionOf(migrated);
          committedLineage = migrated.stateLineage || null;
          if(expectedPrimaryRaw === legacy) rememberCanonical(legacy,migrated);
          return migrated;
        }
      }
      if(raw === null){
        lastValidatedPrimaryRaw = null;
        if(persistence.load === "initial") persistence.load = "empty";
        return defaultState();
      }
      const state = parseStoredState(raw);
      committedRevision = revisionOf(state);
      committedLineage = state.stateLineage || null;
      rememberCanonical(raw,state);
      lastValidatedPrimaryRaw = raw;
      if(persistence.load === "initial" || persistence.load === "empty") persistence.load = "ok";
      return state;
    }catch(error){
      if(typeof raw === "string"){
        invalidPrimaryRaw = raw;
        persistence.invalidPreserved = preserveInvalidPrimary(raw);
      }
      // The optional mirror may be older than the primary if its last write failed.
      // An unknown future version is not corruption to repair by downgrading.
      if(typeof raw === "string" && error.code !== "UNSUPPORTED_STATE_VERSION"){
        try{
          const backup = localStorage.getItem(STATE_BACKUP_KEY);
          if(backup){
            const recovered = parseStoredState(backup);
            committedRevision = revisionOf(recovered);
            persistence.load = "recovered";
            console.warn("OMJN restored a saved backup; verify the show before continuing.");
            return recovered;
          }
        }catch(_){}
      }
      persistence.load = "invalid";
      console.warn("OMJN could not load saved state; showing defaults. Check persistence status before continuing.", error);
      return defaultState();
    }
  }

  function revisionOf(state){
    const revision = state?.stateRevision;
    return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
  }

  function saveState(state, options = {}){
    saveAttemptCount++;
    let raw;
    let replacingInvalid = false;
    const oldRevision = state?.stateRevision;
    const hadRevision = Object.prototype.hasOwnProperty.call(state || {}, "stateRevision");
    const oldLineage = state?.stateLineage;
    const hadLineage = Object.prototype.hasOwnProperty.call(state || {}, "stateLineage");
    try{
      if(!hasOperatorOwnership() || baselineOwnerSession !== getOperatorSession()) throw new Error("Only an initialized active Operator can save show state.");
      assertSnapshotShape(state, true);
      const currentRaw = localStorage.getItem(STORAGE_KEY);
      // Corruption can occur after boot (e.g. another tab or a storage edit).
      // Inspect changed bytes before any overwrite, without re-normalizing
      // the known primary on every action. Revision conflicts are Phase 3B.
      if(currentRaw !== null && currentRaw !== lastValidatedPrimaryRaw && currentRaw !== invalidPrimaryRaw){
        try{
          parseStoredState(currentRaw);
          lastValidatedPrimaryRaw = currentRaw;
        }catch(_){
          invalidPrimaryRaw = currentRaw;
          persistence.load = "invalid";
        }
      }
      if(invalidPrimaryRaw !== null && currentRaw === invalidPrimaryRaw){
        persistence.invalidPreserved = preserveInvalidPrimary(invalidPrimaryRaw);
        if(!persistence.invalidPreserved) throw new Error("Cannot preserve invalid saved state; refusing to overwrite.");
      }
      // A failed initial read must not permit a default snapshot to overwrite
      // a valid saved show if storage later becomes available.
      if(persistence.load === "invalid" && options.replaceInvalid !== true){
        throw new Error("Saved state unavailable or invalid. Reload, or confirm a new show or import before replacing it.");
      }
      // Compare the exact stored bytes accepted at load/last commit. This is
      // an optimistic conflict guard, not atomic fencing of legacy writers.
      if(currentRaw !== expectedPrimaryRaw && !(options.replaceInvalid === true && persistence.load === "invalid" && currentRaw === invalidPrimaryRaw)){
        persistence.conflict = true;
        throw new Error("Saved show changed outside this Operator. Reload before continuing.");
      }
      replacingInvalid = persistence.load === "invalid";
      if(committedRevision >= Number.MAX_SAFE_INTEGER) throw new Error("State revision limit reached.");
      // Imported and historical revisions never rewind the current session.
      state.stateRevision = committedRevision + 1;
      // An initial/migrated show or a recovery starts a fresh lineage.
      // Imported and historical metadata never controls the live sequence.
      state.stateLineage = committedLineage || uid("lineage");
      raw = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, raw);
      committedRevision = state.stateRevision;
      committedLineage = state.stateLineage;
      expectedPrimaryRaw = raw;
      rememberCanonical(raw,state);
      persistence.conflict = false;
      lastValidatedPrimaryRaw = raw;
      invalidPrimaryRaw = null;
      persistence.save = "ok";
      if(replacingInvalid) persistence.load = "replaced";
    }catch(error){
      if(state && typeof state === "object"){
        if(hadRevision) state.stateRevision = oldRevision;
        else delete state.stateRevision;
        if(hadLineage) state.stateLineage = oldLineage;
        else delete state.stateLineage;
      }
      persistence.save = "failed";
      throw error;
    }
    // A mirror is best-effort and bounded. Do not fail a successful primary
    // save merely because the optional recovery record cannot be written.
    try{
      if(raw && raw.length <= STATE_BACKUP_MAX_CHARS){
        assertSnapshotShape(JSON.parse(raw), true);
        localStorage.setItem(STATE_BACKUP_KEY, raw);
        persistence.backup = "ok";
      }else{
        persistence.backup = "skipped";
      }
    }catch(_){ persistence.backup = "failed"; }
  }

  // Imports use the same legacy normalization, but reject malformed data
  // before any live state, history or storage is changed.
  // All local media pointers consumed by Viewer. Keep this registry shared
  // by history restoration, diagnostics and portable archive validation.
  function mediaReferences(snapshot){
    const refs = [];
    const add = (container,key,kind) => {
      const id = container?.[key];
      if(typeof id === "string" && id) refs.push({container,key,id,kind});
    };
    for(const slot of snapshot.queue || []){
      add(slot?.media,"imageAssetId","performer-image");
      // Match Viewer’s legacy sourceMode fallback and case normalization.
      if(String(slot?.ad?.source || slot?.ad?.sourceMode || "").toLowerCase() === "upload") add(slot.ad,"assetId",String(slot.ad.kind || "").toLowerCase() === "video" || slot.slotTypeId === "ad_video" ? "video-ad" : "graphic-ad");
    }
    add(snapshot.viewerPrefs?.sponsorBug,"uploadAssetId","sponsor-image");
    return refs;
  }
  function prepareImportedState(s){
    assertSnapshotShape(s, true);
    const ids = new Set();
    for(const slot of s.queue){
      if(typeof slot.id !== "string" || !slot.id.trim() || ids.has(slot.id)){
        throw new Error("Queue entries must have unique, nonempty IDs.");
      }
      ids.add(slot.id);
    }
    if(s.currentSlotId != null && !ids.has(s.currentSlotId)) throw new Error("Current slot is missing from the queue.");
    if((s.phase === "LIVE" || s.phase === "PAUSED") && !ids.has(s.currentSlotId)){
      throw new Error("Live or paused state requires a current slot.");
    }
    if(s.timer != null){
      for(const key of ["elapsedMs","startedAt","pausedAt","baseDurationMs"]){
        if(s.timer[key] != null && (typeof s.timer[key] !== "number" || !Number.isFinite(s.timer[key]) || s.timer[key] < 0)){
          throw new Error("Invalid timer field: " + key);
        }
      }
      if(s.timer.running != null && typeof s.timer.running !== "boolean") throw new Error("Invalid timer running flag.");
    }
    const normalized = normalizeStateSnapshot(s);
    // Fill missing legacy preference fields without replacing custom values.
    const defaults = defaultState();
    normalized.operatorPrefs = { ...defaults.operatorPrefs, ...normalized.operatorPrefs };
    normalized.viewerPrefs = { ...defaults.viewerPrefs, ...normalized.viewerPrefs };
    normalized.settings = { ...defaults.settings, ...normalized.settings };
    normalized.settings.theme = { ...defaults.settings.theme, ...normalized.settings.theme };
    normalized.settings.theme.vars = { ...defaults.settings.theme.vars, ...normalized.settings.theme.vars };
    normalized.settings.theme.viewerCard = { ...defaults.settings.theme.viewerCard, ...normalized.settings.theme.viewerCard };
    normalized.settings.viewerCues = { ...defaults.settings.viewerCues, ...normalized.settings.viewerCues };
    return normalized;
  }

  function getSlotType(state, slotTypeId){
    return state.slotTypes.find(t=>t.id===slotTypeId) || state.slotTypes[0];
  }

  function effectiveMinutes(state, slot){
    const t = getSlotType(state, slot.slotTypeId);
    return Number.isFinite(slot.minutesOverride) && slot.minutesOverride !== null ? Number(slot.minutesOverride) : Number(t.defaultMinutes);
  }

  function getSlotOriginalScheduledDurationMs(state, slot){
    if(!slot) return 0;
    const stored = Number(slot.originalScheduledDurationMs);
    if(Number.isFinite(stored) && stored > 0) return stored;
    return Math.max(0, effectiveMinutes(state, slot) * 60 * 1000);
  }

  function getSlotScheduleAdjustmentMs(slot){
    const value = Number(slot?.scheduleAdjustmentMs ?? 0);
    return Number.isFinite(value) ? value : 0;
  }

  function getSlotEffectiveScheduledDurationMs(state, slot){
    if(!slot) return 0;
    const stored = Number(slot.scheduledDurationMs);
    if(Number.isFinite(stored) && stored > 0) return stored;
    const originalMs = getSlotOriginalScheduledDurationMs(state, slot);
    return Math.max(0, originalMs + getSlotScheduleAdjustmentMs(slot));
  }

  
  function displaySlotTypeLabel(state, slot){
    const t = getSlotType(state, slot.slotTypeId);
    if(slot.slotTypeId === "custom"){
      const custom = sanitizeText(slot.customTypeLabel || "");
      return custom || t.label;
    }
    return t.label;
  }

  function normalizeSlot(slot){
    if(!slot.media) slot.media = { donationUrl: null, imageAssetId: null, mediaLayout: "NONE" };
    if(!("customTypeLabel" in slot)) slot.customTypeLabel = "";
    const originalMs = Number(slot.originalScheduledDurationMs);
    slot.originalScheduledDurationMs = Number.isFinite(originalMs) && originalMs > 0 ? originalMs : null;
    const adjustmentMs = Number(slot.scheduleAdjustmentMs ?? 0);
    slot.scheduleAdjustmentMs = Number.isFinite(adjustmentMs) ? adjustmentMs : 0;
    const scheduledMs = Number(slot.scheduledDurationMs);
    slot.scheduledDurationMs = Number.isFinite(scheduledMs) && scheduledMs > 0 ? scheduledMs : null;
    return slot;
  }

  function houseBandInstrumentOptions(){
    // Return a copy to prevent accidental mutation.
    return HOUSE_BAND_INSTRUMENTS.map(x => ({ ...x }));
  }

  function normalizeHouseBandMember(m){
    if(!m || typeof m !== "object") return m;

    if(!m.id) m.id = uid("hb");
    m.name = sanitizeText(m.name || "");

    // instrumentId: one of HOUSE_BAND_INSTRUMENTS ids; "custom" enables customInstrument.
    if(!m.instrumentId) m.instrumentId = "guitar";
    const valid = HOUSE_BAND_INSTRUMENTS.some(x => x.id === m.instrumentId);
    if(!valid) m.instrumentId = "custom";

    if(m.instrumentId !== "custom") m.customInstrument = "";
    if(m.customInstrument === undefined) m.customInstrument = "";
    m.customInstrument = sanitizeText(m.customInstrument);

    // Optional skill tags (array of short strings)
    if(!Array.isArray(m.skillTags)) m.skillTags = [];
    m.skillTags = m.skillTags
      .map(x => sanitizeText(x))
      .filter(Boolean)
      .slice(0, 10);

    if(m.active === undefined) m.active = true;

    // Cooldown: based on how many *performers* must pass in the queue.
    if(!Number.isFinite(m.cooldownLength)) m.cooldownLength = 0;
    if(!Number.isFinite(m.cooldownRemaining)) m.cooldownRemaining = 0;
    m.cooldownLength = Math.max(0, Math.floor(Number(m.cooldownLength)));
    m.cooldownRemaining = Math.max(0, Math.floor(Number(m.cooldownRemaining)));

    return m;
  }

  function houseBandMemberLabel(m){
    if(!m) return "";
    const name = sanitizeText(m.name || "");
    const inst = (m.instrumentId === "custom")
      ? sanitizeText(m.customInstrument || "")
      : (HOUSE_BAND_INSTRUMENTS.find(x => x.id === m.instrumentId)?.label || "");
    if(!name && !inst) return "";
    if(!inst) return name;
    if(!name) return inst;
    return `${name} (${inst})`;
  }

  
  function houseBandCategories(){
    return HOUSE_BAND_CATEGORIES.map(x => ({ ...x }));
  }

  function houseBandCategoryKeyForInstrumentId(instrumentId){
    const id = String(instrumentId || "").trim();
    if(id === "drums") return "drums";
    if(id === "vocals") return "vocals";
    if(id === "keys" || id === "piano") return "keys";
    if(id === "bass") return "bass";
    if(id === "percussion") return "percussion";
    if(id === "guitar" || id === "acoustic" || id === "electric") return "guitar";
    return "other";
  }

  function houseBandCategoryKeyForMember(m){
    return houseBandCategoryKeyForInstrumentId(m?.instrumentId);
  }

  function ensureHouseBandQueues(state){
    if(!state || typeof state !== "object") return;
    if(!state.houseBandQueues || typeof state.houseBandQueues !== "object") state.houseBandQueues = {};
    for(const cat of HOUSE_BAND_CATEGORIES){
      if(!Array.isArray(state.houseBandQueues[cat.key])) state.houseBandQueues[cat.key] = [];
      for(const m of state.houseBandQueues[cat.key]) normalizeHouseBandMember(m);
    }
  }

  function addHouseBandMember(state, member){
    ensureHouseBandQueues(state);
    normalizeHouseBandMember(member);
    const catKey = houseBandCategoryKeyForMember(member);
    state.houseBandQueues[catKey].push(member);
  }

  function removeHouseBandMember(state, memberId){
    ensureHouseBandQueues(state);
    for(const cat of HOUSE_BAND_CATEGORIES){
      state.houseBandQueues[cat.key] = state.houseBandQueues[cat.key].filter(m => m.id !== memberId);
    }
  }

  // "Cooldown" in the new model: move the member to the end of their category queue.
  function rotateHouseBandMemberToEnd(state, memberId){
    ensureHouseBandQueues(state);
    for(const cat of HOUSE_BAND_CATEGORIES){
      const list = state.houseBandQueues[cat.key];
      const idx = list.findIndex(m => m.id === memberId);
      if(idx < 0) continue;
      const [m] = list.splice(idx, 1);
      list.push(m);
      return;
    }
  }

  // Move the FIRST active member in a category to the end (quick "Rotate Top").
  function rotateHouseBandTopToEnd(state, categoryKey){
    ensureHouseBandQueues(state);
    const key = String(categoryKey || "");
    const list = state.houseBandQueues?.[key];
    if(!Array.isArray(list) || !list.length) return;
    const idx = list.findIndex(m => {
      normalizeHouseBandMember(m);
      return m.active !== false;
    });
    if(idx < 0) return;
    const [m] = list.splice(idx, 1);
    list.push(m);
  }

  function reorderHouseBandCategory(state, categoryKey, orderedIds){
    ensureHouseBandQueues(state);
    const key = String(categoryKey || "").trim();
    if(!HOUSE_BAND_CATEGORIES.some(c => c.key === key)) return;
    const list = state.houseBandQueues[key] || [];
    const map = new Map(list.map(m => [m.id, m]));
    const next = [];
    for(const id of (orderedIds || [])){
      if(map.has(id)) next.push(map.get(id));
    }
    // Append any members that weren't included (safety)
    for(const m of list){
      if(!next.includes(m)) next.push(m);
    }
    state.houseBandQueues[key] = next;
  }

  // Viewer helper: first ACTIVE member from each category, in a consistent order.
  function getHouseBandTopPerCategory(state){
    ensureHouseBandQueues(state);
    const out = [];
    for(const cat of HOUSE_BAND_CATEGORIES){
      const list = state.houseBandQueues[cat.key] || [];
      const top = list.find(m => {
        normalizeHouseBandMember(m);
        return m.active !== false;
      });
      if(top) out.push({ categoryKey: cat.key, categoryLabel: cat.label, member: { ...top } });
    }
    return out;
  }

  function getHouseBandRosterByCategory(state, opts={}){
    ensureHouseBandQueues(state);
    const activeOnly = (opts.activeOnly !== false);
    const out = [];
    for(const cat of HOUSE_BAND_CATEGORIES){
      const list = state.houseBandQueues[cat.key] || [];
      const members = [];
      for(const m of list){
        normalizeHouseBandMember(m);
        if(activeOnly && m.active === false) continue;
        members.push({ ...m });
      }
      if(members.length){
        out.push({ categoryKey: cat.key, categoryLabel: cat.label, members });
      }
    }
    return out;
  }
  

  // Flatten HB members into a single combined ordering.
  // merge:
  // - "concat" (default): category order, then list order
  // - "roundRobin": interleave categories while respecting each category queue order
  function allHouseBandMembers(state, opts={}){
    ensureHouseBandQueues(state);
    const activeOnly = !!opts.activeOnly;
    const merge = String(opts.merge || "concat");

    const buckets = HOUSE_BAND_CATEGORIES.map(cat => {
      const list = state.houseBandQueues?.[cat.key] || [];
      const items = [];
      for(const m of list){
        normalizeHouseBandMember(m);
        if(activeOnly && m.active === false) continue;
        items.push({ categoryKey: cat.key, categoryLabel: cat.label, member: { ...m } });
      }
      return items;
    });

    if(merge === "roundRobin"){
      const out = [];
      const ptr = buckets.map(() => 0);
      let advanced = true;
      while(advanced){
        advanced = false;
        for(let i=0;i<buckets.length;i++){
          const list = buckets[i];
          const p = ptr[i];
          if(p < list.length){
            out.push(list[p]);
            ptr[i] = p + 1;
            advanced = true;
          }
        }
      }
      return out;
    }

    // concat
    return buckets.flat();
  }

  function findHouseBandMemberById(state, memberId){
    const id = String(memberId || "").trim();
    if(!id) return null;
    ensureHouseBandQueues(state);
    for(const cat of HOUSE_BAND_CATEGORIES){
      const list = state.houseBandQueues?.[cat.key] || [];
      const m = list.find(x => {
        normalizeHouseBandMember(x);
        return x.id === id;
      });
      if(m) return { categoryKey: cat.key, categoryLabel: cat.label, member: { ...m } };
    }
    return null;
  }

  // House Band "feature" pick for a HOUSE BAND slot
  // Priority: explicit override (hbFeaturedId) → locked pick at start (hbShownId) → first active in HB lists
  function getHouseBandFeaturedForSlot(state, slot){
    ensureHouseBandQueues(state);
    const forcedId = String(slot?.hbFeaturedId || "").trim();
    const lockedId = String(slot?.hbShownId || "").trim();
    const pickId = forcedId || lockedId;
    if(pickId){
      const found = findHouseBandMemberById(state, pickId);
      if(found) return found;
    }
    const first = allHouseBandMembers(state, { activeOnly:true, merge:"roundRobin" })[0] || null;
    return first;
  }

  // --- House Band Set Builder helpers ---

  function houseBandInstrumentLabelForMember(m){
    if(!m) return "";
    const instId = String(m.instrumentId || "").trim();
    if(instId === "custom") return sanitizeText(m.customInstrument || "");
    return (HOUSE_BAND_INSTRUMENTS.find(x => x.id === instId)?.label || "");
  }

  function houseBandMembersInCategory(state, categoryKey, opts={}){
  ensureHouseBandQueues(state);
  const key = String(categoryKey || "").trim();
  const cat = HOUSE_BAND_CATEGORIES.find(c => c.key === key) || { key, label: key };
  const activeOnly = (opts.activeOnly !== false);
  const list = Array.isArray(state.houseBandQueues?.[key]) ? state.houseBandQueues[key] : [];
  const out = [];
  for(const m of list){
    normalizeHouseBandMember(m);
    if(activeOnly && m.active === false) continue;
    out.push({ categoryKey: key, categoryLabel: cat.label, member: { ...m } });
  }
  return out;
}

function houseBandSuggestedInCategory(state, categoryKey){
  // Suggested = first ACTIVE member in the category's current order
  const list = houseBandMembersInCategory(state, categoryKey, { activeOnly: true });
  return list[0] || null;
}

function houseBandActiveMembersByCategory(state){
  // Map categoryKey -> array of {categoryKey, categoryLabel, member}
  ensureHouseBandQueues(state);
  const out = {};
  for(const cat of HOUSE_BAND_CATEGORIES){
    out[cat.key] = houseBandMembersInCategory(state, cat.key, { activeOnly: true });
  }
  return out;
}

  // Reorder a category so the selected member is FIRST, and the previously suggested
  // (first active) member becomes SECOND ("skipped → next").
  // This avoids sending a skipped player to the back; they become the next opportunity.
  function reorderHouseBandCategorySelectedWithSuggestedNext(state, categoryKey, selectedMemberId){
    ensureHouseBandQueues(state);
    const key = String(categoryKey || "").trim();
    if(!HOUSE_BAND_CATEGORIES.some(c => c.key === key)) return { suggestedId: null };

    const list = state.houseBandQueues[key] || [];
    // Suggested = first ACTIVE in current order
    const suggested = list.find(m => {
      normalizeHouseBandMember(m);
      return m.active !== false;
    }) || null;
    const suggestedId = suggested?.id || null;

    const selId = String(selectedMemberId || "").trim();
    if(!selId) return { suggestedId };

    const selIdx = list.findIndex(m => {
      normalizeHouseBandMember(m);
      return m.id === selId;
    });
    if(selIdx < 0) return { suggestedId };

    const selected = list[selIdx];
    const useSuggestedSecond = (suggestedId && suggestedId !== selId);
    const suggestedObj = useSuggestedSecond
      ? (list.find(m => {
          normalizeHouseBandMember(m);
          return m.id === suggestedId;
        }) || null)
      : null;

    const next = [];
    next.push(selected);
    if(suggestedObj) next.push(suggestedObj);

    for(const m of list){
      normalizeHouseBandMember(m);
      if(m.id === selId) continue;
      if(suggestedObj && m.id === suggestedObj.id) continue;
      next.push(m);
    }

    state.houseBandQueues[key] = next;
    return { suggestedId };
  }

  function buildHouseBandLineupFromSelections(state, selections){
    ensureHouseBandQueues(state);
    const sel = (selections && typeof selections === "object") ? selections : {};
    const out = [];
    for(const cat of HOUSE_BAND_CATEGORIES){
      const memberId = String(sel[cat.key] || "").trim();
      if(!memberId) continue;
      const found = findHouseBandMemberById(state, memberId);
      if(!found?.member) continue;
      const m = found.member;
      const inst = sanitizeText(houseBandInstrumentLabelForMember(m) || cat.label || "");
      out.push({
        categoryKey: cat.key,
        categoryLabel: cat.label,
        memberId: m.id,
        name: sanitizeText(m.name || ""),
        instrumentLabel: inst,
        instrument: inst
      });
    }
    return out;
  }

  function isAdSlotType(slotTypeId){
    const x = String(slotTypeId || "").toLowerCase();
    if(!x) return false;
    // Ads are queue items but should NOT appear in Viewer Next/On Deck.
    return x.startsWith("ad_");
  }
  function isAllStarJamSlotType(slotTypeId){
    return String(slotTypeId || "").toLowerCase() === "allstarjam";
  }
  function computeNextN(state, n){
    const count = Math.max(0, Math.floor(Number(n) || 0));
    const hasCurrent = !!state.currentSlotId && (state.phase === "LIVE" || state.phase === "PAUSED");
    const q = Array.isArray(state.queue) ? state.queue : [];

    const candidates = (() => {
      if(hasCurrent){
        const idx = q.findIndex(s => s && s.id === state.currentSlotId);
        return (idx >= 0 ? q.slice(idx+1) : q).filter(s => s && s.status === "QUEUED" && !s.isPlaceholder && !isAdSlotType(s.slotTypeId));
      }
      return q.filter(s => s && s.status === "QUEUED" && !s.isPlaceholder && !isAdSlotType(s.slotTypeId));
    })();

    const out = [];
    for(let i=0;i<count;i++) out.push(candidates[i] || null);
    return out;
  }

  function computeNextTwo(state){
    const out = computeNextN(state, 2);
    return [out[0] || null, out[1] || null];
  }

  function computeNextThree(state){
    const out = computeNextN(state, 3);
    return [out[0] || null, out[1] || null, out[2] || null];
  }

  function computeCurrent(state){
    return state.queue.find(s=>s.id===state.currentSlotId) || null;
  }

  function computeTimer(state, sampledAt=now()){
    const current = computeCurrent(state);
    if(!current) return { elapsedMs:0, durationMs:0, remainingMs:0, overtimeMs:0, running:false };

    const untimed = isAllStarJamSlotType(current.slotTypeId);
    const durationMs = untimed ? 0 : (state.timer.baseDurationMs ?? getSlotEffectiveScheduledDurationMs(state, current));
    let elapsedMs = state.timer.elapsedMs || 0;

    if(state.timer.running && state.timer.startedAt){
      elapsedMs += Math.max(0, sampledAt - state.timer.startedAt);
    }
    if(elapsedMs < 0) elapsedMs = 0;

    const remainingMs = untimed ? 0 : Math.max(durationMs - elapsedMs, 0);
    const overtimeMs  = untimed ? 0 : Math.max(elapsedMs - durationMs, 0);
    return { elapsedMs, durationMs, remainingMs, overtimeMs, running: !!state.timer.running, untimed };
  }

  // Warning phase is a read-only projection of the existing canonical timer.
  // No per-window animation epoch, persisted phase, or timer mutation.
  function getWarningPhase(state, sampledAt=now()){
    if(!state || !["LIVE","PAUSED"].includes(state.phase) || !state.currentSlotId || !Array.isArray(state.queue) || !state.timer)return null;
    const current=computeCurrent(state);
    if(!current || isAdSlotType(current.slotTypeId))return null;
    const timer=computeTimer(state,sampledAt);
    if(timer.untimed || !Number.isFinite(timer.durationMs) || timer.durationMs<=0 || !Number.isFinite(timer.elapsedMs))return null;
    const threshold=(value,fallback)=>{const n=Number(value??fallback)*1000;return Number.isFinite(n)?Math.max(0,n):fallback*1000;};
    const period=(value,fallback)=>{const n=Number(value)*1000;return Number.isFinite(n)&&n>0?n:fallback;};
    const warn=threshold(state.viewerPrefs?.warnAtSec,120),final=threshold(state.viewerPrefs?.finalAtSec,30);
    const cues=state.settings?.viewerCues||{};
    let kind,entry,cycleMs;
    if(timer.remainingMs<=0){kind="overtime";entry=timer.durationMs;cycleMs=840;}
    else if(timer.remainingMs<=final){kind="final";entry=Math.max(0,timer.durationMs-final);cycleMs=period(cues.finalDurSec,1400);}
    else if(timer.remainingMs<=warn){kind="warn";entry=Math.max(0,timer.durationMs-warn);cycleMs=period(cues.warnDurSec,3200);}
    else return null;
    const ageMs=Math.max(0,timer.elapsedMs-entry);
    return {kind,slotId:current.id,cycleMs,ageMs,phaseMs:ageMs%cycleMs,running:timer.running};
  }

  const warningPainters=new WeakMap();
  function clearWarningOutline(node){
    if(!node)return;
    const painter=warningPainters.get(node);
    if(painter){
      if(painter.frame)cancelAnimationFrame(painter.frame);
      document.removeEventListener("visibilitychange",painter.paint);
      window.removeEventListener("pageshow",painter.paint);
      window.removeEventListener("focus",painter.paint);
      painter.motion.removeEventListener?.("change",painter.paint);
    }
    warningPainters.delete(node);
    node.removeAttribute("data-omjn-warning");
    node.removeAttribute("data-omjn-warning-renderer");
    node.style.removeProperty("--omjn-warning-cycle");
    node.style.removeProperty("--omjn-warning-delay");
  }
  function updateWarningOutline(node,state){
    if(!node)return;
    let painter=warningPainters.get(node);
    if(!painter){
      if(!getWarningPhase(state)){clearWarningOutline(node);return;}
      painter={state,frame:0,motion:window.matchMedia("(prefers-reduced-motion: reduce)"),paint:null};
      painter.paint=()=>{
        if(warningPainters.get(node)!==painter)return;
        if(!node.isConnected){clearWarningOutline(node);return;}
        let projection=getWarningPhase(painter.state);
        if(!projection){clearWarningOutline(node);return;}
        if(node.dataset.omjnWarning!==projection.kind)node.dataset.omjnWarning=projection.kind;
        const cycle=projection.cycleMs+"ms";
        if(node.style.getPropertyValue("--omjn-warning-cycle")!==cycle)node.style.setProperty("--omjn-warning-cycle",cycle);
        function setDelay(value){if(node.style.getPropertyValue("--omjn-warning-delay")!==value)node.style.setProperty("--omjn-warning-delay",value);}
        let renderer="reduced-motion";
        if(!painter.motion.matches){
          // Seek the existing paused CSS animations directly. A changing negative
          // CSS delay may be resolved a frame (or more) late, especially in WebKit.
          // Include the Viewer's existing nested timer pulse, not other effects.
          let sought=false;
          try{
            setDelay("0ms");
            const outlines=[...node.getAnimations()].filter(a=>["omjnWorkspaceOutline","omjnOutlinePulse"].includes(a.animationName));
            const timer=node.id==="vMainCard"?node.querySelector(".vTimer"):null;
            if(timer)outlines.push(...timer.getAnimations().filter(a=>a.animationName==="omjnOutlinePulse"));
            if(outlines.length){
              // Sample after style resolution, so seeking does not use an older
              // phase simply because the engine needed to resolve new animations.
              const fresh=getWarningPhase(painter.state);
              if(fresh?.kind===projection.kind&&fresh.cycleMs===projection.cycleMs)projection=fresh;
              for(const animation of outlines)animation.currentTime=projection.phaseMs;
              sought=true;
            }
          }catch(_){/* Retain the previous canonical CSS-delay fallback. */}
          renderer=sought?"seek":"css-delay";
          if(!sought)setDelay((-projection.phaseMs)+"ms");
        }else setDelay("0ms");
        if(node.dataset.omjnWarningRenderer!==renderer)node.dataset.omjnWarningRenderer=renderer;
        const animate=projection.running&&!document.hidden&&!painter.motion.matches;
        if(!animate&&painter.frame){cancelAnimationFrame(painter.frame);painter.frame=0;}
        if(animate&&!painter.frame)painter.frame=requestAnimationFrame(()=>{painter.frame=0;painter.paint();});
      };
      warningPainters.set(node,painter);
      document.addEventListener("visibilitychange",painter.paint);
      window.addEventListener("pageshow",painter.paint);
      window.addEventListener("focus",painter.paint);
      painter.motion.addEventListener?.("change",painter.paint);
    }
    painter.state=state;
    painter.paint();
  }

  // ---- IndexedDB helpers for assets (compressed images) ----
  function openAssetDB(){
    if(!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB not available"));
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(ASSET_DB.name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if(!db.objectStoreNames.contains(ASSET_DB.store)){
          db.createObjectStore(ASSET_DB.store);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function writeAsset(assetId, blob, remove, session, canDelete){
    if(!isOperatorSession(session)) throw new Error("Operator control ended before media operation.");
    const db = await openAssetDB();
    if(!isOperatorSession(session)){ db.close(); throw new Error("Operator control ended before media operation."); }
    // Recheck reachability after asynchronous database opening, immediately before scheduling deletion.
    if(remove && canDelete){
      try{ if(!canDelete(assetId)){ db.close(); return false; } }
      catch(error){ db.close(); throw error; }
    }
    return new Promise((resolve, reject) => {
      let tx;
      try{
        tx = db.transaction(ASSET_DB.store, "readwrite");
        ownerMediaTransactions.add(tx);
        const finish = error => {
          ownerMediaTransactions.delete(tx);
          db.close();
          if(error) reject(error);
          else if(!isOperatorSession(session)) reject(new Error("Operator control ended during media operation."));
          else resolve(true);
        };
        tx.oncomplete = () => finish(null);
        tx.onabort = () => finish(tx.error || new Error("Media transaction aborted."));
        // The transaction abort handler owns cleanup for request errors.
        if(remove) tx.objectStore(ASSET_DB.store).delete(assetId);
        else tx.objectStore(ASSET_DB.store).put(blob, assetId);
      }catch(error){
        if(tx){ ownerMediaTransactions.delete(tx); try{tx.abort();}catch(_){} }
        db.close();
        reject(error);
      }
    });
  }

  function putAsset(assetId, blob, session = getOperatorSession()){
    return writeAsset(assetId, blob, false, session);
  }

  async function getAsset(assetId){
    const db = await openAssetDB();
    return new Promise((resolve, reject) => {
      try{
        const tx = db.transaction(ASSET_DB.store, "readonly");
        const req = tx.objectStore(ASSET_DB.store).get(assetId);
        tx.oncomplete = () => { db.close(); resolve(req.result || null); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error("Media read aborted.")); };
      }catch(error){ db.close(); reject(error); }
    });
  }

  async function listAssetKeys(){
    const db = await openAssetDB();
    return new Promise((resolve,reject)=>{
      try{
        const tx = db.transaction(ASSET_DB.store,"readonly");
        const req = tx.objectStore(ASSET_DB.store).getAllKeys();
        tx.oncomplete = ()=>{ db.close(); resolve(req.result); };
        tx.onabort = ()=>{ db.close(); reject(tx.error || new Error("Asset inventory read aborted.")); };
      }catch(error){ db.close(); reject(error); }
    });
  }

  // Read-only bounded inventory. Blob sizes are logical payload sizes, not
  // disk allocation; cursor enumeration avoids reading all payload bytes.
  async function getAssetStorageSummary(){
    const db=await openAssetDB();
    return new Promise((resolve,reject)=>{
      const summary={count:0,bytes:0,unknown:0,truncated:false};
      try{
        const tx=db.transaction(ASSET_DB.store,"readonly"),req=tx.objectStore(ASSET_DB.store).openCursor();
        req.onsuccess=()=>{
          const cursor=req.result;if(!cursor)return;
          if(summary.count>=4096){summary.truncated=true;return;}
          summary.count++;
          if(cursor.value instanceof Blob)summary.bytes+=cursor.value.size;
          else summary.unknown++;
          cursor.continue();
        };
        tx.oncomplete=()=>{db.close();resolve(summary);};
        tx.onabort=()=>{db.close();reject(tx.error||Error("Media capacity scan aborted."));};
      }catch(error){db.close();reject(error);}
    });
  }
  async function getStorageCapacity(){
    const result={origin:null,persistent:null,local:null,media:null};
    try{
      const estimate=await navigator.storage?.estimate?.();
      if(Number.isFinite(estimate?.usage)&&estimate.usage>=0&&Number.isFinite(estimate?.quota)&&estimate.quota>0){
        result.origin={usage:estimate.usage,quota:estimate.quota,available:Math.max(0,estimate.quota-estimate.usage)};
      }
    }catch(_){}
    try{
      const persisted=await navigator.storage?.persisted?.();
      if(typeof persisted==="boolean")result.persistent=persisted;
    }catch(_){}
    try{
      const scope=scopedKey(""),local={keys:0,codeUnits:0,primary:0,history:0};
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);if(!key?.startsWith(scope))continue;
        const value=localStorage.getItem(key);if(value===null)continue;
        local.keys++;local.codeUnits+=key.length+value.length;
        if(key===STORAGE_KEY)local.primary=value.length;
        if(key===scopedKey("operator.history.v1"))local.history=value.length;
      }
      result.local=local;
    }catch(_){}
    try{result.media=await getAssetStorageSummary();}catch(_){}
    return result;
  }

  function deleteAsset(assetId, session = getOperatorSession(), canDelete){
    return writeAsset(assetId, null, true, session, canDelete);
  }


  // Phase 3E v1 portable show archive. Adapted from the tested standalone
  // codec/coordinator; no storage writes in codec and no new runtime dependency.
  function createShowArchiveCodec({mediaReferences, prepareImportedState}) {
    const MAGIC = "OMJNA001", HEADER_BYTES = 44;
    const LIMITS = Object.freeze({manifest:2*1024*1024,state:1024*1024,asset:48*1024*1024,media:128*1024*1024,count:256,depth:48,nodes:100000});
    const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8",{fatal:true});
    const own = (obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
    const assert = (condition,message)=>{if(!condition)throw new Error(message);};
    const maxArchive = HEADER_BYTES + LIMITS.manifest + LIMITS.media;
    const idOK = id => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(id) && !["constructor","prototype","__proto__"].includes(id);
    const mimeOK = type => typeof type === "string" && /^(image|video)\/[a-z0-9][a-z0-9.+-]{0,79}$/.test(type);
    const hex = bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    async function digest(blob){
      assert(globalThis.crypto?.subtle,"Archive integrity requires a secure browser context.");
      return new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
    }
    function validateJSON(value){
      const work=[[value,0]];let nodes=0;
      while(work.length){
        const [v,depth]=work.pop();
        assert(++nodes<=LIMITS.nodes&&depth<=LIMITS.depth,"Archive JSON complexity limit exceeded.");
        if(v&&typeof v==="object"){
          for(const [key,child] of Object.entries(v)){
            assert(!["__proto__","prototype","constructor"].includes(key),"Unsafe archive object key.");
            work.push([child,depth+1]);
          }
        }else assert(v===null||typeof v==="string"||typeof v==="boolean"||(typeof v==="number"&&Number.isFinite(v)),"Unsupported archive JSON value.");
      }
    }
    function stateForArchive(value){
      validateJSON(value);
      const text=JSON.stringify(value);
      assert(encoder.encode(text).length<=LIMITS.state,"Show snapshot exceeds archive state limit.");
      const state=prepareImportedState(JSON.parse(text));
      validateJSON(state);
      assert(encoder.encode(JSON.stringify(state)).length<=LIMITS.state,"Normalized show exceeds archive state limit.");
      return state;
    }
    function requiredMedia(state){
      const refs=mediaReferences(state),ids=new Map();
      const optionalId=(value,label)=>assert(value==null||value===""||idOK(value),"Invalid "+label+" asset ID.");
      for(const slot of state.queue||[]){
        optionalId(slot?.media?.imageAssetId,"performer");
        if(String(slot?.ad?.source||slot?.ad?.sourceMode||"").toLowerCase()==="upload")
          assert(idOK(slot.ad.assetId),"Uploaded ad has no valid asset ID.");
      }
      optionalId(state.viewerPrefs?.sponsorBug?.uploadAssetId,"sponsor");
      for(const ref of refs){
        assert(idOK(ref.id),"Invalid local media ID.");
        const group=ids.get(ref.id)||[];group.push(ref);ids.set(ref.id,group);
      }
      assert(ids.size<=LIMITS.count,"Too many local assets for one archive.");
      return ids;
    }
    function validateType(type,refs){
      assert(mimeOK(type),"Unsupported local media type.");
      for(const ref of refs)assert(type.startsWith(ref.kind==="video-ad"?"video/":"image/"),"Media type conflicts with show reference.");
    }
    async function encode(snapshot,getAsset,check=()=>{}){
      check();const createdAt=new Date().toISOString(),state=stateForArchive(snapshot),refs=requiredMedia(state);
      const entries=[],payloads=[];let total=0;
      for(const [id,uses] of refs){
        const blob=await getAsset(id);check();
        assert(blob instanceof Blob&&blob.size>0,"Missing or empty local media: "+id);
        validateType(blob.type,uses);
        assert(blob.size<=LIMITS.asset&&(total+=blob.size)<=LIMITS.media,"Archive media size limit exceeded.");
        entries.push({id,mime:blob.type,bytes:blob.size,sha256:hex(await digest(blob))});check();payloads.push(blob);
      }
      const manifest={format:"omjn-show",version:1,createdAt,state,assets:entries};
      const json=encoder.encode(JSON.stringify(manifest));
      assert(json.length<=LIMITS.manifest,"Archive manifest exceeds size limit.");
      const header=new Uint8Array(HEADER_BYTES);header.set(encoder.encode(MAGIC));
      new DataView(header.buffer).setUint32(8,json.length,false);
      header.set(await digest(new Blob([json])),12);check();
      return new Blob([header,json,...payloads],{type:"application/octet-stream"});
    }
    async function decode(file,check=()=>{}){
      check();assert(file instanceof Blob&&file.size>=HEADER_BYTES&&file.size<=maxArchive,"Archive size is invalid.");
      const head=new Uint8Array(await file.slice(0,HEADER_BYTES).arrayBuffer());check();
      assert(decoder.decode(head.slice(0,8))===MAGIC,"Unsupported archive header.");
      const size=new DataView(head.buffer).getUint32(8,false);
      assert(size>0&&size<=LIMITS.manifest&&HEADER_BYTES+size<=file.size,"Invalid manifest length.");
      const manifestBlob=file.slice(HEADER_BYTES,HEADER_BYTES+size);
      assert(hex(await digest(manifestBlob))===hex(head.slice(12)),"Manifest SHA-256 mismatch.");check();
      const manifest=JSON.parse(decoder.decode(await manifestBlob.arrayBuffer()));check();validateJSON(manifest);
      assert(manifest&&manifest.format==="omjn-show"&&manifest.version===1,"Unsupported archive version.");
      assert(typeof manifest.createdAt==="string"&&Number.isFinite(Date.parse(manifest.createdAt)),"Invalid archive creation date.");
      assert(Array.isArray(manifest.assets)&&manifest.assets.length<=LIMITS.count,"Invalid asset manifest.");
      const state=stateForArchive(manifest.state),refs=requiredMedia(state),entries=new Map();
      let offset=HEADER_BYTES+size,total=0;
      for(const item of manifest.assets){
        assert(item&&idOK(item.id)&&refs.has(item.id)&&!entries.has(item.id),"Duplicate, unexpected or invalid asset ID.");
        validateType(item.mime,refs.get(item.id));
        assert(Number.isSafeInteger(item.bytes)&&item.bytes>0&&item.bytes<=LIMITS.asset&&(total+=item.bytes)<=LIMITS.media,"Invalid asset size.");
        assert(typeof item.sha256==="string"&&/^[a-f0-9]{64}$/.test(item.sha256),"Invalid asset digest.");
        assert(offset+item.bytes<=file.size,"Archive payload is truncated.");
        // Materialize the validated range before staging. File-backed slices
        // can lose their range when persisted by native WebKit IndexedDB.
        // Hash the exact detached bytes, preserving the v1 raw Blob format.
        const bytes=await file.slice(offset,offset+item.bytes).arrayBuffer();offset+=item.bytes;check();
        assert(bytes.byteLength===item.bytes,"Archive payload is truncated.");
        assert(hex(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)))===item.sha256,"Asset SHA-256 mismatch: "+item.id);check();
        entries.set(item.id,new Blob([bytes],{type:item.mime}));
      }
      assert(offset===file.size&&entries.size===refs.size,"Archive has missing or trailing payloads.");
      check();return {state,entries,createdAt:manifest.createdAt};
    }
    function remap(decoded,newId){
      const state=JSON.parse(JSON.stringify(decoded.state)),refs=requiredMedia(state),entries=[],index=Object.create(null),assigned=new Set();
      for(const [oldId,uses] of refs){
        const id=newId();assert(idOK(id)&&!assigned.has(id),"Invalid or duplicate replacement ID.");assigned.add(id);
        const blob=decoded.entries.get(oldId);assert(blob instanceof Blob,"Missing validated payload.");
        for(const ref of uses)ref.container[ref.key]=id;
        index[id]={...(own(state.assetsIndex||{},oldId)?state.assetsIndex[oldId]:{}),mime:blob.type,bytes:blob.size};
        entries.push({id,blob});
      }
      state.assetsIndex=index;
      validateJSON(state);
      assert(encoder.encode(JSON.stringify(state)).length<=LIMITS.state,"Remapped show exceeds archive state limit.");
      return {state,entries};
    }
    return Object.freeze({encode,decode,remap,limits:LIMITS});
  }
  const showArchiveCodec=createShowArchiveCodec({mediaReferences,prepareImportedState});

  // Match existing pause semantics; capture elapsed at the exporting machine,
  // and never allow transfer time to accrue. Ads always restore queued.
  function freezeArchiveShow(state){
    const snapshot=JSON.parse(JSON.stringify(state));
    const current=snapshot.queue?.find(slot=>slot.id===snapshot.currentSlotId);
    if(!snapshot.timer||typeof snapshot.timer!=="object")throw Error("Invalid archive timer.");
    const liveish=snapshot.phase==="LIVE"||snapshot.phase==="PAUSED";
    if(liveish&&!current)throw Error("Archive current slot is missing.");
    if(liveish&&current&&isAdSlotType(current.slotTypeId)){
      current.status="QUEUED";
      for(const key of ["actualStartedAt","actualEndedAt","actualDurationMs","actualWallDurationMs","completedAt"])current[key]=null;
      snapshot.currentSlotId=null;snapshot.phase="SPLASH";
      snapshot.timer={running:false,startedAt:null,pausedAt:null,elapsedMs:0,baseDurationMs:null};
      if(snapshot.operatorPrefs)snapshot.operatorPrefs.armedNextSlotId=null;
    }else if(liveish&&current){
      const elapsed=snapshot.timer.running?computeTimer(snapshot).elapsedMs:Number(snapshot.timer.elapsedMs||0);
      if(!Number.isFinite(elapsed)||elapsed<0)throw Error("Invalid captured elapsed time.");
      snapshot.phase="PAUSED";snapshot.timer.running=false;snapshot.timer.startedAt=null;
      snapshot.timer.pausedAt=Date.now();snapshot.timer.elapsedMs=elapsed;
    }else{
      if(snapshot.currentSlotId!=null||snapshot.timer.running)throw Error("Inconsistent inactive archive state.");
      snapshot.timer.startedAt=null;snapshot.timer.running=false;
    }
    if(snapshot.transitionForecast){
      snapshot.transitionForecast.pendingStartedAt=null;
      snapshot.transitionForecast.pendingFromSlotId=null;
    }
    return snapshot;
  }
  function prepareSafeArchiveRestore(state){
    if(state.timer?.running)throw Error("Archive contains an unfrozen running timer.");
    if(state.phase==="LIVE")throw Error("Archive contains an unsafe live state.");
    if(state.phase==="PAUSED"){
      const current=state.queue?.find(slot=>slot.id===state.currentSlotId);
      if(!current||isAdSlotType(current.slotTypeId))throw Error("Archive contains an unsafe paused advertisement.");
    }
    if(state.phase==="SPLASH"&&state.currentSlotId!=null)throw Error("Archive contains an inactive current slot.");
    return state;
  }

  // Insert-only, one transaction. Never assume ownership of any key if a
  // collision/abort occurs, and never overwrite an existing local asset.
  async function stageArchiveAssets(entries,session,revision){
    const check=()=>{
      if(!isOperatorSession(session)||getCommittedRevision()!==revision)throw Error("Operator or show changed during archive staging.");
    };
    check();
    const limits=showArchiveCodec.limits,ids=new Set();let bytes=0;
    if(!Array.isArray(entries)||entries.length>limits.count)throw Error("Invalid staged archive asset count.");
    for(const entry of entries){
      if(!entry||typeof entry.id!=="string"||!entry.id||ids.has(entry.id)||!(entry.blob instanceof Blob)||entry.blob.size<=0||entry.blob.size>limits.asset||(bytes+=entry.blob.size)>limits.media)throw Error("Invalid staged archive asset.");
      ids.add(entry.id);
    }
    if(!entries.length)return true;
    const db=await openAssetDB();
    try{check();}catch(error){db.close();throw error;}
    return new Promise((resolve,reject)=>{
      let tx,stagingError=null,settled=false;
      const finish=error=>{
        if(settled)return;settled=true;
        if(tx)ownerMediaTransactions.delete(tx);
        db.close();
        if(error){reject(error);return;}
        try{check();resolve(true);}catch(stale){reject(stale);}
      };
      try{
        tx=db.transaction(ASSET_DB.store,"readwrite");ownerMediaTransactions.add(tx);
        tx.oncomplete=()=>finish(stagingError);
        tx.onabort=()=>finish(stagingError||tx.error||Error("Archive media transaction aborted."));
        const store=tx.objectStore(ASSET_DB.store);
        for(const entry of entries)store.add(entry.blob,entry.id);
      }catch(error){
        stagingError=error;
        // Wait for the transaction's terminal event before reporting a
        // synchronous request failure; no caller may infer partial success.
        if(tx){try{tx.abort();}catch(_){finish(error);}}
        else finish(error);
      }
    });
  }
  async function restoreShowArchive({codec,file,assertCurrent,approve,newId,stageBatch,commit,cleanup,prepareForRestore=s=>s}){
    assertCurrent();
    const decoded=await codec.decode(file,assertCurrent);assertCurrent();
    const confirmed=await approve({createdAt:decoded.createdAt,state:decoded.state,assetCount:decoded.entries.size});assertCurrent();
    if(!confirmed)return {status:"canceled"};
    const staged=codec.remap(decoded,newId),state=prepareForRestore(staged.state);assertCurrent();
    await stageBatch(staged.entries,assertCurrent);
    const ids=staged.entries.map(e=>e.id);let commitStarted=false;
    try{
      assertCurrent();commitStarted=true;
      const result=commit(state);
      if(result===true)return {status:"applied",assetCount:ids.length};
      if(result!==false)throw Error("Archive commit outcome unknown; retain staged media.");
      commitStarted=false;throw Error("Show save failed; original show retained.");
    }catch(error){
      if(!commitStarted){try{assertCurrent();await cleanup(ids);}catch(_){/* safe retention */}}
      throw error;
    }
  }

  // ---- Image compression (client-side) ----
  async function compressImageFile(file, opts={}){
    // opts: maxEdge, quality, mime
    const maxEdge = opts.maxEdge ?? 1600;
    const quality = opts.quality ?? 0.82;
    const outMime = opts.mime ?? "image/webp";

async function loadBitmapFromFile(f){
  // Safari compatibility: createImageBitmap may be missing or fail for some image types.
  if(typeof createImageBitmap === "function"){
    try{ return await createImageBitmap(f); }catch(_){ /* fall through */ }
  }
  const url = URL.createObjectURL(f);
  try{
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await new Promise((res, rej) => {
      img.onload = () => res(true);
      img.onerror = () => rej(new Error("Image decode failed"));
    });
    return img;
  } finally {
    try{ URL.revokeObjectURL(url); }catch(_){}
  }
}


    const bmp = await loadBitmapFromFile(file);
    const w0 = bmp.width, h0 = bmp.height;

    const scale = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: true });

    ctx.drawImage(bmp, 0, 0, w, h);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, outMime, quality));
    const bytes = blob ? blob.size : 0;

    return { blob, meta: { mime: blob?.type || outMime, w, h, bytes, createdAt: now() } };
  }
  // ---- BroadcastChannel pub/sub ----
  let bc = null;
  try{ if(typeof window.BroadcastChannel === "function") bc = new BroadcastChannel(CHANNEL_NAME); }
  catch(error){ console.warn("BroadcastChannel unavailable; using storage events:",error); }

  let _onState = null;
  let _onCommand = null;

  // State transport carries notifications, not authority. A delayed event
  // can only cause a read of the currently persisted canonical snapshot.
  let observedRaw;
  let observedLineage = null;
  let observedRevision = 0;
  const retiredLineages = new Set();
  const syncStatus = {status:"initial",revision:0,lineage:null,applied:0,duplicates:0,conflicts:0};
  function getSyncStatus(){ return {...syncStatus}; }
  function rememberCanonical(raw,snapshot){
    const lineage = snapshot.stateLineage || null;
    if(observedLineage && lineage !== observedLineage){
      retiredLineages.add(observedLineage);
      if(retiredLineages.size > 32) retiredLineages.delete(retiredLineages.values().next().value);
    }
    retiredLineages.delete(lineage);
    observedRaw = raw;
    observedLineage = lineage;
    observedRevision = revisionOf(snapshot);
    Object.assign(syncStatus,{status:"current",revision:observedRevision,lineage});
  }
  function seedObserverCursor(raw,snapshot){
    // Normal diagnostic reads never advance an existing subscription cursor.
    if(observedRaw === undefined && !_onState) rememberCanonical(raw,snapshot);
  }
  function reconcileState(){
    if(typeof _onState !== "function" || hasOperatorOwnership()) return false;
    let raw, snapshot;
    try{
      raw = localStorage.getItem(STORAGE_KEY);
      if(raw === null){ syncStatus.status="missing"; return false; }
      if(raw === observedRaw){
        syncStatus.status="current";
        syncStatus.duplicates++;
        return false;
      }
      snapshot = parseStoredState(raw);
    }catch(_){ syncStatus.status="unavailable"; return false; }
    const lineage = snapshot.stateLineage || null;
    const revision = revisionOf(snapshot);
    if(observedLineage && (!lineage || retiredLineages.has(lineage) ||
        (lineage === observedLineage && revision <= observedRevision))){
      syncStatus.status="conflict";
      syncStatus.conflicts++;
      return false;
    }
    // Legacy snapshots are accepted before the first versioned lineage.
    // A fresh recovery lineage may have a lower numeric revision.
    try{
      _onState(snapshot);
      rememberCanonical(raw,snapshot);
      syncStatus.applied++;
      return true;
    }catch(error){
      syncStatus.status="render-error";
      console.error("State reconciliation failed:",error);
      return false;
    }
  }

  window.addEventListener("storage",event=>{
    if(event.key === STORAGE_KEY || event.key === null) reconcileState();
  });
  window.addEventListener("pageshow",reconcileState);
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden) reconcileState();
  });
  window.addEventListener("focus",reconcileState);

  // The same command ID travels over both transports. Internal site-update
  // broadcasts remain independent of Operator authority.
  const ACK_KEY = scopedKey("command.ack.v1");
  const COMMAND_TTL_MS = 15000;
  const ACK_TIMEOUT_MS = 5000;
  const RECEIVED_COMMAND_LIMIT = 256;
  const internalIds = new Set();
  const commandResults = new Map();
  const pendingCommands = new Map();
  function isSiteCommand(cmd){ return cmd === SITE_UPDATE_COMMAND_CHECK || cmd === SITE_UPDATE_COMMAND_PROMPT; }
  function isOperatorCommand(cmd){ return cmd === "AD_ENDED" || /^OPERATOR_/.test(cmd); }
  function sendViaTransports(key,message){
    let count=0;
    try{ if(bc){ bc.postMessage(message); count++; } }catch(error){console.warn("Command broadcast unavailable:",error);}
    try{ localStorage.setItem(key,JSON.stringify(message)); count++; }catch(error){console.warn("Command storage transport unavailable:",error);}
    return count;
  }
  function receiveAck(ack){
    if(ack?.type !== "ACK" || ack.protocol !== 1 || !["applied","rejected","unknown","confirmation-required"].includes(ack.status)) return;
    const pending = pendingCommands.get(ack.id);
    if(!pending || ack.cmd !== pending.cmd || ack.owner !== pending.owner) return;
    if(ack.status==="confirmation-required" &&
       (typeof ack.challenge!=="string"||!ack.challenge||ack.challenge.length>200||
        typeof ack.summary!=="string"||!ack.summary||ack.summary.length>2000||
        !Number.isFinite(ack.expiresAt)))return;
    pending.finish(ack);
  }
  function deliverCommandMessage(d){
    if(!d || d.type !== "CMD" || typeof d.cmd !== "string") return;
    const id = typeof d.id === "string" && d.id.length <= 200 && d.id ? d.id : null;
    if(isSiteCommand(d.cmd)){
      if(id && internalIds.has(id)) return;
      if(id){
        internalIds.add(id);
        if(internalIds.size>RECEIVED_COMMAND_LIMIT) internalIds.delete(internalIds.values().next().value);
      }
      void handleInternalSiteUpdateCommand(d).catch(error=>console.warn("Site update command failed:",error));
      return;
    }
    if(!isOperatorCommand(d.cmd) || !hasOperatorOwnership() ||
        baselineOwnerSession !== getOperatorSession() || typeof _onCommand !== "function") return;
    if(d.protocol !== undefined && d.protocol !== 1) return;
    const modern = d.protocol === 1;
    // A stale target is never redirected to a newly acquired owner. Legacy
    // senders are accepted without a target but cannot get modern guarantees.
    if(modern && (!id || !ownerToken || d.owner !== ownerToken)) return;
    if(id && commandResults.has(id)){
      const prior=commandResults.get(id);
      if(modern && prior?.owner === ownerToken && prior.cmd === d.cmd) sendViaTransports(ACK_KEY,prior);
      return;
    }
    if(modern && (!Number.isFinite(d.at) || now()-d.at>COMMAND_TTL_MS || d.at-now()>COMMAND_TTL_MS)) return;
    // Fail closed rather than evict a still-live modern receipt and replay a
    // non-idempotent action. Expired receipts are safe to remove because old
    // modern messages fail the TTL check. Legacy IDs have only bounded dedup.
    for(const [key,receipt] of commandResults){
      if(now()-receipt.receivedAt>2*COMMAND_TTL_MS) commandResults.delete(key);
    }
    if(commandResults.size>=RECEIVED_COMMAND_LIMIT){
      if(modern) sendViaTransports(ACK_KEY,{type:"ACK",protocol:1,id,cmd:d.cmd,owner:ownerToken,status:"rejected",reason:"command capacity reached",revision:committedRevision,lineage:committedLineage});
      return;
    }
    let status="rejected",reason="no applicable change",confirmation=null;
    const before=committedRevision;
    const attemptsBefore=saveAttemptCount;
    try{
      const outcome=_onCommand(d);
      if(committedRevision>before){status="applied";reason="committed";}
      else if(saveAttemptCount!==attemptsBefore && persistence.save==="failed"){reason="state save failed";}
      else if(outcome?.status==="confirmation-required"){
        status="confirmation-required";reason="explicit approval required";
        confirmation={challenge:outcome.challenge,summary:outcome.summary,expiresAt:outcome.expiresAt};
      }else if(outcome?.status==="rejected"&&typeof outcome.reason==="string")reason=outcome.reason;
    }catch(error){
      if(committedRevision>before){status="applied";reason="committed; UI follow-up failed";}
      else {status="unknown";reason="command handler error";}
      console.error("Operator command failed:",error);
    }
    const ack={type:"ACK",protocol:1,id,cmd:d.cmd,owner:ownerToken,status,reason,revision:committedRevision,lineage:committedLineage,receivedAt:now(),...(confirmation||{})};
    if(id) commandResults.set(id,ack);
    if(modern) sendViaTransports(ACK_KEY,ack);
  }

  if(bc){
    bc.onmessage = (ev) => {
      const d = ev?.data || {};
      if(d.type === "STATE") reconcileState();
      else if(d.type === "ACK") receiveAck(d);
      else deliverCommandMessage(d);
    };
  }

  window.addEventListener("storage", (e) => {
    if(!e.newValue) return;
    try{
      if(e.key === COMMAND_KEY) deliverCommandMessage(JSON.parse(e.newValue));
      else if(e.key === ACK_KEY) receiveAck(JSON.parse(e.newValue));
    }catch(_){}
  });

  function publish(state, options = {}){
    const previousSavedAt = state.lastSavedAt;
    try{
      // Stamp save time (used by Operator status banner)
      state.lastSavedAt = now();
      saveState(state, options);
    }catch(e){
      state.lastSavedAt = previousSavedAt;
      console.error("Publish failed:", e);
      return false;
    }
    // The successful primary write already delivers the storage fallback.
    try{ if(bc) bc.postMessage({ type:"STATE", lineage:state.stateLineage, revision:state.stateRevision, payload: state }); }
    catch(e){ console.error("State broadcast failed:", e); }
    return true;
  }

  function sendCommand(cmd, payload, approval=null){
    const msg={type:"CMD",cmd:String(cmd||""),payload:payload===undefined?null:payload,id:uid("cmd"),at:now()};
    if(!isOperatorCommand(msg.cmd)){
      sendViaTransports(COMMAND_KEY,msg);
      return Promise.resolve({status:"sent",id:msg.id});
    }
    msg.protocol=1;
    try{msg.owner=localStorage.getItem(OWNER_TOKEN_KEY);}catch(_){msg.owner=null;}
    if(!msg.owner) return Promise.resolve({status:"unknown",id:msg.id,reason:"no active Operator address"});
    if(approval!==null){
      if(typeof approval?.challenge!=="string"||!approval.challenge||approval.challenge.length>200||
         typeof approval.owner!=="string"||approval.owner!==msg.owner){
        return Promise.resolve({status:"rejected",id:msg.id,reason:"Operator or confirmation changed; request again"});
      }
      msg.confirmation=approval.challenge;
    }
    if(pendingCommands.size>=64) return Promise.resolve({status:"rejected",id:msg.id,reason:"too many pending commands"});
    return new Promise(resolve=>{
      let timer;
      const finish=ack=>{
        clearTimeout(timer);
        pendingCommands.delete(msg.id);
        resolve(ack);
      };
      pendingCommands.set(msg.id,{cmd:msg.cmd,owner:msg.owner,finish});
      timer=setTimeout(()=>finish({status:"unknown",id:msg.id,reason:"acknowledgment timed out"}),ACK_TIMEOUT_MS);
      if(!sendViaTransports(COMMAND_KEY,msg)) finish({status:"unknown",id:msg.id,reason:"transport unavailable"});
    });
  }

  function subscribe(onState){
    _onState = onState;
    reconcileState();
  }

  function subscribeCommand(onCmd){
    _onCommand = onCmd;
  }

  // ---- Pure helpers ----
  function formatMMSS(ms){
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2,"0")}`;
  }

  function sanitizeText(s){
    return String(s ?? "").replace(/\s+/g," ").trim();
  }

  function hexToRgb(hex){
    const h = String(hex || "").trim().replace(/^#/, "");
    if(h.length === 3){
      const r = parseInt(h[0]+h[0], 16);
      const g = parseInt(h[1]+h[1], 16);
      const b = parseInt(h[2]+h[2], 16);
      return { r, g, b };
    }
    if(h.length !== 6) return null;
    const r = parseInt(h.slice(0,2), 16);
    const g = parseInt(h.slice(2,4), 16);
    const b = parseInt(h.slice(4,6), 16);
    if(Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }

  function rgbaFromHex(hex, a){
    const rgb = hexToRgb(hex);
    if(!rgb) return null;
    const alpha = Math.max(0, Math.min(1, Number(a)));
    return `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})`;
  }

  // ---- Accessibility helpers (forms) ----
  // Chrome DevTools will flag inputs without id/name and labels without a matching for=.
  // We don't submit these forms, but wiring improves autofill + keyboard/screen reader UX.
  function ensureFormA11y(root){
    try{
      const r = root || document;
      if(!r || !r.querySelectorAll) return;

      let autoN = 0;
      const makeId = () => `omjn_auto_${Date.now().toString(36)}_${(++autoN)}`;

      const labels = Array.from(r.querySelectorAll("label"));
      const labelFor = new Map();
      for(const lab of labels){
        const f = (lab.getAttribute("for") || "").trim();
        if(f) labelFor.set(f, lab);
      }

      const controls = Array.from(r.querySelectorAll("input, select, textarea"))
        .filter(el => {
          if(el.tagName === "INPUT"){
            const t = String(el.getAttribute("type") || "text").toLowerCase();
            if(["button","submit","reset"].includes(t)) return false;
          }
          return true;
        });

      for(const el of controls){
        if(el.tagName === "INPUT" && String(el.getAttribute("type") || "").toLowerCase() === "hidden") continue;

        if(!el.id && !el.name){
          const id = makeId();
          el.id = id;
          el.name = id;
        }else if(el.id && !el.name){
          el.name = el.id;
        }else if(!el.id && el.name){
          // Avoid collisions with repeated names
          const existing = (document && document.getElementById) ? document.getElementById(el.name) : null;
          el.id = existing ? makeId() : el.name;
        }

        const hasForLabel = !!(el.id && labelFor.has(el.id));
        const nestedLabel = !!(el.closest && el.closest("label"));
        if(!hasForLabel && !nestedLabel){
          if(!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")){
            const ph = String(el.getAttribute("placeholder") || "").trim();
            if(ph) el.setAttribute("aria-label", ph);
          }
        }
      }

      // Wire labels that are visually adjacent to a control.
      for(const lab of labels){
        if((lab.getAttribute("for") || "").trim()) continue;
        if(lab.querySelector("input, select, textarea")) continue; // nesting already associates

        let target = null;
        const parent = lab.parentElement;
        if(parent){
          const cand = Array.from(parent.querySelectorAll("input, select, textarea"))
            .find(el => !lab.contains(el));
          target = cand || null;
        }
        if(!target){
          const next = lab.nextElementSibling;
          if(next && /^(INPUT|SELECT|TEXTAREA)$/.test(next.tagName)) target = next;
        }
        if(target){
          if(!target.id) target.id = makeId();
          if(!target.name) target.name = target.id;
          lab.setAttribute("for", target.id);
          labelFor.set(target.id, lab);
        }
      }
    }catch(_){ }
  }

  function applyThemeToDocument(doc, state){
    try{
      const root = doc?.documentElement;
      if(!root) return;

      const vars = state?.settings?.theme?.vars || {};
      for(const [k,v] of Object.entries(vars)){
        if(v) root.style.setProperty(`--${k}`, v);
      }

      const card = state?.settings?.theme?.viewerCard || { hex:"#000000", opacity:0.9 };
      const cardBg = rgbaFromHex(card.hex, card.opacity) || "rgba(0,0,0,.90)";
      root.style.setProperty("--card-bg", cardBg);

      const cues = state?.settings?.viewerCues || {};
      const warnBg = rgbaFromHex(cues.warnHex || "#00c2ff", cues.warnAlpha ?? 0.12) || "rgba(0, 180, 255, .12)";
      const finalBg = rgbaFromHex(cues.finalHex || "#2dd4bf", cues.finalAlpha ?? 0.18) || "rgba(0, 220, 200, .18)";
      const overBg = rgbaFromHex(cues.overtimeHex || "#ff0000", cues.overtimeAlpha ?? 0.85) || "rgba(255,0,0,.85)";

      root.style.setProperty("--pulse-warn-bg", warnBg);
      root.style.setProperty("--pulse-final-bg", finalBg);
      root.style.setProperty("--overtime-flash-bg", overBg);

      const warnDur = (Number(cues.warnDurSec) || 3.2);
      const finalDur = (Number(cues.finalDurSec) || 1.4);
      root.style.setProperty("--pulse-warn-dur", `${warnDur}s`);
      root.style.setProperty("--pulse-final-dur", `${finalDur}s`);
    }catch(_){}
  }

  function getSiteVersion(){
    return siteVersionBaseline || "";
  }

  function getLatestSiteVersion(){
    return siteVersionLatest || siteVersionBaseline || "";
  }

  function checkForSiteUpdateNow(){
    return checkForSiteUpdate({ reason: "manual" });
  }

  // Phase 4B.1: appearance is local workspace data, never canonical show state.
  function initWorkspaceAppearance(){
    const body=document.body;
    if(!body?.matches(".operatorPage, .soundboardPage"))return;
    const control=document.getElementById("workspaceTheme");
    const status=document.getElementById("workspaceThemeStatus");
    const key=scopedKey("workspace.appearance.v1");
    const normalize=value=>value==="light"?"light":"dark";
    let current="dark";
    function apply(value){
      current=normalize(value);
      body.dataset.workspaceTheme=current;
      if(control)control.value=current;
    }
    function restore(){
      try{
        const raw=localStorage.getItem(key);
        let value=null;
        try{value=JSON.parse(raw||"null");}catch(_){}
        apply(value?.version===1?value.theme:"dark");
        if(status)status.textContent="Workspace appearance is independent of Viewer settings.";
      }catch(_){
        if(status)status.textContent="Workspace storage is unavailable; using the current appearance.";
      }
    }
    restore();
    if(control)control.addEventListener("change",()=>{
      const next=normalize(control.value);
      try{
        localStorage.setItem(key,JSON.stringify({version:1,theme:next}));
        apply(next);
        if(status)status.textContent="Workspace appearance saved.";
      }catch(_){
        apply(current);
        if(status)status.textContent="Could not save appearance; previous setting retained.";
      }
    });
    window.addEventListener("storage",event=>{if(event.key===key||event.key===null)restore();});
    window.addEventListener("pageshow",restore);
    window.addEventListener("focus",restore);
  }

  initWorkspaceAppearance();
  initSiteUpdatePrompt();
  initTabDiagnostics();
  initClockMonitoring();


  return {
    appScope: APP_SCOPE, scopedKey, isAdSlotType, isAllStarJamSlotType, ensureFormA11y,
    uid, defaultState, loadState, saveState, publish, subscribe, sendCommand, subscribeCommand,
    prepareImportedState, getPersistenceStatus, getSyncStatus, reconcileState,
    requestOperatorOwnership, releaseOperatorOwnership, hasOperatorOwnership, getOperatorOwnershipStatus,
    getOperatorSession, isOperatorSession, getCommittedRevision, getCommittedStateIdentity,
    getSlotType, effectiveMinutes, getSlotOriginalScheduledDurationMs, getSlotScheduleAdjustmentMs, getSlotEffectiveScheduledDurationMs, displaySlotTypeLabel, normalizeSlot,
    // House Band
    houseBandInstrumentOptions, houseBandCategories,
    normalizeHouseBandMember, houseBandMemberLabel,
    houseBandCategoryKeyForInstrumentId, houseBandCategoryKeyForMember,
    ensureHouseBandQueues, addHouseBandMember, removeHouseBandMember,
    rotateHouseBandMemberToEnd, rotateHouseBandTopToEnd, reorderHouseBandCategory, getHouseBandTopPerCategory,
    getHouseBandRosterByCategory,
    allHouseBandMembers, findHouseBandMemberById, getHouseBandFeaturedForSlot,
    houseBandInstrumentLabelForMember, houseBandMembersInCategory, houseBandActiveMembersByCategory, houseBandSuggestedInCategory,
    reorderHouseBandCategorySelectedWithSuggestedNext, buildHouseBandLineupFromSelections,

    

    computeNextTwo, computeNextThree, computeCurrent, computeTimer, getWarningPhase, updateWarningOutline, clearWarningOutline,
    openAssetDB, putAsset, getAsset, listAssetKeys, deleteAsset, compressImageFile, mediaReferences,
    showArchiveCodec, freezeArchiveShow, prepareSafeArchiveRestore, stageArchiveAssets, restoreShowArchive, getStorageCapacity,
    formatMMSS, sanitizeText, applyThemeToDocument,
    getSiteVersion, getLatestSiteVersion,
    getSiteUpdateStatus, checkForSiteUpdateNow, resetSiteUpdateDismissal, promptOpenTabsToRefresh,
    getLoadedReleaseSource, getTabDiagnostics, setTabDiagnosticProvider, getRefreshSafety, setRefreshGuard,
    sampleClock, getClockStatus, acknowledgeClockIssue, timerAnchor, captureHistorySnapshot, prepareHistoryTimer
  };
})();
