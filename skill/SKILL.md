---
name: baidu-transcript-export
description: Batch-export generated transcripts for every video in the currently open Baidu Netdisk Mac folder. Use when the user asks to 导出文稿、批量导出视频文稿、处理当前百度网盘文件夹、继续导出剩余文稿, or retry videos whose transcript/export was not ready.
---

# 百度网盘视频文稿导出

> 当前正式支持路径：macOS + 百度网盘 Mac 客户端 + 具备 Computer Use 的 Codex Desktop。其他 Agent 的安装入口属于实验性兼容，不能据此推断桌面执行可用。

Use an available macOS Computer Use capability. This workflow operates the Baidu Netdisk Mac client; do not replace it with browser automation.

## Capability check

Before any UI action, verify that the current Agent can inspect a macOS app state, read screenshots or accessibility text, and click elements or coordinates. If these capabilities are unavailable, explain that installation succeeded but desktop execution requires a Computer Use-enabled Agent; do not claim to have exported anything.

### Codex Desktop adapter

1. Read and follow the available `computer-use:computer-use` skill.
2. Use `node_repl` plus the plugin-owned Computer Use runtime for Mac interaction.
3. Import `sharp` dynamically, adding the bundled workspace dependency directory when needed.
4. Import `scripts/baidu-transcript-batch.mjs` by absolute `file://` URL. Pass `sky`, `sharp`, and app bundle ID `com.baidu.BaiduNetdisk-mac`.
5. Before processing, run the exported `validateRuntime({ sky, sharp, app })` preflight. If it fails, stop and show the missing capability; do not start a partial batch.

### Other Computer Use-enabled Agents

Follow the same verified workflow and click boundaries below using the Agent's native desktop-control tool. Treat `scripts/baidu-transcript-batch.mjs` as the tested Codex adapter and behavioral reference; do not assume its `sky` dependency exists outside Codex.

## Choose the correct starting video

For a request covering the whole current folder, start at the beginning of the player sequence, not merely the currently visible or selected video.

- If the file-list window is open, inspect the accessibility tree, scroll the file list to its bottom when the folder is sorted in descending numeric order, refresh state, and open the lowest/first lesson video. The player sequence normally advances upward numerically (01 → 02 → 03...).
- If a player is already open mid-sequence, inspect `选集 查看全部`. If the current item is not the first lesson, close only the player window, return to the same folder, and open the first lesson.
- Refresh app state immediately before every accessibility-index click. Never reuse stale indices.
- Ignore folders and non-video files when selecting the starting item.

## Run the Codex batch adapter

Create a report path under the current task's `outputs/` directory, then call:

```js
await batch.runBaiduTranscriptBatch({
  sky,
  sharp,
  app: "com.baidu.BaiduNetdisk-mac",
  maxVideos: 200,
  logPath: reportPath,
  onProgress: (event) => nodeRepl.write(`${JSON.stringify(event)}\n`),
});
```

Use a long enough tool timeout for the folder size and keep the user updated at least once per minute. Do not pause the video and do not wait for video buffering.

## Non-negotiable click boundaries

- Treat only entries between `选集 查看全部` and `精选` as videos in scope.
- Never click anything in `精选`.
- Open `文稿` only when both checks pass: the complete five-tab visual template matches, and accessibility text contains the ordered sequence `视频、笔记、AI看、课件、文稿`.
- Confirm the `aidraft?fsid=` frame before locating export controls.
- Match the combined export-and-copy template and click its left icon. Never click the right copy icon.
- Count success only after accessibility text contains `正在导出至视频所在文件夹` or `已导出至视频所在文件夹`.

## Interpret results

- `exported`: Baidu showed its export confirmation. This is a UI confirmation, not proof that a file has been independently inspected; if the host can inspect the destination folder, perform that check before reporting the file as ready.
- `transcript_generating`: Baidu reports `文稿生成中` or an estimated 5–20 minute wait. Continue processing other videos and report this item as pending; retry it later if the user asks to finish pending items.
- `transcript_not_verified`: the five-tab transcript entry or the transcript frame did not become available. Do not guess-click.
- `export_icon_not_found`: no trustworthy export/copy toolbar match appeared.
- `export_click_not_confirmed`: a click occurred but Baidu did not show its export confirmation. Do not report success.

At completion, report totals for exported, generating, unverified, icon-not-found, and unconfirmed items. Link the JSON report when it is saved in the task's user-facing `outputs/` directory.
