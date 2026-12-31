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
#   QA_BUILD_HEAP   Gradle's JVM heap, -Xmx (default 2048m). Digits and m or g only.
#   QA_BUILD_METASPACE  Gradle's JVM class metadata cap, -XX:MaxMetaspaceSize (default 1g; 512m ran
#                   out in compileReleaseKotlin on most builds). Digits and m or g only. Heap and
#                   Metaspace together must stay under QA_BUILD_MEMORY_MAX, leaving room for the
#                   Kotlin compiler's native memory, Metro's 4 workers and the 2 C++ compiles.
#   NOKARU_HEAVY_LOCK  the machine-wide heavy-job lock (default <main checkout>/.scratch/heavy.lock;
#                   every worktree shares the main checkout, so every session shares the lock).
#   TMPDIR          temp files for Gradle, Java, Metro and the native build (default
#                   <main checkout>/.scratch/build-tmp).
#
# Nothing of the build lives in RAM: it refuses a checkout, Gradle user home or TMPDIR under /tmp,
# /dev/shm or any other tmpfs (46 GB of builds in /tmp helped run this machine out of memory once).
#
# One heavy job at a time on this machine (COMMON §5): the build takes the same lock as
# `flock <main checkout>/.scratch/heavy.lock <cmd>`, and waits for it, saying so. Run it under that
# flock yourself and it goes straight on (scripts/lib/machine.sh).
# Gradle's JVM gets QA_BUILD_HEAP and QA_BUILD_METASPACE (2048m and 1g by default), runs at most 4 workers and compiles Kotlin inside its own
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

# Gradle's JVM limits, checked first (they only read the environment): a size is digits and m or g,
# nothing else, so no other JVM flag gets into org.gradle.jvmargs. In MiB for the budget check below.
nokaru_jvm_mib() {
  case "$1" in
    [1-9]*[mM]) [[ "${1%[mM]}" =~ ^[0-9]+$ ]] && echo "${1%[mM]}" ;;
    [1-9]*[gG]) [[ "${1%[gG]}" =~ ^[0-9]+$ ]] && echo $((${1%[gG]} * 1024)) ;;
  esac
}
jvm_heap="${QA_BUILD_HEAP:-2048m}"
jvm_metaspace="${QA_BUILD_METASPACE:-1g}"
heap_mib="$(nokaru_jvm_mib "$jvm_heap")" || true
[ -n "$heap_mib" ] || fail "QA_BUILD_HEAP '$jvm_heap' isn't a size like 2048m or 2g"
metaspace_mib="$(nokaru_jvm_mib "$jvm_metaspace")" || true
[ -n "$metaspace_mib" ] || fail "QA_BUILD_METASPACE '$jvm_metaspace' isn't a size like 1024m or 1g"
# The cap in MiB when it's a plain size (systemd also takes infinity and percentages: no check then)
cap="${QA_BUILD_MEMORY_MAX:-8G}"
cap_num="${cap%[kKmMgGtT]}"
cap_mib=
if [[ "$cap_num" =~ ^[1-9][0-9]*$ ]]; then
  case "$cap" in
    *[kK]) cap_mib=$((cap_num / 1024)) ;;
    *[mM]) cap_mib=$cap_num ;;
    *[gG]) cap_mib=$((cap_num * 1024)) ;;
    *[tT]) cap_mib=$((cap_num * 1024 * 1024)) ;;
    *) cap_mib=$((cap_num / 1024 / 1024)) ;;
  esac
fi
if [ -n "$cap_mib" ] && [ $((heap_mib + metaspace_mib)) -ge "$cap_mib" ]; then
  fail "QA_BUILD_HEAP ($jvm_heap) plus QA_BUILD_METASPACE ($jvm_metaspace) fills the ${cap} cap: nothing is left for Kotlin, Metro and CMake"
fi

# shellcheck source=SCRIPTDIR/../../scripts/lib/machine.sh
. "$app/../scripts/lib/machine.sh"

[ -z "${CI:-}" ] && [ -z "${GITHUB_ACTIONS:-}" ] || fail "qa builds are local only, never in CI"
nokaru_in_ram "$app" && fail "the checkout $app is in memory (/tmp, /dev/shm or a tmpfs): build from a worktree under .claude/worktrees/"
nokaru_in_ram "$gradle_home" && fail "QA_GRADLE_HOME $gradle_home is in memory (/tmp, /dev/shm or a tmpfs)"

# The main checkout (the one every worktree belongs to) holds .scratch/, which is on disk.
main="$(nokaru_main_checkout "$app")" || fail "$app isn't in a git checkout: can't find the main checkout's .scratch/"
scratch="$main/.scratch"
export TMPDIR="${TMPDIR:-$scratch/build-tmp}"
nokaru_in_ram "$TMPDIR" && fail "TMPDIR $TMPDIR is in memory (/tmp, /dev/shm or a tmpfs): unset it, or point it at a folder on disk"
mkdir -p "$TMPDIR"
# Java ignores TMPDIR: give the Gradle client its temp folder here, and the daemon below.
export GRADLE_OPTS="${GRADLE_OPTS:+$GRADLE_OPTS }-Djava.io.tmpdir=$TMPDIR"
# SWC's native cache: a private folder in /tmp unless the caller set one (scripts/lib/machine.sh)
nokaru_swc_cache build-qa || exit 1
[ "$gradle_home" != "$HOME/.gradle" ] || fail "QA_GRADLE_HOME can't be ~/.gradle (the upload key's properties live there)"

# One heavy job at a time, machine-wide: wait for the lock (or go on, when a caller holds it), then
# run this script again under it. The re-run below the memory scope finds its caller holding it.
heavy_lock="$(nokaru_heavy_lock_path "$main" build-qa)" || exit 1
nokaru_heavy_lock "$heavy_lock" build-qa "$BASH" "$here/build-qa.sh" "$@"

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
# Memory: Gradle's JVM at QA_BUILD_HEAP and QA_BUILD_METASPACE (checked at the top),
# at most 4 workers, Kotlin compiled in that JVM, and at most 2 C++ compiles per CMake build
# (qa-native-jobs.gradle). Java's temp files go to TMPDIR, on disk.
gradle_caps=(--max-workers=4 -Pkotlin.compiler.execution.strategy=in-process --init-script "$here/qa-native-jobs.gradle"
  "-Dorg.gradle.jvmargs=-Xmx$jvm_heap -XX:MaxMetaspaceSize=$jvm_metaspace -Djava.io.tmpdir=$TMPDIR")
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

