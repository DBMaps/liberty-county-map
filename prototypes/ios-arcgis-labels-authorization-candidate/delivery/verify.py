"""Offline delivery checks. Takes the retained inputs; never signs or deploys."""
import argparse, hashlib, json, pathlib, subprocess, sys, tempfile, zipfile
p=argparse.ArgumentParser()
for k in ['repo','app','locked-zip']:p.add_argument('--'+k,type=pathlib.Path,required=True)
a=p.parse_args();d=pathlib.Path(__file__).resolve().parent
def run(*args,**kwargs):return subprocess.check_output(args,**kwargs)
def byte(ref,name):return run('git','-C',a.repo,'show',ref+':'+name)
def sha(data):return hashlib.sha256(data).hexdigest()
def norm(data):return data.decode().replace('\r\n','\n')
def function(text,name):
    i=text.index('function '+name+'(');return text[i:text.index('\n}',i)+2]
app=norm((a.app/'js/app.js').read_bytes())
approved=norm(byte('d4e40b54','js/app.js'));released=norm(byte('8cb40f70','js/app.js'))
for name in ['gridlyReconcileAcceptedCrossingMarker','getGridlyCurrentCrossingConfirmationReports','gridlyLp019BindAlertFocusHandlers','gridlyPaintAcceptedCrossingClear']:
    assert function(app,name)==function(approved,name),name
paint='      if (reportType === "cleared") await gridlyPaintAcceptedCrossingClear(row.crossing_id);\n'
assert function(approved,'createSharedReport').count(paint)==1
writer=function(app,'createSharedReport')
assert writer.count(paint)==1 and writer.replace(paint,'')==function(released,'createSharedReport')
for name in ['gridlySubmitCommunityOperation','loadCrossings']:
    assert function(app,name)==function(released,name),name
for name in ['js/gridly-paid-ui.mjs','js/gridly-report-protocol.js','js/gridly-native-attested-invoke.mjs','js/gridly-paid-config.mjs']:
    assert norm((a.app/name).read_bytes())==norm(byte('8cb40f70',name)),name
css=norm((a.app/'css/styles.css').read_bytes())
assert css==norm(byte('8cb40f70','css/styles.css'))
assert norm((a.app/'index.html').read_bytes())==norm(byte('8cb40f70','index.html'))
assert 'mode === "owner"' in app and 'mode === "consumer"' in app
inv=json.loads((a.app/'tools/build19-inventory.json').read_bytes())
assert all(sha((a.app/name).read_bytes())==digest for name,digest in inv.items())
with tempfile.TemporaryDirectory() as temp:
    t=pathlib.Path(temp);zname='gridly-build19-private.zip'
    run(sys.executable,d/'package.py','--source',a.repo,'--locked-zip',a.locked_zip,'--out',t)
    assert (t/zname).read_bytes()==(d/'artifact'/zname).read_bytes()
    with zipfile.ZipFile(t/zname) as arch:arch.extractall(t)
    run('node','--input-type=module','-e',"let calls=0;globalThis.fetch=()=>{calls++;throw Error()};const {handler}=await import('./pilot.mjs');if((await handler({})).statusCode!==503||calls)process.exit(1)",cwd=t)
    run(sys.executable,d/'prepare.py','public-config','--app',a.app,'--out',t/'public-config.json')
    run(sys.executable,d/'prepare.py','control','--app',a.app,'--out',t/'control.yml','--revision','0'*40)
print('Cumulative source, complete inventory, public configuration, control rendering, identical ZIP and offline closed startup passed.')

