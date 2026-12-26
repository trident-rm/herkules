import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { binaryContexts } from "./binary-contexts.mjs";

const repository = "acme/herkules";
const image = (name) => `ghcr.io/${repository}/${name}:sha-1234567@sha256:${"a".repeat(64)}`;
const previous = { "bbs-web": image("bbs-web"), ai: image("ai") };
const targets = ["auth", "bbs", "bbs-web", "ai", "platform"];

test("publication only uses same-run binaries for changed targets", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "binary-contexts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { targets, previous, repository, directory };
  for (const binary of ["bbs", "ai"]) {
    const dir = join(directory, binary, "usr/local/bin");
    mkdirSync(dir, { recursive: true });
    const select = () => binaryContexts({ ...options, binaries: [binary] });
    assert.throws(select, /ENOENT/);
    const path = join(dir, `herkules-${binary}`);
    writeFileSync(path, "");
    assert.throws(select, /Empty binary/);
    writeFileSync(path, "executable");
    const { target } = select();
    assert.deepEqual(target.bbs, target["bbs-web"]);
    assert.deepEqual(Object.keys(target), ["bbs", "bbs-web", "ai"]);
    assert.equal(target[binary].contexts[`release-${binary}`], join(directory, binary));
    const other = binary === "bbs" ? "ai" : "bbs-web";
    const otherContext = binary === "bbs" ? "release-ai" : "release-bbs";
    assert.equal(target[other].contexts[otherContext], `docker-image://${image(other)}`);
  }
  const all = binaryContexts({ ...options, previous: {}, binaries: ["bbs", "ai"] });
  assert.deepEqual(all.target.bbs.args, { BBS_SOURCE: "release-bbs" });
  assert.deepEqual(all.target.ai.args, { AI_SOURCE: "release-ai" });
});

test("frontend rebuilds require immutable images for the expected repository and target", () => {
  const select = (ref) =>
    binaryContexts({
      targets: ["bbs", "bbs-web"],
      binaries: [],
      repository,
      previous: { "bbs-web": ref },
    });
  for (const ref of [
    undefined,
    image("bbs"),
    image("bbs-web").replace("acme", "other"),
    image("bbs-web").split("@")[0],
    image("bbs-web").slice(0, -1),
  ]) {
    assert.throws(() => select(ref), /immutable baseline/);
  }
  assert.deepEqual(select(previous["bbs-web"]).target.bbs.contexts, {
    "release-bbs": `docker-image://${previous["bbs-web"]}`,
  });
});
