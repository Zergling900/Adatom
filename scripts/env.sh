# Load from bash or zsh, or use scripts/dev to run one command.
if [ -n "${BASH_VERSION:-}" ]; then
  _source="${BASH_SOURCE[0]}"
elif [ -n "${ZSH_VERSION:-}" ]; then
  _source="${(%):-%x}"
else
  echo 'Use Bash or Zsh' >&2
  return 1
fi
_root="$(cd "$(dirname "$_source")/.." && pwd -P)"
export CARGO_HOME="$_root/.tools/cargo"
export RUSTUP_HOME="$_root/.tools/rustup"
export npm_config_cache="$_root/.tools/npm-cache"
export PATH="$_root/.tools/node/bin:$CARGO_HOME/bin:$PATH"
unset _root _source
