import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSamples, compileBrief, splitSentences, topBigrams } from "../lib/style.js";

const SAMPLE_A = [
  "雨停在她肩上的时候，他没有说话。她侧过脸，睫毛上还挂着水。",
  "“你冷吗？”他问。她把外套拉紧了一点，摇了摇头。",
  "街灯把两个人的影子拉得很长，风从领口灌进来，凉的，像一只手贴着皮肤。",
].join("\n");

const SAMPLE_B = [
  "他的手指停在她的下颌，慢慢往上，碰到唇角的时候停了一下，然后吻了下去。",
  "她呼吸乱了，胸口起伏，皮肤发烫。空气里是她身上的味道，甜的，混着一点汗。",
  "过了很久，她才把额头靠在他肩上，声音很轻：“别走。”",
].join("\n");

test("splitSentences 按中英文句末标点切句", () => {
  const sentences = splitSentences("第一句。第二句！第三句？OK…");
  assert.equal(sentences.length, 4);
  assert.equal(sentences[0], "第一句");
});

test("topBigrams 过滤虚词和标点，只留高频 2-gram", () => {
  const grams = topBigrams("手指 finger 手指 她的手 手指 她的手指 手指", 5);
  assert.ok(grams.length > 0);
  assert.ok(grams.every((item) => !/[\s\p{P}\p{N}]/u.test(item.gram)));
  assert.ok(grams.every((item) => item.count >= 2));
});

test("analyzeSamples 产出可解释指标", () => {
  const metrics = analyzeSamples([
    { name: "a.txt", text: SAMPLE_A },
    { name: "b.txt", text: SAMPLE_B },
  ]);
  assert.ok(metrics.chars > 100);
  assert.ok(metrics.sentences >= 6);
  assert.ok(metrics.avgSentenceLen > 0);
  assert.ok(metrics.dialogueRatio > 0, "样本带引号对话，占比应大于 0");
  assert.ok(metrics.dialogueRatio < 1);
  assert.equal(metrics.samples.length, 2);
  assert.equal(metrics.schemaVersion, 1);
  assert.ok(metrics.senses.tactile > 0, "样本含触觉词");
  assert.ok(metrics.topBigrams.length > 0);
});

test("直白度建议随亲密度线索上升", () => {
  const soft = analyzeSamples([{ text: SAMPLE_A }]);
  const strong = analyzeSamples([{ text: SAMPLE_B }]);
  const rank = { L1: 0, L2: 1, L3: 2, L4: 3 };
  assert.ok(rank[strong.suggestedTier] >= rank[soft.suggestedTier]);
});

test("compileBrief 只描述写法：有结构、有限长、不含原文句子", () => {
  const metrics = analyzeSamples([{ text: SAMPLE_A }, { text: SAMPLE_B }]);
  const brief = compileBrief(metrics);
  assert.ok(brief.length > 60);
  assert.ok(brief.length <= 600, `简报必须 ≤600 字，实际 ${brief.length}`);
  assert.match(brief, /写作参考/);
  assert.match(brief, /写法参考/);
  // 不照抄原文：原句不应整句出现在简报里
  assert.ok(!brief.includes("雨停在她肩上的时候"));
  assert.ok(!brief.includes("她呼吸乱了"));
});

test("空样本返回空简报，不伪造", () => {
  assert.equal(compileBrief(analyzeSamples([])), "");
  assert.equal(compileBrief(null), "");
});

test("超长简报按 limit 截断并加省略号", () => {
  const metrics = analyzeSamples([{ text: SAMPLE_A + SAMPLE_B }]);
  const brief = compileBrief(metrics, { limit: 40 });
  assert.ok(brief.length <= 40);
  assert.ok(brief.endsWith("…"));
});
