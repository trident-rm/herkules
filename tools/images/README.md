# Application image contract

The root Dockerfile publishes `auth`, `bbs`, `bbs-web`, `ai` and `platform`. CI on
`main` compares inputs against a previous successful publication and builds the
affected targets together. The `application` artifact carries their new digests
and reuses the previous digests for unchanged images. CI builds all five for a
manual publication or when it cannot recover the previous manifest.
Production promotion is a separate reviewed change in `herkules-infra`.

`platform` is an artifact-only image: `/srv` contains the built frontend and `/caddy`
contains `platform.caddy`, `bbs.caddy`, `ai.caddy`, and nested `mcp/*.caddy`.
`ai.caddy` belongs inside both AI hostname blocks; the gateway routes by `Host`.
Do not start it as a container. Infrastructure copies these paths into its own Caddy
image and imports the fragments inside the corresponding site blocks. Hostnames,
TLS, global options and common headers belong to infrastructure. Preserve these paths
as a versioned interface; coordinate an incompatible change before promotion.

`sh tools/images/caddy.test.sh` checks the actual fragments using the Caddy parser.
`vp run test:images` checks image-selection rules. Browser API response validation
remains covered by `services/web` tests; static-delivery tests belong to infrastructure.

CI scans introduced commits for secrets and runs the selector tests when its code
or workflow changes. JavaScript CI checks changed workspaces and their consumers,
including development dependencies used by integration tests. Changes inside a
workspace's tests check that workspace.
Rust CI runs formatting and Clippy alongside tests. Each job builds all selected
crates in one Cargo graph, disables debug symbols and keeps its own cache. Shared lockfiles and workspace configuration can select
every workspace for that language. Pull requests are
checked against their base. On `main`, CI includes pending changes since the
last successful image publication. See [contributor checks](../../CONTRIBUTING.md)
for local component checks, history scans and legacy BBS parity.

`bbs-web` is the Rust-only web runtime (nonroot Rust PID 1, static Vite frontend,
no Node); its `bot` command runs the Rust Feishu bot and its `work` command runs the Rust crawler without an HTTP listener or auth configuration. Worker and bot deployments must override the web HTTP healthcheck; use status
freshness monitoring for both. `bbs` remains the Node jobs/migration image and hybrid rollback target.
The manifest records separate `bbs` and `bbs-web` digests. Infrastructure promotes
them together and can still read older manifests that omit `bbs-web`.
Both images carry the same frontend build under `/app/dist/client`.

CI tests the exact jobs and web digests with `bbs-web.test.sh` and disposable
Postgres before emitting the promotion manifest. A standalone Drizzle migration
rebuilds only the jobs image and tests it with the previous verified web digest.
Production Compose runs schema preparation before starting the Rust web service.

`ai` is the AI gateway and portal (`services/ai`): one Rust binary as PID 1, nonroot,
with the Vite-built portal under `/app/dist/client`. It applies its own migrations to its
own database at start and listens on port 4010. The AI and BBS binary stages
compile separately. Shared Rust auth changes select both. A lockfile change runs
all Rust checks. For publication, `cargo_inputs.py` compares reachable package
records in each lockfile, including transitive, platform and development dependencies.
Each application's own manifests and sources remain direct inputs because the
lockfile omits enabled features. An unknown lock format or comparison failure
selects both binaries.

## Release builds and local checks

After the secret scan, main builds changed Rust binaries alongside validation.
Each binary uses its own BuildKit cache scope and uploads the executable as a
seven-day workflow artifact. Only the final Bake job may push. It requires all
selected checks and compilation jobs to pass. Named build contexts supply
the same-run artifact for each changed executable. A missing artifact fails
publication. Rerun all jobs if the artifact has expired.

For unchanged binaries, Bake copies only the executable from the previous
verified `bbs-web` or `ai` image by digest. Both BBS images take the same binary.
The frontends are always packaged from the current build. A manual publication
or a missing baseline builds everything from source. Node install and bundle
layers exclude the Rust sources, manifests and AI migrations.

For a local Docker or OrbStack run, use the repository root.

```sh
sh tools/images/local.sh       # BBS images, database preparation and smoke tests
sh tools/images/local.sh all   # all five images and the Caddy fragment test
```

The script uses the Docker server's native architecture, temporary local tags
and a disposable Postgres network. It leaves BuildKit layers available for the
next run. It does not push images, upload artifacts or deploy. Use an amd64
Linux machine for release timings. Apple Silicon runs arm64 by default.

The optional repository variable `RELEASE_COMPILE_RUNNER` selects an amd64
runner for the main-only compilation jobs. Unset it for GitHub-hosted Ubuntu.
The runner needs access to workflow artifacts. Bake can run on a separate
provider without sharing the compilation cache.
