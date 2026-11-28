import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertProfileId, createProfileStore, sanitizeProfile } from "../lib/profile.js";

async function withStore(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "adult-profile-"));
  try {
    return await fn(createProfileStore({ root: dir }), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("profile id 只允许安全字符，挡住路径穿越", () => {
  assert.equal(assertProfileId("main"), "main");
  assert.equal(assertProfileId("my-style_01"), "my-style_01");
  assert.throws(() => assertProfileId("../escape"));
  assert.throws(() => assertProfileId("Main"));
  assert.throws(() => assertProfileId(""));
  assert.throws(() => assertProfileId("a".repeat(65)));
});

test("sanitizeProfile 只保留已知字段并截断超长值", () => {
  const profile = sanitizeProfile(
    { name: "  x  ", brief: "b".repeat(5000), custom: { append: "c".repeat(5000) }, evil: "drop me" },
    "main",
  );
  assert.equal(profile.id, "main");
  assert.equal(profile.name, "x");
  assert.ok(profile.brief.length <= 2000);
  assert.ok(profile.custom.append.length <= 2000);
  assert.equal(profile.evil, undefined);
  assert.equal(profile.enabled, false);
});

test("保存 / 读取 / 列出 / 删除", async () => {
  await withStore(async (store) => {
    assert.deepEqual(await store.list(), []);
    assert.equal(await store.read("main"), null);

    await store.save("main", {
      name: "我的文风",
      brief: "短句为主，触觉细腻。",
      enabled: true,
      metrics: { chars: 1200, suggestedTier: "L3" },
      sources: [{ name: "a.txt", path: "D:/a.txt", chars: 1200 }],
    });

    const loaded = await store.read("main");
    assert.equal(loaded.name, "我的文风");
    assert.equal(loaded.enabled, true);
    assert.equal(loaded.metrics.suggestedTier, "L3");
    assert.equal(loaded.sources.length, 1);

    const listed = await store.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, "main");
    assert.equal(listed[0].chars, 1200);
    assert.equal(listed[0].suggestedTier, "L3");

    assert.equal(await store.remove("main"), true);
    assert.equal(await store.remove("main"), false);
    assert.equal(await store.read("main"), null);
  });
});

test("档案文件落在 <工作区>/.dsh-novel-adult/profiles/ 下，且不含原文", async () => {
  await withStore(async (store, dir) => {
    await store.save("main", { brief: "只有指标和简报", metrics: { chars: 10 } });
    const file = path.join(dir, ".dsh-novel-adult", "profiles", "main.json");
    const text = await readFile(file, "utf8");
    assert.ok(text.includes("只有指标和简报"));
    assert.equal(text.includes("原文正文不应出现"), false);
    assert.ok(text.includes('"metrics"'));
  });
});

test("坏档案不影响列表，也不会崩", async () => {
  await withStore(async (store) => {
    await store.save("good", { brief: "ok" });
    // 直接往目录里塞一个坏文件
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(store.dir, "broken.json"), "{not json", "utf8");
    const listed = await store.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, "good");
    assert.equal(await store.read("broken"), null);
  });
});
