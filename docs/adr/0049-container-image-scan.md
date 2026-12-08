# ADR-0049: Container image scan with Grype

- Status: accepted
- Date: 2026-12-08
- Requirement: NF-21 (new); refines NF-05

## Context

`pnpm audit --prod` checks only the npm dependencies of the app. The image also contains the
Debian packages of the Node.js base image, Node.js itself and, until now, the npm bundled with it.
A first scan of the 0.24.1 image found 27 high vulnerabilities with a fix and none in the app's
own dependencies:

- 22 in the bundled npm (`tar`, `glob`, `minimatch`), which the backend never runs: it starts no
  processes, and npm is needed only to install pnpm in the build stage.
- 5 in Debian packages (PAM, zlib) whose fixes the official `node:26-bookworm-slim` image had not
  picked up yet.
- About 200 more in Debian packages without a fix (`not-fixed`, `wont-fix`), among them the only
  critical one (glibc).

Vulnerabilities also become known after a release, while the image is already running.

Scanners considered: Trivy and Grype find about the same. Trivy's GitHub Actions were taken over
in March 2026 (CVE-2026-33634): almost all tags of `trivy-action` and `setup-trivy` pointed to code
that stole CI secrets for about twelve hours. A scanner in the pipeline runs with the pipeline's
access, so how it is pulled in matters more than which one it is.

## Decision

- **Harden the runtime image.** The runtime stage runs `apt-get upgrade` and removes npm and npx.
  A rescan finds no vulnerability with a fix left. The image grows by about 20 MB.
- **Grype**, run as a container step (`uses: docker://anchore/grype:<version>@sha256:<digest>`),
  not through a JavaScript action: the image is pinned by digest, a moved tag changes nothing, and
  the container gets the workspace but no token. `pnpm versions:report` (Renovate) still reports
  newer versions.
- **Rules in `.grype.yaml`**, the same everywhere: only vulnerabilities with a fix count
  (`only-fixed`). Accepted findings are `ignore` rules with a reason.
- **Report, do not block.** In CI and the release, `scripts/image-scan-report.sh` writes the
  findings to the job summary and adds a warning to the run when high or critical ones were found;
  the build and the release go on. A red build would send failure mails and could stop an urgent
  release for a finding nobody has time to fix right then. The on-demand scan fails on high or
  critical findings (`--fail-on high`), since someone started it to see them.
- **Three places:**
  - CI: after the image build, on every push and pull request.
  - Release: build, scan, then push. The scan build always builds the runtime stage fresh
    (`no-cache-filters: runtime`), so the build cache never holds back Debian updates; the push
    reuses the scanned layers.
  - On demand: the published `:latest` image (workflow `image-scan.yaml`, started by hand).
    Findings go as SARIF to the repository's Security tab.
- **No weekly schedule for now.** The repository is maintained only occasionally; a scheduled scan
  would send failure mails nobody has time to act on. The workflow stays, without its `schedule`
  trigger; adding it back (one line, noted in the file) switches the weekly scan on.
- Staying on Debian 12: `node:26-trixie-slim` had more high vulnerabilities with a fix at the time
  (18 against 5). A distroless image would have fewer packages but no shell for debugging; not now.

## Consequences

- A release can publish an image with a known high or critical vulnerability that has a fix; the
  warning on the release run shows it, and the release notes should say so.
- Between releases nobody is told when a fix appears for something in a released image; a manual
  run of `image-scan.yaml` shows it, and the answer is usually a patch release, which picks up the
  Debian fix through `apt-get upgrade`. CI and the release still scan every build.
- The build is slightly less reproducible: two builds of the same commit can contain different
  Debian package versions.
- The Grype version is pinned in three workflows and updated together (`docs/maintenance.md`,
  "Image scan").
