"""Prepare public routing inputs, bind a verified URL, or render the pinned control."""
import argparse, hashlib, json, pathlib, re, subprocess
p=argparse.ArgumentParser()
p.add_argument('action',choices=['public-config','bind','control','overlay'])
p.add_argument('--app',required=True,type=pathlib.Path)
p.add_argument('--out',type=pathlib.Path)
p.add_argument('--url')
p.add_argument('--revision')
a=p.parse_args()
root=a.app.resolve()
def file(path):return root/path
def sha(data):return hashlib.sha256(data).hexdigest()
def new(data):
    if not a.out:p.error('Specify --out')
    with a.out.open('xb') as out:out.write(data)
def encode(obj):return (json.dumps(obj,indent=2)+'\n').encode()
inv=file('tools/build19-inventory.json')
records=json.loads(inv.read_bytes())
for path,digest in records.items():
    if path.startswith(('/','\\')) or '..' in pathlib.Path(path).parts or sha(file(path).read_bytes())!=digest:
        raise SystemExit('Inventory mismatch: '+path)
if a.action=='public-config':
    key=re.search(r"const PUBLISHABLE_KEY='(sb_publishable_[\w-]+)'",file('js/gridly-native-edge-transport.mjs').read_text())[1]
    spki=re.search(r"PRODUCTION_ENTITLEMENT_SPKI_B64 = '([A-Za-z0-9+/=]+)'",file('js/gridly-entitlement-public-key.mjs').read_text())[1]
    new(encode(dict(GRIDLY_PUBLIC_API_KEY=key,GRIDLY_ENTITLEMENT_PUBLIC_SPKI=spki)))
elif a.action=='bind':
    if not re.fullmatch(r'https://[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws',a.url or ''):p.error('Supply exact owner-alias URL from pilot.py url')
    target='js/gridly-labels-config.mjs'
    data=("export const mode='owner';\nexport const origin='"+a.url+"';\n").encode()
    if file(target).read_bytes() not in (b"export const mode='off';\nexport const origin='';\n",data):raise SystemExit('Unexpected previous binding')
    file(target).write_bytes(data);records[target]=sha(data);inv.write_bytes(encode(records))
elif a.action=='overlay':
    if not a.out:p.error('Specify clean release staging clone via --out')
    def git(*args):return subprocess.check_output(['git','-C',str(a.out),*args]).strip()
    if git('rev-parse','HEAD')!=b'8cb40f70fc29bcfb441245751b667790b0e9e6b2' or git('status','--porcelain'):raise SystemExit('Expected clean Build 18 source')
    for name in [*records,'tools/build19-inventory.json']:
        target=a.out/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(file(name).read_bytes())
else:
    if not re.fullmatch('[a-f0-9]{40}',a.revision or ''):p.error('Full published application SHA required')
    template=pathlib.Path(__file__).with_name('delivery-workflow.yml.in').read_bytes()
    assert template.count(b'__BOUND_APPLICATION_SHA__')==3
    new(template.replace(b'__BOUND_APPLICATION_SHA__',a.revision.encode()))

