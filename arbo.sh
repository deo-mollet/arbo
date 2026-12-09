#!/bin/sh
# Lance Arbo sur macOS et Linux : sh arbo.sh
# Si Node.js 22+ manque, installe d'abord la version LTS officielle dans /usr/local (mot de passe administrateur demandé).
set -e
DIR=$(cd "$(dirname "$0")" && pwd)

ok() { command -v node >/dev/null 2>&1 && node -e 'process.exit(+(process.versions.node.split(".")[0] < 22))'; }
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1"
  elif command -v wget >/dev/null 2>&1; then wget -qO- "$1"
  else echo "Il faut curl ou wget pour installer Node.js (ou installe-le depuis https://nodejs.org)." >&2; exit 1
  fi
}

if ! ok; then
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "Installe Node.js depuis https://nodejs.org puis relance."; exit 1 ;; esac
  case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; arm64 | aarch64) arch=arm64 ;; *) echo "Installe Node.js depuis https://nodejs.org puis relance."; exit 1 ;; esac
  # Column 10 of index.tab is the LTS codename ("-" for current releases); the newest LTS comes first.
  v=$(fetch https://nodejs.org/dist/index.tab | awk -F'\t' 'NR > 1 && $10 != "-" && !v { v = $1 } END { print v }')
  pkg="node-$v-$os-$arch"
  echo "Node.js 22 ou plus récent est introuvable : installation de Node.js $v dans /usr/local…"
  SUDO=sudo; [ "$(id -u)" = 0 ] && SUDO=
  $SUDO mkdir -p /usr/local
  if [ "$os" = linux ]; then # recent Node.js needs libatomic, missing from minimal distributions
    if command -v apt-get >/dev/null 2>&1; then $SUDO apt-get install -y -qq libatomic1 >/dev/null 2>&1 || true
    elif command -v dnf >/dev/null 2>&1; then $SUDO dnf install -y -q libatomic >/dev/null 2>&1 || true
    fi
  fi
  fetch "https://nodejs.org/dist/$v/$pkg.tar.gz" | $SUDO tar -xzf - -C /usr/local --strip-components=1 "$pkg/bin" "$pkg/include" "$pkg/lib" "$pkg/share"
  PATH="/usr/local/bin:$PATH"
  ok || { echo "L'installation de Node.js a échoué. Installe-le depuis https://nodejs.org puis relance."; exit 1; }
  echo "✓ Node.js $v installé."
fi

exec node "$DIR/arbo.js" "$@"
