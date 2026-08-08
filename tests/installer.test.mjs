import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = await mkdtemp(join(tmpdir(), "baidu-transcript-export-"));
const bin = new URL("../bin/baidu-transcript-export.mjs", import.meta.url);

try {
  const first = spawnSync(process.execPath, [bin.pathname, "--dir", root], { encoding: "utf8" });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /installed/);
  const skill = await readFile(join(root, "baidu-transcript-export", "SKILL.md"), "utf8");
  assert.match(skill, /name: baidu-transcript-export/);

  const second = spawnSync(process.execPath, [bin.pathname, "--dir", root], { encoding: "utf8" });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /skipped/);

  const forced = spawnSync(process.execPath, [bin.pathname, "--dir", root, "--force"], {
    encoding: "utf8",
  });
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /updated/);

  const dryRun = spawnSync(process.execPath, [bin.pathname, "--scope", "project", "--dry-run"], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.equal((dryRun.stdout.match(/\(dry-run\)/g) ?? []).length, 6);

  const allHome = join(root, "all-home");
  await mkdir(allHome);
  const allAgents = spawnSync(process.execPath, [bin.pathname], {
    encoding: "utf8",
    env: { ...process.env, HOME: allHome },
  });
  assert.equal(allAgents.status, 0, allAgents.stderr);
  const expectedGlobalRoots = [
    [".agents", "skills"],
    [".codex", "skills"],
    [".claude", "skills"],
    [".cursor", "skills"],
    [".config", "opencode", "skills"],
    [".gemini", "antigravity", "skills"],
  ];
  for (const segments of expectedGlobalRoots) {
    const installedSkill = await readFile(
      join(allHome, ...segments, "baidu-transcript-export", "SKILL.md"),
      "utf8",
    );
    assert.match(installedSkill, /name: baidu-transcript-export/);
  }

  const badAgent = spawnSync(process.execPath, [bin.pathname, "--agent", "unknown"], {
    encoding: "utf8",
  });
  assert.equal(badAgent.status, 1);
  assert.match(badAgent.stderr, /不支持的 Agent/);
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log("Installer tests passed.");
