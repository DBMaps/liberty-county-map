import hashlib
import json
import sys
from pathlib import Path

directory, report = map(Path,sys.argv[1:])
review = json.loads(Path(__file__).with_name("candidate-identity.json").read_text())
records=[]
bundle=hashlib.sha256()
def visit(path):
    for item in sorted(path.iterdir(),key=lambda item:item.name):
        assert not item.is_symlink()
        if item.is_dir():
            visit(item)
        else:
            name=item.relative_to(directory).as_posix()
            body=item.read_bytes()
            digest=hashlib.sha256(body).hexdigest()
            records.append({"path":name,"bytes":len(body),"sha256":digest})
            bundle.update(f"{name}\0{len(body)}\0{digest}\n".encode())
visit(directory)
config=next(row for row in records if row["path"]=="js/gridlyRuntimeEnvironmentConfig.js")
report.write_text(json.dumps({
    "frozenSource":review["applicationSource"],"manifestSha256":review["manifestSha256"],
    "googleLicenseTest":False,"androidProduction":False,"bundleDigest":"sha256:"+bundle.hexdigest(),
    "runtimeConfig":{**config,"classification":"OWNER_COMPOSED_BROWSER_PUBLIC_CONFIG"},"files":records,
})+"\n")
