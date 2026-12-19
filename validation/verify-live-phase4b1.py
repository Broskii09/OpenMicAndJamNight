"""Exact live HTTPS comparison; no application mutation or production requests."""
import hashlib,json,pathlib,subprocess,time,urllib.request,urllib.parse,ssl
P=pathlib.Path
root=P("staged")
base="https://broskii09.github.io/OpenMicAndJamNight/"
commit="c3c56e9a2efa67973799e2392daed25fa155e051"
source="6a6d60830f68df242c5fcadb0acb178aabeb9058"
expected_manifest="ca2de22b1e0941a87c23b102e109c9536e8a1aa6f99c00b186ab1e0f3e6d7edc"
expected_runtime="6fd8581d85ebc7ab9901d9a864689fd1703fd0ff0ead5fb8e239b527102c1e48"
sha=lambda b:hashlib.sha256(b).hexdigest()
def git(*args):return subprocess.check_output(["git","-C",str(root),*args]).decode().strip()
assert git("rev-parse","HEAD")==commit
assert git("rev-parse","HEAD^{tree}")=="13f3fe31c85711342ccc0cd66404350590763c2a"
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
assert sha((root/"release-provenance.json").read_bytes())=="b101be943ab684d11d708fd5d8604fd0a21c28f9fa8b8715770b0fe9dfe66569"
prov=json.loads((root/"release-provenance.json").read_bytes())
assert prov["sourceCommit"]==source and prov["sourceArtifact"]==17282280809 and prov["hostedManifestSha256"]==expected_manifest and prov["namespace"]=="openmicandjamnight-test"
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
for path in ("index.html","release-provenance.json"):
    assert get(path)==(root/path).read_bytes(),path
print("PASS public HTTPS exact bytes: 24 TEST files plus root redirect and provenance (26 public file URLs); manifest "+expected_manifest,flush=True)
