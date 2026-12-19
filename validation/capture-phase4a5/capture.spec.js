// E02-01 only. Approved A0 Evidence-Gate Amendment v1.0.
// Preserve historical capture attempts in Git history. No application, CI YAML,
// deployment or certification edits. No E01 retry, no E02-02/03/04, E03/E04.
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
const activeSel='.queueItem[data-id="qa-next"]';
const blankSel='.queueItem.paperSlotEmpty[data-paper-slot="5"]';
const originalName="QA Sarah Davis — long performer name for geometry";
const editedName=originalName+" — E02-01 Enter QA";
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
    phase:s.phase,revision:s.stateRevision,current:s.currentSlotId,
    baseDurationMs:s.timer?.baseDurationMs,queue:s.queue.map(q=>({id:q.id,name:q.displayName,
      type:q.slotTypeId,paper:q.paperSlotNumber??null,after:q.afterPaperSlotNumber??null,
      status:q.status,placeholder:!!q.isPlaceholder,noShow:!!q.noShow,removed:!!q.queueRemoved}))};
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
    selector,row:info(row),controls:Array.from(row.querySelectorAll("button,input,select,textarea,[draggable=true],[role=button]")).map(info)
  })));
  const a=document.activeElement;
  return {source:OMJN.getLoadedReleaseSource(),scope:OMJN.appScope,viewport:[innerWidth,innerHeight],
    document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],windowScroll:[scrollX,scrollY],
    queueScroll:[document.querySelector("#queue")?.scrollLeft,document.querySelector("#queue")?.scrollTop],
    ownership:document.body.dataset.operatorOwnership,theme:document.body.dataset.workspaceTheme,
    phase:OMJN.loadState().phase,revision:OMJN.loadState().stateRevision,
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
  const blob=await new Promise(resolve=>image.toBlob(resolve,"image/png"));await OMJN.putAsset("a0-image",blob);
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
   ordinary("qa-done","QA Completed","musician",9,{status:"DONE"}),
   ordinary("qa-no","QA No-show","musician",10,{status:"SKIPPED",noShow:true}),
   ordinary("qa-removed","QA Deleted","musician",11,{status:"SKIPPED",queueRemoved:true,removedPaperSlotNumber:11})
  ];
  return s;
 },video64);
 return result;
}


test("E02-01 only: shallow Operator row reveal, inline editor reachability and focused Enter",async({page:p,context},testInfo)=>{
 test.setTimeout(120000);
 const journal={scenario:"E02-01",source:SOURCE,host:HOST,scope:SCOPE,captureCommit:process.env.GITHUB_SHA||null,
  run:process.env.GITHUB_RUN_ID||null,attempt:process.env.GITHUB_RUN_ATTEMPT||null,
  playwright:require("@playwright/test/package.json").version,browser:"chromium",targetViewport:[1536,322],
  stepCeilingMs:LIMIT,nativeTimeoutMs:NATIVE,priorPairsReused:22,limitedBL04Retained:true,
  status:"incomplete",steps:[],observations:[],errors:[],warnings:[],dialogs:[],blocked:[]};
 let startApproved=false,failed=null;
 function persist(){write("E02-01-summary",journal)}
 persist();
 p.on("pageerror",e=>{journal.errors.push(String(e.message).slice(0,1500));persist()});
 p.on("console",m=>{if(["warning","error"].includes(m.type())&&journal.warnings.length<50)journal.warnings.push({type:m.type(),message:m.text().slice(0,400)})});
 p.on("dialog",async d=>{
  const ok=startApproved&&d.type()==="confirm"&&/^Start now:/.test(d.message());
  startApproved=false;journal.dialogs.push({type:d.type(),message:d.message().slice(0,500),approved:ok});
  if(ok)await d.accept();else await d.dismiss();
  persist();
 });
 async function step(name,fn){
  const t=Date.now(),r={name,startedAt:new Date(t).toISOString(),status:"running"};
  journal.steps.push(r);persist();
  try{
   const value=await bounded(fn);
   if(journal.errors.length)throw Error("Unexpected page exception; stop on material failure");
   if(journal.dialogs.some(d=>!d.approved))throw Error("Unexpected native dialog; stop on material failure");
   r.status="passed";return value;
  }catch(e){r.status="failed";r.error=String(e.stack||e).slice(0,12000);throw e}
  finally{r.durationMs=Date.now()-t;persist();console.log("E02_STEP "+JSON.stringify(r))}
 }
 const masks=()=>[p.locator("#sbApiKey"),p.locator("#sbFolder")];
 async function capture(name,selectors){
  const data=await step(name+" geometry",()=>measure(p,selectors));
  expect(data.source).toBe(SOURCE);expect(data.scope).toBe(SCOPE);expect(data.viewport).toEqual([1536,322]);
  write(name,data);
  const brief={name,focus:data.focus,scroll:data.windowScroll,queueScroll:data.queueScroll,revision:data.revision,
   rows:data.rows.map(r=>({selector:r.selector,rect:r.row.rect,controls:r.controls.filter(c=>c.rendered).map(c=>({
     name:c.name,classes:c.classes,rect:c.rect,disabled:c.disabled,inViewport:c.inViewport,sampleReceives:c.sampleReceives,
     client:c.client,content:c.content}))}))};
  journal.observations.push(brief);persist();
  console.log("E02_OBSERVATION "+JSON.stringify(brief));
  await step(name+" screenshot",()=>p.screenshot({path:path.join(OUT,name+".png"),mask:masks(),caret:"hide",timeout:NATIVE}));
  return data;
 }
 const row=p.locator(activeSel),blank=p.locator(blankSel);
 const edit=row.getByRole("button",{name:"Edit",exact:true});
 const add=blank.getByRole("button",{name:"Add Performer",exact:true});
 const name=row.locator("[data-inline-edit-root] input[type='text']").first();
 const save=row.locator(".qDeleteColumn .qActionSave");
 const cancel=row.locator(".qDeleteColumn .qActionCancel");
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
  const fixture=await step("prepare prior synthetic fixture and synthetic media",()=>buildFixture(p));
  await step("validated synthetic JSON import",()=>p.locator("#importFile").setInputFiles({name:"e02-01-fixture.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))},{timeout:NATIVE}));
  await step("verify imported show",()=>expect.poll(()=>p.evaluate(()=>({title:OMJN.loadState().showTitle,phase:OMJN.loadState().phase})),{timeout:NATIVE}).toEqual({title:fixture.showTitle,phase:fixture.phase}));
  startApproved=true;
  await step("native Start on synthetic show (desktop setup only)",()=>p.locator("#btnStart").click({timeout:NATIVE}));
  await step("verify synthetic LIVE state",()=>expect(p.locator("#statusBanner")).toContainText("Phase: LIVE",{timeout:NATIVE}));
  await step("set sole diagnostic viewport",()=>p.setViewportSize({width:1536,height:322}));
  const initial=await step("baseline canonical state",()=>state(p));
  expect(initial.phase).toBe("LIVE");expect(initial.current).toBe("qa-live");
  expect(initial.queue.find(q=>q.id==="qa-next")?.name).toBe(originalName);
  journal.baseline=initial;persist();
  // Blank row: observe actual reveal only. No Add, menu selection, reorder or delete.
  await step("scroll representative blank #5 Add Performer into view",()=>add.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-01-blank-reveal",[blankSel]);
  await step("blank Add Performer native actionability trial only",()=>add.click({trial:true,timeout:NATIVE}));
  // Active row: all controls measured; never activate Go Live, Move, Skip, Delete or menu.
  await step("scroll qa-next Edit into view",()=>edit.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-01-active-reveal",[activeSel]);
  await step("one native Edit click",()=>edit.click({timeout:NATIVE}));
  await step("verify active inline editor opened",()=>expect(row.locator("[data-inline-edit-root]")).toBeVisible({timeout:NATIVE}));
  await capture("E02-01-editor-entry",[activeSel]);
  await step("verify name is unchanged after entry",()=>expect(name).toHaveValue(originalName,{timeout:NATIVE}));
  await step("scroll Save into view",()=>save.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-01-save-reveal",[activeSel]);
  await step("Save actionability trial only",()=>save.click({trial:true,timeout:NATIVE}));
  await step("scroll Cancel into view",()=>cancel.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await capture("E02-01-cancel-reveal",[activeSel]);
  await step("Cancel actionability trial only",()=>cancel.click({trial:true,timeout:NATIVE}));
  await step("scroll Name into view",()=>name.scrollIntoViewIfNeeded({timeout:NATIVE}));
  await step("native Name input focus click",()=>name.click({timeout:NATIVE}));
  await step("verify focused name field",()=>expect(name).toBeFocused({timeout:NATIVE}));
  await capture("E02-01-name-focus",[activeSel]);
  const before=await step("read canonical state before Enter edit",()=>state(p));
  expect(before).toEqual(initial);
  journal.beforeEnter=before;persist();
  await step("fill one synthetic name edit",()=>name.fill(editedName,{timeout:NATIVE}));
  await step("verify focused draft field",()=>expect(name).toBeFocused({timeout:NATIVE}));
  await step("verify draft not yet committed",async()=>expect(await state(p)).toEqual(before));
  await step("one focused non-textarea Enter",()=>name.press("Enter",{timeout:NATIVE}));
  await step("verify editor closed",()=>expect(row.locator("[data-inline-edit-root]")).toHaveCount(0,{timeout:NATIVE}));
  const after=await step("read committed canonical state",()=>state(p));
  journal.afterEnter=after;persist();
  await step("verify one commit, same live slot, unchanged paper/order/history",()=>{
   expect(after.revision).toBe(before.revision+1);
   expect(after.phase).toBe(before.phase);expect(after.current).toBe(before.current);
   expect(after.baseDurationMs).toBe(before.baseDurationMs);
   expect(after.queue).toEqual(before.queue.map(q=>q.id==="qa-next"?{...q,name:editedName}:q));
  });
  await capture("E02-01-after-enter",[activeSel]);
  journal.status="passed";
 }catch(e){
  failed=e;journal.status="failed";journal.failure=String(e.stack||e).slice(0,12000);persist();
  // Preserve best-effort read-only evidence; no action retry or subsequent scenario.
  try{write("E02-01-failure-geometry",await bounded(()=>measure(p,[activeSel,blankSel])))}catch(x){journal.failureGeometryError=String(x)}
  try{await bounded(()=>p.screenshot({path:path.join(OUT,"E02-01-failure.png"),mask:masks(),caret:"hide",timeout:NATIVE}))}catch(x){journal.failureScreenshotError=String(x)}
 }finally{
  persist();
  console.log("E02_RESULT "+JSON.stringify({status:journal.status,scenario:journal.scenario,source:SOURCE,host:HOST,
   completed:journal.steps.filter(s=>s.status==="passed").length,failed:journal.steps.filter(s=>s.status==="failed").map(s=>s.name),
   observations:journal.observations.map(o=>o.name),errors:journal.errors,failure:journal.failure||null,
   beforeRevision:journal.beforeEnter?.revision,afterRevision:journal.afterEnter?.revision}));
 }
 if(failed)throw failed;
});
