/**
 * dsh-novel-adult — 成人向长篇小说写作模式（DSH Host 半）。
 *
 * 架构（见 docs/方案-adult-2026-11-28.md）：
 * - 设备级 Host 插件：工具注册一次，所有会话可见；
 * - 写作模式、档位、提示词注入都**按 Agent 隔离**：
 *   Agent 创建时用 `agent.ctx` 注册六段提示词（只对该 Agent 生效，销毁即回滚），
 *   段文本是每次装配求值的函数，读的是工具广播的同一个可变对象；
 * - 默认关闭；首次启用必须先在面板确认；
 * - 会话状态写入 `$DSH_HOME/dsh-novel-adult/state.json`，档案归属当前工作区，不碰其它插件目录、不发网络请求。
 *
 * 这里不实现也不鼓励任何绕过模型/平台审核的能力：插件只提供写作方向与合规边界，
 * 云端模型拒答是预期现象。
 *
 * 生命周期依据（dsh-agent README）：Agent 创建时会 `await` 串行的 `agent/created`
 * 监听、之后才放出排队的输入——所以监听里 await 一次状态读取不会让首轮装配漏段。
 */

import { createStore, workspaceKey } from "./lib/state.js";
import { registerAgentSections } from "./lib/prompt.js";
import { buildTools } from "./lib/tools.js";
import { createSessionRegistry } from "./lib/sessions.js";
import { runtime } from "./lib/runtime.js";
import { DEFAULT_TIER } from "./lib/constants.js";

export const name = "novel-adult";

/** 需要宿主提供的能力：工具注册表、提示词注册表。 */
export const inject = ["tools", "systemPrompt", "workingDirectory"];

/**
 * 造一个插件实例（测试可注入 store，生产走默认的 DSH_HOME）。
 * @param {object} [options]
 * @param {ReturnType<import('./lib/state.js').createStore>} [options.store]
 */
export function createAdultPlugin(options = {}) {
  const store = options.store ?? createStore();
  /** Agent 实例 → 可变模式对象；sessionId 只用于持久化与同会话广播。 */
  const sessions = createSessionRegistry();
  /** 最近一次状态读取/写入失败的原因；adult_status 会带出来，不静默吞掉。 */
  let lastStateError = null;
  // 面板（lib/remote.js）通过这个单例改内存态，保证「面板改完，下一装配就生效」。
  runtime.store = store;
  runtime.sessions = sessions;

  /**
   * 挂到 Cordis 上。
   * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
   */
  function apply(ctx) {
    // 1) 注册四个工具。生命周期交给 ctx.effect，插件卸载时自动反注册。
    for (const definition of buildTools({
      store,
      sessions,
      lastStateError: { get: () => lastStateError },
      panelProbe: () => {
        try {
          return typeof ctx.get?.("adultPanel") === "object";
        } catch {
          return false;
        }
      },
    })) {
      if (typeof ctx.tools?.register !== "function") continue;
      ctx.effect(() => ctx.tools.register(definition), `novel-adult.tool(${definition.name})`);
    }

    // 2) 每个 Agent 创建时，按它的会话状态注册六段提示词。
    //    子 Agent 也会走这里：它们默认关闭，六段渲染为空，不占 token。
    ctx.on("agent/created", async (payload) => {
      const agent = payload?.agent;
      if (!agent?.ctx?.systemPrompt) return;
      const sessionId = String(agent.session?.id ?? agent.sessionId ?? "");

      const directory = ctx.workingDirectory;
      const mode = { enabled: false, tier: DEFAULT_TIER, blocked: true, revision: 0, brief: "", custom: "", workspace: null };
      try {
        if (directory?.get) {
          mode.workspace = workspaceKey(directory.get(agent.session));
        } else if (directory?.ensure) {
          mode.workspace = workspaceKey(await directory.ensure(agent));
        }
      } catch {
        // 目录未就绪时不恢复档案，面板确认目录后再同步。
      }
      sessions.register(agent, sessionId, mode);
      try {
        const state = await sessions.initialize(store, sessionId, mode);
        lastStateError = state.readError ?? null;
        runtime.lastStateError = lastStateError;
      } catch (error) {
        // 读不出来就保持关闭（blocked），并把原因记下来给 adult_status 看。
        lastStateError = error?.message ?? String(error);
        try {
          ctx.logger?.("novel-adult")?.warn?.(`状态读取失败，本会话按关闭处理：${lastStateError}`);
        } catch {
          /* 日志渠道不可用不影响主流程 */
        }
      }

      registerAgentSections(agent.ctx, mode, directory?.get
        ? () => workspaceKey(directory.get(agent.session))
        : undefined);
    });

    // turn/start 早于装配。同轮重试、工具步骤不能消耗临时要求。
    ctx.on("session/event", (session, event) => {
      if (!["turn/start", "assistant/message", "turn/end"].includes(event?.type)) return;
      let workspace = null;
      try { workspace = workspaceKey(ctx.workingDirectory?.get?.(session)); } catch { /* 目录不可确认 */ }
      sessions.observe(session, event, workspace);
    });

    // 3) Agent 销毁时只摘掉它自己那一份，同会话的其它 Agent 不受影响。
    ctx.on("agent/disposed", (payload) => {
      const agent = payload?.agent;
      const sessionId = String(agent?.session?.id ?? agent?.sessionId ?? "");
      sessions.forget(agent, sessionId);
    });
  }

  return { store, sessions, apply, stateError: () => lastStateError };
}

/** Cordis 入口。 */
export function apply(ctx) {
  return createAdultPlugin().apply(ctx);
}
