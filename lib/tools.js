/**
 * 四个工具：查状态、确认、开关档位、角色年龄校验。
 *
 * 设计约束：
 * - 工具是设备级注册（所有会话可见，和六个小说插件同风格），但**只改调用它的那个 Agent**：
 *   先用 `exec.agent` 找 Agent 实例对应的模式对象，再退回 sessionId 兜底。
 * - 拒绝走统一结构：{ ok:false, code, message }，不给「怎么绕过」的暗示。
 * - 任何会改状态的操作，都要先过确认门禁与政策版本。
 * - 提交顺序固定：先写盘 → 成功后再广播到内存里的所有同名会话 Agent，
 *   避免「磁盘已改、提示词还读旧对象」的窗口；写盘失败则内存一个字都不动。
 */

import { CODES, DEFAULT_TIER, POLICY_VERSION, TIER_LABELS, TIERS } from "./constants.js";
import { effectiveMode, policyBlocked } from "./state.js";
import { checkCharacters } from "./policy.js";

/** 统一输出声明：结构化的 canonical 值 + 渲染成可读文本。 */
const output = {
  schema: { type: "object", additionalProperties: true },
  render: (_args, value) => [
    { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) },
  ],
};

function ok(code, message, extra = {}) {
  return { ok: true, code, message, ...extra };
}

function denied(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

/** 从执行上下文里取当前 Agent 与会话 id。 */
function contextOf(exec) {
  const agent = exec?.agent ?? null;
  const raw = agent?.session?.id ?? agent?.sessionId ?? "";
  return { agent, sessionId: typeof raw === "string" ? raw : String(raw ?? "") };
}

/** 暴露给工具的档位文案，避免模型编造档位。 */
function tierTable() {
  return TIERS.map((tier) => `${tier}=${TIER_LABELS[tier]}`).join(" / ");
}

/**
 * 构造工具定义列表。
 * @param {object} deps
 * @param {ReturnType<import('./state.js').createStore>} deps.store 状态仓库。
 * @param {ReturnType<import('./sessions.js').createSessionRegistry>} deps.sessions 会话注册表。
 * @param {{get: () => string|null}} [deps.lastStateError] 最近一次状态读取失败的说明（诊断用）。
 */
export function buildTools({ store, sessions, lastStateError, panelProbe }) {
  /**
   * 取/建立当前 Agent 的可变模式对象。
   * 保证工具改的就是该 Agent 提示词段读的那一份；找不到就按磁盘状态补一份。
   */
  async function liveMode(agent, sessionId) {
    const existing = sessions.resolve(agent, sessionId);
    if (existing) return existing;
    const state = await store.read();
    const effective = effectiveMode(state, sessionId);
    const live = {
      enabled: effective.enabled,
      tier: effective.tier,
      blocked: effective.blocked,
      revision: Number(state.revision ?? 0),
    };
    sessions.register(agent, sessionId, live);
    return live;
  }

  /** 生成状态描述，工具与面板都用它。 */
  function describe(state, sessionId, live) {
    const blocked = policyBlocked(state);
    return {
      sessionId: sessionId || null,
      enabled: live.enabled === true && live.blocked !== true,
      tier: live.tier,
      tierLabel: TIER_LABELS[live.tier] ?? live.tier,
      blocked,
      blockReason: blocked
        ? state.unsupported
          ? "state.schemaVersion 高于本插件支持的版本，请升级插件。"
          : !state.consent.accepted
            ? "尚未完成首次确认。"
            : "合规政策版本已更新，需要重新确认。"
        : null,
      consent: {
        accepted: state.consent.accepted === true,
        policyVersion: state.consent.policyVersion,
        acceptedAt: state.consent.acceptedAt,
      },
      policyVersion: POLICY_VERSION,
      stateRevision: Number(state.revision ?? 0),
      modeRevision: typeof live.revision === "number" ? live.revision : null,
      defaults: state.defaults,
      stateFile: store.file,
      stateError: lastStateError?.get?.() ?? null,
      // 面板服务（lib/remote.js）是否已在宿主里注册并可见。客户端握手另有一步，这里只证 Host 侧。
      panelRegistered: typeof panelProbe === "function" ? panelProbe() === true : null,
      tiers: tierTable(),
      note: "模式按会话隔离：这里的开关与档位只影响当前会话，不影响同一设备上的其它会话。",
    };
  }

  const tools = [];

  // —— 1. 查状态 ——
  tools.push({
    name: "adult_status",
    description:
      "查询「成人向文学创作模式」的当前状态：本会话是否启用、档位、首次确认是否完成、合规政策版本、默认值。只读，不改开关；若发现政策已失效，会同步把本会话的内存态标成阻断。首次接触这个插件时先调它。",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    output,
    execute: async (_args, exec) => {
      try {
        const { agent, sessionId } = contextOf(exec);
        const state = await store.read();
        const live = await liveMode(agent, sessionId);
        // 状态是权威：读到这里发现被阻断，就把所有已登记会话的内存态一起标掉，
        // 插件升级换政策版本后，不必等 Agent 重建也能停止注入。
        const blocked = policyBlocked(state);
        if (blocked && live.blocked !== true) sessions.broadcastAll({ blocked: true });
        else if (!blocked && live.blocked === true) sessions.broadcastAll({ blocked: false });
        return ok(CODES.OK, "已读取成人写作模式状态。", describe(state, sessionId, live));
      } catch (error) {
        return denied(CODES.STATE_IO_FAILED, `读取状态失败：${error?.message ?? error}`);
      }
    },
  });

  // —— 2. 首次确认 ——
  tools.push({
    name: "adult_consent",
    description:
      "查询/撤销首次使用确认。**接受确认只能由作者在右栏「认证」页自己勾选完成**——模型不能代签，accepted=true 会被拒绝并返回 CONSENT_UI_REQUIRED。accepted=false 会撤销确认并关闭所有已启用会话。",
    parameters: {
      type: "object",
      properties: {
        accepted: { type: "boolean", description: "true=作者已明确同意；false=撤销确认" },
        note: { type: "string", description: "可选：记录作者原话或确认方式，便于日后核对" },
      },
      required: ["accepted"],
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      if (typeof args?.accepted !== "boolean") {
        return denied(CODES.BAD_ARGS, "accepted 必须是布尔值。");
      }
      if (args.accepted) {
        // 安全闸：确认是作者本人的动作，工具无权代签（否则一句"同意"就能过门禁）。
        return denied(
          CODES.CONSENT_UI_REQUIRED,
          "首次确认需要作者在右栏面板「认证」页亲自勾选；工具不能代替作者确认。请把面板打开，或让作者自己点确认。",
          { policyVersion: POLICY_VERSION },
        );
      }
      try {
        const { agent, sessionId } = contextOf(exec);
        const now = new Date().toISOString();
        const state = await store.update((draft) => {
          {
            draft.consent = {
              accepted: false,
              policyVersion: null,
              termsVersion: null,
              termsHash: null,
              acceptedAt: null,
              revokedAt: now,
            };
            // 撤销确认：所有会话一起关掉，不能只关当前这个。
            draft.defaults = { ...draft.defaults, enabled: false };
            for (const [id, entry] of Object.entries(draft.sessions ?? {})) {
              draft.sessions[id] = { ...entry, enabled: false };
            }
          }
          return draft;
        }, { keep: [sessionId] });

        // 写盘成功后才动内存。
        if (args.accepted) sessions.broadcastAll({ blocked: false });
        else sessions.broadcastAll({ enabled: false, blocked: true });

        const live = await liveMode(agent, sessionId);
        live.revision = Number(state.revision ?? 0);
        if (!args.accepted) live.enabled = false;
        return ok(
          CODES.OK,
          args.accepted ? "已记录首次确认。" : "已撤销确认，所有会话的成人写作模式已关闭。",
          describe(state, sessionId, live),
        );
      } catch (error) {
        return denied(CODES.STATE_IO_FAILED, `写入确认状态失败：${error?.message ?? error}`);
      }
    },
  });

  // —— 3. 开关与切档 ——
  tools.push({
    name: "adult_mode",
    description:
      "启用/关闭本会话的成人写作模式，或切换场景强度档位。档位：" +
      tierTable() +
      "。开关与档位只作用于**调用它的这个会话**；下一次模型步骤就会按新档位装配提示词，当前步骤不回溯。未完成首次确认（adult_consent）时会被拒绝。L4 只是叙事强度偏好，不是审核权限。",
    parameters: {
      type: "object",
      properties: {
        enabled: { type: "boolean", description: "true=启用，false=关闭；不传则只改档位" },
        tier: { type: "string", enum: [...TIERS], description: "场景强度档位 L1..L4" },
        setDefault: { type: "boolean", description: "true=同时把当前设置写成新会话的默认值" },
      },
      additionalProperties: false,
    },
    output,
    execute: async (args, exec) => {
      const wantsEnabled = args?.enabled;
      const tier = args?.tier;
      if (wantsEnabled !== undefined && typeof wantsEnabled !== "boolean") {
        return denied(CODES.BAD_ARGS, "enabled 必须是布尔值。");
      }
      if (tier !== undefined && !TIERS.includes(tier)) {
        return denied(CODES.BAD_ARGS, `tier 必须是 ${TIERS.join(" / ")} 之一。`);
      }
      if (wantsEnabled === undefined && tier === undefined) {
        return denied(CODES.BAD_ARGS, "至少给 enabled 或 tier 之一。");
      }

      let denial = null;
      try {
        const { agent, sessionId } = contextOf(exec);
        // 匿名调用（没有会话 id）不能改模式：撤销确认时广播不到它，会留下一个永远开着的内存态。
        if (!sessionId || !agent) {
          return denied(CODES.BAD_ARGS, "这不是在会话里调用：成人写作模式必须绑定到一个会话才能改。");
        }

        // 门禁检查、状态合并、提交必须在同一个写事务里完成。
        // 事务外先检查再写，会与「作者刚撤销确认」交错，把会话重新打开。
        let nextEnabled = null;
        let nextTier = null;
        const state = await store.update((draft) => {
          if (policyBlocked(draft)) {
            denial = draft.unsupported
              ? CODES.POLICY_VERSION_MISMATCH
              : !draft.consent.accepted
                ? CODES.CONSENT_REQUIRED
                : CODES.POLICY_VERSION_MISMATCH;
            const blocked = new Error("blocked");
            blocked.code = denial;
            throw blocked;
          }
          const prev = draft.sessions[sessionId] ?? { enabled: false, tier: "L1" };
          nextEnabled = wantsEnabled === undefined ? prev.enabled === true : wantsEnabled;
          nextTier = tier === undefined ? (TIERS.includes(prev.tier) ? prev.tier : "L1") : tier;
          // 保留档案绑定与缓存：只改 enabled/tier，不能把整个条目覆盖掉。
          draft.sessions[sessionId] = {
            ...prev,
            enabled: nextEnabled,
            tier: nextTier,
            updatedAt: new Date().toISOString(),
          };
          if (args?.setDefault === true) {
            // 默认值只给档位：启用永远是逐会话的显式动作。
            draft.defaults = { tier: nextTier };
          }
          return draft;
        }, { keep: [sessionId] });

        // 写盘成功 → 广播到该会话下所有 Agent（含当前这个），内存态与磁盘一致。
        sessions.broadcast(sessionId, {
          enabled: nextEnabled,
          tier: nextTier,
          blocked: false,
          revision: Number(state.revision ?? 0),
        });

        return ok(
          CODES.OK,
          `本会话已${nextEnabled ? "启用" : "关闭"}成人写作模式，档位 ${nextTier}（${TIER_LABELS[nextTier]}）。` +
            (nextEnabled ? "下一个模型步骤开始按该档位装配指令；当前步骤不回溯。" : "提示词注入已停止。"),
          describe(state, sessionId, await liveMode(agent, sessionId)),
        );
      } catch (error) {
        if (denial) {
          sessions.broadcastAll({ blocked: true });
          return denied(denial, "当前被确认门禁阻断，不能启用或切档。请先处理 adult_consent。", {
            policyVersion: POLICY_VERSION,
          });
        }
        return denied(CODES.STATE_IO_FAILED, `写入模式状态失败：${error?.message ?? error}`);
      }
    },
  });

  // —— 4. 角色年龄校验 ——
  tools.push({
    name: "adult_check_character",
    description:
      "对角色资料做确定性年龄校验：年龄数字 <18 → 未成年；缺失/无法判定 → 未验证；多个来源互相矛盾 → 冲突。可按需扫描场景文本里的高风险线索（只作提示）。不推断年龄、不修改资料、不签发许可。写任何成人向场景前，先把涉及的角色传进来。",
    parameters: {
      type: "object",
      properties: {
        characters: {
          type: "array",
          description: "角色数组，每项至少 id/name 与 age",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "角色标识" },
              name: { type: "string", description: "角色名" },
              age: { description: "年龄：数字 26、字符串 '26' 或 '26岁'" },
              ages: {
                type: "array",
                description: "可选的多个年龄来源，用于发现矛盾",
                items: {},
              },
              note: { type: "string", description: "可选备注（身份、年级等）" },
            },
            additionalProperties: true,
          },
        },
        sceneText: { type: "string", description: "可选：场景或大纲文本，用于提示高风险线索" },
      },
      required: ["characters"],
      additionalProperties: false,
    },
    output,
    execute: async (args) => {
      if (!Array.isArray(args?.characters)) {
        return denied(CODES.BAD_ARGS, "characters 必须是数组。");
      }
      try {
        return checkCharacters(args.characters, args.sceneText);
      } catch (error) {
        return denied(CODES.BAD_ARGS, `校验失败：${error?.message ?? error}`);
      }
    },
  });

  return tools;
}

/** 供面板/其它模块复用的默认档位。 */
export { DEFAULT_TIER };
