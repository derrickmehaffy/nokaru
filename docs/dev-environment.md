# Dev environment: building and watching the app live

Checked 2026-11-28 on this machine:
- Ubuntu 26.04 x86_64, 32 cores, 125 GB RAM, 1.7 TB free.
- KVM is available and the user is in the `kvm` group, so the emulator runs
  hardware-accelerated.
- Node 24.18 via nvm, with npm, yarn and pnpm. `git` and `gh` are installed.
- JDK 21 and 25 are installed. **JDK 17 is not.**
- No Android SDK, adb, emulator or scrcpy.

## Install checklist (the developer runs these once)

1. **Android Studio** (snap). Then open it once and run the setup wizard
   (**Standard**), which downloads the SDK to `~/Android/Sdk`:
   `sudo snap install android-studio --classic`
2. **adb USB rules and screen mirroring** (scrcpy is optional, since Studio's
   Device Mirroring works too):
   `sudo apt install android-sdk-platform-tools-common scrcpy`
3. **JDK 17, only if needed.** Builds try the installed JDK 21 first. If
   Gradle complains: `sudo apt install openjdk-17-jdk`
4. **Phone, once:**
   - Settings → About phone → Software information → tap *Build number* 7
     times.
   - Developer options → **Wireless debugging** on → "Pair device with
     pairing code". Tell Claude the IP:port and code, or run
     `adb pair <ip:port>` yourself.
5. **GitHub:**
   - create an empty repo for the monorepo (public or private; this decides
     the update check, see spec §18a);
   - make sure `gh auth status` is logged in, so Claude can push and set
     Actions secrets after you say so.
6. **Later, for phase 1:** the Strapi Cloud project (top tier), and an
   Anthropic API key set as a Strapi Cloud env var. Email provider
   credentials (Resend, SendGrid or SMTP) for verification and reset emails.

Then, with the OK for the downloads:
- the extra SDK packages: `platforms;android-36` and `build-tools`;
- an x86_64 emulator image and a foldable AVD;
- `JAVA_HOME` / `ANDROID_HOME` lines in `~/.bashrc`;
- `adb connect`;
- monorepo scaffolding, the first dev build on the phone, and a smoke test.

## What we need

| Piece | Why | How | Size |
|---|---|---|---|
| **JDK for terminal builds** | Android Studio bundles its own runtime (JBR 21) for the IDE. `npx expo run:android` uses `JAVA_HOME`. React Native 0.88 and Expo docs *recommend* JDK 17 ("you may encounter problems using higher JDK versions"). | **Try the installed JDK 21 first**; if Gradle complains, `sudo apt install openjdk-17-jdk` and repoint `JAVA_HOME` | 0 / ~300 MB |
| **Android Studio** (snap, chosen 2026-11-28) | Google's IDE: SDK manager, emulator + Fold profiles, device mirroring, Logcat. Used as a control panel; code is edited elsewhere. There's no official apt repo; the snap is published by Snapcrafters (Google ships a tarball). | `sudo snap install android-studio --classic`, then run the setup wizard once (Standard) | ~1.7 GB + SDK |
| **SDK packages** | Compile and install the app | `sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" "emulator"` (Gradle pulls the NDK and CMake versions React Native asks for on first build) | ~3–5 GB with NDK |
| **Emulator system image** | A virtual foldable for when the phone isn't handy, and for testing both postures | `sdkmanager "system-images;android-36;google_apis_playstore;x86_64"`, then an AVD from the *Pixel Fold* or *7.6" Fold-in* hardware profile | ~2 GB |
| **scrcpy** | Mirrors the **real Fold's screen into a desktop window** (and lets you drive it with mouse and keyboard) over USB or Wi-Fi | `sudo apt install scrcpy` | small |
| udev rules for adb | Lets adb see the phone over USB without root | `sudo apt install android-sdk-platform-tools-common` | small |
| Shell env | `JAVA_HOME` (17), `ANDROID_HOME=~/Android/Sdk`, PATH for `platform-tools` and `emulator` | lines added to `~/.bashrc` | — |

Not needed: Android Studio (optional, only if you want its layout inspector),
Watchman (only required up to Expo SDK 55), or an Expo/EAS account (builds
run locally).

## Seeing the app live while it's built

1. **On the Fold, with live reload (the main loop).**
   - One-time setup: install a **development build** of the app with
     `npx expo run:android --device`.
   - After that, Metro serves the JavaScript over Wi-Fi from this machine
     (10.0.0.100). Every save shows up on the phone in about a second (Fast
     Refresh), keeping the screen state.
   - Rebuilding the APK is only needed when a native dependency changes,
     which is rare after phase 0.
   - Phone setup, once: Settings → About phone → tap *Build number* 7× →
     Developer options → turn on **Wireless debugging**. Then run `adb pair`
     with the code it shows, and `adb connect`. No cable needed after that.
2. **The Fold's screen in a window on your desktop:** `scrcpy`.
   - Watch both halves of the inner screen next to the code and click
     through it with the mouse.
   - It can also record (`scrcpy --record demo.mp4`) to share progress.
3. **An emulator Fold** for when the phone is away, and for quick checks of
   the cover screen vs the inner screen (fold/unfold from the emulator
   toolbar).
4. **Claude can see it too.**
   - `adb exec-out screencap -p` grabs screenshots from the phone or
     emulator.
   - `adb shell input` taps through flows.
   - So during the build I can check my own UI work against the mockups and
     send you screenshots as screens land.
5. **Server side:**
   - the Strapi admin at `http://localhost:1337/admin`. It never opens a browser by itself, and a
     local admin is seeded with `SEED_DEV_ADMIN=true` (see `server/README.md`). Before server PR
     #91, Strapi opened the admin register page in a browser on every start in development while no
     admin existed: `strapi develop`, and also `strapi start` with `NODE_ENV=development`, because
     Strapi checks the environment, not the command. #91's `admin.autoOpen: false` covers both;
   - the API on the LAN at `http://10.0.0.100:1337` for the phone;
   - the MCP Inspector for the Claude tools in phase 5.

## The Fold 8 emulator (created 2026-11-28)

The AVD is **`Galaxy_Z_Fold_8`** ("Galaxy Z Fold 8 (Nokaru)"). It's built from
the `pixel_10_pro_fold` profile with the system image `android-37.0
google_apis_playstore x86_64`, overridden to the measured Fold 8 geometry:
- **inner screen** 2256×2504 @ 480 dpi, which is **752×835 dp**;
- a vertical hinge at x=1128;
- **folded cover region** 1080×2504, which is **360×835 dp**. The real cover
  is 360×840; the emulator draws the cover as a slice of the inner panel, so
  it's capped at the panel height;
- 4 GB RAM, 4 cores, host GPU, an 8 GB data partition, no device frame.

Usage:
- Start: `emulator -avd Galaxy_Z_Fold_8`.
- Fold or unfold: `adb -s emulator-5554 emu fold` / `emu unfold`, or the
  emulator toolbar. Tabletop posture is the device state `HALF_OPENED`.
- The original config is backed up as `config.ini.orig` in
  `~/.android/avd/Galaxy_Z_Fold_8.avd/`.

**Navigation:** the phone uses **3-button navigation** (`navigation_mode` 0),
so the emulator does too. Set it once with
`adb -s emulator-5554 shell cmd overlay enable-exclusive --category
com.android.internal.systemui.navbar.threebutton`; it persists across reboots
unless the AVD is wiped. The emulator window's own toolbar back/home/recents
buttons don't work with this frameless foldable profile. Use the on-screen
buttons, or `adb shell input keyevent KEYCODE_BACK` / `KEYCODE_HOME` /
`KEYCODE_APP_SWITCH`.

**adb gotchas:**
- The phone connects over *wireless TLS*, and `adb -e` matches it too, so
  always target by serial: `-s emulator-5554` for the emulator, or the
  phone's `adb-…_adb-tls-connect._tcp` serial.
- Both the emulator and the phone have more than one display, so
  `screencap` needs `-d <displayId>` (list them with
  `dumpsys SurfaceFlinger --display-id`).

## Release builds and updates

GitHub Actions builds and signs the release APK on every `v*` tag and
attaches it to a GitHub Release. The installed app sees the new release and
offers a one-tap update (spec §18a). Local `npx expo run:android --variant
release` still works for quick tests.
