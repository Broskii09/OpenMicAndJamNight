const {expect}=require("@playwright/test");
const fs=require("node:fs"),path=require("node:path");
const origin="http://127.0.0.1:3010",legacy=origin+"/OMJN/TEST/",hosted=origin+"/OpenMicAndJamNight/TEST/";
const scope="openmicandjamnight-test",prefix="omjn."+scope+".";
const candidate="13fd1836dc05beaa0f2899d417190c29c47d44b7",rollback="f6c9c97eae0baa134c70cf063917379179506654",legacyRollback="6a6d60830f68df242c5fcadb0acb178aabeb9058";
const audioDb="omjn_"+scope+"_soundboard";
const padSelector='.sbPad[data-sound-id="local_0_0"]';
function wave(){
  const rate=8000,samples=rate*12,bytes=samples*2,b=Buffer.alloc(44+bytes);
  b.write("RIFF");b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(bytes,40);
  for(let i=0;i<samples;i++)b.writeInt16LE(Math.round(12000*Math.sin(i*2*Math.PI*440/rate)),44+i*2);
  return b;
}
async function installRoutes(context,control={offline:false,downloads:0}){
  await context.route("**/*",async r=>{
    const url=r.request().url();
    if(url===hosted+"soundboard_manifest.json")return control.offline?r.abort():r.fulfill({json:{categories:[{label:"QA",sounds:[{name:"Cache Probe.wav",mimeType:"audio/wav",url:"./cache-probe.wav",modifiedTime:"hosting-v1"}]}]}});
    if(url===hosted+"cache-probe.wav"){control.downloads++;return control.offline?r.abort():r.fulfill({contentType:"audio/wav",body:wave()});}
    if(url===origin+"/OpenMicAndJamNight/"||url.startsWith(hosted)||url.startsWith(legacy))return r.continue();
    if(url.startsWith("https://embed.music.apple.com/")||url.startsWith("https://open.spotify.com/"))return r.fulfill({contentType:"text/html",body:"<!doctype html><title>Synthetic embedded player</title>"});
    return r.abort();
  });
  return control;
}
async function nativeAudioProbe(context){
  await context.addInitScript(()=>{
    window.__hostingAudio={starts:0,ends:0,stops:0,peaks:[],states:[],gestures:[]};
    const proto=AudioBufferSourceNode.prototype,start=proto.start,stop=proto.stop;
    proto.start=function(...args){
      const result=start.apply(this,args);
      if(this.buffer){
        const probe=window.__hostingAudio;probe.starts++;
        let peak=0;for(const sample of this.buffer.getChannelData(0))peak=Math.max(peak,Math.abs(sample));
        probe.peaks.push(peak);probe.states.push(this.context.state);probe.gestures.push(navigator.userActivation.hasBeenActive);
        this.addEventListener("ended",()=>probe.ends++,{once:true});
      }
      return result;
    };
    proto.stop=function(...args){const result=stop.apply(this,args);if(this.buffer)window.__hostingAudio.stops++;return result;};
  });
}
async function enableNative(page){
  const enable=page.locator("#sbEnableBtn");
  if(await enable.isVisible())await enable.click();
  await expect(page.locator("#sbEnable")).toBeHidden({timeout:15000});
}
async function playAndStop(page){
  await expect(page.locator(padSelector)).toBeVisible();
  await enableNative(page);
  const before=await page.evaluate(()=>({...window.__hostingAudio}));
  await page.locator(padSelector).click();
  await expect.poll(()=>page.evaluate(()=>window.__hostingAudio.starts)).toBe(before.starts+1);
  await expect(page.locator(padSelector)).toHaveAttribute("aria-pressed","true");
  const played=await page.evaluate(()=>window.__hostingAudio);
  expect(played.states.at(-1)).toBe("running");expect(played.gestures.at(-1)).toBe(true);expect(played.peaks.at(-1)).toBeGreaterThan(.2);
  await page.locator("#sbStopAll").click();
  await expect(page.locator(padSelector)).toHaveAttribute("aria-pressed","false");
  await expect.poll(()=>page.evaluate(()=>window.__hostingAudio.ends)).toBe(before.ends+1);
  expect(await page.evaluate(()=>window.__hostingAudio.stops)).toBeGreaterThan(before.stops);
}
async function cacheRecords(page){
  return page.evaluate(async dbName=>{
    if(!(await indexedDB.databases()).some(x=>x.name===dbName))return [];
    const db=await new Promise((resolve,reject)=>{const req=indexedDB.open(dbName);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    try{
      const entries=await new Promise((resolve,reject)=>{const req=db.transaction("files","readonly").objectStore("files").getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      return await Promise.all(entries.filter(x=>String(x.id).startsWith(OMJN.scopedKey("soundboard.audio.v2."))).map(async x=>({id:x.id,identity:x.identity,sha256:x.sha256,size:x.blob.size,actual:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await x.blob.arrayBuffer()))).map(n=>n.toString(16).padStart(2,"0")).join("")})));
    }finally{db.close();}
  },audioDb);
}
async function stamp(page,expected=candidate){
  await page.waitForFunction(()=>typeof OMJN!=="undefined"&&typeof OMJN.getLoadedReleaseSource==="function");
  expect(await page.evaluate(()=>({scope:OMJN.appScope,source:OMJN.getLoadedReleaseSource()}))).toEqual({scope,source:expected});
}
function switchFixture(which){
  const link=process.env.OMJN_HOSTED_LINK,dir=which==="rollback"?process.env.OMJN_ROLLBACK_DIR:which==="legacy-rollback"?process.env.OMJN_LEGACY_ROLLBACK_DIR:which==="candidate"?process.env.OMJN_CANDIDATE_DIR:null;
  if(!link||!dir||!fs.lstatSync(link).isSymbolicLink()||!fs.existsSync(path.join(dir,"TEST","release-manifest.json")))throw Error("Invalid isolated staging fixture paths");
  const temp=link+".next";
  if(fs.existsSync(temp))throw Error("Unexpected pending fixture switch");
  fs.symlinkSync(dir,temp,"dir");fs.renameSync(temp,link);
}
module.exports={origin,legacy,hosted,scope,prefix,candidate,rollback,legacyRollback,padSelector,installRoutes,nativeAudioProbe,enableNative,playAndStop,cacheRecords,stamp,switchFixture};
