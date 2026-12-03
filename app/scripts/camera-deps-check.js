#!/usr/bin/env node
// Security's C1 for the progress-photo camera (P10 PR B), on the RESOLVED release runtime
// classpath, not just the module's declared dependencies: nothing from ML Kit, Google Play
// services or Firebase, and no CameraX video or extensions artifact, may be pulled in by anything.
//
//   ./gradlew :nokaru-body-camera:dependencies --configuration releaseRuntimeClasspath | node scripts/camera-deps-check.js
//       the module's own classpath: nothing banned anywhere in it.
//   ./gradlew :app:dependencies --configuration releaseRuntimeClasspath | node scripts/camera-deps-check.js --app
//       the app's: no CameraX video, extensions, ML Kit vision or view artifact anywhere, and nothing
//       banned under any androidx.camera artifact. (The app already has Play services and Firebase
//       from expo-notifications' push, outside CameraX: those are the release allow-list's business.)
//
// Prints the androidx.camera part of the tree (for the PR description) and exits 1 on a banned
// artifact. Run by scripts/build-qa.sh after every qa build.
'use strict';

const BANNED = [
  /^com\.google\.mlkit:/,
  /^com\.google\.android\.gms:/,
  /^com\.google\.firebase:/,
  /^androidx\.camera:camera-video\b/,
  /^androidx\.camera:camera-extensions\b/,
  /^androidx\.camera:camera-mlkit-vision\b/,
  /^androidx\.camera:camera-view\b/,
];

/** Each tree line's depth and coordinate (`group:artifact:version`, resolved version kept). */
function parse(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^([| ]*)[+\\]--- (\S+)(.*)$/);
    if (!m) continue;
    out.push({ depth: m[1].length / 5, coord: m[2], rest: m[3].trim(), line });
  }
  return out;
}

/** The banned coordinates found (distinct), in order; with `app`, only CameraX ones or under CameraX. */
function banned(entries, { app = false } = {}) {
  const found = [];
  const camera = new Set(cameraTree(entries));
  for (const e of entries) {
    const scoped = !app || e.coord.startsWith('androidx.camera:') || camera.has(e.line);
    if (scoped && BANNED.some((re) => re.test(e.coord)) && !found.includes(e.coord)) found.push(e.coord);
  }
  return found;
}

/** The lines of every androidx.camera subtree, for the PR description. */
function cameraTree(entries) {
  const lines = [];
  let inside = -1;
  for (const e of entries) {
    if (inside >= 0 && e.depth <= inside) inside = -1;
    if (inside < 0 && e.coord.startsWith('androidx.camera:')) inside = e.depth;
    if (inside >= 0) lines.push(e.line);
  }
  return lines;
}

module.exports = { parse, banned, cameraTree, BANNED };

if (require.main === module) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (text += c));
  process.stdin.on('end', () => {
    const entries = parse(text);
    if (entries.length === 0) {
      console.error('camera-deps-check: no dependency tree on stdin');
      process.exit(2);
    }
    const tree = cameraTree(entries);
    console.log(tree.length ? tree.join('\n') : '(no androidx.camera artifacts)');
    const bad = banned(entries, { app: process.argv.includes('--app') });
    if (bad.length) {
      console.error(`camera-deps-check: banned on the release runtime classpath: ${bad.join(', ')}`);
      process.exit(1);
    }
    console.log(`camera-deps-check: ok${process.argv.includes('--app') ? ' (app: nothing banned from or under CameraX)' : ' (module: no ML Kit, Play services, Firebase, camera-video, camera-extensions or camera-view)'}`);
  });
}
