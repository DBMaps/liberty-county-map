"""Rebase prior-phase preservation assertions onto the two approved release inputs."""
def cumulative_tests(name,source):
    if name not in ('alert-focus-location-narrative','crossing-popup-panel-refinement','crossing-trust-visual-sync','independent-crossing-report'):return source
    check="""function shippedText(file) {
  let expected = execFileSync('git',['show','8cb40f70fc29bcfb441245751b667790b0e9e6b2:'+file],{encoding:'utf8',maxBuffer:20*1024*1024}).replaceAll('\\r\\n','\\n');
  if(file==='tools/native-web.mjs') {
    const files=['gridly-labels-session','gridly-labels-viewport','gridly-labels-config','gridly-owner-mode','gridly-owner-tile'];
    const anchor="    'js/gridly-apple-storekit.mjs',";
    expected=expected.replace(anchor,"    "+files.map(name=>"'js/"+name+".mjs'").join(', ')+",\\n"+anchor);
  }
  return expected;
}
"""
    result=[]
    for line in source.splitlines(keepends=True):
        s=line.strip()
        if name=='alert-focus-location-narrative':
            line=line.replace('f85e8d8b:js/app.js','d4e40b54:js/app.js')
        if s.startswith('const baseline=execFileSync') and any(k in s for k in ['cf059b17:$','f85e8d8b:$']):
            line='  const baseline=shippedText(path);\n'
        if s.startswith("assert.equal(path==='css/styles.css'?current.split"):
            line='  assert.equal(current,baseline,path);\n'
        if "css.slice(0,css.indexOf('/* Consumer crossing popup refinement:'))" in s:
            line=" const css=readFileSync(new URL('../css/styles.css',import.meta.url),'utf8').replaceAll('\\r\\n','\\n');assert.equal(css,shippedText('css/styles.css'));\n"
        if s.startswith('const baseline=execFileSync') and 'assert.equal(css.slice(0,at)' in s:
            line=" assert.equal(css,shippedText('css/styles.css'));\n"
        if s.startswith('for(const file of') and '23411e7d:' in s:
            line=s[:s.index(')assert.equal')+1]+"assert.equal(readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\\r\\n','\\n'),shippedText(file),file);\n"
        if name=='independent-crossing-report':
            line=line.replace("['async function loadCrossings()'","['function loadCrossings()'")
            if "0009e03c:js/app.js" in s:line=" const old=shippedText('js/app.js');\n"
            if s.startswith('const current = start ==='):line="  const current=slice(source);\n"
            if s.startswith("assert.equal(file==='index.html'"):line='  assert.equal(current,shippedText(file),file);\n'
        result.append(line)
    return ''.join(result)+'\n'+check

