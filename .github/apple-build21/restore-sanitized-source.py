import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path

def sha(body):
    return hashlib.sha256(body).hexdigest()

archive_path, out, public_repo, target = map(Path,sys.argv[1:])
review = json.loads(Path(__file__).with_name("candidate-identity.json").read_text())
assert sha(archive_path.read_bytes()) == review["transferSha256"]
target.mkdir()
with tarfile.open(archive_path) as archive:
    names = archive.getnames()
    assert len(names) == len(set(names))
    assert all(item.isfile() for item in archive)
    manifest=archive.extractfile("source-manifest.json").read()
    assert sha(manifest)==review["manifestSha256"]
    identity=json.loads(manifest)
    assert identity["frozenSource"]==review["applicationSource"]
    expected={record["path"]:record for record in identity["files"]}
    overlays=identity["overlays"]
    assert len(expected)==len(identity["files"])
    assert all(path and path==Path(path).as_posix() and not Path(path).is_absolute() and ".." not in Path(path).parts for path in expected)
    assert set(names)=={"source-manifest.json","frozen-delta.patch",*("overlays/"+name for name in overlays)}
    (out/"source-manifest.json").write_bytes(manifest)
    patch = out/"verified-frozen-delta.patch"
    patch.write_bytes(archive.extractfile("frozen-delta.patch").read())
    for name,record in overlays.items():
        assert name in {"apple-21-release-overlay.patch","apple-21-standard-only.patch"}
        overlay=archive.extractfile("overlays/"+name).read()
        assert sha(overlay)==record["sha256"]
        (out/name).write_bytes(overlay)
    changed_paths = set(re.findall(r"^diff --git a/([^ ]+) b/[^\n]+",patch.read_text(encoding="utf-8"),re.M))
    assert changed_paths == {row["path"] for row in expected.values() if not row["fromPublicBase"]}
    baseline = identity["publicBaseline"]
    public = {}
    for item in subprocess.check_output(["git","-C",public_repo,"ls-tree","-rz",baseline]).split(b"\0"):
        if item:
            header,path = item.decode().split("\t",1)
            mode,kind,blob = header.split()
            if path in expected:
                assert kind == "blob" and mode in {"100644","100755"}
                public[path]=(mode,blob)
    with subprocess.Popen(["git","-C",public_repo,"cat-file","--batch"],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as git:
        for path,(mode,blob) in sorted(public.items()):
            if expected[path]["fromPublicBase"]:
                assert (mode,blob)==(expected[path]["mode"],expected[path]["gitBlob"])
            git.stdin.write(blob.encode()+b"\n")
            git.stdin.flush()
            name,kind,count=git.stdout.readline().decode().split()
            assert (name,kind)==(blob,"blob")
            body=git.stdout.read(int(count))
            assert git.stdout.read(1)==b"\n"
            here=target/path
            here.parent.mkdir(parents=True,exist_ok=True)
            here.write_bytes(body)
            here.chmod(int(mode[-3:],8))
        git.stdin.close()
        assert git.wait()==0

env = {**os.environ,"GIT_CEILING_DIRECTORIES":str(target.parent)}
subprocess.run(["git","-c","core.autocrlf=false","-c","core.eol=lf","apply","--whitespace=nowarn","--check",patch],cwd=target,env=env,check=True)
subprocess.run(["git","-c","core.autocrlf=false","-c","core.eol=lf","apply","--whitespace=nowarn",patch],cwd=target,env=env,check=True)
assert {file.relative_to(target).as_posix() for file in target.rglob("*") if file.is_file()} == set(expected)
for path,record in expected.items():
    body=(target/path).read_bytes()
    assert len(body)==record["bytes"] and sha(body)==record["sha256"], path
    assert hashlib.sha1(b"blob "+str(len(body)).encode()+b"\0"+body).hexdigest()==record["gitBlob"], path

patches=[out/name for name in overlays]
assert len(patches)==2
subprocess.run(["git","-c","core.autocrlf=false","apply","--check",*patches],cwd=target,env=env,check=True)
subprocess.run(["git","-c","core.autocrlf=false","apply",*patches],cwd=target,env=env,check=True)
for path,digest in review["overlaidFileSha256"].items():
    assert sha((target/path).read_bytes())==digest,path
print("Verified the exact sanitized source manifest and both Build 21 overlays")
