from pathlib import Path
import json,hashlib,re,posixpath,zipfile
phase=Path(__file__).resolve().parent;repo=phase.parents[3]
prefix=phase.relative_to(repo).as_posix()
queue=[prefix+'/package/entry.mjs'];seen=set();externals=set()
while queue:
 p=queue.pop()
 if p in seen:continue
 seen.add(p);data=(repo/p).read_text(encoding='utf8')
 for spec in re.findall(r'''(?:\bfrom\s+|\bimport\(\s*|^\s*import\s+)['"]([^'"]+)['"]''',data,re.M):
  if spec.startswith('.'):
   child=posixpath.normpath(posixpath.join(posixpath.dirname(p),spec));assert not child.startswith('../');assert (repo/child).is_file(),child;queue.append(child)
  elif not spec.startswith('node:'):externals.add(spec)
assert externals=={'postgres','@aws-sdk/client-ssm'},externals
for file in (phase/'deployment').rglob('*'):
 if file.is_file():seen.add(file.relative_to(repo).as_posix())
for name in ['package.json','package-lock.json']:seen.add(prefix+'/package/'+name)
lock=json.loads((phase/'package/package-lock.json').read_text())['packages']
for name, record in lock.items():
 if not name:continue
 assert name.startswith('node_modules/') and '..' not in Path(name).parts
 dependency=phase/'package'/name
 assert json.loads((dependency/'package.json').read_text())['version']==record['version']
 for file in dependency.rglob('*'):
  if file.is_file() and 'node_modules' not in file.relative_to(dependency).parts:
   seen.add(file.relative_to(repo).as_posix())
assert not any('/tests/' in p or '.scratch/' in p or '.npm-cache/' in p for p in seen)
assert json.loads((phase/'deployment/approval.json').read_text())['enabled'] is False
import argparse
parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True)
out=parser.parse_args().output;out.mkdir(parents=True,exist_ok=True);archive=out/'gridly-labels-stage4i-review-package.zip'
assert not archive.exists() and not (out/'package-manifest.json').exists()
rows=[]
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
 for path in sorted(seen):
  data=(repo/path).read_bytes()
  assert not re.search(rb'-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/]{32,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sb_secret_[A-Za-z0-9_-]{20,}',data),path
  assert b'C:/Users/' not in data and b'C:/GitHub/' not in data,path
  row={'path':path,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()};rows.append(row)
  info=zipfile.ZipInfo(path,date_time=(2026,11,23,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16;z.writestr(info,data)
manifest={'archive':archive.name,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'bytes':archive.stat().st_size,'files':rows,'fileCount':len(rows),'externalPackages':lock['']['dependencies'],'certifiedBase':'c924d27adb26bcf9986025d82406562db536cc28','entrypoints':['authorityHandler','gatewayHandler'],'shippedEnabled':False,'provenanceApprovalVerified':False,'deployableWithoutOwnerResourceBindings':False,'productionSecretsIncluded':False,'testsOrFixturesIncluded':False}
(out/'package-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(json.dumps({k:v for k,v in manifest.items() if k!='files'}))
