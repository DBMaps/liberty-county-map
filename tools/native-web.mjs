#!/usr/bin/env node
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { composeProductionRuntimeConfig } from './lp1831/prepare-cloudflare-preview-artifact.mjs';
import {productionAndroidSource,PRODUCTION_SPECIALIZED_MODULES} from './android-production-sources.mjs';
import {GOOGLE_REVIEW_BUILD_VERSION} from '../js/gridly-google-review-proof.mjs';
import {PROFILE as ARCGIS_MAINTENANCE_PROFILE,maintenanceAndroidIdentity,maintenanceIosIdentity} from './arcgis-maintenance/contracts.mjs';
import {assertMaintenanceOutput,composeMaintenanceRuntime,readMaintenanceProviderInputs,verifyMaintenanceRuntime} from './arcgis-maintenance/staging.mjs';
import {privatePathVerified} from './arcgis-maintenance/windows-private-path.mjs';

const root = resolve(import.meta.dirname, '..');
// This is intentionally an allowlist.  These are consumer artifacts, not a list
// of things which happen not to be forbidden today.  Manufacturing trees remain
// in the repository, but can enter a native bundle only through this contract.
export const runtimePolicy = Object.freeze({
  trees: [],
  files: [
    'index.html', 'manifest.json', 'service-worker.js', 'consumer-script-manifest.json', 'css/styles.css', 'css/gridly-paid-access.css', 'legal',
    // Paid admission precedes the protected stack; both store adapters use shared verification.
    'js/gridly-continuity.mjs', 'js/gridly-paid-onboarding.mjs', 'js/gridly-paid-access.mjs', 'js/gridly-paid-config.mjs', 'js/gridly-entitlement-public-key.mjs', 'js/gridly-sandbox-entitlement-public-key.mjs', 'js/gridly-native-verification-binding.mjs', 'js/gridly-native-attested-invoke.mjs', 'js/gridly-native-edge-transport.mjs', 'js/gridly-paid-ui.mjs', 'js/gridly-paid-startup.mjs',
    'js/gridly-labels-session.mjs', 'js/gridly-labels-viewport.mjs', 'js/gridly-labels-config.mjs', 'js/gridly-owner-mode.mjs', 'js/gridly-owner-tile.mjs',
    'js/gridly-apple-storekit.mjs', 'js/gridly-google-play-billing.mjs',
    'js/gridly-entitlement.mjs', 'js/gridly-store-verification.mjs', 'js/gridly-google-review-proof.mjs', 'js/gridly-google-review-access.mjs',
    'assets/UI', 'assets/desktop-gate', 'assets/icons', 'assets/markers', 'assets/onboarding',
    'assets/walkthrough/gridly-walkthrough-kbyg.png',
    'assets/walkthrough/gridly-walkthrough-nearby.png',
    'assets/walkthrough/gridly-walkthrough-alerts.png',
    'assets/walkthrough/gridly-walkthrough-report.png',
    'assets/walkthrough/gridly-walkthrough-settings.png',
    'assets/favicon-32.png', 'assets/gridly-header-compact.png',
    'assets/gridly-header-ultra-compact.png', 'assets/gridly-header-ultra-compact-fixed.png',
    'assets/gridly-logo-horizontal-lite-mode.png', 'assets/gridly-logo-primary.png',
    'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png',
    'assets/store/branding', 'assets/store/icons/gridly-icon-master-1024.png',
    'assets/package-registry/runtime-package-registry.json',
    'assets/location-resolution/gridly-authoritative-county-geometry-v1.json',
    'assets/location-resolution/gridly-authoritative-county-geometry-v1.manifest.json',
    'assets/location-resolution/gridly-authoritative-texas-county-geometry-v1.json',
    'assets/location-resolution/gridly-authoritative-texas-county-geometry-v1.manifest.json',
    'data/gridly-consumer-zip-overrides-v1.json', 'data/gridly-crossing-review-overrides.json',
    'data/gridly-zip-awareness-index-v2.json', 'data/liberty-county-rail-crossings.geojson',
    'data/liberty-county-road-segments.geojson', 'data/roadway-runtime-manifest.json',
    'data/runtime', 'data/lp104/texas-county-coverage.json',
    'data/lp149/runtime-county-registry.json',
    'data/generated/gridly-statewide-consumer-zip-index-v1.json',
    'data/generated/gridly-statewide-place-presentation-v1.json'
  ]
});
const poiRelease = 'lp24111-d5-standalone-2026-08-28';
const poiRuntimeRelative = `poi/${poiRelease}/runtime-v2`;
const poiRuntimeSource = join(root, poiRuntimeRelative);
const daytonPhysicalCohort = Object.freeze(['tx-29-095', 'tx-29-096', 'tx-30-095', 'tx-30-096']);
const addressManifestPath = 'data/generated/lp104/txgio-addresses/runtime-manifest.json';
const nativeAddressDirectory = 'data/generated/lp104/txgio-addresses/native';
export const prohibited = [
  /(?:^|\/)(?:continuity-certification\.mjs|continuity-protected-canary\.mjs|continuity-fixture-config\.json|\.gridly-continuity-certification)$/,
  /(^|\/)node_modules\//, /(^|\/)(tests|tools|reports|evidence|audit|certification|owner-local)\//,
  /(^|\/)(android|ios)\//, /(^|\/)[^/]*\.local\.js$/,
  /(^|\/)css\/styles\.backup-[^/]+\.css$/,
  /(?:^|\/)(?:county-sources|directional-intelligence|road-segments|source)(?:\/|$)/,
  /\.(?:shp|shx|dbf|prj|cpg)(?:\.|$)/i, /\.addresses\.jsonl$/
];
const governedSourcePathException = 'assets/county-implementation/san-jacinto/runtime-assets/source/san-jacinto-county-road-segments.geojson';
const isProhibited = (path) => path !== governedSourcePathException && prohibited.some((pattern) => pattern.test(path));
const runtimeConfigPath = 'js/gridlyRuntimeEnvironmentConfig.js';
const consumerScriptManifestPath = 'consumer-script-manifest.json';
const vendorAssets = [
  ['node_modules/leaflet/dist/leaflet.js', 'vendor/leaflet/leaflet.js'],
  ['node_modules/leaflet/dist/leaflet.css', 'vendor/leaflet/leaflet.css'],
  ['node_modules/leaflet/dist/images/marker-icon.png', 'vendor/leaflet/images/marker-icon.png'],
  ['node_modules/leaflet/dist/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-icon-2x.png'],
  ['node_modules/leaflet/dist/images/marker-shadow.png', 'vendor/leaflet/images/marker-shadow.png'],
  ['node_modules/@supabase/supabase-js/dist/umd/supabase.js', 'vendor/supabase/supabase.js']
];
const nativeStartupReplacements = [
  ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'vendor/leaflet/leaflet.css'],
  ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', 'vendor/leaflet/leaflet.js'],
  ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2', 'vendor/supabase/supabase.js']
];

function localScriptPath(source) {
  if (/^https?:\/\//i.test(source)) return null;
  const path = source.split(/[?#]/, 1)[0].replaceAll('\\', '/');
  if (!path.startsWith('js/') || !path.endsWith('.js')) throw new Error(`Consumer script is not a governed JavaScript path: ${source}`);
  return path;
}

export function consumerRuntimeScriptPaths(manifest) {
  return [...new Set([
    ...manifest.startupScripts.map(localScriptPath).filter(Boolean),
    ...manifest.protectedStartupScripts.map(localScriptPath).filter(Boolean),
    ...manifest.dynamicRuntimeScripts.map(localScriptPath)
  ])];
}

export function nativePackagedScriptPaths(manifest) {
  return [...new Set([
    ...consumerRuntimeScriptPaths(manifest),
    ...manifest.diagnosticScripts.filter((entry) => entry.nativeOptIn === true).map((entry) => localScriptPath(entry.src))
  ])];
}

export async function readConsumerScriptManifest(sourceRoot = root) {
  const manifest = JSON.parse(await readFile(join(sourceRoot, consumerScriptManifestPath), 'utf8'));
  if (manifest.schemaVersion !== 'gridly.consumerScripts.v1') throw new Error('Unsupported consumer script manifest schema.');
  if (!Array.isArray(manifest.protectedStartupScripts) || !Array.isArray(manifest.startupScripts) || !Array.isArray(manifest.dynamicRuntimeScripts) || !Array.isArray(manifest.diagnosticScripts)) throw new Error('Consumer script manifest boundaries are incomplete.');
  if (manifest.diagnosticScripts.length !== 19) throw new Error(`Expected 19 opt-in diagnostic scripts; found ${manifest.diagnosticScripts.length}.`);

  const index = await readFile(join(sourceRoot, 'index.html'), 'utf8');
  const indexScripts = [...index.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)].map((match) => match[1]);
  if (JSON.stringify(indexScripts) !== JSON.stringify(manifest.startupScripts)) throw new Error('Consumer startup scripts differ from the governed manifest or order.');

  const protectedScripts = [...index.matchAll(/<script\b[^>]*\bdata-gridly-source=["']([^"']+)["'][^>]*>/gi)].map((match) => match[1]);
  if (JSON.stringify(protectedScripts) !== JSON.stringify(manifest.protectedStartupScripts)) throw new Error('Protected startup scripts differ from the governed manifest or order.');
  if (manifest.startupScripts.length !== 1 || manifest.startupScripts[0] !== 'js/gridly-paid-bootstrap.js') throw new Error('Paid bootstrap must be the only executable external startup script.');

  const runtimeScripts = consumerRuntimeScriptPaths(manifest);
  const diagnostics = manifest.diagnosticScripts.map((entry) => localScriptPath(entry.src));
  if (new Set(runtimeScripts).size !== runtimeScripts.length || new Set(diagnostics).size !== diagnostics.length) throw new Error('Consumer script manifest contains duplicate JavaScript paths.');
  const overlap = diagnostics.filter((path) => runtimeScripts.includes(path));
  if (overlap.length) throw new Error(`Opt-in diagnostics crossed the consumer runtime boundary: ${overlap.join(', ')}`);
  for (const entry of manifest.diagnosticScripts) {
    if (!Array.isArray(entry.globals) || entry.globals.length === 0) throw new Error(`Diagnostic has no governed global contract: ${entry.src}`);
  }
  for (const path of [...runtimeScripts, ...diagnostics]) await stat(join(sourceRoot, path));

  const startupSources = (await Promise.all([...manifest.startupScripts, ...manifest.protectedStartupScripts].map(localScriptPath).filter(Boolean).map((path) => readFile(join(sourceRoot, path), 'utf8')))).join('\n');
  for (const source of manifest.dynamicRuntimeScripts) {
    if (!startupSources.includes(source)) throw new Error(`Dynamic runtime script is not loaded by a governed startup module: ${source}`);
  }
  return manifest;
}

export async function copyGovernedRuntime(sourceRoot, destination, entry) {
  const normalized = entry.replaceAll('\\', '/');
  if (isProhibited(normalized)) throw new Error(`Runtime policy attempted to stage prohibited path: ${normalized}`);
  await mkdir(dirname(join(destination, normalized)), { recursive: true });
  await cp(join(sourceRoot, normalized), join(destination, normalized), {
    recursive: true,
    preserveTimestamps: false,
    // A tree allowlist governs its root and every path below it. Without a
    // copy filter, a permitted directory can carry prohibited owner-local or
    // manufacturing descendants across the native boundary.
    filter: (source) => !isProhibited(relative(sourceRoot, source).replaceAll('\\', '/'))
  });
}

function option(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  if (!process.argv[index + 1] || process.argv[index + 1].startsWith('--')) throw new Error(`${name} requires a value.`);
  return resolve(process.argv[index + 1]);
}

export async function stageNativeAddressRuntime(sourceRoot, destination) {
  const sourceAddressManifestBytes = await readFile(join(sourceRoot, addressManifestPath));
  const addressManifest = JSON.parse(sourceAddressManifestBytes);
  const nativeAddressManifest = structuredClone(addressManifest);
  for (const record of nativeAddressManifest.packages) {
    const sourceRecord = addressManifest.packages.find((candidate) => candidate.countyId === record.countyId && candidate.fips === record.fips);
    if (!sourceRecord || !sourceRecord.path.endsWith('.addresses.jsonl.gz')) throw new Error(`Invalid certified address package path for ${record.countyId}.`);
    const aliasName = sourceRecord.path.split('/').pop().replace(/\.jsonl\.gz$/, '.bin');
    record.sourcePath = sourceRecord.path;
    record.path = `${nativeAddressDirectory}/${aliasName}`;
    await mkdir(join(destination, nativeAddressDirectory), { recursive: true });
    // Match the established POI convention: publish certified gzip bytes under
    // one Android-safe extension, rather than asking AssetManager to transform
    // a double-extension asset.
    await cp(join(sourceRoot, sourceRecord.path), join(destination, record.path), { preserveTimestamps: false });
    await copyGovernedRuntime(sourceRoot, destination, record.certificate);
  }
  await mkdir(dirname(join(destination, addressManifestPath)), { recursive: true });
  await writeFile(join(destination, addressManifestPath), `${JSON.stringify(nativeAddressManifest, null, 2)}\n`);
}

const licenseTestOff='const GRIDLY_ANDROID_LICENSE_TEST_CANDIDATE = false;';
const licenseTestOn='const GRIDLY_ANDROID_LICENSE_TEST_CANDIDATE = true;';
export function androidProductionBuildIdentity(metadata,reviewVersion=GOOGLE_REVIEW_BUILD_VERSION,{maintenanceProfile}={}) {
  if(maintenanceProfile!==undefined)return maintenanceAndroidIdentity(metadata,maintenanceProfile);
  const codes=[...metadata.matchAll(/^\s*versionCode (\d+)\s*$/gm)].map(match=>match[1]);
  const names=[...metadata.matchAll(/^\s*versionName ["']([^"']+)["']\s*$/gm)].map(match=>match[1]);
  const reviewedNames={'14':'1.0.0','15':'1.0.1'};
  if(codes.length!==1||!['14','15'].includes(reviewVersion)||codes[0]!==reviewVersion||
    names.length!==1||names[0]!==reviewedNames[reviewVersion]||
    !/^\s*applicationId ['"]com\.gridlygo\.gridly['"]\s*$/m.test(metadata))
    throw Error('Production staging requires matching reviewed Gridly package/version/build and Google review authority');
  return {applicationId:'com.gridlygo.gridly',versionName:names[0],versionCode:codes[0],reviewBuildVersion:reviewVersion};
}
export async function stage(destination, { runtimeConfigFile, googleLicenseTest=false,androidProduction=false,maintenanceProfile,maintenanceOriginalFile,maintenancePrivateRoot } = {}) {
  let maintenanceInputs;
  if(maintenanceProfile!==undefined){
    if(maintenanceProfile!==ARCGIS_MAINTENANCE_PROFILE||googleLicenseTest||!runtimeConfigFile||!maintenanceOriginalFile)throw Error('MAINTENANCE_EXPLICIT_PRIVATE_INPUTS_REQUIRED');
    await assertMaintenanceOutput({repositoryRoot:root,outputDirectory:destination});
    maintenanceInputs=await readMaintenanceProviderInputs({candidateFile:runtimeConfigFile,originalFile:maintenanceOriginalFile,verifyPrivateFile:path=>privatePathVerified(path,'File',{authorizedRoot:maintenancePrivateRoot})});
    if(!androidProduction)maintenanceIosIdentity({project:await readFile(join(root,'ios/App/App.xcodeproj/project.pbxproj'),'utf8'),recovery:await readFile(join(root,'ios/App/App/GridlyBridgeViewController.swift'),'utf8'),profile:maintenanceProfile});
  }
  if(androidProduction&&googleLicenseTest)throw Error('Production and license-test staging are mutually exclusive');
  if(androidProduction) {
    const metadata=await readFile(join(root,'android/app/build.gradle'),'utf8');
    androidProductionBuildIdentity(metadata,GOOGLE_REVIEW_BUILD_VERSION,{maintenanceProfile});
  }
  const consumerScriptManifest = await readConsumerScriptManifest(root);
  let composedRuntimeConfig = null;
  if (runtimeConfigFile) {
    const ownerInput = resolve(runtimeConfigFile);
    let ownerBytes;
    try { ownerBytes = maintenanceInputs?.candidateBytes || await readFile(ownerInput); }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error(`NATIVE_PROVIDER_CONFIG_MISSING:${runtimeConfigFile}. On Windows run: powershell -ExecutionPolicy Bypass -File tools/Prepare-GridlyNative.ps1`);
      throw error;
    }
    if (ownerInput.startsWith(`${destination}/`) || ownerInput === resolve(root, runtimeConfigPath)) throw new Error('Native runtime config input must be external to the output and canonical config.');
    const canonicalBytes = await readFile(join(root, runtimeConfigPath));
    composedRuntimeConfig = maintenanceInputs
      ? composeMaintenanceRuntime({ ...maintenanceInputs, canonicalBytes, profile: maintenanceProfile })
      : composeProductionRuntimeConfig(canonicalBytes, ownerBytes);
  }
  if (maintenanceInputs) {
    // Reserve a fresh output. An overlapping or interrupted stage must never erase another bundle.
    await mkdir(destination, { mode: 0o700 });
  } else {
    await rm(destination, { recursive: true, force: true });
    await mkdir(destination, { recursive: true });
  }
  const copyRuntime = (entry) => copyGovernedRuntime(root, destination, entry);
  for (const entry of [...runtimePolicy.trees, ...runtimePolicy.files]) await copyRuntime(entry);
  for (const entry of nativePackagedScriptPaths(consumerScriptManifest)) await copyRuntime(entry);
  if(androidProduction) {
    for(const path of PRODUCTION_SPECIALIZED_MODULES)await writeFile(join(destination,path),productionAndroidSource(path,await readFile(join(root,path),'utf8')));
    await rm(join(destination,'js/gridly-sandbox-entitlement-public-key.mjs'));
  }
  if(googleLicenseTest){
    const uiPath=join(destination,'js/gridly-paid-ui.mjs');
    const source=await readFile(uiPath,'utf8');
    if(source.split(licenseTestOff).length!==2)throw new Error('Android license-test candidate marker missing or duplicated');
    await writeFile(uiPath,source.replace(licenseTestOff,licenseTestOn));
  }

  // Computed/data-driven authorities are expanded from their production
  // manifests, rather than approximated with broad directory copies.
  const packageRegistry = JSON.parse(await readFile(join(root, 'assets/package-registry/runtime-package-registry.json')));
  if (packageRegistry.packages?.length !== 508) throw new Error('Statewide runtime package registry must contain exactly 508 records.');
  let packagedManifests = 0;
  for (const record of packageRegistry.packages) {
    try {
      await stat(join(root, record.manifest));
      await copyRuntime(record.manifest);
      packagedManifests += 1;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (packagedManifests !== 282) throw new Error(`Expected 282 repository-backed package manifests; found ${packagedManifests}.`);
  const crossingManifest = JSON.parse(await readFile(join(root, 'Crossing-Packages/production-crossing-manifest.json')));
  if (crossingManifest.records?.length !== 254) throw new Error('Statewide crossing manifest must contain exactly 254 county records.');
  await copyRuntime('Crossing-Packages/production-crossing-manifest.json');
  for (const record of crossingManifest.records) await copyRuntime(record.packageFile);
  for (const legacy of [
    'Crossing-Packages/liberty/liberty-crossings.geojson', 'Crossing-Packages/liberty/liberty-crossings-curated.geojson'
  ]) await copyRuntime(legacy);

  // Current address search consumes only the package declared by this runtime
  // manifest. Raw JSONL and undeclared statewide manufacturing outputs are not
  // consumer inputs.
  await stageNativeAddressRuntime(root, destination);

  // County-specific paths are runtime only where the consumer configuration
  // directly names them. Source shapefiles and supporting evidence are excluded.
  for (const entry of [
    'assets/county-implementation/liberty/boundary/liberty-county-boundary.geojson',
    ...['austin','brazoria','brazos','calhoun','chambers','colorado','fayette','fort-bend','galveston','grimes','hardin','harris','jackson','jasper','jefferson','lavaca','matagorda','montgomery','newton','orange','polk','san-jacinto','tyler','walker','waller','washington','wharton'].map((county) => `assets/county-implementation/${county}/boundary/${county}-county-boundary.geojson`),
    'assets/county-implementation/montgomery/manifests/montgomery-package-manifest.json',
    'assets/county-implementation/montgomery/registry/montgomery-county-registry-artifact.json',
    'assets/county-implementation/montgomery/containment/montgomery-containment-fixture-suite-v578.json',
    'assets/county-implementation/montgomery/runtime-assets/montgomery-county-crossing-review-overrides.json',
    'assets/county-implementation/san-jacinto/manifests/san-jacinto-runtime-onboarding-v639.json',
    'assets/county-implementation/san-jacinto/registry/san-jacinto-county-runtime-registry-v639.json',
    'assets/county-implementation/san-jacinto/runtime-assets/san-jacinto-county-crossing-review-overrides.json',
    'assets/county-implementation/san-jacinto/runtime-assets/source/san-jacinto-county-road-segments.geojson',
    'assets/county-implementation/chambers/runtime-assets/chambers-county-crossing-review-overrides.json',
    'assets/county-implementation/jefferson/runtime-assets/jefferson-county-crossing-review-overrides.json'
  ]) {
    // The San Jacinto GeoJSON is a directly fetched generated runtime despite a
    // legacy directory name; it is the sole governed exception to /source/.
    if (entry === governedSourcePathException) {
      await mkdir(dirname(join(destination, entry)), { recursive: true });
      await cp(join(root, entry), join(destination, entry), { preserveTimestamps: false });
    } else await copyRuntime(entry);
  }
  // Stage runtime-v2 from its certified manifest so gzip assets cannot be
  // silently omitted by a broad directory copy.
  const poiManifestBytes = await readFile(join(poiRuntimeSource, 'manifest.json'));
  const poiManifest = JSON.parse(poiManifestBytes);
  if (poiManifest.runtimeSchemaVersion !== 'gridly.poi.runtime.v2' || poiManifest.shards?.length !== 86) throw new Error('Certified POI runtime-v2 manifest must reference exactly 86 shards.');
  const runtimeDestination = join(destination, poiRuntimeRelative);
  await mkdir(runtimeDestination, { recursive: true });
  await writeFile(join(runtimeDestination, 'manifest.json'), poiManifestBytes);
  await mkdir(join(runtimeDestination, 'native'), { recursive: true });
  for (const shard of poiManifest.shards) {
    if (shard.file !== `${shard.shardId}.json.gz`) throw new Error(`Invalid POI runtime-relative path for ${shard.shardId}.`);
    await cp(join(poiRuntimeSource, shard.file), join(runtimeDestination, shard.file), { preserveTimestamps: false });
    // Capacitor's Android local server can reject double-extension .json.gz
    // paths even when AssetManager contains them. Publish an extension-safe
    // alias without transforming the certified bytes.
    await cp(join(poiRuntimeSource, shard.file), join(runtimeDestination, 'native', `${shard.shardId}.bin`), { preserveTimestamps: false });
  }
  await cp(join(root, 'poi', poiRelease, 'legal'), join(destination, 'poi', poiRelease, 'legal'), { recursive: true, preserveTimestamps: false });
  for (const [source, target] of vendorAssets) {
    await mkdir(dirname(join(destination, target)), { recursive: true });
    await cp(join(root, source), join(destination, target), { preserveTimestamps: false });
  }
  const stagedIndexPath = join(destination, 'index.html');
  let stagedIndex = await readFile(stagedIndexPath, 'utf8');
  for (const [remote, local] of nativeStartupReplacements) {
    if (!stagedIndex.includes(remote)) throw new Error(`Native startup authority missing from source index: ${remote}`);
    stagedIndex = stagedIndex.replace(remote, local);
  }
  await writeFile(stagedIndexPath, stagedIndex);
  if (runtimeConfigFile) {
    await writeFile(join(destination, runtimeConfigPath), composedRuntimeConfig);
  }
  await writeFile(join(destination, 'community-submission-contract.json'), `${JSON.stringify(await communitySubmissionContract(destination), null, 2)}\n`);
}

// Generated from current source, never an independently maintained version list.
export async function assertNoContinuityCertification(directory) {
  const names=await readdir(directory);
  for(const folder of ['js','assets','legal','vendor']) {
    try {for(const path of await files(join(directory,folder)))names.push(folder+'/'+path);}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  if(names.some(path=>/(?:continuity-certification\.mjs|continuity-protected-canary\.mjs|continuity-fixture-config\.json|\.gridly-continuity-certification)$/.test(path)))throw Error('Synthetic continuity certification cannot enter a release bundle');
  const index=await readFile(join(directory,'index.html'),'utf8');
  if(index.includes('SYNTHETIC_CONTINUITY_CERTIFICATION'))throw Error('Synthetic continuity certification cannot enter a release bundle');
}
// Generated from current source, never an independently maintained version list.
export async function communitySubmissionContract(directory) {
  await assertNoContinuityCertification(directory);
  const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
  const runtime = ['js/app.js','js/gridly-report-protocol.js','js/gridlyPackageRegistry.js','service-worker.js'];
  for (const path of runtime) if (await digest(join(directory,path)) !== await digest(join(root,path))) throw new Error(`Retired or mismatched submission client: ${path}`);
  const index = await readFile(join(directory,'index.html'),'utf8');
  const sourceIndex = await readFile(join(root,'index.html'),'utf8');
  const scripts = text => Array.from(text.matchAll(/<script[^>]+data-gridly-source="(js\/(?:app|gridly-report-protocol)\.js[^\"]*)"/g),m=>m[1]);
  if (JSON.stringify(scripts(index)) !== JSON.stringify(scripts(sourceIndex)) || scripts(index).length !== 2 || !scripts(index)[0].startsWith('js/gridly-report-protocol.js')) throw new Error('Submission protocol must precede the current app bundle');
  const sw = await readFile(join(directory,'service-worker.js'),'utf8');
  const version = sw.match(/const GRIDLY_SW_VERSION = "([^"]+)"/)?.[1];
  const cache = sw.match(/const GRIDLY_CLOSURE_CACHE_NAME = "([^"]+)"/)?.[1];
  if (!version || !cache) throw new Error('Missing service-worker version authority');
  const app = await readFile(join(directory,'js/app.js'),'utf8');
  // Script queries are per-script cache revisions, bound to current source and
  // order above. Only the app/PWA compatibility token must match the worker.
  if (app.match(/const APP_BUILD = "([^"]+)"/)?.[1] !== version) throw new Error('App/PWA version authority drift');
  const protocol = await readFile(join(directory,'js/gridly-report-protocol.js'),'utf8');
  if (!protocol.includes('const PROTOCOL_VERSION = 2;')) throw new Error('Retired reporting protocol');
  return {schemaVersion:'gridly.communitySubmissionBundle.v2',protocol_version:2,legacyCreationCompatible:false,version,cache,scripts:scripts(index),runtime:Object.fromEntries(await Promise.all(runtime.map(async path=>[path,await digest(join(directory,path))]))),schema:Object.fromEntries(await Promise.all(['202609080001_community_report_retention.sql','202609080002_community_submission_protocol.sql','20260908200554_lp24422a_prelaunch_reset_and_atomic_report_transition.sql','202609160001_lp24429a_reporting_availability_contract.sql','20260916183911_google_play_compliance_closure.sql'].map(async name=>[name,await digest(join(root,'supabase/migrations',name))])))};
}

export async function verifyCommunitySubmissionBundle(directory) {
  const actual = await communitySubmissionContract(directory);
  const recorded = JSON.parse(await readFile(join(directory,'community-submission-contract.json'),'utf8'));
  if (JSON.stringify(actual)!==JSON.stringify(recorded)) throw new Error('Submission bundle manifest is stale');
  return actual;
}

async function files(directory) {
  const result = [];
  async function walk(current) {
    for (const name of (await readdir(current)).sort()) {
      const path = join(current, name);
      const info = await stat(path);
      if (info.isDirectory()) await walk(path); else result.push(relative(directory, path).replaceAll('\\', '/'));
    }
  }
  await walk(directory);
  return result;
}

async function identity(directory) {
  const hash = createHash('sha256');
  const records = [];
  for (const file of await files(directory)) {
    const bytes = await readFile(join(directory, file));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    records.push({ path: file, bytes: bytes.length, sha256 });
    hash.update(`${file}\0${bytes.length}\0${sha256}\n`);
  }
  return { digest: `sha256:${hash.digest('hex')}`, files: records };
}

async function verify(directory, { reportFile, googleLicenseTest=false,androidProduction=false,maintenanceProfile,maintenanceOriginalFile,runtimeConfigFile,maintenancePrivateRoot } = {}) {
  if(maintenanceProfile!==undefined){
    if(maintenanceProfile!==ARCGIS_MAINTENANCE_PROFILE||googleLicenseTest||!reportFile)throw Error('MAINTENANCE_EXPLICIT_PRIVATE_INPUTS_REQUIRED');
    await assertMaintenanceOutput({repositoryRoot:root,outputDirectory:directory,requireNew:false});
    const inputs=await readMaintenanceProviderInputs({candidateFile:runtimeConfigFile,originalFile:maintenanceOriginalFile,verifyPrivateFile:path=>privatePathVerified(path,'File',{authorizedRoot:maintenancePrivateRoot})});
    verifyMaintenanceRuntime({...inputs,canonicalBytes:await readFile(join(root,runtimeConfigPath)),runtimeBytes:await readFile(join(directory,runtimeConfigPath))});
    if(!androidProduction)maintenanceIosIdentity({project:await readFile(join(root,'ios/App/App.xcodeproj/project.pbxproj'),'utf8'),recovery:await readFile(join(root,'ios/App/App/GridlyBridgeViewController.swift'),'utf8'),profile:maintenanceProfile});
  }
  if(androidProduction&&googleLicenseTest)throw Error('Production and license-test staging are mutually exclusive');
  await verifyCommunitySubmissionBundle(directory);
  const consumerScriptManifest = await readConsumerScriptManifest(root);
  const required = [
    'index.html', 'manifest.json', 'service-worker.js', 'css', 'js', 'assets', 'data', 'poi', 'legal',
    'Community-Packages', 'Crossing-Packages',
    ...vendorAssets.map(([, target]) => target),
    'poi/lp24111-d5-standalone-2026-08-28/runtime-v2/manifest.json',
    'poi/lp24111-d5-standalone-2026-08-28/legal/THIRD-PARTY-NOTICES.txt',
    'poi/lp24111-d5-standalone-2026-08-28/legal/foursquare/NOTICE.txt'
  ];
  for (const item of required) await stat(join(directory, item));
  const paths = await files(directory);
  const paidUi=await readFile(join(directory,'js/gridly-paid-ui.mjs'),'utf8');
  if(!paidUi.includes(googleLicenseTest?licenseTestOn:licenseTestOff)||paidUi.includes(googleLicenseTest?licenseTestOff:licenseTestOn))throw new Error('Android license-test candidate mode mismatch');
  if(androidProduction) {
    if(paths.includes('js/gridly-sandbox-entitlement-public-key.mjs'))throw Error('Production stage contains sandbox signer');
    for(const path of PRODUCTION_SPECIALIZED_MODULES) {
      const actual=await readFile(join(directory,path),'utf8');
      if(actual!==productionAndroidSource(path,await readFile(join(root,path),'utf8'))||/gridly-google-play-internal-v11|gridly-verify-google-sandbox-subscription/.test(actual))throw Error('Production specialization mismatch: '+path);
    }
  }
  const expectedScripts = nativePackagedScriptPaths(consumerScriptManifest).sort();
  const stagedScripts = paths.filter((path) => path.startsWith('js/') && path.endsWith('.js')).sort();
  if (JSON.stringify(stagedScripts) !== JSON.stringify(expectedScripts)) throw new Error('Native JavaScript boundary differs from the governed consumer manifest.');
  const unintendedDiagnostics = consumerScriptManifest.diagnosticScripts.filter((entry) => entry.nativeOptIn !== true).map((entry) => localScriptPath(entry.src));
  if (unintendedDiagnostics.some((path) => paths.includes(path))) throw new Error('Native stage contains a source-only certification diagnostic.');
  const referenced = new Set();
  const html = await readFile(join(directory, 'index.html'), 'utf8');
  for (const match of html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) referenced.add(match[1]);
  const css = await readFile(join(directory, 'css/styles.css'), 'utf8');
  for (const match of css.matchAll(/url\(["']?([^)'"?#]+)["']?\)/g)) referenced.add(join('css', match[1]));
  for (const reference of referenced) {
    if (/^(?:[a-z]+:|#|\/\/)/i.test(reference)) continue;
    const local = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
    await stat(join(directory, local));
  }
  const shards = paths.filter((path) => path.startsWith('poi/lp24111-d5-standalone-2026-08-28/runtime-v2/') && path.endsWith('.json.gz'));
  if (shards.length !== 86) throw new Error(`Expected exactly 86 POI runtime-v2 shards; found ${shards.length}.`);
  const nativeAliases = paths.filter((path) => path.startsWith(`${poiRuntimeRelative}/native/`) && path.endsWith('.bin'));
  if (nativeAliases.length !== 86) throw new Error(`Expected exactly 86 native-served POI aliases; found ${nativeAliases.length}.`);
  const manifestBytes = await readFile(join(directory, poiRuntimeRelative, 'manifest.json'));
  if (createHash('sha256').update(manifestBytes).digest('hex') !== '53bdb47e180836eaede03e2cf7f2acb5ec730507a768c1bae06ba0eab0c7fa9a') throw new Error('Staged POI manifest is not the certified authority.');
  const manifest = JSON.parse(manifestBytes);
  for (const shard of manifest.shards) {
    const runtimePath = join(poiRuntimeRelative, shard.file);
    const [sourceBytes, stagedBytes] = await Promise.all([readFile(join(root, runtimePath)), readFile(join(directory, runtimePath))]);
    if (!sourceBytes.equals(stagedBytes) || createHash('sha256').update(stagedBytes).digest('hex') !== shard.sha256) throw new Error(`Staged POI shard bytes differ from certified source: ${shard.shardId}.`);
    const nativeBytes = await readFile(join(directory, poiRuntimeRelative, 'native', `${shard.shardId}.bin`));
    if (!nativeBytes.equals(sourceBytes)) throw new Error(`Native-served POI alias differs from certified source: ${shard.shardId}.`);
  }
  for (const id of daytonPhysicalCohort) await stat(join(directory, poiRuntimeRelative, `${id}.json.gz`));
  const sourceAddressManifest = JSON.parse(await readFile(join(root, addressManifestPath)));
  const stagedAddressManifest = JSON.parse(await readFile(join(directory, addressManifestPath)));
  if (JSON.stringify(sourceAddressManifest) === JSON.stringify(stagedAddressManifest)) throw new Error('Native address manifest was not projected.');
  for (const sourceEntry of sourceAddressManifest.packages) {
    const stagedEntry = stagedAddressManifest.packages.find((entry) => entry.countyId === sourceEntry.countyId && entry.fips === sourceEntry.fips);
    if (!stagedEntry || stagedEntry.sourcePath !== sourceEntry.path || !stagedEntry.path.startsWith(`${nativeAddressDirectory}/`) || !stagedEntry.path.endsWith('.addresses.bin')) throw new Error(`Invalid native address manifest projection for ${sourceEntry.countyId}.`);
    const [sourceBytes, aliasBytes] = await Promise.all([readFile(join(root, sourceEntry.path)), readFile(join(directory, stagedEntry.path))]);
    if (!aliasBytes.equals(sourceBytes) || aliasBytes.length !== sourceEntry.sizeBytes || createHash('sha256').update(aliasBytes).digest('hex') !== sourceEntry.sha256) throw new Error(`Native-served address alias differs from certified source: ${sourceEntry.countyId}.`);
  }
  if (paths.some((path) => path.endsWith('.addresses.jsonl') || path.endsWith('.addresses.jsonl.gz'))) throw new Error('Native stage contains a transformed or double-extension address package.');
  const forbidden = paths.filter(isProhibited);
  if (forbidden.length) throw new Error(`Prohibited native web files: ${forbidden.join(', ')}`);

  const totalBytes = (await identity(directory)).files.reduce((sum, file) => sum + file.bytes, 0);
  if (paths.length > 1_200 || totalBytes > 300 * 1024 * 1024) throw new Error(`Native web budget exceeded: ${paths.length} files, ${totalBytes} bytes.`);

  const temporary = join(tmpdir(), `gridly-native-web-${process.pid}`);
  try {
    const actual = await identity(directory);
    if (reportFile) {
      const report = JSON.parse(await readFile(reportFile, 'utf8'));
      if((report.maintenanceProfile||undefined)!==maintenanceProfile)throw Error('MAINTENANCE_REPORT_PROFILE_MISMATCH');
      if (report.bundleDigest !== actual.digest || report.googleLicenseTest !== googleLicenseTest || !!report.androidProduction !== androidProduction || JSON.stringify(report.files) !== JSON.stringify(actual.files)) throw new Error('Native configured bundle identity report mismatch.');
      if(androidProduction&&JSON.stringify(report.androidBuildIdentity)!==JSON.stringify(androidProductionBuildIdentity(await readFile(join(root,'android/app/build.gradle'),'utf8'),GOOGLE_REVIEW_BUILD_VERSION,{maintenanceProfile})))throw Error('Native Android build identity mismatch.');
    } else {
      await stage(temporary,{googleLicenseTest,androidProduction});
      const repeated = await identity(temporary);
      if (actual.digest !== repeated.digest) throw new Error(`Staged web identity differs from a clean repeat (${actual.digest} != ${repeated.digest}).`);
    }
    if (!maintenanceProfile) console.log(`Native web stage verified: ${paths.length} files, ${totalBytes} bytes, 86 POI shards, digest ${actual.digest}`);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function runCli() {
  const outputIndex = process.argv.indexOf('--output');
  const outputArgument = process.argv[outputIndex + 1];
  if (outputIndex >= 0 && (!outputArgument || outputArgument.startsWith('--'))) throw Error('Missing native output path.');
  const output = resolve(root, outputIndex < 0 ? 'www' : outputArgument);
  const runtimeConfigFile = option('--runtime-config-file');
  const reportFile = option('--report-file');
  const googleLicenseTest=process.argv.includes('--google-license-test');
  const androidProduction=process.argv.includes('--android-production');
  const maintenanceFlagIndex=process.argv.indexOf('--arcgis-maintenance-profile');
  const maintenanceProfile=maintenanceFlagIndex<0?undefined:process.argv[maintenanceFlagIndex+1];
  if(maintenanceFlagIndex>=0&&maintenanceProfile!==ARCGIS_MAINTENANCE_PROFILE)throw Error('MAINTENANCE_PROFILE_REQUIRED');
  const maintenanceOriginalFile=option('--original-runtime-config-file');
  const maintenancePrivateRoot=option('--maintenance-private-root');
  const checkInputs = process.argv.includes('--check-maintenance-inputs');
  if (!maintenanceProfile && (maintenanceOriginalFile || maintenancePrivateRoot || checkInputs))
    throw Error('MAINTENANCE_PROFILE_REQUIRED');
  if (checkInputs) {
    if (googleLicenseTest || process.argv.includes('--verify') || reportFile || outputIndex >= 0)
      throw Error('MAINTENANCE_CHECK_INPUTS_ONLY');
    await readMaintenanceProviderInputs({
      candidateFile: runtimeConfigFile,
      originalFile: maintenanceOriginalFile,
      verifyPrivateFile: path => privatePathVerified(path, 'File', { authorizedRoot: maintenancePrivateRoot })
    });
    console.log('MAINTENANCE_INPUTS_VALID');
    return;
  }
  if (maintenanceProfile && !reportFile) throw Error('MAINTENANCE_REPORT_REQUIRED');
  if (process.argv.includes('--verify')) {
    await verify(output, { reportFile,googleLicenseTest,androidProduction,maintenanceProfile,maintenanceOriginalFile,runtimeConfigFile,maintenancePrivateRoot });
    if (maintenanceProfile) console.log('MAINTENANCE_STAGE_VERIFIED');
  } else {
    await stage(output, { runtimeConfigFile,googleLicenseTest,androidProduction,maintenanceProfile,maintenanceOriginalFile,maintenancePrivateRoot });
    if (runtimeConfigFile) {
      if (!reportFile) throw new Error('--report-file is required with --runtime-config-file.');
      const attestation = await identity(output);
      const runtimeBytes = await readFile(join(output, runtimeConfigPath));
      const report = {
        schemaVersion: 'gridly.nativeConfiguredWebBundle.v1',
        candidateGitSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
        googleLicenseTest,
        androidProduction,
        ...(maintenanceProfile?{maintenanceProfile}:{}),
        androidBuildIdentity: androidProduction ? androidProductionBuildIdentity(await readFile(join(root,'android/app/build.gradle'),'utf8'),GOOGLE_REVIEW_BUILD_VERSION,{maintenanceProfile}) : null,
        sourceGitState: {
          trackedDirty: !!execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:root,encoding:'utf8'}).trim(),
          trackedDiffSha256: createHash('sha256').update(execFileSync('git',['diff','HEAD','--binary'],{cwd:root,maxBuffer:32*1024*1024})).digest('hex')
        },
        bundleDigest: attestation.digest,
        runtimeConfig: { path: runtimeConfigPath, bytes: runtimeBytes.length, sha256: createHash('sha256').update(runtimeBytes).digest('hex'), classification: 'OWNER_COMPOSED_BROWSER_PUBLIC_CONFIG' },
        files: attestation.files
      };
      if (!maintenanceProfile) await mkdir(dirname(reportFile), { recursive: true });
      await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, maintenanceProfile ? { flag: 'wx', mode: 0o600 } : undefined);
    }
    if (maintenanceProfile) console.log('MAINTENANCE_STAGE_WRITTEN');
    else console.log(`Staged Gridly native web bundle at ${relative(root, output) || '.'}.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const maintenanceRequested = ['--arcgis-maintenance-profile', '--original-runtime-config-file', '--maintenance-private-root', '--check-maintenance-inputs']
    .some(flag => process.argv.includes(flag));
  try {
    await runCli();
  } catch (error) {
    if (!maintenanceRequested) throw error;
    console.error(/^MAINTENANCE_[A-Z_]+$/.test(error.message) ? error.message : 'MAINTENANCE_OPERATION_FAILED');
    process.exitCode = 1;
  }
}
