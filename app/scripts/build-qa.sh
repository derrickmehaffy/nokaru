#!/usr/bin/env bash
# Builds the qa APK (app/plugins/withQaBuildType.js): minified like a release, debug-signed,
# app.nokaru.qa, talking to a LOCAL server. For the signed-in smoke flows (smoke.sh --apk).
# Never a release: it is refused under CI, and never uploaded or attached anywhere.
#
#   app/scripts/build-qa.sh        → app/android/app/build/outputs/apk/qa/app-qa.apk
#
# It prebuilds app/android for qa (--clean): run a dev-client prebuild again before building the
# dev client.
#
# Environment:
#   QA_SERVER_URL   the server as the emulator sees it (default http://127.0.0.1:1337, which
#                   smoke.sh forwards to this computer with `adb reverse`). Only localhost,
#                   127.0.0.1 or 10.0.2.2: the build refuses anything else. Prefer loopback: from
#                   Android 17 (API 37) an app needs ACCESS_LOCAL_NETWORK to reach 10.0.2.2, and
#                   the qa build, like the release, doesn't ask for it.
#   QA_GRADLE_HOME  the Gradle user home for this build (default ~/.gradle-nokaru-qa). Not
#                   ~/.gradle: a qa build refuses to run where the upload key's NOKARU_UPLOAD_*
#                   properties are, and ~/.gradle/gradle.properties is where they live. Its
#                   downloads (caches, wrapper, jdks) are shared with ~/.gradle by symlink.
#   QA_ARCHS        ABIs to build (default x86_64, the emulator's; `all` builds every ABI the
#                   prebuild lists, for a phone).
#   QA_BUILD_MEMORY_MAX  the hard memory cap for the whole build (default 8G), in its own systemd
#                   scope: if Gradle runs away, only the build is killed, not the app it runs in.
#   NOKARU_ANDROID_BUILD_LOCK  the machine-wide lock (default <main checkout>/.scratch/android-build.lock;
#                   every worktree shares the main checkout, so every build shares the lock).
#   TMPDIR          temp files for Gradle, Java, Metro and the native build (default
#                   <main checkout>/.scratch/build-tmp).
#
# Nothing of the build lives in RAM: it refuses a checkout, Gradle user home, lock or TMPDIR under
# /tmp or /dev/shm (both are memory on this machine; 46 GB of builds there helped run it out once).
#
# One Android build at a time on this machine: a second build waits for the lock, and says so.
# Gradle keeps the prebuild's -Xmx2048m, runs at most 4 workers and compiles Kotlin inside its own
# JVM (no separate Kotlin daemon); Metro bundles with 4 workers and CMake compiles 2 files at a
# time, not one per core.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$here/.." && pwd)"
server="${QA_SERVER_URL:-http://127.0.0.1:1337}"
gradle_home="${QA_GRADLE_HOME:-$HOME/.gradle-nokaru-qa}"

fail() {
  echo "build-qa: $1" >&2
  exit 1
}

[ -z "${CI:-}" ] && [ -z "${GITHUB_ACTIONS:-}" ] || fail "qa builds are local only, never in CI"
in_ram() {
  local p
  p="$(realpath -m "$1")"
  case "$p/" in /tmp/* | /dev/shm/*) return 0 ;; *) return 1 ;; esac
}
in_ram "$app" && fail "the checkout $app is under /tmp or /dev/shm (RAM): build from a worktree under .claude/worktrees/"
in_ram "$gradle_home" && fail "QA_GRADLE_HOME $gradle_home is under /tmp or /dev/shm (RAM)"

# The main checkout (the one every worktree belongs to) holds .scratch/, which is on disk.
common="$(git -C "$app" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" \
  || fail "$app isn't in a git checkout: can't find the main checkout's .scratch/"
scratch="$(dirname "$common")/.scratch"
export TMPDIR="${TMPDIR:-$scratch/build-tmp}"
in_ram "$TMPDIR" && fail "TMPDIR $TMPDIR is under /tmp or /dev/shm (RAM): unset it, or point it at a folder on disk"
mkdir -p "$TMPDIR"
# Java ignores TMPDIR: give the Gradle client its temp folder here, and the daemon below.
export GRADLE_OPTS="${GRADLE_OPTS:+$GRADLE_OPTS }-Djava.io.tmpdir=$TMPDIR"
# @swc/core refuses a group-writable native-binding cache, and a TMPDIR on disk (.scratch/) is
# group-writable: unless the caller set one, its small cache (~11 MB) goes in a private folder
# (COMMON §5).
if [ -z "${SWC_NATIVE_BINDING_CACHE:-}" ]; then
  SWC_NATIVE_BINDING_CACHE="/tmp/claude-$(id -u)/swc-native"
  export SWC_NATIVE_BINDING_CACHE
  (umask 077 && mkdir -p "$SWC_NATIVE_BINDING_CACHE")
  # /tmp is shared: use the folders only if they're real directories of ours, never a symlink or
  # something another user made first (SWC loads native code from there).
  for d in "${SWC_NATIVE_BINDING_CACHE%/*}" "$SWC_NATIVE_BINDING_CACHE"; do
    if [ -L "$d" ] || [ ! -d "$d" ] || [ "$(stat -c %u "$d")" != "$(id -u)" ]; then
      echo "build-qa: $d isn't a directory of yours: set SWC_NATIVE_BINDING_CACHE to a private folder" >&2
      exit 1
    fi
    chmod 700 "$d"
  done
fi
[ "$gradle_home" != "$HOME/.gradle" ] || fail "QA_GRADLE_HOME can't be ~/.gradle (the upload key's properties live there)"

# The hard cap: run the whole build in its own transient scope with a memory limit, so an
# out-of-memory kill takes the build, not everything else in the caller's cgroup. Without a user
# systemd (no systemd-run, or no session bus), the build still runs, with the JVM caps below only.
memory_max="${QA_BUILD_MEMORY_MAX:-8G}"
if [ -z "${NOKARU_BUILD_SCOPE:-}" ] && command -v systemd-run >/dev/null 2>&1 \
  && systemd-run --user --scope --quiet true >/dev/null 2>&1; then
  exec systemd-run --user --scope --quiet -p MemoryMax="$memory_max" -p MemorySwapMax=0 \
    env NOKARU_BUILD_SCOPE=1 "$0" "$@"
fi
[ -n "${NOKARU_BUILD_SCOPE:-}" ] || echo "build-qa: no user systemd scope: building without the $memory_max hard cap" >&2

# One Android build at a time, machine-wide. The lock is held until this script exits.
lock="${NOKARU_ANDROID_BUILD_LOCK:-$scratch/android-build.lock}"
in_ram "$lock" && fail "the build lock $lock is under /tmp or /dev/shm: every build must share one lock outside RAM"
mkdir -p "$(dirname "$lock")"
exec 9>"$lock"
if ! flock -n 9; then
  echo "build-qa: another Android build holds $lock: waiting for it to finish"
  flock 9
  echo "build-qa: got the build lock"
fi

# A Gradle user home without the upload key: no gradle.properties that names it
mkdir -p "$gradle_home"
if [ -f "$gradle_home/gradle.properties" ] && grep -q 'NOKARU_UPLOAD_' "$gradle_home/gradle.properties"; then
  fail "$gradle_home/gradle.properties names NOKARU_UPLOAD_*: a qa build never has the upload key at hand"
fi
for d in caches wrapper jdks; do
  if [ ! -e "$gradle_home/$d" ] && [ -d "$HOME/.gradle/$d" ]; then ln -s "$HOME/.gradle/$d" "$gradle_home/$d"; fi
done

# The dev flags stay out of both steps (the build refuses them too); the http opt-in reaches only
# the JS bundle, so the app accepts its local http server.
dev_flags=(-u NOKARU_ALLOW_DEV_HTTP -u EXPO_PUBLIC_ALLOW_DEV_HTTP -u NOKARU_DEV_CLIENT -u NOKARU_HC_DEV_WRITE)

echo "build-qa: prebuild (qa, $server)"
(cd "$app" && env "${dev_flags[@]}" NOKARU_QA=1 EXPO_PUBLIC_SERVER_URL="$server" \
  npx expo prebuild -p android --clean --no-install)

echo "build-qa: assembleQa (Gradle user home $gradle_home)"
qa_archs="${QA_ARCHS:-x86_64}"
archs=()
[ "$qa_archs" = all ] || archs=("-PreactNativeArchitectures=$qa_archs")
# Memory: Gradle's JVM at 2 GB (the prebuild's value, set here so the build doesn't depend on it),
# at most 4 workers, Kotlin compiled in that JVM, and at most 2 C++ compiles per CMake build
# (qa-native-jobs.gradle). Java's temp files go to TMPDIR, on disk.
gradle_caps=(--max-workers=4 -Pkotlin.compiler.execution.strategy=in-process --init-script "$here/qa-native-jobs.gradle"
  "-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -Djava.io.tmpdir=$TMPDIR")
# Not NOKARU_QA: it marks the prebuild only (Gradle reads the app config again, for its config and
# bundle tasks, and must not run the prebuild's checks against the bundle's http opt-in).
(cd "$app/android" && env "${dev_flags[@]}" -u NOKARU_QA GRADLE_USER_HOME="$gradle_home" \
  EXPO_PUBLIC_SERVER_URL="$server" EXPO_PUBLIC_ALLOW_DEV_HTTP=1 NOKARU_METRO_MAX_WORKERS=4 \
  ./gradlew assembleQa --no-daemon --no-configuration-cache "${gradle_caps[@]}" "${archs[@]+"${archs[@]}"}")

apk="$app/android/app/build/outputs/apk/qa/app-qa.apk"
[ -s "$apk" ] || fail "no APK at $apk"
echo "build-qa: $apk (checked: see app/plugins/withQaBuildType.js)"

# Security's C1 for the progress-photo camera (P10 PR B), on the resolved release classpath: the
# module pulls in nothing from ML Kit, Play services or Firebase, and nothing anywhere brings a
# CameraX video, extensions, ML Kit vision or view artifact (scripts/camera-deps-check.js).
echo "build-qa: camera dependency check (releaseRuntimeClasspath)"
(cd "$app/android" && GRADLE_USER_HOME="$gradle_home" ./gradlew :nokaru-body-camera:dependencies --configuration releaseRuntimeClasspath --no-daemon --no-configuration-cache "${gradle_caps[@]}" -q | node "$app/scripts/camera-deps-check.js")
(cd "$app/android" && GRADLE_USER_HOME="$gradle_home" ./gradlew :app:dependencies --configuration releaseRuntimeClasspath --no-daemon --no-configuration-cache "${gradle_caps[@]}" -q | node "$app/scripts/camera-deps-check.js" --app)

# The scope's peak memory, for the record (cgroup v2; page cache included).
peak_file="/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup)/memory.peak"
[ ! -r "$peak_file" ] || echo "build-qa: peak memory of this build's cgroup: $(( $(cat "$peak_file") / 1048576 )) MiB"

