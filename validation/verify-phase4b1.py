import hashlib, json, pathlib, subprocess, os
P=pathlib.Path
sha=lambda b:hashlib.sha256(b).hexdigest()
J=lambda x:(json.dumps(x,ensure_ascii=False,indent=2)+"\n").encode()
S="6a6d60830f68df242c5fcadb0acb178aabeb9058"
C="c3c56e9a2efa67973799e2392daed25fa155e051"
R="5e3e74ae497075eb6e2b15c8692530c275910ce7"
old_source="208c6fbc73fe2d5e4ae54469a55a9608f3f82fa5"
source_hash="fe5a641090392f59c11328f5f122931bd1f142182b74f6d9b45658bb74ffe0da"
host_hash="ca2de22b1e0941a87c23b102e109c9536e8a1aa6f99c00b186ab1e0f3e6d7edc"
old_hash="6b9075493462620afb5a7677d31524d3cba2a941f09161298b4ce6f16a6c1ae3"
source_runtime="46a1d3165396206bb8bc2a69bc04bfea6ee515d9cfc318dca7aae154792d4620"
host_runtime="6fd8581d85ebc7ab9901d9a864689fd1703fd0ff0ead5fb8e239b527102c1e48"
old_runtime="281c21154d21817436b43ec078c42ee38134ef7bec3920eb417b3583372c7cc9"
def git(root,*args):return subprocess.check_output(["git","-C",str(root),*args]).decode().strip()
assert git("staged","rev-parse","HEAD")==C
assert git("staged","rev-parse","HEAD^{tree}")=="13f3fe31c85711342ccc0cd66404350590763c2a"
assert git("rollback","rev-parse","HEAD")==R
assert git("rollback","rev-parse","HEAD^{tree}")=="0c97e8aefaa3c669566a65e6465eb372a684f83c"
assert git("baseline","rev-parse","HEAD")==S
assert git("staged","cat-file","-p","HEAD").splitlines()[1]=="parent "+R
def verify_payload(root,commit,manifest_hash,runtime_hash):
    raw=(root/"release-manifest.json").read_bytes()
    assert sha(raw)==manifest_hash,root
    m=json.loads(raw)
    assert m["schema"]==1 and m["sourceCommit"]==commit and m["environment"]=="test"
    assert len(m["files"])==23 and len({f["path"] for f in m["files"]})==23
    for f in m["files"]:
        b=(root/f["path"]).read_bytes()
        assert len(b)==f["bytes"] and sha(b)==f["sha256"],(root,f["path"])
    assert {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}=={f["path"] for f in m["files"]}|{"release-manifest.json"}
    assert sha(J([f for f in m["files"] if f["path"]!="site-version.json"]))==runtime_hash==m["runtimeSha256"]
    assert m["version"]==commit+"-"+runtime_hash[:16]+"-test"
    assert (root/"site-version.json").read_bytes()==J({"version":m["version"],"updatedAt":m["updatedAt"],"environment":"test"})
    assert ('const LOADED_RELEASE_SOURCE = "'+commit+'";').encode() in (root/"shared.js").read_bytes()
    return m,raw
src=P(os.environ["RUNNER_TEMP"])/"omjn-source"
dst=P("staged/TEST")
old=P("rollback/TEST")
sm,sraw=verify_payload(src,S,source_hash,source_runtime)
hm,hraw=verify_payload(dst,S,host_hash,host_runtime)
om,oraw=verify_payload(old,old_source,old_hash,old_runtime)
# This retained manifest is from exact downloaded artifact 17282280809.
# The source ZIP SHA-256 was independently verified from the continuation archive.
# The runner needs no cross-repository Actions token: equality with this exact
# manifest plus verification of all 23 entries proves the reconstructed payload.
artifact_manifest=P("validation/source-artifact-17282280809-manifest.json").read_bytes()
assert sha(artifact_manifest)==source_hash and sraw==artifact_manifest
for name in ("staged","rollback"):
    root=P(name)
    assert {p.name for p in root.iterdir()}-{".git"}=={".nojekyll","TEST","index.html","release-provenance.json"}
    assert len([p for p in root.rglob("*") if p.is_file() and ".git" not in p.relative_to(root).parts])==27
    assert (root/".nojekyll").read_bytes()==b""
assert (P("staged/index.html").read_bytes()==P("rollback/index.html").read_bytes())
assert sha(P("staged/release-provenance.json").read_bytes())=="b101be943ab684d11d708fd5d8604fd0a21c28f9fa8b8715770b0fe9dfe66569"
assert sha(P("rollback/release-provenance.json").read_bytes())=="366d2e21ce2e371fc8cbd286bf3e46a7b2523f99f9e427ef3c8609b7d6ca6de3"
prov=json.loads(P("staged/release-provenance.json").read_bytes())
assert prov["sourceCommit"]==S and prov["sourceArtifact"]==17282280809 and prov["certificationRuns"]==[50421310007,50421316681]
assert prov["sourceManifestSha256"]==source_hash and prov["sourceRuntimeSha256"]==source_runtime
assert prov["hostedManifestSha256"]==host_hash and prov["hostedRuntimeSha256"]==host_runtime
assert prov["namespace"]=="openmicandjamnight-test" and prov["rollbackCommit"]==R
def one(b,a,c):
    assert b.count(a)==1,a
    return b.replace(a,c,1)
assert hm["updatedAt"]==sm["updatedAt"]
for f in sm["files"]:
    name=f["path"]
    if name=="site-version.json":continue
    a=(src/name).read_bytes()
    b=(dst/name).read_bytes()
    if name in {"index.html","operator.html","viewer.html","soundboard.html"}:a=one(a,b"<head>",b'<head>\n  <meta name="robots" content="noindex,nofollow">')
    elif name=="shared.js":
        start=a.index(b"// Scope storage by path");end=a.index(b"\nconst CHANNEL_NAME",start)
        a=a[:start]+b'// Dedicated hosted TEST namespace; never migrate original-site records.\nconst APP_SCOPE = "openmicandjamnight-test";\n'+a[end:]
    elif name=="soundboard.js":
        start=a.index(b"function sbScopedStorageKey(");end=a.index(b"/* Soundboard page",start)
        a=a[:start]+b'function sbScopedStorageKey(suffix, legacyKey = ""){\n  // Dedicated hosted TEST: never read or copy original-site preferences.\n  return OMJN.scopedKey(suffix);\n}\n\n'+a[end:]
        a=one(a,b'const DB_NAME = "omjn_soundboard";',b'const DB_NAME = "omjn_" + OMJN.appScope + "_soundboard";')
    assert a==b,name
def site_files(root):
    return {p.relative_to(root).as_posix():p.read_bytes() for p in root.rglob("*") if p.is_file() and ".git" not in p.relative_to(root).parts}
a=site_files(P("rollback"));b=site_files(P("staged"))
assert set(a)==set(b) and len(a)==27
assert {n for n in a if a[n]!=b[n]}=={"TEST/app.css","TEST/operator.html","TEST/operator.js","TEST/shared.js","TEST/soundboard.html","TEST/site-version.json","TEST/release-manifest.json","release-provenance.json"}
print("PASS exact artifact-anchored source manifest + 23 source payload hashes, approved hosting transformations, exact 27-file candidate and rollback scope; 8 modified, 19 unchanged")
