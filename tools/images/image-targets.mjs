import { pathToFileURL } from "node:url";

const allTargets = ["auth", "bbs", "bbs-web", "ai", "platform"];
const rustPackages = ["herkules-bbs", "herkules-ai", "herkules-auth", "herkules-feishu"];
const nodeBuildInputs = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "vite.config.ts",
]);
const releaseRecipes = new Set([
  ".github/workflows/image-build.yml",
  "tools/images/binary-contexts.mjs",
  "tools/images/cargo_inputs.py",
  "tools/images/image-targets.mjs",
  "Dockerfile",
  ".dockerignore",
  "tools/images/docker-bake.hcl",
]);

export function selectImageTargets(paths, { all = false, lockChanges = ["bbs", "ai"] } = {}) {
  if (all)
    return {
      binaries: ["bbs", "ai"],
      targets: allTargets,
      deploy: true,
      javascript: ["."],
      rust: rustPackages,
    };

  const targets = new Set();
  const binaries = new Set();
  const javascript = new Set();
  const rust = new Set();
  const add = (...names) => names.forEach((name) => targets.add(name));

  for (const path of paths) {
    if (!path) continue;
    if (path === "README.md" || path.endsWith("/README.md")) continue;
    const bbsRust = path.startsWith("apps/bbs/rust/");
    const feishuRust = path.startsWith("packages/feishu-rust/");
    const authRust = path.startsWith("packages/auth-rust/");
    const aiRust =
      path === "services/ai/Cargo.toml" ||
      path.startsWith("services/ai/src/") ||
      path.startsWith("services/ai/migrations/") ||
      (path.startsWith("services/ai/tests/") && path.endsWith(".rs"));
    const rustWorkspace = ["Cargo.toml", "Cargo.lock"].includes(path);
    const ciConfig = path.startsWith(".github/workflows/");
    const prekRoot = path === "prek.toml";
    const tokenVectors = path === "docs/tokens-vectors.json";
    if (ciConfig || prekRoot || path.startsWith("tsconfig") || nodeBuildInputs.has(path)) {
      javascript.add(".");
    } else if (!bbsRust && !authRust && !feishuRust && !aiRust) {
      const workspace = path.match(/^((?:apps|packages|services)\/[^/]+)\/(.+)/);
      if (workspace) {
        const [, root, file] = workspace;
        // Tests do not change what a dependent imports from this workspace.
        javascript.add(/^(web\/)?tests\//.test(file) ? `./${root}` : `...{./${root}}`);
      }
      if (tokenVectors) javascript.add("./packages/auth-middleware");
      // Feishu extends this config without a pnpm dependency on the auth service.
      if (path === "services/auth/tsconfig.json") javascript.add("./services/feishu");
    }
    if (ciConfig || prekRoot || rustWorkspace) rustPackages.forEach((name) => rust.add(name));
    if (
      bbsRust ||
      feishuRust ||
      authRust ||
      path === "apps/bbs/prek.toml" ||
      path.startsWith("apps/bbs/tests/fixtures/title-parser/")
    )
      rust.add("herkules-bbs");
    if (aiRust || authRust || path === "services/ai/prek.toml") rust.add("herkules-ai");
    if (authRust || tokenVectors) rust.add("herkules-auth");
    if (feishuRust) rust.add("herkules-feishu");
    if (path.startsWith("tools/images/caddy/") || path === "tools/images/caddy.test.sh")
      add("platform");
    if (path === "tools/images/bbs-web.test.sh") add("bbs", "bbs-web");
    const releaseRecipe = releaseRecipes.has(path);
    if (releaseRecipe) add(...allTargets);
    // Cargo.lock has no feature list. Always rebuild each crate whose own
    // manifest or source changed, even if the resolved packages are identical.
    const bothBinaries = path === "Cargo.toml" || authRust || releaseRecipe;
    if (
      bothBinaries ||
      bbsRust ||
      feishuRust ||
      (path === "Cargo.lock" && lockChanges.includes("bbs"))
    ) {
      binaries.add("bbs");
      add("bbs", "bbs-web");
    }
    if (
      bothBinaries ||
      (aiRust && !path.startsWith("services/ai/tests/")) ||
      (path === "Cargo.lock" && lockChanges.includes("ai"))
    ) {
      binaries.add("ai");
      add("ai");
    }
    if (isBuildInput(path, "services/ai", ["web/src", "web/public"])) add("ai");
    if (nodeBuildInputs.has(path) || path.startsWith("tsconfig")) add(...allTargets);
    if (isBuildInput(path, "services/feishu", ["src"])) add("auth");
    if (isBuildInput(path, "services/auth", ["src", "drizzle"])) add("auth");
    if (isBuildInput(path, "services/web", ["src", "public"])) add("platform");
    if (path.startsWith("apps/bbs/drizzle/")) add("bbs");
    if (isBuildInput(path, "apps/bbs", ["src", "web/src", "web/public"])) add("bbs", "bbs-web");
    if (isBuildInput(path, "packages/auth-middleware", ["src"])) add("auth", "bbs", "bbs-web");
    if (isBuildInput(path, "packages/oauth-client", ["src"])) add("bbs", "bbs-web");
    if (isBuildInput(path, "packages/ui", ["src"])) add("bbs", "bbs-web", "ai", "platform");
  }

  const selected = allTargets.filter((target) => targets.has(target));
  return {
    targets: selected,
    binaries: selected.filter((target) => binaries.has(target)),
    deploy: selected.length > 0,
    javascript: javascript.has(".") ? ["."] : [...javascript].sort(),
    rust: rustPackages.filter((name) => rust.has(name)),
  };
}

function isBuildInput(path, root, directories) {
  if (!path.startsWith(`${root}/`)) return false;
  if (directories.some((directory) => path.startsWith(`${root}/${directory}/`))) return true;

  const name = path.slice(root.length + 1);
  const parts = name.split("/");
  const leaf = parts.at(-1);
  const buildRoot = parts.length === 1 || (parts.length === 2 && parts[0] === "web");
  return (
    buildRoot &&
    (leaf === "package.json" ||
      leaf === "index.html" ||
      leaf === "components.json" ||
      leaf.startsWith("tsconfig") ||
      leaf.endsWith(".config.ts"))
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = process.argv.includes("--all");
  let input = "";
  if (!all) {
    for await (const chunk of process.stdin) input += chunk;
  }
  const paths = input.split(input.includes("\0") ? "\0" : "\n");
  let lockChanges;
  try {
    lockChanges = JSON.parse(process.env.CARGO_LOCK_CHANGES ?? "null");
  } catch {
    // An unreadable comparison must never suppress a release build.
  }
  const known =
    Array.isArray(lockChanges) && lockChanges.every((app) => ["bbs", "ai"].includes(app));
  process.stdout.write(
    `${JSON.stringify(selectImageTargets(paths, { all, lockChanges: known ? lockChanges : undefined }))}\n`,
  );
}
