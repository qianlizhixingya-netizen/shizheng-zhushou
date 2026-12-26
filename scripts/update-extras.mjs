#!/usr/bin/env node
/**
 * 时政研习室扩展数据（不调用任何 AI API）
 * 1. 真题标签；2. 面试背诵卡；3. 中南大高校活动；4. 公开招聘岗位与条件初筛字段。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OFFLINE = process.argv.includes("--offline");
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ShizhengStudyBot/1.0";
const TZ = "Asia/Shanghai";

function todayISO() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function pad(value) { return String(value).padStart(2, "0"); }
function parseISO(value) { const [y, m, d] = String(value || "").split("-").map(Number); return new Date(Date.UTC(y, (m || 1) - 1, d || 1)); }
function toISO(date) { return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`; }
function addDays(iso, amount) { const d = parseISO(iso); d.setUTCDate(d.getUTCDate() + amount); return toISO(d); }
function daysBetween(a, b) { return Math.round((parseISO(a) - parseISO(b)) / 86400000); }
function validDate(value) { return /^20\d{2}-\d{2}-\d{2}$/.test(value || ""); }
function normalizeDate(y, m, d) {
  const iso = `${y}-${pad(m)}-${pad(d)}`; const dt = parseISO(iso);
  return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() + 1 === Number(m) && dt.getUTCDate() === Number(d) ? iso : null;
}
function hash(value) { return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 10); }
function clean(value) { return String(value || "").replace(/\s+/g, " ").trim(); }
function decodeHtml(value) {
  return String(value || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " " }[entity.toLowerCase()] ?? match);
  });
}
function stripTags(html) { return clean(decodeHtml(String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))); }
function decodeBuffer(buffer, contentType = "") {
  const head = buffer.subarray(0, 4096).toString("latin1");
  const charset = ((contentType.match(/charset\s*=\s*["']?([\w-]+)/i) || head.match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1] || "utf-8").toLowerCase();
  try { return new TextDecoder(/gb|gb2312|gbk|gb18030/.test(charset) ? "gb18030" : "utf-8").decode(buffer).replace(/^\uFEFF/, ""); }
  catch { return new TextDecoder("utf-8").decode(buffer).replace(/^\uFEFF/, ""); }
}
async function fetchText(url, timeout = 18000) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeout), headers: { "User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      return { text: decodeBuffer(buffer, response.headers.get("content-type") || ""), url: response.url || url };
    } catch (error) { lastError = error; if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 450)); }
  }
  throw lastError || new Error("fetch failed");
}
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length); let cursor = 0;
  async function run() { while (cursor < items.length) { const index = cursor; cursor += 1; try { results[index] = await worker(items[index], index); } catch (error) { results[index] = { __error: error }; } } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run)); return results;
}
async function readJson(relative, fallback) {
  try { return JSON.parse(await readFile(path.join(ROOT, relative), "utf8")); } catch { return fallback; }
}

function simplifyText(html) {
  return stripTags(String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<nav[\s\S]*?<\/nav>/gi, " ").replace(/<footer[\s\S]*?<\/footer>/gi, " "));
}

function articleText(article) { return [article.title, article.excerpt, article.fullText].filter(Boolean).join("\n"); }
function attachExamTags(articles, library) {
  let tagged = 0;
  articles.forEach((article) => {
    const text = articleText(article).slice(0, 8000);
    const matches = [];
    for (const exam of library) {
      const topics = exam.topics || [];
      const titleHits = topics.filter((topic) => article.title.includes(topic));
      const bodyHits = topics.filter((topic) => text.includes(topic));
      if (!titleHits.length && bodyHits.length < 2) continue;
      const matched = (titleHits.length ? titleHits : bodyHits).slice(0, 3);
      matches.push({
        id: exam.id, label: `${exam.year}${exam.exam}·${exam.region === "全国" ? "全国" : exam.region}·${exam.paper}·${exam.subject}`,
        relation: exam.relation || "同主题", theme: exam.theme, matched, basis: exam.basis || ""
      });
    }
    article.examTags = matches.slice(0, 2);
    if (matches.length) tagged += 1;
  });
  return tagged;
}

function buildReciteCards(config, articles) {
  return config.map((card) => {
    const article = articles.find((item) => item.title === card.sourceTitle) || articles.find((item) => item.title.includes(card.sourceTitle.slice(0, 16))) || null;
    return { ...card, articleId: article?.id || "", source: article?.source || "官方原文", publishedAt: article?.publishedAt || "", url: article?.url || "", editionDate: article?._editionDate || "" };
  });
}

function parseListEntries(html, baseUrl, source, today) {
  const rows = [];
  for (const match of String(html || "").matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = stripTags(match[2]);
    if (title.length < 6 || title.length > 110) continue;
    if (source.include && !new RegExp(source.include, "i").test(title)) continue;
    if (source.exclude && new RegExp(source.exclude, "i").test(title)) continue;
    let url; try { url = new URL(match[1], baseUrl).href; } catch { continue; }
    const dateMatch = url.match(/\/(20\d{2})\/?(\d{2})\/?(\d{2})\//) || url.match(/t(20\d{2})(\d{2})(\d{2})_/);
    const publishedAt = dateMatch ? normalizeDate(dateMatch[1], dateMatch[2], dateMatch[3]) : null;
    if (!publishedAt || daysBetween(today, publishedAt) > (source.maxAgeDays || 45) || publishedAt > today) continue;
    rows.push({ title, url, publishedAt, summary: "" });
  }
  return [...new Map(rows.map((row) => [row.url, row])).values()];
}

function campusCategory(title, url) {
  if (url && /gjc\.zuel\.edu\.cn/i.test(url)) return "exchange";
  if (/挑战杯|互联网\+|创新大赛|数学竞赛|数模|竞赛|大赛|论坛|征稿|学术|论文/i.test(title)) return "competition";
  if (/四六级|雅思|托福|教资|教师资格|计算机等级|考试|考证/i.test(title)) return "exam";
  if (/交换|交流|访学|公派|留学|国际|港澳台|奖学金|资助|项目/i.test(title)) return "exchange";
  if (/讲座|演出|音乐|晚会|话剧|歌手|主持|辩论|艺术|文化|电影|读书|分享/i.test(title)) return "lecture";
  return "notice";
}
function inferWhen(title, publishedAt, today) {
  const year = title.match(/(20\d{2})年/); const currentYear = Number(today.slice(0, 4));
  if (year && Number(year[1]) >= currentYear) return `${year[1]}年，具体时间见通知`;
  if (/新年|春晚|元旦/.test(title)) return "近期举办，具体时间见通知";
  return "以通知为准";
}
function isUpcomingCampus(item, today) {
  const year = item.title.match(/(20\d{2})年/); const currentYear = Number(today.slice(0, 4));
  if (year && Number(year[1]) > currentYear) return true;
  return daysBetween(today, item.publishedAt) <= 20;
}
async function buildCampus(sources, calendar, cached, today) {
  const scraped = [];
  if (!OFFLINE) {
    const results = await mapLimit(sources.filter((source) => source.enabled !== false), 3, async (source) => {
      const page = await fetchText(source.url, 16000);
      return { source, html: page.text, finalUrl: page.url };
    });
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i]; const source = sources.filter((item) => item.enabled !== false)[i];
      if (!result || result.__error) continue;
      parseListEntries(result.html, result.finalUrl || source.url, source, today).forEach((entry) => {
        const category = campusCategory(entry.title, entry.url);
        const item = { id: `campus-${hash(entry.url + entry.title)}`, category, title: entry.title, organizer: source.name, publishedAt: entry.publishedAt, when: inferWhen(entry.title, entry.publishedAt, today), deadline: "", audience: /研究生|MPA/.test(entry.title) ? "研究生（以通知为准）" : "以通知为准", fee: "详见通知", location: "中南财经政法大学（以通知为准）", url: entry.url, source: source.name, summary: entry.summary || "来自学校公开通知，点击查看活动或报名详情。", pinned: false, upcoming: isUpcomingCampus({ title: entry.title, publishedAt: entry.publishedAt }, today) };
        if (item.upcoming || daysBetween(today, entry.publishedAt) <= 10) scraped.push(item);
      });
    }
  } else if (Array.isArray(cached?.scrapedCampus)) {
    scraped.push(...cached.scrapedCampus);
  }
  const pinned = calendar.map((item) => ({ ...item, id: `campus-${item.id}`, source: item.organizer, publishedAt: "", location: "以项目通知为准", summary: item.note || "", upcoming: false, calendar: true }));
  const merged = [...pinned, ...scraped].filter((item) => item.category !== "lecture" || item.calendar || item.upcoming);
  return { items: [...new Map(merged.map((item) => [item.id, item])).values()], scrapedCampus: scraped };
}

function extractDeadline(text) {
  if (/招满即止|长期有效|长期招聘|滚动招聘/.test(text)) return "rolling";
  const patterns = [
    /(20\d{2})年(\d{1,2})月(\d{1,2})日[^。；]{0,18}(?:截止|结束)/,
    /(?:截止|截至)(?:时间|日期)?[：:\s]*(20\d{2})年(\d{1,2})月(\d{1,2})日/,
    /(?:报名时间|报名日期)[^。；]{0,45}?(?:至|到|—|-)\s*(?:(20\d{2})年)?(\d{1,2})月(\d{1,2})日/
  ];
  for (const pattern of patterns) { const match = text.match(pattern); if (match) { const y = match[1] || String(new Date().getFullYear()); const iso = normalizeDate(y, match[2], match[3]); if (iso) return iso; } }
  return "";
}
function inferRequirements(text, title) {
  const all = `${title}\n${text}`;
  const degree = /博士/.test(all) ? "博士" : /硕士|研究生/.test(all) ? "硕士" : /本科/.test(all) ? "本科" : "未知";
  const party = /中共党员|党员/.test(all) && !/党员优先|政治面貌不限|中共党员优先/.test(all) ? "党员" : (/不限/.test(all.match(/.{0,12}政治面貌.{0,20}/)?.[0] || "") ? "不限" : "未知");
  const ageMatch = all.match(/(?:年龄)?(?:在)?(\d{2})周岁(?:以下|及以下)/) || all.match(/不超过(\d{2})周岁/);
  const expMatch = all.match(/(\d+)年(?:以上|及以上|或以上)?[^。；]{0,18}(?:工作经历|工作经验|基层工作经历)/);
  const experienceMax = /工作经历.{0,12}不限|工作经验.{0,12}不限|不限工作经历|不限工作经验/.test(all) ? 0 : (expMatch ? Number(expMatch[1]) : null);
  const freshOnly = /应届毕业生|应届生/.test(all) && !/不限应届|应届生不限|应往届/.test(all);
  const gradYear = Number((all.match(/(20\d{2})届/) || [])[1] || 0) || null;
  const nightShift = /夜班|夜间值班|三班倒|倒班制/.test(all);
  const majorUnlimited = /专业不限|不限专业/.test(all);
  const majorSentence = all.split(/[。；\n]/).find((part) => /专业|学科|大类/.test(part) && part.length < 220) || "";
  const location = /南昌/.test(all) ? "南昌" : /武汉/.test(all) ? "武汉" : /江西/.test(all) ? "江西" : /湖北/.test(all) ? "湖北" : /远程|线上/.test(all) ? "远程" : "以公告为准";
  return { degree, party, ageMax: ageMatch ? Number(ageMatch[1]) : null, experienceMax, freshOnly, gradYear, nightShift, majorUnlimited, majorText: clean(majorSentence).slice(0, 180), location, deadline: extractDeadline(all), unknown: degree === "未知" };
}
function employerType(title, fallback) {
  if (/大学(?!生)|学院|学校/.test(title)) return "高校";
  if (/集团|公司/.test(title)) return "国企/企业";
  return fallback || "事业单位";
}
function jobFromEntry(entry, source, detailText, today) {
  const requirements = inferRequirements(detailText || "", entry.title);
  const isIntern = /实习|见习/.test(entry.title);
  const region = requirements.location === "以公告为准" ? source.region : requirements.location;
  return {
    id: `job-${hash(entry.url + entry.title)}`, title: entry.title, employer: entry.title.replace(/(20\d{2}年|公开招聘|招聘公告|公告|简章|报名入口|专题|工作人员)/g, "").trim().slice(0, 48) || source.name,
    employerType: employerType(entry.title, source.employerType), jobType: isIntern ? "internship" : "fulltime", region, location: requirements.location,
    publishedAt: entry.publishedAt, deadline: requirements.deadline, source: source.name, sourceUrl: entry.url, summary: "由官方公开招聘页面自动提取，具体资格条件请以原文及岗位表为准。",
    requirements, verified: Boolean(detailText && detailText.length > 80), fetchedAt: new Date().toISOString()
  };
}
function parseJxpta(html, source, today) {
  const rows = [];
  const base = "http://www.jxpta.com";
  for (const match of String(html || "").matchAll(/"title":"([^"]{5,120})"[^{}]{0,500}?"pubDate":"([^"]+)"[^{}]{0,500}?"urls":"(\{[^}]+\})"/g)) {
    const title = decodeHtml(match[1]).replace(/\\"/g, '"').trim(); const pub = match[2].slice(0, 10);
    if (!validDate(pub) || daysBetween(today, pub) > (source.maxAgeDays || 60) || pub > today) continue;
    if (!/招聘|选调|选聘|人才引进|招录|引进/.test(title) || /成绩|面试|笔试|资格审查|取消岗位|体检|考察|公示|拟聘|提醒|违纪|准考证|报名确认|专题/.test(title)) continue;
    let pc = ""; try { pc = JSON.parse(match[3].replace(/\\"/g, '"')).pc || ""; } catch { /* ignore */ }
    if (pc) rows.push({ title, url: base + pc, publishedAt: pub, summary: "" });
  }
  return [...new Map(rows.map((row) => [row.url, row])).values()];
}
async function buildJobs(sources, cached, today) {
  if (OFFLINE) return { items: Array.isArray(cached?.jobs) ? cached.jobs : [], status: [{ source: "离线模式", ok: true, message: "保留已有岗位" }] };
  const status = []; const entries = [];
  const active = sources.filter((source) => source.enabled !== false);
  const pages = await mapLimit(active, 3, async (source) => fetchText(source.url, 16000));
  pages.forEach((page, index) => {
    const source = active[index];
    if (!page || page.__error) { status.push({ source: source.name, ok: false, message: String(page?.__error?.message || "抓取失败") }); return; }
    const rows = source.parser === "jxpta" ? parseJxpta(page.text, source, today) : parseListEntries(page.text, page.url || source.url, source, today).filter((row) => !/成绩|面试|体检|考察|拟聘|公示/.test(row.title));
    status.push({ source: source.name, ok: true, message: `候选 ${rows.length} 条` });
    rows.slice(0, 10).forEach((row) => entries.push({ ...row, source }));
  });
  const unique = [...new Map(entries.map((entry) => [`${entry.title.replace(/\s+/g, "")}|${entry.publishedAt}`, entry])).values()];
  const hydrated = await mapLimit(unique, 4, async (entry) => {
    let text = "";
    try { const page = await fetchText(entry.url, 12000); text = simplifyText(page.text); } catch { /* 详情页失败时保留待核验 */ }
    if (text.length < 80) text = entry.title;
    return jobFromEntry(entry, entry.source, text, today);
  });
  const items = hydrated.filter((item) => item && !item.__error && !(validDate(item.deadline) && item.deadline < today));
  return { items, status };
}

async function main() {
  const startedAt = new Date();
  const today = todayISO();
  const latest = await readJson("data/latest.json", null);
  if (!latest || !Array.isArray(latest.days)) throw new Error("缺少 data/latest.json，请先运行 scripts/update-news.mjs");
  const cached = await readJson("data/extras.json", {});
  const examLibrary = await readJson("config/exam-library.json", []);
  const reciteLibrary = await readJson("config/recite-library.json", []);
  const campusCalendar = await readJson("config/campus-calendar.json", []);
  const campusSources = await readJson("config/campus-sources.json", []);
  const jobSources = await readJson("config/jobs-sources.json", []);
  const articles = latest.days.flatMap((day) => day.articles.map((article) => { article._editionDate = day.date; return article; }));
  const tagged = attachExamTags(articles, examLibrary);
  const reciteCards = buildReciteCards(reciteLibrary, articles);
  const campus = await buildCampus(campusSources, campusCalendar, cached, today);
  const jobs = await buildJobs(jobSources, cached, today);
  const extras = {
    generatedAt: new Date().toISOString(), examLibrary, reciteCards, campus: campus.items,
    jobs: jobs.items, scrapedCampus: campus.scrapedCampus, jobStatus: jobs.status,
    campusSources: campusSources.map(({ id, name, url }) => ({ id, name, url })),
    jobSources: jobSources.map(({ id, name, url }) => ({ id, name, url }))
  };
  await writeFile(path.join(ROOT, "data", "extras.json"), `${JSON.stringify(extras, null, 2)}\n`, "utf8");
  latest.examLibrary = examLibrary; latest.reciteCards = reciteCards; latest.campus = extras.campus; latest.jobs = extras.jobs;
  latest.extrasMeta = { generatedAt: extras.generatedAt, taggedArticles: tagged, campusCount: extras.campus.length, jobCount: extras.jobs.length, jobStatus: extras.jobStatus, campusSources: extras.campusSources, jobSources: extras.jobSources };
  await writeFile(path.join(ROOT, "data", "latest.json"), `${JSON.stringify(latest, null, 2)}\n`, "utf8");
  await writeFile(path.join(ROOT, "data", "site-data.js"), `window.SHIZHENG_DATA = ${JSON.stringify(latest)};\n`, "utf8");
  for (const day of latest.days) await writeFile(path.join(ROOT, "data", "archive", `${day.date}.json`), `${JSON.stringify(day, null, 2)}\n`, "utf8");
  const duration = Date.now() - startedAt.getTime();
  console.log(`扩展数据完成：${latest.days.length} 天 / ${articles.length} 条；真题关联 ${tagged} 条；背诵卡 ${reciteCards.length} 张；高校条目 ${extras.campus.length} 条；岗位 ${extras.jobs.length} 条；${duration}ms`);
  jobs.status.forEach((item) => console.log(`- ${item.ok ? "✓" : "!"} ${item.source}：${item.message}`));
}

main().catch((error) => { console.error("扩展数据生成失败：", error); process.exitCode = 1; });
