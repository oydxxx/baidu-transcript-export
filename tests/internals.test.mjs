import assert from "node:assert/strict";
import { internals, validateRuntime } from "../skill/scripts/baidu-transcript-batch.mjs";

const playerState = `
5 container 09 测试视频 .mp4
15 文本 视频
16 文本 笔记
17 文本 AI看
18 文本 课件
19 文本 文稿
33 text 选集 查看全部
37 文本 08 上一节.mp4
42 文本 09 测试视频.mp4
43 文本 正在播放
47 文本 10 下一节.mp4
49 文本 精选
53 文本 推荐视频.mp4
`;

assert.equal(internals.getCurrentTitle(playerState), "09 测试视频.mp4");
assert.equal(internals.getVerifiedTranscriptTabIndex(playerState), 19);
assert.deepEqual(internals.getSelectionEntries(playerState), [
  { elementIndex: 37, name: "08 上一节.mp4", current: false },
  { elementIndex: 42, name: "09 测试视频.mp4", current: true },
  { elementIndex: 47, name: "10 下一节.mp4", current: false },
]);
assert.equal(
  internals.getSelectionEntries(playerState).some(({ name }) => name === "推荐视频.mp4"),
  false,
);
assert.equal(internals.hasTranscriptFrame("aidraft?fsid=123"), true);
assert.equal(internals.hasTranscriptGenerating("文稿生成中，预计需要 5-20 分钟"), true);
assert.equal(internals.hasExportConfirmation("正在导出至视频所在文件夹"), true);

const fakeSky = { get_app_state() {}, click() {} };
assert.deepEqual(
  validateRuntime({ sky: fakeSky, sharp() {}, app: "com.baidu.BaiduNetdisk-mac" }, { platform: "darwin" }),
  { ok: true, platform: "darwin", app: "com.baidu.BaiduNetdisk-mac" },
);
assert.throws(
  () => validateRuntime({ sky: fakeSky, sharp() {} }, { platform: "linux" }),
  /运行前检查未通过.*macOS/,
);

console.log("All tests passed.");
