import contextlib
import hashlib
import io
import json
import plistlib
import re
import subprocess
import sys
import zipfile
from pathlib import Path

import apple_native_parity as parity

SOURCE = "a51bb81b9bdf7c1deba50fc2db7f3a8a878517f5"
OVERLAY_SHA = "abe35001933997fdd02bce4400f2e12e4a4b3857f4fb370b7fed689c124c0724"
STANDARD_SHA = "2ad30cbdae72ebefb5eb6d11de28c61b26ec865a819a503673ed351a27bd8f59"
DIFF_SHA = "9a8067e035acd497f0ae9d9a1154c7640dfe432a945564a7124585b15c7b9d1c"
VERSION = "1.0.2"
BUILD = "21"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def preflight(overlay):
    review=json.loads(Path(__file__).with_name("candidate-identity.json").read_text())
    manifest=overlay.with_name("source-manifest.json").read_bytes()
    assert digest(manifest)==review["manifestSha256"], "BUILD21_MANIFEST_HASH"
    source=json.loads(manifest)
    assert source["frozenSource"]==SOURCE, "BUILD21_SOURCE_SHA"
    assert digest(overlay.read_bytes())==OVERLAY_SHA
    assert digest(overlay.with_name("apple-21-standard-only.patch").read_bytes())==STANDARD_SHA
    for row in source["files"]:
        path=Path(row["path"])
        assert not path.is_symlink() and path.is_file(),row["path"]
        expected=review["overlaidFileSha256"].get(row["path"],row["sha256"])
        assert digest(path.read_bytes())==expected,row["path"]
    app = Path("js/app.js").read_text(encoding="utf-8")
    assert 'const baseLayers = { Standard: standardLayer };' in app
    assert 'const initialStyle = "Standard";' in app
    assert not any(text in app for text in ("World_Imagery", "static-map-tiles-api.arcgis.com", "gridly-labels-config.mjs",
                                            "gridly-labels-session.mjs", "gridly-labels-viewport.mjs"))
    assert 'data-value="satellite"' not in Path("index.html").read_text(encoding="utf-8")
    swift = Path("ios/App/App/GridlyBridgeViewController.swift").read_text(encoding="utf-8")
    parity.validate_recovery_build(swift, BUILD, parity.MAINTENANCE_PROFILE)
    project = Path("ios/App/App.xcodeproj/project.pbxproj").read_text(encoding="utf-8")
    for key, value in (
        ("CURRENT_PROJECT_VERSION", BUILD),
        ("MARKETING_VERSION", VERSION),
        ("PRODUCT_BUNDLE_IDENTIFIER", parity.BUNDLE),
        ("TARGETED_DEVICE_FAMILY", "1"),
    ):
        assert re.findall(r"^\s*" + key + r" = ([^;]+);$", project, re.M) == [value, value], key


def attest(overlay, app, ipa, report_path, export_path):
    preflight(overlay)
    options = plistlib.loads(export_path.read_bytes())
    assert options["method"] == "app-store-connect" and options["destination"] == "export"
    assert options["testFlightInternalTestingOnly"] is False
    assert options["manageAppVersionAndBuildNumber"] is False
    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["frozenSource"] == SOURCE and report["googleLicenseTest"] is False
    assert report["manifestSha256"] == digest(overlay.with_name("source-manifest.json").read_bytes())
    assert report["androidProduction"] is False
    assert report["runtimeConfig"]["classification"] == "OWNER_COMPOSED_BROWSER_PUBLIC_CONFIG"
    runtime = Path("www/js/gridlyRuntimeEnvironmentConfig.js").read_text(encoding="utf-8")
    assert '"arcgisStaticBasemapApiKey": "DISABLED_FOR_BUILD21_ACCEPTANCE"' in runtime, "ARCGIS_RUNTIME_NOT_DISABLED"
    inventory = report["files"]
    expected = parity.expected_app_identity(BUILD, VERSION, parity.MAINTENANCE_PROFILE)
    with ipa.open("rb") as stream:
        before = hashlib.file_digest(stream, "sha256").hexdigest()
    with zipfile.ZipFile(ipa) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)) and archive.testzip() is None
        infos = [name for name in names if re.fullmatch(r"Payload/[^/]+\.app/Info.plist", name)]
        assert len(infos) == 1
        for info in (plistlib.loads((app / "Info.plist").read_bytes()), plistlib.loads(archive.read(infos[0]))):
            assert all(info[key] == value for key, value in expected.items())
            assert info["MinimumOSVersion"] == "16.4"
        prefix = infos[0].removesuffix("Info.plist") + "public/"
        paths = {row["path"] for row in inventory}
        assert len(paths) == len(inventory)
        packaged = {name.removeprefix(prefix) for name in names if name.startswith(prefix) and not name.endswith("/")}
        archive_paths = {path.relative_to(app / "public").as_posix() for path in (app / "public").rglob("*") if path.is_file()}
        assert archive_paths == packaged
        assert paths <= packaged and packaged - paths <= {"cordova.js", "cordova_plugins.js"}
        for relative in packaged - paths:
            assert archive.read(prefix + relative) == b""
        for row in inventory:
            name = row["path"]
            assert not Path(name).is_absolute() and ".." not in Path(name).parts
            for content in (archive.read(prefix + name), (app / "public" / name).read_bytes(), (Path("www") / name).read_bytes()):
                assert len(content) == row["bytes"] and digest(content) == row["sha256"], name
    with contextlib.redirect_stdout(io.StringIO()):
        evidence = parity.certify_native_parity(
            app, ipa, Path("ios/App/App/GridlyBridgeViewController.swift"), BUILD, VERSION, parity.MAINTENANCE_PROFILE
        )
    assert all(evidence[key] is True for key in ("code_equal", "recovery_in_archive_and_ipa", "signed_artifacts_unchanged"))
    with ipa.open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == before
    print(json.dumps({
        "sourceSha": SOURCE, "overlaySha256": OVERLAY_SHA, "version": VERSION, "build": BUILD,
        "bundleId": parity.BUNDLE, "exportMethod": "app-store-connect", "testFlightInternalOnly": False,
        "ipaBytes": ipa.stat().st_size, "ipaSha256": before, "webFiles": len(inventory),
        "standardOnlyOverlaySha256": STANDARD_SHA, "sourceManifestSha256": report["manifestSha256"],
        "nativeCodeParity": True, "controlCommit": __import__("os").environ["GITHUB_SHA"], "signingCertificateSha1": parity.CERT_SHA1, "profileUUID": parity.PROFILE_UUID,
        "appStoreConnectUpload": "NOT_INVOKED",
    }, sort_keys=True))


if __name__ == "__main__":
    mode, *args = sys.argv[1:]
    if mode == "preflight" and len(args) == 1:
        preflight(Path(args[0]))
    elif mode == "attest" and len(args) == 5:
        attest(*map(Path, args))
    else:
        raise SystemExit("BUILD21_CONTROL_ARGUMENTS")
