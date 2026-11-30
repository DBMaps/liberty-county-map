import argparse, difflib, hashlib, json, os, pathlib, re, subprocess, tempfile, zipfile
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument('--repo',type=Path,required=True);p.add_argument('--candidate',type=Path,required=True)
p.add_argument('--out',type=Path,required=True);a=p.parse_args()
here=Path(__file__).resolve().parent; out=a.out.resolve(); out.mkdir(parents=True,exist_ok=False)
released='8cb40f70fc29bcfb441245751b667790b0e9e6b2'
approved='d4e40b54ea960a15f54f48a6c122a70e95a64e30'
control='06d8b93ea68aa6ef43e80e9111f32cf445408b89'
def git(*args):return subprocess.check_output(['git','-C',str(a.repo.resolve()),*args])
def blob(ref,path):return git('show',ref+':'+path)
def emit(path,data):
    dest=out/path;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data if isinstance(data,bytes) else data.encode())
def read(path):return (out/path).read_text('utf8')
ancestor=git('merge-base',released,approved).decode().strip()
with tempfile.TemporaryDirectory() as tmp:
    z=Path(tmp)/'source.zip';git('archive','--format=zip','-0','-o',str(z),released)
    with zipfile.ZipFile(z) as archive:archive.extractall(out)
    for path in ['js/app.js','css/styles.css','index.html']:
        paths=[Path(tmp)/str(n) for n in range(3)]
        for f,c in zip(paths,[released,ancestor,approved]):f.write_bytes(blob(c,path))
        r=subprocess.run(['git','merge-file','-p','--diff3','-L','released','-L','base','-L','approved',*paths],capture_output=True)
        conflicts={'js/app.js':9,'css/styles.css':1,'index.html':0}[path]
        if r.returncode!=conflicts:raise ValueError('Unexpected source conflict set')
        s=r.stdout.decode();index=0
        def resolve(m):
            global index
            # Keep release-side context-validation, authorization, deduplicated popup names,
            # reporting race fixes and the complete dock stylesheet. In the marker assignment
            # conflict the approved side also installs immediate accepted-report reconciliation.
            val=m[3] if path=='js/app.js' and index==0 else m[1]
            index+=1
            return val
        s=re.sub(r'^<<<<<<< released\n(.*?)^\|\|\|\|\|\|\| base\n(.*?)^=======\n(.*?)^>>>>>>> approved\n',resolve,s,flags=re.S|re.M)
        if index!=conflicts:raise ValueError('Conflict mismatch')
        emit(path,s)
# Keep the approved hybrid marker tests alongside the shipped reporting regression tests.
for path in git('diff','--name-only',ancestor,approved,'--','tests').decode().splitlines():
    if not (out/path).exists():emit(path,blob(approved,path))
fixture='tests/independent-crossing-report.test.mjs'
s=read(fixture).replace('crossing,flow.condition,','crossing,condition,')
s=s.replace("vm.createContext({module:{exports:{}}})","vm.createContext({module:{exports:{}},setTimeout,clearTimeout})")
s=s.replace("{crossing_id:'FRA-123456A',report_type:'blocked'}","{crossing_id:'FRA-123456A',report_type:'blocked',lat:30,lng:-94}")
s=s.replace("'original'","'00cdd380-35ba-46d9-87b9-5cc48af4c59b'")
emit(fixture,s)
from regression_inputs import cumulative_tests
for name in ['alert-focus-location-narrative','crossing-popup-panel-refinement','crossing-trust-visual-sync','independent-crossing-report']:
    path=f'tests/{name}.test.mjs'
    emit(path,cumulative_tests(name,read(path)))
consumer=a.candidate/'consumer';pilot=a.candidate/'owner-pilot'
s=read('js/app.js')
anchor='  if (arcgisStaticBasemapApiKey) {'
assert s.count(anchor)==1
s=s.replace(anchor,'''  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform() === "ios") {
    let disposed = false;
    map.once("unload", () => { disposed = true; });
    import("./gridly-labels-config.mjs").then(async ({ mode, origin }) => {
      if (mode !== "owner" || !origin || disposed) return;
      const { ownerLayer } = await import("./gridly-owner-mode.mjs");
      if (disposed) return;
      const layer = ownerLayer(L, map, window.Capacitor, origin);
      activeSatelliteLabelsLayer = layer;
      const sync = () => {
        if (document.hidden || document.documentElement.classList.contains("gridly-paid-locked")) satelliteLayer.removeLayer(layer);
        else if (!satelliteLayer.hasLayer(layer)) satelliteLayer.addLayer(layer);
      };
      const watch = new MutationObserver(sync);
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      document.addEventListener("visibilitychange", sync);
      map.once("unload", () => { watch.disconnect(); document.removeEventListener("visibilitychange", sync); satelliteLayer.removeLayer(layer); });
      sync();
    }).catch(() => {});
  } else if (arcgisStaticBasemapApiKey) {''')
from map_integration import wire_modes
emit('js/app.js',wire_modes(s))
mods={'gridly-labels-session':(consumer/'session.mjs').read_text('utf8'),'gridly-labels-viewport':(consumer/'viewport.mjs').read_text('utf8'),
      'gridly-labels-config':"export const mode='off';\nexport const origin='';\n",
      'gridly-owner-mode':(here/'owner-mode.mjs').read_text('utf8'),
      'gridly-owner-tile':(pilot/'iphone-tile.mjs').read_text('utf8').split('// Attach only inside')[0].replace('../../../js/','./')}
for name,s in mods.items():emit('js/'+name+'.mjs',s)
manifest='tools/arcgis-maintenance/combined-release.json'; cfg=json.loads(read(manifest))
for path in cfg['sourceSha256']:cfg['sourceSha256'][path]=hashlib.sha256((out/path).read_bytes()).hexdigest()
emit(manifest,json.dumps(cfg,indent=2)+'\n')
def edit(path,fn):emit(path,fn(read(path)))
edit('tools/native-web.mjs',lambda s:s.replace("    'js/gridly-apple-storekit.mjs',","    "+', '.join("'js/"+k+".mjs'" for k in mods)+",\n    'js/gridly-apple-storekit.mjs',"))
edit('ios/App/App.xcodeproj/project.pbxproj',lambda s:s.replace('CURRENT_PROJECT_VERSION = 18;','CURRENT_PROJECT_VERSION = 19;'))
edit('ios/App/App/GridlyBridgeViewController.swift',lambda s:s.replace('"17", "18"]','"17", "18", "19"]'))
recovery_test='tests/build13-native-pending-recovery.test.cjs'
edit(recovery_test,lambda s:s.replace('Builds 14/16/17/18 and','Builds 14/16/17/18/19 and').replace('"17", "18"\\]','"17", "18", "19"\\]'))
edit('tools/apple_native_parity.py',lambda s:s.replace('"17", "18"]','"17", "18", "19"]').replace('build_number == "18"','build_number == "19"'))
edit('tools/apple_acceptance_build_only.py',lambda s:s.replace('build_number == "18"','build_number == "19"').replace('1007','1012'))
edit('tools/arcgis-maintenance/contracts.mjs',lambda s:s.replace('CURRENT_PROJECT_VERSION = 18','CURRENT_PROJECT_VERSION = 19').replace('"17", "18"]','"17", "18", "19"]').replace("build:'18'","build:'19'"))
tool='tools/arcgis-maintenance/combined-release.mjs'
s=read(tool)
start=s.index('  const approved =');end=s.index("  if (platform === 'ios' && digest",start)
s=s[:start]+'''  if(platform!=='ios') reject('BUILD19_IOS_ONLY');
  const reviewed=JSON.parse(await readFile(join(root,'tools/build19-inventory.json'),'utf8'));
  const base='8cb40f70fc29bcfb441245751b667790b0e9e6b2';
  if(git('merge-base',base,'HEAD').toString().trim()!==base ||
    (releaseCommit!==undefined && head!==releaseCommit) || git('status','--porcelain','--untracked-files=all').length)
    reject('BUILD19_SOURCE_IDENTITY');
  const paths=git('diff','--name-only','-z',base,'HEAD').toString().split('\\0').filter(Boolean);
  if(paths.some(p=>p!=='tools/build19-inventory.json' && !Object.hasOwn(reviewed,p)))reject('BUILD19_SCOPE');
  for(const [p,hash] of Object.entries(reviewed))if(digest(await readFile(join(root,p)))!==hash)reject('BUILD19_DIGEST');
'''+s[end:]
emit(tool,s.replace('1007','1012'))
# Companion control commit applies only after the endpoint-bound application is published.
wf=blob(control,'.github/workflows/gridly-apple-build-9.yml').decode()
i=wf.index('          test "$(git -C control show -s --format=%P "$APPLICATION_SHA")');j=wf.index('          test "$(git -C control diff --name-only --no-renames "$APPLICATION_SHA" HEAD)',i)
wf=wf[:i]+'          git -C candidate merge-base --is-ancestor '+released+' "$APPLICATION_SHA"\n'+wf[j:]
wf=wf.replace(released,'__BOUND_APPLICATION_SHA__').replace('merge-base --is-ancestor __BOUND_APPLICATION_SHA__','merge-base --is-ancestor '+released)
wf=re.sub(r'(?<![\da-f])18(?![\da-f])','19',wf).replace('Build18','Build19').replace('build18','build19').replace('1007','1012')
# Add a guard against uploading an unbound/off app before using signing secrets.
wf=wf.replace('          test "$(uname -s)" = Darwin', '''          node --input-type=module -e "import {mode,origin} from './candidate/js/gridly-labels-config.mjs'; if(mode!=='owner'||!/^https:\\/\\/[a-z0-9]{32}\\.lambda-url\\.us-east-1\\.on\\.aws$/.test(origin)) process.exit(1)"
          test "$(uname -s)" = Darwin''')
(here/'delivery-workflow.yml.in').write_bytes(wf.encode())
# Exact changed file inventory relative to shipped code. Verify before publication and again in CI.
changed=['js/app.js','css/styles.css','index.html',manifest,tool,'tools/native-web.mjs','tools/apple_native_parity.py',
 'tools/apple_acceptance_build_only.py','tools/arcgis-maintenance/contracts.mjs','ios/App/App/GridlyBridgeViewController.swift',
 'ios/App/App.xcodeproj/project.pbxproj',recovery_test]+['js/'+n+'.mjs' for n in mods]
for path in git('diff','--name-only',ancestor,approved,'--','tests').decode().splitlines():
    if subprocess.run(['git','-C',str(a.repo.resolve()),'cat-file','-e',released+':'+path],stderr=subprocess.DEVNULL).returncode:changed.append(path)
inventory={path:hashlib.sha256((out/path).read_bytes()).hexdigest() for path in sorted(set(changed))}
emit('tools/build19-inventory.json',json.dumps(inventory,indent=2)+'\n')
print('Prepared 1.0.2 (19), mode off.',len(inventory),'inventoried paths.')

