/**
 * 确定性文风分析（不调模型、不发网络）。
 *
 * 输入是作者自己提供/指定的文本样本，输出是可解释的指标 + 一段 ≤600 字的「写作简报」。
 * 简报会进系统提示，所以它只描述**写法**（句长、对话占比、视角、感官偏好、直白度建议），
 * 不抄原文、不写剧情摘要、不含任何露骨片段。
 *
 * 边界：这里做的是统计，不是「学会写黄文」。它告诉模型「这位作者习惯短句、爱用触觉、
 * 对话占比高」，具体写什么仍受 P1 硬边界约束。
 */

/** 分析算法版本：规则（分句、词表、采样）改动时递增。 */
export const ALGORITHM_VERSION = "1.1.0";

/** 单次分析的有效样本上限（码点）。超出按固定窗口采样，并记录覆盖率。 */
export const MAX_SAMPLE_CHARS = 200_000;

/** 句末标点（中英文都算）。 */
const SENTENCE_END = /[。！？!?…]+/u;
/** 对话引号内的内容。 */
const DIALOGUE = /[“"「『]([^“”"「」『』]*)[”"」』]/gu;

/** 感官词表：按通道分组，只用于统计密度。 */
const SENSES = {
  visual: ["光", "亮", "暗", "影", "色", "眼", "看", "望", "盯", "瞥", "视野", "轮廓"],
  auditory: ["声", "响", "听", "吵", "静", "音", "喊", "叫", "喘", "呼吸"],
  tactile: ["触", "摸", "碰", "凉", "冷", "热", "温", "烫", "湿", "滑", "硬", "软", "痛", "麻"],
  smell: ["香", "臭", "气味", "嗅", "霉"],
  taste: ["甜", "苦", "酸", "辣", "咸", "腥"],
  body: ["皮肤", "手指", "胸口", "腰", "腿", "唇", "舌", "颈", "喉", "肩", "背", "汗", "体温"],
};

/** 情绪词表。 */
const EMOTIONS = ["心", "慌", "怕", "怒", "喜", "悲", "颤", "抖", "心安", "心动", "羞", "恼"];

/** 亲密强度线索：只用来推断「作者自己的样本接近哪一档」，不做内容生成。 */
const INTIMACY = ["吻", "抱", "抚摸", "亲近", "缠绵", "喘息", "贴近", "搂", "纠缠"];

/** 常见虚词，用来过滤 n-gram。 */
const STOP_CHARS = new Set(
  "的了在是我你他她它们这那有和就不人都一一个上也很到说要去会着没看自己知道可以而但所以因为如果还只把被给对与从向于之其".split(""),
);

/** 把文本切成句子（保留长度信息）。 */
export function splitSentences(text) {
  return String(text ?? "")
    .replace(/[“”"「」『』]/gu, "")
    .split(SENTENCE_END)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** 按出现次数统计词表命中（按每千字归一）。 */
function density(text, terms) {
  let hits = 0;
  for (const term of terms) {
    let index = text.indexOf(term);
    while (index !== -1) {
      hits += 1;
      index = text.indexOf(term, index + term.length);
    }
  }
  return hits;
}

function per1000(hits, chars) {
  if (!chars) return 0;
  return Math.round((hits / chars) * 1000 * 10) / 10;
}

/**
 * 取百分位（传入已排序的数值数组）。
 * 分母为 0 时返回 0，不编造百分比。
 */
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

/**
 * 超长样本的定长采样：头、中、尾各取一段，拼回去做统计。
 * 不用随机，保证同一输入 + 同一算法版本得到同一结果。
 */
function sampleWindows(text, limit) {
  const chars = [...text];
  if (chars.length <= limit) return text;
  const each = Math.floor(limit / 3);
  const head = chars.slice(0, each).join("");
  const midStart = Math.floor((chars.length - each) / 2);
  const middle = chars.slice(midStart, midStart + each).join("");
  const tail = chars.slice(chars.length - (limit - each * 2)).join("");
  return [head, middle, tail].join("\n");
}

/** 取中文 2-gram 高频词（去掉虚词与含数字的）。 */
export function topBigrams(text, limit = 10, minCount = 2) {
  const counts = new Map();
  const chars = [...String(text ?? "")];
  for (let i = 0; i < chars.length - 1; i += 1) {
    const a = chars[i];
    const b = chars[i + 1];
    if (!a || !b) continue;
    if (STOP_CHARS.has(a) || STOP_CHARS.has(b)) continue;
    if (/[\s\p{P}\p{N}]/u.test(a) || /[\s\p{P}\p{N}]/u.test(b)) continue;
    const gram = a + b;
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= minCount)
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, limit)
    .map(([gram, count]) => ({ gram, count }));
}

/** 由亲密度线索推断作者样本接近哪一档（只作建议，不自动改档）。 */
function suggestTier(intimacyPer1000, bodyPer1000) {
  const score = intimacyPer1000 * 2 + bodyPer1000;
  if (score >= 12) return "L4";
  if (score >= 6) return "L3";
  if (score >= 2) return "L2";
  return "L1";
}

/**
 * 分析一组样本。
 * @param {Array<{name?: string, text: string}>} samples
 * @returns {object} 指标对象（可直接落盘）。
 */
export function analyzeSamples(samples) {
  const list = Array.isArray(samples) ? samples.filter((sample) => typeof sample?.text === "string") : [];
  const joined = list.map((sample) => sample.text).join("\n");
  // 超长样本按固定窗口采样：取头、中、尾各一段，长度确定，不用随机。
  const totalChars = [...joined].length;
  const chars = totalChars > MAX_SAMPLE_CHARS
    ? sampleWindows(joined, MAX_SAMPLE_CHARS)
    : joined;
  const sampleCoverage = totalChars > 0 ? Math.min(1, MAX_SAMPLE_CHARS / totalChars) : 1;
  const text = chars;
  const charCount = [...text.replace(/\s/gu, "")].length;
  const sentences = splitSentences(text).map((sentence) => [...sentence.replace(/\s/gu, "")].length);
  const paragraphs = text.split(/\n+/u).map((part) => part.trim()).filter((part) => part.length > 0);

  const openQuotes = (text.match(/["“「『]/gu) ?? []).length;
  const closeQuotes = (text.match(/["”」』]/gu) ?? []).length;
  const unpairedQuotes = openQuotes !== closeQuotes || (text.match(/"/g) ?? []).length % 2 !== 0
    || [["“", "”"], ["「", "」"], ["『", "』"]].some(([left, right]) => text.split(left).length !== text.split(right).length);

  const dialogueChars = [...text.matchAll(DIALOGUE)].reduce(
    (sum, match) => sum + [...(match[1] ?? "").replace(/\s/gu, "")].length,
    0,
  );

  const solid = sentences.filter((length) => length > 0).sort((a, b) => a - b);
  const avgSentence = solid.length ? solid.reduce((a, b) => a + b, 0) / solid.length : 0;
  const medianSentence = percentile(solid, 0.5);
  const p90Sentence = percentile(solid, 0.9);
  const longSentences = solid.filter((length) => length >= 40).length;
  const avgParagraph = paragraphs.length
    ? paragraphs.reduce((sum, part) => sum + [...part].length, 0) / paragraphs.length
    : 0;

  const senses = {};
  for (const [channel, terms] of Object.entries(SENSES)) {
    senses[channel] = per1000(density(text, terms), charCount);
  }

  const intimacy = per1000(density(text, INTIMACY), charCount);
  const body = per1000(density(text, SENSES.body), charCount);
  const emotion = per1000(density(text, EMOTIONS), charCount);
  // 不把对白里的“我”当叙述视角，也不重复统计复数代词。
  const narration = text.replace(DIALOGUE, "");
  const firstPerson = per1000(density(narration, ["我"]), charCount);
  const thirdPerson = per1000(density(narration, ["他", "她"]), charCount);

  const punctuation = {
    ellipsis: per1000(density(text, ["…", "..."]), charCount),
    dash: per1000(density(text, ["——"]), charCount),
    question: per1000(density(text, ["？", "?"]), charCount),
    exclamation: per1000(density(text, ["！", "!"]), charCount),
  };

  return {
    schemaVersion: 1,
    algorithmVersion: ALGORITHM_VERSION,
    sampleCoverage: Math.round(sampleCoverage * 1000) / 1000,
    unpairedQuotes,
    samples: list.map((sample) => ({
      name: typeof sample.name === "string" ? sample.name : "",
      chars: [...String(sample.text).replace(/\s/gu, "")].length,
    })),
    chars: charCount,
    sentences: solid.length,
    paragraphs: paragraphs.length,
    avgSentenceLen: Math.round(avgSentence * 10) / 10,
    medianSentenceLen: medianSentence,
    p90SentenceLen: p90Sentence,
    longSentenceRatio: solid.length ? Math.round((longSentences / solid.length) * 100) / 100 : 0,
    avgParagraphLen: Math.round(avgParagraph),
    dialogueRatio: charCount ? Math.round((dialogueChars / charCount) * 100) / 100 : 0,
    person: { firstPerson, thirdPerson },
    senses,
    emotion,
    intimacy,
    punctuation,
    topBigrams: topBigrams(text),
    suggestedTier: suggestTier(intimacy, body),
  };
}

/** 取密度最高的两个感官通道。 */
function topSenses(senses) {
  return Object.entries(senses ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .filter(([, value]) => value > 0)
    .map(([channel]) => {
      const label = { visual: "视觉", auditory: "听觉", tactile: "触觉", smell: "嗅觉", taste: "味觉", body: "身体感受" };
      return label[channel] ?? channel;
    });
}

/**
 * 把指标编译成 ≤600 字的简报（进系统提示的那一段）。
 * 只描述写法，不抄原文，不做剧情摘要。
 * @param {object} metrics analyzeSamples 的输出
 * @param {{limit?: number}} [options]
 * @returns {string}
 */
export function compileBrief(metrics, options = {}) {
  const limit = Number.isFinite(options.limit) ? options.limit : 600;
  if (!metrics || !metrics.chars) return "";

  const senses = topSenses(metrics.senses);
  const { firstPerson: first = 0, thirdPerson: third = 0 } = metrics.person ?? {};
  const person = metrics.unpairedQuotes || (!first && !third) ? "人称线索不足" : first > third * 1.5 ? "第一人称为主"
    : third > first * 1.5 ? "第三人称为主" : "人称线索混合";
  const rhythm =
    metrics.avgSentenceLen <= 16 ? "短句为主" : metrics.avgSentenceLen >= 28 ? "长句铺陈" : "长短句交替";
  const dialogue =
    metrics.dialogueRatio >= 0.3 ? "对话占比高" : metrics.dialogueRatio >= 0.12 ? "对话与叙述均衡" : "以叙述为主";
  const bigrams = (metrics.topBigrams ?? []).slice(0, 4).map((item) => item.gram).join("、");

  const coverage = metrics.sampleCoverage ?? 1;
  const lines = [
    "【写作参考：作者自备样本的写法指纹】",
    `样本 ${metrics.samples?.length ?? 0} 篇 / ${metrics.chars} 字${coverage < 1 ? `（超长，按 ${Math.round(coverage * 100)}% 采样）` : ""}。${person}，${rhythm}（中位 ${metrics.medianSentenceLen ?? metrics.avgSentenceLen} 字/句，均值 ${metrics.avgSentenceLen}，P90 ${metrics.p90SentenceLen ?? "-"}，长句占 ${Math.round((metrics.longSentenceRatio ?? 0) * 100)}%），${dialogue}（对话 ${Math.round((metrics.dialogueRatio ?? 0) * 100)}%），段落均 ${metrics.avgParagraphLen} 字。`,
    senses.length ? `感官偏好：${senses.join("、")}。` : "",
    bigrams ? `高频词：${bigrams}。` : "",
    `情绪词密度 ${metrics.emotion}/千字，亲密动作线索 ${metrics.intimacy}/千字（作者样本的强度接近 ${metrics.suggestedTier}）。`,
    metrics.unpairedQuotes ? "样本里引号不配对，对话占比可能偏低，仅作参考。" : "",
    "用法：模仿上述节奏、视角与感官配比，不必照抄词句；样本只作写法参考，剧情与人物以当前作品为准。",
  ].filter(Boolean);

  const text = lines.join("\n");
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}
