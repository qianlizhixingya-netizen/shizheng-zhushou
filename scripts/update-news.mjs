#!/usr/bin/env node
/**
 * 时政研习室自动更新脚本（不调用任何 AI API）
 * 1. 抓取权威来源首页与文章页；2. 去重、分类、按规则排序；3. 生成按日期保存的数据文件。
 */
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OFFLINE = process.argv.includes("--offline");
const VERBOSE = process.argv.includes("--verbose");
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ShizhengStudyBot/1.0";
const CATEGORY = { china: "中国时政", international: "国际时政", academic: "学术与高教" };
const MAX_ARTICLE_FETCH = 72;
const MAX_AGE_DAYS = 3;

function log(...args) { if (VERBOSE) console.log(...args); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function pad(value) { return String(value).padStart(2, "0"); }
function nowISO() { return new Date().toISOString(); }
function todayISO() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function normalizeDate(year, month, day) {
  const y = Number(year), m = Number(month), d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
function daysBetween(isoA, isoB) {
  return Math.round((Date.parse(`${isoB}T00:00:00Z`) - Date.parse(`${isoA}T00:00:00Z`)) / 86400000);
}
function shiftDate(iso, amount) {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + amount); return d.toISOString().slice(0, 10);
}
function hash(value, length = 10) { return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, length); }
function normalizeTitle(value) { return String(value || "").replace(/[\s·•—\-_:：，。、“”‘’！？!?（）()《》【】\[\]|｜]/g, "").toLowerCase(); }
function cleanInline(value) { return String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim(); }

const NAMED_ENTITIES = { nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", mdash: "—", ndash: "–", middot: "·", hellip: "…", times: "×", copy: "©", reg: "®", trade: "™", laquo: "«", raquo: "»" };
function decodeHtml(value) {
  return String(value || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}
function stripTags(html) { return cleanInline(decodeHtml(String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))); }

function decodeBuffer(buffer, contentType = "") {
  const head = buffer.subarray(0, 4096).toString("latin1");
  const charsetMatch = String(contentType).match(/charset\s*=\s*["']?([\w-]+)/i) || head.match(/charset\s*=\s*["']?([\w-]+)/i);
  const charset = (charsetMatch ? charsetMatch[1] : "utf-8").toLowerCase();
  let decoder;
  try { decoder = new TextDecoder(/gb|gb2312|gbk|gb18030/.test(charset) ? "gb18030" : "utf-8"); }
  catch { decoder = new TextDecoder("utf-8"); }
  return decoder.decode(buffer).replace(/^\uFEFF/, "");
}

async function fetchText(url, timeout = 22000) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeout),
        headers: { "User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6" }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      return { text: decodeBuffer(buffer, response.headers.get("content-type") || ""), url: response.url || url, contentType: response.headers.get("content-type") || "" };
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(450);
    }
  }
  throw lastError || new Error("fetch failed");
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor; cursor += 1;
      try { results[index] = await worker(items[index], index); }
      catch (error) { results[index] = { __error: error }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function dateFromUrl(url) {
  const patterns = [
    /\/(20\d{2})(\d{2})(\d{2})\//,
    /\/t(20\d{2})(\d{2})(\d{2})_/,
    /\/(20\d{2})(\d{2})\/(\d{2})\//
  ];
  for (const pattern of patterns) {
    const match = String(url).match(pattern);
    if (match) { const date = normalizeDate(match[1], match[2], match[3]); if (date) return date; }
  }
  return null;
}

function extractPublishedDate(html, url) {
  const head = String(html || "").slice(0, 80000);
  const metaNames = "(?:article:published_time|article:modified_time|pubdate|publishdate|publish_date|datePublished|firstpublishedtime|PubDate|ptime)";
  const metaPatterns = [
    new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${metaNames}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["']${metaNames}["']`, "i")
  ];
  for (const pattern of metaPatterns) {
    const match = head.match(pattern);
    if (match) {
      const dateMatch = match[1].match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
      if (dateMatch) { const date = normalizeDate(dateMatch[1], dateMatch[2], dateMatch[3]); if (date) return date; }
    }
  }
  const jsonLd = head.match(/"datePublished"\s*:\s*"([^"]+)"/i) || head.match(/"dateModified"\s*:\s*"([^"]+)"/i);
  if (jsonLd) {
    const d = jsonLd[1].match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
    if (d) { const date = normalizeDate(d[1], d[2], d[3]); if (date) return date; }
  }
  const textPatterns = [
    /(?:发布时间|发布日期|成文日期|发布于|时间)[：:\s<][^0-9]{0,35}(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/,
    /(20\d{2})年(\d{1,2})月(\d{1,2})日\s*\d{1,2}:\d{2}/
  ];
  for (const pattern of textPatterns) {
    const match = head.match(pattern);
    if (match) { const date = normalizeDate(match[1], match[2], match[3]); if (date) return date; }
  }
  return dateFromUrl(url) || null;
}

const BOILERPLATE = /责任编辑|扫一扫|分享到|打印本页|关闭窗口|相关阅读|相关稿件|相关链接|【我要纠错】|版权声明|版权所有|京ICP|网站标识码|主办单位|承办单位|国务院客户端|新华社记者\s*摄|点击查看全文|上一篇|下一篇|【纠错】|举报/;
function stripDateline(text) {
  return cleanInline(text)
    .replace(/^新华社[^，。]{0,18}?\d{1,2}月\d{1,2}日电(（[^）]{0,70}）)?\s*/, "")
    .replace(/^央视网消息(（[^）]{0,70}）)?[：:\s]*/, "")
    .replace(/^据新华社[^，。]{0,25}[，,]\s*/, "")
    .trim();
}
function trimAtSentence(text, maxLength = 200) {
  const clean = cleanInline(text);
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength);
  const lastStop = Math.max(slice.lastIndexOf("。"), slice.lastIndexOf("；"), slice.lastIndexOf("！"), slice.lastIndexOf("？"));
  return `${(lastStop > maxLength * 0.52 ? slice.slice(0, lastStop + 1) : slice).trim()}…`;
}

function extractExcerpt(html, url) {
  let body = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ").replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ").replace(/<aside[\s\S]*?<\/aside>/gi, " ");
  const contentMatch = body.match(/<div[^>]*class=["'][^"']*pages_content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || body.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (contentMatch && contentMatch[1].length > 120) body = contentMatch[1];
  let paragraphs = Array.from(body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)).map((match) => stripDateline(stripTags(match[1])));
  if (paragraphs.filter((text) => text.length >= 35).length < 2) {
    paragraphs = body.replace(/<\/(div|section|br|li|h\d)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").split(/\n+/).map((line) => stripDateline(cleanInline(decodeHtml(line))));
  }
  const usable = paragraphs.filter((text) => text.length >= 32 && text.length <= 900 && !BOILERPLATE.test(text) && !/^(来源|作者|编辑|记者|摄影|原标题)[：:]/.test(text) && /[\u4e00-\u9fff]/.test(text));
  let excerpt = "";
  for (const paragraph of usable) {
    if (excerpt && excerpt.length + paragraph.length > 205) break;
    excerpt += paragraph;
    if (excerpt.length >= 95) break;
  }
  if (!excerpt) {
    const desc = String(html || "").match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i) || String(html || "").match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i);
    if (desc) excerpt = stripDateline(stripTags(desc[1]));
  }
  return trimAtSentence(excerpt, 200);
}

function extractFullText(html) {
  let body = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ").replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ").replace(/<aside[\s\S]*?<\/aside>/gi, " ");
  const contentMatch = body.match(/<div[^>]*class=["'][^"']*pages_content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || body.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (contentMatch && contentMatch[1].length > 150) body = contentMatch[1];
  let paragraphs = Array.from(body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)).map((match) => stripDateline(stripTags(match[1])));
  if (paragraphs.filter((text) => text.length >= 20).length < 2) {
    paragraphs = body.replace(/<\/(div|section|br|li|h\d)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").split(/\n+/).map((line) => stripDateline(cleanInline(decodeHtml(line))));
  }
  const seen = new Set();
  const usable = paragraphs.filter((text) => {
    if (text.length < 12 || text.length > 3500 || BOILERPLATE.test(text)) return false;
    if (/^(来源|作者|编辑|记者|摄影|原标题|责任编辑|扫一扫|分享到|打印本页|关闭窗口)[：:]/.test(text)) return false;
    if (!/[\u4e00-\u9fff]/.test(text) || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
  const text = usable.join("\n\n").slice(0, 18000).trim();
  return { text, status: text.length >= 80 ? "full" : "unavailable" };
}

function cleanFullText(value) {
  return decodeHtml(String(value || "")).replace(/\r/g, "").split(/\n{2,}/).map((part) => part.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n\n").slice(0, 18000);
}

const SOURCE_RULES = {
  gov: {
    link: /content_\d+\.(?:htm|html?)/i,
    path: /\/(yaowen|zhengce|lianbo|hudong)\//i,
    excludeUrl: /\/home\/toutu\/|\/zhuanti\//i,
    includeTitle: /中央|国务院|习近平|李强|中办|国办|通知|意见|决定|条例|办法|规划|方案|批复|会议|政策|改革|就业|医疗|医保|教育|科技|养老|消费|财政|经济|预算|安全|事故|救灾|投资|民营|人才|数据|报告|市场|开放|振兴|生态|债|住房|春节|元旦|老干部|友好/
  },
  xinhua_world: {
    link: /\/c\.html$/i,
    path: /\/(world|silkroad)\//i,
    excludeUrl: /\/politics\/|\/fortune\/|\/legal\//i,
    includeTitle: /联合国|安理会|峰会|全球|世界|国际|联合声明|会晤|经济|贸易|关税|制裁|预算|法案|协议|冲突|停火|袭击|选举|外交|合作|开放|发展|治理|公约|组织|年会|论坛|出口管制|安全|防务|核|能源|气候/
  },
  un: {
    link: /\/zh\/story\/20\d{2}\/\d{2}\/\d+/i,
    path: /\/(story|news)\//i,
    excludeTitle: /子午播报|世界进行时|会客厅|前方视野|专题报道|谁是下一任|现场观察|妈祖|地球卫士/
  },
  cas: {
    link: /t20\d{6}_\d+\.s?html?/i,
    path: /\/2026\d{2}\//i,
    includeTitle: /研究|揭示|发现|进展|突破|解析|研制|研发|启动|试点|发布|建设|认证|培训|论坛|联合体|技术经理人|科研/,
    excludeTitle: /党组|党委|巡视|宣讲|传达|学习|老干部|报告会|联组学习|调研|活动举办|荣获|表彰/
  },
  most: {
    link: /t20\d{6}_\d+\.s?html?/i,
    path: /\/kjbgz\/|\/kjzc\/|\/kjxw\//i,
    includeTitle: /发布|通知|指引|规划|政策|会议|合作|启动|部署|意见|办法|方案|科技|创新|专项|重点研发|论坛|青年科学家|会见|部长|项目|成果/,
    excludeTitle: /老干部|党建|巡视|宣讲|报告会/
  },
  moe: {
    link: /t20\d{6}_\d+\.s?html?/i,
    path: /\/jyb_xwfb\/|\/srcsite\//i,
    includeTitle: /教育|高校|学校|学生|教师|人才|学科|专业|本科|研究生|就业|科技|人工智能|改革|通知|意见|规划|部署|会议|发布|方案|评估|学位|招生/
  }
};

const SOURCE_PRIORITY = { gov: 20, xinhua_world: 17, un: 17, cas: 15, most: 15, moe: 16 };
const SOURCE_MAX_FETCH = { gov: 16, xinhua_world: 12, un: 10, cas: 10, most: 8, moe: 8 };
const BOOST_RULES = [
  [/中央经济工作会议|中央政治局|中共中央|中办|国办|国务院令|十五五|全国.{0,8}会议/, 18],
  [/习近平/, 16],
  [/李强|赵乐际|王沪宁|蔡奇|丁薛祥|李希/, 11],
  [/决定|意见|通知|规划|条例|办法|方案|批复|政策|改革|部署|发布|实施/, 9],
  [/就业|医疗|医保|教育|养老|消费|财政|预算|经济|金融|债务|安全|事故|救灾|民营|投资|科技|人才|人工智能|乡村振兴|生态/, 7],
  [/联合国|安理会|世界|全球|国际|联合声明|会晤|贸易|关税|制裁|冲突|停火|袭击|选举|法案|预算|协议|出口管制/, 8],
  [/研究|揭示|发现|进展|突破|解析|研制|认证|试点|联合体|科研/, 7],
  [/青年科学家|论坛|培训|技术经理人|人才/, 5]
];
const PENALTY_RULES = [
  [/访谈|手记|故事|特写|图集|图片|视频|直播|花絮|通讯丨|全球连线|走进彼此|圣诞|旅游|美食|体育|娱乐|明星|镜观|年度记忆|会客厅|前方视野|子午播报|世界进行时/, 26],
  [/系列报道|系列访谈|战地|回望|年度人物/, 7],
  [/会见|会谈|致贺信|贺电|慰问|考察|调研/, 4]
];

function candidateScore(source, title) {
  let score = SOURCE_PRIORITY[source.id] || 12;
  BOOST_RULES.forEach(([pattern, value]) => { if (pattern.test(title)) score += value; });
  PENALTY_RULES.forEach(([pattern, value]) => { if (pattern.test(title)) score -= value; });
  if (source.id === "un" && /任命|公约|决议|通过|警告|调查团|人权专家/.test(title)) score += 5;
  if (source.id === "cas" && /研究|揭示|发现|进展|突破/.test(title)) score += 4;
  if (source.id === "moe" && /通知|意见|规划|方案|部署|评估/.test(title)) score += 5;
  return Math.max(28, Math.min(100, score));
}

function parseCandidates(source, html) {
  const rule = SOURCE_RULES[source.id] || {};
  const today = todayISO();
  const candidates = [];
  const seen = new Set();
  for (const match of String(html).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeHtml(match[1]).trim();
    const title = stripTags(match[2]);
    if (!href || href.startsWith("#") || /^javascript:|^mailto:/i.test(href)) continue;
    if (title.length < 10 || title.length > 92) continue;
    let url;
    try { url = new URL(href, source.url); } catch { continue; }
    url.hash = "";
    const cleanUrl = url.href;
    if (!/^https?:/i.test(cleanUrl)) continue;
    if (rule.link && !rule.link.test(cleanUrl)) continue;
    if (rule.path && !rule.path.test(url.pathname)) continue;
    if (rule.excludeUrl && rule.excludeUrl.test(cleanUrl)) continue;
    if (rule.includeTitle && !rule.includeTitle.test(title)) continue;
    if (rule.excludeTitle && rule.excludeTitle.test(title)) continue;
    const fingerprint = normalizeTitle(title).slice(0, 44);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    let publishedAt = dateFromUrl(cleanUrl);
    if (publishedAt && (publishedAt > today || daysBetween(publishedAt, today) > 5)) continue;
    candidates.push({
      sourceId: source.id, source: source.name, group: source.group, category: source.category, note: source.note,
      title, url: cleanUrl, publishedAt: publishedAt || today, dateFromUrl: publishedAt,
      score: candidateScore(source, title)
    });
  }
  return candidates.sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt));
}

function classifyArticle(candidate) {
  if (candidate.sourceId === "cas" || candidate.sourceId === "most" || candidate.sourceId === "moe") return "academic";
  if (candidate.sourceId === "xinhua_world" || candidate.sourceId === "un") return "international";
  const text = `${candidate.title} ${candidate.excerpt || ""}`;
  const academicStrong = /教育部|高校|高等学校|学科|专业设置|研究生|本科|招生|教师|人才|科研|科技|实验室|中科院|工程院|基金委|人工智能|新质生产力/.test(text);
  const nationalPolicy = /中央|国务院|中共中央|中办|国办|全国|政策|规划|条例|法律|预算|财政|经济|会议|就业|医疗|医保|消费|养老|安全|乡村振兴|生态/.test(text);
  return academicStrong && !nationalPolicy ? "academic" : "china";
}

function domainFor(text) {
  const test = (pattern) => pattern.test(text);
  if (test(/联合国|安理会|全球|世界|国际|外交|会晤|联合声明|出口管制|关税|制裁|冲突|停火|袭击|各国|外国|美国|日本|韩国|俄罗斯|欧洲|中亚|东盟|欧盟|中东|伊朗|以色列|乌克兰|古巴|世卫|国际组织/)) return "international";
  if (test(/人工智能|数字|数据|网络|平台|算法|政务平台|网络安全|信息技术|大模型|多模态/)) return "digital";
  if (test(/就业|招聘|毕业生|农民工|灵活就业|新就业形态|欠薪|家政|收入|创业/)) return "employment";
  if (test(/医院|医疗|医保|卫生|健康|药品|患者|疾病|病毒|疾控|养老|养老金|社会保障|救助|困难群众/)) return "welfare";
  if (test(/教育部|教育强国|教育事业|高等教育|基础教育|职业教育|学校教育|高校|学校|学生|教师|人才|学科|学位|教学|课程|研究生|本科|青年科学家/)) return "education";
  if (test(/财政|预算|经济|金融|货币|消费|投资|民营|市场|贸易|开放|产业|企业|地方债务|以旧换新|内需/)) return "economy";
  if (test(/安全|应急|事故|隐患|救灾|防灾|风险|地震|雨雪|债务风险|防洪/)) return "risk";
  if (test(/民主生活会|从严治党|党建|作风|政绩观|巡视|干部|基层|治理|监管|形式主义|放管服|民主集中制/)) return "governance";
  if (test(/研究|科研|科学|技术|实验|材料|能源|天文|机制|突破|进展|联合体|实验室|成果|专利/)) return "research";
  return "general";
}

const DOMAIN_TEXT = {
  international: {
    common: "容易以时政常识形式考查国际组织、重要会议、地区热点和中国的立场主张。",
    essay: "可作为“全球治理、开放型世界经济、人类命运共同体”等申论主题的国际背景材料。",
    interview: "面试中可用于国际形势、全球治理、中国外交等综合分析题；先讲事实，再讲影响和中国立场。",
    mpa: "可延伸“全球治理机制、国际组织、比较公共政策”等选题，常用比较案例研究、文本分析或访谈。"
  },
  digital: {
    common: "数字政府、人工智能、网络安全等是近年常识与面试的高频背景。",
    essay: "可用于数字政府、人工智能治理、数据安全、技术向善等申论题，适合从“赋能”与“风险”两面展开。",
    interview: "面试可谈技术赋能与风险防控如何平衡，落到制度、能力、伦理和公众权益。",
    mpa: "适合数字治理、平台监管、公共数据安全、算法问责、技术伦理等选题；可用案例研究、政策文本分析或访谈。",
    work: "高校可关注人工智能对科研范式、学术伦理、数据安全和人才培养的影响。"
  },
  employment: {
    common: "就业优先政策、重点群体就业、新就业形态容易成为时政常识和面试背景。",
    essay: "可用于就业优先、青年就业、灵活就业权益、人工智能就业影响等申论题，适合结合“稳企业—稳岗位—稳收入”展开。",
    interview: "面试可从就业容量、就业结构、重点群体、权益保障四个层次回答。",
    mpa: "可研究就业政策执行、重点群体就业服务、平台用工监管、AI就业影响评估；方法可用问卷、访谈或政策试点评估。"
  },
  welfare: {
    common: "医保、养老、社会救助、公立医院改革等是民生类常识高频点。",
    essay: "可用于公共服务均等化、社会保障、健康中国、兜底性民生建设等申论题，强调普惠性、基础性、兜底性。",
    interview: "面试可围绕“尽力而为、量力而行”和群众可感可及谈政策落点。",
    mpa: "适合公共服务供给、医保支付、社会救助精准识别、医养结合等选题；可用案例研究、访谈或二手数据分析。"
  },
  education: {
    common: "教育强国、高校分类发展、人才培养和青年科技人才是常考背景。",
    essay: "可用于教育科技人才一体推进、人才培养、青年就业、高校服务国家战略等申论题。",
    interview: "面试可谈高校如何服务国家需求、如何培养拔尖创新人才，以及学生就业与心理健康支持。",
    mpa: "可研究高校治理、科研评价、产教融合、青年人才政策、教育资源配置；方法可用政策文本、比较案例或访谈。",
    work: "高校教师和管理人员可关注学科布局、人才培养、科研评价、就业服务和国际合作。"
  },
  economy: {
    common: "财政货币政策、扩大内需、消费、民营经济、统一大市场是经济类常识高频点。",
    essay: "可用于扩大内需、积极财政政策、民营经济、统一大市场、高水平开放等申论题，适合作为政策背景和论据。",
    interview: "面试可从“稳预期、扩内需、强产业、防风险”等角度分析经济政策。",
    mpa: "可延伸产业政策、预算绩效、地方财政可持续性、营商环境、消费政策评估等选题；适合政策文本分析、面板数据或案例研究。"
  },
  risk: {
    common: "安全生产、防灾减灾、地方政府债务和金融风险是“统筹发展和安全”的常考内容。",
    essay: "可用于统筹发展和安全、韧性城市、基层应急能力、风险源头治理等申论题。",
    interview: "面试可围绕“预防为主、关口前移、责任闭环、科技支撑”提出对策。",
    mpa: "可研究应急管理体制、风险预警、隐患排查、跨部门协同、灾害治理；可用案例过程追踪、访谈或比较研究。"
  },
  governance: {
    common: "全面从严治党、正确政绩观、民主集中制、基层减负是党建和治理类重要考点。",
    essay: "可用于作风建设、基层治理、为基层减负、干部担当作为等申论题，注意从制度和机制层面分析。",
    interview: "面试可结合“调查研究、求真务实、群众立场、制度约束”谈落实。",
    mpa: "可研究基层负担、政策执行偏差、干部激励、数字形式主义、协同治理等选题；常用访谈、参与式观察或案例研究。"
  },
  research: {
    common: "重大科研进展、科技政策和科学精神可作为科技类常识背景。",
    interview: "面试可用于“科技创新与人才培养”“科技自立自强”“有组织科研”等综合分析题。",
    mpa: "这不是传统公共管理核心议题，但可作为“有组织科研、学科交叉、科技评价、成果转化”的背景案例，不建议直接做纯技术研究。",
    work: "高校教师可关注科研组织模式、跨学科合作、成果转化、科研评价和技术经理人队伍建设。"
  },
  general: {
    common: "可作为时政常识和面试背景积累，重点记住时间、主体、核心措施。",
    essay: "可作为申论材料积累，先概括事实，再提炼背后的治理理念或政策工具。",
    interview: "面试可用于综合分析题，建议按“是什么—为什么—影响—怎么办”组织表达。",
    mpa: "可尝试转化为公共管理研究问题，但需要进一步确认是否有明确政策主体、执行过程或可获取的数据。"
  }
};

function addUse(uses, label, field, domain) {
  if (!label || uses.some((use) => use.label === label)) return;
  const text = (DOMAIN_TEXT[domain] && DOMAIN_TEXT[domain][field]) || DOMAIN_TEXT.general[field] || DOMAIN_TEXT.general.mpa;
  if (text) uses.push({ label, text });
}

function buildUses(article) {
  const text = `${article.title} ${article.excerpt || ""}`;
  const domain = domainFor(text);
  const uses = [];
  if (article.category === "academic") {
    const workDomain = domain === "education" || domain === "digital" ? domain : "research";
    addUse(uses, "高校工作", "work", workDomain);
    if (domain === "research") addUse(uses, "MPA选题", "mpa", "research");
    else addUse(uses, "MPA选题", "mpa", domain);
    addUse(uses, "面试", "interview", domain === "research" ? "research" : domain);
    if (/政策|改革|评价|规划|通知|意见|人才|教育|就业/.test(text)) addUse(uses, "申论", "essay", domain === "research" ? "education" : domain);
  } else {
    addUse(uses, "面试", "interview", domain);
    addUse(uses, "申论", "essay", domain);
    addUse(uses, "MPA选题", "mpa", domain);
    if (/会议|条例|决定|通知|规划|联合国|公约|组织|预算|财政|就业|医保|人工智能|数字|经济|预算|%.*%|万亿元|亿人次/.test(text)) addUse(uses, "考公常识", "common", domain);
  }
  if (uses.length < 2) addUse(uses, "阅读提示", "mpa", "general");
  return uses.slice(0, 4);
}

function makeId(article) {
  const prefix = article.category === "international" ? "i" : article.category === "academic" ? "a" : "c";
  return `${prefix}-${hash(`${article.category}|${article.url}|${normalizeTitle(article.title)}`, 10)}`;
}

function normalizeArticle(raw) {
  const article = {
    id: raw.id || makeId(raw),
    category: CATEGORY[raw.category] ? raw.category : "china",
    title: cleanInline(raw.title),
    url: raw.url || "",
    source: raw.source || "权威来源",
    sourceId: raw.sourceId || "",
    publishedAt: raw.publishedAt || "",
    excerpt: cleanInline(raw.excerpt || ""),
    score: Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(100, Number(raw.score))) : 60,
    fullText: cleanFullText(raw.fullText || ""),
    fullTextStatus: raw.fullTextStatus === "full" && cleanFullText(raw.fullText || "").length >= 80 ? "full" : "unavailable"
  };
  if (Array.isArray(raw.examTags)) article.examTags = raw.examTags.filter((tag) => tag && tag.label).slice(0, 4);
  if (Array.isArray(raw.uses) && raw.uses.length) {
    article.uses = raw.uses.map((use) => typeof use === "string" ? { label: use, text: (DOMAIN_TEXT.general.mpa || "") } : use).filter((use) => use && use.label && use.text).slice(0, 4);
  }
  if (!article.uses || !article.uses.length) article.uses = buildUses(article);
  article.tags = article.uses.map((use) => use.label);
  return article;
}

async function collectLive(sources) {
  if (OFFLINE) return { articles: [], status: [{ source: "离线模式", ok: true, message: "跳过网络抓取" }] };
  const today = todayISO();
  const active = sources.filter((source) => source.enabled !== false);
  const status = [];
  const pageResults = await mapLimit(active, 4, async (source) => {
    const page = await fetchText(source.url, 22000);
    return { source, html: page.text, finalUrl: page.url };
  });
  const candidates = [];
  pageResults.forEach((result, index) => {
    const source = active[index];
    if (!result || result.__error) {
      status.push({ source: source.name, ok: false, message: String(result?.__error?.message || "抓取失败") });
      return;
    }
    const parsed = parseCandidates({ ...source, url: result.finalUrl || source.url }, result.html);
    status.push({ source: source.name, ok: true, message: `首页候选 ${parsed.length} 条` });
    candidates.push(...parsed);
  });

  const deduped = [];
  const titleMap = new Map();
  for (const candidate of candidates) {
    const key = normalizeTitle(candidate.title).slice(0, 46);
    const previous = titleMap.get(key);
    if (!previous) { titleMap.set(key, candidate); deduped.push(candidate); continue; }
    const keep = candidate.score > previous.score ? candidate : previous;
    const replaceIndex = deduped.indexOf(previous);
    if (replaceIndex >= 0) deduped[replaceIndex] = keep;
    titleMap.set(key, keep);
  }
  deduped.sort((a, b) => b.score - a.score || b.publishedAt.localeCompare(a.publishedAt));

  const counts = {};
  const selected = [];
  for (const candidate of deduped) {
    const limit = SOURCE_MAX_FETCH[candidate.sourceId] || 8;
    if ((counts[candidate.sourceId] || 0) >= limit) continue;
    counts[candidate.sourceId] = (counts[candidate.sourceId] || 0) + 1;
    selected.push(candidate);
    if (selected.length >= MAX_ARTICLE_FETCH) break;
  }
  log(`准备读取 ${selected.length} 篇文章正文`);

  const hydrated = await mapLimit(selected, 6, async (candidate) => {
    const page = await fetchText(candidate.url, 18000);
    let publishedAt = extractPublishedDate(page.text, candidate.url) || candidate.publishedAt || today;
    if (publishedAt > today) publishedAt = today;
    if (daysBetween(publishedAt, today) > MAX_AGE_DAYS) return null;
    const excerpt = extractExcerpt(page.text, candidate.url);
    const full = extractFullText(page.text);
    const raw = { ...candidate, publishedAt, excerpt, fullText: full.text, fullTextStatus: full.status };
    raw.category = classifyArticle(raw);
    return normalizeArticle(raw);
  });

  const articles = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  hydrated.filter(Boolean).forEach((article) => {
    const titleKey = normalizeTitle(article.title).slice(0, 46);
    if (seenUrl.has(article.url) || seenTitle.has(titleKey)) return;
    seenUrl.add(article.url);
    seenTitle.add(titleKey);
    articles.push(article);
  });
  articles.sort(compareArticles);
  return { articles, status };
}

async function hydrateSeed(seedDays, existingDayMap) {
  if (!seedDays) return [];
  const jobs = [];
  Object.entries(seedDays).forEach(([editionDate, day]) => {
    const existing = existingDayMap.get(editionDate) || { articles: [] };
    const existingByUrl = new Map((existing.articles || []).map((article) => [article.url, article]));
    (day.articles || []).forEach((item) => jobs.push({ editionDate, item, existing: existingByUrl.get(item.url) }));
  });
  const hydrated = await mapLimit(jobs, OFFLINE ? 20 : 6, async ({ item, existing }) => {
    const merged = {
      ...(existing || {}),
      ...item,
      excerpt: item.excerpt || existing?.excerpt || "",
      publishedAt: item.publishedAt || existing?.publishedAt || "",
      fullText: existing?.fullText || "",
      fullTextStatus: existing?.fullTextStatus || "unavailable",
      uses: item.uses || existing?.uses,
      sourceId: item.sourceId || existing?.sourceId || ""
    };
    if ((!merged.excerpt || !merged.publishedAt || merged.fullTextStatus !== "full") && item.url && !OFFLINE) {
      try {
        const page = await fetchText(item.url, 16000);
        if (!merged.excerpt) merged.excerpt = extractExcerpt(page.text, item.url);
        if (!merged.publishedAt) merged.publishedAt = extractPublishedDate(page.text, item.url) || "";
        const full = extractFullText(page.text);
        if (full.status === "full") { merged.fullText = full.text; merged.fullTextStatus = "full"; }
      } catch (error) {
        log(`种子文章读取失败：${item.title} — ${error.message}`);
      }
    }
    return { editionDate: item.__editionDate || undefined, article: normalizeArticle(merged) };
  });
  return jobs.map((job, index) => ({ editionDate: job.editionDate, article: hydrated[index]?.article || normalizeArticle(job.item) })).filter((item) => item.article);
}

function compareArticles(a, b) {
  return (Number(b.score) || 0) - (Number(a.score) || 0) || String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
}

const KEYWORD_LEXICON = [
  ["中央经济工作会议", /中央经济工作会议/],
  ["扩大内需", /扩大内需|内需/],
  ["就业优先", /就业优先|稳就业|就业/],
  ["新质生产力", /新质生产力/],
  ["积极财政政策", /积极.*财政|财政政策|财政/],
  ["人工智能治理", /人工智能|AI/],
  ["高水平对外开放", /对外开放|高水平开放|开放/],
  ["民生保障", /民生|社会保障|困难群众|医保|养老/],
  ["发展与安全", /发展和安全|安全|风险|隐患/],
  ["公共卫生改革", /公立医院|医疗|医保|卫生/],
  ["全球治理", /联合国|全球治理|国际组织|安理会/],
  ["教育科技人才", /教育|高校|人才|科研|科技/],
  ["高质量发展", /高质量发展/],
  ["数字政府", /数字政府|政务平台|网络|数据/],
  ["乡村振兴", /乡村|三农|快递进村/],
  ["房地产新模式", /房地产|住房/]
];

function deriveKeywords(monthDays) {
  const text = monthDays.flatMap((day) => day.articles).map((article) => `${article.title} ${article.excerpt || ""}`).join(" ");
  const scored = KEYWORD_LEXICON.map(([label, pattern], order) => {
    const matches = text.match(new RegExp(pattern.source, "g")) || [];
    return { label, count: matches.length, order };
  }).filter((item) => item.count > 0).sort((a, b) => b.count - a.count || a.order - b.order);
  const keywords = scored.slice(0, 8).map((item) => item.label);
  ["高质量发展", "发展与安全", "民生保障"].forEach((fallback) => { if (keywords.length < 5 && !keywords.includes(fallback)) keywords.push(fallback); });
  return keywords;
}

function defaultInsights(keywords, stats) {
  const by = stats.byCategory || {};
  const top = keywords.slice(0, 5).join("、") || "高质量发展、民生保障、安全发展";
  return [
    `本月共收录 ${stats.total} 条重点内容，其中中国时政 ${by.china || 0} 条、国际时政 ${by.international || 0} 条、学术与高教 ${by.academic || 0} 条。`,
    `从高频主题看，本月重点关注：${top}。建议把这些词放进“是什么—为什么—怎么做”的框架中整理。`,
    "学习时先读官方原文，再看适用方向；需要深度解读时，使用“复制给 ChatGPT”，不必让网页调用 AI。"
  ];
}

const TOPIC_LIBRARY = [
  { pattern: /就业|就业优先/, title: "就业优先政策的跨部门执行机制", detail: "研究问题：人社、教育、产业等部门如何协同扩大就业容量？可用协同治理视角，访谈地方人社部门、高校就业中心与毕业生。" },
  { pattern: /财政|预算|地方债/, title: "积极财政政策与地方财政可持续性", detail: "研究问题：扩支出、化债与基本民生保障如何平衡？可用财政分权或预算绩效视角，采用政策文本分析＋省级面板数据。" },
  { pattern: /人工智能|数字|数据|网络/, title: "人工智能与数字治理的公共价值", detail: "研究问题：AI或数字平台如何提升公共服务效率，同时带来哪些责任与安全风险？可用案例研究、问卷或访谈。" },
  { pattern: /医疗|医保|卫生|医院/, title: "公立医院改革的公益性与激励机制", detail: "研究问题：财政补助、医保支付和药品集采如何共同影响医院行为？可用单案例过程追踪，数据来自医院年报、医保局和卫健委。" },
  { pattern: /教育|高校|人才|科研|科技/, title: "教育科技人才一体推进的组织机制", detail: "研究问题：高校或科研机构如何调整学科、评价与人才培养模式？可用政策文本分析、比较案例或访谈。" },
  { pattern: /联合国|全球|国际|外交|开放/, title: "全球治理变革中的中国公共管理经验", detail: "研究问题：中国方案如何进入国际组织议程？可用比较案例研究、文本分析或访谈国际组织与外交系统工作人员。" },
  { pattern: /安全|风险|应急|隐患|救灾/, title: "风险源头治理与基层应急能力", detail: "研究问题：隐患排查、预警和部门协同为何会出现执行偏差？可用案例过程追踪、访谈和比较研究。" },
  { pattern: /消费|内需|市场|民营/, title: "扩大内需政策的执行与效果评估", detail: "研究问题：消费补贴、以旧换新或民间投资政策对不同群体有何差异？可用准实验设计、问卷或政策文本分析。" }
];

function defaultMpaTopics(keywords) {
  const topics = [];
  keywords.join("、").split("、").forEach((keyword) => {
    const item = TOPIC_LIBRARY.find((topic) => topic.pattern.test(keyword) && !topics.some((existing) => existing.title === topic.title));
    if (item && topics.length < 6) topics.push({ title: item.title, detail: item.detail });
  });
  TOPIC_LIBRARY.forEach((item) => { if (topics.length < 4 && !topics.some((existing) => existing.title === item.title)) topics.push({ title: item.title, detail: item.detail }); });
  return topics;
}

function defaultChecklist(keywords, stats) {
  const list = [];
  keywords.slice(0, 6).forEach((keyword) => list.push(`关键词“${keyword}”：能用一句话解释它指什么、为什么现在强调、与考公申论或面试有什么关系。`));
  if ((stats.byCategory || {}).international) list.push("国际时政：至少掌握 3 个国际组织、重要会议或地区热点，并能说出中国的立场与方案。");
  if ((stats.byCategory || {}).academic) list.push("学术与高教：整理本月 3 条科研或教育动态，思考其与人才培养、科研评价、成果转化的联系。");
  return list.slice(0, 8);
}

function buildTimeline(monthDays, existingMonth) {
  const all = monthDays.flatMap((day) => day.articles.map((article) => ({ ...article, _editionDate: day.date })));
  const byTitle = new Map(all.map((article) => [article.title, article]));
  const existing = Array.isArray(existingMonth?.timeline) ? existingMonth.timeline : [];
  const result = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || !item.title) return;
    const key = `${item.date || ""}|${normalizeTitle(item.title).slice(0, 36)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const article = item.articleId ? all.find((candidate) => candidate.id === item.articleId) : byTitle.get(item.title);
    result.push({ date: item.date || article?._editionDate || "", title: item.title, category: item.category || article?.category || "china", source: item.source || article?.source || "", articleId: item.articleId || article?.id || "" });
  };
  existing.forEach(push);
  const curatedMax = existing.reduce((max, item) => (item.date && item.date > max ? item.date : max), "");
  monthDays.forEach((day) => {
    if (existing.length && day.date <= curatedMax) return;
    day.articles.slice().sort(compareArticles).slice(0, 2).forEach((article) => push({ date: day.date, title: article.title, category: article.category, source: article.source, articleId: article.id }));
  });
  if (!result.length) monthDays.forEach((day) => day.articles.slice().sort(compareArticles).slice(0, 2).forEach((article) => push({ date: day.date, title: article.title, category: article.category, source: article.source, articleId: article.id })));
  return result.sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-22);
}

function buildMonthSummary(monthKey, monthDays, existingMonth, today) {
  const all = monthDays.flatMap((day) => day.articles);
  const byCategory = { china: 0, international: 0, academic: 0 };
  all.forEach((article) => { if (byCategory[article.category] != null) byCategory[article.category] += 1; });
  const stats = { days: monthDays.length, total: all.length, byCategory };
  const keywords = existingMonth?.keywords?.length ? existingMonth.keywords : deriveKeywords(monthDays);
  const [year, month] = monthKey.split("-").map(Number);
  const monthEnd = `${monthKey}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
  const settled = today >= monthEnd;
  const existingStatus = existingMonth?.status || "";
  const status = settled ? "月末总结 · 已定稿" : (existingStatus || "月度总结 · 持续更新");
  return {
    status,
    intro: existingMonth?.intro || "基于本月已收录的权威来源简报自动汇总，适合月末复盘、考公专题整理与 MPA 选题。",
    keywords,
    insights: existingMonth?.insights?.length ? existingMonth.insights : defaultInsights(keywords, stats),
    stats,
    timeline: buildTimeline(monthDays, existingMonth),
    mpaTopics: existingMonth?.mpaTopics?.length ? existingMonth.mpaTopics : defaultMpaTopics(keywords),
    examChecklist: existingMonth?.examChecklist?.length ? existingMonth.examChecklist : defaultChecklist(keywords, stats)
  };
}

function mergeSeedIntoDay(day, items) {
  const byUrl = new Map(day.articles.map((article) => [article.url, article]));
  items.forEach((incoming) => {
    const existing = byUrl.get(incoming.url);
    const merged = existing ? normalizeArticle({
      ...existing,
      ...incoming,
      excerpt: incoming.excerpt || existing.excerpt || "",
      publishedAt: incoming.publishedAt || existing.publishedAt || "",
      fullText: incoming.fullText || existing.fullText || "",
      fullTextStatus: incoming.fullTextStatus === "full" ? "full" : (existing.fullTextStatus || "unavailable"),
      uses: incoming.uses?.length ? incoming.uses : existing.uses
    }) : normalizeArticle(incoming);
    byUrl.set(incoming.url, merged);
  });
  day.articles = Array.from(byUrl.values()).sort(compareArticles);
}

function mergeLiveIntoDay(day, items) {
  const urls = new Set(day.articles.map((article) => article.url));
  const titles = new Set(day.articles.map((article) => normalizeTitle(article.title).slice(0, 46)));
  let added = 0;
  items.forEach((incoming) => {
    const titleKey = normalizeTitle(incoming.title).slice(0, 46);
    if (urls.has(incoming.url) || titles.has(titleKey)) return;
    day.articles.push(normalizeArticle(incoming));
    urls.add(incoming.url); titles.add(titleKey); added += 1;
  });
  day.articles.sort(compareArticles);
  return added;
}

function finalizeDay(date, day) {
  const byUrl = new Map();
  const titleSeen = new Set();
  (day.articles || []).slice().sort(compareArticles).forEach((article) => {
    const normalized = normalizeArticle(article);
    const titleKey = normalizeTitle(normalized.title).slice(0, 46);
    if (byUrl.has(normalized.url) || titleSeen.has(titleKey)) return;
    byUrl.set(normalized.url, normalized); titleSeen.add(titleKey);
  });
  const articles = Array.from(byUrl.values()).sort(compareArticles);
  const brief = [];
  ["china", "international", "academic"].forEach((category) => {
    const first = articles.find((article) => article.category === category);
    if (first) brief.push({ category, title: first.title, articleId: first.id });
  });
  const result = { date, articles, brief };
  if (day.label) result.label = day.label;
  result.updatedAt = day.updatedAt || nowISO();
  return result;
}

async function writeOutputs(output) {
  const dataDir = path.join(ROOT, "data");
  const archiveDir = path.join(dataDir, "archive");
  const monthsDir = path.join(dataDir, "months");
  await mkdir(archiveDir, { recursive: true });
  await mkdir(monthsDir, { recursive: true });
  await writeFile(path.join(dataDir, "latest.json"), `${JSON.stringify(output, null, 2)}\n`, "utf8");
  await writeFile(path.join(dataDir, "site-data.js"), `window.SHIZHENG_DATA = ${JSON.stringify(output)};\n`, "utf8");
  await writeFile(path.join(dataDir, "sources.json"), `${JSON.stringify(output.sources, null, 2)}\n`, "utf8");
  for (const day of output.days) await writeFile(path.join(dataDir, "archive", `${day.date}.json`), `${JSON.stringify(day, null, 2)}\n`, "utf8");
  for (const [monthKey, month] of Object.entries(output.months)) await writeFile(path.join(dataDir, "months", `${monthKey}.json`), `${JSON.stringify(month, null, 2)}\n`, "utf8");

  const activeDays = new Set(output.days.map((day) => `${day.date}.json`));
  for (const file of await readdir(archiveDir)) {
    if (file.endsWith(".json") && !activeDays.has(file)) await unlink(path.join(archiveDir, file));
  }
  const activeMonths = new Set(Object.keys(output.months).map((monthKey) => `${monthKey}.json`));
  for (const file of await readdir(monthsDir)) {
    if (file.endsWith(".json") && !activeMonths.has(file)) await unlink(path.join(monthsDir, file));
  }
}

async function main() {
  const startedAt = new Date();
  const today = todayISO();
  const sources = JSON.parse(await readFile(path.join(ROOT, "config", "sources.json"), "utf8"));
  let seed = { days: {}, months: {} };
  try { seed = JSON.parse(await readFile(path.join(ROOT, "data", "seed.json"), "utf8")); } catch (error) { log("未找到 seed.json，继续使用线上数据"); }
  let existing = null;
  try { existing = JSON.parse(await readFile(path.join(ROOT, "data", "latest.json"), "utf8")); } catch (error) { /* 首次运行 */ }

  const existingDays = Array.isArray(existing?.days) ? existing.days : [];
  const existingDayMap = new Map(existingDays.map((day) => [day.date, day]));
  const { articles: liveArticles, status: sourceStatus } = await collectLive(sources);
  const seedHydrated = await hydrateSeed(seed.days, existingDayMap);

  const dayMap = new Map();
  existingDays.forEach((day) => dayMap.set(day.date, { ...day, articles: (day.articles || []).slice() }));
  const ensureDay = (date, label) => {
    if (!dayMap.has(date)) dayMap.set(date, { date, articles: [], updatedAt: nowISO() });
    const day = dayMap.get(date);
    if (label && !day.label) day.label = label;
    return day;
  };

  seedHydrated.forEach(({ editionDate, article }) => {
    const day = ensureDay(editionDate, seed.days?.[editionDate]?.label);
    mergeSeedIntoDay(day, [article]);
  });

  const liveByDate = new Map();
  liveArticles.forEach((article) => {
    const date = article.publishedAt && article.publishedAt <= today ? article.publishedAt : today;
    if (!liveByDate.has(date)) liveByDate.set(date, []);
    liveByDate.get(date).push(article);
  });
  let liveAdded = 0;
  liveByDate.forEach((articles, date) => {
    const day = ensureDay(date);
    const added = mergeLiveIntoDay(day, articles);
    if (added) { day.updatedAt = nowISO(); liveAdded += added; }
  });

  // 全局去重并按真实发布日期归位：同一报道被首页多次抓到、或跨日期重复时只保留优先级最高的一条。
  const seedUrlToDate = new Map();
  Object.entries(seed.days || {}).forEach(([date, day]) => (day.articles || []).forEach((item) => seedUrlToDate.set(item.url, date)));
  const candidatesForAlign = [];
  dayMap.forEach((day) => (day.articles || []).forEach((article) => candidatesForAlign.push({ ...normalizeArticle(article), _editionDate: day.date })));
  candidatesForAlign.sort((a, b) => compareArticles(a, b) || (b.excerpt || "").length - (a.excerpt || "").length);
  const seenUrls = new Set();
  const seenTitles = new Set();
  const alignedMap = new Map();
  for (const article of candidatesForAlign) {
    const titleKey = normalizeTitle(article.title).slice(0, 38);
    if (!article.url || seenUrls.has(article.url) || seenTitles.has(titleKey)) continue;
    seenUrls.add(article.url); seenTitles.add(titleKey);
    const publishedOk = /^\d{4}-\d{2}-\d{2}$/.test(article.publishedAt || "") && article.publishedAt <= today;
    const targetDate = seedUrlToDate.get(article.url) || (publishedOk ? article.publishedAt : article._editionDate);
    if (!alignedMap.has(targetDate)) alignedMap.set(targetDate, { date: targetDate, articles: [], updatedAt: dayMap.get(targetDate)?.updatedAt || nowISO() });
    const { _editionDate, ...cleanArticle } = article;
    alignedMap.get(targetDate).articles.push(cleanArticle);
  }
  alignedMap.forEach((day, date) => {
    const label = seed.days?.[date]?.label || dayMap.get(date)?.label;
    if (label) day.label = label;
  });
  const days = Array.from(alignedMap.values())
    .filter((day) => (day.articles || []).length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => finalizeDay(day.date, day));

  const months = {};
  const monthKeys = Array.from(new Set(days.map((day) => day.date.slice(0, 7)))).sort();
  monthKeys.forEach((monthKey) => {
    const monthDays = days.filter((day) => day.date.startsWith(monthKey));
    const existingMonth = existing?.months?.[monthKey] || seed.months?.[monthKey] || null;
    months[monthKey] = buildMonthSummary(monthKey, monthDays, existingMonth, today);
  });

  const sourceCatalog = sources.map((source) => ({ group: source.group, name: source.name, url: source.url, note: source.note }));
  const totalArticles = days.reduce((sum, day) => sum + day.articles.length, 0);
  const output = {
    meta: {
      title: "时政研习室",
      issueDate: days[days.length - 1]?.date || today,
      latestDate: days[days.length - 1]?.date || today,
      updatedAt: nowISO(),
      timezone: "Asia/Shanghai",
      schedule: "每日北京时间 06:30",
      generatedBy: "scripts/update-news.mjs（无 AI API 调用）",
      totalDays: days.length,
      totalArticles
    },
    days,
    months,
    sources: sourceCatalog
  };
  await writeOutputs(output);
  const statusOutput = {
    runAt: nowISO(),
    durationMs: Date.now() - startedAt.getTime(),
    offline: OFFLINE,
    liveArticles: liveArticles.length,
    liveAdded,
    totalDays: days.length,
    totalArticles,
    sources: sourceStatus
  };
  await writeFile(path.join(ROOT, "data", "update-status.json"), `${JSON.stringify(statusOutput, null, 2)}\n`, "utf8");
  console.log(`更新完成：${days.length} 天 / ${totalArticles} 条；本次线上新增 ${liveAdded} 条（线上读取 ${liveArticles.length} 条）。`);
  sourceStatus.forEach((item) => console.log(`- ${item.ok ? "✓" : "!"} ${item.source}：${item.message}`));
}

main().catch((error) => {
  console.error("更新失败：", error);
  process.exitCode = 1;
});
