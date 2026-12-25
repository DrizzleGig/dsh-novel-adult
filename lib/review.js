import { ALGORITHM_VERSION, analyzeSamples } from "./style.js";

const round = x => Math.round(x * 10) / 10;
const pct = x => round(100 * x);
const signals = [
  ["avgSentenceLen", "平均句长", "字", 4, "可在动作转折处断句。", "可合并连续的短句，保留动作之间的因果。"],
  ["dialogueRatio", "对话占比", "%", 12, "把一部分解释交给动作和环境。", "可让人物用一句对话透露关键信息。"],
  ["longSentenceRatio", "长句占比", "%", 10, "检查 40 字及以上的句子是否承载过多动作。", "可把同一视角下的连续观察连成一句。"],
  ["avgParagraphLen", "平均段长", "字", 18, "可在视角或动作切换处另起一段。", "同一个动作的反应可留在同一段。"],
];

export function styleSummary(m) {
  if (!Number.isFinite(m?.chars) || m.chars <= 0 || !Number.isFinite(m.sentences) ||
      !Number.isFinite(m.person?.firstPerson) || !Number.isFinite(m.person?.thirdPerson) ||
      !signals.every(([k]) => Number.isFinite(m[k]))) return null;
  const { firstPerson: first, thirdPerson: third } = m.person;
  const person = m.unpairedQuotes || (!first && !third) ? "线索不足" : first > third * 1.5 ? "第一人称较多"
    : third > first * 1.5 ? "第三人称较多" : "人称混合";
  const warnings = [];
  if (m.algorithmVersion !== ALGORITHM_VERSION) warnings.push("旧版统计可能包含对白代词，建议重新导入样本。");
  if (m.chars < 200 || m.sentences < 5) warnings.push("样本较短，建议补充连续段落。");
  if (m.unpairedQuotes) warnings.push("引号未配对，请核对对话占比。");
  if ((m.sampleCoverage ?? 1) < 1) warnings.push("长文本按开头、中段和结尾抽样。");
  return {
    chars: m.chars, coverage: pct(m.sampleCoverage ?? 1), sentences: m.sentences,
    person, first, third, warnings, short: m.chars < 200 || m.sentences < 5, unpaired: !!m.unpairedQuotes, version: m.algorithmVersion,
    rows: signals.map(([key, name, unit]) => ({ key, name, unit, value: unit === "%" ? pct(m[key]) : m[key] })),
    hints: [
      ["句长", "平均每句约 " + m.avgSentenceLen + " 字，长句占 " + pct(m.longSentenceRatio) + "%。"],
      ["段落", "每段平均约 " + m.avgParagraphLen + " 字。"],
      ["对话", "对话约占 " + pct(m.dialogueRatio) + "%。"],
      ["人称", person.includes("较多") ? person + "，视角服从当前场景。" : ""],
    ].filter(([name, text]) => text && (name !== "对话" || !m.unpairedQuotes)),
  };
}

// 只返回统计和修改线索。没有全文、原句和候选文本的高频词。
export function compareWriting(reference, text) {
  const sample = styleSummary(reference);
  if (!sample) throw Object.assign(new Error("请先选择有样本统计的档案。"), { code: "BAD_ARGS" });
  if (typeof text !== "string" || !text.trim() || text.length > 50000) {
    throw Object.assign(new Error("请输入 1 至 50000 个字符的对照片段。"), { code: "BAD_ARGS" });
  }
  const candidate = styleSummary(analyzeSamples([{ text }]));
  if (!candidate) throw Object.assign(new Error("没有可统计的文字。"), { code: "BAD_ARGS" });
  const uncertain = sample.short || candidate.short;
  const rows = sample.rows.map((row, i) => {
    const [, , unit, min, higher, lower] = signals[i];
    const actual = candidate.rows[i].value;
    const delta = round(actual - row.value);
    const unreliable = row.key === "dialogueRatio" && (sample.unpaired || candidate.unpaired);
    const threshold = unit === "%" ? min : Math.max(min, row.value * 0.3);
    const advice = !unreliable && !uncertain && Math.abs(delta) >= threshold ? (delta > 0 ? higher : lower) : "";
    return { ...row, actual, delta, advice, unreliable };
  });
  const shift = !uncertain && sample.person.endsWith("较多") && candidate.person.endsWith("较多")
    && sample.person !== candidate.person;
  return { rows, chars: candidate.chars, person: candidate.person, referencePerson: sample.person,
    uncertain, warnings: [...candidate.warnings, ...(shift ? ["人称倾向变化，检查这一场是否有意切换视角。"] : [])] };
}
