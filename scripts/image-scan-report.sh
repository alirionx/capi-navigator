#!/usr/bin/env bash
# NF-21, ADR-0049: reports the image scan without failing the build. Reads Grype's JSON and table
# output (.grype.yaml keeps only vulnerabilities with a fix), writes them to the job summary and
# adds a warning to the run when high or critical ones were found. No failure, so no failure mail.
#
# Usage: scripts/image-scan-report.sh [grype.json] [grype.txt]
set -euo pipefail

json="${1:-grype.json}"
table="${2:-grype.txt}"
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

all="$(jq '.matches | length' "${json}")"
high="$(jq '[.matches[] | select(.vulnerability.severity == "High" or .vulnerability.severity == "Critical")] | length' "${json}")"

{
  echo "## Image scan (Grype)"
  echo
  if [[ "${all}" -eq 0 ]]; then
    echo "No known vulnerability with a fix."
  else
    echo "${all} known vulnerabilities with a fix, ${high} of them high or critical."
    echo "See docs/maintenance.md, \"Image scan\"."
    echo
    echo '```'
    cat "${table}"
    echo '```'
  fi
} >>"${summary}"

if [[ "${high}" -gt 0 ]]; then
  echo "::warning title=Image scan::${high} high or critical vulnerabilities with a fix in the image (see the job summary)"
fi
