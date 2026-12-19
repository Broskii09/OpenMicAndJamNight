const {test,expect}=require("./omjn-browser-fixtures");
const {installRoutes}=require("./hosting-probes");
test.beforeEach(async({context})=>{await installRoutes(context);});
const {openOperatorAdvancedSettings,openSoundboardSettings}=require("./omjn-test-helpers");


async function contrast(page,selector,surface=selector,property="color"){
  const result=await page.evaluate(({selector,surface,property})=>{
    const target=document.querySelector(selector),base=document.querySelector(surface);
    if(!target||!base)throw Error("Missing contrast target: "+selector);
    const read=value=>(value.match(/[\d.]+/g)||[]).map(Number);
    const fg=read(getComputedStyle(target)[property]),bg=read(getComputedStyle(base).backgroundColor);
    if(fg.length<3||bg.length<3||(bg.length===4&&bg[3]!==1))throw Error("Nonopaque contrast surface: "+surface);
    const alpha=(fg[3]??1)*Number(getComputedStyle(target).opacity||1);
    const rendered=fg.slice(0,3).map((v,i)=>v*alpha+bg[i]*(1-alpha));
    const lum=rgb=>rgb.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
    const a=lum(rendered),b=lum(bg);
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  },{selector,surface,property});
  return result;
}

test.describe("OMJN Phase 4B shared workspace appearance",()=>{
  test("theme is shared across Operator and Soundboard, independent of Viewer and canonical show state, and restored after reload",async({page,context},testInfo)=>{
    test.setTimeout(60000);
    // Deterministic local catalog; do not use real credentials or remote media.
    await context.route("**/soundboard_manifest.json",r=>r.fulfill({json:{categories:[]}}));
    await context.route("https://www.googleapis.com/**",r=>r.fulfill({status:403,body:"QA external request disabled"}));
    await context.route("https://embed.music.apple.com/**",r=>r.fulfill({body:"QA music placeholder"}));
    await context.route("https://open.spotify.com/**",r=>r.fulfill({body:"QA music placeholder"}));
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto("operator.html");
    const soundboard=await context.newPage(),viewer=await context.newPage();
    await soundboard.goto("soundboard.html");await viewer.goto("viewer.html");
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    await expect(soundboard.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    await expect(viewer.locator("body")).not.toHaveAttribute("data-workspace-theme",/./);
    const read=()=>page.evaluate(()=>localStorage.getItem(OMJN.scopedKey("showState.v1")));
    const viewerColor=await viewer.locator("body").evaluate(el=>getComputedStyle(el).color);
    await openOperatorAdvancedSettings(page);
    const before=await read();
    await page.locator("#workspaceTheme").selectOption("light");
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","light");
    await expect(soundboard.locator("body")).toHaveAttribute("data-workspace-theme","light");
    expect(await viewer.locator("body").evaluate(el=>getComputedStyle(el).color)).toBe(viewerColor);
    expect(await read()).toBe(before);
    expect(await contrast(page,"#workspaceTheme")).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(page,"#workspaceTheme",".workspaceAppearance","borderTopColor")).toBeGreaterThanOrEqual(3);
    expect(await contrast(page,"#workspaceThemeStatus",".workspaceAppearance")).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(page,"#siteUpdateStatus",".settingsPanelShell")).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator("#btnCloseSettings kbd")).toHaveText("ESC");
    await page.locator('.settingsTabBtn[data-tab="advanced"]').focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("#workspaceTheme")).toBeFocused();
    expect(await page.locator("#workspaceTheme").evaluate(el=>getComputedStyle(el).outlineStyle)).toBe("solid");
    expect(await page.locator("html").evaluate(el=>getComputedStyle(el).animationName)).toBe("none");
    await testInfo.attach("operator-light-settings",{body:await page.screenshot({animations:"disabled"}),contentType:"image/png"});
    await page.keyboard.press("Escape");
    await expect(page.locator("#settingsModal")).toBeHidden();
    await page.reload();
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","light");
    await openSoundboardSettings(soundboard);
    expect(await contrast(soundboard,"#workspaceTheme")).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(soundboard,"#workspaceThemeStatus",".workspaceAppearance")).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(soundboard,"#sbStopAll")).toBeGreaterThanOrEqual(4.5);
    await expect(soundboard.locator("#sbSettingsClose kbd")).toHaveText("ESC");
    await testInfo.attach("soundboard-light-settings",{body:await soundboard.screenshot({animations:"disabled",mask:[soundboard.locator("#sbApiKey"),soundboard.locator("#sbFolder")]}),contentType:"image/png"});
    await soundboard.locator("#workspaceTheme").selectOption("dark");
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    await expect(soundboard.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    await expect(viewer.locator("body")).not.toHaveAttribute("data-workspace-theme",/./);
  });
  test("invalid workspace preference falls back without changing or deleting legacy data",async({page})=>{
    await page.addInitScript(()=>localStorage.setItem("omjn.openmicandjamnight-test.workspace.appearance.v1","{invalid"));
    await page.goto("operator.html");
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    expect(await page.evaluate(()=>localStorage.getItem(OMJN.scopedKey("workspace.appearance.v1")))).toBe("{invalid");
    await openOperatorAdvancedSettings(page);
    await expect(page.locator("#workspaceTheme")).toHaveValue("dark");
    await page.locator("#workspaceTheme").selectOption("light");
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem(OMJN.scopedKey("workspace.appearance.v1"))))).toEqual({version:1,theme:"light"});
  });
  test("failed appearance save retains previous rendered and stored setting",async({page})=>{
    await page.goto("operator.html");await openOperatorAdvancedSettings(page);
    await page.evaluate(()=>{const save=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===OMJN.scopedKey("workspace.appearance.v1"))throw new DOMException("QA","QuotaExceededError");return save.call(this,k,v);};});
    await page.locator("#workspaceTheme").selectOption("light");
    await expect(page.locator("body")).toHaveAttribute("data-workspace-theme","dark");
    await expect(page.locator("#workspaceTheme")).toHaveValue("dark");
    await expect(page.locator("#workspaceThemeStatus")).toContainText("previous setting retained");
    expect(await page.evaluate(()=>localStorage.getItem(OMJN.scopedKey("workspace.appearance.v1")))).toBeNull();
  });
});
