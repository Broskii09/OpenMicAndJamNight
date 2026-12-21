const {test,expect}=require("@playwright/test");
const {addPerformerFromFirstOpenSlot,startNextPerformer}=require("./omjn-test-helpers");
const {origin,legacy,hosted,scope,prefix,installRoutes,nativeAudioProbe,playAndStop,cacheRecords,stamp}=require("./hosting-probes");
test("hosted TEST uses separate locks, state, channels, settings and IndexedDB on the SAME origin",async({context,page})=>{
  test.setTimeout(90000);
  await installRoutes(context);
  await nativeAudioProbe(context);
  const errors=[];
  const old=await context.newPage();
  await old.goto(legacy+"operator.html");
  await expect(old.locator("body")).toHaveAttribute("data-operator-ownership","active");
  await addPerformerFromFirstOpenSlot(old,"Legacy Isolation Sentinel");
  await startNextPerformer(old);
  await old.evaluate(()=>{
    localStorage.setItem("omjn_soundboard_master_vol_v1","77");
    localStorage.setItem("omjn.test.soundboard.masterVol.v1","81");
    localStorage.setItem("omjn.prod.showState.v1","PRODUCTION SENTINEL");
    localStorage.setItem("omjn.showState.v1","UNSCOPED SENTINEL");
  });
  const oldRaw=await old.evaluate(()=>localStorage.getItem("omjn.test.showState.v1"));
  await context.addInitScript(()=>{
    window.__reads=[];window.__writes=[];window.__db=[];window.__bc=[];window.__locks=[];
    const get=Storage.prototype.getItem,set=Storage.prototype.setItem,open=IDBFactory.prototype.open,BC=window.BroadcastChannel;
    Storage.prototype.getItem=function(k){window.__reads.push(String(k));return get.call(this,k)};
    Storage.prototype.setItem=function(k,v){window.__writes.push(String(k));return set.call(this,k,v)};
    const remove=Storage.prototype.removeItem,clear=Storage.prototype.clear;
    Storage.prototype.removeItem=function(k){window.__writes.push(String(k));return remove.call(this,k)};
    Storage.prototype.clear=function(){window.__writes.push("UNSCOPED CLEAR");return clear.call(this)};
    const lp=Object.getPrototypeOf(navigator.locks),request=lp.request;
    lp.request=function(name,...args){window.__locks.push({name:String(name),steal:!!args[0]?.steal});return request.call(this,name,...args)};
    IDBFactory.prototype.open=function(n,...args){window.__db.push(n);return open.call(this,n,...args)};
    window.BroadcastChannel=class extends BC{constructor(n){super(n);window.__bc.push(n)}};
  });
  const track=p=>p.on("pageerror",e=>errors.push(e.message));
  track(page);
  await page.goto(origin+"/OpenMicAndJamNight/");
  await expect(page).toHaveURL(hosted);
  await page.waitForFunction(()=>typeof OMJN !== 'undefined' && typeof OMJN.appScope === 'string');
  expect(await page.evaluate(()=>OMJN.appScope)).toBe(scope);
  await stamp(page);
  await expect(page.getByRole("link",{name:"Open Operator"})).toHaveAttribute("href","./operator.html");
  await expect(page.getByRole("link",{name:"Open Viewer"})).toHaveAttribute("href","./viewer.html");
  await expect(page.getByRole("link",{name:"Soundboard",exact:true})).toHaveAttribute("href","./soundboard.html");
  const op=await context.newPage();track(op);await op.goto(hosted+"operator.html");
  await expect(op.locator("body")).toHaveAttribute("data-operator-ownership","active");
  expect(await op.evaluate(()=>OMJN.loadState().queue.some(s=>s.displayName==="Legacy Isolation Sentinel"))).toBe(false);
  const standby=await context.newPage();track(standby);await standby.goto(hosted+"operator.html");
  await expect(standby.locator("body")).toHaveAttribute("data-operator-ownership","standby");
  await addPerformerFromFirstOpenSlot(op,"Hosted Isolation Sentinel");
  await startNextPerformer(op);
  const viewer=await context.newPage();track(viewer);await viewer.goto(hosted+"viewer.html");
  await expect(viewer.locator("#nowName")).toContainText("Hosted Isolation Sentinel");
  const soundboard=await context.newPage();track(soundboard);await soundboard.goto(hosted+"soundboard.html");
  await expect(soundboard.locator("#sbNow")).toContainText("Hosted Isolation Sentinel");
  if(await soundboard.locator("#sbEnableBtn").isVisible()) await soundboard.locator("#sbEnableBtn").click();
  await expect(soundboard.locator("#sbEnable")).toBeHidden();
  const before=await op.evaluate(()=>OMJN.loadState().timer.baseDurationMs);
  await soundboard.locator("#sbPlus30").click();
  await expect.poll(()=>op.evaluate(()=>OMJN.loadState().timer.baseDurationMs)).toBe(before+30000);
  expect(await old.evaluate(()=>localStorage.getItem("omjn.test.showState.v1"))).toBe(oldRaw);
  expect(await old.evaluate(()=>localStorage.getItem("omjn.prod.showState.v1"))).toBe("PRODUCTION SENTINEL");
  // Actual asset write/read and real Soundboard local audio cache path.
  expect(await op.evaluate(async()=>{await OMJN.putAsset("hosted-probe",new Blob(["probe"]));return !!await OMJN.getAsset("hosted-probe")})).toBe(true);
  expect(await op.evaluate(()=>window.__db)).toContain("omjn_openmicandjamnight-test_assets_v1");
  await playAndStop(soundboard);
  const records=await cacheRecords(soundboard);
  expect(records).toHaveLength(1);expect(records[0].sha256).toBe(records[0].actual);expect(records[0].size).toBeGreaterThan(44);
  const held=await op.evaluate(async()=> (await navigator.locks.query()).held.map(x=>x.name));
  expect(held).toContain(prefix+"operator.owner.v1");expect(held).toContain("omjn.test.operator.owner.v1");
  await expect.poll(()=>soundboard.evaluate(async()=>{const dbs=await indexedDB.databases();return dbs.map(d=>d.name)})).toContain("omjn_openmicandjamnight-test_soundboard");
  expect(await soundboard.evaluate(()=>window.__db)).toContain("omjn_openmicandjamnight-test_soundboard");
  // Read/write instrumentation verifies no legacy pref migration or cross-scope access.
  for(const p of [page,op,viewer,soundboard,standby]){
    await stamp(p);
    const audit=await p.evaluate(()=>({reads:window.__reads,writes:window.__writes,channels:window.__bc,dbs:window.__db,locks:window.__locks}));
    expect(audit.locks.filter(k=>k.name!==prefix+"operator.owner.v1"||k.steal)).toEqual([]);
    expect([...audit.reads,...audit.writes].filter(k=>!k.startsWith(prefix))).toEqual([]);
    expect(audit.channels.filter(k=>k!=="omjn_openmicandjamnight-test_channel_v1")).toEqual([]);
    expect(audit.dbs.filter(k=>!k.startsWith("omjn_openmicandjamnight-test_"))).toEqual([]);
  }
  expect(await old.evaluate(()=>localStorage.getItem("omjn_soundboard_master_vol_v1"))).toBe("77");
  expect(await old.evaluate(()=>localStorage.getItem("omjn.test.soundboard.masterVol.v1"))).toBe("81");
  expect(await old.evaluate(()=>localStorage.getItem("omjn.test.showState.v1"))).toBe(oldRaw);
  expect(await old.evaluate(()=>localStorage.getItem("omjn.showState.v1"))).toBe("UNSCOPED SENTINEL");
  expect(errors).toEqual([]);
  console.log("PASS same-origin legacy and hosted active Operators, preview standby, Viewer sync, Soundboard command, scoped storage/channel/asset/audio-cache, root redirect.");
});

test("portable archive restores real image into a fresh hosted browser profile",async({browser})=>{
  const a=await browser.newContext({timezoneId:"America/Chicago",acceptDownloads:true}),b=await browser.newContext({timezoneId:"America/Chicago",acceptDownloads:true});
  try{
    await installRoutes(a);await installRoutes(b);
    const op=await a.newPage();await op.goto(hosted+"operator.html");await expect(op.locator("body")).toHaveAttribute("data-operator-ownership","active");
    const fixture=await op.evaluate(async()=>{
      const s=OMJN.defaultState();s.showTitle="Hosted archive probe";s.operatorPrefs.enableSponsorAdSlots=true;
      const c=document.createElement("canvas");c.width=32;c.height=32;const x=c.getContext("2d");x.fillStyle="#cc3311";x.fillRect(0,0,32,32);
      const image=await new Promise(resolve=>c.toBlob(resolve,"image/png"));
      await OMJN.putAsset("host-image",image);
      s.queue=[{id:"host-slot",displayName:"Hosted archive performer",slotTypeId:"musician",status:"QUEUED",media:{imageAssetId:"host-image",mediaLayout:"IMAGE_ONLY"}}];
      return s;
    });
    op.once("dialog",d=>d.accept());
    await op.locator("#importFile").setInputFiles({name:"fixture.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))});
    await expect.poll(()=>op.evaluate(()=>OMJN.loadState().showTitle)).toBe(fixture.showTitle);
    await op.locator("#btnSettings").click();await op.locator('.settingsTabBtn[data-tab="advanced"]').click();
    const pending=op.waitForEvent("download");await op.locator("#btnExportShowArchive").click();const download=await pending,stream=await download.createReadStream(),parts=[];
    for await(const part of stream)parts.push(part);
    const target=await b.newPage();await target.goto(hosted+"operator.html");await expect(target.locator("body")).toHaveAttribute("data-operator-ownership","active");
    expect(await target.evaluate(()=>OMJN.listAssetKeys())).toEqual([]);
    await target.locator("#btnSettings").click();await target.locator('.settingsTabBtn[data-tab="advanced"]').click();
    target.once("dialog",d=>d.accept());
    await target.locator("#showArchiveFile").setInputFiles({name:"probe.omjnshow",mimeType:"application/octet-stream",buffer:Buffer.concat(parts)});
    await expect(target.locator("#showArchiveStatus")).toContainText("Archive restored — 1");
    const source=await op.evaluate(async()=>Array.from(new Uint8Array(await (await OMJN.getAsset("host-image")).arrayBuffer())));
    const restored=await target.evaluate(async()=>{const id=OMJN.mediaReferences(OMJN.loadState())[0].id;return {scope:OMJN.appScope,id,bytes:Array.from(new Uint8Array(await(await OMJN.getAsset(id)).arrayBuffer()))};});
    await stamp(op);await stamp(target);
    expect(restored.scope).toBe(scope);expect(restored.id).not.toBe("host-image");expect(restored.bytes).toEqual(source);
    console.log("PASS fresh-profile portable archive via actual hosted Operator controls, remapped media and byte integrity");
  }finally{await a.close();await b.close();}
});
