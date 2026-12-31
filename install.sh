#!/usr/bin/env sh
set -eu

# Install the public Astrale CLI binary.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
#   wget -qO- https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
#
# Optional environment:
#   ASTRALE_INSTALL_DIR  install directory (default: ~/.astrale/bin)
#   ASTRALE_VERSION      exact release tag/version to install (for example 0.4.0-alpha.7)
#   ASTRALE_CHANNEL      release channel when ASTRALE_VERSION is unset (latest|alpha|beta|rc|canary|stable)
#   ASTRALE_REPO         GitHub repo override (default: astrale-os/cli)
#   ASTRALE_DOWNLOAD_BASE  direct asset base URL override (a mirror, read as is)
#
# A channel is a pointer file on the release-channels branch naming the version to install: the
# executable comes from that version's published cli/v<version> release, which GitHub seals.

BOLD="$(printf '\033[1m')"
DIM="$(printf '\033[2m')"
GREEN="$(printf '\033[0;32m')"
RED="$(printf '\033[0;31m')"
YELLOW="$(printf '\033[0;33m')"
CYAN="$(printf '\033[0;36m')"
NC="$(printf '\033[0m')"

info() { printf '%s\n' "${CYAN}i${NC} $*"; }
success() { printf '%s\n' "${GREEN}ok${NC} $*"; }
warn() { printf '%s\n' "${YELLOW}warn${NC} $*"; }
error() {
  printf '%s\n' "${RED}error${NC} $*" >&2
  exit 1
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

json_string_field() {
  file="$1"
  field="$2"
  sed -n "s/^[[:space:]]*\"$field\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$file" | head -n 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || error "Missing required command: $1"
}

download() {
  url="$1"
  out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$out"
  elif command -v wget >/dev/null 2>&1; then
    wget -q "$url" -O "$out"
  else
    error "Install curl or wget, then rerun the installer."
  fi
}

detect_os() {
  case "$(uname -s)" in
    Darwin) printf 'darwin' ;;
    Linux) printf 'linux' ;;
    *) error "Unsupported OS: $(uname -s). Astrale supports macOS and Linux." ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    arm64 | aarch64) printf 'arm64' ;;
    x86_64 | amd64) printf 'x64' ;;
    *) error "Unsupported CPU architecture: $(uname -m). Astrale supports arm64 and x64." ;;
  esac
}

# Set base (the release the executable is downloaded from) and pointer_channel.
resolve_download_base() {
  pointer_channel=""
  if [ -n "${ASTRALE_DOWNLOAD_BASE:-}" ]; then
    base="${ASTRALE_DOWNLOAD_BASE%/}"
    return
  fi

  repo="${ASTRALE_REPO:-astrale-os/cli}"
  github="${ASTRALE_GITHUB_URL:-https://github.com}"
  github="${github%/}"
  raw="${ASTRALE_GITHUB_RAW_URL:-https://raw.githubusercontent.com}"
  raw="${raw%/}"
  if [ -n "${ASTRALE_VERSION:-}" ]; then
    version="${ASTRALE_VERSION#cli/v}"
    version="${version#v}"
  else
    channel="${ASTRALE_CHANNEL:-latest}"
    download "$raw/$repo/release-channels/$channel/manifest.json" "$tmp/channel.json"
    version="$(json_string_field "$tmp/channel.json" version)"
    pointer_channel="$(json_string_field "$tmp/channel.json" channel)"
    [ -n "$pointer_channel" ] || pointer_channel="$channel"
  fi
  case "$version" in
    '' | *[!A-Za-z0-9.+-]*) error "Invalid Astrale CLI release version: $version" ;;
  esac

  tag="cli/v$version"
  base="$github/$repo/releases/download/$tag"
}

verify_checksum() {
  archive="$1"
  checksums="$2"
  name="$(basename "$archive")"

  if command -v shasum >/dev/null 2>&1; then
    expected="$(grep "  $name\$" "$checksums" | awk '{print $1}' || true)"
    actual="$(shasum -a 256 "$archive" | awk '{print $1}')"
  elif command -v sha256sum >/dev/null 2>&1; then
    expected="$(grep "  $name\$" "$checksums" | awk '{print $1}' || true)"
    actual="$(sha256sum "$archive" | awk '{print $1}')"
  else
    error "Missing shasum or sha256sum; cannot verify download."
  fi

  [ -n "$expected" ] || error "Checksum entry not found for $name"
  [ "$expected" = "$actual" ] || error "Checksum mismatch for $name"
}

release_install_lock() {
  [ "${lock_owned:-0}" -eq 1 ] || return 0
  retained="$(sed -n '1p' "$lock_dir/owner" 2>/dev/null || true)"
  if [ "$retained" = "$lock_owner" ]; then
    rm -rf "$lock_dir"
    lock_owned=0
  else
    warn "Astrale install lock ownership changed at $lock_dir; leaving it untouched."
  fi
}

acquire_install_lock() {
  lock_dir="$install_dir/.astrale-install.lock"
  lock_owner="$$ $$-$(date -u '+%s')"
  lock_owned=0
  attempt=0
  while ! mkdir "$lock_dir" 2>/dev/null; do
    retained="$(sed -n '1p' "$lock_dir/owner" 2>/dev/null || true)"
    owner_pid="${retained%% *}"
    owner_token="${retained#* }"
    case "$owner_pid" in
      '' | *[!0-9]* | 0) error "Invalid Astrale install lock at $lock_dir; refusing to replace an unknown owner." ;;
    esac
    case "$owner_token" in
      '' | *[!A-Za-z0-9-]*) error "Invalid Astrale install lock at $lock_dir; refusing to replace an unknown owner." ;;
    esac
    if kill -0 "$owner_pid" 2>/dev/null || ps -p "$owner_pid" >/dev/null 2>&1; then
      error "Another Astrale install or update is running (pid $owner_pid)."
    fi
    attempt=$((attempt + 1))
    [ "$attempt" -le 3 ] || error "Astrale install lock changed repeatedly; retry the installer."
    stale="$lock_dir.stale-$$-$attempt"
    if mv "$lock_dir" "$stale" 2>/dev/null; then
      rm -rf "$stale"
    fi
  done
  printf '%s\n' "$lock_owner" > "$lock_dir/owner"
  lock_owned=1
}

# git hint: the code of an instance's Domains lives in git repositories. On macOS, /usr/bin/git
# is a stub until the Command Line Tools are installed (running it opens a dialog), so it is
# checked through xcode-select instead of being run.
git_missing() {
  git_path="$(command -v git 2>/dev/null || true)"
  [ -n "$git_path" ] || return 0
  if [ "$os" = darwin ] && [ "$git_path" = /usr/bin/git ] && ! xcode-select -p >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

git_hint() {
  git_missing || return 0
  warn "git is not installed; Astrale uses it for the code of your Domains."
  if [ "$os" = darwin ]; then
    printf '%s\n' "Install it: xcode-select --install   (or: brew install git)"
  else
    printf '%s\n' "Install it: sudo apt-get install -y git   (Fedora: sudo dnf install -y git)"
  fi
}

main() {
  os="$(detect_os)"
  arch="$(detect_arch)"
  install_dir="${ASTRALE_INSTALL_DIR:-$HOME/.astrale/bin}"
  metadata_dir="${ASTRALE_HOME:-$HOME/.astrale}"
  asset="astrale-${os}-${arch}.tar.gz"
  tmp="$(mktemp -d)"
  cleanup() {
    rm -rf "$tmp"
    release_install_lock
  }
  trap cleanup 0

  mkdir -p "$install_dir" "$metadata_dir"
  acquire_install_lock

  need tar
  resolve_download_base

  printf '\n%sAstrale CLI installer%s\n' "$BOLD" "$NC"
  info "platform: ${os}/${arch}"
  info "install dir: $install_dir"
  info "release: $base"

  download "$base/$asset" "$tmp/$asset"
  download "$base/sha256sums.txt" "$tmp/sha256sums.txt"
  download "$base/manifest.json" "$tmp/manifest.json"
  verify_checksum "$tmp/$asset" "$tmp/sha256sums.txt"
  if [ -n "${version:-}" ]; then
    [ "$(json_string_field "$tmp/manifest.json" version)" = "$version" ] ||
      error "The Astrale CLI release $tag describes another version."
  fi

  # Keep the single-binary wire format understood by existing installations.
  schema_version="$(sed -n 's/^[[:space:]]*"schemaVersion"[[:space:]]*:[[:space:]]*\([^,}]*\).*/\1/p' "$tmp/manifest.json" | tr -d '[:space:]')"
  [ -z "$schema_version" ] || error "Unsupported release manifest schemaVersion. Install a current release."
  archive_files="$(tar -tzf "$tmp/$asset")" || error "Could not inspect $asset."
  [ "$archive_files" = "astrale" ] || error "Release archive has an invalid archive closure."
  tar -xzf "$tmp/$asset" -C "$tmp"
  binary_version="$(json_string_field "$tmp/manifest.json" binaryVersion)"
  [ -n "$binary_version" ] || error "Release manifest is missing binaryVersion."
  [ "$("$tmp/astrale" --version)" = "$binary_version" ] || error "astrale version does not match the release manifest."
  bin="$install_dir/astrale"
  rm -f "$bin.next"
  if [ -f "$bin" ]; then cp "$bin" "$bin.previous"; had_bin=1; else rm -f "$bin.previous"; had_bin=0; fi
  install -m 0755 "$tmp/astrale" "$bin.next"

  rollback_binary() {
    if [ "$had_bin" -eq 1 ]; then cp "$bin.previous" "$bin" && chmod 0755 "$bin"; else rm -f "$bin"; fi
  }

  if ! mv "$bin.next" "$bin"; then
    rollback_binary
    error "Could not commit the Astrale executable; the previous installation was restored."
  fi

  # git starts git-remote-astrale for astrale:: remotes (git clone astrale::https://<instance>/...).
  helper="$install_dir/git-remote-astrale"
  if cat > "$helper.next" <<'HELPER'
#!/bin/sh
# Git remote helper for astrale:: URLs, installed with the Astrale CLI.
exec "$(dirname "$0")/astrale" __git-remote-helper "$@"
HELPER
  then
    chmod 0755 "$helper.next" && mv "$helper.next" "$helper" ||
      warn "Could not install $helper; astrale repo clone installs it later."
  else
    rm -f "$helper.next"
    warn "Could not install $helper; astrale repo clone installs it later."
  fi

  installed_version="$("$bin" --version)"
  channel="${ASTRALE_CHANNEL:-latest}"
  repo="${ASTRALE_REPO:-astrale-os/cli}"
  release_version="$(json_string_field "$tmp/manifest.json" version)"
  release_channel="${pointer_channel:-$(json_string_field "$tmp/manifest.json" channel)}"
  [ -n "$release_version" ] || release_version="$installed_version"
  [ -n "$release_channel" ] || release_channel="$channel"
  escaped_channel="$(json_escape "$release_channel")"
  escaped_version="$(json_escape "$release_version")"
  escaped_repo="$(json_escape "$repo")"
  escaped_bin="$(json_escape "$bin")"
  metadata_next="$metadata_dir/install.json.next"
  cat > "$metadata_next" <<EOF
{
  "method": "script",
  "channel": "$escaped_channel",
  "version": "$escaped_version",
  "repo": "$escaped_repo",
  "bin": "$escaped_bin",
  "installedAt": "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
}
EOF

  if ! mv "$metadata_next" "$metadata_dir/install.json"; then
    rollback_binary
    error "Could not commit Astrale install metadata; the previous installation was restored."
  fi
  rm -f "$bin.previous"
  release_install_lock

  success "installed $release_version to $bin"

  case ":$PATH:" in
    *":$install_dir:"*) ;;
    *)
      warn "$install_dir is not on PATH"
      printf '%s\n' "Add this to your shell profile:"
      printf '%s\n' "  export PATH=\"$install_dir:\$PATH\""
      ;;
  esac

  git_hint

  printf '\nNext:\n'
  printf '  astrale auth login\n'
  printf '  astrale repo clone <instance>   # or git clone the astrale:: URL the Studio gives you\n'

  printf '\nLet your agent drive the GUI (optional):\n'
  printf '  npm install -g agent-browser && agent-browser install\n'
  printf '  npx skills add vercel-labs/agent-browser\n'
  printf '  astrale browser                         # sign in once -> reusable session\n'

  printf '\nConfigure Astrale skills for your coding agents:\n'
  if [ -z "${CI:-}" ] &&
    [ -z "${CONTINUOUS_INTEGRATION:-}" ] &&
    ( : </dev/tty >/dev/tty ) 2>/dev/null
  then
    rm -rf "$tmp"
    trap - 0
    # macOS cannot watch /dev/tty for keys (kqueue answers EINVAL): read the terminal by its own name.
    terminal=/dev/$(ps -o tty= -p $$ 2>/dev/null | tr -d ' ') || terminal=/dev/tty
    { [ -c "$terminal" ] && [ -r "$terminal" ]; } || terminal=/dev/tty
    exec "$install_dir/astrale" skills configure --source install <"$terminal" >/dev/tty 2>&1
  fi
  printf '  Skill setup skipped. Run: astrale skills configure\n'
}

main "$@"
