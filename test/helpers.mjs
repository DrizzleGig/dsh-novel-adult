/**
 * 测试公共夹具：内存文件系统 + 固定时钟。
 *
 * 不碰真实 $DSH_HOME，也不依赖磁盘权限，保证 `node --test` 在任何机器上结果一致。
 */

import { promises as nodeFs } from "node:fs";
import path from "node:path";
import { createStore } from "../lib/state.js";

/** 最小内存 fs（只实现 state.js 用到的方法）。 */
export function memoryFs(initial = {}) {
  const files = new Map(Object.entries(initial));
  let failNextWrite = false;
  let failNextRename = false;
  let failNextOpen = false;

  return {
    files,
    makeReadOnly() {
      failNextWrite = true;
    },
    makeRenameFail() {
      failNextRename = true;
    },
    makeOpenFail() {
      failNextOpen = true;
    },
    async mkdir() {
      return undefined;
    },
    async readFile(file) {
      if (!files.has(file)) {
        const error = new Error("ENOENT");
        error.code = "ENOENT";
        throw error;
      }
      return files.get(file);
    },
    async writeFile(file, text) {
      if (failNextWrite) {
        failNextWrite = false;
        const error = new Error("EACCES");
        error.code = "EACCES";
        throw error;
      }
      files.set(file, text);
    },
    async rename(from, to) {
      if (failNextRename) {
        failNextRename = false;
        const error = new Error("EPERM");
        error.code = "EPERM";
        throw error;
      }
      if (!files.has(from)) {
        const error = new Error("ENOENT");
        error.code = "ENOENT";
        throw error;
      }
      files.set(to, files.get(from));
      files.delete(from);
    },
    async open(file) {
      if (failNextOpen) {
        failNextOpen = false;
        const error = new Error("EACCES");
        error.code = "EACCES";
        throw error;
      }
      let buffer = "";
      return {
        async writeFile(text) {
          buffer += text;
        },
        async sync() {},
        async close() {
          files.set(file, buffer);
        },
      };
    },
    async unlink(file) {
      files.delete(file);
    },
    async access(file) {
      if (!files.has(file)) {
        const error = new Error("ENOENT");
        error.code = "ENOENT";
        throw error;
      }
    },
  };
}

/** 固定时钟：每次调用往后推一秒，保证 updatedAt 单调。 */
export function fixedClock(start = "2026-11-28T00:00:00.000Z") {
  let t = Date.parse(start);
  return () => {
    const date = new Date(t);
    t += 1000;
    return date;
  };
}

/**
 * 造一个 store：内存 fs + 固定时钟。
 * `options.files` 的键是内存里的文件名（如 "state.json"），会自动映射到 store 的真实路径。
 */
export function makeStore(options = {}) {
  const fs = memoryFs();
  const store = createStore({ dshHome: path.join("C:", "fake-dsh-home"), fs, clock: fixedClock() });
  for (const [name, content] of Object.entries(options.files ?? {})) {
    fs.files.set(name === "state.json" ? store.file : name, content);
  }
  return { store, fs };
}

export { nodeFs };
