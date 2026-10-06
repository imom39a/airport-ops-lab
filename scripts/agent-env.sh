#!/bin/bash
# Select installed repository tools; never install a runtime or package manager.
set -euo pipefail
fail() { printf 'agent-env: %s\n' "$*" >&2; exit 1; }
repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd -- "$repo_root"
[[ -r .nvmrc && -r package.json ]] || fail 'Missing .nvmrc or package.json at repository root.'
node_version=$(tr -d '[:space:]' < .nvmrc)
node_version=${node_version#v}
[[ "$node_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '.nvmrc must pin an exact Node version.'
node_path=$(command -v node || true)
if [[ -z "$node_path" || $("$node_path" --version 2>/dev/null || true) != "v$node_version" ]]; then
  node_path="${NVM_DIR:-${HOME:?}/.nvm}/versions/node/v$node_version/bin/node"
fi
[[ -x "$node_path" ]] || fail "Node $node_version is not installed. Install it explicitly with nvm install, then retry."
[[ $("$node_path" --version 2>/dev/null || true) == "v$node_version" ]] || fail "Installed Node does not match .nvmrc ($node_version)."
export PATH="$(dirname -- "$node_path"):$PATH"
# Corepack must only use an already cached version, even for version discovery.
export COREPACK_ENABLE_NETWORK=0 COREPACK_DEFAULT_TO_LATEST=0 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_ENABLE_STRICT=1
manager=$(node -p "require('./package.json').packageManager || ''")
[[ "$manager" =~ ^pnpm@([0-9]+\.[0-9]+\.[0-9]+)(\+sha[0-9]+\..+)?$ ]] || fail 'package.json must pin an exact pnpm packageManager version.'
pnpm_version=${BASH_REMATCH[1]}
if [[ $(pnpm --version 2>/dev/null || true) != "$pnpm_version" ]]; then
  fail "pnpm $pnpm_version is unavailable or mismatched on the selected PATH. Install/cache the package.json packageManager and enable its Corepack pnpm shim explicitly, then retry. No downloads were attempted."
fi
if [[ $# == 0 || ${1:-} == --doctor ]]; then
  [[ $# -le 1 ]] || fail 'Usage: scripts/agent-env.sh [--doctor | command args...]'
  AGENT_ENV_NODE="$node_version" AGENT_ENV_PNPM="$pnpm_version" AGENT_ENV_MANAGER="pnpm" node -e 'console.log(JSON.stringify({node:process.env.AGENT_ENV_NODE,pnpm:process.env.AGENT_ENV_PNPM,packageManagerCommand:process.env.AGENT_ENV_MANAGER,cwd:process.cwd()}))'
  exit 0
fi
exec "$@"
