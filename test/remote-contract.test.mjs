import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DESCRIPTORS, METHODS } from "../lib/remote-contract.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("契约方法列表固定，顺序即面板调用顺序", () => {
  assert.deepEqual(METHODS, [
    "status",
    "setMode",
    "setConsent",
    "listProfiles",
    "importSamples",
    "saveProfile",
    "deleteProfile",
    "selectProfile",
    "previewPrompt",
    "syncStatus",
    "setTurn",
    "useRevision",
    "reviewText",
  ]);
  for (const descriptor of DESCRIPTORS) {
    assert.equal(descriptor.namespace, "adultPanel");
    assert.equal(descriptor.service, "adultPanel");
    assert.equal(descriptor.invocation.kind, "direct");
    assert.equal(descriptor.parameters[0].name, "sessionId");
    assert.equal(descriptor.id, `dsh-novel-adult#adultPanel/${descriptor.method}`);
  }
});

test("client.js 的镜像没有漏方法（两侧重复定义，必须逐一对齐）", async () => {
  const client = await readFile(path.join(root, "client.js"), "utf8");
  for (const method of METHODS) {
    assert.ok(client.includes(`invoke("${method}"`), `client.js 缺少 ${method} 的 descriptor`);
  }
  assert.ok(client.includes("remote.adultPanel"), "client 必须挂 remote.adultPanel");
});

test("package.json 暴露 client / remote 入口，并声明侧栏注入", async () => {
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.exports["./client"], "./client.js");
  assert.equal(pkg.exports["./remote"], "./lib/remote.js");
  assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh.client.platform, "web");
  assert.ok(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-sidebar-right"));
  assert.ok(pkg.files.includes("client.js"));
});

test("bundle 补丁同时插入插件行与 remote 行", async () => {
  const patch = await readFile(path.join(root, "cordis.patch.yml"), "utf8");
  assert.match(patch, /id: dsh-novel-adult\n\s+name: 'dsh-novel-adult'/);
  assert.match(patch, /id: dsh-novel-adult-remote\n\s+name: 'dsh-novel-adult\/remote'/);
  assert.doesNotMatch(patch, /dsh-agent-preset/);
});
