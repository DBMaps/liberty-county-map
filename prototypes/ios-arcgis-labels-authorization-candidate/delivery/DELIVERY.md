# Gridly iOS 1.0.2 (19) private delivery

All commands below are future owner operations. Use Bash in clean staging clones or CloudShell. Keep the existing 41 worktree assignments. The source application export is in the 48e3 candidate under `.artifacts/build19-delivery/application`. The local delivery tools are in the 031f workspace under `.artifacts/build19-delivery`. Set `APP`, `TOOLS`, `CANDIDATE` (48e3 prototype directory), `LOCKED_ZIP` (031f .artifacts/stage4i-ed7afa74/gridly-labels-stage4i-review-package.zip), and `AWS_ACCOUNT` to their actual values. Use an empty private working directory. Avoid shell tracing or request/header logging.

## One approval package, two execution boundaries

1. Authorize source publication and the restricted private AWS pilot, including its short public invocation window, ordinary shared capacity and usage charges. Review the 22-path application inventory and the cumulative regression results first. The app has an empty endpoint and mode off. Keep the old quota-gated script untouched.
2. After the endpoint is real and the bound app/control SHAs are available, obtain **separate explicit signing, single-upload and internal-distribution authorization**. Check Apple for Build 19 including processing uploads and verify that Gridly Internal contains only the two approved owner accounts. Stop for any different roster or occupied number. No public release, review submission or Android action.

## Gateway source and disabled deployment

In a clean clone at the current dedicated gateway review tip, the following assumes that tip is exactly ed7afa74. A moved tip requires reconciling its changes. Use the existing Git remote and the approved account.

```bash
git clone --branch codex/gridly-satellite-labels-gateway-pilot https://github.com/DBMaps/liberty-county-map.git gw
test "$(git -C gw rev-parse HEAD)" = ed7afa746902d5723e8c9d79fc8a712c380a0d10
P=prototypes/ios-arcgis-labels-authorization-candidate
mkdir -p "gw/$P/owner-pilot" "gw/$P/consumer" "gw/$P/delivery"
for f in iphone-tile.mjs private-tile.mjs private-tile.test.mjs provider-check.mjs; do cp "$CANDIDATE/owner-pilot/$f" "gw/$P/owner-pilot/"; done
for f in build19.patch gateway.mjs gateway.test.mjs INTEGRATION.md platform-state.sql session.mjs session.test.mjs test-state.py viewport.mjs viewport.test.mjs; do cp "$CANDIDATE/consumer/$f" "gw/$P/consumer/"; done
for f in assemble.py map_integration.py regression_inputs.py overlay.test.mjs test_controller.py owner-mode.mjs pilot.py prepare.py package.py verify.py delivery-workflow.yml.in DELIVERY.md; do cp "$TOOLS/$f" "gw/$P/delivery/"; done
git -C gw add -- "$P/owner-pilot" "$P/consumer" "$P/delivery"
git -C gw diff --cached --check
git -C gw diff --cached --stat
git -C gw commit -m "Prepare bounded Gridly Build 19 labels pilot and delivery"
git -C gw push origin HEAD:refs/heads/codex/gridly-satellite-labels-gateway-pilot
GW=$(git -C gw rev-parse HEAD)
python3 "gw/$P/delivery/package.py" --source gw --revision "$GW" --locked-zip "$LOCKED_ZIP" --out packaged
python3 "gw/$P/delivery/prepare.py" public-config --app "$APP" --out packaged/public-config.json
cp "gw/$P/delivery/pilot.py" packaged/
```

Require the packaged ZIP digest to equal the reviewed local value `110f0e47eaf0d1aa3d4fd40ece47cd9a4ec8cd235dc177ab1d938bacc50b036b`. Transfer only the four prepared files to a new private CloudShell directory. In that directory set GW and AWS_ACCOUNT again. Read the existing Apple verifier's throttles/concurrency and subscriber error metrics before opening. Record the UTC test interval. Defer the open window if shared capacity is already stressed.

```bash
pilot() { python3 pilot.py "$1" --account "$AWS_ACCOUNT" --revision "$GW" "${@:2}"; }
pilot deploy
ORIGIN=$(pilot url)
test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$ORIGIN/pilot/liberty-labels")" = 403
```

Deployment verifies the immutable manifest and AWS code digest, invokes the closed alias directly (503), then creates its IAM-authenticated URL. A partial creation can be removed with `pilot remove`, which checks the ownership tags on each named resource. No VPC, NAT, provisioned or reserved concurrency. Fixed upstream TLS destinations are enforced by code. Default Lambda networking supplies no independent egress firewall. Lambda execution, its nested verification call, CloudWatch, KMS operations, transfer and Esri usage may incur marginal charges.

## Bind and publish the application

Copy the actual `ORIGIN` from the preceding alias lookup into the source staging environment. Use an ordinary private copy of the reviewed application for binding. Keep the delivered export off for reproducibility. `prepare.py overlay` copies only inventoried paths plus the inventory to a clean clone at the shipped Build 18 application commit. It never modifies the dedicated gateway branch. Use the proposed new application review ref below only under publication authorization.

```bash
cp -R "$APP" bound-app
T="gw/$P/delivery"
python3 "$T/prepare.py" bind --app bound-app --url "$ORIGIN"
git clone https://github.com/DBMaps/liberty-county-map.git app-review
git -C app-review fetch origin 8cb40f70fc29bcfb441245751b667790b0e9e6b2
git -C app-review switch -c codex/gridly-ios-build19-delivery 8cb40f70fc29bcfb441245751b667790b0e9e6b2
python3 "$T/prepare.py" overlay --app bound-app --out app-review
git -C app-review add -- css index.html ios js tests tools
git -C app-review diff --cached --check
git -C app-review diff --cached --stat
git -C app-review commit -m "Integrate cumulative Gridly Build 19 private labels trial"
APPLICATION=$(git -C app-review rev-parse HEAD)
(cd app-review && node tools/arcgis-maintenance/combined-release.mjs ios --check-release-source "$APPLICATION")
git -C app-review push origin HEAD:refs/heads/codex/gridly-ios-build19-delivery
python3 "$T/prepare.py" control --app bound-app --revision "$APPLICATION" --out reviewed-control.yml
cp reviewed-control.yml app-review/.github/workflows/gridly-apple-build-9.yml
git -C app-review add -- .github/workflows/gridly-apple-build-9.yml
git -C app-review commit -m "Pin private Build 19 delivery to reviewed application"
CONTROL=$(git -C app-review rev-parse HEAD)
git -C app-review push origin HEAD:refs/heads/codex/gridly-ios-build19-delivery
```

At the explicit signing and upload boundary, record the actual Apple inventory/roster inspection UTC in `CHECKED`. Confirm the signing identity/profile is still valid and authorize changing the existing GitHub delivery environment's sole allowed tag to the exact new tag, preserving its other protections. Restore its previous restriction after the run. Dispatch once. The control verifies the exact source and its parent, fresh Apple inspection, environment restriction, certificate/profile and single IPA. Resolve any genuine failure before considering a separately authorized retry.

```bash
TAG="gridly-apple-delivery-19-$CONTROL"
git -C app-review tag -a "$TAG" "$CONTROL" -m "Owner-authorized private Build 19 delivery"
git -C app-review push origin "refs/tags/$TAG"
gh workflow run gridly-apple-build-9.yml --repo DBMaps/liberty-county-map --ref "$TAG" -f commit_sha="$APPLICATION" -f control_commit="$CONTROL" -f apple_checked_at="$CHECKED" -f upload_to_app_store_connect=true -f authorize_gridly_internal_automatic_distribution=true
```

## Owner iPhone and shutdown

Install the TestFlight update over the existing app, keeping its data. Verify existing paid admission, first in Standard and then in Satellite. At Leaflet zoom 15, center the test tile near 30.0596° N, 94.8010° W in Liberty (Esri level 14, row 6756, column 3877). Tap **Prepare private labels test**. In the owner's authenticated session take the device hash, challenge hash and expiry directly from that physically controlled iPhone. Never copy signed evidence, tokens or raw challenges. In CloudShell keep another shell ready for immediate closure.

```bash
pilot arm --device "$DEVICE_HASH" --challenge "$CHALLENGE_HASH" --expires-ms "$EXPIRES_MS"
# Independent terminal, same directory, AWS_ACCOUNT and GW
python3 pilot.py close --account "$AWS_ACCOUNT" --revision "$GW"
```

Wait for the send prompt, then tap **Send approved tile request** once. Capture a readable street or place name, alignment, map markers, gestures and the Esri/Data attribution disclosure. Confirm one authoritative labels assertion advance and one successful provider dispatch from owner-accessible redacted verifier/provider evidence. Keep any counters from normal admission separate. Record unverifiable observations as such. Switch to Standard and back and verify imagery remains usable with the labels path closed. Stop on denial, timeout, verifier throttling or subscriber impact. No automatic retry. The arm command normally closes on expiry or Ctrl-C. A terminated shell requires the independent close. Verify IAM-only URL denial and the closed alias. If closure fails, delete the owner alias URL immediately; remove tagged pilot resources when authorized. In-flight work may finish.

```bash
aws lambda delete-function-url-config --region us-east-1 --function-name gridly-labels-owner-test --qualifier owner
# Complete pilot teardown when approved:
python3 pilot.py remove --account "$AWS_ACCOUNT" --revision "$GW"
```

The deletion command is the emergency fallback; a replacement URL requires rebinding. Application expiry bounds upstream work; an open URL can continue consuming shared Lambda executions until closed. Public multi-tile use separately requires a hosted labels-only RPC with redacted headers, configured budgets and switch, contention/replay tests, real multi-tile pan/zoom, entitlement-loss and load acceptance.

