import { newTurnState, observeTurn, resetTurn } from "./turn.js";
import { effectiveMode, profileCache } from "./state.js";

/**
 * 会话注册表：把「Agent 实例」和「持久化会话」分开。
 *
 * 为什么不用单纯的 Map<sessionId, mode>：
 * - 同一个 sessionId 可能对应多个 Agent 实例（恢复、fork、子 Agent 复用）；
 *   用 sessionId 当键会让两个 Agent 抢同一个可变对象，改一个串两个。
 * - 没有 sessionId 的 Agent（极少见）不能落到 "" 这个键上。
 *
 * 所以：
 * - 内存状态以 **Agent 对象** 为键（WeakMap，Agent 回收即释放）；
 * - sessionId 只用来做持久化与「同会话多个 Agent 的状态广播」。
 */

export function createSessionRegistry() {
  /** Agent 实例 → 可变模式对象。 */
  const byAgent = new WeakMap();
  /** sessionId → 该会话下所有 Agent 的模式对象（同一个会话的多个 Agent 一起广播）。 */
  const bySession = new Map();
  const owners = new WeakMap();
  let generation = 0;

  function refresh(mode, id, state) {
    const { enabled, tier, blocked } = effectiveMode(state, id);
    const { brief, custom } = profileCache(state, id, mode.workspace);
    const entry = state.sessions[id];
    if (!enabled || blocked) resetTurn(mode);
    if (mode.turn && (mode.profileId !== entry?.profileId || mode.profileRevision !== entry?.profileRevision)) {
      if (mode.turn.check || mode.turn.result) mode.turn.revision++;
      mode.turn.check = null;
      mode.turn.result = null;
    }
    Object.assign(mode, { enabled, tier, blocked, brief, custom, revision: state.revision,
      profileId: entry?.profileId, profileRevision: entry?.profileRevision });
  }

  function index(sessionId, mode) {
    if (!sessionId) return;
    let set = bySession.get(sessionId);
    if (!set) {
      set = new Set();
      bySession.set(sessionId, set);
    }
    set.add(mode);
  }

  return {
    observe(session, event, workspace) {
      for (const mode of bySession.get(session?.id) ?? []) {
        if (owners.get(mode) !== session) continue;
        if (mode.workspace !== workspace || !mode.enabled || mode.blocked) resetTurn(mode);
        observeTurn(mode, event);
      }
    },

    // 提交时调用。先登记再异步读盘的 Agent 也能收到变更。
    sync(state) {
      generation++;
      for (const [id, modes] of bySession) {
        for (const mode of modes) refresh(mode, id, state);
      }
    },

    async reloadWorkspace(store, id, key) {
      const before = generation;
      const state = await store.read();
      if (before !== generation) return;
      for (const mode of bySession.get(id) ?? []) {
        if (mode.workspace === key) refresh(mode, id, state);
      }
    },

    async initialize(store, id, mode) {
      const before = generation;
      const state = await store.read();
      if (before === generation) refresh(mode, id, state);
      return state;
    },

    /** 登记一个 Agent 的模式对象；同一个 sessionId 允许多个 Agent，各自独立。 */
    register(agent, sessionId, mode) {
      mode.turn = newTurnState();
      if (agent) {
        owners.set(mode, agent.session);
        byAgent.set(agent, mode);
      }
      index(sessionId, mode);
      return mode;
    },

    /** 优先按 Agent 实例找；找不到时退回该会话的第一个模式对象（工具被程序化调用时的兜底）。 */
    resolve(agent, sessionId) {
      if (agent && byAgent.has(agent)) return byAgent.get(agent);
      if (sessionId) {
        const set = bySession.get(sessionId);
        if (set && set.size > 0) return set.values().next().value;
      }
      return null;
    },

    /** 把补丁同步到某会话下的所有 Agent（撤销确认、政策变更这类全局动作要用）。 */
    broadcast(sessionId, patch) {
      const set = sessionId ? bySession.get(sessionId) : null;
      if (!set) return [];
      const touched = [];
      for (const mode of set) {
        if ("workspace" in patch && patch.workspace !== mode.workspace) resetTurn(mode);
        Object.assign(mode, patch);
        touched.push(mode);
      }
      return touched;
    },

    /** 广播到所有会话（拒绝确认等设备级动作）。 */
    broadcastAll(patch) {
      const touched = [];
      for (const set of bySession.values()) {
        for (const mode of set) {
          if (patch.blocked || patch.enabled === false) resetTurn(mode);
          Object.assign(mode, patch);
          touched.push(mode);
        }
      }
      return touched;
    },

    /** Agent 销毁时只摘掉它自己那一份，同会话的其它 Agent 不受影响。 */
    forget(agent, sessionId) {
      const mode = agent ? byAgent.get(agent) : undefined;
      if (agent) byAgent.delete(agent);
      if (!sessionId) return;
      const set = bySession.get(sessionId);
      if (!set) return;
      if (mode) set.delete(mode);
      if (set.size === 0) bySession.delete(sessionId);
    },

    sessionIds() {
      return [...bySession.keys()];
    },

    size() {
      return bySession.size;
    },
  };
}
