import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

const DEFAULTS = {
  app: "com.baidu.BaiduNetdisk-mac",
  maxVideos: 200,
  transcriptTabTimeoutMs: 2500,
  transcriptMinWaitMs: 3000,
  transcriptMaxWaitMs: 5000,
  transcriptTabsTemplatePath: resolve(MODULE_DIR, "../assets/video-tabs-toolbar.png"),
  transcriptTabsMatchThreshold: 34,
  transcriptTabsTemplateScale: 0.25,
  transcriptTabsSearchFromRatio: 0.55,
  transcriptTabsSearchFromYRatio: 0.05,
  transcriptTabsSearchToYRatio: 0.3,
  navigationTimeoutMs: 5000,
  pollIntervalMs: 200,
  exportTemplatePath: resolve(MODULE_DIR, "../assets/export-copy-toolbar.png"),
  exportMatchThreshold: 20,
  exportIconTimeoutMs: 2000,
  exportTemplateScale: 0.25,
  exportIconOffset: { x: 32, y: 38 },
  exportSearchFromRatio: 0.45,
  exportSearchFromYRatio: 0,
  exportSearchToYRatio: 0.45,
  exportConfirmationTimeoutMs: 1500,
  screenshotCoordinateScale: 1,
  sharp: null,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeFilename(value) {
  return String(value ?? "")
    .replace(/\s+\.mp4$/i, ".mp4")
    .replace(/\s+/g, " ")
    .trim();
}

function getCurrentTitle(axText) {
  for (const line of axText.split("\n")) {
    const match = line.match(/^\s*5\s+container\s+(.+?)\s*\.mp4$/i);
    if (match) return normalizeFilename(`${match[1]}.mp4`);
  }
  return null;
}

function getExactTextIndex(axText, label) {
  for (const line of axText.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+文本\s+(.+)$/);
    if (match && match[2].trim() === label) return Number(match[1]);
  }
  return null;
}

function getVerifiedTranscriptTabIndex(axText) {
  const lines = axText.split("\n");
  const expected = ["视频", "笔记", "AI看", "课件", "文稿"];

  for (let start = 0; start < lines.length; start += 1) {
    const first = lines[start].match(/^\s*(\d+)\s+文本\s+视频$/);
    if (!first) continue;

    let cursor = start;
    const found = [{ index: Number(first[1]), label: "视频" }];
    for (const label of expected.slice(1)) {
      let match = null;
      while (++cursor < lines.length) {
        if (/SVIP尊享|选集 查看全部|文本 精选$/.test(lines[cursor])) break;
        const candidate = lines[cursor].match(/^\s*(\d+)\s+文本\s+(.+)$/);
        if (candidate && candidate[2].trim() === label) {
          match = { index: Number(candidate[1]), label };
          break;
        }
      }
      if (!match) break;
      found.push(match);
    }
    if (found.length === expected.length) return found[4].index;
  }
  return null;
}

/**
 * 只解析“选集 查看全部”与“精选”之间的文件。
 * 这是防止误点推荐视频的核心边界。
 */
function getSelectionEntries(axText) {
  const lines = axText.split("\n");
  let start = -1;
  let end = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    if (/选集 查看全部/.test(lines[i])) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return [];

  for (let i = start; i < lines.length; i += 1) {
    if (/文本 精选$/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const entries = [];
  for (let i = start; i < end; i += 1) {
    const file = lines[i].match(/^\s*(\d+)\s+文本\s+(.+\.mp4)$/i);
    if (file) {
      entries.push({
        elementIndex: Number(file[1]),
        name: normalizeFilename(file[2]),
        current: false,
      });
      continue;
    }
    if (entries.length && /文本 正在播放$/.test(lines[i])) {
      entries[entries.length - 1].current = true;
    }
  }
  return entries;
}

function hasTranscriptFrame(axText) {
  return /aidraft\?fsid=/.test(axText);
}

function hasExportConfirmation(axText) {
  return /正在导出至视频所在文件夹|已导出至视频所在文件夹/.test(axText);
}

function hasTranscriptGenerating(axText) {
  return /文稿生成中|预计需要\s*5[–-]20\s*分钟/.test(axText);
}

async function locateVisualTemplate({
  screenshotUrl,
  templatePath,
  threshold,
  iconOffset,
  sharp,
  searchFromRatio = 0.45,
  searchFromYRatio = 0,
  searchToYRatio = 0.45,
  sourceScale = 0.5,
  templateScale = 0.25,
}) {
  if (!screenshotUrl) return null;
  if (!sharp) throw new Error("视觉识别需要传入 sharp 图像处理对象");
  const screenshotPath = fileURLToPath(screenshotUrl);

  const [{ data: source, info: sourceInfo }, { data: template, info: templateInfo }] =
    await Promise.all([
      sharp(screenshotPath)
        .resize({ width: Math.round((await sharp(screenshotPath).metadata()).width * sourceScale) })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true }),
      sharp(templatePath)
        .resize({ width: Math.round((await sharp(templatePath).metadata()).width * templateScale) })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true }),
    ]);

  const sw = sourceInfo.width;
  const sh = sourceInfo.height;
  const tw = templateInfo.width;
  const th = templateInfo.height;
  if (tw >= sw || th >= sh) return null;

  const samples = [];
  for (let y = 0; y < th; y += 2) {
    for (let x = 0; x < tw; x += 2) {
      const value = template[y * tw + x];
      if (value >= 65 || (value <= 28 && (x + y) % 8 === 0)) {
        samples.push({ x, y, value });
      }
    }
  }

  // 文稿工具栏位于播放器右侧上半区。限定区域能避免正文中的相似图形。
  const xStart = Math.max(0, Math.floor(sw * searchFromRatio));
  const xEnd = sw - tw;
  const yStart = Math.max(0, Math.floor(sh * searchFromYRatio));
  const yEnd = Math.min(sh - th, Math.floor(sh * searchToYRatio));
  let best = null;

  for (let y = yStart; y <= yEnd; y += 1) {
    for (let x = xStart; x <= xEnd; x += 1) {
      let difference = 0;
      for (const sample of samples) {
        difference += Math.abs(
          source[(y + sample.y) * sw + x + sample.x] - sample.value,
        );
      }
      const score = difference / samples.length;
      if (!best || score < best.score) best = { x, y, score };
    }
  }

  if (!best || best.score > threshold) return null;
  return {
    score: best.score,
    templateLeft: best.x / sourceScale,
    templateTop: best.y / sourceScale,
    clickX: (best.x + iconOffset.x * templateScale) / sourceScale,
    clickY: (best.y + iconOffset.y * templateScale) / sourceScale,
  };
}

async function getState(sky, app) {
  return sky.get_app_state({ app, disableDiff: true });
}

async function clickTextWithRetry({
  sky,
  app,
  label,
  timeoutMs,
  pollIntervalMs,
}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const state = await getState(sky, app);
    const elementIndex = getExactTextIndex(state.text, label);
    if (elementIndex !== null) {
      try {
        await sky.click({ app, element_index: elementIndex });
        return true;
      } catch {
        // 字幕刷新会使元素编号失效；立即重新读取再试，不暂停视频。
      }
    }
    await sleep(pollIntervalMs);
  }
  return false;
}

async function waitForTranscript({
  sky,
  app,
  startedAt,
  minWaitMs,
  maxWaitMs,
  pollIntervalMs,
}) {
  const earliestCheck = startedAt + minWaitMs;
  const deadline = startedAt + maxWaitMs;
  if (Date.now() < earliestCheck) await sleep(earliestCheck - Date.now());

  let lastState = await getState(sky, app);
  while (!hasTranscriptFrame(lastState.text) && Date.now() < deadline) {
    await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())));
    lastState = await getState(sky, app);
  }
  return { ready: hasTranscriptFrame(lastState.text), state: lastState };
}

async function openTranscriptWithVerification(options) {
  const {
    sky,
    app,
    transcriptTabTimeoutMs,
    transcriptMinWaitMs,
    transcriptMaxWaitMs,
    transcriptTabsTemplatePath,
    transcriptTabsMatchThreshold,
    transcriptTabsTemplateScale,
    transcriptTabsSearchFromRatio,
    transcriptTabsSearchFromYRatio,
    transcriptTabsSearchToYRatio,
    pollIntervalMs,
    sharp,
  } = options;

  const tabDeadline = Date.now() + transcriptTabTimeoutMs;
  while (Date.now() <= tabDeadline) {
    const state = await getState(sky, app);
    const transcriptIndex = getVerifiedTranscriptTabIndex(state.text);
    const visualMatch = await locateVisualTemplate({
      screenshotUrl: state.screenshot?.url,
      templatePath: transcriptTabsTemplatePath,
      threshold: transcriptTabsMatchThreshold,
      iconOffset: { x: 0, y: 0 },
      sharp,
      searchFromRatio: transcriptTabsSearchFromRatio,
      searchFromYRatio: transcriptTabsSearchFromYRatio,
      searchToYRatio: transcriptTabsSearchToYRatio,
      templateScale: transcriptTabsTemplateScale,
    });
    if (transcriptIndex === null || !visualMatch) {
      await sleep(pollIntervalMs);
      continue;
    }

    try {
      await sky.click({ app, element_index: transcriptIndex });
    } catch {
      await sleep(pollIntervalMs);
      continue;
    }

    const startedAt = Date.now();
    const firstCheck = await waitForTranscript({
      sky,
      app,
      startedAt,
      minWaitMs: transcriptMinWaitMs,
      maxWaitMs: transcriptMaxWaitMs,
      pollIntervalMs,
    });
    if (firstCheck.ready) return firstCheck;

    // 点击可能因字幕刷新而没有真正切换。重新定位“文稿”再试，
    // 但必须以 aidraft 页面出现作为成功条件。
  }
  return { ready: false, state: await getState(sky, app) };
}

async function ensureVideoSelection(options) {
  const { sky, app, navigationTimeoutMs, pollIntervalMs } = options;
  const deadline = Date.now() + navigationTimeoutMs;

  while (Date.now() <= deadline) {
    let state = await getState(sky, app);
    const entries = getSelectionEntries(state.text);
    if (entries.some((entry) => entry.current)) return state;

    await clickTextWithRetry({
      sky,
      app,
      label: "视频",
      timeoutMs: 600,
      pollIntervalMs,
    });
    await sleep(pollIntervalMs);
    state = await getState(sky, app);
    if (getSelectionEntries(state.text).some((entry) => entry.current)) return state;
  }
  throw new Error("未能确认返回视频选集，已停止以防误点");
}

async function processCurrentVideo(options) {
  const {
    sky,
    app,
    transcriptTabTimeoutMs,
    transcriptMinWaitMs,
    transcriptMaxWaitMs,
    pollIntervalMs,
    exportTemplatePath,
    exportMatchThreshold,
    exportIconTimeoutMs,
    exportTemplateScale,
    exportIconOffset,
    exportSearchFromRatio,
    exportSearchFromYRatio,
    exportSearchToYRatio,
    exportConfirmationTimeoutMs,
    screenshotCoordinateScale,
    sharp,
  } = options;

  const initial = await getState(sky, app);
  const title = getCurrentTitle(initial.text);
  if (!title) throw new Error("当前不是百度网盘视频播放界面");

  const transcript = await openTranscriptWithVerification(options);

  if (!transcript.ready) {
    await ensureVideoSelection(options);
    return { title, status: "transcript_not_verified" };
  }

  const exportIconDeadline = Date.now() + exportIconTimeoutMs;
  let exportIcon = null;
  while (!exportIcon && Date.now() <= exportIconDeadline) {
    const transcriptState = await getState(sky, app);
    exportIcon = await locateVisualTemplate({
      screenshotUrl: transcriptState.screenshot?.url,
      templatePath: exportTemplatePath,
      threshold: exportMatchThreshold,
      iconOffset: exportIconOffset,
      sharp,
      searchFromRatio: exportSearchFromRatio,
      searchFromYRatio: exportSearchFromYRatio,
      searchToYRatio: exportSearchToYRatio,
      templateScale: exportTemplateScale,
    });
    if (!exportIcon) await sleep(Math.min(150, pollIntervalMs));
  }
  if (!exportIcon) {
    const latestTranscriptState = await getState(sky, app);
    const status = hasTranscriptGenerating(latestTranscriptState.text)
      ? "transcript_generating"
      : "export_icon_not_found";
    await ensureVideoSelection(options);
    return { title, status };
  }

  await sky.click({
    app,
    x: exportIcon.clickX / screenshotCoordinateScale,
    y: exportIcon.clickY / screenshotCoordinateScale,
  });
  const confirmationDeadline = Date.now() + exportConfirmationTimeoutMs;
  let exportConfirmed = false;
  while (Date.now() <= confirmationDeadline) {
    const afterExport = await getState(sky, app);
    if (hasExportConfirmation(afterExport.text)) {
      exportConfirmed = true;
      break;
    }
    await sleep(Math.min(100, pollIntervalMs));
  }
  if (!exportConfirmed) {
    return {
      title,
      status: "export_click_not_confirmed",
      exportMatchScore: Number(exportIcon.score.toFixed(2)),
    };
  }
  await ensureVideoSelection(options);

  return {
    title,
    status: "exported",
    returnedToVideo: true,
    exportMatchScore: Number(exportIcon.score.toFixed(2)),
  };
}

async function moveToNextSelection(options, previousTitle) {
  const {
    sky,
    app,
    navigationTimeoutMs,
    pollIntervalMs,
  } = options;
  await ensureVideoSelection(options);
  const deadline = Date.now() + navigationTimeoutMs;

  while (Date.now() <= deadline) {
    const state = await getState(sky, app);
    const entries = getSelectionEntries(state.text);
    const currentIndex = entries.findIndex((entry) => entry.current);

    if (currentIndex >= 0 && currentIndex + 1 < entries.length) {
      const target = entries[currentIndex + 1];
      try {
        await sky.click({ app, element_index: target.elementIndex });
      } catch {
        await sleep(pollIntervalMs);
        continue;
      }

      const titleDeadline = Date.now() + navigationTimeoutMs;
      while (Date.now() <= titleDeadline) {
        const after = await getState(sky, app);
        const newTitle = getCurrentTitle(after.text);
        if (newTitle === target.name) return { moved: true, title: newTitle };
        if (newTitle && newTitle !== previousTitle && newTitle !== target.name) {
          throw new Error(
            `选集保护触发：目标是“${target.name}”，实际打开了“${newTitle}”`,
          );
        }
        await sleep(pollIntervalMs);
      }
    } else if (currentIndex >= 0 && currentIndex === entries.length - 1) {
      // 当前项在三条选集的末尾时，短暂等待列表刷新出下一条。
      await sleep(pollIntervalMs);
      continue;
    }
    await sleep(pollIntervalMs);
  }
  return { moved: false, reason: "end_of_selection_or_timeout" };
}

async function saveReport(logPath, report) {
  if (!logPath) return;
  await mkdir(dirname(logPath), { recursive: true });
  await writeFile(logPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

export function validateRuntime(userOptions = {}, runtime = { platform: process.platform }) {
  const missing = [];
  if (runtime.platform !== "darwin") missing.push("macOS");
  if (typeof userOptions.sky?.get_app_state !== "function") missing.push("Computer Use sky.get_app_state");
  if (typeof userOptions.sky?.click !== "function") missing.push("Computer Use sky.click");
  if (typeof userOptions.sharp !== "function") missing.push("sharp");
  if (userOptions.app && userOptions.app !== DEFAULTS.app) {
    missing.push(`百度网盘 Mac 客户端 app=${DEFAULTS.app}`);
  }
  if (missing.length) {
    throw new Error(`运行前检查未通过：缺少或不兼容 ${missing.join("、")}。请先安装/授权后重试。`);
  }
  return { ok: true, platform: runtime.platform, app: userOptions.app || DEFAULTS.app };
}

/**
 * 从当前正在播放的视频开始，顺序处理到选集末尾。
 *
 * 运行前：用户应手动打开目标文件夹里的第一个待处理视频。
 * 重要：脚本不会暂停视频，也不会读取或点击“精选”区域。
 */
export async function runBaiduTranscriptBatch(userOptions) {
  if (!userOptions?.sky) throw new Error("必须传入 Computer Use 的 sky 对象");

  const options = { ...DEFAULTS, ...userOptions };
  validateRuntime(options);
  options.exportIconOffset = {
    ...DEFAULTS.exportIconOffset,
    ...(userOptions.exportIconOffset ?? {}),
  };

  const report = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    stopReason: null,
    results: [],
  };
  const seen = new Set();
  const notify = (event) => options.onProgress?.(event);

  try {
    for (let count = 0; count < options.maxVideos; count += 1) {
      const before = await getState(options.sky, options.app);
      const title = getCurrentTitle(before.text);
      if (!title) throw new Error("请先打开目标文件夹中的一个视频");
      if (seen.has(title)) {
        report.stopReason = "loop_detected";
        break;
      }
      seen.add(title);
      notify({ type: "processing", index: count + 1, title });

      let result;
      try {
        result = await processCurrentVideo(options);
      } catch (error) {
        result = {
          title,
          status: "error",
          error: error instanceof Error ? error.message : String(error),
        };
        try {
          await ensureVideoSelection(options);
        } catch (recoveryError) {
          report.stopReason = "error_recovery_failed";
          report.error = recoveryError instanceof Error
            ? recoveryError.message
            : String(recoveryError);
        }
      }
      report.results.push(result);
      notify({ type: "result", ...result });
      await saveReport(options.logPath, report);

      if (report.stopReason) break;

      if (count + 1 >= options.maxVideos) {
        report.stopReason = "max_videos_reached";
        break;
      }

      const next = await moveToNextSelection(options, title);
      if (!next.moved) {
        report.stopReason = next.reason;
        break;
      }
    }
    if (!report.stopReason) report.stopReason = "max_videos_reached";
  } catch (error) {
    report.stopReason = "error";
    report.error = error instanceof Error ? error.message : String(error);
  }

  report.finishedAt = new Date().toISOString();
  report.summary = {
    total: report.results.length,
    exported: report.results.filter((item) => item.status === "exported").length,
    transcriptNotVerified: report.results.filter(
      (item) => item.status === "transcript_not_verified",
    ).length,
    transcriptGenerating: report.results.filter(
      (item) => item.status === "transcript_generating",
    ).length,
    exportIconNotFound: report.results.filter(
      (item) => item.status === "export_icon_not_found",
    ).length,
    exportClickNotConfirmed: report.results.filter(
      (item) => item.status === "export_click_not_confirmed",
    ).length,
    errors: report.results.filter((item) => item.status === "error").length,
  };
  await saveReport(options.logPath, report);
  return report;
}

export const internals = {
  getCurrentTitle,
  getExactTextIndex,
  getVerifiedTranscriptTabIndex,
  getSelectionEntries,
  hasTranscriptFrame,
  hasExportConfirmation,
  hasTranscriptGenerating,
  locateVisualTemplate,
  normalizeFilename,
};
