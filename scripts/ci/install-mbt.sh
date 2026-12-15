#!/usr/bin/env bash
# Install SAP's pinned Linux x64 build tool after npm ci. The npm launcher can
# report success even when its binary download failed.
set -euo pipefail

dir="$(mktemp -d "$RUNNER_TEMP/mbt.XXXXXX")"
archive="$dir/mbt.tar.gz"
sha256=6c35294381ee2a7aa9377990a72bddd2a8adec48553dac8d8942bcd6a486cdba

download() {
  if curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 60 --dump-header "$dir/headers" \
    --header 'Accept: application/octet-stream' "$1" > "$archive"; then
    return 0
  fi
  # Redirect headers can contain signed URLs. Log only the useful diagnostics.
  grep -Ei '^(HTTP/|x-ratelimit-remaining:|retry-after:|x-github-request-id:)' "$dir/headers" >&2 || true
  return 1
}

# The direct URL avoids the anonymous REST quota. The asset API has worked
# when the direct URL returned 504 (#1218). Never retry a digest mismatch.
download 'https://github.com/SAP/cloud-mta-build-tool/releases/download/v1.2.51/cloud-mta-build-tool_1.2.51_Linux_amd64.tar.gz' ||
  download 'https://api.github.com/repos/SAP/cloud-mta-build-tool/releases/assets/713773353'

actual="$(sha256sum "$archive")"
if [[ "${actual%% *}" != "$sha256" ]]; then
  echo 'MBT checksum mismatch' >&2
  exit 1
fi
tar -xzf "$archive" -C "$dir" mbt
"$dir/mbt" --version
ln -s "$dir/mbt" node_modules/.bin/mbt
npx --no-install mbt --version
