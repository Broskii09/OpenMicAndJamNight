import hashlib, json, pathlib, subprocess, os
P=pathlib.Path
sha=lambda b:hashlib.sha256(b).hexdigest()
J=lambda x:(json.dumps(x,ensure_ascii=False,indent=2)+"\n").encode()
S="13fd1836dc05beaa0f2899d417190c29c47d44b7"
C="ef00504e281c2437afbf6570984ece9099920cc2"
R="ec6fa81d8fba27d92d04fffb0b2f44e9cef3ef38"
L="c3c56e9a2efa67973799e2392daed25fa155e051"
old_source="f6c9c97eae0baa134c70cf063917379179506654"
legacy_source="6a6d60830f68df242c5fcadb0acb178aabeb9058"
source_hash="d63b9377d8e5bf0e262edd23bed6493e486cf6af802d61b4b9bdef3d7d969d7d"
host_hash="0d35673e2360c8b3d6d87ad8d6c818697c8457b8806797a07504ecb1dcd2e98a"
old_hash="0f0c701839e40807a0cd2bc0f32b8f0b7742465e9e8fe13fb70f43e27ee2f14f"
legacy_hash="ca2de22b1e0941a87c23b102e109c9536e8a1aa6f99c00b186ab1e0f3e6d7edc"
source_runtime="f2c02b391865bc4aff7c61d7f154e574e1e11209832fd232de4701fa9f6fef1d"
host_runtime="ba87240e0377a2853dd2154fb94d9fd5c056c93767ab04311e5b3b5856632fd2"
old_runtime="a710a2eb059763f9ca992be23dbebcc5698847809fabe47f8b79100fbfa191c5"
legacy_runtime="6fd8581d85ebc7ab9901d9a864689fd1703fd0ff0ead5fb8e239b527102c1e48"
def git(root,*args):return subprocess.check_output(["git","-C",str(root),*args]).decode().strip()
assert git("staged","rev-parse","HEAD")==C
assert git("staged","rev-parse","HEAD^{tree}")=="bdd4eedfeb61e5df5bef41dc75ea9b239b5ac5d1"
assert git("rollback","rev-parse","HEAD")==R
assert git("rollback","rev-parse","HEAD^{tree}")=="347769d6d3834766eb7405e433770d811aa11f13"
assert git("legacy-rollback","rev-parse","HEAD")==L
assert git("legacy-rollback","rev-parse","HEAD^{tree}")=="13f3fe31c85711342ccc0cd66404350590763c2a"
assert git("baseline","rev-parse","HEAD")==S
assert git("baseline","rev-parse","HEAD^{tree}")=="553c8429217b6bde1c5fe756b756a4984ec5651c"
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
lm,lraw=verify_payload(P("legacy-rollback/TEST"),legacy_source,legacy_hash,legacy_runtime)
# This retained manifest is from exact downloaded artifact 17512338122.
# The source ZIP SHA-256 was independently verified from the continuation archive.
# The runner needs no cross-repository Actions token: equality with this exact
# manifest plus verification of all 23 entries proves the reconstructed payload.
artifact_manifest=P("validation/source-artifact-17512338122-manifest.json").read_bytes()
assert sha(artifact_manifest)==source_hash and sraw==artifact_manifest
for name in ("staged","rollback","legacy-rollback"):
    root=P(name)
    assert {p.name for p in root.iterdir()}-{".git"}=={".nojekyll","TEST","index.html","release-provenance.json"}
    assert len([p for p in root.rglob("*") if p.is_file() and ".git" not in p.relative_to(root).parts])==27
    assert (root/".nojekyll").read_bytes()==b""
assert (P("staged/index.html").read_bytes()==P("rollback/index.html").read_bytes()==P("legacy-rollback/index.html").read_bytes())
assert git("staged","hash-object","release-provenance.json")=="dcffd0d9cc0df66aaa86f5da120f1f932689b632"
assert git("rollback","hash-object","release-provenance.json")=="4fbb45073c0f3a5013af51bcbdb67a23b13eb0a3"
assert sha(P("legacy-rollback/release-provenance.json").read_bytes())=="b101be943ab684d11d708fd5d8604fd0a21c28f9fa8b8715770b0fe9dfe66569"
prov=json.loads(P("staged/release-provenance.json").read_bytes())
assert prov["sourceCommit"]==S and prov["sourceArtifact"]==17512338122 and prov["certificationRuns"]==[50974424355,50974433539]
assert prov["sourceManifestSha256"]==source_hash and prov["sourceRuntimeSha256"]==source_runtime
assert prov["hostedManifestSha256"]==host_hash and prov["hostedRuntimeSha256"]==host_runtime
assert prov["namespace"]=="openmicandjamnight-test" and prov["rollbackCommit"]==R and prov["phase4b1RollbackCommit"]==L
assert prov["sourceRun"]==50974424355 and prov["sourceArtifactSha256"]=="37750086c6c717460a00775a3c8ca2d0e913eed6e3fa7a7bbd3f454a0f883a77"
assert prov["rollbackBranch"]=="candidate-a1-f6c9c97" and prov["phase4b1RollbackBranch"]=="candidate-phase4b1-6a6d608"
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
assert {n for n in a if a[n]!=b[n]}=={"TEST/app.css","TEST/operator.html","TEST/operator.js","TEST/shared.js","TEST/site-version.json","TEST/release-manifest.json","release-provenance.json"}
l=site_files(P("legacy-rollback"))
assert set(l)==set(b) and len(l)==27
assert {n for n in l if l[n]!=b[n]}=={"TEST/app.css","TEST/operator.html","TEST/operator.js","TEST/shared.js","TEST/soundboard.js","TEST/viewer.js","TEST/site-version.json","TEST/release-manifest.json","release-provenance.json"}
print("PASS exact artifact-anchored source manifest + 23 source payload hashes, approved hosting transformations, exact 27-file candidate and both rollback scopes; 7 modified, 20 unchanged versus immediate prior; 9 modified, 18 unchanged versus 4B.1")
