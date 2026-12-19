# PROJECT research chart convergence: r5d-chat

Source-only, 2026-09-10. This is the PROJECT research service in the physical
`r5d-chat` namespace, **not** platform AWR or the `agentic-web-research` namespace.
No live writes, Helm adoption, provider calls, CI, gateway calls, image build,
chart packaging, push, or deployment were performed by this source task.

## Rendering and tests

From the repository root (Helm 3.17.4, Python 3 with PyYAML 6.0.1):

```sh
helm lint deploy/helm/agentic-web-research
helm lint deploy/helm/agentic-web-research \
  -f deploy/helm/agentic-web-research/values-r5d-chat.yaml
helm template awr deploy/helm/agentic-web-research -n r5d-chat \
  -f deploy/helm/agentic-web-research/values-r5d-chat.yaml
python3 deploy/helm/tests/test_chart.py -v
```

Default chart rendering was compared before/after and is semantically unchanged.
The overlay renders exactly these six resources (all in `r5d-chat` when installed;
templates omit namespace and use the Helm release namespace):

| Kind | Name | Observed physical UID |
| --- | --- | --- |
| Deployment | agentic-web-research | a3800a52-5a96-4459-9a85-5604b949de33 |
| Deployment | agentic-web-research-searxng | c8af65a8-17dc-4b2a-8202-c98559193c62 |
| StatefulSet | agentic-web-research-postgres | d2417af0-b821-4c2b-b4ca-f240c0077286 |
| Service | agentic-web-research | a6a39002-2b89-41d7-9d53-cd1394dba53a |
| Service | agentic-web-research-postgres | 63fdac17-5e75-4f30-a974-63587eacc45b |
| Service | agentic-web-research-searxng | 7be92492-2e38-4817-a9c1-59105ba2b382 |

No Secret, ConfigMap, standalone PVC, ingress, NetworkPolicy, hook, or migration
Job is rendered by the overlay. No chart version or packaged archive is changed;
any later deployment must use this reviewed source, not the old packaged chart.

## Physical comparison and boundaries

Evidence: parent-supplied sanitized `/tmp/chat-helm-current-safe.json` at
14:12 UTC, then read-only SSH to `hetzner` using its physical `kubectl` at
14:21:17 UTC. The latter has the same resource UIDs/specs and fills in the
previously masked numeric `BOOTSTRAP_LLM_MAX_OUTPUT_TOKENS=4096`. Its sanitized
comparison file is `/tmp/awr-r5d-chat-safe.json` (local evidence, not committed).
The database URL was checked for equality to the chart's existing
`$(POSTGRES_PASSWORD)` interpolation form without exposing credentials.

```sh
AWR_PHYSICAL_SNAPSHOT=/tmp/awr-r5d-chat-safe.json AWR_SNAPSHOT_FENCED=1 \
  python3 deploy/helm/tests/test_chart.py -v
```

The test compares **whole specs** of all six resources, not a selected-field
subset. It fills known Kubernetes defaults (controller strategies/history,
retention, pod/probe/port/image pull defaults, ConfigMap mode, claim GVK and
Filesystem mode, empty env strings), ignores claim status/null creation times,
and excludes Service-assigned `clusterIP`/`clusterIPs`. It retains nondefault
and unknown fields, with tests verifying that meaningful drift is detected.
It masks only the exact known database URL interpolation. The original
14:12 snapshot cannot prove its redacted token count or database URL equality
on its own; the separate 14:21 read-only check supplies that evidence.

Meaningful residuals/limitations:

- **One intentional spec delta:** the 14:21 app Service selector includes
  `migration.r5d.dev/maintenance: "true"`; ordinary desired values set
  `service.maintenanceFence: false` and omit that selector. Parent explicitly
  approved ordinary source configuration and separately owns live fence release
  after readiness/consumer checks. No live release is claimed here. To compare
  a later unfenced snapshot, omit `AWR_SNAPSHOT_FENCED=1`; unexpected fence state
  fails the test. A fenced render is still possible with
  `--set service.maintenanceFence=true` for explicit operator review.
- **No other normalized spec delta** against the 14:21 snapshot.
- Installed metadata has `app.kubernetes.io/managed-by: Helm`, but the supplied
  snapshot has no Helm release Secrets or `meta.helm.sh` ownership annotations.
  Those are not proof of an installed release. Templates do not reproduce
  server UIDs, resource versions or timestamps, and do not perform adoption.
  Ownership/first-adoption review is a separate parent-owned operation. Never
  use replacement/`--force`, first-adoption `--atomic`, or cleanup-on-failure to
  make these retained resources fit a release.
- `searxng.existingConfigMap: agentic-web-research-searxng` references the
  installed ConfigMap without rendering it. Only its `settings.yml` key was
  observed; **payload equality is not claimed**. Keep that ConfigMap external.
- Secret values were not read. All existing `r5d-chat-secrets` references and
  keys remain unchanged: `ADMIN_PASSWORD`, `APP_SECRET`, `POSTGRES_PASSWORD`,
  optional `BOOTSTRAP_API_KEY`, `BOOTSTRAP_LLM_API_KEY`,
  `BOOTSTRAP_LLM_HEADERS_JSON`, and SearXNG's `SEARXNG_SECRET`.
- Service allocations remain external: app `10.43.68.157`, Postgres
  `10.43.32.85`, SearXNG `10.43.198.130` at observation. Do not recreate Services
  or hardcode allocator state into reusable values.

## Retained database and workload invariants

The immutable claim-template name is **`data`**, not `postgres-data`. Preserve:

- StatefulSet `agentic-web-research-postgres`, template `data`, 2Gi,
  `node-local` (since r5d.chat's Ceph exit, below; `rook-ceph-block` before), `ReadWriteOnce`, `Filesystem` (API
  default).
- Existing PVC `data-agentic-web-research-postgres-0`. Never recreate or rename it outside a reviewed window. Until
  r5d.chat's Ceph exit: UID `ced63750-0ecf-4d7d-8144-510b5dd627f6`, bound PV
  `pvc-ba0414e3-2d78-42f3-9c1a-b0e64bde0819` (RBD). Since then (4 December 2026, below): UID
  `5b55899b-c1cf-4b72-9821-ef70fa775fa6`, bound PV `pvc-5b55899b-c1cf-4b72-9821-ef70fa775fa6` (`node-local`, Retain,
  on `hetzner-kata-3`).
- Accepted PostgreSQL 16 digest, UID/GID 70, fsGroup 70,
  `PGDATA=/var/lib/postgresql/data/pgdata`, full `/var/lib/postgresql/data`
  mount; no `subPath`/`subPathExpr`.
- Existing `migration-existing-pgdata-guard` init container: identical command,
  image, read-only full mount, security context and resources. It checks a
  nonempty `global/pg_control`, major `16`, and `base` before startup. This is
  the existing fail-closed guard, **not** a new migration or integrity framework.
  It is opt-in and must not be enabled on a fresh database volume.
- Accepted app and SearXNG digests, pull policies, env refs, resources, probes,
  volumes and security contexts. App `command` and `args` remain **absent**,
  preserving the accepted image entrypoint; no `bun dist/server.js --no-migrate`
  override is introduced.
- All three controllers target `hetzner-kata-3` (`hetzner-kata-2` until r5d.chat's Ceph exit) with the installed
  nodepool toleration plus kata-3's `r5d.dev/third-node` toleration, and **no runtimeClassName** (ordinary pods).

## r5d.chat's Ceph exit (2026)

The research copy moves off Ceph with r5d.chat itself, in production's window of ricsam/r5d-chat #129 (its
`scripts/storage-node-local.sh` and deploy.md, "Storage on node-local"): the plan `ceph-exit-apps` of Octomerge
session 8ab036ee, `$OTTI_ROOT/plans/ricsam-hetzner-server/ceph-exit-apps.md`. The window stops the app and SearXNG,
rebinds `data-agentic-web-research-postgres-0` under its own name onto a `node-local` volume on `hetzner-kata-3`
(hetzner-server's `infra/k8s/node-local/move-claim.sh rebind`, the copy proved by a manifest; the old RBD claim kept
as `data-agentic-web-research-postgres-0-old` for 7 days, then deleted, by the owner's approval of 28 November 2026),
recreates the StatefulSet with the class `node-local` in its template, and places all three controllers on kata-3
with its toleration. There is no backup (the owner's decision: r5d.chat is a test project): losing kata-3's disk loses
the research history.

**It ran on 4 December 2026** (r5d-chat's deploy.md, production's record): the app and SearXNG stopped at 01:04:15
UTC; the copy proved at 01:06:36 (1,335 entries, 48.6 MB, PostgreSQL shut down cleanly); the StatefulSet recreated
at 01:07:14; the row counts equal before and after (6 tables, 400 rows); its PostgreSQL, the app and SearXNG running
and Ready on kata-3 from 01:07:38, 01:07:52 and 01:07:53, without restarts. The old claim
`data-agentic-web-research-postgres-0-old` (the RBD volume above) is deleted from 11 December 2026.

`values-r5d-chat.yaml` describes the state after that window. Never render it into the cluster before the window ran:
the API server refuses the StatefulSet's changed claim template, and the Deployments would move to kata-3 without
their database.

Before any separately authorized live Helm operation, refresh the physical
inventory, ownership state, PVC binding, external config reference and fence
state. These source checks do not authorize or establish safe live adoption.

## Parent source publication

The infrastructure parent subsequently released only the PROJECT research Service
maintenance selector (operation e7a49230, 10 September), with readiness from chat
and the same ready EndpointSlice. No controller, image, DB or provider task changed.
This source checkpoint is published with CI skipped deliberately: chart-only
convergence must not rebuild/overwrite the unrelated mutable `latest` image.
The existing accepted app digest remains authoritative. Helm adoption is still a
separate optional operator action; no adoption is needed for image-only updates.

## Bun 1.4.4 runtime swap (19 November 2026)

Bun releases before 1.4.4 bundle a brotli decoder with an out-of-bounds write
(CVE-2026-111497, GHSA-663w-cv8g-jj2p) that `fetch()` reaches through any
`Content-Encoding: br` reply. Main moved to Bun 1.4.4, but a main build cannot
replace this installation's image without also changing its application:

- The accepted image `sha256:8cdaa243…` (tag `sha-302810f`, created 24 August
  20:22 UTC outside CI) was built from a working tree with uncommitted changes.
  Its `COPY . .` layer equals commit `302810f` for `apps/server`, `apps/admin`
  and `packages/core`, and adds `packages/cli` (a CLI and MCP server),
  `examples/`, nine docs pages (integrations and examples), a different
  `llms.txt` (served at `/llms.txt`), changes to existing docs pages,
  workspace entries in `package.json` and `tsconfig.json`, and a `bun.lock`
  that resolves newer dependencies, for example `ai` 5.0.245 instead of
  5.0.196. None of this is on any branch; the image is its only copy.
- `r5d-chat-runtime-swap.Dockerfile` therefore replaces only the runtime: it
  repeats the repository Dockerfile's steps on `oven/bun:1.4.4` around the
  accepted image's exact `/app` tree. The result keeps the same 22,403 `/app`
  paths, modes, ownership, contents and symlink targets, the same Chromium
  revision (1234), and the same entrypoint, command, user, working directory
  and environment. It is published as
  `ghcr.io/ricsam/agentic-web-research:r5d-chat-sha-302810f-bun-1.4.4`
  (`sha256:168204d25c39023558199096e006a71f19fa96cadb15b084a95c503f6ebee64e`),
  which `values-r5d-chat.yaml` pins.
- Run side by side against the same PostgreSQL and stub SearXNG/model
  endpoints, the accepted image (Bun 1.3.13) and the swap (Bun 1.4.4) returned
  identical `/healthz`, `/readyz`, website, admin, `/llms.txt`, `/v1/search`
  (brotli-encoded upstream reply), `/v1/read` (example.com and bun.com) and
  private-URL rejection responses, and completed the same `/v1/research` run
  with request-scoped model headers.

To move this installation onto main builds, first decide what happens to the
uncommitted work. Recover it from the `sha-302810f` image's `COPY . .` layer
(index 13 of the `layers` in its linux/amd64 manifest) and compare it with `302810f`, for
example with `skopeo copy` to an OCI directory and `diff -r` against
`git archive 302810f`. A main build changes `/llms.txt`, drops the CLI and
examples from the image, and installs main's dependency versions.

### Bun 1.4.5 (23 November 2026)

Bun 1.4.5 is a security release (BoringSSL, c-ares, llhttp, HTTP/3, SQLite).
The same runtime swap, rebuilt on `oven/bun:1.4.5`, is published as
`ghcr.io/ricsam/agentic-web-research:r5d-chat-sha-302810f-bun-1.4.5`
(`sha256:1020260efbc86d648c157b8cd36471b29cca0da8c6c21bb16ec64cd8df50f819`)
and pinned in `values-r5d-chat.yaml`. Its `/app` tree (22,403 entries),
Chromium revision (1234) and runtime configuration equal the 1.4.4 swap's.
Side by side with the 1.4.4 swap it returned identical responses for the checks
above, and both reject expired and untrusted-root certificates with the same
errors. The service uses no `bun:sqlite` and no custom CA.

## Chromium 161 package swap (19 December 2026)

The service renders arbitrary pages in headless Chromium without Chromium's
sandbox. This installation's Playwright 1.62.1 bundles Chromium 151.0.7922.34,
which lacks the fixes for three Chromium bugs on CISA's known-exploited list:
CVE-2026-85046 (fixed in 152), CVE-2026-87491 (153) and CVE-2026-125350 (157).
Main moved to Playwright 1.66.1 in 596d273, but a main build still can't
replace this installation's app (above). So `r5d-chat-runtime-swap.Dockerfile`
now replaces only the packages:

- It takes the `/app` tree of the running `sha256:1020260e…` and removes
  playwright and playwright-core 1.62.1 and vite 7.3.6 from Bun's store
  (`node_modules/.bun`). In their place it puts the packages that main's frozen
  install builds into main's image: playwright and playwright-core 1.66.1
  (Chromium 161.0.8219.4, browser revision 1260) and vite 7.3.8. It points the
  six links that named the old versions at the new ones. The app never runs
  vite. vite 7.3.8 (CVE-2026-140097, CVE-2026-112942) declares the same
  dependencies and peers as 7.3.6, so its store directory keeps its links and
  its peer suffix (`vite@7.3.8+2ee47c6a4cf30de9`).
- Everything beneath `/app` is rebuilt on the same
  `oven/bun:1.4.5@sha256:3aa040e5…`. `/ms-playwright` holds only Playwright
  1.66.1's browsers: `chromium-1260`, `chromium_headless_shell-1260` and
  `ffmpeg-1013`.
- It is published as
  `ghcr.io/ricsam/agentic-web-research:r5d-chat-sha-302810f-bun-1.4.5-playwright-1.66.1`
  (`sha256:f4de9a22f023696ba3493b0dcbda7e8a2368fe4aa54e7b93f9cbf2d5bdc10e9b`).
  No other tag moved.

Checks against the running image:

- **The `/app` tree:** outside the three replaced packages, 22,121 of 22,133
  entries are identical in type, mode, owner, size, SHA-256, link target and
  mtime. The other 12 are the six retargeted links and the six directories that
  hold them or the replaced packages, which only have a new mtime. The new
  packages equal those in main's image `sha256:1e55e3a0…` file for file.
  `bun.lock` and `apps/admin/tsconfig.tsbuildinfo` are unchanged, so they still
  name playwright 1.62.1 and vite 7.3.6.
- **Beneath `/app`:** the same user, working directory, entrypoint, command and
  environment, and one newer Debian package (libdbus-1-3 1.16.2-2 →
  1.16.6-0+deb13u1).
- **Side by side,** against the same PostgreSQL 16 and stub SearXNG/model
  endpoints, the running image and the swap returned identical `/healthz`,
  `/readyz`, website, admin, `/llms.txt`, private-URL rejection and `/v1/read`
  (example.com) responses. Both completed the same `/v1/research` run (search,
  `view_page`, submit) with identical events; the swap's render ran in
  `chromium_headless_shell-1260`. A headless smoke test of both headless modes
  and the app's renderer passed.

**Rolled out on 19 December 2026,** with the owner's approval ("agentic-web-research
to Playwright 1.66.1, both deployments"). `values-r5d-chat.yaml` and
`test_chart.py` pin `sha256:f4de9a22…` since then. Only the image changed, as in
the earlier swaps: a `kubectl patch` of the Deployment's container image (the
field manager of 23 November). Its JSON patch first tests the old digest. The
image was pulled onto hetzner-kata-3 beforehand. Times UTC:

- The Deployment's strategy is `Recreate`: the old Pod stopped at 05:29:47, and
  the new Pod `agentic-web-research-5578db4759-gk5kq` started at 05:29:48 and was
  Ready at 05:29:59. Research was unavailable for about 12 seconds. ReplicaSet
  revision 6 runs it; revision 5 (`sha256:1020260e…`) stays at 0 replicas.
- **Checks** (05:30):
  - the Pod is Ready on kata-3 with 0 restarts, image ID `sha256:f4de9a22…`;
  - Playwright is 1.66.1, and `/ms-playwright` holds only revision 1260;
  - `/readyz` returns 200 (database, SearXNG, request-scoped LLM), also
    through the API server's service proxy;
  - `/v1/search` returns 200 with 3 results;
  - `/v1/read` of `https://example.com/` returns 200, rendered by
    `chromium_headless_shell-1260`: Example Domain, 958 Markdown characters,
    the same as the old Pod returned at 05:29.
  - `test_chart.py` with a sanitized snapshot of the live objects (05:35)
    finds the app Deployment, PostgreSQL's StatefulSet and the three
    Services equal to this overlay, whole spec, with the new digest. The only
    residual is SearXNG's Pod template annotation
    `kubectl.kubernetes.io/restartedAt: 2026-11-14T10:03:36+01:00`, from a
    `kubectl rollout restart` on 14 November, which the chart doesn't render.
- **Not run in production:** a model-backed `/v1/research` request. This
  installation requires request-scoped model credentials
  (`REQUEST_LLM_CONFIG_MODE=required`, which r5d.chat forwards from the chat's
  model), and the rollout had none. The swap changes only Playwright, Chromium
  and vite, and the full research flow ran side by side above.
- **Rollback:** the old image is still on kata-3:

  ```sh
  kubectl --context ricsam -n r5d-chat patch deployment agentic-web-research --type=json \
    -p '[{"op":"replace","path":"/spec/template/spec/containers/0/image","value":"ghcr.io/ricsam/agentic-web-research@sha256:1020260efbc86d648c157b8cd36471b29cca0da8c6c21bb16ec64cd8df50f819"}]'
  ```
