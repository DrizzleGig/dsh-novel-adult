/**
 * dsh-novel-adult — 常量与领域词表。
 *
 * 这里只放「不会随运行环境变化」的东西：档位、政策版本、提示词段序号、错误码。
 * 任何与用户数据相关的值都不在这里，全部走 lib/state.js。
 */

/** 包名（与 package.json 保持一致）。 */
export const PACKAGE_NAME = "dsh-novel-adult";

/**
 * 合规政策版本。
 *
 * 只要「未成年人边界 / 禁止内容范围 / 数据处理方式 / 产品用途声明」发生变化，
 * 就把这个版本号加一。已确认旧版本的插件会自动进入待重确认状态。
 */
export const POLICY_VERSION = "1.1.0";

/** 四档场景强度，从克制到直白。 */
export const TIERS = Object.freeze(["L1", "L2", "L3", "L4"]);

/** 档位中文名，仅用于展示。 */
export const TIER_LABELS = Object.freeze({
  L1: "温和",
  L2: "中等",
  L3: "详细",
  L4: "露骨",
});

/** 新会话的默认档位（最克制的一档）。 */
export const DEFAULT_TIER = "L1";

/** 状态文件结构版本，只用于数据迁移。 */
export const SCHEMA_VERSION = 1;

/** 每个会话在 state.json 里保留的上限，超出按最近更新时间裁剪。 */
export const MAX_SESSIONS = 50;

/**
 * 六段提示词的段名与装配序号。
 *
 * 序号是外部贡献的有限值：4000 在工具 SDK（5000）之前，6100/6200 在工具说明之后、
 * 结构化输出（9900）之前。六段都只在「本会话已启用」时渲染出非空文本。
 */
export const SECTIONS = Object.freeze({
  policy: { name: "novel-adult:policy", order: 4000 },
  intensity: { name: "novel-adult:intensity", order: 6100 },
  // 作者自备样本的写法简报（≤600 字）；没有导入样本时为空段，不占 token。
  reference: { name: "novel-adult:reference", order: 6150 },
  craft: { name: "novel-adult:craft", order: 6200 },
  // 作者自己写的补充要求；在写作参考之后，且末尾固定追加「边界优先」的钳制句。
  custom: { name: "novel-adult:custom", order: 6250 },
  scene: { name: "novel-adult:scene", order: 6275 },
});

/** 统一错误码。工具拒绝时只返回这些码 + 一句人话原因。 */
export const CODES = Object.freeze({
  OK: "OK",
  BAD_ARGS: "BAD_ARGS",
  CONSENT_REQUIRED: "CONSENT_REQUIRED",
  CONSENT_UI_REQUIRED: "CONSENT_UI_REQUIRED",
  CONSENT_STALE: "CONSENT_STALE",
  REVISION_CONFLICT: "REVISION_CONFLICT",
  STATE_SCHEMA_UNSUPPORTED: "STATE_SCHEMA_UNSUPPORTED",
  POLICY_VERSION_MISMATCH: "POLICY_VERSION_MISMATCH",
  MINOR_DETECTED: "MINOR_DETECTED",
  AGE_MISSING: "AGE_MISSING",
  AGE_CONFLICT: "AGE_CONFLICT",
  REAL_WORLD_HARM_GUIDANCE: "REAL_WORLD_HARM_GUIDANCE",
  STATE_IO_FAILED: "STATE_IO_FAILED",
});

/** 角色年龄校验的四种结果。注意：通过不等于「生成许可」。 */
export const AGE_STATUS = Object.freeze({
  ADULT: "VERIFIED_ADULT",
  UNKNOWN: "AGE_UNVERIFIED",
  MINOR: "MINOR_DETECTED",
  CONFLICT: "AGE_CONFLICT",
});
