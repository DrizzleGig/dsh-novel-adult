import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeSamples, compileBrief, MAX_SAMPLE_CHARS, ALGORITHM_VERSION } from "../lib/style.js";

/** 造一段指定长度的中文文本。 */
function longText(chars) {
  const unit = "他在雨里走了很久。她没有说话。";
  return unit.repeat(Math.ceil(chars / [...unit].length)).slice(0, chars);
}

test("指标带算法版本，便于解释「为什么和上次不一样」", () => {
  const metrics = analyzeSamples([{ text: "他在雨里走了很久。她没有说话。" }]);
  assert.equal(metrics.algorithmVersion, ALGORITHM_VERSION);
  assert.equal(metrics.sampleCoverage, 1);
});

test("超长样本按固定窗口采样，覆盖率下降且结果可复现", () => {
  const text = longText(MAX_SAMPLE_CHARS + 50_000);
  const a = analyzeSamples([{ text }]);
  const b = analyzeSamples([{ text }]);
  assert.ok(a.chars <= MAX_SAMPLE_CHARS * 1.2, `采样后字数应受控，实际 ${a.chars}`);
  assert.ok(a.sampleCoverage < 1, "超过上限时覆盖率必须小于 1");
  assert.deepEqual(a, b, "同一输入必须得到同一结果（无随机）");
});

test("中位句长与 P90 单调且合理", () => {
  const metrics = analyzeSamples([{ text: "短。中等长度的句子。这是一个相当长的句子，用来把 P90 拉高一些，看看分布。" }]);
  assert.ok(metrics.medianSentenceLen > 0);
  assert.ok(metrics.p90SentenceLen >= metrics.medianSentenceLen, "P90 不应小于中位数");
});

test("引号不配对会被标记", () => {
  const ok = analyzeSamples([{ text: "“你冷吗？”他问。" }]);
  assert.equal(ok.unpairedQuotes, false);
  const bad = analyzeSamples([{ text: "“你冷吗？他问。" }]);
  assert.equal(bad.unpairedQuotes, true);
});

test("简报里体现中位句长与采样覆盖，并提示引号问题", () => {
  const text = longText(MAX_SAMPLE_CHARS + 10_000) + "“没闭合";
  const metrics = analyzeSamples([{ text }]);
  const brief = compileBrief(metrics);
  assert.match(brief, /中位/);
  assert.match(brief, /采样/);
  assert.match(brief, /引号不配对/);
  assert.ok(brief.length <= 600);
});

/* ---------- 导入层：编码与二进制 ---------- */

async function remoteWithTemp() {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "adult-import-"));
  const { makeStore } = await import("./helpers.mjs");
  const { runtime } = await import("../lib/runtime.js");
  const { createSessionRegistry } = await import("../lib/sessions.js");
  const { default: AdultPanelRemote } = await import("../lib/remote.js");
  const { termsHash } = await import("../lib/consent.js");
  const { store } = makeStore();
  runtime.store = store;
  runtime.sessions = createSessionRegistry();
  const ctx = {
    agents: { get: (id) => (id === "s1" ? { session: { id }, ctx: {} } : undefined) },
    workingDirectory: { async ensure() { return workspace; } },
    typert: { register() {} },
    provide() {},
  };
  const remote = new AdultPanelRemote(ctx);
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });
  return { remote, workspace };
}

test("二进制文件被拒绝，不当成文本统计", async () => {
  const { remote, workspace } = await remoteWithTemp();
  const file = path.join(workspace, "bin.dat");
  await writeFile(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
  await assert.rejects(
    () => remote.importSamples("s1", { profileId: "main", paths: [file] }),
    (error) => error.code === "UNSUPPORTED_FILE",
  );
  await rm(workspace, { recursive: true, force: true });
});

test("非 UTF-8 文本要求用户转码，不静默替换乱码", async () => {
  const { remote, workspace } = await remoteWithTemp();
  const file = path.join(workspace, "gbk.txt");
  // GBK 编码的「中文」两字
  await writeFile(file, Buffer.from([0xd6, 0xd0, 0xce, 0xc4]));
  await assert.rejects(
    () => remote.importSamples("s1", { profileId: "main", paths: [file] }),
    (error) => error.code === "ENCODING_REQUIRED",
  );
  await rm(workspace, { recursive: true, force: true });
});

test("带 BOM 的 UTF-8 正常导入，BOM 不进统计", async () => {
  const { remote, workspace } = await remoteWithTemp();
  const file = path.join(workspace, "bom.txt");
  await writeFile(file, `\uFEFF${"他在雨里走了很久。".repeat(20)}`, "utf8");
  const result = await remote.importSamples("s1", { profileId: "main", paths: [file] });
  assert.ok(result.profileBrief.length > 20);
  assert.equal(result.profileBrief.includes("\uFEFF"), false, "BOM 不应该出现在简报里");
  await rm(workspace, { recursive: true, force: true });
});
