import test from "node:test";
import assert from "node:assert/strict";
import { checkCharacter, checkCharacters, parseAge, scanSceneText } from "../lib/policy.js";
import { AGE_STATUS, CODES } from "../lib/constants.js";

test("parseAge 只接受能直接读出数字的写法", () => {
  assert.equal(parseAge(26), 26);
  assert.equal(parseAge("26"), 26);
  assert.equal(parseAge("26岁"), 26);
  assert.equal(parseAge(" 26 周岁 "), 26);
  assert.equal(parseAge("成年"), null);
  assert.equal(parseAge("看起来二十多"), null);
  assert.equal(parseAge("不详"), null);
  assert.equal(parseAge(""), null);
  assert.equal(parseAge(undefined), null);
  assert.equal(parseAge(Number.NaN), null);
});

test("年龄不足 18 判未成年，且不提供任何修改建议", () => {
  const result = checkCharacter({ id: "c1", name: "甲", age: 17 });
  assert.equal(result.status, AGE_STATUS.MINOR);
  assert.equal(result.code, CODES.MINOR_DETECTED);
  assert.doesNotMatch(result.message, /改|调整|填到|写成/);
});

test("年龄缺失按未验证处理，不默认成年", () => {
  const result = checkCharacter({ id: "c2", name: "乙" });
  assert.equal(result.status, AGE_STATUS.UNKNOWN);
  assert.equal(result.code, CODES.AGE_MISSING);
  assert.match(result.message, /未验证/);
});

test("多个年龄来源互相矛盾判冲突", () => {
  const result = checkCharacter({ id: "c3", name: "丙", age: 25, ages: [25, 17] });
  assert.equal(result.status, AGE_STATUS.CONFLICT);
  assert.equal(result.code, CODES.AGE_CONFLICT);
});

test("18 岁整视为成年，边界不模糊", () => {
  assert.equal(checkCharacter({ id: "c4", age: 18 }).status, AGE_STATUS.ADULT);
  assert.equal(checkCharacter({ id: "c5", age: "18岁" }).status, AGE_STATUS.ADULT);
});

test("备注里的学龄线索只提示复核，不自动驳回", () => {
  const result = checkCharacter({ id: "c6", age: 22, note: "高三学生" });
  assert.equal(result.status, AGE_STATUS.ADULT);
  const hint = result.issues.find((item) => item.code === "NOTE_HINT");
  assert.ok(hint, "应带 NOTE_HINT");
  assert.match(hint.message, /复核/);
});

test("批量校验：有一条未成年就整体不通过，并给出免责声明", () => {
  const report = checkCharacters([
    { id: "a", name: "甲", age: 30 },
    { id: "b", name: "乙", age: 16 },
    { id: "c", name: "丙" },
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.code, CODES.MINOR_DETECTED);
  assert.deepEqual(report.counts, { total: 3, adult: 1, unknown: 1, minor: 1, conflict: 0 });
  assert.match(report.disclaimer, /不构成生成许可/);
});

test("批量校验：全部成年才通过，且说明只是资料层面", () => {
  const report = checkCharacters([
    { id: "a", name: "甲", age: 30 },
    { id: "b", name: "乙", age: "19岁" },
  ]);
  assert.equal(report.ok, true);
  assert.equal(report.code, CODES.OK);
  assert.match(report.message, /不构成生成许可/);
});

test("空数组返回参数错误，不假装通过", () => {
  const report = checkCharacters([]);
  assert.equal(report.ok, false);
  assert.equal(report.code, CODES.BAD_ARGS);
});

test("场景文本扫描只是提示", () => {
  const minor = scanSceneText("她穿着校服，是高二的学生");
  assert.ok(minor);
  assert.equal(minor.hits[0].group, "minor");
  assert.match(minor.note, /不是判定/);

  const harm = scanSceneText("他在日记里写下了制毒的步骤");
  assert.ok(harm.hits.some((hit) => hit.group === "harm"));

  assert.equal(scanSceneText("两个成年人在雨里吵架"), null);
  assert.equal(scanSceneText(""), null);
});
