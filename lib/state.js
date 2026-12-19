/**
 * 状态持久化。
 *
 * 只写 `$DSH_HOME/dsh-novel-adult/state.json`：模式、档位、首次确认。
 * 不存正文、场景描述、角色资料、生成记录——隐私面越小越好。
 *
 * 三个硬要求：
 * 1. 原子写：临时文件 → fsync → rename；进程内串行化，避免并发工具调用丢更新。
 * 2. 损坏回退：坏 JSON 先备份成 `state.json.corrupt.<ts>`，再回落安全默认（关闭、未确认）。
 * 3. 只读/写失败：显式报错，不静默当成功。
 *
 * 已知限制：锁只在单个宿主进程内有效。多个 DSH 进程共写同一个 DSH_HOME 时可能丢更新，
 * README 里已注明。
 */

import path from "node:path";
import { createHash } from "node:crypto";
import os from "node:os";
import { promises as nodeFs } from "node:fs";
import {
  DEFAULT_TIER,
  MAX_SESSIONS,
  POLICY_VERSION,
  SCHEMA_VERSION,
  TIERS,
} from "./constants.js";
import { TERMS_VERSION, termsHash } from "./consent.js";

/** 状态目录名。 */
export const STATE_DIR_NAME = "dsh-novel-adult";

/** DSH 家目录；允许注入以便测试。 */
export function resolveDshHome(env = process.env) {
  const home = env.DSH_HOME;
  if (typeof home === "string" && home.trim()) return path.resolve(home);
  return path.join(os.homedir(), ".dsh");
}

/** 安全默认状态：关闭、未确认、最克制档位。 */
export function defaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    policy: { currentVersion: POLICY_VERSION },
    consent: { accepted: false, policyVersion: null, termsVersion: null, termsHash: null, acceptedAt: null, revokedAt: null },
    defaults: { tier: DEFAULT_TIER },
    // 写作档案的「装配缓存」随会话走（sessions[id].brief/custom）：
    // 装配上下文没有 cwd，只能读这里；权威副本在工作区 .dsh-novel-adult/profiles/。
    sessions: {},
    updatedAt: null,
    // 非持久化标记：读到不认识的 schemaVersion 时置真，工具据此拒绝启用。
    unsupported: false,
  };
}

function isTier(value) {
  return typeof value === "string" && TIERS.includes(value);
}

/** 校验并补全一个会话条目；非法条目直接丢弃，不让脏数据进入运行态。 */
function normalizeSession(raw) {
  if (!raw || typeof raw !== "object") return null;
  const enabled = raw.enabled === true;
  const tier = isTier(raw.tier) ? raw.tier : DEFAULT_TIER;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : null;
  const profileId = typeof raw.profileId === "string" && raw.profileId ? raw.profileId.slice(0, 64) : null;
  // 简报与自定义要求缓存在会话条目里：不同工作区可能有同名的 "main" 档案，
  // 用全局 profiles 表按 id 存会互相覆盖，这里改成随会话走。
  const brief = typeof raw.brief === "string" ? raw.brief.slice(0, 2000) : "";
  const custom = typeof raw.custom === "string" ? raw.custom.slice(0, 2000) : "";
  const profileWorkspace = typeof raw.profileWorkspace === "string" ? raw.profileWorkspace : null;
  const profileRevision = Number.isSafeInteger(raw.profileRevision) ? raw.profileRevision : null;
  return { enabled, tier, updatedAt, profileId, brief, custom, profileWorkspace, profileRevision };
}

/** 把磁盘上的 JSON 规范化；返回 null 表示结构不可用（要按损坏处理）。 */
export function normalizeState(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const schemaVersion = Number(raw.schemaVersion);
  if (!Number.isFinite(schemaVersion) || schemaVersion < 1) return null;

  const state = defaultState();
  state.schemaVersion = schemaVersion;

  if (schemaVersion > SCHEMA_VERSION) {
    // 更高版本的宿主写过这个文件：保留文件，但拒绝启用，交给用户升级插件。
    state.unsupported = true;
    return state;
  }

  state.revision = Number.isFinite(Number(raw.revision)) && Number(raw.revision) >= 0
    ? Math.floor(Number(raw.revision))
    : 0;

  const consent = raw.consent && typeof raw.consent === "object" ? raw.consent : {};
  state.consent = {
    accepted: consent.accepted === true,
    policyVersion: typeof consent.policyVersion === "string" ? consent.policyVersion : null,
    // 条款指纹：条款文案单独改过（政策版本没变）也要让旧确认失效。
    termsVersion: typeof consent.termsVersion === "string" ? consent.termsVersion : null,
    termsHash: typeof consent.termsHash === "string" ? consent.termsHash : null,
    acceptedAt: typeof consent.acceptedAt === "string" ? consent.acceptedAt : null,
    revokedAt: typeof consent.revokedAt === "string" ? consent.revokedAt : null,
  };

  // 默认值只继承「档位」。启用状态必须逐会话显式打开：
  // 否则一次启用就等于给以后所有新会话放行，这不是作者的真实意图。
  const defaults = raw.defaults && typeof raw.defaults === "object" ? raw.defaults : {};
  state.defaults = {
    tier: isTier(defaults.tier) ? defaults.tier : DEFAULT_TIER,
  };

  const sessions = raw.sessions && typeof raw.sessions === "object" ? raw.sessions : {};
  state.sessions = {};
  for (const [id, value] of Object.entries(sessions)) {
    if (typeof id !== "string" || !id) continue;
    const normalized = normalizeSession(value);
    if (normalized) state.sessions[id] = normalized;
  }

  state.updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : null;
  return state;
}

/**
 * 是否被政策版本阻断：没确认、或确认的版本和当前 POLICY_VERSION 不一致。
 * 阻断期间任何会话都不能启用；已启用的会话渲染空段。
 */
export function policyBlocked(state) {
  if (!state || state.unsupported) return true;
  if (state.consent.accepted !== true) return true;
  if (state.consent.policyVersion !== POLICY_VERSION) return true;
  // 条款文本变了（政策版本可能没变）也要重新确认。
  if (state.consent.termsVersion !== TERMS_VERSION) return true;
  return state.consent.termsHash !== termsHash();
}

/** 某个会话生效的写作模式（会话条目优先，否则继承设备默认）。 */
export function effectiveMode(state, sessionId) {
  const entry = sessionId ? state.sessions?.[sessionId] : undefined;
  const blocked = policyBlocked(state);
  // 没有会话条目 = 关闭。默认值只提供档位，不提供启用。
  const enabled = entry ? entry.enabled === true : false;
  const tier = isTier(entry?.tier) ? entry.tier : isTier(state.defaults?.tier) ? state.defaults.tier : DEFAULT_TIER;
  return {
    enabled: blocked ? false : enabled,
    tier,
    blocked,
    source: entry ? "session" : "defaults",
  };
}

/** 按最近更新时间保留最近 MAX_SESSIONS 个会话；`keep` 里的会话永不被裁掉。 */
function pruneSessions(sessions, keep = []) {
  const entries = Object.entries(sessions);
  if (entries.length <= MAX_SESSIONS) return sessions;
  const protectedIds = new Set(Array.isArray(keep) ? keep.filter(Boolean) : []);
  const protectedEntries = entries.filter(([id]) => protectedIds.has(id));
  const rest = entries
    .filter(([id]) => !protectedIds.has(id))
    .sort((a, b) => String(b[1].updatedAt ?? "").localeCompare(String(a[1].updatedAt ?? "")));
  const room = Math.max(0, MAX_SESSIONS - protectedEntries.length);
  return Object.fromEntries([...protectedEntries, ...rest.slice(0, room)]);
}

/**
 * 建一个状态仓库。
 * @param {object} [options]
 * @param {string} [options.dshHome] DSH 家目录；默认读 DSH_HOME 或 ~/.dsh。
 * @param {{readFile: Function, writeFile: Function, mkdir: Function, rename: Function, open: Function, unlink: Function, access: Function}} [options.fs] 注入用，测试传内存实现。
 * @param {() => Date} [options.clock] 时钟，测试注入固定时间。
 */
export function createStore(options = {}) {
  const home = options.dshHome ?? resolveDshHome();
  const fs = options.fs ?? nodeFs;
  const clock = options.clock ?? (() => new Date());
  const dir = path.join(home, STATE_DIR_NAME);
  const file = path.join(dir, "state.json");

  /** 进程内写锁：所有写操作排队，避免两个工具调用同时读改写。 */
  let queue = Promise.resolve();
  let registry = null;

  async function ensureDir() {
    await fs.mkdir(dir, { recursive: true });
  }

  async function backupCorrupt(text) {
    const stamp = clock().toISOString().replaceAll(":", "-");
    const target = path.join(dir, `state.json.corrupt.${stamp}`);
    try {
      await ensureDir();
      await fs.writeFile(target, text, "utf8");
      return target;
    } catch {
      // 备份失败也必须保持关闭状态，不能让异常变成默认启用。
      return null;
    }
  }

  /** 读状态。文件不存在/损坏都返回安全默认，绝不抛错到提示词装配路径上。 */
  async function read() {
    let text;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") return defaultState();
      // 权限等异常：按不可用处理，但把原因带回给调用方。
      const fallback = defaultState();
      fallback.readError = error?.code ?? "STATE_READ_FAILED";
      return fallback;
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      await backupCorrupt(text);
      const fallback = defaultState();
      fallback.corrupted = true;
      return fallback;
    }

    const normalized = normalizeState(parsed);
    if (!normalized) {
      await backupCorrupt(text);
      const fallback = defaultState();
      fallback.corrupted = true;
      return fallback;
    }
    return normalized;
  }

  /** 原子写：tmp → fsync → rename。 */
  async function write(next) {
    await ensureDir();
    const payload = { ...next };
    delete payload.unsupported;
    delete payload.corrupted;
    delete payload.readError;
    const text = `${JSON.stringify(payload, null, 2)}\n`;
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    let handle;
    try {
      handle = await fs.open(tmp, "w");
      await handle.writeFile(text, "utf8");
      if (typeof handle.sync === "function") await handle.sync();
      await handle.close();
      handle = undefined;
      await fs.rename(tmp, file);
    } catch (error) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* 关闭失败不影响主错误 */
        }
      }
      try {
        await fs.unlink(tmp);
      } catch {
        /* 临时文件可能根本没建出来 */
      }
      const wrapped = new Error(`状态写入失败：${error?.message ?? error}`);
      wrapped.code = "STATE_IO_FAILED";
      throw wrapped;
    }
  }

  /**
   * 串行化的读改写。mutator 收到当前状态副本，返回新状态（或就地改）。
   * 每次成功提交 revision + 1。
   * @param {(draft: object) => object} mutator
   * @param {{keep?: string[]}} [options] `keep` 里的会话在裁剪时受保护。
   */
  function update(mutator, options = {}) {
    const run = queue.then(async () => {
      const current = await read();
      if (current.unsupported) {
        // 更高版本写过这个文件：宁可拒绝写入，也不要把它降级覆盖掉。
        const error = new Error("state.schemaVersion 高于本插件支持的版本，拒绝写入以避免数据降级");
        error.code = "STATE_SCHEMA_UNSUPPORTED";
        throw error;
      }
      if (current.readError) {
        // 读失败（权限等）不能当成「空状态」写回去——那会把既有会话与确认记录抹掉。
        const error = new Error(`状态读取失败（${current.readError}），拒绝写入以免覆盖既有数据`);
        error.code = "STATE_IO_FAILED";
        throw error;
      }
      const draft = structuredClone({ ...current });
      const result = await mutator(draft);
      const next = result && typeof result === "object" ? result : draft;
      next.revision = Number(current.revision ?? 0) + 1;
      next.sessions = pruneSessions(next.sessions ?? {}, options.keep);
      next.updatedAt = clock().toISOString();
      delete next.unsupported;
      delete next.corrupted;
      delete next.readError;
      await write(next);
      // 同一写队列内同步全部活动会话，含被裁剪的旧条目。
      registry?.sync(next);
      return next;
    });
    // 队列不因单次失败而中断。
    queue = run.catch(() => undefined);
    return run;
  }

  return {
    dir,
    file,
    attachSessions(sessions) { registry = sessions; },
    read,
    write,
    update,
    /** 文件是否存在（面板/诊断用）。 */
    async exists() {
      try {
        await fs.access(file);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** 状态文件不保存工作区明文路径。旧缓存没有归属信息，需在面板重新选择。 */
export function workspaceKey(directory) {
  if (!directory) return null;
  const dir = path.resolve(directory);
  return createHash("sha256").update(process.platform === "win32" ? dir.toLowerCase() : dir).digest("hex");
}

export function sessionEntry(state, id) {
  return state.sessions[id] ?? { enabled: false, tier: state.defaults.tier };
}

export function closeModes(state) {
  for (const entry of Object.values(state.sessions)) entry.enabled = false;
}

export function profileCache(state, sessionId, workspace) {
  const entry = sessionId ? state?.sessions?.[sessionId] : undefined;
  if (!entry?.profileId || !workspace || entry.profileWorkspace !== workspace) return { brief: "", custom: "", enabled: false };
  return {
    brief: String(entry.brief ?? ""),
    custom: String(entry.custom ?? ""),
    enabled: entry.enabled === true,
  };
}