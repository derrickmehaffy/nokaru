/**
 * Security's C1 on the resolved classpath (P10 PR B): scripts/camera-deps-check.js, which
 * build-qa.sh runs on every qa build, fails on ML Kit, Play services, Firebase or a CameraX
 * video/extensions/view artifact pulled in by the camera module, wherever it comes from.
 */
import fs from 'fs';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const check = require('../../../../../../scripts/camera-deps-check.js') as {
  parse: (t: string) => { coord: string; line: string }[];
  banned: (e: { coord: string; line: string }[], o?: { app?: boolean }) => string[];
  cameraTree: (e: { coord: string; line: string }[]) => string[];
};

const MODULE_OK = `
releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- androidx.camera:camera-core:1.7.0
|    +--- androidx.exifinterface:exifinterface:1.4.1
|    \\--- org.jetbrains.kotlin:kotlin-stdlib:2.2.0
+--- androidx.camera:camera-camera2:1.7.0
|    +--- androidx.camera:camera-camera2-pipe:1.7.0
|    \\--- com.google.dagger:dagger:2.57
\\--- androidx.camera:camera-lifecycle:1.7.0
`;

it('a clean module classpath passes and prints the CameraX tree', () => {
  const e = check.parse(MODULE_OK);
  expect(check.banned(e)).toEqual([]);
  expect(check.cameraTree(e)).toHaveLength(7);
});

it.each([
  ['com.google.mlkit:barcode-scanning:17.3.0'],
  ['com.google.android.gms:play-services-base:18.5.0'],
  ['com.google.firebase:firebase-common:21.0.0'],
  ['androidx.camera:camera-video:1.7.0'],
  ['androidx.camera:camera-extensions:1.7.0'],
  ['androidx.camera:camera-mlkit-vision:1.7.0'],
  ['androidx.camera:camera-view:1.7.0'],
])('the module classpath with %s fails', (coord) => {
  const e = check.parse(`${MODULE_OK}|    \\--- ${coord}\n`.replace('\\--- androidx.camera:camera-lifecycle:1.7.0\n', `+--- androidx.camera:camera-lifecycle:1.7.0\n`));
  expect(check.banned(e)).toEqual([coord]);
});

it('the app classpath: Play services from expo-notifications is outside CameraX, but anything under CameraX fails', () => {
  const app = `
+--- project :expo-notifications
|    \\--- com.google.firebase:firebase-messaging:24.1.0
|         \\--- com.google.android.gms:play-services-base:18.5.0
+--- project :nokaru-body-camera
|    +--- androidx.camera:camera-core:1.7.0
|    |    \\--- org.jetbrains.kotlin:kotlin-stdlib:2.2.0
|    \\--- androidx.camera:camera-lifecycle:1.7.0
\\--- androidx.core:core:1.16.0
`;
  expect(check.banned(check.parse(app), { app: true })).toEqual([]);
  const under = app.replace('|    |    \\--- org.jetbrains.kotlin:kotlin-stdlib:2.2.0', '|    |    \\--- com.google.android.gms:play-services-basement:18.5.0');
  expect(check.banned(check.parse(under), { app: true })).toEqual(['com.google.android.gms:play-services-basement:18.5.0']);
  const video = `${app}\\--- androidx.camera:camera-video:1.7.0\n`;
  expect(check.banned(check.parse(video), { app: true })).toEqual(['androidx.camera:camera-video:1.7.0']);
});

it('build-qa.sh runs it on the module and the app after every qa build', () => {
  const sh = fs.readFileSync(path.join(__dirname, '../../../../../../scripts/build-qa.sh'), 'utf8');
  expect(sh).toMatch(/:nokaru-body-camera:dependencies --configuration releaseRuntimeClasspath[^\n]*\|\s*node "\$app\/scripts\/camera-deps-check\.js"/);
  expect(sh).toMatch(/:app:dependencies --configuration releaseRuntimeClasspath[^\n]*\|\s*node "\$app\/scripts\/camera-deps-check\.js" --app/);
});
