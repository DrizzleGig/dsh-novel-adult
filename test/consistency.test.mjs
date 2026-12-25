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
  const emit = (id, type, data) => hooks["session/event"](agents.get(id).session, { type, data });
  return { dirs, root, store, fs, agents, open, tool, render, emit, r, profiles: r.profilesFor(root) };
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
    assert.deepEqual(agents.get("a").sections.map(s => s.text()), ["", "", "", "", "", ""]);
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

const sampleText = "他把船票攥在手里。“我会回来的。”\n".repeat(20);
const candidateText = "海边升起了淡淡的雾气，潮水渐渐退去，留下沉在泥沙里的几枚硬币。\n".repeat(12);
const targetOf = status => ({
  profileId: status.profileId, expectedProfileRevision: status.editor?.revision, workspace: status.workspace,
  turnRevision: status.turn.revision,
});
const end = (turn, kind = "completed") => ({ turn, reason: { kind } });
const eventText = text => ({ type: "text", text });

test("仅本轮使用，预览不领取，重试和工具步重复装配不丢，下一轮不再注入", async t => {
  const { r, render, emit, open, agents, store } = await fixture(t);
  await open("b");
  await r.setMode("b", { enabled: true });
  const snap = await r.status("a");
  const text = "仅本场使用 {{literal}}";
  const arm = { ...targetOf(snap), action: "arm", text };
  const ready = await r.setTurn("a", arm);
  assert.equal(ready.turn.pending, text);
  assert.ok((await r.previewPrompt("a")).composed.includes(text));
  assert.ok(!render("a").includes(text));
  assert.equal((await r.syncStatus("a", snap)).turn.pending, text);
  assert.equal((await r.syncStatus("a", ready)).unchanged, true);
  await assert.rejects(r.setTurn("a", arm), { code: "REVISION_CONFLICT" });
  emit("b", "turn/start", { turn: 1 });
  assert.ok(!render("b").includes(text));
  assert.equal((await r.status("a")).turn.pending, text);
  emit("a", "turn/start", { turn: 1 });
  const active = await r.status("a");
  assert.equal(active.turn.active, text);
  assert.ok(render("a").includes(text));
  assert.equal(render("a"), active.preview.composed);
  const scene = agents.get("a").sections.find(s => s.name.endsWith(":scene"));
  assert.equal(scene.interpolate, false);
  assert.match(scene.replacement, /临时场景要求已结束/);
  emit("a", "turn/start", { turn: 1 });
  emit("a", "turn/end", end(0));
  assert.equal(render("a"), active.preview.composed);
  await assert.rejects(r.setTurn("a", { ...targetOf(active), action: "clear" }), { code: "BAD_ARGS" });
  emit("a", "turn/end", end(1));
  assert.ok(!render("a").includes(text));
  const done = await r.status("a");
  assert.ok(!JSON.stringify(done).includes(text));
  assert.ok(!JSON.stringify(await store.read()).includes(text));
  await r.setTurn("a", { ...arm, ...targetOf(done) });
  emit("a", "turn/start", { turn: 2 });
  assert.ok(render("a").includes(text));
  assert.notEqual(render("a"), active.preview.composed, "连续使用同样的文字仍须生成新通知");
  emit("a", "turn/end", end(2));
  emit("a", "turn/start", { turn: 3 });
  assert.ok(!render("a").includes(text));
});

test("中断不续用，手动重用、撤回和结束会话都能清除", async t => {
  const { r, emit, open, render } = await fixture(t);
  const next = async (action, text) => r.setTurn("a", { ...targetOf(await r.status("a")), action, text });
  for (const x of ["", "  ", "字".repeat(601), 1]) await assert.rejects(next("arm", x), { code: "BAD_ARGS" });
  await next("arm", "临时场景甲");
  for (const [index, kind] of ["aborted", "error", "blocked", "max-tokens"].entries()) {
    emit("a", "turn/start", { turn: index * 2 });
    assert.match(render("a"), /临时场景甲/);
    emit("a", "turn/end", end(index * 2, kind));
    assert.equal((await r.status("a")).turn.interrupted, "临时场景甲");
    emit("a", "turn/start", { turn: index * 2 + 1 });
    assert.doesNotMatch(render("a"), /临时场景甲/);
    emit("a", "turn/end", end(index * 2 + 1));
    assert.equal((await next("retry")).turn.pending, "临时场景甲");
  }
  assert.equal((await next("clear")).turn.pending, "");
  await next("arm", "重开消失");
  await open("a");
  assert.equal((await r.status("a")).turn.pending, "");
});

test("临时任务随目录、开关和撤销确认清除，旧工作区与运行中请求被拒绝", async t => {
  const { r, dirs, root, tool, emit, render, agents } = await fixture(t);
  const arm = async () => r.setTurn("a", { ...targetOf(await r.status("a")), action: "arm", text: "仅用于甲" });
  agents.get("a").status = "running";
  await assert.rejects(arm(), { code: "BAD_ARGS" });
  agents.get("a").status = "idle";
  await arm();
  await r.setMode("a", { enabled: false });
  assert.equal((await r.status("a")).turn.pending, "");
  await assert.rejects(arm(), { code: "CONSENT_REQUIRED" });
  await r.setMode("a", { enabled: true });
  const old = await arm();
  dirs.a = path.join(root, "other");
  emit("a", "turn/start", { turn: 1 });
  assert.doesNotMatch(render("a"), /仅用于甲/);
  emit("a", "turn/end", end(1));
  await assert.rejects(r.setTurn("a", { ...targetOf(old), action: "clear" }), { code: "WORKSPACE_CHANGED" });
  dirs.a = root;
  assert.equal((await r.status("a")).turn.pending, "");
  await arm();
  emit("a", "turn/start", { turn: 2 });
  await tool("a", "adult_consent", { accepted: false });
  assert.equal(render("a"), "");
  emit("a", "turn/end", end(2, "aborted"));
  assert.equal((await r.status("a")).turn.interrupted, "");
});

test("手动与自动偏差检查一致，仅分析选中的最终回复，不落盘，不读取推理、工具或未完成文本", async t => {
  const { r, emit, store, profiles } = await fixture(t);
  const start = await r.importSamples("a", { texts: [{ text: sampleText }] });
  const target = targetOf(start);
  const manual = await r.reviewText("a", { ...target, text: candidateText });
  assert.equal(manual.report.rows.length, 4);
  assert.ok(manual.report.rows.some(row => row.advice));
  assert.ok(!JSON.stringify(manual).includes("硬币"));
  await r.setTurn("a", { ...target, action: "check" });
  const reply = (turn, content, interrupted) => emit("a", "assistant/message", { turn, message: { content }, interrupted });
  emit("a", "turn/start", { turn: 1 });
  reply(1, [{ type: "reasoning", text: sampleText }, eventText(candidateText)]);
  reply(1, [eventText("片段"), { type: "tool-call" }]);
  reply(1, [eventText("截断")], true);
  reply(2, [eventText("其他轮")]);
  emit("a", "turn/end", end(1));
  const done = await r.status("a");
  assert.deepEqual(done.turn.result, manual.report);
  assert.equal(done.turn.checking, false);
  assert.ok(!JSON.stringify([done, await profiles.read("main"), await store.read()]).includes("硬币"));
  await r.setTurn("a", { ...targetOf(done), action: "cancelCheck" });
  emit("a", "turn/start", { turn: 2 });
  reply(2, [eventText("未选中")]);
  emit("a", "turn/end", end(2));
  assert.equal((await r.status("a")).turn.result, null);
});

test("偏差检查支持取消、异常结束，切换档案后不复用旧参照", async t => {
  const { r, emit } = await fixture(t);
  await r.importSamples("a", { texts: [{ text: sampleText }] });
  const arm = async () => r.setTurn("a", { ...targetOf(await r.status("a")), action: "check" });
  await arm();
  emit("a", "turn/start", { turn: 1 });
  emit("a", "turn/end", end(1, "aborted"));
  assert.match((await r.status("a")).turn.result.error, /未完成/);
  await arm();
  emit("a", "turn/start", { turn: 2 });
  emit("a", "turn/end", end(2));
  assert.match((await r.status("a")).turn.result.error, /没有/);
  const old = await arm();
  const switched = await r.saveProfile("a", { createNew: true, custom: "全新档案" });
  assert.equal(switched.turn.checking, false);
  assert.equal(switched.turn.result, null);
  await assert.rejects(arm(), { code: "BAD_ARGS" });
  await assert.rejects(r.reviewText("a", { ...targetOf(old), text: candidateText }), { code: "REVISION_CONFLICT" });
});

test("另存旧版复制原修订的文案和指标，不带历史，不改变原档案和其他会话", async t => {
  const { r, open, profiles } = await fixture(t);
  await open("b");
  const v1 = await r.importSamples("a", { texts: [{ text: sampleText }], name: "原稿" });
  await r.selectProfile("b", main);
  const v2 = await r.saveProfile("a", { ...targetOf(v1), brief: "改过的简报", custom: "改过的要求" });
  const before = await profiles.read("main");
  const fork = await r.useRevision("a", { ...targetOf(v2), revision: 1, action: "fork", name: "试写" });
  assert.notEqual(fork.profileId, v2.profileId);
  assert.equal(fork.editor.name, "试写");
  assert.equal(fork.profileBrief, v1.profileBrief);
  assert.equal(fork.profileCustom, v1.profileCustom);
  assert.equal(fork.editor.revision, 1);
  assert.deepEqual(fork.editor.history, []);
  assert.deepEqual(fork.editor.style, v1.editor.style);
  assert.deepEqual(await profiles.read("main"), before);
  const b = await r.status("b");
  assert.equal(b.profileRevision, 1);
  assert.equal(b.editor.revision, 2);
  assert.equal(b.profileBrief, v1.profileBrief);
  assert.equal(b.editor.history[0].brief, v1.profileBrief);
  await assert.rejects(r.useRevision("a", { ...targetOf(v2), revision: 1, action: "restore" }), { code: "REVISION_CONFLICT" });
});

test("恢复为新修订，补回样本统计，保留当前启用状态，重开仍可撤回这次恢复", async t => {
  const { r, open, render } = await fixture(t);
  const v1 = await r.importSamples("a", { texts: [{ text: sampleText }] });
  const v2 = await r.importSamples("a", { ...targetOf(v1), texts: [{ text: candidateText }] });
  assert.notDeepEqual(v1.editor.style, v2.editor.style);
  const v3 = await r.saveProfile("a", { ...targetOf(v2), enabled: false });
  const v4 = await r.useRevision("a", { ...targetOf(v3), revision: 1, action: "restore" });
  assert.equal(v4.editor.revision, 4);
  assert.ok(!v4.editor.enabled);
  assert.deepEqual(v4.editor.style, v1.editor.style);
  assert.equal(v4.editor.brief, v1.editor.brief);
  assert.ok(!render("a").includes(v1.profileBrief));
  await open("a");
  const loaded = await r.status("a");
  assert.deepEqual(loaded.editor.history.map(h => h.revision), [3, 2, 1]);
  const undo = await r.useRevision("a", { ...targetOf(loaded), revision: 3, action: "restore" });
  assert.equal(undo.editor.revision, 5);
  assert.deepEqual(undo.editor.style, v2.editor.style);
});

test("历史仅保留八个平铺旧版，淘汰项、错误工作区、过期修订均不能写入", async t => {
  const { r, root, profiles } = await fixture(t);
  let current = await r.importSamples("a", { texts: [{ text: sampleText }] });
  for (let i = 2; i <= 12; i++) current = await r.saveProfile("a", { ...targetOf(current), custom: "版本" + i });
  const saved = await profiles.read("main");
  assert.deepEqual(saved.history.map(s => s.revision), [11, 10, 9, 8, 7, 6, 5, 4]);
  assert.ok(!saved.history.some(s => "history" in s));
  const opts = { ...targetOf(current), action: "restore", revision: 10 };
  await assert.rejects(r.useRevision("a", { ...opts, workspace: path.join(root, "x") }), { code: "WORKSPACE_CHANGED" });
  await assert.rejects(r.useRevision("a", { ...opts, revision: 1 }), { code: "REVISION_CONFLICT" });
  await assert.rejects(r.useRevision("a", { ...opts, expectedProfileRevision: 11 }), { code: "REVISION_CONFLICT" });
  await assert.rejects(r.selectProfile("a", { ...opts, expectedProfileRevision: 3 }), { code: "REVISION_CONFLICT" });
  assert.deepEqual(await profiles.read("main"), saved);
});

test("另存或恢复后状态写失败，撤销新档案和原档案的额外修订", async t => {
  const { r, fs, profiles } = await fixture(t);
  const v1 = await r.importSamples("a", { texts: [{ text: sampleText }] });
  const v2 = await r.saveProfile("a", { ...targetOf(v1), brief: "新版简报" });
  const before = await profiles.read("main");
  for (const action of ["fork", "restore"]) {
    fs.makeRenameFail();
    await assert.rejects(r.useRevision("a", { ...targetOf(v2), action, revision: 1 }), { code: "STATE_IO_FAILED" });
    assert.deepEqual(await profiles.read("main"), before);
    assert.equal((await profiles.list()).length, 1);
    assert.equal((await r.status("a")).profileBrief, "新版简报");
  }
});

test("两个会话同时恢复同一旧版，只允许一次成功", async t => {
  const { r, open, profiles } = await fixture(t);
  await open("b");
  const a = await r.importSamples("a", { texts: [{ text: sampleText }] });
  const v2 = await r.saveProfile("a", { ...targetOf(a), custom: "第二版" });
  await r.selectProfile("b", main);
  const results = await Promise.allSettled(["a", "b"].map(id =>
    r.useRevision(id, { ...targetOf(v2), revision: 1, action: "restore" })));
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.find(x => x.status === "rejected").reason.code, "REVISION_CONFLICT");
  assert.equal((await profiles.read("main")).revision, 3);
});
