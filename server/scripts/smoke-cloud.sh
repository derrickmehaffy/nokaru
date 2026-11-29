#!/usr/bin/env bash
# Smoke test for a deployed Nokaru server (Strapi Cloud or a local production-mode run).
#
#   server/scripts/smoke-cloud.sh <base-url> [--with-account] [--package <id>]
#
#   <base-url>        the server's public URL, e.g. https://example.strapiapp.com (no trailing path)
#   --with-account    also check sign-up with a throwaway @example.test address. This CREATES a
#                     Pending end user on that server (delete it afterwards in the admin). Off by
#                     default: without it the script creates nothing.
#   --package <id>    the Android package expected in assetlinks.json (default: app.nokaru)
#
# Read-only by default. It never calls the meal estimator, never sends a valid token, and never
# prints a token or cookie value. Needs curl and jq. Exit code: 0 when no check FAILs.
set -euo pipefail

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

BASE=""
WITH_ACCOUNT=0
PACKAGE="app.nokaru"
while [ $# -gt 0 ]; do
  case "$1" in
    --with-account) WITH_ACCOUNT=1 ;;
    --package) PACKAGE="${2:?--package needs a value}"; shift ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) [ -z "$BASE" ] && BASE="$1" || { echo "one base URL only" >&2; usage; } ;;
  esac
  shift
done
[ -n "$BASE" ] || usage
BASE="${BASE%/}"
command -v curl >/dev/null || { echo "curl is required" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

FAILS=0
WARNS=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
warn() { printf 'WARN  %s\n' "$1"; WARNS=$((WARNS + 1)); }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# req METHOD PATH [curl args...]: body → $TMP/body, headers → $TMP/headers, prints the status.
# Header values that could carry credentials are redacted before anything is stored.
req() {
  local method="$1" path="$2"; shift 2
  local status verb
  # HEAD must be curl's --head: `-X HEAD` waits for a body that never comes
  if [ "$method" = HEAD ]; then verb=(--head); else verb=(-X "$method"); fi
  : >"$TMP/body"
  status="$(curl -sS --max-time 20 "${verb[@]}" -o "$TMP/body" -D "$TMP/headers.raw" \
    -w '%{http_code}' "$@" "$BASE$path" 2>"$TMP/curl.err")" || status="${status:-000}"
  [ -n "$status" ] || status=000
  sed -E 's/^(set-auth-token|set-cookie|authorization):.*$/\1: <redacted>/I' "$TMP/headers.raw" >"$TMP/headers" 2>/dev/null || : >"$TMP/headers"
  rm -f "$TMP/headers.raw"
  echo "$status"
}
# An absent header is an empty value, not an error: under `set -euo pipefail` a grep that matches
# nothing used to end the whole script silently at the first absent header (the CORS check, once
# the server stopped reflecting foreign origins). Keep the `|| true`.
header() { { grep -i "^$1:" "$TMP/headers" || true; } | tail -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }
# Better Auth rate-limits sign-in and sign-up per address (on in production): a 429 means "run
# again in a minute", not a broken server.
limited() { warn "$1 → 429 (rate limited: Better Auth's limit is working; re-run in a minute to check this)"; }
has_header() { grep -qi "^$1:" "$TMP/headers"; }

echo "Nokaru smoke test: $BASE"
case "$BASE" in
  https://*) pass "base URL is https" ;;
  http://localhost*|http://127.0.0.1*|http://10.0.2.2*) warn "base URL is plain http (fine for a local run only)" ;;
  *) fail "base URL must be https (got $BASE)" ;;
esac

# 1. Health: exactly the contract's fields, no version in headers.
s="$(req GET /api/health)"
if [ "$s" = 200 ]; then
  keys="$(jq -r 'keys | join(",")' "$TMP/body" 2>/dev/null || echo invalid)"
  if [ "$keys" = "commit,ok,serverTime,strapiVersion" ] && [ "$(jq -r .ok "$TMP/body")" = true ]; then
    commit="$(jq -r .commit "$TMP/body")"
    if [[ "$commit" =~ ^([0-9a-f]{7}|unknown)$ ]]; then
      pass "GET /api/health → 200 {ok, strapiVersion, serverTime, commit} only (commit $commit)"
      [ "$commit" = unknown ] && warn "the build couldn't tell its commit (no git and no commit variable at build time)"
    else
      fail "GET /api/health commit is '$commit', expected a 7-character SHA or unknown"
    fi
  elif [ "$keys" = "ok,serverTime,strapiVersion" ] && [ "$(jq -r .ok "$TMP/body")" = true ]; then
    pass "GET /api/health → 200 {ok, strapiVersion, serverTime} (a build from before the commit field)"
  else
    fail "GET /api/health body keys are [$keys], expected commit,ok,serverTime,strapiVersion"
  fi
  if grep -qiE '^(server|x-powered-by):.*[0-9]+\.[0-9]+' "$TMP/headers"; then
    fail "GET /api/health sends a version in Server/X-Powered-By: $(grep -iE '^(server|x-powered-by):' "$TMP/headers" | tr -d '\r' | tr '\n' ' ')"
  else
    pass "no version numbers in Server/X-Powered-By headers"
  fi
else
  fail "GET /api/health → $s (expected 200): $(head -c 200 "$TMP/curl.err" 2>/dev/null)"
fi

# 2. App Links statement.
s="$(req GET /.well-known/assetlinks.json)"
if [ "$s" = 200 ]; then
  ct="$(header content-type)"
  case "$ct" in application/json*) pass "assetlinks.json is application/json" ;; *) fail "assetlinks.json content-type is '$ct'" ;; esac
  pkg="$(jq -r '.[0].target.package_name // empty' "$TMP/body" 2>/dev/null || true)"
  [ "$pkg" = "$PACKAGE" ] && pass "assetlinks package_name is $PACKAGE" || fail "assetlinks package_name is '$pkg', expected $PACKAGE"
  n="$(jq -r '.[0].target.sha256_cert_fingerprints | length' "$TMP/body" 2>/dev/null || echo 0)"
  if [ "$n" -gt 0 ]; then
    if jq -e '.[0].target.sha256_cert_fingerprints | all(test("^([0-9A-F]{2}:){31}[0-9A-F]{2}$"))' "$TMP/body" >/dev/null 2>&1; then
      pass "assetlinks lists $n SHA-256 fingerprint(s), all well-formed"
    else
      fail "assetlinks has a fingerprint that isn't AA:BB:…(32 bytes, upper-case hex)"
    fi
  else
    warn "assetlinks lists no certificate fingerprint: emailed links will open the browser, not the app (set ANDROID_CERT_SHA256)"
  fi
else
  fail "GET /.well-known/assetlinks.json → $s (expected 200)"
fi
s="$(req HEAD /.well-known/assetlinks.json)"
[ "$s" = 200 ] && pass "HEAD /.well-known/assetlinks.json → 200" || fail "HEAD /.well-known/assetlinks.json → $s (expected 200)"

# 3. Recipes are public read, cacheable, with selected fields.
s="$(req GET '/api/recipes?pagination%5BpageSize%5D=1&fields%5B0%5D=title')"
if [ "$s" = 200 ]; then
  cc="$(header cache-control)"
  case "$cc" in *public*) pass "GET /api/recipes without a token → 200, Cache-Control: $cc" ;; *) fail "GET /api/recipes Cache-Control is '$cc' (expected public)" ;; esac
  count="$(jq -r '.data | length' "$TMP/body" 2>/dev/null || echo 0)"
  [ "$count" -ge 1 ] && pass "recipes are seeded (got $count with pageSize=1)" || fail "GET /api/recipes returned no recipes (seed missing?)"
  if jq -e '.data[0] | has("createdBy") or has("updatedBy")' "$TMP/body" >/dev/null 2>&1; then
    fail "a public recipe carries createdBy/updatedBy"
  fi
else
  fail "GET /api/recipes without a token → $s (expected 200: recipes are public read)"
fi
s="$(req POST /api/recipes -H 'content-type: application/json' --data '{"data":{"title":"smoke"}}')"
[ "$s" = 403 ] && pass "POST /api/recipes without a token → 403" || fail "POST /api/recipes without a token → $s (expected 403)"

# 4. Per-user data and /api/me need a token. The POST is refused before any work (no estimate).
for t in meal-entries weight-entries saved-meals day-offs; do
  s="$(req GET "/api/$t")"
  [ "$s" = 403 ] && pass "GET /api/$t without a token → 403" || fail "GET /api/$t without a token → $s (expected 403)"
done
s="$(req POST /api/meal-entries -H 'content-type: application/json' --data '{"data":{}}')"
[ "$s" = 403 ] && pass "POST /api/meal-entries without a token → 403 (refused before any estimate)" || fail "POST /api/meal-entries without a token → $s (expected 403)"
s="$(req GET /api/me)"
[ "$s" = 403 ] && pass "GET /api/me without a token → 403" || fail "GET /api/me without a token → $s (expected 403)"
s="$(req GET /api/meal-entries -H 'Authorization: Bearer smoke-not-a-real-token')"
[ "$s" = 401 ] && pass "GET /api/meal-entries with an invalid token → 401" || fail "GET /api/meal-entries with an invalid token → $s (expected 401)"

# 5. Auth: signed-out session, no account enumeration on sign-in, no token for bad credentials.
s="$(req GET /api/auth/get-session)"
[ "$s" = 200 ] && [ "$(tr -d '[:space:]' <"$TMP/body")" = null ] && pass "GET /api/auth/get-session signed out → 200 null" || fail "GET /api/auth/get-session signed out → $s $(head -c 80 "$TMP/body")"
NOBODY="smoke-nobody-$(date +%s)-$RANDOM@example.test"
s="$(req POST /api/auth/sign-in/email -H 'content-type: application/json' --data "{\"email\":\"$NOBODY\",\"password\":\"not-the-password-123\"}")"
if [ "$s" = 401 ] && ! has_header set-auth-token; then
  pass "sign-in with an unknown address → 401, no token"
elif [ "$s" = 429 ]; then
  limited "sign-in with an unknown address"
else
  fail "sign-in with an unknown address → $s (expected 401 and no set-auth-token)"
fi

# 6. Origins: a browser on a foreign origin must not use the auth routes or read API responses
#    with credentials. The app sends no Origin header (Bearer only), so this never affects it.
s="$(req POST /api/auth/sign-in/email -H 'content-type: application/json' -H 'Origin: https://evil.example.test' --data "{\"email\":\"$NOBODY\",\"password\":\"not-the-password-123\"}")"
case "$s" in
  403) pass "sign-in from an untrusted Origin → 403 (TRUSTED_ORIGINS enforced)" ;;
  401) warn "sign-in from an untrusted Origin → 401: Better Auth didn't reject the Origin itself (only the bad credentials). Check TRUSTED_ORIGINS if a web front end is ever added" ;;
  429) limited "sign-in from an untrusted Origin" ;;
  *) fail "sign-in from an untrusted Origin → $s (expected 403)" ;;
esac
has_header set-auth-token && fail "an untrusted-Origin sign-in returned a token"
s="$(req OPTIONS /api/meal-entries -H 'Origin: https://evil.example.test' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization')"
acao="$(header access-control-allow-origin)"
acac="$(header access-control-allow-credentials)"
if [ "$acao" = "https://evil.example.test" ] && [ "$acac" = true ]; then
  warn "CORS reflects any Origin with credentials (ACAO=$acao, ACAC=true). Harmless while the API is Bearer-only and no browser holds a session cookie, but restrict strapi::cors origins before any web front end"
elif [ -n "$acao" ]; then
  pass "CORS preflight from a foreign Origin → ACAO='$acao', credentials='${acac:-unset}'"
else
  pass "CORS preflight from a foreign Origin → no Access-Control-Allow-Origin (status $s)"
fi

# 7. Optional: sign-up answers one constant body (creates a Pending user).
if [ "$WITH_ACCOUNT" = 1 ]; then
  ADDR="qa-smoke+$(date +%s)-$RANDOM@example.test"
  BODY="{\"name\":\"QA Smoke\",\"email\":\"$ADDR\",\"password\":\"smoke-test-password-1\"}"
  s1="$(req POST /api/auth/sign-up/email -H 'content-type: application/json' --data "$BODY")"
  b1="$(cat "$TMP/body")"
  t1=0; has_header set-auth-token && t1=1; has_header set-cookie && t1=1
  s2="$(req POST /api/auth/sign-up/email -H 'content-type: application/json' --data "$BODY")"
  b2="$(cat "$TMP/body")"
  t2=0; has_header set-auth-token && t2=1; has_header set-cookie && t2=1
  if [ "$s1" = 200 ] && [ "$b1" = '{"status":true}' ] && [ "$t1" = 0 ]; then
    pass "sign-up (new address) → 200 {\"status\":true}, no token or cookie"
  elif [ "$s1" = 429 ]; then
    limited "sign-up (new address)"
  else
    fail "sign-up (new address) → $s1 $(printf '%s' "$b1" | head -c 120), token/cookie=$t1"
  fi
  if [ "$s2" = 429 ]; then
    limited "sign-up (same address again)"
  elif [ "$s2" = 200 ] && [ "$b2" = "$b1" ] && [ "$t2" = 0 ]; then
    pass "sign-up (same address again) → byte-identical answer (no account enumeration)"
  else
    fail "sign-up (same address again) → $s2 $(printf '%s' "$b2" | head -c 120), differs from the first answer"
  fi
  echo "NOTE  created a Pending end user $ADDR: delete it in the admin (Content Manager → End users → User)"
else
  echo "SKIP  sign-up checks (pass --with-account to create one throwaway Pending user)"
fi

echo "---"
echo "$FAILS failed, $WARNS warning(s)"
[ "$FAILS" = 0 ]
