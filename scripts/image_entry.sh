#!/bin/bash
# Run make targets inside the brainy-fly image, on the models the image carries.
# Usage: image_entry.sh <make target>... [VARIABLE=value]... It is the image's entrypoint, so
# `docker run --gpus all brainy-fly trades MARKET_DIR=/market` runs `make trades` in it. The
# models are never remade there, whatever their file dates say: the image has no raw downloads.
set -euo pipefail
trap 'log ERROR "command failed exit=$?"' ERR

log() {
	local level="$1"
	shift
	printf '{"time":"%s","level":"%s","file":"%s","line":%d,"func":"%s","msg":"%s"}\n' \
		"$(date -u '+%Y-%m-%dT%H:%M:%S.%3NZ')" "$level" "${BASH_SOURCE[1]##*/}" \
		"${BASH_LINENO[0]}" "${FUNCNAME[1]:-main}" "$*" >&2
}

main() {
	local file
	local listed
	local baked=0
	local keep=()
	# Its own line, so set -e stops the script when make fails; a for loop's word list would not.
	listed="$(make --no-print-directory -s IN_IMAGE=1 baked)"
	for file in $listed; do
		keep+=(-o "$file")
		baked=$((baked + 1))
	done
	log DEBUG "running make in the image targets=$* baked=$baked"
	exec make --no-print-directory IN_IMAGE=1 "${keep[@]}" "$@"
}

main "$@"
