#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
EXTENSION_DIR="${REPO_DIR}/shinkansen"
OUTPUT_DIR="${REPO_DIR}/dist"

if [[ ! -f "${EXTENSION_DIR}/manifest.json" ]]; then
  echo "Missing extension manifest: ${EXTENSION_DIR}/manifest.json" >&2
  exit 1
fi

VERSION="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).version" "${EXTENSION_DIR}/manifest.json")"
ARCHIVE_NAME="LHFY-v${VERSION}.zip"
ARCHIVE_PATH="${OUTPUT_DIR}/${ARCHIVE_NAME}"
CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"
STAGING_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

mkdir -p "${OUTPUT_DIR}" "${STAGING_DIR}/LHFY"
cp -R "${EXTENSION_DIR}/." "${STAGING_DIR}/LHFY/"
find "${STAGING_DIR}/LHFY" -name '.DS_Store' -delete

rm -f "${ARCHIVE_PATH}" "${CHECKSUM_PATH}"
(
  cd "${STAGING_DIR}"
  zip -q -r "${ARCHIVE_PATH}" LHFY
)

if ! unzip -Z1 "${ARCHIVE_PATH}" | awk '$0 == "LHFY/manifest.json" { found = 1 } END { exit !found }'; then
  echo "Packaged archive does not contain LHFY/manifest.json" >&2
  exit 1
fi

if unzip -Z1 "${ARCHIVE_PATH}" | awk '
  /(^|\/)(\.git|node_modules|test|test-results)(\/|$)/ ||
  /(^|\/)(\.env([^\/]*)?|[^\/]*\.(pem|key|crx))$/ {
    print "Forbidden release entry: " $0 > "/dev/stderr"
    found = 1
  }
  END { exit found }
'; then
  :
else
  echo "Packaged archive contains a forbidden development or secret file" >&2
  exit 1
fi
unzip -tq "${ARCHIVE_PATH}" >/dev/null

(
  cd "${OUTPUT_DIR}"
  shasum -a 256 "${ARCHIVE_NAME}" > "${ARCHIVE_NAME}.sha256"
)

echo "Created ${ARCHIVE_PATH}"
echo "Created ${CHECKSUM_PATH}"
