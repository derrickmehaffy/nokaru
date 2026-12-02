#!/usr/bin/env bash
# Writes a fresh, development-only server/.env for this worktree, from server/.env.example:
#
#   server/scripts/local-env.sh [--port 1337] [--force]
#
# - Every secret (APP_KEYS, the salts, the JWT, encryption and end-users secrets) is newly generated
#   from the OS CSPRNG (openssl rand). Nothing is read or copied from another .env or worktree.
# - Development only: NODE_ENV=development, AI_FAKE=1 with an empty ANTHROPIC_API_KEY, OFF_FAKE=1
#   (fixed barcode test products, foods-barcode.md §5) with no NOKARU_OFF_CONTACT, a SQLite
#   database inside this worktree (server/.tmp/data.db), emails written to files (server/.tmp/emails),
#   HOST=127.0.0.1, and no public URL, trusted origins or Cloud values.
# - The local admin stays blank, as in .env.example: set DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD in the
#   new .env yourself if you want one seeded.
# - Written with mode 600 to server/.env, which must be git-ignored. It refuses to overwrite an
#   existing .env without --force, and never writes through a symlink.
# - It prints only the path it wrote, never a value.
set -euo pipefail

die() { echo "local-env: $*" >&2; exit 1; }

port=1337
force=false
while [ $# -gt 0 ]; do
  case "$1" in
    --port) [ $# -ge 2 ] || die "--port needs a value"; port="$2"; shift 2 ;;
    --port=*) port="${1#--port=}"; shift ;;
    --force) force=true; shift ;;
    -h|--help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done
[[ "$port" =~ ^[0-9]{2,5}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || die "--port must be 1024–65535"

server="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
example="$server/.env.example"
target="$server/.env"
[ -f "$example" ] || die "no .env.example in $server"
[ -L "$target" ] && die "$target is a symlink: refusing to write through it"
[ -e "$target" ] && [ ! -f "$target" ] && die "$target is not a regular file: refusing to replace it"
if [ -e "$target" ] && [ "$force" != true ]; then die "$target exists: refusing to overwrite (pass --force to replace it)"; fi
git -C "$server" check-ignore -q "$target" 2>/dev/null || die "$target is not git-ignored here: refusing to write secrets"
command -v openssl >/dev/null || die "openssl is needed to generate the secrets"

secret() { openssl rand -hex 32; }

# The values this script owns; every other line of .env.example is kept as it is
declare -A set_to=(
  [NODE_ENV]=development
  [HOST]=127.0.0.1
  [PORT]="$port"
  [NOKARU_PUBLIC_URL]=""
  [PUBLIC_URL]=""
  [APP_KEYS]="$(secret),$(secret),$(secret),$(secret)"
  [API_TOKEN_SALT]="$(secret)"
  [ADMIN_JWT_SECRET]="$(secret)"
  [TRANSFER_TOKEN_SALT]="$(secret)"
  [JWT_SECRET]="$(secret)"
  [ENCRYPTION_KEY]="$(secret)"
  [END_USERS_SECRET]="$(secret)$(secret)"
  [TRUSTED_ORIGINS]=""
  [DEV_ADMIN_EMAIL]=""
  [DEV_ADMIN_PASSWORD]=""
  [DATABASE_CLIENT]=sqlite
  [DATABASE_FILENAME]=.tmp/data.db
  [EMAIL_PROVIDER]=file
  [ANTHROPIC_API_KEY]=""
  [AI_FAKE]=1
  [OFF_FAKE]=1
  [ANDROID_CERT_SHA256]=""
)
# Never written, even if a later .env.example adds them uncommented
# A key as dotenv reads it: leading spaces, an optional `export`, spaces around `=` (QA 3 on #405)
KEY_AT='^[[:space:]]*(export[[:space:]]+)?'
drop="${KEY_AT}(CLOUD_[A-Z_]*|DATABASE_(HOST|PORT|NAME|USERNAME|PASSWORD|SSL|URL)|EMAIL_SMTP_[A-Z_]*|RESEND_API_KEY|NOKARU_OFF_CONTACT)[[:space:]]*="

umask 077
tmp="$(mktemp "$server/.env.local-env.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
declare -A written=()
{
  echo "# Written by server/scripts/local-env.sh: development only, this worktree only. Never commit."
  while IFS= read -r line || [ -n "$line" ]; do
    # `# AI_FAKE=1` in the example is a commented-out key this script sets
    key="$(sed -nE 's/^[[:space:]]*#?[[:space:]]*(export[[:space:]]+)?([A-Z][A-Z0-9_]*)[[:space:]]*=.*/\2/p' <<<"$line")"
    if [ -n "$key" ] && [ -n "${set_to[$key]+x}" ]; then
      [ -n "${written[$key]+x}" ] && continue
      echo "$key=${set_to[$key]}"
      written[$key]=1
    elif [[ "$line" =~ $drop ]]; then
      continue
    else
      echo "$line"
    fi
  done <"$example"
  for key in "${!set_to[@]}"; do [ -n "${written[$key]+x}" ] || echo "$key=${set_to[$key]}"; done
} >"$tmp"

# Development only, checked on what was written: no placeholder secret, no remote URL, no key
if grep -qiE "${KEY_AT}[A-Z][A-Z0-9_]*[[:space:]]*=.*tobemodified" "$tmp"; then die "a placeholder secret survived: .env not written"; fi
if grep -qE "${KEY_AT}[A-Z][A-Z0-9_]*[[:space:]]*=.*https?://" "$tmp"; then die "a URL survived: .env not written"; fi
# (No Anthropic-key check: ANTHROPIC_API_KEY is in set_to, so it's always written empty, once.)

chmod 600 "$tmp"
mv -f "$tmp" "$target"
trap - EXIT
echo "$target"
