"""Isolated PostgreSQL 17 test. Only a newly initialized loopback cluster is used."""
import concurrent.futures
import os
import secrets
import socket
import subprocess
import tempfile
import uuid
from pathlib import Path

bindir = Path(os.environ.get("PG_BIN", "C:/Program Files/PostgreSQL/17/bin"))
source = Path(__file__).with_name("platform-state.sql")
with tempfile.TemporaryDirectory(prefix="gridly-labels-fixture-") as scratch:
    tmp = Path(scratch)
    password = secrets.token_hex(32)
    pwfile = tmp / "fixture-password"
    pwfile.write_text(password)
    db = tmp / "db"
    def pg(program, *args, **kwargs):
        return subprocess.run([str(bindir / program), *map(str,args)], check=True, capture_output=True, text=True, timeout=90, **kwargs)
    pg("initdb", "-D", db, "-U", "postgres", "-A", "scram-sha-256", "--pwfile", pwfile)
    pwfile.unlink()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    # On Windows the server can inherit pg_ctl's capture pipes, preventing EOF.
    subprocess.run([str(bindir/"pg_ctl"),"-D",str(db),"-l",str(tmp/"server.log"),"-o",
                    f"-p {port} -h 127.0.0.1","-w","start"],check=True,timeout=90,
                   stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        env = {**os.environ,"PGPASSWORD":password,"PGSSLMODE":"disable","PGCONNECT_TIMEOUT":"2"}
        def sql(statement):
            try:
                return pg("psql","-XAtq","-h","127.0.0.1","-p",port,"-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1",env=env,input=statement).stdout.strip()
            except subprocess.CalledProcessError as err:
                raise RuntimeError(err.stderr) from None
        sql("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;")
        sql(source.read_text())
        cap = "a"*64
        def rpc(op, args="{}", credential=cap):
            return sql(f"""SET ROLE anon; SET request.headers='{{"x-gridly-labels-cap":"{credential}"}}';
              SELECT public.gridly_labels_state_v1('{op}','{args}');""")
        assert rpc("ready")=="false"
        sql(f"""UPDATE gridly_labels_state.control SET enabled=true, until_at=now()+interval '1 hour',
          capability_hash=sha256(convert_to('{cap}','UTF8')),tile_limit=3,oauth_limit=1,
          active_limit=4,device_minute_limit=2,checks_limit=1""")
        assert rpc("ready", credential="b"*64)=="false" and rpc("ready")=="true"
        assert rpc("verify")=="true" and rpc("verify")=="false"
        assert rpc("oauth")=="true" and rpc("oauth")=="false"
        assert sql("SELECT has_table_privilege('anon','gridly_labels_state.control','UPDATE')")=="f"
        import json
        def issue():
            lease=str(uuid.uuid4())
            end=int(sql("select floor(extract(epoch from now()+interval '1 minute')*1000)"))
            assert rpc("issue",json.dumps(dict(id=lease,spki="s"*122,device=secrets.token_urlsafe(32),expiresAt=end)))=="true"
            return lease
        lease=issue()
        def reserve(lease, rid):
            return rpc("reserve",json.dumps(dict(id=lease,request=rid)))
        rid=str(uuid.uuid4())
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            results=list(pool.map(lambda _:reserve(lease,rid),range(4)))
        assert results.count('"ok"')==1 and results.count('"denied"')==3
        assert reserve(lease,str(uuid.uuid4()))=='"ok"'
        assert reserve(lease,str(uuid.uuid4()))=='"limited"'
        second=issue()
        assert reserve(second,str(uuid.uuid4()))=='"ok"'
        assert reserve(second,str(uuid.uuid4()))=='"limited"'
        sql("UPDATE gridly_labels_state.devices SET expires_at=now()-interval '1 second'")
        assert rpc("get",json.dumps(dict(id=second)))=="null"
        sql("UPDATE gridly_labels_state.control SET enabled=false")
        assert rpc("ready")=="false" and reserve(lease,rid)=="false"
        print("PASS PostgreSQL atomic replay, device and shared budgets, expiry, authorization and disablement")
    finally:
        pg("pg_ctl","-D",db,"-m","fast","-w","stop")

