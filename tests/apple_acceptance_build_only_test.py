"""Portable fail-closed controls; these tests do not claim macOS signing proof."""
import copy
import os
import re
import sys
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(os.environ.get("GRIDLY_TEST_APPLICATION_ROOT", Path(__file__).resolve().parents[1])).resolve()
sys.path.insert(0, str(ROOT / "tools"))
import apple_acceptance_build_only as build
import apple_native_parity as parity
RELEASE17 = '71168111a133fa1c187620b9604b08e79fbf4687'
LEGACY = subprocess.check_output(["git", "show", build.APPLE14 + ":ios/App/App/GridlyBridgeViewController.swift"]).decode()


class BuildOnlyControls(unittest.TestCase):
    def test_persisted_signing_evidence_is_complete_fail_closed_and_allowlisted(self):
        hashes = ("archive_sha256", "ipa_sha256", "signing_neutral_sha256", "source_sha256", "recovery_body_sha256", "readiness_body_sha256")
        flags = ("code_equal", "recovery_in_archive_and_ipa", "signed_artifacts_unchanged")
        checked = {**{name: "a" * 64 for name in hashes}, **{name: True for name in flags}, "private_log": "MUST_NOT_EMIT"}
        evidence = build.public_native_evidence(checked)
        self.assertEqual(set(evidence), set(hashes + flags + ("distributionAuthority", "certificateSha1", "profileUUID")))
        self.assertNotIn("MUST_NOT_EMIT", str(evidence))
        self.assertEqual(evidence["certificateSha1"], parity.CERT_SHA1)
        self.assertEqual(evidence["profileUUID"], parity.PROFILE_UUID)
        for field in hashes + flags:
            invalid = {**checked, field: False if field in flags else "bad hash"}
            with self.subTest(field=field), self.assertRaises(AssertionError):
                build.public_native_evidence(invalid)
        workflow = (ROOT / ".github/workflows/gridly-apple-acceptance-build-only.yml").read_text(encoding="utf-8")
        self.assertLess(workflow.index('cat "$private/attestation.json" >> "$GITHUB_STEP_SUMMARY"'), workflow.index('rm -rf "$private"'))

    def test_released_source_permits_only_reviewed_14_16_17_compatibility_extension(self):
        source = subprocess.check_output(["git", "show", RELEASE17 + ":ios/App/App/GridlyBridgeViewController.swift"]).decode()
        self.assertEqual(source, parity.approved_recovery_source(LEGACY))
        build.require_recovery_build(source, "14")
        build.require_recovery_build(source, "17")
        for value in ("12", "13", "15", "18", "016", "16.0", "", None):
            with self.subTest(value=value), self.assertRaisesRegex(AssertionError, "RECOVERY_BUILD_MISMATCH"):
                build.require_recovery_build(source, value)

    def test_legacy_source_remains_build14_only(self):
        build.require_recovery_build(LEGACY, "14")
        with self.assertRaisesRegex(AssertionError, "RECOVERY_BUILD_MISMATCH"):
            build.require_recovery_build(LEGACY, "17")

    def test_unrelated_build_literal_cannot_authorize_recovery(self):
        source = LEGACY
        source += '\nlet unrelated = \'Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String == "17"\'\n'
        with self.assertRaisesRegex(AssertionError, "RECOVERY_BUILD_MISMATCH"):
            build.require_recovery_build(source, "17")

    def test_identity_guard_cannot_be_omitted(self):
        with self.assertRaisesRegex(AssertionError, "RECOVERY_BUILD_MISMATCH"):
            build.require_recovery_build('private var recoveryBuild: Bool {\ntrue\n    }', "17")

    def test_legacy_build14_parity_default_is_unchanged(self):
        self.assertEqual(parity.expected_app_identity(), {"CFBundleShortVersionString": "1.0.0", "CFBundleVersion": "14", "CFBundleIdentifier": "com.gridlygo.gridly", "UIDeviceFamily": [1]})

    def test_explicit_build_changes_only_expected_build_metadata(self):
        old = parity.expected_app_identity()
        expected = copy.deepcopy(old)
        expected["CFBundleVersion"] = "17"
        self.assertEqual(parity.expected_app_identity("17"), expected)
        for invalid in ("0", "16;echo SECRET", "16\n", "", 16):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                parity.expected_app_identity(invalid)

    def test_maintenance_identity_preserves_legacy_defaults_without_widening_versions(self):
        self.assertEqual(parity.expected_app_identity("17", "1.0.1"), {
            **parity.expected_app_identity("17"), "CFBundleShortVersionString": "1.0.1"})
        build.require_maintenance_identity("17", "1.0.1")
        for version in ("1.0.0", "1.0.2", "2.0.0", "1.0.1\n", None):
            with self.subTest(version=version), self.assertRaisesRegex(AssertionError, "marketing version"):
                build.preflight(ROOT, "17", build.SOURCE, version)
        for number, version in (("14", "1.0.1"), ("15", "1.0.1"), ("18", "1.0.1"), ("17", "1.0.2")):
            with self.subTest(number=number, version=version), self.assertRaises(AssertionError):
                parity.expected_app_identity(number, version)

    def test_marketing_metadata_cannot_change_native_activation_or_migration(self):
        # Complete Apple14 source equivalence is checked above, including all
        # lifecycle, origin, schema, transaction and single-key-clear owners.
        source = (ROOT / "ios/App/App/GridlyBridgeViewController.swift").read_text(encoding="utf-8")
        self.assertNotIn("CFBundleShortVersionString", source)
        self.assertNotIn("MARKETING_VERSION", source)
        self.assertIn('buildNumber: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String)', source)
        workflow = (ROOT / ".github/workflows/gridly-apple-acceptance-build-only.yml").read_text(encoding="utf-8")
        self.assertEqual(workflow.count('--marketing-version 1.0.1'), 2)
        self.assertIn('CURRENT_PROJECT_VERSION="$BUILD_NUMBER" MARKETING_VERSION=1.0.1', workflow)

    def test_project_version_drift_is_refused(self):
        def metadata(root, *args):
            if args[0] == "rev-parse": return build.SOURCE
            if args[0] == "merge-base": return args[1]
            return ""
        def certified(args):
            relative = args[-1].split(":", 1)[1]
            return LEGACY.encode() if relative.endswith(".swift") else (ROOT / relative).read_text(encoding="utf-8").encode()
        original = Path.read_text
        for old, new in (("MARKETING_VERSION = 1.0.2;", "MARKETING_VERSION = 1.0.0;"),
                         ("CURRENT_PROJECT_VERSION = 20;", "CURRENT_PROJECT_VERSION = 18;"),
                         ("TARGETED_DEVICE_FAMILY = 1;", "TARGETED_DEVICE_FAMILY = 2;")):
            def read(path, *args, **kwargs):
                body = original(path, *args, **kwargs)
                return body.replace(old, new, 1) if path.suffix == ".pbxproj" else body
            self.assertEqual(original(ROOT / "ios/App/App.xcodeproj/project.pbxproj", encoding="utf-8").count(old), 2)
            with self.subTest(old=old), patch.object(build, "git", side_effect=metadata), patch.object(build.subprocess, "check_output", side_effect=certified), patch.object(Path, "read_text", read):
                with self.assertRaisesRegex(AssertionError, "native project identity mismatch"):
                    build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

    def test_wrong_source_is_refused_before_reading_signing_material(self):
        with patch.object(build, "git", return_value="0" * 40):
            with self.assertRaisesRegex(AssertionError, "wrong source"):
                build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

    def test_reviewed_source_cleanliness_ancestry_and_narrow_native_parity(self):
        def metadata(root, *args):
            if args[0] == "rev-parse": return build.SOURCE
            if args[0] == "merge-base": return args[1]
            if args[0] == "status": return ""
            self.fail("unexpected Git command")
        def certified(args):
            relative = args[-1].split(":", 1)[1]
            return LEGACY.encode() if relative.endswith(".swift") else (ROOT / relative).read_text(encoding="utf-8").encode()
        with patch.object(build, "git", side_effect=metadata), patch.object(build.subprocess, "check_output", side_effect=certified):
            self.assertEqual(build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)["source"], build.SOURCE)
        with patch.object(build, "git", side_effect=lambda root,*args: " M js/app.js" if args[0] == "status" else metadata(root,*args)):
            with self.assertRaisesRegex(AssertionError, "dirty tracked"):
                build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

        for ancestor in (build.SOURCE, build.BASE, build.APPLE14):
            def unrelated(root, *args):
                if args[:2] == ("merge-base", ancestor):
                    return "0" * 40
                return metadata(root, *args)
            with self.subTest(ancestor=ancestor), patch.object(build, "git", side_effect=unrelated), self.assertRaises(AssertionError):
                build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

    def test_old_or_injected_build_number_is_refused(self):
        for value in ("14", "15", "16", "17; echo oops", "17\n"):
            with self.subTest(value=value), self.assertRaisesRegex(AssertionError, "only prepared emergency Build17"):
                build.preflight(ROOT, value, build.SOURCE)

    def test_certified_performance_or_nws_drift_is_refused_before_signing(self):
        def metadata(root, *args):
            if args[0] == "rev-parse": return build.SOURCE
            if args[0] == "merge-base": return args[1]
            return ""
        for changed in build.SHIPPING:
            def certified(args):
                relative = args[-1].split(":", 1)[1]
                if relative.endswith(".swift"): return LEGACY.encode()
                return ((ROOT / relative).read_text(encoding="utf-8") + ("drift" if relative == changed else "")).encode()
            with self.subTest(changed=changed), patch.object(build, "git", side_effect=metadata), patch.object(build.subprocess, "check_output", side_effect=certified):
                with self.assertRaisesRegex(AssertionError, "certified performance/NWS source drift"):
                    build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

    def test_clock_payload_drift_is_refused_before_signing(self):
        def metadata(root, *args):
            if args[0] == "rev-parse": return build.SOURCE
            if args[0] == "merge-base": return args[1]
            return ""
        original = Path.read_text
        def certified(args):
            relative = args[-1].split(":", 1)[1]
            return LEGACY.encode() if relative.endswith(".swift") else original(ROOT / relative, encoding="utf-8").encode()
        for changed in build.P0_CLOCK_HASHES:
            def read(path, *args, **kwargs):
                body = original(path, *args, **kwargs)
                return body + "drift" if path == ROOT / changed else body
            with self.subTest(changed=changed), patch.object(build, "git", side_effect=metadata), patch.object(build.subprocess, "check_output", side_effect=certified), patch.object(Path, "read_text", read):
                with self.assertRaisesRegex(AssertionError, "P0 clock source drift"):
                    build.preflight(ROOT, "20", build.SOURCE, "1.0.2", build.MAINTENANCE_PROFILE)

    def test_workflow_has_no_automatic_trigger_or_transfer_capability(self):
        workflow = (ROOT / ".github/workflows/gridly-apple-acceptance-build-only.yml").read_text(encoding="utf-8")
        triggers = workflow.split("on:\n", 1)[1].split("permissions:", 1)[0]
        self.assertRegex(triggers, r"(?m)^  workflow_dispatch:$")
        self.assertNotRegex(triggers, r"(?m)^  (push|pull_request|workflow_run|schedule|workflow_call):")
        actions = re.findall(r"uses: ([^\s]+)", workflow)
        self.assertEqual(set(actions), {"actions/checkout@v4", "actions/setup-node@v4"})
        self.assertNotRegex(workflow, r"altool|iTMSTransporter|fastlane|deliver |upload-artifact|gh release|curl |ASC_|APPLE_ID_USERNAME|APPLE_APP_SPECIFIC_PASSWORD|allowProvisioningUpdates")
        self.assertIn('<key>destination</key><string>export</string>', workflow)
        self.assertIn('<key>uploadSymbols</key><false/>', workflow)
        self.assertIn('<key>manageAppVersionAndBuildNumber</key><false/>', workflow)
        self.assertIn("contents: read", workflow)
        self.assertNotRegex(workflow, r"(?m)^  [\w-]+: write$")

    def test_workflow_refuses_stale_control_and_wrong_actor_branch(self):
        workflow = (ROOT / ".github/workflows/gridly-apple-acceptance-build-only.yml").read_text(encoding="utf-8")
        self.assertIn('test "$REVIEWED_WORKFLOW_COMMIT" = "$GITHUB_SHA"', workflow)
        self.assertIn("github.actor == 'DBMaps'", workflow)
        self.assertIn("refs/heads/codex/community-loading-production-integration-v1", workflow)
        self.assertEqual(workflow.count("ref: ${{ github.sha }}"), 2)
        self.assertIn('--source-commit "$REVIEWED_WORKFLOW_COMMIT"', workflow)
        self.assertIn('--source-commit "$GITHUB_SHA"', workflow)
        preflight = workflow.index("Verify reviewed control source")
        secrets = workflow.index("secrets.GRIDLY_NATIVE_PROVIDER_CONFIG_BASE64")
        self.assertLess(preflight, secrets)
        self.assertIn("cancel-in-progress: false", workflow)
        self.assertIn("if: always()", workflow)
        self.assertIn('rm -rf "$private"', workflow)
        self.assertIn("previous-keychains.txt", workflow)
        self.assertLess(workflow.index('> "$private/previous-keychains.txt"'), workflow.index('security create-keychain'))
        self.assertIn('exit "$cleanup_failed"', workflow)


if __name__ == "__main__":
    unittest.main()
