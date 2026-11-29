#!/usr/bin/env bash
# Create the Nokaru Android signing key. The owner runs this ONCE, in his own
# terminal. keytool asks for the passwords itself: this script never takes,
# stores or prints a password.
#
#   scripts/make-keystore.sh
#
# Output: ~/.android-keys/nokaru-release.jks (mode 600, outside the repo), and
# the SHA-256 fingerprint for ANDROID_CERT_SHA256 (server, assetlinks.json).
#
# The same key signs local release builds (via ~/.gradle/gradle.properties, see
# app/plugins/withReleaseSigning.js) and, later, the CI release workflow (via
# GitHub secrets the owner adds himself).
set -euo pipefail

dir="$HOME/.android-keys"
out="$dir/nokaru-release.jks"
alias_name="nokaru"

command -v keytool >/dev/null || { echo "keytool not found: install a JDK (17+) first." >&2; exit 1; }
if [ -e "$out" ]; then
  echo "A keystore already exists at $out. Not overwriting it." >&2
  exit 1
fi

mkdir -p "$dir"
chmod 700 "$dir"

echo "Creating $out"
echo "keytool will ask for a keystore password (use one long, unique password)."
echo

# PKCS12: the key password is the keystore password. keytool prompts for it.
keytool -genkeypair \
  -storetype PKCS12 \
  -keystore "$out" \
  -alias "$alias_name" \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Nokaru, O=Nokaru"

chmod 600 "$out"

echo
echo "keytool will ask for the password once more, to read the fingerprint."
sha256="$(keytool -list -v -keystore "$out" -alias "$alias_name" | sed -n 's/^[[:space:]]*SHA256: //p')"

cat <<EOF

Done. Keystore: $out (alias: $alias_name)

SHA-256 fingerprint (send only this; it goes into ANDROID_CERT_SHA256):
  $sha256

Back up NOW, offline: the .jks file and its password, for example a password
manager attachment and an encrypted USB drive. If either is lost, installed
copies of the app can never be updated. Never commit the file or the password.
EOF
