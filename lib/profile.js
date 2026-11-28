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
export function sanitizeProfile(raw, id) {
  const now = new Date().toISOString();
  const sources = Array.isArray(raw?.sources)
    ? raw.sources
        .filter((item) => item && typeof item === "object")
        .map((item) => ({
          name: typeof item.name === "string" ? item.name.slice(0, 200) : "",
          path: typeof item.path === "string" ? item.path.slice(0, 500) : "",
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
    updatedAt: now,
    sources,
    metrics: raw?.metrics && typeof raw.metrics === "object" ? raw.metrics : null,
    brief: typeof raw?.brief === "string" ? raw.brief.slice(0, 2000) : "",
    enabled: raw?.enabled === true,
    custom: {
      append: typeof raw?.custom?.append === "string" ? raw.custom.append.slice(0, 2000) : "",
    },
  };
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
  /** 每个档案文件一条写队列：读→校验→写必须在同一临界区，否则并发保存都能过 revision。 */
  const queues = new Map();

  async function ensure() {
    await fs.mkdir(dir, { recursive: true });
  }

  /** 同一路径的写操作串行化。前一次失败不影响后一次。 */
  function withLock(key, task) {
    const previous = queues.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    queues.set(key, run.catch(() => undefined));
    return run;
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
    } catch {
      return;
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
        const parsed = JSON.parse(await fs.readFile(fileOf(id), "utf8"));
        return sanitizeProfile(parsed, assertProfileId(id));
      } catch (error) {
        if (error && (error.code === "ENOENT" || error instanceof SyntaxError)) return null;
        throw error;
      }
    },

    /**
     * 写一份档案（原子写：tmp → rename）。
     * @param {string} id
     * @param {object} data
     * @param {{expectedRevision?: number}} [options] 给了就做乐观并发校验。
     */
    async save(id, data, options = {}) {
      const safeId = assertProfileId(id);
      await ensure();
      await assertInsideRoot();
      const target = fileOf(safeId);
      return withLock(target, async () => {
        const previous = await this.read(safeId);
        const currentRevision = previous?.revision ?? 0;
        if (Number.isFinite(options?.expectedRevision) && options.expectedRevision !== currentRevision) {
          const error = new Error(`档案已被修改（当前修订 ${currentRevision}，提交修订 ${options.expectedRevision}），请刷新后比较再保存`);
          error.code = "REVISION_CONFLICT";
          throw error;
        }
        const next = sanitizeProfile({ ...data, revision: currentRevision + 1 }, safeId);
        const text = `${JSON.stringify(next, null, 2)}\n`;
        const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        await fs.writeFile(tmp, text, "utf8");
        await fs.rename(tmp, target);
        return { ...next, updatedAt: clock().toISOString() };
      });
    },

    /** 删除一份档案。 */
    async remove(id) {
      const safeId = assertProfileId(id);
      const target = fileOf(safeId);
      await assertInsideRoot();
      return withLock(target, async () => {
        try {
          await fs.unlink(target);
          return true;
        } catch (error) {
          if (error && error.code === "ENOENT") return false;
          throw error;
        }
      });
    },
  };
}
