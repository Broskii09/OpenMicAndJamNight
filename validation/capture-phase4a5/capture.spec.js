// Capture only: no app patch, no production navigation, no certification rerun.
const {test,expect}=require("@playwright/test");
const fs=require("node:fs"),path=require("node:path");
const {addPerformerFromFirstOpenSlot,startNextPerformer,openOperatorAdvancedSettings,openSoundboardSettings,openBlankSpecialMenu}=require("./omjn-test-helpers");
const {stamp,nativeAudioProbe,playAndStop,cacheRecords}=require("./hosting-probes");
const origin="http://127.0.0.1:3010",base=origin+"/OpenMicAndJamNight/TEST/",scope="openmicandjamnight-test";
const OUT=process.env.OMJN_CAPTURE_OUT;
if(!OUT||!path.isAbsolute(OUT))throw Error("Missing isolated evidence directory");
fs.mkdirSync(OUT,{recursive:true});
const write=(name,data)=>fs.writeFileSync(path.join(OUT,name+".json"),JSON.stringify(data,null,2)+"\n");
const active=p=>expect(p.locator("body")).toHaveAttribute("data-operator-ownership","active");
const source="6a6d60830f68df242c5fcadb0acb178aabeb9058";
const controls='button,input,select,textarea,a[href],summary,[role="button"],[role="separator"],[draggable="true"],label.fileButton,[tabindex]';
const geometry='#leftCard,.rightGrid,.rightGrid>.card,.queueItem,.qMain,.qActions,.qActionGrid,.qMoveColumn,.qDeleteColumn,.qExpander,.operatorUtilityToolbar,.paperSlotToolbar,#statusBanner,#queueUndoNotice,#timerLine,.timerAdjustRow,.modalOverlay,.settingsPanel,#lastCallPrompt,#sbStickyHeader,#sbRow2,#sbRow3,#sbPads,.sbPadWrap,#sbSplitHandle,#sbSidePane,#vMainCard,#vMediaPane,#adLayer,#hbLineup';
function tone(freq=440){
 const n=8000*12,b=Buffer.alloc(44+n*2);
 b.write("RIFF");b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(n*2,40);
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(12000*Math.sin(i*2*Math.PI*freq/8000)),44+i*2);
 return b;
}
async function prepare(context,control={offline:false,requests:0}){
 const errors=[],consoleWarnings=[],blocked=new Set(),dialogs=[],approvedDialogs=new Map();
 context.on("page",p=>{
  p.on("pageerror",e=>errors.push({page:p.url(),message:e.message}));
  p.on("console",m=>{if(["warning","error"].includes(m.type()))consoleWarnings.push({page:p.url(),type:m.type(),message:m.text().slice(0,500)})});
  p.on("dialog",async d=>{const expected=approvedDialogs.get(p);const approved=!!expected&&expected.test(d.message())&&d.type()==="confirm";if(approved)approvedDialogs.delete(p);dialogs.push({type:d.type(),message:d.message(),approved});if(approved)await d.accept();else await d.dismiss()});
 });
 await context.route("**/*",async r=>{
  const u=new URL(r.request().url());
  if(u.href===base+"soundboard_manifest.json"){
   if(control.offline)return r.abort();
   return r.fulfill({json:{categories:[{label:"QA Crowd",sounds:[{name:"Cache Probe.wav",mimeType:"audio/wav",url:"./cache-probe.wav",modifiedTime:"capture-v1"},{name:"Applause.wav",mimeType:"audio/wav",url:"./applause.wav"},{name:"Crowd Cheer.wav",mimeType:"audio/wav",url:"./crowd.wav"}]},{label:"QA Effects",sounds:[{name:"Rimshot.wav",mimeType:"audio/wav",url:"./rimshot.wav"},{name:"Unavailable.wav",mimeType:"audio/wav",url:"./missing.wav"}]}]}});
  }
  if(u.origin===origin&&["cache-probe.wav","applause.wav","crowd.wav","rimshot.wav","missing.wav"].some(n=>u.pathname===new URL(n,base).pathname)){
   control.requests++;if(control.offline||u.pathname.endsWith("missing.wav"))return r.abort();
   return r.fulfill({contentType:"audio/wav",body:tone(u.pathname.endsWith("rimshot.wav")?660:440)});
  }
  if(u.origin===origin&&(u.pathname.startsWith("/OpenMicAndJamNight/TEST/")||u.pathname==="/OpenMicAndJamNight/"))return r.continue();
  blocked.add(u.origin+u.pathname);
  if(u.hostname==="embed.music.apple.com"||u.hostname==="open.spotify.com")return r.fulfill({contentType:"text/html",body:"<!doctype html><title>Synthetic provider placeholder</title><p>QA placeholder; provider playback not tested.</p>"});
  return r.abort();
 });
 return {errors,consoleWarnings,blocked,dialogs,control,approvedDialogs};
}
async function open(context,name,width=1440,height=900){
 const p=await context.newPage();await p.setViewportSize({width,height});await p.goto(base+name+".html");await stamp(p);return p;
}
async function capture(p,name,groups,fixture){
 await stamp(p);
 // Read only: distinguish rendered geometry from actual in-viewport and unobstructed controls.
 const data=await p.evaluate(({controls,geometry})=>{
  const round=n=>Math.round(n*100)/100;
  const rect=e=>{const r=e.getBoundingClientRect();return {x:round(r.x),y:round(r.y),w:round(r.width),h:round(r.height),right:round(r.right),bottom:round(r.bottom)}};
  function info(e){
   const r=rect(e),cs=getComputedStyle(e);
   const rendered=!!(r.w&&r.h&&e.getClientRects().length&&cs.visibility!=="hidden"&&cs.display!=="none"&&!e.closest("[hidden]"));
   const inViewport=rendered&&r.right>0&&r.bottom>0&&r.x<innerWidth&&r.y<innerHeight;
   const centerX=Math.max(0,Math.min(innerWidth-1,r.x+r.w/2)),centerY=Math.max(0,Math.min(innerHeight-1,r.y+r.h/2));
   const hit=inViewport?document.elementFromPoint(centerX,centerY):null;
   const clipping=[];for(let a=e.parentElement;a;a=a.parentElement){const c=getComputedStyle(a),ar=rect(a);if((/(hidden|clip|auto|scroll)/.test(c.overflowX)&& (r.x<ar.x-1||r.right>ar.right+1))||(/(hidden|clip|auto|scroll)/.test(c.overflowY)&&(r.y<ar.y-1||r.bottom>ar.bottom+1)))clipping.push(a.id||a.className?.toString().slice(0,120)||a.tagName);}
   return {tag:e.tagName,id:e.id||null,classes:typeof e.className==="string"?e.className:"",role:e.getAttribute("role"),name:(e.getAttribute("aria-label")||e.getAttribute("title")||e.textContent||"").trim().slice(0,160),row:e.closest("[data-id]")?.dataset.id||null,paper:e.closest("[data-paper-slot]")?.dataset.paperSlot||null,disabled:!!e.disabled||e.getAttribute("aria-disabled")==="true"||!!e.closest("[inert]"),tabIndex:e.tabIndex,focused:e===document.activeElement,rendered,inViewport,centerUnobstructed:!!(hit&&(e===hit||e.contains(hit)||hit.contains(e))),clipping,rect:r,client:[e.clientWidth,e.clientHeight],scroll:[e.scrollWidth,e.scrollHeight],font:cs.fontSize,overflow:[cs.overflowX,cs.overflowY]};
  }
  const s=OMJN.loadState();
  return {url:location.href,scope:OMJN.appScope,source:OMJN.getLoadedReleaseSource(),viewport:[innerWidth,innerHeight],devicePixelRatio,visibility:document.visibilityState,theme:document.body.getAttribute("data-workspace-theme"),ownership:document.body.getAttribute("data-operator-ownership"),phase:s.phase,revision:s.stateRevision,current:s.currentSlotId,timer:OMJN.computeTimer(s),stateCounts:{queue:s.queue.length,active:s.queue.filter(x=>x.status==="QUEUED"&&!x.isPlaceholder).length},document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],activeElement:document.activeElement?.id||document.activeElement?.className,controls:[...document.querySelectorAll(controls)].map(info),geometry:[...document.querySelectorAll(geometry)].map(info)};
 },{controls,geometry});
 expect(data.scope).toBe(scope);expect(data.source).toBe(source);
 const masks=[p.locator("#sbApiKey"),p.locator("#sbFolder")];
 await p.screenshot({path:path.join(OUT,name+".png"),mask:masks,animations:"allow",caret:"hide"});
 write(name,{groups,fixture,browser:"chromium",...data});
 const panels=data.geometry.filter(x=>["leftCard","timerLine","sbRow2","sbSidePane","sbPads","vMainCard"].includes(x.id)||x.classes==="rightGrid").map(x=>[x.id||x.classes,x.rect.w,x.rect.h]);
 const rows=data.geometry.filter(x=>x.classes.includes("queueItem")&&x.rendered&&!x.classes.includes("isEditing"));
 const essential=data.controls.filter(x=>["btnStart","btnPauseResume","btnEnd","btnUndo","btnRedo","btnViewerTimerToggle","sbStopAll","sbStart","sbEnd"].includes(x.id)).map(x=>[x.id,x.rendered,x.inViewport,x.centerUnobstructed]);
 console.log("CAPTURE "+JSON.stringify({name,groups,viewport:data.viewport,phase:data.phase,theme:data.theme,ownership:data.ownership,controls:data.controls.length,rendered:data.controls.filter(x=>x.rendered).length,inViewport:data.controls.filter(x=>x.inViewport).length,doc:data.document,panels,rows:rows.slice(0,4).map(x=>[x.row,x.rect.h]),essential}));
 return data;
}
async function fixture(p){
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
 await importState(p,result);return result;
}
async function importState(p,s){
 // Use the actual validated JSON import transaction; no replacing storage API or renderer.
 await p.locator("#importFile").setInputFiles({name:"a0-fixture.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(s))});
 await expect.poll(()=>p.evaluate(()=>OMJN.loadState().showTitle)).toBe(s.showTitle);
 await expect.poll(()=>p.evaluate(()=>OMJN.loadState().phase)).toBe(s.phase);
}
async function recordDiagnostics(name,d){
 write(name,{errors:d.errors,consoleWarnings:d.consoleWarnings,blocked:[...d.blocked],dialogs:d.dialogs,fixtureAudioRequests:d.control.requests});
 expect(d.errors,"unexpected runtime exceptions").toEqual([]);
}
async function theme(p,value){
 await openOperatorAdvancedSettings(p);await p.locator("#workspaceTheme").selectOption(value);
 await expect(p.locator("body")).toHaveAttribute("data-workspace-theme",value);
 await p.locator("#btnCloseSettings").click();
}
async function enable(p){if(await p.locator("#sbEnableBtn").isVisible())await p.locator("#sbEnableBtn").click();await expect(p.locator("#sbEnable")).toBeHidden({timeout:15000});}
test("BL-01–05,13: actual Operator queue, geometry, legacy inline controls, settings and alerts",async({browser})=>{
 test.setTimeout(180000);
 const ctx=await browser.newContext({viewport:{width:1440,height:900},timezoneId:"America/Chicago",acceptDownloads:true});
 const d=await prepare(ctx);let p;
 try{
  p=await open(ctx,"operator");await active(p);await fixture(p);
  // Reuse the original thirteen verified PNG/JSON pairs; only collect outstanding observations.
  console.log("REUSE baseline run 50435543979 artifact 17287796976: 13 verified capture pairs; source and hosted inputs unchanged.");
  // Accept only the expected native Start guard in the disposable profile.
  d.approvedDialogs.set(p,/^Start now:/);
  await p.locator("#btnStart").click();await expect(p.locator("#statusBanner")).toContainText("Phase: LIVE");
  await p.locator(".queueItem[data-id='qa-next']").scrollIntoViewIfNeeded();
  await p.locator(".queueItem[data-id='qa-next']").hover();
  // Observe actual reachability, not merely the already captured offscreen rectangles.
  const transport=p.locator("#btnStart,#btnPauseResume,#btnEnd,#btnUndo,#btnRedo,#btnViewerTimerToggle");
  const reach=[];
  for(const [w,h] of [[1536,322],[960,1080],[1024,768]]){
   await p.setViewportSize({width:w,height:h});
   for(const btn of await transport.all()){
    const id=await btn.getAttribute("id"),rendered=await btn.isVisible();
    if(rendered)await btn.scrollIntoViewIfNeeded();
    const observed=await btn.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)));return {x:r.x,y:r.y,w:r.width,h:r.height,scrollX,scrollY,inViewport:r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight,unobstructed:!!(hit&&(hit===el||el.contains(hit))),disabled:el.disabled};});
    reach.push({viewport:[w,h],id,rendered,...observed});
   }
   await capture(p,"BL02-scrolled-transport-"+w+"x"+h,["BL-02","BL-03"],"existing controls after scroll into view; original unscrolled geometry retained");
  }
  write("BL02-BL03-essential-reachability",reach);console.log("REACHABILITY "+JSON.stringify(reach));
  await p.setViewportSize({width:1440,height:900});
  const row=p.locator(".queueItem[data-id='qa-next']");
  await row.locator(".qActionEdit").click();
  await expect(row).toHaveClass(/isEditing/);
  // Retain the earlier resize sequence, but make both keyboard preconditions explicit.
  const field=row.locator("[data-inline-edit-root] input[type='text']").first();
  await expect(field).toBeVisible();
  const read=()=>p.evaluate(()=>{const s=OMJN.loadState();return {revision:s.stateRevision,raw:localStorage.getItem(OMJN.scopedKey("showState.v1")),name:s.queue.find(x=>x.id==="qa-next").displayName};});
  const before=await read(),name=before.name+" — Escape-save QA";
  await field.fill(name);
  await p.setViewportSize({width:1536,height:322});
  await p.setViewportSize({width:1440,height:900});
  // Focus an existing non-editor button without clicking: clicking elsewhere would invoke outside-save.
  const outside=p.locator("#btnSettings");await outside.focus();await expect(outside).toBeFocused();
  const unfocused=await p.evaluate(()=>({id:document.activeElement?.id,inside:!!document.activeElement?.closest("[data-inline-edit-root]")}));
  expect(unfocused.inside).toBe(false);
  await outside.press("Escape");await expect(row).toHaveClass(/isEditing/);
  await expect(field).toHaveValue(name);expect(await read()).toEqual(before);
  await capture(p,"BL04-unfocused-escape",["BL-04","BL-14"],"Escape outside inline edit: draft remains open; canonical state unchanged");
  await field.focus();await expect(field).toBeFocused();
  const focused=await p.evaluate(()=>({tag:document.activeElement?.tagName,root:document.activeElement?.closest("[data-inline-edit-root]")?.dataset.inlineEditRoot}));
  expect(focused.root).toBe("qa-next");
  await field.press("Escape");await expect(row).not.toHaveClass(/isEditing/);
  await expect.poll(async()=> (await read()).name).toBe(name);
  const committed=await read();expect(committed.revision).toBeGreaterThan(before.revision);
  const escEvidence={unfocused,focused,beforeName:before.name,committedName:committed.name,beforeRevision:before.revision,afterRevision:committed.revision,unfocusedUnchanged:true,focusedClosed:true};
  write("BL04-escape-save-evidence",escEvidence);console.log("ESCAPE_EVIDENCE "+JSON.stringify(escEvidence));
  await capture(p,"BL04-focused-escape-committed",["BL-04","BL-14"],"actual legacy Escape-save after resize; canonical revision and edited name verified");
  // Blank slot actual editor, save via existing helper, real Undo/Redo.
  const blank=p.locator(".paperSlotEmpty").first();await blank.getByRole("button",{name:"Add Performer"}).click();
  await capture(p,"BL04-empty-slot-editor",["BL-04"],"actual blank fill controls");
  await p.locator(".queueItem.isEditing .qActionCancel").click();
  if(await p.locator(".queueItem.isEditing").count())throw Error("Existing incomplete editor did not close; retain diagnostics");
  await addPerformerFromFirstOpenSlot(p,"QA Saved via UI");
  await expect(p.locator("#btnUndo")).toBeEnabled();await capture(p,"BL04-committed-blank-fill",["BL-04"],"actual saved blank fill; history available");
  await p.locator("#btnUndo").click();await expect.poll(()=>p.evaluate(()=>OMJN.loadState().queue.some(x=>x.displayName==="QA Saved via UI"))).toBe(false);
  await p.locator("#btnRedo").click();await expect.poll(()=>p.evaluate(()=>OMJN.loadState().queue.some(x=>x.displayName==="QA Saved via UI"))).toBe(true);
  await p.locator(".doneDetails summary").click();await capture(p,"BL04-completed-variants",["BL-04"],"real completed/no-show/deleted variants");
  await p.locator("#tabBtnHouseBand").click();await capture(p,"BL04-house-band-queues",["BL-04"],"actual populated House Band categories");
  await p.locator("#tabBtnPerformers").click();
  const menu=await openBlankSpecialMenu(p.locator(".paperSlotEmpty").first());await capture(p,"BL04-insert-special-menu",["BL-04"],"real special menu on blank slot");
  await menu.getByRole("button",{name:"Intermission",exact:true}).click();await expect(p.locator("#intermissionModal")).toBeVisible();await capture(p,"BL04-intermission-editor",["BL-04"],"existing intermission dialog");await p.locator("#btnImCancel").click();
  const hbMenu=await openBlankSpecialMenu(p.locator(".paperSlotEmpty").first());await hbMenu.getByRole("button",{name:"House Band",exact:true}).click();await expect(p.locator("#hbBuildModal")).toBeVisible();await capture(p,"BL04-house-band-builder",["BL-04"],"actual House Band builder with synthetic categories");await p.locator("#btnHbBuildCancel").click();
  const a=p.locator(".queueItem[data-id='qa-ad']");await a.locator(".qActionEdit").click();await expect(p.locator("#adModal")).toBeVisible();await capture(p,"BL04-ad-editor",["BL-04","BL-08"],"existing graphic ad editor with synthetic upload");await p.locator("#btnAdCancel").click();
  await p.locator("#btnSettings").click();
  for(const tab of ["viewer","timer","visualizer","crowd","advanced"]){
   await p.locator('.settingsTabBtn[data-tab="'+tab+'"]').click();await expect(p.locator('.settingsPanel[data-panel="'+tab+'"]')).toBeVisible();
   await capture(p,"BL05-settings-"+tab,["BL-05"],"existing settings tab; synthetic profile");
  }
  await p.locator("#btnSiteUpdateCheckNow").click();await capture(p,"BL05-release-diagnostics",["BL-05","BL-12"],"force-check pinned local release; not a public request");
  await p.locator("#btnCloseSettings").click();await p.locator("#btnCrowdEditToggle").click();await expect(p.locator("#crowdEditorModal")).toBeVisible();await capture(p,"BL05-crowd-editor",["BL-05"],"existing crowd editor");await p.locator("#btnCrowdEditorClose").click();
  await openOperatorAdvancedSettings(p);await p.locator("#btnLastCallShowNow").click();await capture(p,"BL05-last-call",["BL-05"],"explicit synthetic Last Call trigger; may coexist with Settings");await p.locator("#btnCloseSettings").click();
  await recordDiagnostics("operator-diagnostics",d);
 }finally{await ctx.close()}
});
test("BL-06–12: actual multi-window cues, Viewer scenes, synthetic media and Soundboard",async({browser})=>{
 test.setTimeout(180000);
 const ctx=await browser.newContext({timezoneId:"America/Chicago"}),control={offline:false,requests:0};
 const d=await prepare(ctx,control);await nativeAudioProbe(ctx);
 try{
  const op=await open(ctx,"operator");await active(op);let f=await fixture(op);
  const v=await open(ctx,"viewer",1920,1080),sb=await open(ctx,"soundboard",1440,900);
  await enable(sb);await expect(sb.locator("#sbPads")).toContainText("Cache Probe");
  await capture(v,"BL07-viewer-splash",["BL-07","BL-09"],"populated actual Splash roster");
  d.approvedDialogs.set(op,/^Start now:/);
  await op.locator("#btnStart").click();await expect(op.locator("#statusBanner")).toContainText("Phase: LIVE");await expect(v.locator("#nowName")).toContainText("QA James Miller");await expect(sb.locator("#sbNow")).toContainText("QA James Miller");
  await capture(v,"BL06-viewer-live",["BL-06","BL-09"],"live synthetic image performer");
  for(const [w,h] of [[2560,1440],[3840,2160],[2560,1080],[1024,768],[430,932]]){
   await v.setViewportSize({width:w,height:h});await capture(v,"viewer-"+w+"x"+h,["BL-09"],"actual live composition; logical viewport, not physical fullscreen");
  }
  await v.setViewportSize({width:1920,height:1080});
  await op.locator("#btnPauseResume").click();await expect(op.locator("#statusBanner")).toContainText("Phase: PAUSED");
  await capture(v,"BL06-viewer-paused",["BL-06"],"actual pause");
  await op.locator("#btnPauseResume").click();
  // Use actual JSON import with explicit timing anchors, not arbitrary DOM class injection.
  async function scene(label,id,remainingMs,paused=false){
   const s=await op.evaluate(()=>OMJN.loadState());s.showTitle="A0 "+label;s.phase=paused?"PAUSED":"LIVE";s.currentSlotId=id;
   const slot=s.queue.find(q=>q.id===id);if(!slot||slot.status!=="QUEUED")throw Error("Missing eligible synthetic scene slot "+id);
   const ad=slot.slotTypeId.startsWith("ad_"),untimed=slot.slotTypeId==="allstarjam";
   const duration=ad||untimed?0:600000;s.timer={running:!paused&&!ad,startedAt:paused||ad?null:Date.now(),pausedAt:paused?Date.now():null,elapsedMs:ad||untimed?0:duration-remainingMs,baseDurationMs:duration};
   await importState(op,s);await expect.poll(()=>v.evaluate(()=>OMJN.loadState().showTitle)).toBe(s.showTitle);await expect.poll(()=>sb.evaluate(()=>OMJN.loadState().showTitle)).toBe(s.showTitle);
  }
  const timing=[];
  for(const [label,remaining,cue] of [["warn",75000,"cue-warn"],["final",20000,"cue-final"],["overtime",-5000,"cue-overtime"]]){
   await scene(label,"qa-live",remaining);await expect(v.locator("#vMainCard")).toHaveClass(new RegExp(cue));
   await capture(op,"BL06-operator-"+label,["BL-05","BL-06","BL-12"],"validated imported canonical timer anchor");
   await capture(v,"BL06-viewer-"+label,["BL-06"],"same timer anchor and actual Viewer cue");
   await capture(sb,"BL06-soundboard-"+label,["BL-06","BL-12"],"same timer anchor; existing cue behavior");
   const samples=[];
   for(let i=0;i<10;i++){
    samples.push(await Promise.all([op,v,sb].map(p=>p.evaluate(()=>{
     const s=OMJN.loadState(),e=document.querySelector("#vMainCard,#timerLine,#sbTimer");
     return {page:location.pathname,now:Date.now(),monotonic:performance.timeOrigin+performance.now(),visibility:document.visibilityState,revision:s.stateRevision,current:s.currentSlotId,timer:OMJN.computeTimer(s),className:e?.className,animations:e?.getAnimations({subtree:true}).map(a=>({name:a.animationName||a.id,currentTime:a.currentTime,startTime:a.startTime,timing:a.effect?.getComputedTiming()})),pseudo:e?{name:getComputedStyle(e,"::after").animationName,duration:getComputedStyle(e,"::after").animationDuration,delay:getComputedStyle(e,"::after").animationDelay}:null};
    }))));
    await new Promise(resolve=>setTimeout(resolve,120));
   }
   timing.push({label,samples});
   if(await op.locator("#timerUpModal").isVisible()){await capture(op,"BL05-timer-up-dialog",["BL-05","BL-06"],"actual overtime reminder");await op.locator("#btnTimerUpDismiss").click()}
  }
  write("BL06-warning-timing",timing);
  console.log("WARNING_SAMPLES "+JSON.stringify(timing.map(x=>({label:x.label,count:x.samples.length,first:x.samples[0].map(p=>({page:p.page,className:p.className,revision:p.revision,remaining:p.timer.remainingMs,overtime:p.timer.overtimeMs,animations:p.animations?.map(a=>a.name),pseudo:p.pseudo}))}))));
  for(const [label,id] of [["houseband","qa-hb"],["intermission","qa-im"],["allstar","qa-jam"],["graphic-ad","qa-ad"]]){
   await scene(label,id,300000);
   if(label==="graphic-ad"){await expect(v.locator("#adLayer")).toBeVisible();await expect.poll(()=>v.locator("#adImg").evaluate(e=>e.complete&&e.naturalWidth===640)).toBe(true);}
   await capture(v,"BL07-"+label,[label==="graphic-ad"?"BL-08":"BL-07"],"actual special-slot presentation via validated import");
  }
  await scene("video-ad","qa-video",0);
  await expect.poll(()=>v.locator("#adVideo").evaluate(e=>e.videoWidth)).toBe(32);
  const clip=await v.locator("#adVideo").evaluate(e=>({width:e.videoWidth,height:e.videoHeight,duration:e.duration,time:e.currentTime,paused:e.paused,muted:e.muted,loop:e.loop}));write("BL08-video-native",clip);
  await capture(v,"BL08-video-ad",["BL-08"],"real native VP8 from pinned synthetic fixture; no external media");
  await expect.poll(()=>op.evaluate(()=>OMJN.loadState().phase),{timeout:15000}).toBe("SPLASH");
  await capture(v,"BL08-video-ended",["BL-08"],"actual ended-to-Splash transition");
  // Return to an ordinary live performer before remote commands.
  await scene("remote","qa-live",300000);
  const standby=await open(ctx,"operator");await expect(standby.locator("body")).toHaveAttribute("data-operator-ownership","standby");
  await capture(standby,"BL12-standby",["BL-12","BL-05"],"native ownership standby");
  const before=await op.evaluate(()=>OMJN.loadState().timer.baseDurationMs);
  await sb.locator("#sbPlus30").click();await expect.poll(()=>op.evaluate(()=>OMJN.loadState().timer.baseDurationMs)).toBe(before+30000);
  await capture(sb,"BL12-remote-ack",["BL-12"],"actual remote +30 command acknowledged by owner");
  await playAndStop(sb);const cache=await cacheRecords(sb);expect(cache.length).toBeGreaterThanOrEqual(1);
  expect(cache.some(x=>x.sha256===x.actual)).toBe(true);
  for(const [w,h] of [[1440,900],[1536,500],[1536,322],[960,1080]]){
   await sb.setViewportSize({width:w,height:h});await capture(sb,"soundboard-"+w+"x"+h,["BL-10"],"native enabled synthetic catalog; baseline visibility, not future redesign");
  }
  await sb.setViewportSize({width:1440,height:900});await sb.locator("#sbSearch").fill("rimshot");await capture(sb,"BL10-search",["BL-10"],"actual search result and existing pad controls");await sb.locator("#sbSearchClear").click();
  await sb.locator("#sbSplitHandle").focus();await sb.keyboard.press("ArrowLeft");await capture(sb,"BL10-splitter-keyboard",["BL-10","BL-14"],"native keyboard splitter");
  await sb.locator("#sbCompactToggle").check();await sb.locator("#sbStickyRow2Toggle").check();await capture(sb,"BL13-customized-soundboard",["BL-13"],"existing compact and sticky preferences");
  await theme(op,"light");await expect(sb.locator("body")).toHaveAttribute("data-workspace-theme","light");
  const preferences=await sb.evaluate(()=>Object.fromEntries(["sb.ui.v1","sb.embedWidth.v1","soundboard.masterVol.v1","workspace.appearance.v1"].map(k=>[k,localStorage.getItem(OMJN.scopedKey(k))])));
  write("BL13-existing-preferences",preferences);
  control.offline=true;await sb.reload();await stamp(sb);await enable(sb);await expect(sb.locator("body")).toHaveAttribute("data-workspace-theme","light");
  const requests=control.requests;await playAndStop(sb);expect(control.requests).toBe(requests);
  await capture(sb,"BL11-offline-cached-audio",["BL-11","BL-13","BL-14"],"actual verified cached audio after reload; catalog and audio blocked, not full shell offline");
  write("BL11-cache-evidence",await cacheRecords(sb));
  await capture(v,"BL13-viewer-independent",["BL-13"],"Viewer after shared workspace appearance change");
  await recordDiagnostics("multiwindow-diagnostics",d);
 }finally{await ctx.close()}
});
test("BL-14: actual touch/reduced-motion baseline with narrow controls and keyboard focus",async({browser})=>{
 test.setTimeout(60000);
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2,reducedMotion:"reduce",timezoneId:"America/Chicago"});
 const d=await prepare(ctx);
 try{
  const op=await open(ctx,"operator",390,844);await active(op);await fixture(op);
  await capture(op,"BL14-touch-reduced-motion",["BL-03","BL-14"],"native touch-emulated profile, DPR 2, reduced motion; no physical touch claim");
  await op.locator("#btnSettings").focus();await op.keyboard.press("Enter");await expect(op.locator("#settingsModal")).toBeVisible();
  await op.keyboard.press("Tab");await capture(op,"BL14-keyboard-focus",["BL-14"],"actual focused control with Settings modal");
  await op.keyboard.press("Escape");await expect(op.locator("#settingsModal")).toBeHidden();
  await recordDiagnostics("accessibility-diagnostics",d);
 }finally{await ctx.close()}
});
