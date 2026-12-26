// Buildx overrides for the publishing job. Local Bake keeps the source stages.
import { statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function binaryContexts({ targets, binaries, previous, repository, directory }) {
  const target = {};
  for (const name of targets) {
    if (!["bbs", "bbs-web", "ai"].includes(name)) continue;
    const binary = name === "ai" ? "ai" : "bbs";
    const context = `release-${binary}`;
    let source;
    if (binaries.includes(binary)) {
      source = join(directory, binary);
      const file = statSync(join(source, "usr/local/bin", `herkules-${binary}`));
      if (!file.isFile() || !file.size) throw new Error(`Empty binary for ${binary}`);
    } else {
      const image = binary === "bbs" ? "bbs-web" : "ai";
      const ref = previous[image];
      const prefix = `ghcr.io/${repository}/${image}`;
      if (
        typeof ref !== "string" ||
        !ref.startsWith(prefix) ||
        !/^(?::[a-zA-Z0-9_.-]+)?@sha256:[0-9a-f]{64}$/.test(ref.slice(prefix.length))
      ) {
        throw new Error(`Missing immutable baseline for ${image}`);
      }
      source = `docker-image://${ref}`;
    }
    target[name] = {
      args: { [`${binary.toUpperCase()}_SOURCE`]: context },
      contexts: { [context]: source },
    };
  }
  return { target };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { TARGETS, BINARIES, PREVIOUS_IMAGES, GITHUB_REPOSITORY, RUNNER_TEMP } = process.env;
  const overrides = binaryContexts({
    targets: JSON.parse(TARGETS),
    binaries: JSON.parse(BINARIES),
    previous: JSON.parse(PREVIOUS_IMAGES),
    repository: GITHUB_REPOSITORY,
    directory: join(RUNNER_TEMP, "binaries"),
  });
  console.log(JSON.stringify(overrides));
}
