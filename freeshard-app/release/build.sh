#!/usr/bin/env bash
# Builds the FreeShard app package of Files (moved here from Shardwright/factory-sandbox #424, factory #531).
# Same logic locally (podman, no push) and in .github/workflows/files-release.yml (there docker/build-push-action builds
# and pushes; this script only provides the build context and the package). The image is built from the tag commit of
# this repository as it is: no patch step.
#
#   build.sh version files-vX.Y.Z      checks the tag (files-vX.Y.Z, SemVer without pre-release), prints X.Y.Z
#   build.sh context DIR               the commit (GITHUB_SHA under GitHub Actions, else HEAD) without .github/ and
#                                      freeshard-app/ into DIR (new), plus NOTICE and a Dockerfile line that copies
#                                      LICENSE and NOTICE into the image
#   build.sh image DIR                 local only: podman build without push, prints the image id
#   build.sh package DIR X.Y.Z IMAGE OUT.zip
#                                      app package: IMAGE must be <REGISTRY>@sha256:<64 hex>; writes OUT.zip + .sha256
#
# REGISTRY (default ghcr.io/freeshardbase/files): under GitHub Actions only that one, locally also localhost/<name>.
# Anything else stops before every command.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
die(){ echo "build.sh: $*" >&2; exit 2; }

OFFICIAL=ghcr.io/freeshardbase/files
REGISTRY=${REGISTRY:-$OFFICIAL}
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  [[ $REGISTRY == "$OFFICIAL" ]] || die "REGISTRY $REGISTRY not allowed under GitHub Actions: only $OFFICIAL"
else
  [[ $REGISTRY == "$OFFICIAL" || $REGISTRY =~ ^localhost/[a-z0-9]+([._-][a-z0-9]+)*$ ]] \
    || die "REGISTRY $REGISTRY not allowed: only $OFFICIAL or localhost/<name>"
fi

ROOT=$(git -C "$HERE" rev-parse --show-toplevel) || die "$HERE is not inside a git repository"

commit(){
  local ref
  if [[ ${GITHUB_ACTIONS:-} == true ]]; then
    [[ ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ ]] || die "GITHUB_SHA is not a full SHA under GitHub Actions: ${GITHUB_SHA:-empty}"
    ref=$GITHUB_SHA
  else
    ref=${GITHUB_SHA:-HEAD}
  fi
  git -C "$ROOT" rev-parse -q --verify "$ref^{commit}" || die "commit $ref missing in $ROOT"
}

cmd_version(){
  [[ $# -eq 1 ]] || die "usage: build.sh version files-vX.Y.Z"
  [[ $1 =~ ^files-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die "not a release tag files-vX.Y.Z: $1"
  echo "${1#files-v}"
}

cmd_context(){
  [[ $# -eq 1 ]] || die "usage: build.sh context DIR"
  local ctx=$1 sha
  [[ ! -e $ctx ]] || die "$ctx exists already"
  sha=$(commit)
  mkdir -p "$ctx.part"
  git -C "$ROOT" archive "$sha" -- . ':(exclude).github' ':(exclude)freeshard-app' | tar -x -C "$ctx.part" \
    || { rm -rf "$ctx.part"; die "git archive of $sha failed"; }
  [[ -f $ctx.part/LICENSE && -f $ctx.part/Dockerfile ]] || { rm -rf "$ctx.part"; die "LICENSE or Dockerfile missing in $sha"; }
  {
    echo "FreeShard Files, built by .github/workflows/files-release.yml of the repository below."
    echo "License: see LICENSE (FSL-1.1-ALv2)."
    echo
    echo "Repository: https://github.com/FreeshardBase/files"
    echo "Commit: $sha"
  } > "$ctx.part/NOTICE"
  printf '\n# freeshard-app/release/build.sh: license and notice in the image\nCOPY LICENSE NOTICE /usr/share/doc/files/\n' \
    >> "$ctx.part/Dockerfile"
  mv "$ctx.part" "$ctx"
}

cmd_image(){
  [[ $# -eq 1 ]] || die "usage: build.sh image DIR"
  [[ ${GITHUB_ACTIONS:-} != true ]] || die "image is local only"
  [[ -f $1/NOTICE && -f $1/Dockerfile ]] || die "$1 is not a context of build.sh context"
  podman build -q -t "localhost/files-release:dev" "$1" >/dev/null
  podman image inspect --format '{{.Id}}' localhost/files-release:dev
}

cmd_package(){
  [[ $# -eq 4 ]] || die "usage: build.sh package DIR X.Y.Z IMAGE OUT.zip"
  local ctx=$1 ver=$2 image=$3 out=$4
  [[ $ver =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die "not a version X.Y.Z: $ver"
  [[ $image == "$REGISTRY@sha256:"* && ${image#"$REGISTRY@sha256:"} =~ ^[0-9a-f]{64}$ ]] \
    || die "image must be $REGISTRY@sha256:<64 hex>: $image"
  [[ -f $ctx/LICENSE && -f $ctx/NOTICE ]] || die "LICENSE/NOTICE missing in $ctx"
  [[ ! -e $out ]] || die "$out exists already"
  local tmp; tmp=$(mktemp "$out.XXXXXX")
  python3 - "$HERE/../package" "$ctx" "$ver" "$image" "$tmp" <<'PY' || { rm -f "$tmp"; die "package not built"; }
import json, sys, zipfile, pathlib
pkg, ctx, ver, image, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
meta = json.loads((pkg / "app_meta.json").read_text())
if meta.get("app_version") != "__VERSION__":
    sys.exit("build.sh: app_version in the package must be __VERSION__")
meta["app_version"] = ver
tpl = (pkg / "docker-compose.yml.template").read_text()
if tpl.count("__FILES_IMAGE__") != 1:
    sys.exit("build.sh: placeholder __FILES_IMAGE__ must appear exactly once in the template")
entries = [
    ("app_meta.json", json.dumps(meta, indent=2, ensure_ascii=False) + "\n"),
    ("docker-compose.yml.template", tpl.replace("__FILES_IMAGE__", image)),
    ("icon.svg", (pkg / "icon.svg").read_text()),
    ("LICENSE", (ctx / "LICENSE").read_text()),
    ("NOTICE", (ctx / "NOTICE").read_text()),
]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for name, data in entries:
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, data)
PY
  mv "$tmp" "$out"
  (cd "$(dirname "$out")" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
  cat "$out.sha256"
}

[[ $# -ge 1 ]] || die "usage: build.sh version|context|image|package …"
c=$1; shift
case $c in
  version) cmd_version "$@" ;;
  context) cmd_context "$@" ;;
  image) cmd_image "$@" ;;
  package) cmd_package "$@" ;;
  *) die "unknown: $c" ;;
esac
