# Stage 4I local candidate

The gateway reads the fixed Standard SecureString in us-east-1 only during OAuth issuance or renewal. The authority and mobile harness have no SSM binding. The proposed gateway role statement is in deployment/gateway-ssm-policy.json.in. It has not been applied.

An owner-authorized parameter update is picked up when a worker next needs an OAuth exchange and its credential cache has expired (at most five minutes). Cold workers read the current version. A previously issued OAuth token has its own provider-defined expiry. Updating the parameter does not revoke that token. Close the labels ingress and disable provider dispatch to stop pilot use immediately. Do not rely on cache expiry as an emergency switch.

For a future isolated iPhone host, retain one OneTileHarnessSession for the admitted session, supply its registered StoreKit and App Attest plugin instances, the reviewed gateway origin and current combined imagery/labels attribution, and present its view. Call disable() on admission loss or pilot closure. The fixed viewport is downtown Liberty, Texas, at XYZ 14/3877/6756. The static overlay uses the native gridly-label scheme, not a Leaflet tile grid. Inspect the visible text and attribution on the real device. A PNG response or a blank overlay does not complete visual acceptance.

Build the local gateway review ZIP with evidence/stage4h/build-package.py --output <fresh-directory>. Keep the historical Stage 4H ZIP. For a hermetic smoke check, extract the new ZIP and run Node with the candidate's evidence/stage4f/package/tests/no-network.mjs preload and evidence/stage4i/tests/packaged-entry.mjs <extraction-root>. All checks in this stage used synthetic values. The deployed startup metadata, live network and signed iPhone host remain owner-controlled integration steps.

Render the policy with the reviewed AWS account ID before any separately authorized role binding. Retained local evidence records 48 focused checks passed, with zero failed or skipped. The source worktree started at cf60e7a7158501b7229b31f1c970547180bf57a6 and the certified integration baseline was c924d27adb26bcf9986025d82406562db536cc28.
