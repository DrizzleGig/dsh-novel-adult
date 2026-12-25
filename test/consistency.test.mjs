import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAdultPlugin } from "../index.js";
import Remote from "../lib/remote.js";
import { termsHash } from "../lib/consent.js";
import { MAX_SESSIONS } from "../lib/constants.js";
import { makeStore } from "./helpers.mjs";

const consent = { accepted: true, termsHash: termsHash() };
const main = { profileId: "main" };
const first = { ...main, brief: "原始简报", custom: "当前作品要求", enabled: true };

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "adult-consistency-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const { store, fs } = makeStore();
  const dirs = {};
  const agents = new Map();
  const hooks = {};
  const tools = {};
  const ctx = {
    agents,
    workingDirectory: {
      get: session => dirs[session.id] ?? root,
      ensure: async agent => dirs[agent.session.id] ?? root,
    },
    typert: { register() {} },
    provide() {},
    on: (event, fn) => { hooks[event] = fn; },
    tools: { register: def => { tools[def.name] = def; } },
    effect: fn => fn(),
  };
  createAdultPlugin({ store }).apply(ctx);
  const r = new Remote(ctx);
  async function open(id) {
    if (agents.has(id)) hooks["agent/disposed"]({ agent: agents.get(id) });
    const sections = [];
    const agent = {
      session: { id }, sections,
      ctx: { effect: fn => fn(), systemPrompt: { section: section => sections.push(section) } },
    };
    agents.set(id, agent);
    await hooks["agent/created"]({ agent });
  }
  const render = id => agents.get(id).sections.map(s => s.text()).filter(Boolean).join("\n\n");
  const tool = (id, name, args) => tools[name].execute(args, { agent: agents.get(id) });
  await open("a");
  await r.setConsent("a", consent);
  await r.setMode("a", { enabled: true });
  return { dirs, root, store, fs, agents, open, tool, render, r, profiles: r.profilesFor(root) };
}

test("年龄校验按完整批次处理，超限不报告通过", async t => {
  const { tool } = await fixture(t);
  for (const n of [199, 200, 201]) {
    for (const last of [{ age: 17 }, {}, { ages: [19, 20] }, { age: 24 }]) {
      const characters = Array.from({ length: n }, () => ({ age: 24 }));
      characters[n - 1] = last;
      const result = await tool("a", "adult_check_character", { characters });
      assert.equal(result.ok, n <= 200 && last.age === 24);
      if (n > 200) {
        assert.equal(result.checked, 0);
        assert.equal(result.submitted, n);
        assert.equal(result.code, "BAD_ARGS");
      } else assert.equal(result.counts.total, n);
    }
  }
});

for (const source of ["工具", "面板"]) {
  test(source + "撤销确认时恢复中的 Agent 不得使用旧快照", async t => {
    const { r, store, agents, open, tool, render } = await fixture(t);
    await open("b");
    await r.saveProfile("a", first);
    await r.selectProfile("a", main);
    assert.ok(render("a").includes(first.brief));
    const read = store.read;
    let taken, release;
    const paused = new Promise(resolve => { taken = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    store.read = async () => {
      store.read = read;
      const state = await read();
      taken();
      await gate;
      return state;
    };
    const pending = open("a");
    await paused;
    try {
      const revoked = source === "工具"
        ? await tool("b", "adult_consent", { accepted: false })
        : await r.setConsent("b", { accepted: false });
      assert.equal(revoked.ok, true);
    } finally {
      release();
      await pending;
    }
    assert.equal((await read()).sessions.a.enabled, false);
    assert.equal((await r.previewPrompt("a")).chars, 0);
    assert.deepEqual(agents.get("a").sections.map(s => s.text()), ["", "", "", "", ""]);
  });
}

test("停用保留编辑内容，删除清除同工作区所有会话缓存，其他工作区不受影响", async t => {
  const { r, open, dirs, root, render } = await fixture(t);
  dirs.c = path.join(root, "other");
  await mkdir(dirs.c);
  for (const id of ["a", "b", "c"]) {
    if (id !== "a") await open(id);
    await r.setMode(id, { enabled: true });
    if (id !== "b") await r.saveProfile(id, first);
    await r.selectProfile(id, main);
    assert.ok(render(id).includes(first.custom));
  }
  const off = await r.saveProfile("a", { ...main, enabled: false, expectedProfileRevision: 1 });
  assert.equal(off.editor.brief, first.brief);
  assert.equal(off.editor.custom, first.custom);
  assert.equal(off.profileBrief, "");
  assert.ok(!render("b").includes(first.custom));
  await r.saveProfile("a", { ...main, enabled: true, expectedProfileRevision: 2 });
  assert.ok(render("a").includes(first.brief));
  await r.selectProfile("b", main);
  await r.deleteProfile("a", { ...main, expectedProfileRevision: 3 });
  assert.equal((await r.status("b")).profileId, null);
  assert.ok(!render("b").includes(first.custom));
  await open("b");
  assert.ok(!render("b").includes(first.brief));
  assert.ok(render("c").includes(first.brief));
  assert.equal((await r.previewPrompt("c")).composed, render("c"));
});

test("目录改变立即停止注入，旧面板无法向新工作区写入", async t => {
  const { r, render, dirs, root, open } = await fixture(t);
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  dirs.a = path.join(root, "new");
  await mkdir(dirs.a);
  assert.ok(!render("a").includes(first.custom));
  await assert.rejects(r.saveProfile("a", { ...first, workspace: root }), { code: "WORKSPACE_CHANGED" });
  assert.equal((await r.status("a")).profileId, null);
  await open("a");
  assert.ok(!render("a").includes(first.custom));
  assert.equal((await r.previewPrompt("a")).composed, render("a"));
});

test("删除未选用的档案不影响当前注入和预览", async t => {
  const { r, render } = await fixture(t);
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  await r.saveProfile("a", { ...first, profileId: "spare" });
  await r.deleteProfile("a", { profileId: "spare", expectedProfileRevision: 1 });
  assert.ok(render("a").includes(first.custom));
  assert.equal((await r.previewPrompt("a")).composed, render("a"));
});

test("同一基准修订并发保存只成功一次，另一请求必须报告冲突", async t => {
  const { r, profiles } = await fixture(t);
  for (let i = 0; i < 12; i++) {
    const profileId = "file" + i;
    await r.saveProfile("a", { ...first, profileId });
    const writes = await Promise.allSettled(["甲", "乙"].map(brief =>
      r.saveProfile("a", { profileId, brief, expectedProfileRevision: 1 })));
    assert.equal(writes.filter(x => x.status === "fulfilled").length, 1);
    assert.equal(writes.find(x => x.status === "rejected").reason.code, "REVISION_CONFLICT");
    assert.equal((await profiles.read(profileId)).revision, 2);
  }
});

test("旧注入快照保留旧修订，编辑器读到匹配的新修订，拒绝所有过期写入", async t => {
  const { r, open, profiles } = await fixture(t);
  await open("b");
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  await r.selectProfile("b", main);
  await r.saveProfile("a", { ...main, brief: "新内容", expectedProfileRevision: 1 });
  const snap = await r.status("b");
  assert.equal(snap.profileBrief, first.brief);
  assert.equal(snap.profileRevision, 1);
  assert.equal(snap.editor.brief, "新内容");
  assert.equal(snap.editor.revision, 2);
  const stale = { ...main, expectedProfileRevision: snap.profileRevision };
  for (const attempt of [
    () => r.saveProfile("b", { ...stale, brief: snap.profileBrief }),
    () => r.saveProfile("b", { ...stale, enabled: false }),
    () => r.deleteProfile("b", stale),
    () => r.importSamples("b", { ...stale, texts: [{ text: "新样本" }] }),
  ]) await assert.rejects(attempt(), { code: "REVISION_CONFLICT" });
  assert.equal((await profiles.read("main")).brief, "新内容");
});

test("会话已关闭时拒绝写入，重新确认过期条款不会自动开启", async t => {
  const { r, store, render } = await fixture(t);
  const before = await store.read();
  for (const action of [
    () => r.setConsent("closed", consent),
    () => r.setConsent("closed", { accepted: false }),
    () => r.setMode("closed", { enabled: true }),
  ]) await assert.rejects(action(), { code: "SESSION_NOT_FOUND" });
  assert.deepEqual(await store.read(), before);
  await store.update(s => { s.consent.termsHash = "old"; });
  assert.match((await r.status("a")).blockReason, /条款/);
  assert.equal((await r.setConsent("a", consent)).enabled, false);
  assert.equal(render("a"), "");
});

test("默认档位用于工具和面板首次开启，裁剪后预览和回调一致", async t => {
  const { r, store, open, tool, render } = await fixture(t);
  await tool("a", "adult_mode", { tier: "L3", setDefault: true });
  await open("b");
  await open("c");
  assert.equal((await r.setMode("b", { enabled: true })).tier, "L3");
  assert.equal((await tool("c", "adult_mode", { enabled: true })).tier, "L3");
  await store.update(s => {
    for (let i = 0; i < MAX_SESSIONS; i++) s.sessions["x" + i] = { updatedAt: "2090", tier: "L1", enabled: false };
  });
  assert.equal((await r.status("a")).enabled, false);
  assert.equal(render("a"), "");
  assert.equal((await r.previewPrompt("a")).composed, render("a"));
});

test("拒绝空文件、空白、六个样本和累计超限，保留已有简报", async t => {
  const { root, r, profiles } = await fixture(t);
  const file = path.join(root, "empty.txt");
  await writeFile(file, "");
  await r.saveProfile("a", first);
  for (const samples of [
    { paths: [file] },
    { texts: [{ text: "  " }] },
    { texts: Array(6).fill({ text: "样本" }) },
    { texts: Array(2).fill({ text: "雨".repeat(400000) }) },
  ]) await assert.rejects(r.importSamples("a", { ...main, expectedProfileRevision: 1, ...samples }),
    error => ["BAD_ARGS", "FILE_TOO_LARGE"].includes(error.code));
  assert.equal((await profiles.read("main")).brief, first.brief);
  const next = await r.importSamples("a", { createNew: true, texts: [{ text: "测试。" }] });
  assert.equal(next.profiles.length, 2);
  assert.notEqual(next.profileId, "main");
});

test("手改简报上限为 600，过长内容不能写入或注入", async t => {
  const { r, render } = await fixture(t);
  await r.saveProfile("a", { ...first, brief: "字".repeat(600) });
  await r.selectProfile("a", main);
  await assert.rejects(r.saveProfile("a", { ...main, brief: "字".repeat(601) }), { code: "BAD_ARGS" });
  assert.ok(render("a").includes("字".repeat(600)));
  assert.ok(!render("a").includes("字".repeat(601)));
});

test("状态写入失败时回滚新建、覆盖和删除，保留原修订及注入", async t => {
  const { r, profiles, fs, render } = await fixture(t);
  fs.makeOpenFail();
  await assert.rejects(r.saveProfile("a", first), { code: "STATE_IO_FAILED" });
  assert.equal(await profiles.read("main"), null);
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  for (const attempt of [
    () => r.saveProfile("a", { ...main, brief: "修改后", expectedProfileRevision: 1 }),
    () => r.deleteProfile("a", { ...main, expectedProfileRevision: 1 }),
  ]) {
    fs.makeRenameFail();
    await assert.rejects(attempt(), { code: "STATE_IO_FAILED" });
    const current = await profiles.read("main");
    assert.equal(current.revision, 1);
    assert.equal(current.brief, first.brief);
    assert.ok(render("a").includes(first.brief));
  }
});

test("旧版无工作区归属的缓存不注入，重新选用后可恢复", async t => {
  const { r, store, open, render } = await fixture(t);
  await r.saveProfile("a", first);
  await store.update(s => { Object.assign(s.sessions.a, { profileId: "main", brief: "旧缓存" }); });
  await open("a");
  assert.ok(!render("a").includes("旧缓存"));
  assert.equal((await r.status("a")).profileId, null);
  await r.selectProfile("a", main);
  await open("a");
  assert.ok(render("a").includes(first.brief));
  assert.equal((await r.previewPrompt("a")).composed, render("a"));
});

test("面板快照与实际装配一致，未绑定档案仍有边界、强度和写作段", async t => {
  const { r, render } = await fixture(t);
  const plain = await r.status("a");
  assert.equal(plain.preview.composed, render("a"));
  assert.equal(plain.preview.sections.filter(s => s.text).length, 3);
  await r.saveProfile("a", first);
  const bound = await r.selectProfile("a", main);
  assert.equal(bound.preview.sections.filter(s => s.text).length, 5);
  assert.equal(bound.preview.composed, render("a"));
  assert.equal(bound.preview.hash, (await r.previewPrompt("a")).hash);
});

test("同步检查跳过未变化的磁盘读取，工具切档和跨会话撤销均返回完整快照", async t => {
  const { store, r, open, tool, render } = await fixture(t);
  await open("b");
  const initial = await r.status("a");
  const read = store.read;
  store.read = () => assert.fail("版本相同时不应读盘");
  try {
    assert.deepEqual(await r.syncStatus("a", initial), { ok: true, unchanged: true });
  } finally {
    store.read = read;
  }
  await tool("a", "adult_mode", { tier: "L3" });
  const changed = await r.syncStatus("a", initial);
  assert.equal(changed.tier, "L3");
  assert.equal(changed.preview.composed, render("a"));
  await tool("b", "adult_consent", { accepted: false });
  const blocked = await r.syncStatus("a", changed);
  assert.equal(blocked.enabled, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.preview.chars, 0);
  assert.equal(render("a"), "");
});

test("切工作区时即使状态修订相同也不能沿用旧预览", async t => {
  const { r, root, dirs } = await fixture(t);
  await r.saveProfile("a", first);
  const bound = await r.selectProfile("a", main);
  dirs.a = path.join(root, "other");
  await mkdir(dirs.a);
  const next = await r.syncStatus("a", bound);
  assert.equal(next.workspace, dirs.a);
  assert.equal(next.profileId, null);
  assert.equal(next.preview.composed.includes(first.custom), false);
});

test("手写档案保存即选用，保持写作模式关闭、会话隔离与原有档案", async t => {
  const { r, profiles, render, open, root } = await fixture(t);
  await open("b");
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  const options = { createNew: true, workspace: root, name: "雾港", custom: "只用船长视角" };
  const snap = await r.saveProfile("b", { ...options, profileId: "main" });
  assert.notEqual(snap.profileId, "main");
  assert.equal(snap.editor.revision, 1);
  assert.equal(snap.editor.enabled, true);
  assert.equal(snap.enabled, false);
  assert.equal(snap.preview.chars, 0);
  assert.deepEqual((await profiles.read(snap.profileId)).sources, []);
  assert.equal((await profiles.read("main")).brief, first.brief);
  assert.doesNotMatch(render("a"), /只用船长视角/);
  await r.setMode("b", { enabled: true });
  await open("b");
  assert.match(render("b"), /只用船长视角/);
  assert.equal((await r.status("b")).preview.composed, render("b"));
  const second = await r.saveProfile("b", options);
  assert.notEqual(second.profileId, snap.profileId);
});

test("手写建档拒绝空白、超长和过期工作区，状态失败时原档案仍有效", async t => {
  const { r, root, fs, profiles, render } = await fixture(t);
  await r.saveProfile("a", first);
  await r.selectProfile("a", main);
  const before = render("a");
  const create = options => r.saveProfile("a", { createNew: true, custom: "新的视角", ...options });
  await assert.rejects(create({ custom: "  " }), { code: "BAD_ARGS" });
  await assert.rejects(create({ custom: "字".repeat(2001) }), { code: "BAD_ARGS" });
  await assert.rejects(create({ workspace: path.join(root, "old") }), { code: "WORKSPACE_CHANGED" });
  fs.makeRenameFail();
  await assert.rejects(create({}), { code: "STATE_IO_FAILED" });
  assert.deepEqual((await profiles.list()).map(p => p.id), ["main"]);
  assert.equal(render("a"), before);
});

test("样本路径按工作区解析，允许带双引号，报错不显示绝对目录", async t => {
  const { r, root, profiles } = await fixture(t);
  const sample = "折痕里有一小粒盐。";
  const name = "第一 章.txt";
  await writeFile(path.join(root, name), sample);
  const res = await r.importSamples("a", {
    createNew: true, workspace: root, paths: [name, '"' + path.join(root, name) + '"'],
  });
  const data = await profiles.read(res.profileId);
  assert.deepEqual(data.sources.map(s => s.name), [name, name]);
  assert.ok(!JSON.stringify(data).includes(sample));
  await assert.rejects(r.importSamples("a", { paths: ["missing.txt"] }),
    error => error.code === "BAD_ARGS" && !error.message.includes(root) && error.message.includes("missing.txt"));
});
