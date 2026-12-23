"""Exact live HTTPS comparison; no application mutation or production requests."""
import hashlib,json,pathlib,subprocess,time,urllib.request,urllib.parse,ssl
P=pathlib.Path
root=P("staged")
base="https://broskii09.github.io/OpenMicAndJamNight/"
commit="ef00504e281c2437afbf6570984ece9099920cc2"
source="13fd1836dc05beaa0f2899d417190c29c47d44b7"
expected_manifest="0d35673e2360c8b3d6d87ad8d6c818697c8457b8806797a07504ecb1dcd2e98a"
expected_runtime="ba87240e0377a2853dd2154fb94d9fd5c056c93767ab04311e5b3b5856632fd2"
sha=lambda b:hashlib.sha256(b).hexdigest()
def git(*args):return subprocess.check_output(["git","-C",str(root),*args]).decode().strip()
assert git("rev-parse","HEAD")==commit
assert git("rev-parse","HEAD^{tree}")=="bdd4eedfeb61e5df5bef41dc75ea9b239b5ac5d1"
assert {p.name for p in root.iterdir()}-{".git"}=={".nojekyll","TEST","index.html","release-provenance.json"}
assert (root/".nojekyll").read_bytes()==b""
manifest=(root/"TEST/release-manifest.json").read_bytes()
assert sha(manifest)==expected_manifest
m=json.loads(manifest)
assert m["sourceCommit"]==source and m["environment"]=="test" and m["schema"]==1
assert len(m["files"])==23 and len({f["path"] for f in m["files"]})==23
assert m["runtimeSha256"]==expected_runtime
assert m["version"]==source+"-"+expected_runtime[:16]+"-test"
runtime=[f for f in m["files"] if f["path"]!="site-version.json"]
assert sha((json.dumps(runtime,ensure_ascii=False,indent=2)+"\n").encode())==expected_runtime
assert {p.relative_to(root/"TEST").as_posix() for p in (root/"TEST").rglob("*") if p.is_file()}=={f["path"] for f in m["files"]}|{"release-manifest.json"}
assert sha((root/"release-provenance.json").read_bytes())=="344bbc2d9c5ff5c22cbf1356f9603e363c85cfe3c577109abbe06a9fb127fc14"
prov=json.loads((root/"release-provenance.json").read_bytes())
assert prov["sourceCommit"]==source and prov["sourceArtifact"]==17512338122 and prov["hostedManifestSha256"]==expected_manifest and prov["namespace"]=="openmicandjamnight-test"
tls=ssl.create_default_context()
def get(path):
    url=base+urllib.parse.quote(path,safe="/")
    req=urllib.request.Request(url,headers={"Cache-Control":"no-cache","Pragma":"no-cache","User-Agent":"OMJN-release-verification"})
    with urllib.request.urlopen(req,timeout=30,context=tls) as r:
        assert r.status==200 and r.geturl()==url,(path,r.status,r.geturl())
        b=r.read()
    print("HTTPS 200",path,len(b),sha(b),flush=True)
    return b
# Allow bounded normal Pages/edge convergence of the version marker.
# Never accept stale or mixed payload bytes as a passing result.
for attempt in range(24):
    try:
        raw=get("TEST/release-manifest.json")
        if raw==manifest:break
        print("Waiting for exact manifest; observed SHA-256",sha(raw),flush=True)
    except (OSError,AssertionError) as e:print("Waiting for Pages HTTPS availability:",str(e),flush=True)
    if attempt==23:raise RuntimeError("Expected exact release manifest did not converge")
    time.sleep(10)
assert sha(raw)==expected_manifest
for f in m["files"]:
    path="TEST/"+f["path"]
    expected=(root/path).read_bytes()
    assert len(expected)==f["bytes"] and sha(expected)==f["sha256"],path
    actual=get(path)
    assert len(actual)==f["bytes"] and sha(actual)==f["sha256"] and actual==expected,path
for path in ("index.html","release-provenance.json",".nojekyll"):
    assert get(path)==(root/path).read_bytes(),path
print("PASS public HTTPS exact bytes: 24 TEST files plus root redirect, provenance and .nojekyll (27 public file URLs); manifest "+expected_manifest,flush=True)
