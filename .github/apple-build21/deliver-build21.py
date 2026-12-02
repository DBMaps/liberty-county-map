"""Embedded delivery control: one validated IPA, one upload, no public release."""
import datetime
import hashlib
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import time

APP = "a51bb81b9bdf7c1deba50fc2db7f3a8a878517f5"
CERT = "1264FCB7434D20490824D05F959D90D3825EA45C"
PROFILE = "c0398bd6-9b5e-4935-82e7-40d117a4ccdc"


def require(value, category):
    if not value:
        raise RuntimeError(category)


def fresh(stamp, now=None):
    require(isinstance(stamp, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", stamp), "APPLE_INSPECTION_INVALID")
    checked = datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    age = ((now or datetime.datetime.now(datetime.timezone.utc)) - checked).total_seconds()
    require(0 <= age <= 1800, "APPLE_INSPECTION_EXPIRED")


def verify_ipa(ipa, report):
    info = ipa.lstat()
    require(ipa.is_file() and not ipa.is_symlink() and info.st_nlink == 1
            and info.st_uid == os.getuid() and info.st_mode & 0o077 == 0, "IPA_REJECTED")
    with ipa.open("rb") as source:
        require(os.fstat(source.fileno()) == info and info.st_size == report["ipaBytes"]
                and hashlib.file_digest(source, "sha256").hexdigest() == report["ipaSha256"], "IPA_CHANGED")


def proof(root, env):
    require(root.resolve() == (pathlib.Path(env["RUNNER_TEMP"]) / ("gridly-build-only-" + env["GITHUB_RUN_ID"] + "-" + env["GITHUB_RUN_ATTEMPT"])).resolve(), "PRIVATE_PATH_REJECTED")
    require(root.is_dir() and not root.is_symlink(), "PRIVATE_PATH_REJECTED")
    if hasattr(os, "getuid"):
        require(root.stat().st_uid == os.getuid() and root.stat().st_mode & 0o077 == 0, "PRIVATE_OWNERSHIP_REJECTED")
    require(env["GITHUB_RUN_ATTEMPT"] == "1", "RERUN_REJECTED")
    require(env["GITHUB_REPOSITORY"] == "DBMaps/liberty-county-map" and env["GITHUB_ACTOR"] == "DBMaps", "OWNER_REJECTED")
    require(env["UPLOAD_REQUESTED"] == "true"
            and env.get("AUTHORIZE_GRIDLY_INTERNAL_AUTOMATIC_DISTRIBUTION") == "true"
            and env["APPLICATION_SHA"] == APP, "UPLOAD_NOT_AUTHORIZED")
    require(re.fullmatch(r"[0-9a-f]{40}", env["GITHUB_SHA"]), "CONTROL_REJECTED")
    require(env["GITHUB_REF"] == "refs/tags/gridly-apple-delivery-21-" + env["GITHUB_SHA"], "CONTROL_REJECTED")
    fresh(env["APPLE_CHECKED_AT"])
    marker = root / "upload-attempt.json"
    require(not marker.exists() and not marker.is_symlink(), "PREVIOUS_UPLOAD_ATTEMPT")
    report_path = root / "attestation.json"
    require(report_path.is_file() and not report_path.is_symlink(), "SIGNED_PROOF_REJECTED")
    report = json.loads(report_path.read_text())
    require(report["sourceSha"] == APP and report["controlCommit"] == env["GITHUB_SHA"], "SOURCE_REJECTED")
    require(report["version"] == "1.0.2" and report["build"] == "21"
            and report["bundleId"] == "com.gridlygo.gridly", "IDENTITY_REJECTED")
    require(report["exportMethod"] == "app-store-connect"
            and report["testFlightInternalOnly"] is False, "EXPORT_REJECTED")
    require(report["nativeCodeParity"] is True and report["appStoreConnectUpload"] == "NOT_INVOKED", "SIGNED_PROOF_REJECTED")
    require(report["signingCertificateSha1"] == CERT and report["profileUUID"] == PROFILE, "SIGNING_REJECTED")
    identity_path = pathlib.Path("../control/.github/apple-build21/candidate-identity.json")
    identity = json.loads(identity_path.read_text())
    require(report["overlaySha256"] == identity["metadataSha256"]
            and report["standardOnlyOverlaySha256"] == identity["standardOnlySha256"]
            and report["sourceManifestSha256"] == identity["manifestSha256"], "OVERLAY_REJECTED")
    from importlib.util import module_from_spec, spec_from_file_location
    spec=spec_from_file_location("build21_attestation",identity_path.with_name("attest-build21.py"))
    module=module_from_spec(spec)
    spec.loader.exec_module(module)
    module.preflight(root.parent / ("gridly-build21-source-" + env["GITHUB_RUN_ID"] + "-" + env["GITHUB_RUN_ATTEMPT"]) / "apple-21-release-overlay.patch")
    ipas = list((root / "export").glob("*.ipa"))
    require(len(ipas) == 1, "IPA_REJECTED")
    ipa = ipas[0]
    require(ipa.is_file() and not ipa.is_symlink() and ipa.resolve().parent == (root / "export").resolve(), "IPA_REJECTED")
    verify_ipa(ipa, report)
    return ipa, report


def native_process(command, root, env, phase, timeout):
    require(sys.platform == "darwin", "MACOS_REQUIRED")
    child_env = {k: v for k, v in env.items() if k in {"PATH", "DEVELOPER_DIR", "SDKROOT", "LANG", "LC_ALL", "HOME"}}
    (root / "tmp").mkdir(mode=0o700, exist_ok=True)
    child_env["TMPDIR"] = str(root / "tmp") + "/"
    # Preserve native HOME; never repeat the old fake-HOME Apple uploader issue.
    if phase != "help":
        child_env["APPLE_APP_SPECIFIC_PASSWORD"] = env["APPLE_APP_SPECIFIC_PASSWORD"]
    with (root / (phase + ".log")).open("wb") as output:
        process = subprocess.Popen(command, cwd=root, env=child_env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            return process.wait(timeout=timeout)
        finally:
            try:
                os.killpg(process.pid, signal.SIGTERM)
                time.sleep(0.25)
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            except ProcessLookupError:
                pass
            process.wait(timeout=5)


def emit(status):
    # Fixed status schema only: no Apple output, account names or exception text.
    encoded = json.dumps(status, sort_keys=True) + "\n"
    with os.fdopen(os.dup(3), "w") as public:
        public.write(encoded)
        public.flush()
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        summary.write(encoded)


def transfer(root, env, invoke=native_process, publish=emit):
    status = {"delivery": "NOT_ATTEMPTED", "phase": "LOCAL_PROOF", "applicationSource": APP,
              "controlCommit": env.get("GITHUB_SHA"), "appleAppId": "6814845611",
              "version": "1.0.2", "build": "21", "ipaSha256": None, "ipaBytes": None,
              "uploadAttempted": False, "uploaderExitCode": None,
              "appleProcessing": "NOT_VERIFIED", "publicRelease": False}
    try:
        ipa, report = proof(root, env)
        status.update(ipaSha256=report["ipaSha256"], ipaBytes=report["ipaBytes"])
        username, password = env.get("APPLE_ID_USERNAME", ""), env.get("APPLE_APP_SPECIFIC_PASSWORD", "")
        require(0 < len(username) <= 320 and username == username.strip() and not any(c.isspace() or ord(c) < 32 for c in username), "CREDENTIAL_FORMAT_REJECTED")
        require(0 < len(password) <= 1024 and password == password.strip() and not any(c in password for c in "\r\n\0"), "CREDENTIAL_FORMAT_REJECTED")
        status["phase"] = "LOCAL_TOOL_CHECK"
        require(invoke(["xcrun", "altool", "--help"], root, env, "help", 30) == 0, "TOOL_CHECK_FAILED")
        help_path = root / "help.log"
        require(help_path.stat().st_size <= 1048576, "TOOL_CHECK_FAILED")
        help_text = help_path.read_text()
        for flag in ("--upload-package", "--platform", "--apple-id", "--bundle-version", "--bundle-short-version-string", "--username", "--password"):
            require(re.search(r"(?<![\w-])" + re.escape(flag) + r"(?![\w-])", help_text), "TOOL_CHECK_FAILED")
        auth = ["--username", username, "--password", "@env:APPLE_APP_SPECIFIC_PASSWORD"]
        fresh(env["APPLE_CHECKED_AT"])
        status["phase"] = "APPLE_VALIDATION"
        require(invoke(["xcrun", "altool", "--platform", "ios", "--file", str(ipa), *auth, "--validate-app"], root, env, "validate", 900) == 0, "VALIDATION_FAILED")
        status["phase"] = "POST_VALIDATION_PROOF"
        current_ipa, current = proof(root, env)
        require(current_ipa == ipa and current == report, "SIGNED_PROOF_CHANGED")
        fresh(env["APPLE_CHECKED_AT"])
        # Exclusive, durable attempt marker BEFORE invoking Apple. Never retry.
        with (root / "upload-attempt.json").open("x") as marker:
            marker.write(json.dumps({"source": APP, "control": env["GITHUB_SHA"], "ipaSha256": report["ipaSha256"], "status": "ATTEMPT_STARTED"}))
            marker.flush()
            os.fsync(marker.fileno())
        status.update(phase="FINAL_BYTE_CHECK", delivery="UPLOAD_INTENT_RECORDED")
        publish(dict(status))
        verify_ipa(ipa, report)
        status.update(phase="APPLE_UPLOAD", uploadAttempted=True, delivery="UPLOAD_OUTCOME_UNCERTAIN")
        code = invoke(["xcrun", "altool", "--upload-package", str(ipa), "--platform", "ios", "--apple-id", "6814845611", "--bundle-short-version-string", "1.0.2", "--bundle-version", "21", *auth], root, env, "upload", 900)
        status["uploaderExitCode"] = code
        require(code == 0, "UPLOAD_FAILED_OR_UNCERTAIN")
        status["delivery"] = "UPLOADER_SUCCEEDED_APPLE_UNCONFIRMED"
        return 0
    except BaseException:
        if not status["uploadAttempted"]:
            status["delivery"] = "FAILED_BEFORE_UPLOAD"
        return 1
    finally:
        publish(dict(status))


if __name__ == "__main__":
    raise SystemExit(transfer(pathlib.Path(sys.argv[1]), os.environ))
