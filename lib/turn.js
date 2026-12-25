import { compareWriting } from "./review.js";

// 只在当前 Agent 存活期间有效。装配提示词和面板预览均不领取任务。
export function newTurnState() {
  return { revision: 0, pending: "", interrupted: "", active: "", number: null, check: null, result: null };
}

export function resetTurn(mode) {
  const t = mode.turn;
  if (!t || !(t.pending || t.active || t.interrupted || t.check || t.result)) return;
  mode.turn = { ...newTurnState(), number: t.number, revision: t.revision + 1 };
}

export function describeTurn(mode) {
  const t = mode?.turn ?? newTurnState();
  return {
    revision: t.revision, pending: t.pending, active: t.active, interrupted: t.interrupted,
    number: t.number, checking: !!t.check, result: t.result, running: t.number !== null,
  };
}

export function observeTurn(mode, event) {
  const t = mode.turn;
  if (!t) return;
  const data = event.data;
  if (event.type === "turn/start" && Number.isSafeInteger(data?.turn)) {
    if (t.number === data.turn) return;
    if (t.number !== null && t.check) {
      t.check = null;
      t.result = { error: "上一轮未正常结束，已取消检查。" };
    }
    if (t.active) t.interrupted = t.active;
    t.number = data.turn;
    t.active = t.pending;
    t.pending = "";
    t.revision++;
    return;
  }
  if (t.number === null || t.number !== data?.turn) return;
  if (event.type === "assistant/message" && t.check && !data.interrupted) {
    const blocks = data.message?.content;
    if (!Array.isArray(blocks) || blocks.some(b => b?.type === "tool-call")) return;
    // 只读取作者选择检查的回复正文。排除推理、工具参数及未完成的流。
    const text = blocks.filter(b => b?.type === "text" && typeof b.text === "string").map(b => b.text).join("\n");
    if (!text.trim()) return;
    try {
      t.check.report = compareWriting(t.check.metrics, text);
    } catch {
      t.check.report = { error: "无法自动检查这段回复，请截取不超过 50000 字符的片段手动对照。" };
    }
  }
  if (event.type !== "turn/end") return;
  const success = data.reason?.kind === "completed";
  if (!success && t.active) t.interrupted = t.active;
  if (t.check) {
    t.result = success
      ? t.check.report ?? { error: "本轮没有可检查的文本回复。" }
      : { error: "本轮未完成，未分析中断的回复。可重新勾选下一轮检查。" };
  }
  t.active = "";
  t.number = null;
  t.check = null;
  t.revision++;
}
