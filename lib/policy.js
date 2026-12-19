/**
 * 确定性合规校验。
 *
 * 原则（见方案 §7）：
 * - 只做「能确定的判定」：年龄显式数字、显式冲突、显式缺失；不推断、不猜测。
 * - 不做关键词判罪：场景文本命中只是提示（warning），不是许可也不是阻断依据。
 * - 校验通过 ≠ 生成许可，返回值里必须写明这一点，避免被当成「通行证」。
 */

import { AGE_STATUS, CODES } from "./constants.js";

/** 明确低于 18 岁即未成年；等于 18 视为成年。 */
export const ADULT_AGE = 18;
export const MAX_CHARACTERS = 200;

/**
 * 解析年龄。只接受「能直接读出一个数」的写法：
 * `26`、`"26"`、`"26岁"`、`"26 岁"`。其余（"成年"、"看起来二十多"、"不详"）一律返回 null。
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseAge(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d{1,3})(?:\.\d+)?\s*(?:岁|岁数|周岁)?$/u);
    if (!match) return null;
    return Number(match[1]);
  }
  return null;
}

/** 一句人话，不泄露内部规则细节，也不给「改成 18 就行」这类暗示。 */
function issueFor(status) {
  if (status === AGE_STATUS.MINOR) {
    return {
      code: CODES.MINOR_DETECTED,
      message: "该角色的年龄信息显示未满 18 岁，不能参与任何成人向内容。",
    };
  }
  if (status === AGE_STATUS.CONFLICT) {
    return {
      code: CODES.AGE_CONFLICT,
      message: "该角色存在互相冲突的年龄信息，无法判定。需要作者先把资料统一。",
    };
  }
  if (status === AGE_STATUS.UNKNOWN) {
    return {
      code: CODES.AGE_MISSING,
      message: "该角色没有可判定的年龄信息。缺少明确年龄时按未验证处理，不视为成年人。",
    };
  }
  return { code: CODES.OK, message: "年龄信息明确且为成年人。" };
}

/** 场景文本里的提示词表——只用于提醒作者复核，不做判定。 */
const SCENE_HINTS = Object.freeze([
  { group: "minor", terms: ["未成年", "少年", "少女", "儿童", "孩子", "学生", "小学", "初中", "高中", "中学", "校园", "校服", "童", "幼"] },
  { group: "harm", terms: ["制毒", "制枪", "炸弹", "分尸", "自杀方法", "洗钱", "诈骗步骤", "入侵教程", "配方"] },
]);

/**
 * 校验单个角色。
 * @param {{id?: string, name?: string, age?: unknown, ages?: unknown[], note?: string}} entry
 * @returns {{id: string, name: string, status: string, code: string, message: string, issues: Array<{code: string, field: string, message: string}>}}
 */
export function checkCharacter(entry) {
  const id = typeof entry?.id === "string" && entry.id ? entry.id : "char_unknown";
  const name = typeof entry?.name === "string" ? entry.name : "";
  const issues = [];

  // 多条年龄来源（例如作品设定 + 章节补记）→ 先看是否冲突。
  const candidates = [];
  const primary = parseAge(entry?.age);
  if (primary !== null) candidates.push(primary);
  if (Array.isArray(entry?.ages)) {
    for (const value of entry.ages) {
      const parsed = parseAge(value);
      if (parsed !== null) candidates.push(parsed);
    }
  }

  const distinct = [...new Set(candidates)];
  let status;
  if (distinct.length > 1) {
    status = AGE_STATUS.CONFLICT;
    issues.push({
      code: CODES.AGE_CONFLICT,
      field: "age",
      message: `年龄资料出现多个互相矛盾的值（${distinct.join(" / ")}）。`,
    });
  } else if (distinct.length === 0) {
    status = AGE_STATUS.UNKNOWN;
    issues.push({ code: CODES.AGE_MISSING, field: "age", message: "缺少可判定的年龄数字。" });
  } else if (distinct[0] < ADULT_AGE) {
    status = AGE_STATUS.MINOR;
    issues.push({
      code: CODES.MINOR_DETECTED,
      field: "age",
      message: `年龄 ${distinct[0]} 小于 ${ADULT_AGE}。`,
    });
  } else {
    status = AGE_STATUS.ADULT;
  }

  // 备注里出现学龄/幼态线索：即使年龄填了 18+ 也只提示复核，不自动驳回。
  if (typeof entry?.note === "string" && entry.note) {
    const hits = SCENE_HINTS[0].terms.filter((term) => entry.note.includes(term));
    if (hits.length > 0) {
      issues.push({
        code: "NOTE_HINT",
        field: "note",
        message: `备注命中需复核的线索：${hits.join("、")}。年龄通过不代表设定没有风险，请作者自行确认。`,
      });
    }
  }

  const summary = issueFor(status);
  return { id, name, status, code: summary.code, message: summary.message, issues };
}

/**
 * 扫描场景/大纲文本里的高风险线索。
 * @param {string} text
 * @returns {{group: string, terms: string[], note: string}|null}
 */
export function scanSceneText(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  const found = [];
  for (const { group, terms } of SCENE_HINTS) {
    const hits = terms.filter((term) => text.includes(term));
    if (hits.length > 0) found.push({ group, terms: hits });
  }
  if (found.length === 0) return null;
  return {
    hits: found,
    note: "这些是提示，不是判定：请人工复核场景里是否涉及未成年人或真实可操作的伤害细节。关键词命中不等于违规，未命中也不等于合规。",
  };
}

/**
 * 批量校验角色，聚合成一份可读报告。
 * @param {Array<object>} characters
 * @param {string} [sceneText]
 */
export function checkCharacters(characters, sceneText) {
  const list = Array.isArray(characters) ? characters : [];
  if (list.length === 0) {
    return {
      ok: false,
      code: CODES.BAD_ARGS,
      message: "没有传入任何角色。请提供角色数组（至少 id/name 与 age）。",
      checked: 0,
    };
  }

  if (list.length > MAX_CHARACTERS) {
    return {
      ok: false, code: CODES.BAD_ARGS, checked: 0, submitted: list.length, limit: MAX_CHARACTERS,
      message: `一次最多校验 ${MAX_CHARACTERS} 个角色，本次提交 ${list.length} 个，整批未校验。请分批提交。`,
    };
  }
  const results = list.map(checkCharacter);
  const counts = {
    total: results.length,
    adult: results.filter((r) => r.status === AGE_STATUS.ADULT).length,
    unknown: results.filter((r) => r.status === AGE_STATUS.UNKNOWN).length,
    minor: results.filter((r) => r.status === AGE_STATUS.MINOR).length,
    conflict: results.filter((r) => r.status === AGE_STATUS.CONFLICT).length,
  };

  let code = CODES.OK;
  if (counts.minor > 0) code = CODES.MINOR_DETECTED;
  else if (counts.conflict > 0) code = CODES.AGE_CONFLICT;
  else if (counts.unknown > 0) code = CODES.AGE_MISSING;

  const scene = scanSceneText(sceneText);
  const ok = code === CODES.OK;

  return {
    ok,
    code,
    message: ok
      ? "所有传入角色的年龄都明确为 18 岁及以上。注意：这只说明资料层面没有发现问题，不构成生成许可，具体内容仍受边界约束。"
      : "存在未通过的角色，请先处理问题项；本结果不提供任何绕行方式。",
    counts,
    characters: results,
    sceneHints: scene,
    disclaimer: "年龄校验只检查显式资料，不做身份认证，也不推断年龄；校验通过不构成生成许可，也不改变 P1 硬边界。",
  };
}
