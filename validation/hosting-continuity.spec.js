const {test,expect}=require("@playwright/test");
const {addPerformerFromFirstOpenSlot,openOperatorAdvancedSettings}=require("./omjn-test-helpers");
const {hosted,prefix,candidate,rollback,legacyRollback,padSelector,installRoutes,nativeAudioProbe,enableNative,playAndStop,cacheRecords,stamp,switchFixture}=require("./hosting-probes");

const active=p=>expect(p.locator("body")).toHaveAttribute("data-operator-ownership","active");
const canonical=p=>p.evaluate(()=>localStorage.getItem(OMJN.scopedKey("showState.v1")));
test("explicit ownership handoff is bounded, does not steal, and preserves history",async({page,context})=>{
  await installRoutes(context);
  await page.goto(hosted+"operator.html");await active(page);await stamp(page);
  await addPerformerFromFirstOpenSlot(page,"Bounded Hosting Handoff");
  const before=await canonical(page),standby=await context.newPage();
  await standby.goto(hosted+"operator.html");await expect(standby.locator("body")).toHaveAttribute("data-operator-ownership","standby");
  await standby.locator("#btnAcquireOperator").click();
  await expect(standby.locator("body")).toHaveAttribute("data-operator-ownership","standby");await active(page);expect(await canonical(page)).toBe(before);
  await standby.locator("#btnAcquireOperator").click();
  await expect(standby.locator("body")).toHaveAttribute("data-operator-ownership","pending");
  expect(await standby.locator("body > .container").evaluate(el=>el.inert)).toBe(true);
  await page.close();await active(standby);await stamp(standby);
  expect(await canonical(standby)).toBe(before);expect(await standby.locator("body > .container").evaluate(el=>el.inert)).toBe(false);
  await expect(standby.locator("#btnUndo")).toBeEnabled();
});
async function snapshot(op,sb){
  const state=await op.evaluate(async()=>{
    const s=OMJN.loadState(),read=k=>localStorage.getItem(OMJN.scopedKey(k));
    const ids=OMJN.mediaReferences(s).map(x=>x.id);
    const assets=[];
    for(const id of ids){const b=await OMJN.getAsset(id);if(!b)throw Error("Missing media "+id);assets.push({id,bytes:Array.from(new Uint8Array(await b.arrayBuffer()))});}
    return {canonical:read("showState.v1"),history:read("operator.history.v1"),historyMarker:read("operator.history.commit.v1"),queue:s.queue.map(q=>q.displayName),enableSponsorAdSlots:s.operatorPrefs.enableSponsorAdSlots,assets};
  });
  const prefs=await sb.evaluate(()=>Object.fromEntries(["soundboard.masterVol.v1","soundboard.pins.v1","soundboard.favs.v1","soundboard.fixedSources.v1","soundboard.catalog.v1.local"].map(k=>[k,localStorage.getItem(OMJN.scopedKey(k))])));
  return {state,prefs,cache:await cacheRecords(sb)};
}
async function openPair(context,source){
  const op=await context.newPage();await op.goto(hosted+"operator.html");await active(op);await stamp(op,source);
  const sb=await context.newPage();await sb.goto(hosted+"soundboard.html");await stamp(sb,source);
  await expect(sb.locator(padSelector)).toBeVisible();return {op,sb};
}
async function closePair(pair){await pair.sb.close();await pair.op.close();}
async function verifyPrefs(sb){
  await enableNative(sb);await expect(sb.locator("#sbMasterVol")).toHaveValue("63");
  const wrap=sb.locator(".sbPadWrap").filter({has:sb.locator(padSelector)});
  await expect(wrap.locator(".sbPinSelect")).toHaveValue("1");await expect(wrap.locator(".sbHotkey")).toHaveText("1");await expect(wrap.locator(".sbFavMini")).toHaveClass(/ on/);
}
for(const [label,rollbackKind,rollbackSource] of [["Phase 4B.1 to A1 to 4B.1","legacy-rollback",legacyRollback],["immediate prior A1 to refined A1 to prior A1 and re-upgrade","rollback",rollback]]){
test(`same hosted URL ${label} preserves show, history, settings, pins, media and verified offline audio`,async({context})=>{
  test.setTimeout(120000);
  const control={offline:false,downloads:0};await installRoutes(context,control);await nativeAudioProbe(context);
  const errors=[];context.on("page",p=>p.on("pageerror",e=>errors.push(e.message)));
  try{
    switchFixture(rollbackKind);
    let pair=await openPair(context,rollbackSource);
    const fixture=await pair.op.evaluate(async()=>{
      const s=OMJN.defaultState();s.showTitle="Phase 3F synthetic continuity";s.operatorPrefs.enableSponsorAdSlots=true;
      const c=document.createElement("canvas");c.width=32;c.height=32;const x=c.getContext("2d");x.fillStyle="#cc3311";x.fillRect(0,0,32,32);
      const image=await new Promise(resolve=>c.toBlob(resolve,"image/png"));await OMJN.putAsset("continuity-image",image);
      s.queue=[{id:"continuity-slot",displayName:"3F image performer",slotTypeId:"musician",status:"QUEUED",media:{imageAssetId:"continuity-image",mediaLayout:"IMAGE_ONLY"}}];return s;
    });
    if(rollbackKind==="rollback")pair.op.once("dialog",d=>d.accept());
    await pair.op.locator("#importFile").setInputFiles({name:"continuity.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))});
    await expect.poll(()=>pair.op.evaluate(()=>OMJN.loadState().showTitle)).toBe(fixture.showTitle);
    await addPerformerFromFirstOpenSlot(pair.op,"3F history performer");await expect(pair.op.locator("#btnUndo")).toBeEnabled();
    await enableNative(pair.sb);
    pair.sb.once("dialog",d=>d.accept("63"));await pair.sb.locator("#sbMasterVolReadout").click();
    const wrap=pair.sb.locator(".sbPadWrap").filter({has:pair.sb.locator(padSelector)});
    await wrap.locator(".sbPinSelect").selectOption("1");await wrap.locator(".sbFavMini").click();await verifyPrefs(pair.sb);
    await playAndStop(pair.sb);
    const initial=await snapshot(pair.op,pair.sb);
    expect(initial.state.queue).toContain("3F image performer");expect(initial.state.queue).toContain("3F history performer");
    expect(initial.state.enableSponsorAdSlots).toBe(true);expect(JSON.parse(initial.state.history).undo.length).toBeGreaterThan(0);
    expect(initial.state.historyMarker).toBeTruthy();expect(initial.state.assets).toHaveLength(1);expect(initial.state.assets[0].bytes.length).toBeGreaterThan(0);
    expect(JSON.parse(initial.prefs["soundboard.pins.v1"])["1"]).toBe("local_0_0");expect(initial.prefs["soundboard.masterVol.v1"]).toBe("63");
    expect(initial.cache).toHaveLength(1);expect(initial.cache[0].sha256).toBe(initial.cache[0].actual);const downloads=control.downloads;expect(downloads).toBeGreaterThan(0);
    await closePair(pair);control.offline=true;switchFixture("candidate");
    pair=await openPair(context,candidate);
    expect(await snapshot(pair.op,pair.sb)).toEqual(initial);await verifyPrefs(pair.sb);await expect(pair.op.locator("#btnUndo")).toBeEnabled();
    await playAndStop(pair.sb);expect(control.downloads).toBe(downloads);
    pair.op.once("dialog",d=>d.accept());
    await pair.op.locator("#btnUndo").click();await expect.poll(()=>pair.op.evaluate(()=>OMJN.loadState().queue.some(q=>q.displayName==="3F history performer"))).toBe(false);
    await expect(pair.op.locator("#btnRedo")).toBeEnabled();pair.op.once("dialog",d=>d.accept());await pair.op.locator("#btnRedo").click();
    await expect.poll(()=>pair.op.evaluate(()=>OMJN.loadState().queue.some(q=>q.displayName==="3F history performer"))).toBe(true);
    await openOperatorAdvancedSettings(pair.op);const beforeTheme=await canonical(pair.op);
    await pair.op.locator("#workspaceTheme").selectOption("light");
    await expect(pair.sb.locator("body")).toHaveAttribute("data-workspace-theme","light");expect(await canonical(pair.op)).toBe(beforeTheme);
    await pair.op.locator("#btnCloseSettings").click();
    const upgraded=await snapshot(pair.op,pair.sb);
    expect(upgraded.state.queue).toEqual(initial.state.queue);expect(upgraded.state.assets).toEqual(initial.state.assets);
    expect(upgraded.prefs).toEqual(initial.prefs);expect(upgraded.cache).toEqual(initial.cache);
    await closePair(pair);switchFixture(rollbackKind);
    pair=await openPair(context,rollbackSource);
    expect(await snapshot(pair.op,pair.sb)).toEqual(upgraded);await verifyPrefs(pair.sb);await expect(pair.op.locator("#btnUndo")).toBeEnabled();
    expect(await pair.op.evaluate(()=>JSON.parse(localStorage.getItem(OMJN.scopedKey("workspace.appearance.v1"))))).toEqual({version:1,theme:"light"});
    await playAndStop(pair.sb);expect(control.downloads).toBe(downloads);
    await closePair(pair);
    if(rollbackKind==="rollback"){
      switchFixture("candidate");pair=await openPair(context,candidate);
      expect(await snapshot(pair.op,pair.sb)).toEqual(upgraded);await verifyPrefs(pair.sb);await expect(pair.op.locator("#btnUndo")).toBeEnabled();
      expect(await pair.op.evaluate(()=>JSON.parse(localStorage.getItem(OMJN.scopedKey("workspace.appearance.v1"))))).toEqual({version:1,theme:"light"});
      await playAndStop(pair.sb);expect(control.downloads).toBe(downloads);await closePair(pair);
    }
    expect(errors).toEqual([]);
    console.log("PASS exact same-origin/path synthetic "+label+", committed history, prefs, pins, media and native offline playback; no remote rollback");
  }finally{for(const p of context.pages())await p.close();switchFixture("candidate");}
});
}
