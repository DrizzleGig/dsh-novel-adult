// 独立运行：node scripts/sidebar-smoke.mjs。仅测试需要 Playwright、esbuild、React 和 React DOM。
// 使用真实 client.js、远端服务和磁盘读写。槽位与网关由本地夹具提供，不需要 DSH 账号。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAdultPlugin } from "../index.js";
import Remote from "../lib/remote.js";
import { createStore, workspaceKey } from "../lib/state.js";
import { METHODS } from "../lib/remote-contract.js";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { buildSync } = require("esbuild");
const react = buildSync({
  stdin: {
    contents: 'window.React=require("react"); window.ReactDOM=require("react-dom/client");',
    resolveDir: process.cwd(),
  },
  nodePaths: (process.env.NODE_PATH ?? "").split(path.delimiter).filter(Boolean),
  write: false, bundle: true, platform: "browser",
}).outputFiles[0].text;
const client = await readFile(new URL("../client.js", import.meta.url), "utf8");
const root = await mkdtemp(path.join(tmpdir(), "adult-ui-"));
const workspace = path.join(root, "workspace");
const store = createStore({ dshHome: root });
const plugin = createAdultPlugin({ store });
const agents = new Map(["a", "b"].map(id => [id, { session: { id } }]));
let service, browser;
const remote = new Remote({
  agents, workingDirectory: { ensure: async () => workspace, get: () => workspace },
  provide(name, api) { if (name === "adultPanel") service = api; },
  typert: { register() {} },
});
for (const [id, agent] of agents) {
  plugin.sessions.register(agent, id, { workspace: workspaceKey(workspace) });
}

try {
  await mkdir(workspace);
  browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking", "--disable-gpu"] });
  const page = await browser.newPage({ viewport: { width: 340, height: 510 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => route.request().url() === "http://localhost/"
    ? route.fulfill({ contentType: "text/html", body: '<main id="header"></main><div id="pane" style="height:440px"></div>' })
    : route.abort());
  await page.goto("http://localhost/");
  await page.exposeFunction("callPanel", async (method, ...args) => {
    assert.ok(METHODS.includes(method));
    return { value: await service[method](...args) };
  });
  await page.addScriptTag({ content: react });
  await page.evaluate(() => {
    window.__ModuleLoader__ = { load(def) { window.entry = def.factory(() => window.React); } };
  });
  await page.addScriptTag({ content: client });
  await page.evaluate(async methods => {
    const slots = {}, right = {
      openTab(kind) {
        if (kind !== "dsh-novel-adult") throw new Error("wrong tab");
        const [meta, Panel] = slots["sidebar.right.pane.tab"];
        body.render(React.createElement(Panel, meta.inject("a")));
      },
    };
    const body = ReactDOM.createRoot(document.querySelector("#pane"));
    let mounted = false, attempts = 0;
    const api = Object.fromEntries(methods.map(name => [name, (...args) => window.callPanel(name, ...args)]));
    const ctx = {
      remote: { $mount() {
        // 首次注册和首次加载均失败，用户点击重试后应重新连接。
        if (++attempts <= 2) throw new Error("测试服务暂不可用");
        mounted = true;
      } },
      get: key => ({ "remote.adultPanel": mounted ? api : null, sidebarRight: right, sidebarRightTabs: { register() {} } })[key],
      effect: cb => cb(), inject: (_, cb) => cb(ctx),
      slots: { inject: (_, cb) => cb(), register: (meta, component) => { slots[meta.name] = [meta, component]; } },
    };
    await window.entry.apply(ctx);
    const [meta, Open] = slots["conversation.session.header.utilities"];
    ReactDOM.createRoot(document.querySelector("#header")).render(React.createElement(Open, meta.inject()));
  }, METHODS);
  const btn = name => page.getByRole("button", { name, exact: typeof name === "string" });
  const tab = name => page.getByRole("tab", { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const see = text => page.getByText(text, { exact: false }).first().waitFor();
  console.log("测试面板连接重试与首次开启");
  await btn("成人写作").click();
  await btn("重试").click();
  await btn("阅读并确认").click();
  assert.ok(await btn("确认并返回写作").isDisabled());
  await page.getByRole("checkbox").check();
  await btn("确认并返回写作").click();
  const toggle = page.getByRole("switch");
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await toggle.click();
  await see("已启用 L1");
  await btn(/^L3/).click();
  await see("已启用 L3");
  await btn("手写要求").click();
  await field("手写档案要求").fill("只用船长视角。");
  await btn("新建并选用").click();
  await btn(/^作者要求/).press("Enter");
  await see("只用船长视角。");
  const custom = field("作者自定义要求");
  await custom.fill("草稿 A");
  await btn("刷新预览").click();
  await see("已刷新");
  await tab("提示词").press("ArrowLeft");
  assert.equal(await tab("文风").getAttribute("aria-selected"), "true");
  await tab("文风").press("ArrowLeft");
  await field("写法简报").fill("另一份草稿");
  assert.ok(await btn("删除").isDisabled());
  await tab("提示词").click();
  assert.equal(await custom.inputValue(), "草稿 A");
  console.log("测试并发冲突和危险操作");
  const snapshot = await remote.status("a");
  await remote.saveProfile("b", {
    workspace, profileId: snapshot.profileId, expectedProfileRevision: snapshot.editor.revision, custom: "另一个会话 B",
  });
  await see("REVISION_CONFLICT");
  assert.ok(await btn("保存要求").isDisabled());
  assert.equal(await custom.inputValue(), "草稿 A");
  await btn("保留草稿，稍后保存").click();
  await btn("保存要求").click();
  await see("自定义要求已保存");
  assert.equal((await remote.status("a")).profileCustom, "草稿 A");
  await tab("档案").click();
  assert.equal(await field("写法简报").inputValue(), "另一份草稿");
  await btn("放弃草稿并载入已保存内容").click();
  await btn("停用").click();
  await btn("取消").click();
  assert.equal((await remote.status("a")).editor.enabled, true);
  await btn("删除").click();
  await btn("取消").click();
  assert.equal((await remote.status("a")).profileId, snapshot.profileId);
  console.log("测试本轮场景、撤回、文风统计和版本对照");
  await tab("写作").click();
  await btn("场景预设与要求").click();
  for (const name of ["日常", "冲突", "情感", "转场", "收束", "悬念"]) {
    await btn(name).click();
    assert.equal(await btn(name).getAttribute("aria-pressed"), "true");
  }
  await field("本轮临时要求").fill("保留悬念，勿交代去向。");
  await btn("仅下轮使用").click();
  await see("下轮生效");
  await tab("提示词").click();
  await btn(/^本轮场景/).press("Enter");
  await see("保留悬念");
  await tab("写作").click();
  await btn("撤回要求").click();
  await see("已清除本轮设置");
  assert.equal((await remote.status("a")).turn.pending, "");
  await tab("文风").click();
  await btn("去导入样本").click();
  await field("样本文本").fill("他把船票塞回口袋。“还有下一班船吗？”\n".repeat(16));
  await btn("导入并分析").click();
  await see("已生成并选用写法简报");
  await btn("查看文风").click();
  await see("第三人称较多");
  await btn("段落").click();
  await btn("生成简报草稿").click();
  const proposed = await field("写法简报").inputValue();
  assert.ok(!proposed.includes("每段"));
  assert.notEqual((await remote.status("a")).profileBrief, proposed);
  await btn("版本对比与另存").click();
  assert.ok(await btn("另存 r1 并启用").isDisabled());
  await btn("保存并启用").click();
  await see("简报已保存");
  await btn("恢复此版").click();
  await btn("取消").click();
  assert.equal((await remote.status("a")).profileBrief, proposed);
  await btn("恢复此版").click();
  await btn("确认恢复此版").click();
  await see("已恢复为新版本");
  assert.notEqual((await remote.status("a")).profileBrief, proposed);
  await btn("版本对比与另存").click();
  await field("另存档案名").fill("合成分支");
  await btn("另存 r2 并启用").click();
  await see("已另存并选用新档案");
  const fork = await remote.status("a");
  assert.equal(fork.editor.name, "合成分支");
  assert.equal(fork.profileBrief, proposed);
  assert.deepEqual(fork.editor.history, []);
  await tab("文风").click();
  await btn("检查生成结果").click();
  await field("待检查片段").fill("门开了。");
  await btn("对照片段").click();
  await see("仅展示数值");
  assert.equal(await field("待检查片段").inputValue(), "");
  await btn("清除片段对照").click();
  await btn("检查下一轮回复").click();
  await btn("取消本轮检查").click();
  await see("已取消检查");
  await btn("检查下一轮回复").click();
  await btn("取消本轮检查").waitFor();
  const emit = (type, data = {}) => plugin.sessions.observe(agents.get("a").session,
    { type, data: { turn: 1, ...data } }, workspaceKey(workspace));
  emit("turn/start");
  emit("assistant/message", { message: { content: [{ type: "text", text: "潮水渐渐退了。".repeat(50) }] } });
  emit("turn/end", { reason: { kind: "completed" } });
  await see("回复对照");
  await tab("写作").click();
  await btn("场景预设与要求").click();
  await btn("日常").click();
  await tab("档案").click();
  await btn("版本对比与另存").click();
  await btn("切换底色").click();
  await btn("夜蓝").click();
  console.log("测试窄栏滚动和撤销");
  for (const name of ["档案", "文风", "提示词", "确认", "写作"]) {
    await tab(name).click();
    for (const width of [240, 288, 320, 360, 420, 540, 640]) {
      await page.setViewportSize({ width, height: 510 });
      const overflow = await page.locator(".dna-panel").evaluate(root =>
        [root, ...root.querySelectorAll(".scroll,.bar,.nav,.block,button")].some(n => n.scrollWidth > n.clientWidth + 1));
      assert.equal(overflow, false, width + " " + name);
    }
  }
  await tab("确认").click();
  await btn("撤销").click();
  await btn("确认撤销").click();
  await see("待确认");
  assert.equal((await remote.status("a")).preview.chars, 0);
  assert.deepEqual(errors, []);
  console.log("Edge 侧栏回归通过。覆盖连接重试、首次确认、档位、手写建档、跨会话冲突、独立草稿、场景、文风、版本、危险操作和七档宽度。");
} finally {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
}
