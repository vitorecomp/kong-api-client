#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <oss-3.9|ee-3.14> [vitest args...]" >&2
  exit 1
fi

TARGET="$1"
shift

case "${TARGET}" in
  oss-3.9 | ee-3.14) ;;
  *)
    echo "Error: unknown target '${TARGET}'. Expected 'oss-3.9' or 'ee-3.14'." >&2
    exit 1
    ;;
esac

RAW_OFFSET="${KONG_TEST_PORT_OFFSET:-0}"
if ! [[ "${RAW_OFFSET}" =~ ^[0-9]+$ ]] || (( 10#${RAW_OFFSET} % 200 != 0 )); then
  echo "Error: KONG_TEST_PORT_OFFSET must be a non-negative multiple of 200 (got '${RAW_OFFSET}')." >&2
  exit 1
fi
OFFSET=$((10#${RAW_OFFSET}))
if (( 18180 + OFFSET > 65535 )); then
  echo "Error: KONG_TEST_PORT_OFFSET=${RAW_OFFSET} exceeds the valid TCP port range." >&2
  exit 1
fi
export KONG_TEST_PORT_OFFSET="${OFFSET}"

if [[ -n "${LIVE_COVERAGE:-}" ]]; then
  COVERAGE_MODE="${LIVE_COVERAGE}"
elif [[ $# -eq 0 ]]; then
  COVERAGE_MODE="strict"
else
  COVERAGE_MODE="report"
fi

if [[ "${COVERAGE_MODE}" != "strict" && "${COVERAGE_MODE}" != "report" ]]; then
  echo "Error: unsupported LIVE_COVERAGE mode '${COVERAGE_MODE}'; expected 'strict' or 'report'." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOG_FILE="${REPO_ROOT}/coverage/live-requests-${TARGET}-${OFFSET}.jsonl"
CONTAINERS_UP=0
SUITE_STARTED=0

cleanup() {
  local exit_code=$?
  if [[ "${exit_code}" -ne 0 && "${SUITE_STARTED}" -eq 1 ]]; then
    local tail_lines="${KONG_LOG_TAIL:-100}"
    echo "=== Kong (${TARGET}) container logs (last ${tail_lines} lines) ===" >&2
    "${SCRIPT_DIR}/kong.sh" logs "${TARGET}" kong --tail "${tail_lines}" >&2 || true
    echo "=== DB-less Kong (${TARGET}) container logs (last ${tail_lines} lines) ===" >&2
    "${SCRIPT_DIR}/kong.sh" logs "${TARGET}" dbless --tail "${tail_lines}" >&2 || true
  fi
  if [[ "${KEEP:-0}" == "1" ]]; then
    echo "KEEP=1 set; leaving ${TARGET} running." >&2
    exit "${exit_code}"
  fi
  if [[ "${CONTAINERS_UP}" -eq 1 ]]; then
    "${SCRIPT_DIR}/kong.sh" down "${TARGET}" || true
  fi
  exit "${exit_code}"
}

trap cleanup EXIT

if [[ "${COVERAGE_MODE}" == "report" ]]; then
  echo "Live coverage mode: report (set LIVE_COVERAGE=strict to fail on missing operations)."
else
  echo "Live coverage mode: strict."
fi

mkdir -p "${REPO_ROOT}/coverage"
: > "${LOG_FILE}"

CONTAINERS_UP=1
"${SCRIPT_DIR}/kong.sh" up "${TARGET}"
SUITE_STARTED=1
eval "$("${SCRIPT_DIR}/kong.sh" env "${TARGET}")"

cd "${REPO_ROOT}"
if [[ $# -eq 0 ]]; then
  KONG_LIVE_TESTS=1 npx vitest run --project live
  KONG_LIVE_TESTS=1 npx vitest run --project live-destructive
else
  KONG_LIVE_TESTS=1 npx vitest run --project live --passWithNoTests "$@"
  KONG_LIVE_TESTS=1 npx vitest run --project live-destructive --passWithNoTests "$@"
fi

LIVE_COVERAGE="${COVERAGE_MODE}" node "${SCRIPT_DIR}/live-coverage.mjs" "${TARGET}" --log "${LOG_FILE}"
