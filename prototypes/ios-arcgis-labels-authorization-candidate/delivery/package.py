"""Build from a candidate checkout or its immutable Git revision and the locked dependency ZIP."""
import argparse, base64, hashlib, json, pathlib, subprocess, zipfile
from pathlib import PurePosixPath as P

ROOT='prototypes/ios-arcgis-labels-authorization-candidate'
OLD='ff6c6a217ce371260c61d6d579eb0aa2c1bd840f03574ec3d766f1ec93e63cd9'
p=argparse.ArgumentParser()
p.add_argument('--source',type=pathlib.Path,required=True)
p.add_argument('--revision')
p.add_argument('--locked-zip',type=pathlib.Path,required=True)
p.add_argument('--out',type=pathlib.Path,required=True)
a=p.parse_args()
sha=lambda b:hashlib.sha256(b).hexdigest()
def source(path):
    if a.revision:
        return subprocess.check_output(['git','-C',str(a.source),'show',a.revision+':'+path])
    return (a.source/path).read_bytes()
if sha(a.locked_zip.read_bytes())!=OLD:raise SystemExit('Incorrect dependency archive')
if a.revision:
    resolved=subprocess.check_output(['git','-C',str(a.source),'rev-parse',a.revision+'^{commit}'],text=True).strip()
    if resolved!=a.revision:raise SystemExit('Full immutable commit required')
files={path:source(path).replace(b'\r\n',b'\n') for path in ['js/gridly-entitlement.mjs','js/gridly-store-verification.mjs',
  ROOT+'/owner-pilot/private-tile.mjs',ROOT+'/gateway/foundation/esri.mjs',ROOT+'/gateway/foundation/png.mjs',
  ROOT+'/gateway/foundation/protocol.mjs',ROOT+'/evidence/stage4h/package/ssm-credentials.mjs']}
files['pilot.mjs']=("export {handler} from './"+ROOT+"/owner-pilot/private-tile.mjs';\n").encode()
pkg=ROOT+'/evidence/stage4h/package'
with zipfile.ZipFile(a.locked_zip) as z:
    lock=source(pkg+'/package-lock.json')
    if json.loads(lock)!=json.loads(z.read(pkg+'/package-lock.json')):raise SystemExit('Lockfile drift')
    prefix=pkg+'/node_modules/'
    # The certified archive already contains the runtime dependency install.
    # Retain every installed byte except the unrelated postgres package.
    for name in z.namelist():
        if name.startswith(prefix) and not name.startswith(prefix+'postgres/') and not name.endswith('/'):
            files[name]=z.read(name)
a.out.mkdir(parents=True,exist_ok=True)
out=a.out/'gridly-build19-private.zip'
with zipfile.ZipFile(out,'x',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for name,body in sorted(files.items()):
        info=zipfile.ZipInfo(name,(1980,1,1,0,0,0));info.create_system=3;info.external_attr=0o100644<<16
        z.writestr(info,body,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
digest=hashlib.sha256(out.read_bytes())
manifest=dict(revision=a.revision or 'local-unpublished',lockedArchive=OLD,lockSha256=sha(lock),handler='pilot.handler',
 runtime='nodejs24.x',architecture='x86_64',sha256=digest.hexdigest(),CodeSha256=base64.b64encode(digest.digest()).decode(),
 bytes=out.stat().st_size,files={name:sha(data) for name,data in sorted(files.items())})
(a.out/'package-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(manifest['sha256'],manifest['CodeSha256'],manifest['bytes'])

