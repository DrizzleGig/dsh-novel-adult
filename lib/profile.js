/**
 * 作品级写作档案（profile）的存储。
 *
 * 位置：`<工作区>/.dsh-novel-adult/profiles/<id>.json`。
 * 只存**指标 + 简报 + 来源清单**，不复制作者的原文——原文始终留在作者自己的文件里，
 * 想更新就重新导入。这既省空间，也避免插件目录变成第二份稿子。
 *
 * 装配时的限制：提示词段拿不到 cwd，所以真正进系统提示的是「本轮会话缓存的简报」
 * （由面板/remote 在写入后推给插件，或从 state.json 的会话条目里恢复）。
 */

import path from "node:path";
import { promises as nodeFs } from "node:fs";

/** 工作区内的插件目录名。 */
export const WORKSPACE_DIR = ".dsh-novel-adult";

// 面板每次请求都会重新创建仓库，队列必须由同一文件的所有实例共享。
const queues = new Map();

async function withLock(file, task) {
  const resolved = path.resolve(file);
  const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  queues.set(key, run);
  try {
    return await run;
  } finally {
    if (queues.get(key) === run) queues.delete(key);
  }
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** 校验 id；不合法直接抛，避免路径穿越。 */
export function assertProfileId(id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    const error = new Error("profile id 只能是 1–64 位小写字母、数字、下划线或短横线");
    error.code = "BAD_PROFILE_ID";
    throw error;
  }
  return id;
}

/** 把外来数据收敛成已知字段，未知字段一律丢弃。 */
function revisionData(raw, id) {
  const now = new Date().toISOString();
  const sources = Array.isArray(raw?.sources)
    ? raw.sources
        .filter((item) => item && typeof item === "object")
        .map((item) => ({
          name: typeof item.name === "string" ? item.name.slice(0, 200) : "",
          path: "",
          chars: Number.isFinite(Number(item.chars)) ? Math.max(0, Math.floor(Number(item.chars))) : 0,
          importedAt: typeof item.importedAt === "string" ? item.importedAt : now,
        }))
        .slice(0, 50)
    : [];

  return {
    schemaVersion: 1,
    id,
    // 修订号：每次保存 +1。面板保存时带回，能发现「别人刚改过」。
    revision: Number.isFinite(Number(raw?.revision)) ? Math.max(1, Math.floor(Number(raw.revision))) : 1,
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : id,
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : now,
    sources,
    metrics: raw?.metrics && typeof raw.metrics === "object" ? raw.metrics : null,
    brief: typeof raw?.brief === "string" ? raw.brief.slice(0, 2000) : "",
    enabled: raw?.enabled === true,
    custom: {
      append: typeof raw?.custom?.append === "string" ? raw.custom.append.slice(0, 2000) : "",
    },
  };
}

// 只在原档案中保留最近八份旧修订。快照没有自己的 history，避免递归增长。
const HISTORY_LIMIT = 8;
export function sanitizeProfile(raw, id) {
  const current = revisionData(raw, id);
  const history = Array.isArray(raw?.history) ? raw.history.slice(0, HISTORY_LIMIT)
    .filter(v => Number.isSafeInteger(v?.revision) && v.revision > 0 && v.revision < current.revision)
    .map(v => revisionData(v, id)) : [];
  return { ...current, history };
}

/**
 * @param {object} options
 * @param {string} options.root 工作区根目录。
 * @param {object} [options.fs] 注入用（测试传内存实现）。
 * @param {() => Date} [options.clock]
 */
export function createProfileStore(options) {
  const root = options?.root;
  if (typeof root !== "string" || !root) throw new Error("profile store 需要工作区根目录");
  const fs = options.fs ?? nodeFs;
  const clock = options.clock ?? (() => new Date());
  const dir = path.join(root, WORKSPACE_DIR, "profiles");
  async function ensure() {
    await fs.mkdir(dir, { recursive: true });
  }

  /**
   * 真实路径守卫：插件目录若是被 junction/symlink 指到工作区外，写入与删除会跟过去。
   * 只有在文件系统支持 realpath 时校验（测试用的内存 fs 没有就跳过）。
   */
  async function assertInsideRoot() {
    if (typeof fs.realpath !== "function") return;
    let rootReal;
    let dirReal;
    try {
      rootReal = await fs.realpath(root);
      dirReal = await fs.realpath(dir);
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    const normalize = (value) => {
      const resolved = path.resolve(value);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    const base = normalize(rootReal);
    const target = normalize(dirReal);
    if (target !== base && !target.startsWith(base + path.sep)) {
      const error = new Error("档案目录解析到了工作区之外，拒绝写入");
      error.code = "PATH_ESCAPE";
      throw error;
    }
  }

  async function replaceFile(target, text) {
    await assertInsideRoot();
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      await fs.writeFile(tmp, text, "utf8");
      await fs.rename(tmp, target);
    } catch (error) {
      await fs.unlink(tmp).catch(() => {});
      throw error;
    }
  }

  // 档案与设备状态分属两个目录。后者写失败时，在释放该档案的锁之前恢复原文件。
  async function commit(target, before, next, notify) {
    if (next) {
      await ensure();
      await replaceFile(target, JSON.stringify(next, null, 2) + "\n");
    } else if (before !== null) {
      await fs.unlink(target);
    }
    try {
      await notify?.(next);
    } catch (error) {
      try {
        if (before !== null) await replaceFile(target, before);
        else if (next) await fs.unlink(target);
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "会话状态保存失败，档案回滚也失败，请核对档案和会话状态。");
      }
      throw error;
    }
  }

  function fileOf(id) {
    return path.join(dir, `${assertProfileId(id)}.json`);
  }

  return {
    dir,
    fileOf,

    /** 列出现有档案的摘要（不读 metrics，省流量）。 */
    async list() {
      let names;
      try {
        await assertInsideRoot();
        names = await fs.readdir(dir);
      } catch (error) {
        if (error && error.code === "ENOENT") return [];
        throw error;
      }
      const out = [];
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const id = name.slice(0, -5);
        if (!ID_PATTERN.test(id)) continue;
        try {
          const parsed = JSON.parse(await fs.readFile(fileOf(id), "utf8"));
          out.push({
            id,
            revision: Number.isFinite(Number(parsed.revision)) ? Math.max(1, Math.floor(Number(parsed.revision))) : 1,
            name: typeof parsed.name === "string" ? parsed.name : id,
            enabled: parsed.enabled === true,
            chars: Number(parsed?.metrics?.chars ?? 0),
            sources: Array.isArray(parsed.sources) ? parsed.sources.length : 0,
            suggestedTier: parsed?.metrics?.suggestedTier ?? null,
            updatedAt: parsed.updatedAt ?? null,
          });
        } catch {
          // 单个坏文件不影响整个列表。
        }
      }
      out.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
      return out;
    },

    /** 读一份档案；不存在返回 null。 */
    async read(id) {
      try {
        await assertInsideRoot();
        const parsed = JSON.parse(await fs.readFile(fileOf(id), "utf8"));
        return sanitizeProfile(parsed, assertProfileId(id));
      } catch (error) {
        if (error && (error.code === "ENOENT" || error instanceof SyntaxError)) return null;
        throw error;
      }
    },

    /** 选用、保存、删除都在同一队列内校验版本，并完成会话缓存更新。 */
    async transaction(id, options, action) {
      const target = fileOf(id);
      return withLock(target, async () => {
        await assertInsideRoot();
        let before = null;
        try {
          before = await fs.readFile(target, "utf8");
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        // 无法解析的旧档案不能按“文件不存在”直接覆盖。
        const current = before === null ? null : sanitizeProfile(JSON.parse(before), id);
        const revision = current?.revision ?? 0;
        const expected = options.expectedRevision;
        if (expected !== undefined && expected !== revision) {
          const error = new Error(`档案已被修改（当前修订 ${revision}，提交修订 ${expected}），请刷新后比较再保存`);
          error.code = "REVISION_CONFLICT";
          throw error;
        }
        return action(current, next => commit(target, before, next, options.committed));
      });
    },

    async save(id, data, options = {}) {
      return this.transaction(id, options, async (current, persist) => {
        const values = typeof data === "function" ? data(current) : data;
        const history = current ? [revisionData(current, id), ...current.history] : [];
        const next = sanitizeProfile({ ...values, history, revision: (current?.revision ?? 0) + 1 }, id);
        next.updatedAt = clock().toISOString();
        await persist(next);
        return next;
      });
    },

    async remove(id, options = {}) {
      return this.transaction(id, options, async (current, persist) => {
        await persist(null);
        return current !== null;
      });
    },
  };
}
