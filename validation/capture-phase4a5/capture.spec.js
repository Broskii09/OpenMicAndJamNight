// E02-02 only. Approved A0 Evidence-Gate Amendment v1.0.
// Preserve historical capture attempts in Git history. No application, CI YAML,
// deployment or certification edits. No E01/E02-01 repeat, E02-03/04, E03/E04.
const {test,expect}=require("@playwright/test");
const fs=require("node:fs"),path=require("node:path");
const OUT=process.env.OMJN_CAPTURE_OUT;
if(!OUT||!path.isAbsolute(OUT))throw Error("Missing isolated evidence directory");
fs.mkdirSync(OUT,{recursive:true});
const write=(name,obj)=>fs.writeFileSync(path.join(OUT,name+".json"),JSON.stringify(obj,null,2)+"\n");
const SOURCE="6a6d60830f68df242c5fcadb0acb178aabeb9058";
const HOST="c3c56e9a2efa67973799e2392daed25fa155e051";
const SCOPE="openmicandjamnight-test";
const BASE="http://127.0.0.1:3010/OpenMicAndJamNight/TEST/";
const START=1440, HEIGHT=900;
const LIMIT=5000, NATIVE=4500;
const rowSel=id=>'.queueItem[data-id="'+id+'"]';
const activeSel=rowSel("qa-next"),deckSel=rowSel("qa-deck"),liveSel=rowSel("qa-live");
const historySel="#queue .doneDetails > summary";
// Scope compact diagnostics to this test only. Existing workflow remains byte-identical.
// No continuous trace/screencast: preserve named screenshots, geometry and real action errors.
test.use({viewport:{width:START,height:HEIGHT},actionTimeout:NATIVE,navigationTimeout:NATIVE,
  trace:"off",screenshot:"off",acceptDownloads:false,serviceWorkers:"block"});
async function bounded(fn){
 let timer;
 try{return await Promise.race([Promise.resolve().then(fn),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("5000ms diagnostic step ceiling exceeded")),LIMIT)})]);}
 finally{clearTimeout(timer);}
}
async function state(p){
 return p.evaluate(()=>{
  const s=OMJN.loadState();
  return {source:OMJN.getLoadedReleaseSource(),scope:OMJN.appScope,
    phase:s.phase,revision:s.stateRevision,current:s.currentSlotId,timer:s.timer,
    paperCount:s.operatorPrefs.paperSlotCount,retired:s.operatorPrefs.retiredPaperSlots||[],
    queue:s.queue};
 });
}
async function assetEvidence(p){
 return p.evaluate(async ()=>{
  const ids=["a0-image","a0-video","e02-no-show-image"];
  const result=[];
  for(const id of ids){
   const blob=await OMJN.getAsset(id);
   if(!blob){result.push({id,exists:false});continue}
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()))).map(n=>n.toString(16).padStart(2,"0")).join("");
   result.push({id,exists:true,size:blob.size,type:blob.type,sha256:hash});
  }
  return result;
 });
}
// Read-only geometry; top hit must be target or a descendant, not an ancestor.
// Report per-control intersection separately from actual unobstructed sampled points.
async function measure(p,selectors){
 return p.evaluate(selectors=>{
  const round=n=>Math.round(n*100)/100;
  const rect=e=>{const r=e.getBoundingClientRect();return {x:round(r.x),y:round(r.y),w:round(r.width),h:round(r.height),right:round(r.right),bottom:round(r.bottom)}};
  const desc=e=>e?{tag:e.tagName,id:e.id||null,classes:typeof e.className==="string"?e.className:"",
    row:e.closest("[data-id]")?.dataset.id??null,paper:e.closest("[data-paper-slot]")?.dataset.paperSlot??null}:null;
  const info=e=>{
   const r=rect(e),c=getComputedStyle(e),ancestors=[];
   const rendered=!!(r.w&&r.h&&e.getClientRects().length&&c.visibility!=="hidden"&&c.display!=="none"&&!e.closest("[hidden]"));
   let x1=Math.max(0,r.x),y1=Math.max(0,r.y),x2=Math.min(innerWidth,r.right),y2=Math.min(innerHeight,r.bottom);
   for(let a=e.parentElement;a;a=a.parentElement){
    const ac=getComputedStyle(a),ar=a.getBoundingClientRect();
    const ax=/^(hidden|clip|auto|scroll|overlay)$/.test(ac.overflowX),ay=/^(hidden|clip|auto|scroll|overlay)$/.test(ac.overflowY);
    if(ax){x1=Math.max(x1,ar.left+a.clientLeft);x2=Math.min(x2,ar.left+a.clientLeft+a.clientWidth)}
    if(ay){y1=Math.max(y1,ar.top+a.clientTop);y2=Math.min(y2,ar.top+a.clientTop+a.clientHeight)}
    if(ax||ay||a.id==="queue"||a.classList.contains("queueItem"))ancestors.push({...desc(a),rect:rect(a),
      overflow:[ac.overflowX,ac.overflowY],scroll:[a.scrollLeft,a.scrollTop],
      client:[a.clientWidth,a.clientHeight],extent:[a.scrollWidth,a.scrollHeight],
      opacity:ac.opacity,position:ac.position,zIndex:ac.zIndex,pointerEvents:ac.pointerEvents});
   }
   const points=[];
   if(rendered&&x2>x1&&y2>y1)for(const fx of [.2,.5,.8])for(const fy of [.2,.5,.8]){
    const x=x1+(x2-x1)*fx,y=y1+(y2-y1)*fy,hit=document.elementFromPoint(x,y);
    points.push({x:round(x),y:round(y),recipient:desc(hit),receives:!!(hit&&(e===hit||e.contains(hit)))});
   }
   return {...desc(e),name:(e.getAttribute("aria-label")||e.getAttribute("title")||e.textContent||"").trim().slice(0,100),
     role:e.getAttribute("role"),type:e.getAttribute("type"),disabled:!!e.disabled||e.getAttribute("aria-disabled")==="true"||!!e.closest("[inert]"),
     focused:e===document.activeElement,tabIndex:e.tabIndex,rendered,rect:r,
     inViewport:rendered&&r.right>0&&r.bottom>0&&r.x<innerWidth&&r.y<innerHeight,
     clippedIntersection:{x:round(x1),y:round(y1),w:round(Math.max(0,x2-x1)),h:round(Math.max(0,y2-y1))},
     sampleReceives:points.filter(p=>p.receives).length,points,ancestors,
     client:[e.clientWidth,e.clientHeight],content:[e.scrollWidth,e.scrollHeight],font:c.fontSize,
     pointerEvents:c.pointerEvents,overflow:[c.overflowX,c.overflowY]};
  };
  const rows=selectors.flatMap(selector=>Array.from(document.querySelectorAll(selector)).map(row=>({
    selector,row:info(row),text:(row.innerText||row.textContent||'').trim().slice(0,1500),controls:Array.from(row.querySelectorAll("button,input,select,textarea,[draggable=true],[role=button]")).map(info)
  })));
  const a=document.activeElement;
  return {source:OMJN.getLoadedReleaseSource(),scope:OMJN.appScope,viewport:[innerWidth,innerHeight],
    document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],windowScroll:[scrollX,scrollY],
    queueScroll:[document.querySelector("#queue")?.scrollLeft,document.querySelector("#queue")?.scrollTop],
    ownership:document.body.dataset.operatorOwnership,theme:document.body.dataset.workspaceTheme,
    phase:OMJN.loadState().phase,revision:OMJN.loadState().stateRevision,historyExpanded:document.querySelector('#queue .doneDetails')?.open??null,
    focus:{...desc(a),type:a?.getAttribute("type")??null,insideEditor:!!a?.closest("[data-inline-edit-root]")},
    rows};
 },selectors);
}

async function buildFixture(p){
 const videoSource=fs.readFileSync(path.join(__dirname,"omjn-special-slots.spec.js"),"utf8");
 const video64=videoSource.match(/await setup\(page,"(GkXf[^"]+)"\)/)?.[1];if(!video64)throw Error("Pinned synthetic VP8 fixture missing");
 const result=await p.evaluate(async video64=>{
  const s=OMJN.defaultState();s.showTitle="A0 synthetic baseline — no user data";
  s.operatorPrefs.paperSlotCount=12;s.operatorPrefs.enableSponsorAdSlots=true;
  const image=document.createElement("canvas");image.width=640;image.height=360;const x=image.getContext("2d");
  x.fillStyle="#284d78";x.fillRect(0,0,640,360);x.fillStyle="#e7eefb";x.font="bold 32px sans-serif";x.fillText("SYNTHETIC QA MEDIA",60,180);
  const blob=await new Promise(resolve=>image.toBlob(resolve,"image/png"));await OMJN.putAsset("a0-image",blob);await OMJN.putAsset("e02-no-show-image",blob);
  await OMJN.putAsset("a0-video",new Blob([Uint8Array.from(atob(video64),c=>c.charCodeAt(0))],{type:"video/webm"}));
  const m=(id,name,instrumentId)=>({id,name,instrumentId,active:true,skillTags:["QA"]});
  s.houseBandQueues.drums=[m("h1","QA Drummer","drums"),m("h2","QA Drummer Two","drums")];
  s.houseBandQueues.guitar=[m("h3","QA Guitarist","guitar")];s.houseBandQueues.vocals=[m("h4","QA Vocalist","vocals")];
  const ordinary=(id,displayName,slotTypeId,paperSlotNumber,extra={})=>({id,displayName,slotTypeId,paperSlotNumber,status:"QUEUED",createdAt:Date.now(),minutesOverride:15,notes:"",...extra});
  const special=(id,displayName,slotTypeId,afterPaperSlotNumber,extra={})=>({id,displayName,slotTypeId,afterPaperSlotNumber,status:"QUEUED",createdAt:Date.now(),...extra});
  s.queue=[
   ordinary("qa-live","QA James Miller","musician",1,{notes:"Synthetic setup note",media:{imageAssetId:"a0-image",mediaLayout:"IMAGE_ONLY"}}),
   ordinary("qa-next","QA Sarah Davis — long performer name for geometry","musician",2,{notes:"Synthetic notes"}),
   ordinary("qa-deck","QA Michael Brooks","comedian",3,{minutesOverride:5}),
   special("qa-hb","House Band","houseband",3,{hbSelections:{},hbLineup:[]}),
   ordinary("qa-hole","QA Amanda Wilson","poetry",4),
   special("qa-im","Intermission","intermission",4,{minutesOverride:5,intermissionMessage:"SYNTHETIC INTERMISSION"}),
   special("qa-ad","QA Graphic Ad","ad_graphic",4,{minutesOverride:0,ad:{kind:"graphic",source:"upload",assetId:"a0-image"}}),
   special("qa-video","QA Video Ad","ad_video",4,{minutesOverride:0,ad:{kind:"video",source:"upload",assetId:"a0-video",loop:false,audioOn:false}}),
   special("qa-jam","ALL STAR JAM","allstarjam",4,{featuredPerformersText:"QA James, QA Sarah"}),
   ordinary("qa-done","QA Completed","musician",9,{status:"DONE",completedAt:Date.now()-180000,actualEndedAt:Date.now()-180000,actualDurationMs:600000,actualWallDurationMs:600000}),
   ordinary("qa-no","QA No-show","musician",10,{status:"SKIPPED",noShow:true,completedAt:Date.now()-120000,actualEndedAt:Date.now()-120000,actualDurationMs:0,actualWallDurationMs:0,notes:"Synthetic no-show asset preservation QA",media:{imageAssetId:"e02-no-show-image",mediaLayout:"IMAGE_ONLY"}}),
   ordinary("qa-removed","QA Deleted","musician",11,{status:"SKIPPED",queueRemoved:true,removedPaperSlotNumber:11,completedAt:Date.now()-60000,actualEndedAt:Date.now()-60000})
  ];
  return s;
 },video64);
 return result;
}




test("E02-02 only: constrained split queue, native Move prompt and keyboard move, completed history and no-show Re-queue",async({page:p,context})=>{
 test.setTimeout(120000);
 const journal={scenario:"E02-02",source:SOURCE,host:HOST,scope:SCOPE,captureCommit:process.env.GITHUB_SHA||null,
  run:process.env.GITHUB_RUN_ID||null,attempt:process.env.GITHUB_RUN_ATTEMPT||null,
  playwright:require("@playwright/test/package.json").version,browser:"chromium",targetViewport:[960,1080],
  stepCeilingMs:LIMIT,nativeTimeoutMs:NATIVE,priorPairsReused:29,limitedBL04Retained:true,
  fixtureAdditions:"Synthetic completed timestamps, done duration, no-show notes and dedicated image asset; no actual show data",
  status:"incomplete",steps:[],observations:[],errors:[],warnings:[],dialogs:[],blocked:[],keyboardPath:[]};
 let allowedDialog=null,failed=null;
 const persist=()=>write("E02-02-summary",journal);
 persist();
 p.on("pageerror",e=>{journal.errors.push(String(e.message).slice(0,1500));persist()});
 p.on("console",m=>{if(["warning","error"].includes(m.type())&&journal.warnings.length<50)journal.warnings.push({type:m.type(),message:m.text().slice(0,400)})});
 p.on("dialog",async d=>{
  const expected=allowedDialog;allowedDialog=null;
  const ok=!!expected&&d.type()===expected.type&&expected.message.test(d.message())&&
    (expected.defaultValue===undefined||d.defaultValue()===expected.defaultValue);
  const record={type:d.type(),message:d.message().slice(0,500),defaultValue:d.defaultValue(),expected:ok,
   disposition:ok&&expected.accept?"accepted synthetic Start":"dismissed"};
  journal.dialogs.push(record);
  try{if(ok&&expected.accept)await d.accept();else await d.dismiss()}
  catch(e){journal.errors.push("Native dialog handling: "+String(e))}
  persist();
 });
 async function step(name,fn){
  const t=Date.now(),r={name,startedAt:new Date(t).toISOString(),status:"running"};
  journal.steps.push(r);persist();
  try{
   const value=await bounded(fn);
   if(journal.errors.length)throw Error("Unexpected page exception; stop on material failure");
   if(journal.dialogs.some(d=>!d.expected))throw Error("Unexpected native dialog; stop on material failure");
   r.status="passed";return value;
  }catch(e){r.status="failed";r.error=String(e.stack||e).slice(0,12000);throw e}
  finally{r.durationMs=Date.now()-t;persist();console.log("E02_STEP "+JSON.stringify(r))}
 }
 const masks=()=>[p.locator("#sbApiKey"),p.locator("#sbFolder")];
 async function capture(name,selectors){
  const data=await step(name+" geometry",()=>measure(p,selectors));
  expect(data.source).toBe(SOURCE);expect(data.scope).toBe(SCOPE);expect(data.viewport).toEqual([960,1080]);
  write(name,data);
  const brief={name,focus:data.focus,scroll:data.windowScroll,queueScroll:data.queueScroll,revision:data.revision,
   historyExpanded:data.historyExpanded,rows:data.rows.map(r=>({selector:r.selector,text:r.text,rect:r.row.rect,
    rowHits:r.row.sampleReceives,controls:r.controls.filter(c=>c.rendered).map(c=>({
     name:c.name,classes:c.classes,rect:c.rect,disabled:c.disabled,inViewport:c.inViewport,sampleReceives:c.sampleReceives,
     focused:c.focused,tabIndex:c.tabIndex,client:c.client,content:c.content}))}))};
  journal.observations.push(brief);persist();
  console.log("E02_OBSERVATION "+JSON.stringify(brief));
  await step(name+" screenshot",()=>p.screenshot({path:path.join(OUT,name+".png"),mask:masks(),caret:"hide",timeout:NATIVE}));
  return data;
 }
 const row=p.locator(activeSel),deck=p.locator(deckSel),live=p.locator(liveSel);
 const move=row.locator(".qActionMoveNum"),down=row.locator(".qActionDown");
 const details=p.locator("#queue .doneDetails"),summary=p.locator(historySel);
 const done=id=>details.locator(rowSel(id));
 const rq=id=>done(id).getByRole("button",{name:"Re-queue",exact:true});
 const slot=(s,id)=>s.queue.find(q=>q.id===id);
 const sameLive=(after,before)=>{
  expect(after.phase).toBe("LIVE");expect(after.current).toBe("qa-live");
  expect(after.timer).toEqual(before.timer);expect(slot(after,"qa-live")).toEqual(slot(before,"qa-live"));
 };
 const historyIds=s=>s.queue.filter(q=>["DONE","SKIPPED"].includes(q.status)).map(q=>q.id);
 async function tabTo(target,label){
  // Actual Tab navigation; never programmatic DOM activation or forced focus.
  // Traversal is bounded to at most six native key presses inside the disclosure.
  await step(label,async()=>{
   for(let k=0;k<6;k++){
    await p.keyboard.press("Tab");
    const focus=await p.evaluate(()=>{
     const a=document.activeElement;
     return {tag:a?.tagName,id:a?.id||null,classes:typeof a?.className==="string"?a.className:"",
      text:(a?.textContent||"").trim().slice(0,80),row:a?.closest("[data-id]")?.dataset.id||null,
      inHistory:!!a?.closest("#queue .doneDetails")};
    });
    journal.keyboardPath.push({label,...focus});persist();
    if(await target.evaluate(e=>e===document.activeElement,{},{timeout:1000}))return;
    if(!focus.inHistory)throw Error("Tab left completed disclosure before intended control");
   }
   throw Error("Target not reached through bounded history Tab traversal");
  });
  await step(label+" focus assertion",()=>expect(target).toBeFocused({timeout:NATIVE}));
 }
 try{
  await step("block all external requests",()=>context.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.origin==="http://127.0.0.1:3010"&&(u.pathname.startsWith("/OpenMicAndJamNight/TEST/")||u.pathname==="/OpenMicAndJamNight/"))return route.continue();
   const k=u.origin+u.pathname;if(!journal.blocked.includes(k)&&journal.blocked.length<50)journal.blocked.push(k);
   return route.abort();
  }));
  await step("navigate accepted loopback Operator",()=>p.goto(BASE+"operator.html",{waitUntil:"domcontentloaded",timeout:NATIVE}));
  await step("verify runtime source, scope and readiness",()=>p.waitForFunction(({source,scope})=>typeof OMJN!=="undefined"&&
    typeof OMJN.getLoadedReleaseSource==="function"&&OMJN.getLoadedReleaseSource()===source&&OMJN.appScope===scope,
    {source:SOURCE,scope:SCOPE},{timeout:NATIVE}));
  await step("verify active Operator ownership",()=>expect(p.locator("body")).toHaveAttribute("data-operator-ownership","active",{timeout:NATIVE}));
  const fixture=await step("prepare isolated prior fixture plus synthetic history media",()=>buildFixture(p));
  await step("validated synthetic JSON import",()=>p.locator("#importFile").setInputFiles({name:"e02-02-fixture.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))},{timeout:NATIVE}));
  await step("verify imported show",()=>expect.poll(()=>p.evaluate(()=>({title:OMJN.loadState().showTitle,phase:OMJN.loadState().phase})),{timeout:NATIVE}).toEqual({title:fixture.showTitle,phase:fixture.phase}));
  allowedDialog={type:"confirm",message:/^Start now:/,accept:true};
  await step("native Start on disposable synthetic show (desktop setup only)",()=>p.locator("#btnStart").click({timeout:NATIVE}));
  await step("verify synthetic LIVE and expected Start confirmation",async()=>{
   await expect(p.locator("#statusBanner")).toContainText("Phase: LIVE",{timeout:NATIVE});
   expect(journal.dialogs.filter(d=>d.type==="confirm"&&d.expected)).toHaveLength(1);
  });
  await step("set sole split diagnostic viewport",()=>p.setViewportSize({width:960,height:1080}));
  const initial=await step("baseline canonical queue and timer anchor",()=>state(p));
  const assetsBefore=await step("read actual synthetic asset hashes before transactions",()=>assetEvidence(p));
  journal.baseline=initial;journal.assetsBefore=assetsBefore;persist();
  await step("verify fixture and legal movement targets",async()=>{
   expect(initial.phase).toBe("LIVE");expect(initial.current).toBe("qa-live");expect(initial.paperCount).toBe(12);
   expect(slot(initial,"qa-live").paperSlotNumber).toBe(1);
   expect(slot(initial,"qa-next").paperSlotNumber).toBe(2);
   expect(slot(initial,"qa-deck").paperSlotNumber).toBe(3);
   expect(slot(initial,"qa-next").status).toBe("QUEUED");expect(slot(initial,"qa-deck").status).toBe("QUEUED");
   expect(historyIds(initial)).toEqual(["qa-done","qa-no","qa-removed"]);
   expect(slot(initial,"qa-no").noShow).toBe(true);
   expect(slot(initial,"qa-no").media.imageAssetId).toBe("e02-no-show-image");
   expect(assetsBefore.every(a=>a.exists&&a.size>0&&a.sha256.length===64)).toBe(true);
   await expect(live.locator(".qActionUp")).toBeDisabled({timeout:1200});
   await expect(live.locator(".qActionDown")).toBeDisabled({timeout:1200});
   await expect(live.locator(".dragHandle")).toHaveAttribute("aria-disabled","true",{timeout:1200});
  });
  // Existing Move # dialog semantics already certified. Open exactly once and dismiss.
  await step("reveal existing eligible Move # button",()=>move.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-02-before-move-prompt",[activeSel,deckSel,liveSel]);
  allowedDialog={type:"prompt",message:/^Move "QA Sarah Davis .+long performer name for geometry" to Open Slot number:$/,defaultValue:"2",accept:false};
  await step("one native Move # click and dismiss actual prompt",()=>move.click({timeout:NATIVE}));
  const canceled=await step("read state after canceled prompt",()=>state(p));
  await step("verify expected prompt and zero canonical mutation",()=>{
   expect(journal.dialogs.filter(d=>d.type==="prompt"&&d.expected)).toHaveLength(1);
   expect(canceled).toEqual(initial);
  });
  journal.afterCanceledPrompt=canceled;persist();
  await capture("E02-02-after-move-cancel",[activeSel]);
  // Exercise existing alternate keyboard-capable Down path, not drag or Move # swap.
  await step("reveal eligible Down button",()=>down.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await step("Down native actionability trial",()=>down.click({trial:true,timeout:NATIVE}));
  await step("focus Down for keyboard activation",()=>down.focus({timeout:NATIVE}));
  await step("verify Down keyboard focus",()=>expect(down).toBeFocused({timeout:NATIVE}));
  await capture("E02-02-down-focus",[activeSel]);
  await step("one native keyboard Enter on Down",()=>p.keyboard.press("Enter"));
  const moved=await step("read state after movement",()=>state(p));
  journal.afterMove=moved;persist();
  await step("verify exact two-paper swap, order and live floor",()=>{
   const expected=initial.queue.map(q=>q.id==="qa-next"?{...q,paperSlotNumber:3}:q.id==="qa-deck"?{...q,paperSlotNumber:2}:q);
   const a=expected.findIndex(q=>q.id==="qa-next"),b=expected.findIndex(q=>q.id==="qa-deck");
   [expected[a],expected[b]]=[expected[b],expected[a]];
   expect(moved.queue).toEqual(expected);
   expect(moved.revision).toBe(initial.revision+1);expect(moved.paperCount).toBe(initial.paperCount);
   expect(moved.retired).toEqual(initial.retired);sameLive(moved,initial);
   expect(historyIds(moved)).toEqual(historyIds(initial));
  });
  await capture("E02-02-after-down",[activeSel,deckSel,liveSel]);
  // Actual disclosure and keyboard traversal across the three existing history variants.
  await step("reveal completed history disclosure",()=>summary.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await step("verify initial closed disclosure and count three",async()=>{
   await expect(summary).toContainText("Completed / No Show / Deleted",{timeout:1200});
   await expect(summary).toContainText("3",{timeout:1200});
   expect(await details.evaluate(e=>e.open)).toBe(false);
  });
  await capture("E02-02-history-collapsed",[historySel]);
  await step("native completed-history disclosure click",()=>summary.click({timeout:NATIVE}));
  await step("verify expanded disclosure and focus",async()=>{
   expect(await details.evaluate(e=>e.open)).toBe(true);
   await expect(summary).toBeFocused({timeout:1200});
   expect(await state(p)).toEqual(moved);
  });
  for(const [id,role] of [["qa-done","DONE"],["qa-no","NO-SHOW"],["qa-removed","DELETED"]]){
   await tabTo(rq(id),"native Tab traversal to "+id+" Re-queue");
   await step("reveal "+id+" history row",()=>rq(id).scrollIntoViewIfNeeded({timeout:NATIVE}));
   await step("verify "+id+" status and immovable history controls",async()=>{
    await expect(done(id).locator(".qRole")).toHaveText(role,{timeout:1000});
    await expect(done(id).locator(".qActionUp")).toBeDisabled({timeout:1000});
    await expect(done(id).locator(".qActionDown")).toBeDisabled({timeout:1000});
    await expect(done(id).locator(".dragHandle")).toHaveAttribute("aria-disabled","true",{timeout:1000});
   });
   await capture("E02-02-history-"+id,[rowSel(id),historySel]);
   await step(id+" Re-queue native actionability trial only",()=>rq(id).click({trial:true,timeout:NATIVE}));
  }
  const before=await step("read state before authorized synthetic no-show Re-queue",()=>state(p));
  expect(before).toEqual(moved);
  journal.beforeRequeue=before;persist();
  const expectedNumber=Math.max(before.paperCount,...before.queue.filter(q=>!["DONE","SKIPPED"].includes(q.status)).map(q=>q.paperSlotNumber||0))+1;
  await step("reveal no-show Re-queue for one authorized activation",()=>rq("qa-no").scrollIntoViewIfNeeded({timeout:NATIVE}));
  await step("one native no-show Re-queue click",()=>rq("qa-no").click({timeout:NATIVE}));
  const after=await step("read committed re-queue state",()=>state(p));
  journal.afterRequeue=after;journal.expectedRequeuePaper=expectedNumber;persist();
  await step("verify re-queue identity, next paper, history and live preservation",()=>{
   const old=slot(before,"qa-no"),restored=slot(after,"qa-no");
   expect(restored).toEqual({...old,status:"QUEUED",completedAt:null,actualEndedAt:null,actualDurationMs:null,
    actualWallDurationMs:null,noShow:false,queueRemoved:false,removedPaperSlotNumber:null,isPlaceholder:false,paperSlotNumber:expectedNumber});
   expect(expectedNumber).toBe(13);expect(after.paperCount).toBe(13);expect(after.revision).toBe(before.revision+1);
   expect(after.retired).toEqual(before.retired);sameLive(after,before);
   expect(historyIds(after)).toEqual(["qa-done","qa-removed"]);
   const oldIds=new Set(before.queue.map(q=>q.id));
   const added=after.queue.filter(q=>!oldIds.has(q.id));
   expect(added).toHaveLength(1);expect(added[0]).toMatchObject({status:"EMPTY",isPlaceholder:true,paperSlotNumber:10});
   expect(after.queue.filter(q=>q.id!=="qa-no"&&oldIds.has(q.id))).toEqual(before.queue.filter(q=>q.id!=="qa-no"));
   expect(after.queue.filter(q=>q.id==="qa-no")).toHaveLength(1);
   const active=after.queue.filter(q=>!["DONE","SKIPPED"].includes(q.status));
   expect(active.at(-1).id).toBe("qa-no");
   expect(after.queue.length).toBe(before.queue.length+1);
  });
  const assetsAfter=await step("read actual synthetic assets after re-queue",()=>assetEvidence(p));
  await step("verify unchanged asset bytes and references",()=>{
   expect(assetsAfter).toEqual(assetsBefore);
   expect(slot(after,"qa-no").media).toEqual(slot(before,"qa-no").media);
  });
  journal.assetsAfter=assetsAfter;persist();
  await step("verify history disclosure retained with two records",async()=>{
   await expect(summary).toContainText("2",{timeout:1500});
   expect(await details.evaluate(e=>e.open)).toBe(true);
   expect(await done("qa-no").count()).toBe(0);
   await expect(p.locator(rowSel("qa-no"))).toHaveAttribute("data-paper-slot","13",{timeout:1500});
  });
  await capture("E02-02-requeue-result",[rowSel("qa-no"),historySel]);
  await step("reveal restored synthetic performer",()=>p.locator(rowSel("qa-no")).scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-02-restored-row",[rowSel("qa-no"),'.queueItem.paperSlotEmpty[data-paper-slot="10"]']);
  journal.status="passed";
 }catch(e){
  failed=e;journal.status="failed";journal.failure=String(e.stack||e).slice(0,12000);persist();
  // No action retry; retain independent earlier observations and compact failure evidence.
  try{write("E02-02-failure-geometry",await bounded(()=>measure(p,[activeSel,deckSel,liveSel,historySel,rowSel("qa-done"),rowSel("qa-no"),rowSel("qa-removed")])))}catch(x){journal.failureGeometryError=String(x)}
  try{await bounded(()=>p.screenshot({path:path.join(OUT,"E02-02-failure.png"),mask:masks(),caret:"hide",timeout:NATIVE}))}catch(x){journal.failureScreenshotError=String(x)}
 }finally{
  persist();
  console.log("E02_RESULT "+JSON.stringify({status:journal.status,scenario:journal.scenario,source:SOURCE,host:HOST,
   completed:journal.steps.filter(s=>s.status==="passed").length,failed:journal.steps.filter(s=>s.status==="failed").map(s=>s.name),
   observations:journal.observations.map(o=>o.name),errors:journal.errors,failure:journal.failure||null,
   initialRevision:journal.baseline?.revision,moveRevision:journal.afterMove?.revision,
   finalRevision:journal.afterRequeue?.revision,expectedRequeuePaper:journal.expectedRequeuePaper}));
 }
 if(failed)throw failed;
});
