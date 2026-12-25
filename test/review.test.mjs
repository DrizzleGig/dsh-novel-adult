import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSamples, compileBrief } from "../lib/style.js";
import { styleSummary, compareWriting } from "../lib/review.js";

const analyze = text => analyzeSamples([{ text }]);
const sample = analyze(("他没有回答。“我在听，我一直在听。”\n").repeat(20));

test("引号不产生空句，叙述人称排除对白与复数重复命中", () => {
  assert.equal(analyze("“我来。”").sentences, 1);
  assert.equal(sample.person.firstPerson, 0);
  assert.equal(styleSummary(sample).person, "第三人称较多");
  assert.equal(analyze("我们去码头。").person.firstPerson, 166.7);
  assert.equal(styleSummary(analyze("雨停了。")).person, "线索不足");
  assert.match(compileBrief(analyze("雨停了。")), /人称线索不足/);
});

test("短片段、未配对引号、旧算法、抽样不足均有提示", () => {
  const brief = compareWriting(sample, "我回来了。");
  assert.equal(brief.uncertain, true);
  assert.ok(brief.rows.every(r => !r.advice));
  const odd = styleSummary(analyze("“我来。我走。"));
  assert.ok(odd.unpaired);
  assert.ok(!odd.hints.some(([name]) => ["对话", "人称"].includes(name)));
  assert.equal(compareWriting(sample, "“我来。").rows.find(r => r.key === "dialogueRatio").unreliable, true);
  const legacy = styleSummary({ ...sample, algorithmVersion: "1.0.0", sampleCoverage: 0.32 });
  assert.equal(legacy.coverage, 32);
  assert.match(legacy.warnings.join(""), /旧版.*抽样/);
});

test("对比数值和人称差异可复算，返回值不含原句、高频词或总分", () => {
  const report = compareWriting(sample, "我守在塔楼顶上，等待着远处海平线上最后一点金色的光退去。\n".repeat(12));
  const dialogue = report.rows.find(r => r.key === "dialogueRatio");
  assert.equal(dialogue.delta, -dialogue.value);
  assert.ok(dialogue.advice);
  assert.ok(report.rows.find(r => r.key === "avgSentenceLen").advice);
  assert.match(report.warnings.join(""), /切换视角/);
  assert.doesNotMatch(JSON.stringify(report), /塔楼|topBigrams|score/);
  assert.equal(compareWriting(sample, "他没有回答。“我在听，我一直在听。”\n".repeat(20)).rows.every(r => !r.delta && !r.advice), true);
});

test("缺失样本与无效输入被拒绝，边界长度可用", () => {
  assert.equal(styleSummary(null), null);
  assert.equal(styleSummary({ ...sample, person: {} }), null);
  for (const input of [null, " ", "字".repeat(50001)]) {
    assert.throws(() => compareWriting(sample, input), { code: "BAD_ARGS" });
  }
  assert.throws(() => compareWriting(null, "测试"), { code: "BAD_ARGS" });
  assert.equal(compareWriting(sample, "字".repeat(50000)).chars, 50000);
});
