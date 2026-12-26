#!/bin/bash
# Download everything the meadow is built from, each at a fixed version.
# Usage: fetch.sh <upstream directory>. The flyvis models go to $FLYVIS_ROOT_DIR.
set -euo pipefail
trap 'log ERROR "command failed exit=$?"' ERR

readonly SHIU_URL=https://github.com/philshiu/Drosophila_brain_model
readonly SHIU_COMMIT=91bdd1e7dcf193f3e7ca5a8933497fcef63b7960
readonly FLYBODY_URL=https://github.com/TuragaLab/flybody
readonly FLYBODY_COMMIT=d015e9bfe441bd90ae431bac24c55cb74bdbce26
readonly ANNOTATIONS_COMMIT=a83b2776d60d5764cef36b927f5f9679c16c47a2
readonly ANNOTATIONS_URL="https://raw.githubusercontent.com/flyconnectome/flywire_annotations/${ANNOTATIONS_COMMIT}/supplemental_files/Supplemental_file1_neuron_annotations.tsv"
readonly ANNOTATIONS_SHA256=b214970b55d2fbe0853bba536fdcb9e28730f4eb7ab06f600491df795da683cd
readonly DOWNLOAD_SECONDS=600

log() {
	local level="$1"
	shift
	printf '{"time":"%s","level":"%s","file":"%s","line":%d,"func":"%s","msg":"%s"}\n' \
		"$(date -u '+%Y-%m-%dT%H:%M:%S.%3NZ')" "$level" "${BASH_SOURCE[1]##*/}" \
		"${BASH_LINENO[0]}" "${FUNCNAME[1]:-main}" "$*" >&2
}

usage() {
	printf 'usage: fetch.sh <upstream directory>\n' >&2
	exit 2
}

# Check out one commit of a repository without its history.
clone_at() {
	local url="$1" commit="$2" target="$3"
	local current=""
	if [[ -d "$target/.git" ]]; then
		current="$(git -C "$target" rev-parse HEAD)"
	fi
	if [[ "$current" == "$commit" ]]; then
		log DEBUG "already checked out repository=$url commit=$commit"
		return
	fi
	rm -rf "$target"
	mkdir -p "$target"
	git -C "$target" init -q
	git -C "$target" fetch -q --depth 1 "$url" "$commit"
	git -C "$target" checkout -q FETCH_HEAD
	log INFO "checked out repository=$url commit=$commit"
}

fetch_annotations() {
	local target="$1"
	if [[ -f "$target" ]] && echo "$ANNOTATIONS_SHA256  $target" | sha256sum -c --status; then
		log DEBUG "already downloaded file=$target"
		return
	fi
	curl -sSfL --max-time "$DOWNLOAD_SECONDS" -o "$target.part" "$ANNOTATIONS_URL"
	echo "$ANNOTATIONS_SHA256  $target.part" | sha256sum -c --quiet
	mv "$target.part" "$target"
	log INFO "downloaded file=$target commit=$ANNOTATIONS_COMMIT"
}

main() {
	[[ $# -eq 1 ]] || usage
	[[ -n "${FLYVIS_ROOT_DIR:-}" ]] || {
		log ERROR "FLYVIS_ROOT_DIR is not set"
		exit 2
	}
	local upstream="$1"
	mkdir -p "$upstream" "$FLYVIS_ROOT_DIR"
	readonly LOG_FILE="${LOG_FILE:-$upstream/fetch.log}"
	exec > >(tee -a "$LOG_FILE") 2>&1

	clone_at "$SHIU_URL" "$SHIU_COMMIT" "$upstream/shiu"
	clone_at "$FLYBODY_URL" "$FLYBODY_COMMIT" "$upstream/flybody"
	fetch_annotations "$upstream/annotations.tsv"
	flyvis download-pretrained --skip_large_files
	log INFO "downloaded flyvis pretrained models directory=$FLYVIS_ROOT_DIR"
}

main "$@"
