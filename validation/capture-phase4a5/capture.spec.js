// E02-03-HB only: one owner-authorized add-mode footprint diagnostic. Reuse 47 accepted pairs and limited BL04.
// Preserve historical capture attempts in Git history. No application, CI YAML,
// deployment or certification edits. No E01/E02-01/02 repeat, E02-04, E03/E04.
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
// In SPLASH, the previously named qa-live fixture row is QUEUED, not live.
const activeSel=rowSel("qa-live");
const menuSel=activeSel+" .qSpecialMenu";
const hbPanelSel="#hbBuildModal .modalPanel";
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
    armed:s.operatorPrefs.armedNextSlotId??null,queue:s.queue,houseBandQueues:s.houseBandQueues};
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
     role:e.getAttribute("role"),ariaModal:e.getAttribute("aria-modal"),ariaLabelledBy:e.getAttribute("aria-labelledby"),ariaPressed:e.getAttribute("aria-pressed"),ariaExpanded:e.getAttribute("aria-expanded"),scrollPosition:[e.scrollLeft,e.scrollTop],type:e.getAttribute("type"),disabled:!!e.disabled||e.getAttribute("aria-disabled")==="true"||!!e.closest("[inert]"),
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
    focus:{...desc(a),name:(a?.getAttribute("aria-label")||a?.textContent||"").trim().slice(0,100),type:a?.getAttribute("type")??null,insideEditor:!!a?.closest("[data-inline-edit-root]"),modal:a?.closest(".modalOverlay")?.id??null},
    modalOpenClass:document.body.classList.contains("modalOpen"),visibleModals:[...document.querySelectorAll(".modalOverlay:not([hidden])")].filter(e=>e.getClientRects().length).map(e=>e.id),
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






test("E02-03-HB only: native add-mode entry, builder footprint and Cancel",async({page:p,context})=>{
 test.setTimeout(120000);
 const journal={scenario:"E02-03-HB",source:SOURCE,host:HOST,scope:SCOPE,captureCommit:process.env.GITHUB_SHA||null,
  run:process.env.GITHUB_RUN_ID||null,attempt:process.env.GITHUB_RUN_ATTEMPT||null,playwright:require("@playwright/test/package.json").version,
  browser:"chromium",targetViewport:[1440,900],stepCeilingMs:LIMIT,nativeTimeoutMs:NATIVE,
  priorPairsReused:47,limitedBL04Retained:true,continuationOf:[{run:50450985734,artifact:17294811453,acceptedPartialPairs:2},{run:50451779511,artifact:17295226203,acceptedPartialPairs:6}],planningSubstitution:"not approved; add-mode only; no edit-mode functionality or nested Cancel assertion",fixture:"Reuse E02-02 synthetic fixture in SPLASH; qa-live ID is ordinary QUEUED row #1, no Start or on-air action.",
  status:"incomplete",steps:[],observations:[],subcases:[],errors:[],warnings:[],dialogs:[],blocked:[]};
 let failed=null,baseline=null;
 const persist=()=>write("E02-03-HB-summary",journal);
 persist();
 p.on("pageerror",e=>{journal.errors.push(String(e.message).slice(0,1500));persist()});
 p.on("console",m=>{if(["warning","error"].includes(m.type())&&journal.warnings.length<50)journal.warnings.push({type:m.type(),message:m.text().slice(0,400)})});
 p.on("dialog",async d=>{journal.dialogs.push({type:d.type(),message:d.message().slice(0,500),disposition:"unexpected; dismissed"});
  try{await d.dismiss()}catch(e){journal.errors.push(String(e))}persist()});
 async function step(name,fn){
  const t=Date.now(),r={name,startedAt:new Date(t).toISOString(),status:"running"};journal.steps.push(r);persist();
  try{const value=await bounded(fn);
   if(journal.errors.length)throw Error("Unexpected page exception; stop");
   if(journal.dialogs.length)throw Error("Unexpected native dialog; stop");
   r.status="passed";return value;
  }catch(e){r.status="failed";r.error=String(e.stack||e).slice(0,12000);throw e}
  finally{r.durationMs=Date.now()-t;persist();console.log("E02_STEP "+JSON.stringify(r))}
 }
 const masks=()=>[p.locator("#sbApiKey"),p.locator("#sbFolder")];
 // Let actual scheduled focus/outside-click callbacks run; no DOM or state injection.
 async function settle(){await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,0)))))}
 async function capture(name,selectors){
  const data=await step(name+" geometry",()=>measure(p,selectors));
  expect(data.source).toBe(SOURCE);expect(data.scope).toBe(SCOPE);expect(data.viewport).toEqual([1440,900]);expect(data.ownership).toBe("active");
  write(name,data);
  const brief={name,focus:data.focus,scroll:data.windowScroll,queueScroll:data.queueScroll,revision:data.revision,phase:data.phase,
   modalOpenClass:data.modalOpenClass,visibleModals:data.visibleModals,rows:data.rows.map(r=>({selector:r.selector,text:r.text.slice(0,500),rect:r.row.rect,
     role:r.row.role,ariaModal:r.row.ariaModal,scroll:r.row.scrollPosition,client:r.row.client,content:r.row.content,
     controls:r.controls.filter(c=>c.rendered).map(c=>({id:c.id,name:c.name,classes:c.classes,rect:c.rect,disabled:c.disabled,
       ariaPressed:c.ariaPressed,ariaExpanded:c.ariaExpanded,focused:c.focused,inViewport:c.inViewport,sampleReceives:c.sampleReceives}))}))};
  journal.observations.push(brief);persist();
  console.log("E02_OBSERVATION "+JSON.stringify(brief));
  await step(name+" screenshot",()=>p.screenshot({path:path.join(OUT,name+".png"),mask:masks(),caret:"hide",timeout:NATIVE}));
  return data;
 }
 const compareState=async label=>{
  const now=await step(label+" read canonical projection",()=>state(p));
  journal.lastState=now;persist();
  await step(label+" verify no mutation",()=>expect(now).toEqual(baseline));
 };
 async function click(label,locator){
  await step(label+" reveal",()=>locator.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await step(label+" native click",()=>locator.click({timeout:NATIVE}));
  await step(label+" settle",settle);
 }
 async function begin(name){journal.subcases.push({name,status:"running"});persist()}
 function finish(){journal.subcases.at(-1).status="passed";persist()}
 const row=p.locator(activeSel),trigger=row.locator(".qActionInsertSpecial"),menu=row.locator(".qSpecialMenu");
 // Stable existing title and class survive rerender and CSS-generated selected checkmark.
 const before=menu.locator('button.qSpecialMenuPositionBtn[title="Insert the special slot before this row"]');
 const after=menu.locator('button.qSpecialMenuPositionBtn[title="Insert the special slot after this row"]');
 const type=menu.getByRole("button",{name:"House Band",exact:true});
 async function openModalCheck(id){
  await step(id+" visible",()=>expect(p.locator("#"+id)).toBeVisible({timeout:NATIVE}));
  await step(id+" role and modal identity",async()=>{
   await expect(p.locator("#"+id+" .modalPanel")).toHaveAttribute("role","dialog",{timeout:1000});
   await expect(p.locator("#"+id+" .modalPanel")).toHaveAttribute("aria-modal","true",{timeout:1000});
   expect(await p.evaluate(()=>Array.from(document.querySelectorAll(".modalOverlay:not([hidden])")).filter(e=>e.getClientRects().length).map(e=>e.id))).toEqual([id]);
  });
 }
 // Observe DOM lifecycle only; do not infer private menu state or click a stale choice.
 async function menuLifecycle(){
  return p.evaluate(sel=>{
   const r=document.querySelector(sel),m=r?.querySelector(".qSpecialMenu");
   return {anchor:r?.dataset.id??null,expanded:r?.querySelector(".qActionInsertSpecial")?.getAttribute("aria-expanded")??null,
    present:!!m,rendered:!!m?.getClientRects().length,
    hint:m?.querySelector(".qSpecialMenuHint")?.textContent??null,
    positions:[...(m?.querySelectorAll(".qSpecialMenuPositionBtn")||[])].map(e=>({label:e.textContent,pressed:e.getAttribute("aria-pressed")})),
    choices:[...(m?.querySelectorAll(".qSpecialMenuTypeBtn")||[])].map(e=>({label:e.textContent,disabled:e.disabled})),
    activeInlineEditors:document.querySelectorAll(".queueItem.isEditing,[data-inline-edit-root]").length,
    focus:{tag:document.activeElement?.tagName??null,id:document.activeElement?.id??null},
    modalOpen:document.body.classList.contains("modalOpen")};
  },activeSel);
 }
 async function inspectLifecycle(label){
  const evidence=await step(label+" read menu DOM and focus",menuLifecycle);
  journal.menuLifecycle??={};journal.menuLifecycle[label]=evidence;persist();
  await step(label+" verify no active inline editor",()=>expect(evidence.activeInlineEditors).toBe(0));
  return evidence;
 }
 try{
  await step("block all external requests",()=>context.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.origin==="http://127.0.0.1:3010"&&(u.pathname.startsWith("/OpenMicAndJamNight/TEST/")||u.pathname==="/OpenMicAndJamNight/"))return route.continue();
   const k=u.origin+u.pathname;if(!journal.blocked.includes(k)&&journal.blocked.length<50)journal.blocked.push(k);
   return route.abort();
  }));
  await step("navigate accepted loopback Operator",()=>p.goto(BASE+"operator.html",{waitUntil:"domcontentloaded",timeout:NATIVE}));
  await step("verify runtime identity and readiness",()=>p.waitForFunction(({source,scope})=>typeof OMJN!=="undefined"&&
   typeof OMJN.getLoadedReleaseSource==="function"&&OMJN.getLoadedReleaseSource()===source&&OMJN.appScope===scope,{source:SOURCE,scope:SCOPE},{timeout:NATIVE}));
  await step("verify active Operator ownership",()=>expect(p.locator("body")).toHaveAttribute("data-operator-ownership","active",{timeout:NATIVE}));
  const fixture=await step("prepare prior synthetic fixture",()=>buildFixture(p));
  await step("validated synthetic JSON import",()=>p.locator("#importFile").setInputFiles({name:"e02-03-hb-fixture.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))},{timeout:NATIVE}));
  await step("verify imported SPLASH without Start",()=>expect.poll(()=>p.evaluate(()=>({title:OMJN.loadState().showTitle,phase:OMJN.loadState().phase})),{timeout:NATIVE}).toEqual({title:fixture.showTitle,phase:"SPLASH"}));
  baseline=await step("baseline canonical state",()=>state(p));journal.baseline=baseline;persist();
  await step("verify eligible queued row, no live performer and no armed slot",async()=>{
   expect(baseline.phase).toBe("SPLASH");expect(baseline.current||null).toBe(null);expect(baseline.armed).toBe(null);
   const target=baseline.queue.find(q=>q.id==="qa-live");expect(target.status).toBe("QUEUED");expect(target.paperSlotNumber).toBe(1);
   expect(baseline.queue.find(q=>q.id==="qa-ad").ad.assetId).toBe("a0-image");
   await expect(trigger).toBeEnabled({timeout:NATIVE});
   expect(await p.locator(".queueItem.isEditing,[data-inline-edit-root]").count()).toBe(0);
  });
  const assetsBefore=await step("synthetic asset hashes before dialog inspection",()=>assetEvidence(p));
  journal.assetsBefore=assetsBefore;persist();expect(assetsBefore.every(a=>a.exists&&a.sha256.length===64)).toBe(true);

  // Prior unselected/Before observations are accepted. Native menu opening is setup only.
  // Direct After selection avoids repeating the prior Before activation or capture.
  await begin("House Band add-mode entry and Cancel");
  await click("queued row #1 Insert Special (setup only)",trigger);
  await step("verify setup menu identity and required choice",async()=>{
   await expect(menu).toBeVisible({timeout:NATIVE});
   await expect(trigger).toHaveAttribute("aria-expanded","true",{timeout:1000});
   expect(await before.count()).toBe(1);expect(await after.count()).toBe(1);
   await expect(before).toHaveAttribute("aria-pressed","false",{timeout:1000});
   await expect(after).toHaveAttribute("aria-pressed","false",{timeout:1000});
   expect(await menu.locator(".qSpecialMenuTypeBtn").allTextContents()).toEqual(["Intermission","House Band","All Star Jam","Graphic Ad","Video Ad"]);
   expect(await menu.locator(".qSpecialMenuTypeBtn:disabled").count()).toBe(5);
  });
  await compareState("Native menu opening setup");
  await click("one native After choice",after);
  await step("verify After pressed, Before released, context and House Band enabled",async()=>{
   expect(await before.count()).toBe(1);expect(await after.count()).toBe(1);
   await expect(after).toHaveAttribute("aria-pressed","true",{timeout:1200});
   await expect(before).toHaveAttribute("aria-pressed","false",{timeout:1200});
   await expect(menu.locator(".qSpecialMenuHint")).toHaveText("Insert after this row",{timeout:1200});
   expect(await menu.locator(".qSpecialMenuTypeBtn").allTextContents()).toEqual(["Intermission","House Band","All Star Jam","Graphic Ad","Video Ad"]);
   expect(await menu.locator(".qSpecialMenuTypeBtn:enabled").count()).toBe(5);
   expect(await menu.locator(".qSpecialMenuTypeBtn:disabled").count()).toBe(0);
  });
  await step("verify unique enabled House Band choice",async()=>{
   expect(await type.count()).toBe(1);
   await expect(type).toBeEnabled({timeout:NATIVE});
  });
  journal.selectedMenuAccessibility=await step("record selected menu accessibility snapshot",()=>menu.ariaSnapshot({timeout:NATIVE}));persist();
  await inspectLifecycle("selected After");
  await compareState("After selection setup");
  await step("House Band choice reveal",()=>type.scrollIntoViewIfNeeded({timeout:NATIVE}));
  journal.preEntryGeometry=await step("record selected House Band menu hit points",()=>measure(p,[menuSel]));persist();
  await step("House Band choice native click",()=>type.click({timeout:NATIVE}));
  await step("House Band entry settle",settle);
  await openModalCheck("hbBuildModal");
  await step("verify add-mode label and category controls; do not change draft",async()=>{
   await expect(p.locator("#hbBuildTitle")).toHaveText("Build House Band Set",{timeout:1200});
   await expect(p.locator("#btnHbBuildSave")).toHaveText("Add to Queue",{timeout:1200});
   await expect(p.locator("#btnHbBuildCancel")).toBeEnabled({timeout:1200});
   expect(await p.locator("#hbBuildList .hbBuildRow").count()).toBeGreaterThan(0);
  });
  journal.categorySelections=await step("read category selections and preview without mutation",()=>p.evaluate(()=>({
   categories:[...document.querySelectorAll("#hbBuildList .hbBuildRow")].map(r=>({label:r.querySelector(".hbCatLabel")?.textContent,
    checked:r.querySelector("input[type=checkbox]")?.checked??null,selected:r.querySelector("select")?.value??null,
    selectDisabled:r.querySelector("select")?.disabled??null})),
   previewNames:document.querySelector("#hbPreviewNames")?.textContent??null,
   previewRoles:document.querySelector("#hbPreviewRoles")?.textContent??null
  })));persist();
  await inspectLifecycle("builder open");
  await capture("E02-03-HB-add-open",[hbPanelSel,hbPanelSel+" .modalBody","#hbBuildList .hbBuildRow",menuSel,activeSel]);
  await compareState("House Band add-mode entry");
  // Geometry samples establish representative hit reachability, not activation of draft controls.
  // Only Cancel may be activated. No keyboard or pointer operation on Add, Enable, Clear or selections.
  await click("House Band add-mode Cancel",p.locator("#btnHbBuildCancel"));
  await step("House Band add-mode closed",()=>expect(p.locator("#hbBuildModal")).toBeHidden({timeout:NATIVE}));
  await inspectLifecycle("builder closed");
  await capture("E02-03-HB-add-closed",[activeSel,menuSel,hbPanelSel]);
  await compareState("House Band add-mode after Cancel");
  finish();
  const finalAssets=await step("verify original synthetic assets after House Band Cancel",()=>assetEvidence(p));
  journal.assetsAfter=finalAssets;persist();
  await step("verify no asset changes",()=>expect(finalAssets).toEqual(assetsBefore));
  await compareState("Final no on-air/no save invariant");
  journal.status="passed";
 }catch(e){
  failed=e;journal.status="failed";journal.failure=String(e.stack||e).slice(0,12000);
  if(journal.subcases.at(-1)?.status==="running")journal.subcases.at(-1).status="failed";
  persist();
  // No retry, no new application action. Capture final state and failure geometry independently.
  try{journal.failureState=await bounded(()=>state(p));persist()}catch(x){journal.failureStateError=String(x)}
  try{journal.assetsAtFailure=await bounded(()=>assetEvidence(p));persist()}catch(x){journal.failureAssetError=String(x)}
  try{write("E02-03-HB-failure-geometry",await bounded(()=>measure(p,[activeSel,menuSel,hbPanelSel,hbPanelSel+" .modalBody","#hbBuildList .hbBuildRow"])))}catch(x){journal.failureGeometryError=String(x)}
  try{await bounded(()=>p.screenshot({path:path.join(OUT,"E02-03-HB-failure.png"),mask:masks(),caret:"hide",timeout:NATIVE}))}catch(x){journal.failureScreenshotError=String(x)}
 }finally{
  persist();
  console.log("E02_RESULT "+JSON.stringify({status:journal.status,scenario:journal.scenario,source:SOURCE,host:HOST,
   completed:journal.steps.filter(s=>s.status==="passed").length,failed:journal.steps.filter(s=>s.status==="failed").map(s=>s.name),
   observations:journal.observations.map(o=>o.name),subcases:journal.subcases,errors:journal.errors,failure:journal.failure||null,
   baselineRevision:journal.baseline?.revision,lastRevision:journal.lastState?.revision,failureRevision:journal.failureState?.revision,
   recordedStateEqual:journal.baseline&&journal.lastState?JSON.stringify(journal.baseline)===JSON.stringify(journal.lastState):null,
   recordedFailureStateEqual:journal.baseline&&journal.failureState?JSON.stringify(journal.baseline)===JSON.stringify(journal.failureState):null,
   assetsBefore:journal.assetsBefore,assetsAfter:journal.assetsAfter,assetsAtFailure:journal.assetsAtFailure,menuLifecycle:journal.menuLifecycle,categorySelections:journal.categorySelections}));
 }
 if(failed)throw failed;
});
