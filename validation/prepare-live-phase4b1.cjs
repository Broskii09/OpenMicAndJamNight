// Live-only adapter of exact staging-certified tests. Do not modify runtime or staged tests.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const expected={
  "hosting-probes.js": "48a2cb855f911d8efd2a808dc5febbeff160572c",
  "hosting-isolation.spec.js": "23a809261b838730e500ddce7474e0f75a92373f",
  "hosting-workspace-appearance.spec.js": "b31a6afdfe6eef6f3c0bbb166fa8d03b30d6a4f7",
  "hosting-continuity.spec.js": "39beddcf48bc60179d61d49578fa7ec6165f07fb"
};
const generate=function generate(sources){
  const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error("Unexpected live adaptation anchor: "+a.slice(0,120));return s.replace(a,()=>b)};
  let p=one(sources["hosting-probes.js"],'const origin="http://127.0.0.1:3010",legacy=origin+"/OMJN/TEST/",hosted=origin+"/OpenMicAndJamNight/TEST/";','const origin="https://broskii09.github.io",legacy=origin+"/__omjn_validation_sentinel__/",hosted=origin+"/OpenMicAndJamNight/TEST/";');
  p=one(p,'    if(url===origin+"/OpenMicAndJamNight/"||url.startsWith(hosted)||url.startsWith(legacy))return r.continue();','    // Never navigate the real legacy TEST or production application.\n    if(url===legacy)return r.fulfill({contentType:"text/html",body:"<!doctype html><title>Synthetic isolation sentinel</title>"});\n    if(url===origin+"/OpenMicAndJamNight/"||url.startsWith(hosted))return r.continue();');
  const start=p.indexOf("function switchFixture("),end=p.indexOf("module.exports=",start);
  if(start<0||end<start)throw Error("Cannot exclude local fixture switch");
  p=p.slice(0,start)+p.slice(end);
  p=one(p,"stamp,switchFixture};","stamp};");
  p=one(p,'const fs=require("node:fs"),path=require("node:path");\n',"");
  let iso=one(sources["hosting-isolation.spec.js"],'require("./hosting-probes")','require("./live-hosting-probes")');
  iso=one(iso,'  await old.goto(legacy+"operator.html");\n  await expect(old.locator("body")).toHaveAttribute("data-operator-ownership","active");\n  await addPerformerFromFirstOpenSlot(old,"Legacy Isolation Sentinel");\n  await startNextPerformer(old);\n  await old.evaluate(()=>{','  await old.goto(legacy);\n  await old.evaluate(()=>{\n    localStorage.setItem("omjn.test.showState.v1",JSON.stringify({queue:[{displayName:"Legacy Isolation Sentinel"}]}));\n    // Hold an actual native lock in the synthetic legacy namespace.\n    window.__sentinelLock=navigator.locks.request("omjn.test.operator.owner.v1",()=>new Promise(()=>{}));');
  iso=one(iso,'  const oldRaw=await old.evaluate(()=>localStorage.getItem("omjn.test.showState.v1"));','  await expect.poll(()=>old.evaluate(async()=> (await navigator.locks.query()).held.some(x=>x.name==="omjn.test.operator.owner.v1"))).toBe(true);\n  const oldRaw=await old.evaluate(()=>localStorage.getItem("omjn.test.showState.v1"));');
  iso=one(iso,'PASS same-origin legacy and hosted active Operators, preview standby, Viewer sync, Soundboard command, scoped storage/channel/asset/audio-cache, root redirect.','PASS live HTTPS same-origin synthetic legacy native lock and hosted Operator, standby, Viewer sync, Soundboard command and native audio, scoped storage/channel/asset/audio-cache, root redirect; no production or legacy application loaded.');
  iso+=`
test("live HTTPS verified cached audio plays after reload with catalog and audio requests blocked",async({page,context})=>{
  const control={offline:false,downloads:0};
  await installRoutes(context,control);await nativeAudioProbe(context);
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(hosted+"soundboard.html");await stamp(page);await playAndStop(page);
  const cached=await cacheRecords(page);
  expect(cached).toHaveLength(1);expect(cached[0].sha256).toBe(cached[0].actual);
  const downloads=control.downloads;expect(downloads).toBeGreaterThan(0);
  control.offline=true;
  await page.reload();await stamp(page);await playAndStop(page);
  expect(control.downloads).toBe(downloads);expect(await cacheRecords(page)).toEqual(cached);
  expect(errors).toEqual([]);
  console.log("PASS live HTTPS real cached audio after reload, native activation and Stop All; external audio and catalog unavailable");
});
`;
  let theme=one(sources["hosting-workspace-appearance.spec.js"],'require("./hosting-probes")','require("./live-hosting-probes")');
  theme=one(theme,'const {installRoutes}=','const {installRoutes,stamp}=');
  theme=one(theme,'test.beforeEach(async({context})=>{await installRoutes(context);});','test.beforeEach(async({context})=>{await installRoutes(context);});\ntest.afterEach(async({context})=>{for(const page of context.pages())if(!page.isClosed()&&page.url().startsWith("https://broskii09.github.io/OpenMicAndJamNight/TEST/"))await stamp(page);});');
  let ownership=sources["hosting-continuity.spec.js"];
  const cut=ownership.indexOf("async function snapshot(");
  if(cut<0)throw Error("Cannot isolate ownership test");
  ownership=ownership.slice(0,cut);
  ownership=one(ownership,'require("./hosting-probes")','require("./live-hosting-probes")');
  ownership=one(ownership,'const {hosted,prefix,candidate,rollback,legacyRollback,padSelector,installRoutes,nativeAudioProbe,enableNative,playAndStop,cacheRecords,stamp,switchFixture}=','const {hosted,installRoutes,stamp}=');
  if([p,iso,theme,ownership].some(s=>s.includes('http://127.0.0.1')||s.includes('switchFixture(')||s.includes('autoplay-policy')))throw Error("Unsafe live test adaptation");
  return {"live-hosting-probes.js":p,"live-hosting-isolation.spec.js":iso,"live-hosting-appearance.spec.js":theme,"live-hosting-ownership.spec.js":ownership};
};
const output=process.argv[2];if(!output||!fs.statSync(output).isDirectory())throw Error("Existing test directory required");
const sources={};for(const [name,sha] of Object.entries(expected)){const b=fs.readFileSync(path.join(__dirname,name));const actual=crypto.createHash("sha1").update(Buffer.from("blob "+b.length+"\0")).update(b).digest("hex");if(actual!==sha)throw Error("Staged test fingerprint drift: "+name);sources[name]=b.toString("utf8");}
for(const [name,code] of Object.entries(generate(sources))){new Function("require","module","exports",code);fs.writeFileSync(path.join(output,name),code,{flag:"wx"});console.log("Prepared live-only",name);}
