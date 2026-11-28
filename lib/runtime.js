/**
 * 进程内共享运行时。
 *
 * 为什么需要它：面板（`lib/remote.js`）和提示词注入（`index.js`）是同一包里的两个 Cordis 行，
 * 却是两个插件实例。面板改完档位/简报后，必须让**正在跑的会话**立刻看到新值，
 * 而提示词段读的是插件实例里的可变模式对象。
 *
 * 两个模块由同一个 loader 从同一路径导入，ESM 模块缓存保证拿到的是同一个对象，
 * 所以这里放一个极小的单例就够了，不必为了跨行通信再套一层 Cordis 服务。
 */

import { createSessionRegistry } from "./sessions.js";

/**
 * @type {{
 *   store: ReturnType<import('./state.js').createStore> | null,
 *   sessions: ReturnType<typeof createSessionRegistry> | null,
 *   lastStateError: string | null,
 * }}
 */
export const runtime = {
  store: null,
  sessions: null,
  lastStateError: null,
};

/** 面板侧兜底：插件还没挂载时，至少能建一个只读的会话表。 */
export function ensureSessions() {
  if (!runtime.sessions) runtime.sessions = createSessionRegistry();
  return runtime.sessions;
}
