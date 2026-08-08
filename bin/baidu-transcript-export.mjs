#!/usr/bin/env node

import { cp, mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_NAME = "baidu-transcript-export";
const VERSION = "1.1.0";
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_SOURCE = join(PACKAGE_ROOT, "skill");

const AGENTS = {
  universal: {
    label: "Agent Skills open standard",
    global: [".agents", "skills"],
    project: [".agents", "skills"],
  },
  codex: {
    label: "OpenAI Codex",
    global: [".codex", "skills"],
    project: [".codex", "skills"],
  },
  claude: {
    label: "Claude Code",
    global: [".claude", "skills"],
    project: [".claude", "skills"],
  },
  cursor: {
    label: "Cursor",
    global: [".cursor", "skills"],
    project: [".cursor", "skills"],
  },
  opencode: {
    label: "OpenCode",
    global: [".config", "opencode", "skills"],
    project: [".opencode", "skills"],
  },
  antigravity: {
    label: "Google Antigravity",
    global: [".gemini", "antigravity", "skills"],
    project: [".agent", "skills"],
  },
};

function usage() {
  return `百度网盘文稿导出技能安装器

Usage:
  npx baidu-transcript-export [install] [options]

Options:
  --agent <name[,name]>  all（默认）、universal、codex、claude、cursor、opencode、antigravity
  --scope <scope>        global（默认）或 project
  --dir <path>           安装到自定义技能根目录
  --force                覆盖已有同名技能
  --dry-run              只显示目标，不写入文件
  --list-agents          列出支持的 Agent
  -h, --help             显示帮助
  -v, --version          显示版本

Examples:
  npx baidu-transcript-export
  npx baidu-transcript-export --agent codex,claude
  npx baidu-transcript-export --scope project --agent universal
  npx baidu-transcript-export --dir ~/.my-agent/skills
`;
}

function parseArgs(argv) {
  const args = [...argv];
  if (args[0] === "install") args.shift();
  const options = {
    agents: ["all"],
    scope: "global",
    customDir: null,
    force: false,
    dryRun: false,
    listAgents: false,
    help: false,
    version: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--force") options.force = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--list-agents") options.listAgents = true;
    else if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "-v" || arg === "--version") options.version = true;
    else if (arg === "--agent") {
      const value = args[++index];
      if (!value) throw new Error("--agent 需要一个值");
      options.agents = value.split(",").map((item) => item.trim()).filter(Boolean);
    } else if (arg === "--scope") {
      const value = args[++index];
      if (!value) throw new Error("--scope 需要一个值");
      options.scope = value;
    } else if (arg === "--dir") {
      const value = args[++index];
      if (!value) throw new Error("--dir 需要一个路径");
      options.customDir = resolve(value.replace(/^~(?=\/|$)/, homedir()));
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  if (!["global", "project"].includes(options.scope)) {
    throw new Error("--scope 只能是 global 或 project");
  }
  if (options.customDir && options.agents.some((name) => name !== "all")) {
    throw new Error("--dir 与 --agent 不能同时使用");
  }
  return options;
}

function selectedAgents(names) {
  if (names.includes("all")) return Object.keys(AGENTS);
  const unknown = names.filter((name) => !AGENTS[name]);
  if (unknown.length) throw new Error(`不支持的 Agent：${unknown.join(", ")}`);
  return [...new Set(names)];
}

function destinations(options) {
  if (options.customDir) {
    return [{ agent: "custom", label: "Custom", path: join(options.customDir, SKILL_NAME) }];
  }
  const base = options.scope === "global" ? homedir() : process.cwd();
  return selectedAgents(options.agents).map((agent) => ({
    agent,
    label: AGENTS[agent].label,
    path: join(base, ...AGENTS[agent][options.scope], SKILL_NAME),
  }));
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function installOne(target, options) {
  if (options.dryRun) return { ...target, status: "dry-run" };
  const alreadyExists = await exists(target.path);
  if (alreadyExists && !options.force) return { ...target, status: "skipped" };
  if (alreadyExists) await rm(target.path, { recursive: true, force: true });
  await mkdir(dirname(target.path), { recursive: true });
  await cp(SKILL_SOURCE, target.path, { recursive: true, errorOnExist: true });
  return { ...target, status: alreadyExists ? "updated" : "installed" };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return console.log(usage());
  if (options.version) return console.log(VERSION);
  if (options.listAgents) {
    for (const [name, value] of Object.entries(AGENTS)) console.log(`${name}\t${value.label}`);
    return;
  }

  const targets = destinations(options);
  const results = [];
  for (const target of targets) results.push(await installOne(target, options));

  for (const result of results) {
    const symbol = result.status === "skipped" ? "!" : result.status === "dry-run" ? "·" : "✓";
    console.log(`${symbol} ${result.label}: ${result.path} (${result.status})`);
  }
  if (results.some(({ status }) => status === "skipped")) {
    console.log("已有安装未被覆盖；如需更新，请追加 --force。");
  }
  console.log("完成。新建 Agent 会话后即可发现 baidu-transcript-export 技能。");
}

main().catch((error) => {
  console.error(`安装失败：${error.message}`);
  process.exitCode = 1;
});
