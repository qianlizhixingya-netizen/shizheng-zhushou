(function () {
  "use strict";

  const DATA = window.SHIZHENG_DATA || { meta: {}, days: [], months: {}, sources: [] };
  const EXTRAS = {
    examLibrary: Array.isArray(DATA.examLibrary) ? DATA.examLibrary : [],
    reciteCards: Array.isArray(DATA.reciteCards) ? DATA.reciteCards : [],
    campus: Array.isArray(DATA.campus) ? DATA.campus : [],
    jobs: Array.isArray(DATA.jobs) ? DATA.jobs : [],
    meta: DATA.extrasMeta || {}
  };

  const CATEGORY = {
    china: { label: "中国时政", short: "中国", desc: "重要会议、政策文件与治理动向" },
    international: { label: "国际时政", short: "国际", desc: "全球治理、主要经济体与地区局势" },
    academic: { label: "学术与高教", short: "学术", desc: "科研进展、教育政策与高校关注" }
  };

  const PRIMARY = [
    {
      key: "news", label: "时政", hint: "中国时政 · 国际时政",
      subs: [
        { key: "all", label: "全部时政" },
        { key: "china", label: "中国时政" },
        { key: "international", label: "国际时政" }
      ]
    },
    {
      key: "academic", label: "学术与MPA", hint: "科研 · 教育 · 社保就业 · 背诵",
      subs: [
        { key: "research", label: "科研动态" },
        { key: "education", label: "教育政策" },
        { key: "mpa", label: "MPA·社保就业" },
        { key: "recite", label: "面试背诵卡" }
      ]
    },
    {
      key: "jobs", label: "就业", hint: "岗位筛选 · 事业编 · 高校 · 国企",
      subs: [
        { key: "top", label: "强烈推荐" },
        { key: "now", label: "现在可报" },
        { key: "intern2027", label: "2027实习" },
        { key: "grad2028", label: "2028毕业可报" },
        { key: "public", label: "事业编" },
        { key: "soe", label: "国企央企" },
        { key: "campusJob", label: "高校岗位" },
        { key: "private", label: "外企民企" }
      ]
    },
    {
      key: "campus", label: "高校", hint: "讲座 · 竞赛 · 考证 · 交流 · 通知",
      subs: [
        { key: "lecture", label: "讲座演出" },
        { key: "competition", label: "竞赛活动" },
        { key: "exam", label: "考证日历" },
        { key: "exchange", label: "交流项目" },
        { key: "notice", label: "校内通知" }
      ]
    }
  ];
  const PRIMARY_MAP = {};
  const SUB_MAP = {};
  PRIMARY.forEach((item) => {
    PRIMARY_MAP[item.key] = item;
    SUB_MAP[item.key] = {};
    item.subs.forEach((sub) => { SUB_MAP[item.key][sub.key] = sub; });
  });

  const JOB_TABS = {
    top: { desc: "S/A 级：硬性条件较匹配、地区与单位较优或临近截止；宁缺毋滥，不硬凑推荐。" },
    now: { desc: "未截止且未被硬性条件排除的岗位，按匹配度排序。" },
    intern2027: { desc: "2027年7月起可参加的实习、见习岗位；公告写明实习条件的才会归入。" },
    grad2028: { desc: "面向2028届毕业生或2028年毕业生的岗位。" },
    public: { desc: "事业单位、公务员、选调等编制类公告。" },
    soe: { desc: "国企、央企及其子公司招聘。" },
    campusJob: { desc: "高校教学、科研、辅导员及行政岗位。" },
    private: { desc: "外企、民企及其他类型用人单位。" }
  };

  const CAMPUS_TABS = {
    lecture: { desc: "讲座、演出、音乐会与分享活动；时间地点以官方通知为准。" },
    competition: { desc: "创新大赛、挑战杯及学术竞赛；校内选拔通常早于省赛。" },
    exam: { desc: "四六级、雅思托福、教资、计算机等级等官方报名入口。" },
    exchange: { desc: "公派、交换、访学与交流项目；注意区分免学费、公派资助与自费。" },
    notice: { desc: "中南财经政法大学校内通知与常用入口。" }
  };

  const STORAGE = { favorites: "sz_favorites_v1", notes: "sz_notes_v1", profile: "sz_profile_v1" };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function readStorage(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key));
      return parsed == null ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* 本地存储不可用时静默降级 */ }
  }
  function removeStorage(key) {
    try { localStorage.removeItem(key); } catch (error) { /* ignore */ }
  }

  const state = {
    selectedDate: null,
    calendarMonth: null,
    primary: "news",
    secondary: { news: "all", academic: "research", jobs: "now", campus: "lecture" },
    search: "",
    favoritesOnly: false,
    favorites: new Set(readStorage(STORAGE.favorites, [])),
    notes: readStorage(STORAGE.notes, {}),
    profile: readStorage(STORAGE.profile, null),
    expanded: new Set(),
    lastFocus: null,
    toastTimer: null,
    savedTimer: null
  };

  const days = Array.isArray(DATA.days) ? DATA.days.slice().sort((a, b) => a.date.localeCompare(b.date)) : [];
  const dayMap = new Map();
  const articleMap = new Map();
  const availableDates = [];
  const availableMonths = [];

  days.forEach((day) => {
    day.articles = (day.articles || []).slice().sort(compareArticles);
    dayMap.set(day.date, day);
    availableDates.push(day.date);
    const mk = day.date.slice(0, 7);
    if (!availableMonths.includes(mk)) availableMonths.push(mk);
    day.articles.forEach((article, index) => {
      article._id = article.id || `${day.date}-${hashString(article.url || article.title)}`;
      article.id = article._id;
      article._editionDate = day.date;
      article._rank = index + 1;
      articleMap.set(article._id, article);
    });
  });

  function hashString(value) {
    let hash = 2166136261;
    for (let i = 0; i < String(value).length; i += 1) {
      hash ^= String(value).charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function compareArticles(a, b) {
    const scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
    if (scoreDiff !== 0) return scoreDiff;
    return String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
  }

  function decodeEntities(value) {
    const named = { ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", mdash: "—", ndash: "–", hellip: "…", middot: "·", times: "×", copy: "©", reg: "®", trade: "™", laquo: "«", raquo: "»" };
    return String(value == null ? "" : value)
      .replace(/&(nbsp|ensp|emsp|thinsp);/gi, " ")
      .replace(/&([a-z]+);/gi, (match, name) => named[name.toLowerCase()] || match)
      .replace(/&#x([0-9a-f]+);/gi, (match, hex) => { const code = parseInt(hex, 16); return Number.isFinite(code) ? String.fromCodePoint(code) : match; })
      .replace(/&#(\d+);/g, (match, dec) => { const code = Number(dec); return Number.isFinite(code) ? String.fromCodePoint(code) : match; })
      .replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
  }
  function esc(value) {
    return decodeEntities(value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pad(value) { return String(value).padStart(2, "0"); }
  function toISO(date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
  function parseISO(value) {
    const parts = String(value || "").split("-").map(Number);
    return new Date(parts[0] || 1970, (parts[1] || 1) - 1, parts[2] || 1);
  }
  function addDays(iso, amount) { const d = parseISO(iso); d.setDate(d.getDate() + amount); return toISO(d); }
  function weekdayShort(iso) { return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][parseISO(iso).getDay()]; }
  function weekdayLong(iso) { return ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][parseISO(iso).getDay()]; }
  function monthLabel(monthKey) { const parts = String(monthKey).split("-"); return `${parts[0]}年${Number(parts[1])}月`; }
  function dateLabel(iso) { const d = parseISO(iso); return `${d.getMonth() + 1}月${d.getDate()}日`; }
  function shortDate(iso) { const d = parseISO(iso); return `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; }
  function todayISO() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const values = {};
    parts.forEach((part) => { values[part.type] = part.value; });
    return `${values.year}-${values.month}-${values.day}`;
  }
  function daysBetween(fromIso, toIsoValue) {
    const from = parseISO(fromIso); const to = parseISO(toIsoValue);
    return Math.round((to.getTime() - from.getTime()) / 86400000);
  }
  function formatStamp(value) {
    const d = value ? new Date(value) : null;
    if (!d || Number.isNaN(d.getTime())) return "";
    const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
    const values = {};
    parts.forEach((part) => { values[part.type] = part.value; });
    return `${values.month}月${values.day}日 ${values.hour}:${values.minute}`;
  }
  function truncate(value, length) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > length ? `${text.slice(0, length).trim()}…` : text;
  }
  function showToast(message) {
    const node = $("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("is-visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove("is-visible"), 2600);
  }
  async function copyText(text, successMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        if (!ok) throw new Error("copy failed");
      }
      showToast(successMessage || "已复制，打开 ChatGPT 粘贴即可");
      return true;
    } catch (error) {
      showToast("复制失败，请长按文字手动复制");
      return false;
    }
  }

  function categoryPillClass(category) { return category === "international" ? "pill--international" : category === "academic" ? "pill--academic" : ""; }
  function useChipClass(label) {
    if (/考公|常识|申论|面试/.test(label)) return "use-chip--exam";
    if (/MPA|论文|学术|科研|课题|选题/.test(label)) return "use-chip--mpa";
    if (/高校|教学|人才|教师|学生/.test(label)) return "use-chip--work";
    return "use-chip--read";
  }
  function importanceOf(article) {
    const score = Number(article.score) || 0;
    if (score >= 88) return { key: "must", label: "必读" };
    if (score >= 70) return { key: "key", label: "重点" };
    return { key: "ext", label: "延伸" };
  }
  function isExamRelated(article) {
    const tags = Array.isArray(article.tags) ? article.tags : [];
    if (tags.some((tag) => /考公|申论|面试|常识/.test(tag))) return true;
    return (Array.isArray(article.uses) ? article.uses : []).some((use) => /考公|申论|面试|常识/.test(use.label || ""));
  }
  function isFavorite(id) { return state.favorites.has(id); }
  function queryText() { return state.search.trim().toLowerCase(); }
  function matchesArticle(article, query) {
    if (!query) return true;
    const haystack = [article.title, article.source, article.excerpt, (article.tags || []).join(" "), (article.uses || []).map((use) => `${use.label} ${use.text}`).join(" ")].join(" ").toLowerCase();
    return haystack.includes(query);
  }
  function matchesText(text, query) { return !query || String(text || "").toLowerCase().includes(query); }
  function articlePasses(article, query) {
    if (state.favoritesOnly && !isFavorite(article._id)) return false;
    return matchesArticle(article, query);
  }

  function chatPrompt(article) {
    const cat = CATEGORY[article.category] || { label: "时政" };
    const exam = Array.isArray(article.examTags) && article.examTags.length
      ? article.examTags.map((tag) => `${tag.label}（${tag.relation || "同主题"}：${tag.theme || ""}）`).join("；")
      : "未匹配到已核验的历年真题";
    return [
      "你是一名熟悉中国时政、公共管理和高校工作的老师。请阅读下面这条新闻或政策，并严格区分“原文事实”和“你的分析”。",
      "",
      `【类别】${cat.label}`,
      `【标题】${article.title}`,
      `【来源】${article.source || "权威来源"}${article.publishedAt ? `（${article.publishedAt}）` : ""}`,
      `【原文链接】${article.url || "未提供"}`,
      `【官方关键句】${article.excerpt || "请以原文为准"}`,
      `【真题关联】${exam}`,
      "",
      "请按以下结构，用大白话回答：",
      "1. 发生了什么：用 3 句话以内讲清事实。",
      "2. 大白话解释：这件事到底是什么意思，和普通人有什么关系。",
      "3. 为什么重要：政策或事件背景、影响对象、后续关注点。",
      "4. 影响：分别说明对中国、国际/相关领域、高校或科研工作的意义。",
      "5. 考公怎么用：常识考点、申论角度、面试追问。",
      "6. 学术与 MPA 怎么用：可能的论文选题、理论视角、研究方法；如不适用请直接说明。",
      "7. 如果继续追问，最值得问的 3 个问题是什么？",
      "",
      "要求：不要编造数字、文件名称或原文没有的事实。如果链接打不开或信息不足，请先明确说明，再基于我提供的标题和关键句谨慎分析。"
    ].join("\n");
  }

  function dailyPrompt(day) {
    const lines = [`请作为时政与公共管理老师，帮我梳理 ${dateLabel(day.date)} 的这份简报。先严格区分官方事实与分析。`, ""];
    Object.keys(CATEGORY).forEach((key) => {
      const list = day.articles.filter((item) => item.category === key);
      if (!list.length) return;
      lines.push(`【${CATEGORY[key].label}】`);
      list.forEach((item, index) => {
        lines.push(`${index + 1}. ${item.title}｜${item.source || ""}｜${item.url || ""}`);
        if (item.excerpt) lines.push(`   官方关键句：${item.excerpt}`);
      });
      lines.push("");
    });
    lines.push("请输出：①今日三句话；②按中国、国际、学术三块讲清重点；③最容易出成考公申论/面试题的角度；④3 个值得继续追踪的 MPA 论文选题。不要编造未提供的信息。");
    return lines.join("\n");
  }

  function recitePrompt(card) {
    return [
      "请作为公考面试与申论老师，帮我用下面这段官方原文做背诵和迁移练习。",
      "",
      `【主题】${card.title}`,
      `【官方原文】${card.quote}`,
      `【出处】${card.sourceTitle || ""}｜${card.source || ""}｜${card.url || ""}`,
      `【适用场景】${(card.uses || []).join("、")}`,
      `【关键词】${(card.keywords || []).join("、")}`,
      "",
      "请输出：①这句话适合回答哪类面试题；②30秒版本怎么用自己的话讲清楚；③给出2道模拟面试题并示范作答；④如果写进申论，放在开头、分析段还是结尾更合适，为什么。"
    ].join("\n");
  }

  function jobPrompt(job, ev) {
    const p = state.profile || {};
    const req = job.requirements || {};
    return [
      "请作为熟悉事业单位、国企和高校招聘的老师，帮我核验这条招聘公告是否适合我报名。",
      "请先列出公告中明确的硬性条件，再逐条对照我的条件，最后给出“可以报 / 需进一步核实 / 不建议报”的结论，以及我需要打开岗位表确认的条目。不要编造公告里没有的条件。",
      "",
      `【公告标题】${job.title}`,
      `【单位/类型/地区】${job.employer || ""}｜${job.employerType || ""}｜${job.region || job.location || ""}`,
      `【发布与截止】${job.publishedAt || "未注明"}｜${job.deadline || "未注明"}`,
      `【来源】${job.source || ""}｜${job.sourceUrl || ""}`,
      `【自动提取的资格条件（可能不完整）】学历：${req.degree || "未知"}；政治面貌：${req.party || "未知"}；年龄上限：${req.ageMax || "未注明"}；工作年限上限：${req.experienceMax == null ? "未注明" : req.experienceMax}；毕业年份：${req.gradYear || "未注明"}；夜班：${req.nightShift ? "是" : "未提及"}；专业相关文字：${req.majorText || "未提取到"}`,
      "",
      "【我的条件（仅本次对话使用）】",
      `性别：${p.gender || "未填"}；政治面貌：${p.party || "未填"}；年龄：${p.age || "未填"}；学历状态：${p.degree || "未填"}；预计毕业：${p.gradDate || "未填"}；可实习：${p.internDate || "未填"}；本科专业：${p.bachelor || "未填"}；研究生专业：${p.master || "未填"}；全职工作年限：${p.experienceYears == null ? "未填" : p.experienceYears + " 年"}；证书：${p.certificates || "未填"}；可接受夜班：${p.acceptNightShift ? "是" : "否"}；优先地区：${(p.regions || []).join("、") || "未填"}；可接受工作类型：${(p.jobTypes || []).map((type) => ({ fulltime: "全职", parttime: "兼职", intern: "实习" }[type] || type)).join("、") || "未填"}`,
      "",
      "【网页初筛结论】" + ev.grade.label + "；匹配点：" + (ev.matches.join("；") || "无") + "；需核验：" + (ev.risks.join("；") || "无")
    ].join("\n");
  }

  function initSelection() {
    const today = todayISO();
    if (dayMap.has(today)) { state.selectedDate = today; return; }
    if (DATA.meta && DATA.meta.issueDate && dayMap.has(DATA.meta.issueDate)) { state.selectedDate = DATA.meta.issueDate; return; }
    state.selectedDate = availableDates.length ? availableDates[availableDates.length - 1] : today;
  }
  function nearestAvailable(iso, direction) {
    if (direction < 0) {
      const list = availableDates.filter((date) => date < iso);
      return list.length ? list[list.length - 1] : null;
    }
    return availableDates.find((date) => date > iso) || null;
  }
  function setSelectedDate(iso, options = {}) {
    if (!iso) return;
    state.selectedDate = iso;
    state.calendarMonth = iso.slice(0, 7);
    if (options.closeCalendar !== false) closeOverlay("calendar");
    renderPage();
    if (options.scrollToFeed) {
      const target = $("#feedSummary");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  /* ---------------- 导航 ---------------- */

  function renderPrimaryNav() {
    const nav = $("#primaryNav");
    if (!nav) return;
    nav.innerHTML = `<div class="primary-nav__inner">${PRIMARY.map((item) => {
      const active = state.primary === item.key;
      const sub = SUB_MAP[item.key][state.secondary[item.key]];
      return `<div class="primary-nav__item ${active ? "is-active" : ""}" data-primary-item="${item.key}">
        <button class="primary-nav__btn" type="button" data-primary="${item.key}" aria-haspopup="true" aria-expanded="false" title="${esc(item.hint)}">
          <span class="primary-nav__label">${esc(item.label)}</span>
          <span class="primary-nav__now">${active && sub ? esc(sub.label) : ""}</span>
          <svg class="primary-nav__caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
        </button>
        <div class="primary-nav__menu" role="menu" aria-label="${esc(item.label)}分类">
          ${item.subs.map((s) => `<button class="primary-nav__sub ${active && state.secondary[item.key] === s.key ? "is-active" : ""}" type="button" role="menuitem" data-goto-primary="${item.key}" data-goto-secondary="${s.key}">${esc(s.label)}</button>`).join("")}
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  function renderSecondaryNav() {
    const nav = $("#secondaryNav");
    if (!nav) return;
    const counts = computeCounts();
    const primary = PRIMARY_MAP[state.primary];
    const current = state.secondary[state.primary];
    nav.innerHTML = primary.subs.map((sub) => {
      const count = counts[state.primary] && counts[state.primary][sub.key] != null ? counts[state.primary][sub.key] : 0;
      return `<button class="category-tab" type="button" role="tab" aria-selected="${current === sub.key}" data-secondary="${sub.key}">${esc(sub.label)}<b>${count}</b></button>`;
    }).join("");
    requestAnimationFrame(() => {
      const active = $(".category-tab[aria-selected='true']", nav);
      if (active && nav.scrollWidth > nav.clientWidth) {
        nav.scrollTo({ left: active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
      }
    });
  }

  function closePrimaryMenus() {
    $$(".primary-nav__item.is-open").forEach((item) => {
      item.classList.remove("is-open");
      const btn = $(".primary-nav__btn", item);
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  }

  function setPrimary(key, subKey) {
    if (!PRIMARY_MAP[key]) return;
    state.primary = key;
    if (subKey && SUB_MAP[key] && SUB_MAP[key][subKey]) state.secondary[key] = subKey;
    state.search = "";
    const input = $("#searchInput");
    if (input) input.value = "";
    const clear = $("#clearSearchBtn");
    if (clear) clear.hidden = true;
    closePrimaryMenus();
    renderPage();
  }

  function computeCounts() {
    const day = dayMap.get(state.selectedDate);
    const articles = day ? day.articles : [];
    const news = articles.filter((item) => item.category === "china" || item.category === "international");
    const academic = articles.filter((item) => item.category === "academic");
    const counts = {
      news: {
        all: news.length,
        china: news.filter((item) => item.category === "china").length,
        international: news.filter((item) => item.category === "international").length
      },
      academic: {
        research: academic.filter((item) => classifyAcademic(item) === "research").length,
        education: academic.filter((item) => classifyAcademic(item) === "education").length,
        mpa: mpaArticles(articles).length,
        recite: EXTRAS.reciteCards.length
      },
      jobs: { top: 0, now: 0, intern2027: 0, grad2028: 0, public: 0, soe: 0, campusJob: 0, private: 0 },
      campus: { lecture: 0, competition: 0, exam: 0, exchange: 0, notice: 0 }
    };
    if (state.profile) {
      const today = todayISO();
      const evaluated = EXTRAS.jobs.map((job) => ({ job, ev: evaluateJob(job, state.profile, today) })).filter((item) => !item.ev.excluded);
      Object.keys(counts.jobs).forEach((tab) => { counts.jobs[tab] = evaluated.filter((item) => jobMatchesTab(item.job, item.ev, tab)).length; });
    }
    Object.keys(counts.campus).forEach((tab) => { counts.campus[tab] = EXTRAS.campus.filter((item) => campusInTab(item, tab)).length; });
    return counts;
  }

  /* ---------------- 头部 / 日期 ---------------- */

  function topBriefItems(day) {
    const out = [];
    const brief = Array.isArray(day.brief) ? day.brief : [];
    brief.forEach((item) => {
      const article = (item.articleId && articleMap.get(item.articleId)) || day.articles.find((entry) => entry.title === item.title);
      if (article && !out.includes(article)) out.push(article);
    });
    day.articles.forEach((article) => { if (out.length < 3 && !out.includes(article)) out.push(article); });
    return out.slice(0, 3);
  }

  function renderHero() {
    const day = dayMap.get(state.selectedDate);
    const iso = state.selectedDate;
    $("#heroTitle").textContent = dateLabel(iso);
    $("#heroWeekday").textContent = weekdayLong(iso);
    $("#heroYear").textContent = `${iso.slice(0, 4)} · 每日 06:30 自动更新`;
    const isToday = iso === todayISO();
    $("#heroEyebrow").textContent = isToday ? "今日简报" : "往期简报";
    $("#heroUpdate").textContent = day ? (isToday ? "已更新" : "往期存档") : "待更新";
    const points = $("#heroPoints");
    if (!day || !day.articles.length) {
      points.innerHTML = '<li class="hero-points__empty"><span class="point-title">这一天暂无收录，点击“选择日期”查看已有简报。</span></li>';
      return;
    }
    const items = topBriefItems(day);
    points.innerHTML = items.map((article) => `<li><button type="button" data-open-article="${esc(article._id)}"><span class="point-cat">${esc((CATEGORY[article.category] || {}).short || "时政")}</span><span class="point-title">${esc(truncate(article.title, 38))}</span></button></li>`).join("");
  }

  function renderDateStrip() {
    const strip = $("#dateStrip");
    if (!strip) return;
    const start = addDays(state.selectedDate, -3);
    const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    strip.innerHTML = dates.map((iso) => {
      const d = parseISO(iso);
      const has = dayMap.has(iso);
      const selected = iso === state.selectedDate;
      return `<button class="date-chip ${has ? "has-content" : "is-empty"}" type="button" role="tab" aria-selected="${selected}" data-date="${iso}" aria-label="${d.getMonth() + 1}月${d.getDate()}日 ${weekdayLong(iso)}${has ? "，有简报" : "，暂无简报"}">
        <span class="date-chip__w">${weekdayShort(iso)}</span>
        <span class="date-chip__d">${d.getDate()}</span>
        <span class="date-chip__m">${d.getMonth() + 1}月</span>
      </button>`;
    }).join("");
    const prev = nearestAvailable(state.selectedDate, -1);
    const next = nearestAvailable(state.selectedDate, 1);
    const prevBtn = $("#prevDateBtn"); const nextBtn = $("#nextDateBtn");
    if (prevBtn) prevBtn.disabled = !prev;
    if (nextBtn) nextBtn.disabled = !next;
    requestAnimationFrame(() => {
      const active = $(".date-chip[aria-selected='true']", strip);
      if (active && strip.scrollWidth > strip.clientWidth) {
        strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
      }
    });
  }

  function renderCalendar() {
    const monthKey = state.calendarMonth || state.selectedDate.slice(0, 7);
    const parts = monthKey.split("-").map(Number);
    const year = parts[0]; const month = parts[1];
    const first = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    const monthIndex = availableMonths.indexOf(monthKey);
    $("#calMonthLabel").textContent = monthLabel(monthKey);
    $("#calPrevBtn").disabled = monthIndex <= 0;
    $("#calNextBtn").disabled = monthIndex < 0 || monthIndex >= availableMonths.length - 1;
    const cells = [];
    for (let i = 0; i < offset; i += 1) cells.push('<span class="calendar__day is-empty" aria-hidden="true"></span>');
    for (let day = 1; day <= lastDay; day += 1) {
      const iso = `${monthKey}-${pad(day)}`;
      const has = dayMap.has(iso);
      const selected = iso === state.selectedDate;
      cells.push(`<button class="calendar__day ${selected ? "is-selected" : ""}" type="button" data-calendar-date="${iso}" ${has ? "" : "disabled"} aria-label="${month}月${day}日${has ? "，有简报" : "，暂无简报"}"><b>${day}</b>${has ? "<span>有简报</span>" : ""}</button>`);
    }
    $("#calendarGrid").innerHTML = cells.join("");
  }

  /* ---------------- 新闻分类 ---------------- */

  const MPA_RE = /就业|社会保障|社保|医保|养老|退休|劳动|工资|欠薪|职业|技能|人才|公共服务|基层治理|社区|民政|救助|低保|残疾|妇女|儿童|托育|公立医院|医改|工伤|失业|创业|灵活就业|新就业形态|民生|收入分配|共同富裕|乡村振兴|农民工|高校毕业生|教育|教师|学生|生育|人口|农村|农业|农民/;
  const EDU_RE = /教育|高校|大学|学院|学生|教师|教学|课程|学位|招生|毕业生|思政|校园|人才培养|职业教育|中小学|学前/;
  const RESEARCH_RE = /科研|研究|科学家|院士|实验|技术|科技|人工智能|量子|论文|期刊|专利|成果|实验室|学术|理论|发现|天文|能源|材料|物理|生物|医学|语言科学|工程师|技术经理人|科研联合体/;

  function classifyAcademic(article) {
    const text = `${article.title} ${article.excerpt || ""}`;
    const eduHit = EDU_RE.test(text);
    const researchHit = RESEARCH_RE.test(text);
    if (eduHit && !researchHit) return "education";
    return "research";
  }

  function mpaArticles(articles) {
    return articles.filter((article) => MPA_RE.test(`${article.title} ${article.excerpt || ""} ${(article.tags || []).join(" ")}`));
  }

  function mpaReasons(article) {
    const text = `${article.title} ${article.excerpt || ""}`;
    const hits = [];
    const rules = [
      ["就业", /就业|稳就业|高校毕业生|创业|灵活就业|新就业形态|技能|职业/],
      ["社会保障", /社会保障|社保|医保|养老|退休|工伤|失业|低保|救助|残疾|托育|生育/],
      ["劳动关系与人才", /劳动|工资|欠薪|人才|人事/],
      ["公共服务与基层治理", /公共服务|基层治理|社区|民政|民生|乡村振兴|农村|农业|农民|公立医院|医改|教育|教师|学生|人口/]
    ];
    rules.forEach((rule) => { if (rule[1].test(text)) hits.push(rule[0]); });
    return hits;
  }

  /* ---------------- 卡片 ---------------- */

  function articleCard(article, rank) {
    const favorite = isFavorite(article._id);
    const imp = importanceOf(article);
    const uses = Array.isArray(article.uses) ? article.uses.slice(0, 5) : [];
    const hasFull = article.fullTextStatus === "full" && !!article.fullText;
    const expanded = state.expanded.has(article._id);
    const examTags = Array.isArray(article.examTags) ? article.examTags : [];
    const examHtml = examTags.length
      ? examTags.map((tag) => `<span class="exam-tag" title="${esc(tag.basis || "")}">${esc(tag.label)} · ${esc(tag.relation || "同主题")}</span>`).join("")
      : (isExamRelated(article) ? '<span class="exam-tag exam-tag--general" title="编辑按考公用途标注，尚未匹配到已核验的历年真题">高频考点</span>' : "");
    const fulltext = hasFull
      ? `<div class="fulltext-panel" ${expanded ? "" : "hidden"}><div class="fulltext-panel__label">原文全文</div>${String(article.fullText).split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>`
      : '<p class="fulltext-missing">全文暂未取到，已保留“查看官方原文”链接。</p>';
    return `<article class="article-card ${imp.key === "must" ? "article-card--top" : ""}" data-article-id="${esc(article._id)}">
      <button class="bookmark-button" type="button" data-action="favorite" data-id="${esc(article._id)}" aria-label="${favorite ? "取消收藏" : "收藏这条新闻"}" aria-pressed="${favorite}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.75 4.75h10.5a1 1 0 0 1 1 1v14.1l-6.25-3.4-6.25 3.4V5.75a1 1 0 0 1 1-1Z"/></svg>
      </button>
      <div class="article-card__head">
        <span class="article-rank">${String(rank).padStart(2, "0")}</span>
        <span class="article-source">${esc(article.source || "权威来源")}</span>
        <span class="article-date">${article.publishedAt ? shortDate(article.publishedAt) : ""}</span>
        <span class="importance-badge importance-badge--${imp.key}">${imp.label}</span>
      </div>
      <h3>${esc(article.title)}</h3>
      ${article.excerpt ? `<p class="excerpt"><span class="excerpt-label">官方关键句</span>${esc(article.excerpt)}</p>` : ""}
      <div class="tag-row">${examHtml}</div>
      <div class="use-chips">${uses.map((use) => `<span class="use-chip ${useChipClass(use.label || use)}">${esc(use.label || use)}</span>`).join("")}</div>
      ${fulltext}
      <div class="article-card__actions">
        ${hasFull
          ? `<button class="article-action article-action--primary" type="button" data-action="toggle-fulltext" data-id="${esc(article._id)}" aria-expanded="${expanded}">${expanded ? "收起原文" : "展开原文"}</button>`
          : (article.url ? `<a class="article-action article-action--primary" href="${esc(article.url)}" target="_blank" rel="noopener noreferrer">查看官方原文 ↗</a>` : "")}
        <button class="article-action" type="button" data-action="open" data-id="${esc(article._id)}">适用解读</button>
        <button class="article-action" type="button" data-action="copy-chat" data-id="${esc(article._id)}">复制给 ChatGPT</button>
      </div>
    </article>`;
  }

  /* ---------------- 视图 ---------------- */

  function setFeedSummary(left, right) {
    const summary = $("#feedSummary");
    if (summary) summary.innerHTML = `<span>${left}</span><span>${right || ""}</span>`;
  }

  function renderNoDay(container) {
    container.innerHTML = "";
    const prev = nearestAvailable(state.selectedDate, -1);
    const next = nearestAvailable(state.selectedDate, 1);
    const target = next || prev;
    const empty = $("#emptyState");
    empty.hidden = false;
    empty.innerHTML = `<div class="empty-state__icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75v2.5M17 3.75v2.5M4.75 8.25h14.5M6.25 5.25h11.5a1.5 1.5 0 0 1 1.5 1.5v11a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5v-11a1.5 1.5 0 0 1 1.5-1.5Z"/></svg></div>
      <h3>${dateLabel(state.selectedDate)}的简报尚未收录</h3>
      <p>每天 06:30 自动更新。你可以先查看已有日期，或打开日历按有标记的日期查看。</p>
      ${target ? `<button class="button button--primary button--small" type="button" data-jump-date="${target}">查看${dateLabel(target)}的简报</button>` : ""}`;
    setFeedSummary("这一天暂无收录", "");
  }

  function showNoResult(message) {
    const empty = $("#emptyState");
    empty.hidden = false;
    empty.innerHTML = `<div class="empty-state__icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.75" cy="10.75" r="5.75"/><path d="m15 15 4 4"/></svg></div>
      <h3>没有找到匹配内容</h3><p>${esc(message)}</p>
      <button class="button button--soft button--small" type="button" id="resetFiltersBtn">清除搜索与筛选</button>`;
  }

  function renderNewsView(day, container) {
    if (!day || !day.articles.length) { renderNoDay(container); return; }
    const query = queryText();
    const news = day.articles.filter((item) => item.category === "china" || item.category === "international");
    const cats = state.secondary.news === "all" ? ["china", "international"] : [state.secondary.news];
    let shown = 0;
    const html = [];
    cats.forEach((cat) => {
      const items = news.filter((item) => item.category === cat && articlePasses(item, query));
      if (!items.length) return;
      shown += items.length;
      html.push(`<section class="news-section" data-category="${cat}" aria-labelledby="section-${cat}">
        <div class="section-head">
          <div><div class="section-head__title"><span class="section-head__mark" aria-hidden="true"></span><h2 id="section-${cat}">${CATEGORY[cat].label}</h2></div><p class="section-head__desc">${CATEGORY[cat].desc}</p></div>
          <span class="section-head__count"><b>${items.length}</b> 条 · 按重要程度排序</span>
        </div>
        <div class="article-grid">${items.map((item, index) => articleCard(item, index + 1)).join("")}</div>
      </section>`);
    });
    container.innerHTML = html.join("");
    const mustCount = news.filter((item) => importanceOf(item).key === "must").length;
    const filters = [state.favoritesOnly ? "仅看收藏" : "", query ? `搜索“${esc(state.search.trim())}”` : ""].filter(Boolean);
    setFeedSummary(`共展示 <strong>${shown}</strong> / ${news.length} 条 · 必读 <strong>${mustCount}</strong> 条${filters.length ? ` · ${filters.join(" · ")}` : ""}`, day.updatedAt ? `更新于 ${esc(formatStamp(day.updatedAt))}` : "权威来源聚合");
    if (!shown) showNoResult(query ? "换一个关键词，或者切换中国时政 / 国际时政。" : "当前筛选下没有内容，可以清除筛选后查看全部。");
  }

  function renderAcademicView(day, container) {
    const sub = state.secondary.academic;
    if (sub === "recite") { renderReciteView(container); return; }
    if (!day || !day.articles.length) { renderNoDay(container); return; }
    const query = queryText();
    const academic = day.articles.filter((item) => item.category === "academic");
    let items = [];
    let heading = ""; let desc = "";
    if (sub === "research") {
      items = academic.filter((item) => classifyAcademic(item) === "research");
      heading = "科研动态"; desc = "科研进展、科技政策、成果转化与高校教师关注的学术动向";
    } else if (sub === "education") {
      items = academic.filter((item) => classifyAcademic(item) === "education");
      heading = "教育政策"; desc = "教育政策、高校工作、人才培养与学生相关动态";
    } else {
      items = mpaArticles(day.articles);
      heading = "MPA·社保就业"; desc = "社会保障、就业、劳动关系、公共服务与基层治理——用于找论文选题";
    }
    items = items.filter((item) => articlePasses(item, query));
    let gridHtml = "";
    if (sub === "mpa") {
      gridHtml = items.map((item, index) => {
        const reasons = mpaReasons(item);
        const card = articleCard(item, index + 1);
        if (!reasons.length) return card;
        return card.replace('<div class="use-chips">', `<div class="tag-row">${reasons.map((reason) => `<span class="mpa-tag">${esc(reason)}</span>`).join("")}</div><div class="use-chips">`);
      }).join("");
    } else {
      gridHtml = items.map((item, index) => articleCard(item, index + 1)).join("");
    }
    container.innerHTML = items.length ? `<section class="news-section" data-category="academic">
        <div class="section-head">
          <div><div class="section-head__title"><span class="section-head__mark" aria-hidden="true"></span><h2>${esc(heading)}</h2></div><p class="section-head__desc">${esc(desc)}</p></div>
          <span class="section-head__count"><b>${items.length}</b> 条 · 按重要程度排序</span>
        </div>
        ${sub === "mpa" ? '<p class="mpa-note">每条下方的标签说明它属于哪类议题；点“适用解读”可看完整的 MPA 选题方向、理论视角与研究方法提示。</p>' : ""}
        <div class="article-grid">${gridHtml}</div>
      </section>` : "";
    const filters = [state.favoritesOnly ? "仅看收藏" : "", query ? `搜索“${esc(state.search.trim())}”` : ""].filter(Boolean);
    setFeedSummary(`共展示 <strong>${items.length}</strong> 条${filters.length ? ` · ${filters.join(" · ")}` : ""}`, day.updatedAt ? `更新于 ${esc(formatStamp(day.updatedAt))}` : "");
    if (!items.length) {
      const sourceHint = sub === "education" ? "教育政策条目来自教育部等官方来源，本期尚未抓到符合条件的条目，可稍后查看其他日期。" : "";
      const empty = $("#emptyState");
      empty.hidden = false;
      empty.innerHTML = `<div class="empty-state__icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.75" cy="10.75" r="5.75"/><path d="m15 15 4 4"/></svg></div>
        <h3>${esc(heading)}今天暂无条目</h3><p>${query ? "换一个关键词试试。" : "可以切换其他日期查看，或清除筛选。"}${sourceHint ? ` ${esc(sourceHint)}` : ""}</p>
        ${query || state.favoritesOnly ? '<button class="button button--soft button--small" type="button" id="resetFiltersBtn">清除搜索与筛选</button>' : ""}`;
    }
  }

  function reciteCard(card) {
    const uses = Array.isArray(card.uses) ? card.uses : [];
    const keywords = Array.isArray(card.keywords) ? card.keywords : [];
    return `<article class="recite-card" data-recite-id="${esc(card.id)}">
      <div class="recite-card__head">
        <span class="recite-badge">面试背诵</span>
        <span class="recite-card__date">${esc(card.publishedAt || "")}${card.source ? ` · ${esc(card.source)}` : ""}</span>
      </div>
      <h3>${esc(card.title)}</h3>
      <blockquote class="recite-quote">${esc(card.quote)}</blockquote>
      ${card.why ? `<p class="recite-why"><strong>为什么值得背</strong>${esc(card.why)}</p>` : ""}
      <div class="use-chips">${uses.map((use) => `<span class="use-chip ${useChipClass(use)}">${esc(use)}</span>`).join("")}</div>
      ${keywords.length ? `<p class="recite-keywords"><strong>关键词</strong>${keywords.map((word) => `<span>${esc(word)}</span>`).join("")}</p>` : ""}
      ${card.tip ? `<p class="recite-tip"><strong>背诵提示</strong>${esc(card.tip)}</p>` : ""}
      <div class="recite-card__actions">
        <button class="article-action article-action--primary" type="button" data-action="copy-recite" data-id="${esc(card.id)}">复制背诵卡</button>
        ${card.articleId && articleMap.has(card.articleId) ? `<button class="article-action" type="button" data-action="open" data-id="${esc(card.articleId)}">查看新闻与解读</button>` : ""}
        ${card.url ? `<a class="article-action article-action--link" href="${esc(card.url)}" target="_blank" rel="noopener noreferrer">官方出处 ↗</a>` : ""}
      </div>
      ${card.sourceTitle ? `<p class="recite-source">出处：《${esc(card.sourceTitle)}》</p>` : ""}
    </article>`;
  }

  function renderReciteView(container) {
    const query = queryText();
    const cards = EXTRAS.reciteCards.filter((card) => {
      const haystack = [card.title, card.quote, card.why, card.sourceTitle, (card.keywords || []).join(" "), (card.uses || []).join(" ")].join(" ");
      return matchesText(haystack, query);
    });
    container.innerHTML = cards.length ? `<section class="news-section" data-category="academic">
        <div class="section-head">
          <div><div class="section-head__title"><span class="section-head__mark" aria-hidden="true"></span><h2>面试背诵卡</h2></div><p class="section-head__desc">只摘官方原文，不生成套话；适合面试、申论开头结尾与政策理解题</p></div>
          <span class="section-head__count"><b>${cards.length}</b> 张 · 官方原文摘录</span>
        </div>
        <p class="mpa-note">使用建议：先背原文，再用自己的话复述“是什么—为什么—怎么办”。点“复制背诵卡”可把原文、出处和练习指令一起发给 ChatGPT，不消耗网页额度。</p>
        <div class="recite-grid">${cards.map(reciteCard).join("")}</div>
      </section>` : "";
    setFeedSummary(`共 <strong>${cards.length}</strong> 张背诵卡 · 来源为官方新闻原文`, "按收录日期倒序");
    if (!cards.length) showNoResult("没有匹配的背诵卡，换一个关键词试试。");
  }

  /* ---------------- 就业 ---------------- */

  function evaluateJob(job, profile, today) {
    const req = job.requirements || {};
    const text = `${job.title} ${job.summary || ""} ${req.majorText || ""}`;
    const reasons = [];
    const matches = [];
    const risks = [];

    if (job.deadline && job.deadline < today) reasons.push(`报名已于 ${job.deadline} 截止`);
    const deg = req.degree || "未知";
    if (deg === "博士") reasons.push("学历要求为博士");
    else if (deg === "硕士" && profile.degree === "本科") reasons.push("学历要求硕士及以上");
    else if (deg === "硕士" || deg === "本科") matches.push(`学历要求：${deg}，与你的学历层次相符`);
    if (req.party === "党员") {
      if (/党员/.test(profile.party || "")) matches.push("党员要求已满足");
      else reasons.push("要求中共党员");
    }
    if (req.ageMax && profile.age != null && profile.age > req.ageMax) reasons.push(`年龄要求不超过 ${req.ageMax} 岁`);
    if (req.experienceMax != null && profile.experienceYears != null && profile.experienceYears > req.experienceMax) reasons.push(`要求工作年限不超过 ${req.experienceMax} 年`);
    if (req.experienceMax != null && profile.experienceYears != null && profile.experienceYears <= req.experienceMax) matches.push(`工作年限要求不超过 ${req.experienceMax} 年，你符合`);
    if (req.nightShift && !profile.acceptNightShift) reasons.push("岗位含夜班，而你未勾选接受夜班");
    if (job.jobType && Array.isArray(profile.jobTypes) && profile.jobTypes.length && !profile.jobTypes.includes(job.jobType)) {
      const label = { fulltime: "全职", parttime: "兼职", intern: "实习" }[job.jobType] || job.jobType;
      reasons.push(`工作类型为${label}，不在你接受的工作类型内`);
    }
    if (req.gradYear) risks.push(`公告涉及 ${req.gradYear} 年毕业或批次要求，请核对是否限应届/毕业年份`);
    if (req.majorText) risks.push("专业要求需对照岗位表原文核验");
    if (/乡村医生|执业医师|执业助理|医学|临床/.test(text)) risks.push("公告指向医学或执业资格方向，可能与你的专业不符");
    if (/博士|高层次人才|领军人才|学科带头人/.test(text)) risks.push("公告面向博士或高层次人才，请核对学历要求");
    if (/专任教师|动力工程|能源动力/.test(text)) risks.push("岗位方向与你的专业背景可能不一致，请核对岗位表");
    if (req.unknown) risks.push("自动提取的资格条件不完整，必须查看官方岗位表");

    let score = 55;
    const regions = Array.isArray(profile.regions) ? profile.regions : [];
    if (regions.length) {
      const inRegion = regions.some((region) => (job.region || "").includes(region) || (job.location || "").includes(region) || job.title.includes(region));
      if (inRegion) { score += 14; matches.push(`优先地区：${job.region || job.location}`); }
      else risks.push(`地区为${job.region || job.location || "未注明"}，不在你填写的优先地区内`);
    }
    if (["事业编", "高校", "国企", "央企"].includes(job.employerType)) score += 8;
    let deadlineSoon = false;
    if (job.deadline) {
      const left = daysBetween(today, job.deadline);
      if (left >= 0 && left <= 14) { score += 6; deadlineSoon = true; matches.push(`距报名截止约 ${left} 天，建议尽快核实`); }
    }
    if (deg === "硕士" || deg === "本科" || deg === "不限") score += 6;
    if (req.party === "党员" && /党员/.test(profile.party || "")) score += 4;
    if (req.experienceMax != null && profile.experienceYears != null && profile.experienceYears <= req.experienceMax) score += 3;
    if (req.unknown) score -= 18;
    if (/博士|高层次人才|领军人才|学科带头人/.test(text)) score -= 15;
    if (/乡村医生|执业医师|医学|临床/.test(text)) score -= 20;
    if (/专任教师|动力工程|能源动力/.test(text)) score -= 15;

    const excluded = reasons.length > 0;
    let grade;
    if (score >= 82) grade = { key: "S", label: "S · 强烈推荐" };
    else if (score >= 70) grade = { key: "A", label: "A · 推荐" };
    else if (score >= 55) grade = { key: "B", label: "B · 可关注（需核验）" };
    else grade = { key: "C", label: "C · 暂不建议" };
    return { excluded, reasons, matches, risks, score, grade, deadlineSoon };
  }

  function jobCategoryTab(job) {
    const text = `${job.employerType || ""} ${job.title || ""}`;
    if (job.employerType === "事业编" || /事业单位|事业编|公务员|选调|参公/.test(text)) return "public";
    if (/国企|央企|国有企业|中央企业|国家电网|南方电网|烟草|中石油|中石化|中海油|国家能源|中国铁路|中国移动|中国电信|中国联通|工商银行|农业银行|中国银行|建设银行|交通银行|邮储|中国人寿|中国中车|中国建筑|中国中铁|中国铁建|中交|中粮|招商局|华润|保利|航天|航空工业|船舶/.test(text)) return "soe";
    if (job.employerType === "高校" || /大学|学院|学校|高校|辅导员|专任教师|教师岗位/.test(job.title || "")) return "campusJob";
    return "private";
  }

  function jobMatchesTab(job, ev, tab) {
    const text = `${job.title || ""} ${job.summary || ""}`;
    if (tab === "top") return ev.grade.key === "S" || ev.grade.key === "A";
    if (tab === "now") return true;
    if (tab === "intern2027") return job.jobType === "intern" || /实习|见习/.test(text);
    if (tab === "grad2028") return String((job.requirements || {}).gradYear || "") === "2028" || /2028届|2028年毕业|2028年度.*应届/.test(text);
    return jobCategoryTab(job) === tab;
  }

  function jobCard(job, ev) {
    const gradeKey = ev.grade.key.toLowerCase();
    return `<article class="job-card job-card--${gradeKey}">
      <div class="job-card__head">
        <span class="job-grade job-grade--${gradeKey}">${esc(ev.grade.label)}</span>
        <span class="job-chip">${esc(job.employerType || "类型未注明")}</span>
        <span class="job-chip job-chip--region">${esc(job.region || job.location || "地区未注明")}</span>
        ${job.deadline ? `<span class="job-deadline ${ev.deadlineSoon ? "is-soon" : ""}">截止 ${esc(job.deadline)}</span>` : '<span class="job-deadline">截止时间未注明</span>'}
      </div>
      <h3>${esc(job.title)}</h3>
      <p class="job-employer">${esc(job.employer || "")}${job.source ? ` · 来源：${esc(job.source)}` : ""}${job.publishedAt ? ` · 发布 ${esc(job.publishedAt)}` : ""}</p>
      ${ev.matches.length ? `<p class="job-reason"><strong>匹配点</strong>${esc(ev.matches.join("；"))}</p>` : ""}
      ${ev.risks.length ? `<p class="job-risk"><strong>需核验</strong>${esc(ev.risks.join("；"))}</p>` : ""}
      <div class="job-card__actions">
        <a class="article-action article-action--primary" href="${esc(job.sourceUrl || "#")}" target="_blank" rel="noopener noreferrer">查看官方公告与岗位表 ↗</a>
        <button class="article-action" type="button" data-action="copy-job" data-id="${esc(job.id)}">复制给 ChatGPT 帮我核验</button>
      </div>
    </article>`;
  }

  function renderJobSources() {
    const sources = Array.isArray(EXTRAS.meta.jobSources) ? EXTRAS.meta.jobSources : [];
    if (!sources.length) return "";
    return `<div class="official-links"><h3>官方招聘入口（每日自动抓取，可能滞后于官网）</h3><div class="official-links__grid">${sources.map((source) => `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.name)} ↗</a>`).join("")}</div><p class="official-links__note">岗位信息来自公开公告的自动提取，资格条件字段可能不完整；“临近截止”只依据公告中的截止日期，不代表官方“急招”用语。</p></div>`;
  }

  function renderJobsView(container) {
    const tab = state.secondary.jobs;
    const tabInfo = JOB_TABS[tab] || { desc: "" };
    if (!state.profile) {
      container.innerHTML = `<div class="profile-callout">
        <span class="profile-callout__badge">仅本机保存</span>
        <h2>先设置“我的条件”，网页才能替你筛岗位</h2>
        <p>你的年龄、学历、证书、地区偏好等只保存在当前浏览器（localStorage），不会上传，也不会写进公开网页。填好一次后，后续打开会自动按同一套条件初筛。</p>
        <button class="button button--primary" type="button" data-action="open-profile">填写我的条件</button>
        <p class="profile-callout__note">初筛只是帮你看公告，最终能否报考以官方公告和岗位表为准。</p>
        ${renderJobSources()}
      </div>`;
      setFeedSummary(`就业 · ${esc(tabInfo.desc)}`, "尚未设置条件");
      return;
    }
    const today = todayISO();
    const query = queryText();
    const evaluated = EXTRAS.jobs.map((job) => ({ job, ev: evaluateJob(job, state.profile, today) }));
    const eligible = evaluated.filter((item) => !item.ev.excluded)
      .filter((item) => jobMatchesTab(item.job, item.ev, tab))
      .filter((item) => matchesText(`${item.job.title} ${item.job.employer} ${item.job.region} ${item.job.source}`, query));
    const excluded = evaluated.filter((item) => item.ev.excluded && (tab === "top" || tab === "now" ? false : jobCategoryTab(item.job) === tab));
    eligible.sort((a, b) => (b.ev.score - a.ev.score) || String(a.job.deadline || "9999").localeCompare(String(b.job.deadline || "9999")) || String(b.job.publishedAt || "").localeCompare(String(a.job.publishedAt || "")));

    const total = EXTRAS.jobs.length;
    const okCount = evaluated.filter((item) => !item.ev.excluded).length;
    const excludedAll = evaluated.filter((item) => item.ev.excluded).length;
    let html = "";
    if (tab === "top" && !eligible.length) {
      html += `<div class="empty-state empty-state--inline"><h3>暂时没有达到 S / A 级的强烈推荐岗位</h3>
        <p>现有公告多为面向博士的高层次人才引进、医学方向专项或与你的专业背景不一致的岗位，网页不会为了凑数把它们标成“强烈推荐”。建议查看“现在可报”和具体类别，并以官方岗位表为准。</p></div>`;
    }
    html += eligible.length ? `<section class="job-list">${eligible.map((item) => jobCard(item.job, item.ev)).join("")}</section>` : "";
    if (query && !eligible.length) {
      html += '<div class="empty-state empty-state--inline"><h3>没有匹配当前搜索的岗位</h3><p>换一个关键词，或清除搜索查看全部。</p></div>';
    }
    if (excluded.length) {
      html += `<details class="job-excluded"><summary>按你的条件过滤了 ${excluded.length} 条（点击核对原因）</summary><ul>${excluded.map((item) => `<li><a href="${esc(item.job.sourceUrl || "#")}" target="_blank" rel="noopener noreferrer">${esc(item.job.title)}</a><span>${esc(item.ev.reasons.join("；"))}</span></li>`).join("")}</ul></details>`;
    }
    html += renderJobSources();
    container.innerHTML = html;

    const label = (PRIMARY_MAP.jobs.subs.find((sub) => sub.key === tab) || {}).label || tab;
    setFeedSummary(`<strong>${esc(label)}</strong>：显示 <strong>${eligible.length}</strong> 条 · 已评估 ${total} 条（可报/待核验 ${okCount} 条，明确过滤 ${excludedAll} 条）`, "地区与匹配度优先 · 初筛不等同于报考资格");
    if (!eligible.length && tab !== "top") {
      const empty = $("#emptyState");
      empty.hidden = false;
      empty.innerHTML = `<div class="empty-state__icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.75" cy="10.75" r="5.75"/><path d="m15 15 4 4"/></svg></div>
        <h3>“${esc(label)}”下暂无符合条件的岗位</h3><p>当前已接入的来源里没有抓到这类公告；可以查看下方官方入口，或稍后等每日自动更新。</p>`;
    }
  }

  /* ---------------- 高校 ---------------- */

  function campusInTab(item, tab) {
    if (tab === "notice") {
      if (item.category === "notice") return true;
      return !item.calendar && /zuel\.edu\.cn/i.test(item.url || "");
    }
    return item.category === tab;
  }

  function campusCategoryLabel(item) {
    if (item.category === "lecture") return "讲座演出";
    if (item.category === "competition") return "竞赛活动";
    if (item.category === "exam") return "考证日历";
    if (item.category === "exchange") return "交流项目";
    return "校内通知";
  }

  function campusCard(item) {
    return `<article class="campus-card">
      <div class="campus-card__head">
        <span class="campus-badge campus-badge--${esc(item.category || "notice")}">${esc(campusCategoryLabel(item))}</span>
        ${item.pinned ? '<span class="campus-pin">固定入口</span>' : ""}
        ${item.publishedAt ? `<span class="campus-card__date">${esc(item.publishedAt)}</span>` : ""}
      </div>
      <h3>${esc(item.title)}</h3>
      ${item.summary || item.note ? `<p class="campus-card__summary">${esc(item.summary || item.note)}</p>` : ""}
      <dl class="campus-meta">
        ${item.when ? `<div><dt>时间</dt><dd>${esc(item.when)}</dd></div>` : ""}
        <div><dt>主办/来源</dt><dd>${esc(item.organizer || item.source || "以官方通知为准")}</dd></div>
        ${item.fee ? `<div><dt>费用</dt><dd>${esc(item.fee)}</dd></div>` : ""}
        ${item.location ? `<div><dt>地点</dt><dd>${esc(item.location)}</dd></div>` : ""}
        ${item.note && item.summary ? `<div><dt>提示</dt><dd>${esc(item.note)}</dd></div>` : ""}
      </dl>
      <div class="campus-card__actions">
        <a class="article-action article-action--primary" href="${esc(item.url || "#")}" target="_blank" rel="noopener noreferrer">查看官方通知 ↗</a>
      </div>
    </article>`;
  }

  function renderCampusLinks() {
    const sources = Array.isArray(EXTRAS.meta.campusSources) ? EXTRAS.meta.campusSources : [];
    if (!sources.length) return "";
    return `<div class="official-links"><h3>中南财经政法大学常用入口</h3><div class="official-links__grid">${sources.map((source) => `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.name)} ↗</a>`).join("")}</div></div>`;
  }

  function renderCampusView(container) {
    const tab = state.secondary.campus;
    const tabInfo = CAMPUS_TABS[tab] || { desc: "" };
    const query = queryText();
    const items = EXTRAS.campus.filter((item) => campusInTab(item, tab))
      .filter((item) => matchesText(`${item.title} ${item.summary || ""} ${item.note || ""} ${item.organizer || ""}`, query));
    items.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || Number(!!b.upcoming) - Number(!!a.upcoming) || String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
    const note = tab === "exchange" ? '<p class="mpa-note">注意：“免学费”不等于“完全免费”；公派项目通常仍涉及机票、住宿、保险等费用，请以项目简章为准。</p>'
      : tab === "notice" ? '<p class="mpa-note">校内通知来自学校官网公开栏目，自动抓取可能滞后或漏抓；活动报名时间、地点以官方通知原文为准。</p>' : "";
    container.innerHTML = items.length || tab === "notice"
      ? `<section class="news-section" data-category="academic">
          <div class="section-head">
            <div><div class="section-head__title"><span class="section-head__mark" aria-hidden="true"></span><h2>${esc(campusCategoryLabel({ category: tab }))}</h2></div><p class="section-head__desc">${esc(tabInfo.desc)}</p></div>
            <span class="section-head__count"><b>${items.length}</b> 条</span>
          </div>
          ${note}
          ${items.length ? `<div class="campus-grid">${items.map(campusCard).join("")}</div>` : '<div class="empty-state empty-state--inline"><h3>这里暂时没有新抓到的通知</h3><p>可以先从下方官方入口进入查看。</p></div>'}
          ${tab === "notice" ? renderCampusLinks() : ""}
        </section>`
      : "";
    setFeedSummary(`<strong>${esc(campusCategoryLabel({ category: tab }))}</strong>：显示 <strong>${items.length}</strong> 条 · 官方入口与校内通知`, "以官方通知原文为准");
    if (!items.length && tab !== "notice") {
      const empty = $("#emptyState");
      empty.hidden = false;
      empty.innerHTML = `<div class="empty-state__icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.75" cy="10.75" r="5.75"/><path d="m15 15 4 4"/></svg></div>
        <h3>“${esc(campusCategoryLabel({ category: tab }))}”下暂无条目</h3><p>可以切换其他分类，或查看“考证日历 / 交流项目”里的官方固定入口。</p>`;
    }
  }

  /* ---------------- 新闻详情 ---------------- */

  function articleUseList(article) {
    const uses = Array.isArray(article.uses) && article.uses.length ? article.uses : [{ label: "阅读提示", text: "建议点击原文链接阅读权威全文，再结合自己的考试或研究方向整理要点。" }];
    return uses.map((use) => `<div class="use-item"><span class="use-item__label use-chip ${useChipClass(use.label)}">${esc(use.label)}</span><p class="use-item__text">${esc(use.text)}</p></div>`).join("");
  }

  function renderArticleSheet(article) {
    const cat = CATEGORY[article.category] || { label: "时政" };
    const favorite = isFavorite(article._id);
    const note = state.notes[article._id] || "";
    const prompt = chatPrompt(article);
    const imp = importanceOf(article);
    const hasFull = article.fullTextStatus === "full" && !!article.fullText;
    const examTags = Array.isArray(article.examTags) ? article.examTags : [];
    const body = $("#articleSheetBody");
    body.innerHTML = `
      <div class="sheet-kicker"><span class="pill ${categoryPillClass(article.category)}">${esc(cat.label)}</span><span>${article.publishedAt ? `${esc(dateLabel(article.publishedAt))}发布` : "近期发布"}</span><span>· 重要性排序第 ${esc(article._rank || "—")} 条</span></div>
      <h2 class="sheet-title" id="sheetTitle">${esc(article.title)}</h2>
      <div class="sheet-source"><span>来源：<strong>${esc(article.source || "权威来源")}</strong></span>${article.publishedAt ? `<span>发布日期：${esc(article.publishedAt)}</span>` : ""}<span>收录于：${esc(dateLabel(article._editionDate))}简报</span></div>
      <div class="sheet-badges"><span class="importance-badge importance-badge--${imp.key}">${imp.label}</span>${examTags.map((tag) => `<span class="exam-tag" title="${esc(tag.basis || "")}">${esc(tag.label)} · ${esc(tag.relation || "同主题")}</span>`).join("")}</div>
      <section class="sheet-section"><h3>官方原文摘录</h3><blockquote class="fact-quote"><p>${esc(article.excerpt || "请点击下方原文链接阅读权威全文。")}</p></blockquote></section>
      <section class="sheet-section"><h3>原文全文</h3>${hasFull ? `<div class="sheet-fulltext">${String(article.fullText).split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : '<p class="fulltext-missing">全文暂未取到，已保留官方原文链接。</p>'}${article.url ? `<p class="sheet-origin"><a class="original-link" href="${esc(article.url)}" target="_blank" rel="noopener noreferrer">查看权威原文 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16 16 8M9.5 8H16v6.5"/></svg></a></p>` : ""}</section>
      <section class="sheet-section"><h3>适用于哪些方面（大白话）</h3><div class="use-list">${articleUseList(article)}</div></section>
      <section class="sheet-section"><h3>让 ChatGPT 帮你深读</h3><div class="chat-card"><div class="chat-card__head"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.75c-4.55 0-8.25 3.42-8.25 7.65 0 2.2 1 4.18 2.62 5.58v3.27l3.25-1.7c.76.18 1.55.28 2.38.28 4.55 0 8.25-3.43 8.25-7.65S16.55 3.75 12 3.75Z"/></svg>手机 ChatGPT 深度解读</div><p>网页不调用 AI、不消耗 API。复制下面的指令，打开 ChatGPT 粘贴发送即可。</p><p class="chat-prompt-preview">${esc(truncate(prompt.replace(/\n+/g, " "), 184))}</p><div class="chat-card__actions"><button class="button button--paper" type="button" data-action="copy-chat" data-id="${esc(article._id)}">复制解读指令</button><a class="button button--ghost-light" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">打开 ChatGPT ↗</a></div></div></section>
      <section class="sheet-section"><h3>我的学习笔记</h3><textarea class="note-field" id="sheetNote" data-note-id="${esc(article._id)}" placeholder="记下申论角度、面试追问或论文选题……" aria-label="学习笔记">${esc(note)}</textarea><p class="note-status" id="noteStatus">${note ? "已从本机恢复笔记" : "笔记仅保存在当前浏览器"}</p></section>
      <div class="sheet-bottom"><button class="button button--soft button--small" type="button" id="sheetFavBtn" data-action="favorite" data-id="${esc(article._id)}" aria-pressed="${favorite}">${favorite ? "★ 已收藏" : "☆ 收藏这条"}</button>${article.url ? `<a class="original-link" href="${esc(article.url)}" target="_blank" rel="noopener noreferrer">查看权威原文 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16 16 8M9.5 8H16v6.5"/></svg></a>` : ""}</div>`;
    body.scrollTop = 0;
  }

  function openArticle(id) {
    const article = articleMap.get(id);
    if (!article) return;
    renderArticleSheet(article);
    openOverlay("article", ".sheet__close");
  }

  function refreshFavoriteUi(id) {
    const active = isFavorite(id);
    $$(`[data-action="favorite"][data-id="${CSS.escape(id)}"]`).forEach((button) => {
      button.setAttribute("aria-pressed", String(active));
      if (button.classList.contains("bookmark-button")) button.setAttribute("aria-label", active ? "取消收藏" : "收藏这条新闻");
      if (button.id === "sheetFavBtn") button.textContent = active ? "★ 已收藏" : "☆ 收藏这条";
    });
    const count = $("#favoriteCount");
    if (count) count.textContent = state.favorites.size;
  }

  function toggleFavorite(id) {
    if (!articleMap.has(id)) return;
    if (state.favorites.has(id)) { state.favorites.delete(id); showToast("已取消收藏"); }
    else { state.favorites.add(id); showToast("已收藏，可在顶部“收藏”中集中查看"); }
    writeStorage(STORAGE.favorites, Array.from(state.favorites));
    refreshFavoriteUi(id);
    if (state.favoritesOnly) renderFeed();
  }

  function toggleFullText(button) {
    const id = button.dataset.id;
    const card = button.closest("[data-article-id]");
    const panel = card ? $(".fulltext-panel", card) : null;
    if (!panel) return;
    const willOpen = panel.hidden;
    panel.hidden = !willOpen;
    if (willOpen) state.expanded.add(id); else state.expanded.delete(id);
    button.textContent = willOpen ? "收起原文" : "展开原文";
    button.setAttribute("aria-expanded", String(willOpen));
    card.classList.toggle("is-expanded", willOpen);
  }

  /* ---------------- 本月总结 ---------------- */

  function buildFallbackMonth(monthKey) {
    const monthDays = days.filter((day) => day.date.startsWith(monthKey));
    const all = monthDays.flatMap((day) => day.articles);
    const byCategory = { china: 0, international: 0, academic: 0 };
    all.forEach((item) => { if (byCategory[item.category] != null) byCategory[item.category] += 1; });
    const top = all.slice().sort(compareArticles).slice(0, 10);
    return {
      status: "月度自动汇总",
      intro: `根据已收录的 ${monthDays.length} 天简报自动汇总。`,
      stats: { days: monthDays.length, total: all.length, byCategory },
      keywords: [], insights: [],
      timeline: top.map((item) => ({ date: item._editionDate, title: item.title, category: item.category, articleId: item._id })),
      mpaTopics: [], examChecklist: []
    };
  }

  function resolveTimelineArticle(item) {
    if (item.articleId && articleMap.has(item.articleId)) return articleMap.get(item.articleId);
    return Array.from(articleMap.values()).find((article) => article.title === item.title || (item.url && article.url === item.url)) || null;
  }

  function getMonthSummary(monthKey) {
    const existing = DATA.months && DATA.months[monthKey];
    const fallback = buildFallbackMonth(monthKey);
    if (!existing) return fallback;
    const existingStats = existing.stats || {};
    return Object.assign({}, fallback, existing, {
      stats: Object.assign({}, fallback.stats, existingStats, { byCategory: Object.assign({}, fallback.stats.byCategory, existingStats.byCategory || {}) }),
      timeline: existing.timeline && existing.timeline.length ? existing.timeline : fallback.timeline
    });
  }

  function monthPrompt(monthKey, summary) {
    const lines = [
      `请作为时政、公共管理与高校工作老师，帮我总结 ${monthLabel(monthKey)} 的时政与学术重点。请区分官方事实与分析，不要编造信息。`,
      `本月共收录 ${summary.stats.days} 天、${summary.stats.total} 条（中国 ${summary.stats.byCategory.china || 0}，国际 ${summary.stats.byCategory.international || 0}，学术 ${summary.stats.byCategory.academic || 0}）。`,
      summary.keywords && summary.keywords.length ? `关键词：${summary.keywords.join("、")}` : ""
    ].filter((line) => line !== "");
    (summary.timeline || []).forEach((item) => lines.push(`- ${item.date || ""}｜${(CATEGORY[item.category] || {}).label || ""}｜${item.title}`));
    lines.push("", "请输出：①本月 5 个关键词；②中国时政主线；③国际形势主线；④学术与高教主线和高校教师关注点；⑤考公申论与面试必背清单；⑥8 个可操作的 MPA 论文选题（含研究问题、理论视角、方法和数据来源）；⑦下月需要继续追踪的 3 件事。");
    return lines.join("\n");
  }

  function renderMonth() {
    const monthKey = state.selectedDate.slice(0, 7);
    const summary = getMonthSummary(monthKey);
    const stats = summary.stats || { days: 0, total: 0, byCategory: {} };
    const by = stats.byCategory || {};
    const timeline = summary.timeline || [];
    const topics = summary.mpaTopics || [];
    const checklist = summary.examChecklist || [];
    $("#monthContent").innerHTML = `
      <div class="month-hero">
        <span class="month-hero__status">${esc(summary.status || "月度总结 · 持续更新")}</span>
        <h2 id="monthTitle">${Number(monthKey.slice(5, 7))}月时政与学术总结</h2>
        <p>${esc(summary.intro || "基于本月已收录的权威来源简报自动汇总，适合月末复盘与下月选题。")} 学术与高教 ${by.academic || 0} 条。</p>
        <div class="month-kpis">
          <div class="month-kpi"><strong>${stats.days || 0}</strong><span>收录天数</span></div>
          <div class="month-kpi"><strong>${stats.total || 0}</strong><span>重点条目</span></div>
          <div class="month-kpi"><strong>${by.china || 0}</strong><span>中国时政</span></div>
          <div class="month-kpi"><strong>${by.international || 0}</strong><span>国际时政</span></div>
        </div>
      </div>
      <div class="month-body">
        ${summary.keywords && summary.keywords.length ? `<section class="month-section"><div class="month-section__head"><h3>本月关键词</h3><span>先记住这几个词</span></div><div class="keyword-cloud">${summary.keywords.map((word) => `<span class="keyword">${esc(word)}</span>`).join("")}</div>${summary.insights && summary.insights.length ? `<ul class="month-insights">${summary.insights.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>` : ""}</section>` : ""}
        <section class="month-section"><div class="month-section__head"><h3>本月大事时间线</h3><span>点击标题可查看解读</span></div><ol class="timeline">${timeline.map((item) => {
          const article = resolveTimelineArticle(item);
          const title = article ? `<button type="button" data-open-article="${esc(article._id)}"><strong>${esc(item.title)}</strong></button>` : `<strong>${esc(item.title)}</strong>`;
          return `<li class="timeline-item" data-category="${esc(item.category || "china")}"><time datetime="${esc(item.date || "")}">${esc(item.date ? shortDate(item.date) : "—")}</time><span class="timeline-dot" aria-hidden="true"></span><div>${title}<small>${esc((CATEGORY[item.category] || {}).label || "时政")}${item.source ? ` · ${esc(item.source)}` : ""}</small></div></li>`;
        }).join("")}</ol></section>
        <div class="month-cols">
          <section class="month-section"><div class="month-section__head"><h3>MPA 选题方向</h3><span>从新闻里找研究问题</span></div><div class="topic-grid">${topics.map((topic, index) => `<div class="topic-card"><span class="topic-card__label">方向 ${pad(index + 1)}</span><strong>${esc(topic.title)}</strong><p>${esc(topic.detail)}</p></div>`).join("") || '<div class="topic-card"><p>本月暂未整理选题，可先复制下方月度材料给 ChatGPT 生成。</p></div>'}</div></section>
          <section class="month-section"><div class="month-section__head"><h3>考公复习清单</h3><span>常识 · 申论 · 面试</span></div><ul class="check-list">${checklist.map((item) => `<li>${esc(item)}</li>`).join("") || '<li>可复制下方月度材料给 ChatGPT，生成考点清单。</li>'}</ul></section>
        </div>
      </div>
      <div class="month-copy-card"><div><strong>把整月重点交给 ChatGPT</strong><p>不调用 API、不产生 token 费用。复制月度材料后，在手机 ChatGPT 中粘贴即可生成更完整的复盘和选题。</p></div><button class="button button--paper" type="button" id="copyMonthBtn">复制月度材料</button></div>`;
  }

  function openMonth() { renderMonth(); openOverlay("month", ".modal__close"); }

  /* ---------------- 来源说明 ---------------- */

  function renderSources() {
    const groups = new Map();
    (DATA.sources || []).forEach((source) => {
      const key = source.group || "权威来源";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(source);
    });
    const groupHtml = Array.from(groups.entries()).map((entry) => `<div class="source-group"><h3>${esc(entry[0])}</h3><ul class="source-list">${entry[1].map((source) => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.name)} ↗</a><span>${esc(source.note || "")}</span></li>`).join("")}</ul></div>`).join("");
    const jobSources = Array.isArray(EXTRAS.meta.jobSources) ? EXTRAS.meta.jobSources : [];
    const campusSources = Array.isArray(EXTRAS.meta.campusSources) ? EXTRAS.meta.campusSources : [];
    const extraHtml = (jobSources.length || campusSources.length) ? `<div class="source-group"><h3>招聘与高校信息来源</h3><ul class="source-list">${jobSources.concat(campusSources).map((source) => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.name)} ↗</a><span>${esc(source.id && source.id.indexOf("zuel") === 0 ? "校内通知栏目" : "公开招聘公告")}</span></li>`).join("")}</ul></div>` : "";
    $("#sourcesContent").innerHTML = `
      <p class="eyebrow">透明与边界</p>
      <h2 id="sourcesTitle">数据来源与更新说明</h2>
      <p class="sources-intro">本站只聚合公开权威来源的新闻标题、发布日期、官方摘录和正文全文，不使用任何 AI 自动生成新闻事实；全文抓取失败时保留“查看官方原文”外链。每条解读与标签属于学习辅助，引用时请以原文为准。</p>
      ${groupHtml}${extraHtml}
      <p class="source-note"><strong>更新机制：</strong>GitHub Actions 每天北京时间 06:30 自动抓取、去重、排序，结果写入按日期保存的 JSON；网页本身不调用任何 AI API，也不会产生 DeepSeek / OpenAI token 费用。<br><strong>标签边界：</strong>真题标签只标注已人工核验的“同主题”关联，不表示原题考过；未匹配的只显示“高频考点”。“面试背诵卡”只摘官方原文。<br><strong>岗位边界：</strong>岗位来自公开招聘公告的自动提取，条件可能不完整，筛选结果不构成报考资格认定；请以官方公告和岗位表为准。“我的条件”只保存在当前浏览器 localStorage，不会上传。<br><strong>高校边界：</strong>校内提醒来自学校公开栏目，可能滞后或漏抓；活动时间、报名方式与费用以官方通知为准。</p>`;
  }
  function openSources() { renderSources(); openOverlay("sources", ".modal__close"); }

  /* ---------------- 弹层 ---------------- */

  const OVERLAYS = { article: "articleOverlay", calendar: "calendarOverlay", month: "monthOverlay", profile: "profileOverlay", sources: "sourcesOverlay" };

  function openOverlay(name, focusSelector) {
    const overlay = document.getElementById(OVERLAYS[name]);
    if (!overlay) return;
    if (!document.body.classList.contains("is-locked")) state.lastFocus = document.activeElement;
    overlay.hidden = false;
    document.body.classList.add("is-locked");
    requestAnimationFrame(() => {
      overlay.classList.add("is-open");
      const focusTarget = focusSelector ? $(focusSelector, overlay) : $(".sheet__close, .modal__close", overlay);
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    });
  }
  function closeOverlay(name) {
    const overlay = document.getElementById(OVERLAYS[name]);
    if (!overlay || overlay.hidden) return;
    overlay.classList.remove("is-open");
    setTimeout(() => {
      if (overlay.classList.contains("is-open")) return;
      overlay.hidden = true;
      const stillOpen = Object.keys(OVERLAYS).some((key) => {
        const node = document.getElementById(OVERLAYS[key]);
        return node && !node.hidden;
      });
      if (!stillOpen) {
        document.body.classList.remove("is-locked");
        if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus({ preventScroll: true });
      }
    }, 260);
  }

  /* ---------------- 个人条件 ---------------- */

  function options(list, current) {
    return list.map((item) => `<option value="${esc(item[0])}" ${String(current || "") === item[0] ? "selected" : ""}>${esc(item[1])}</option>`).join("");
  }

  function renderProfile() {
    const p = state.profile || {};
    const jobTypes = p.jobTypes || ["fulltime"];
    const root = $("#profileContent");
    root.innerHTML = `
      <p class="eyebrow">仅本机保存</p>
      <h2 id="profileTitle">我的岗位条件</h2>
      <p class="profile-intro">这些信息只保存在当前浏览器的 localStorage，不会上传，也不会写入公开网页或 GitHub。换手机或换浏览器需要重新填写。</p>
      <form id="profileForm" class="profile-form" novalidate>
        <div class="form-grid">
          <label class="field"><span>性别</span><select id="pfGender">${options([["", "请选择"], ["女", "女"], ["男", "男"]], p.gender)}</select></label>
          <label class="field"><span>政治面貌</span><select id="pfParty">${options([["", "请选择"], ["中共党员", "中共党员"], ["中共预备党员", "中共预备党员"], ["共青团员", "共青团员"], ["群众", "群众"], ["其他", "其他"]], p.party)}</select></label>
          <label class="field"><span>当前年龄（周岁）</span><input id="pfAge" type="number" min="16" max="60" inputmode="numeric" placeholder="例如 26" value="${esc(p.age == null ? "" : p.age)}"></label>
          <label class="field"><span>学历状态</span><select id="pfDegree">${options([["", "请选择"], ["本科", "本科"], ["硕士在读", "硕士在读"], ["硕士", "硕士"], ["博士", "博士"]], p.degree)}</select></label>
          <label class="field"><span>预计/实际毕业年月</span><input id="pfGradDate" type="month" value="${esc(p.gradDate || "")}"></label>
          <label class="field"><span>可开始实习年月</span><input id="pfInternDate" type="month" value="${esc(p.internDate || "")}"></label>
          <label class="field"><span>本科专业</span><input id="pfBachelor" type="text" placeholder="请填写本科专业" value="${esc(p.bachelor || "")}"></label>
          <label class="field"><span>研究生专业</span><input id="pfMaster" type="text" placeholder="请填写研究生专业" value="${esc(p.master || "")}"></label>
          <label class="field"><span>全职工作年限（年）</span><input id="pfExperience" type="number" min="0" max="40" step="0.5" inputmode="decimal" placeholder="例如 3" value="${esc(p.experienceYears == null ? "" : p.experienceYears)}"></label>
          <label class="field"><span>优先地区（逗号分隔）</span><input id="pfRegions" type="text" placeholder="例如：南昌、武汉" value="${esc((p.regions || []).join("、"))}"></label>
        </div>
        <label class="field field--full"><span>已取得证书或资格（逗号分隔）</span><input id="pfCertificates" type="text" placeholder="例如：英语六级、计算机二级、教师资格证" value="${esc(p.certificates || "")}"></label>
        <fieldset class="field-set"><legend>可接受的工作类型</legend>
          <label class="check"><input type="checkbox" id="pfJobFulltime" ${jobTypes.includes("fulltime") ? "checked" : ""}><span>全职</span></label>
          <label class="check"><input type="checkbox" id="pfJobParttime" ${jobTypes.includes("parttime") ? "checked" : ""}><span>兼职</span></label>
          <label class="check"><input type="checkbox" id="pfJobIntern" ${jobTypes.includes("intern") ? "checked" : ""}><span>实习</span></label>
        </fieldset>
        <fieldset class="field-set"><legend>其他条件</legend>
          <label class="check"><input type="checkbox" id="pfNight" ${p.acceptNightShift ? "checked" : ""}><span>可接受夜班</span></label>
          <label class="check"><input type="checkbox" id="pfGrassroots" ${p.acceptGrassroots === false ? "" : "checked"}><span>可接受基层岗位</span></label>
          <label class="check"><input type="checkbox" id="pfTeacher" ${p.acceptTeacher === false ? "" : "checked"}><span>可接受教师/教学岗位</span></label>
          <label class="check"><input type="checkbox" id="pfTravel" ${p.acceptTravel === false ? "" : "checked"}><span>可接受出差</span></label>
        </fieldset>
        <p class="profile-error" id="profileError" hidden></p>
        <div class="profile-actions">
          <button class="button button--primary" type="submit">保存并筛选岗位</button>
          <button class="button button--soft" type="button" id="profileClearBtn">清空本机资料</button>
        </div>
        <p class="profile-foot">筛选结果只是辅助初筛，最终以官方公告和岗位表为准；网页不会替你判断“一定能报”。</p>
      </form>`;
  }

  function readProfileForm() {
    const value = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
    const checked = (id) => { const el = document.getElementById(id); return !!(el && el.checked); };
    const experience = value("pfExperience");
    const regions = value("pfRegions").split(/[、,，;；\s]+/).filter(Boolean);
    const jobTypes = [checked("pfJobFulltime") && "fulltime", checked("pfJobParttime") && "parttime", checked("pfJobIntern") && "intern"].filter(Boolean);
    return {
      gender: value("pfGender"), party: value("pfParty"),
      age: value("pfAge") ? Number(value("pfAge")) : null,
      degree: value("pfDegree"), gradDate: value("pfGradDate"), internDate: value("pfInternDate"),
      bachelor: value("pfBachelor"), master: value("pfMaster"),
      experienceYears: experience === "" ? null : Number(experience),
      certificates: value("pfCertificates"),
      acceptNightShift: checked("pfNight"), acceptGrassroots: checked("pfGrassroots"), acceptTeacher: checked("pfTeacher"), acceptTravel: checked("pfTravel"),
      regions, jobTypes, updatedAt: new Date().toISOString()
    };
  }

  function saveProfileFromForm() {
    const profile = readProfileForm();
    const error = $("#profileError");
    if (!profile.degree || !profile.gradDate) {
      if (error) { error.hidden = false; error.textContent = "请至少填写“学历状态”和“预计/实际毕业年月”，这两个字段决定能否匹配应届与学历要求。"; }
      return;
    }
    if (error) error.hidden = true;
    state.profile = profile;
    writeStorage(STORAGE.profile, profile);
    closeOverlay("profile");
    renderPage();
    showToast("条件已保存到当前浏览器，不会上传");
  }

  function clearProfile() {
    state.profile = null;
    removeStorage(STORAGE.profile);
    closeOverlay("profile");
    renderPage();
    showToast("已清空本机保存的条件");
  }

  function openProfile() { renderProfile(); openOverlay("profile", ".modal__close"); }

  /* ---------------- 页面级更新 ---------------- */

  function updateChrome() {
    const latest = availableDates[availableDates.length - 1];
    const updated = DATA.meta && DATA.meta.updatedAt ? formatStamp(DATA.meta.updatedAt) : "等待首次更新";
    const day = dayMap.get(state.selectedDate);
    const fullCount = day ? day.articles.filter((item) => item.fullTextStatus === "full").length : 0;
    const examCount = day ? day.articles.filter((item) => Array.isArray(item.examTags) && item.examTags.length).length : 0;
    const note = $("#updateNote");
    if (note) {
      note.innerHTML = day
        ? `本期收录 <strong>${day.articles.length}</strong> 条 · 全文 <strong>${fullCount}</strong> 条 · 真题关联 <strong>${examCount}</strong> 条 · 更新于 <strong>${esc(day.updatedAt ? formatStamp(day.updatedAt) : updated)}</strong> · 零 API 调用`
        : `该日期暂无收录 · 最近一期为 <strong>${latest ? dateLabel(latest) : "暂无"}</strong> · 每日 06:30 自动更新 · 零 API 调用`;
    }
    const count = $("#favoriteCount");
    if (count) count.textContent = state.favorites.size;
    const favBtn = $("#favoritesBtn");
    if (favBtn) favBtn.setAttribute("aria-pressed", String(state.favoritesOnly));
    const foot = $("#footerMeta");
    if (foot) foot.textContent = `内容来自公开权威来源，仅作学习辅助。最近更新：${updated}。`;
  }

  function renderPage() {
    renderPrimaryNav();
    renderHero();
    renderDateStrip();
    renderSecondaryNav();
    renderFeed();
    updateChrome();
    document.title = `${dateLabel(state.selectedDate)}时政简报｜时政研习室`;
  }

  function renderFeed() {
    const container = $("#newsSections");
    const empty = $("#emptyState");
    if (!container) return;
    empty.hidden = true;
    empty.innerHTML = "";
    const day = dayMap.get(state.selectedDate);
    if (state.primary === "news") renderNewsView(day, container);
    else if (state.primary === "academic") renderAcademicView(day, container);
    else if (state.primary === "jobs") renderJobsView(container);
    else renderCampusView(container);
  }

  /* ---------------- 事件 ---------------- */

  function updateSearchUi() {
    const clear = $("#clearSearchBtn");
    if (clear) clear.hidden = !state.search;
  }

  function bindEvents() {
    const topbar = $("#topbar");
    if (topbar) {
      const onScroll = () => topbar.classList.toggle("is-scrolled", window.scrollY > 8);
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
    }

    const strip = $("#dateStrip");
    if (strip) strip.addEventListener("click", (event) => {
      const chip = event.target.closest("[data-date]");
      if (chip) setSelectedDate(chip.dataset.date);
    });
    const prevBtn = $("#prevDateBtn");
    if (prevBtn) prevBtn.addEventListener("click", () => { const prev = nearestAvailable(state.selectedDate, -1); if (prev) setSelectedDate(prev); });
    const nextBtn = $("#nextDateBtn");
    if (nextBtn) nextBtn.addEventListener("click", () => { const next = nearestAvailable(state.selectedDate, 1); if (next) setSelectedDate(next); });
    const hero = $("#hero");
    if (hero) hero.addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-article]");
      if (button) openArticle(button.dataset.openArticle);
    });

    const openCalendar = () => { state.calendarMonth = state.selectedDate.slice(0, 7); renderCalendar(); openOverlay("calendar", ".modal__close"); };
    const calBtn = $("#openCalendarBtn");
    if (calBtn) calBtn.addEventListener("click", openCalendar);
    const calPrev = $("#calPrevBtn");
    if (calPrev) calPrev.addEventListener("click", () => {
      const index = availableMonths.indexOf(state.calendarMonth);
      if (index > 0) { state.calendarMonth = availableMonths[index - 1]; renderCalendar(); }
    });
    const calNext = $("#calNextBtn");
    if (calNext) calNext.addEventListener("click", () => {
      const index = availableMonths.indexOf(state.calendarMonth);
      if (index >= 0 && index < availableMonths.length - 1) { state.calendarMonth = availableMonths[index + 1]; renderCalendar(); }
    });
    const monthBtn = $("#monthBtn");
    if (monthBtn) monthBtn.addEventListener("click", openMonth);
    const sourcesBtn = $("#sourcesBtn");
    if (sourcesBtn) sourcesBtn.addEventListener("click", openSources);
    const profileBtn = $("#profileBtn");
    if (profileBtn) profileBtn.addEventListener("click", openProfile);

    const favBtn = $("#favoritesBtn");
    if (favBtn) favBtn.addEventListener("click", () => {
      state.favoritesOnly = !state.favoritesOnly;
      if (state.favoritesOnly && (state.primary === "jobs" || state.primary === "campus")) {
        state.primary = "news";
        state.secondary.news = "all";
        closePrimaryMenus();
        renderPage();
      } else {
        renderFeed();
        updateChrome();
      }
      showToast(state.favoritesOnly ? "正在只看收藏" : "已显示全部内容");
    });

    const searchInput = $("#searchInput");
    if (searchInput) searchInput.addEventListener("input", (event) => {
      state.search = event.target.value;
      updateSearchUi();
      renderFeed();
    });
    const clearSearch = $("#clearSearchBtn");
    if (clearSearch) clearSearch.addEventListener("click", () => {
      state.search = "";
      if (searchInput) searchInput.value = "";
      updateSearchUi();
      renderFeed();
      if (searchInput) searchInput.focus();
    });
    const copyDaily = $("#copyDailyBtn");
    if (copyDaily) copyDaily.addEventListener("click", () => {
      const day = dayMap.get(state.selectedDate);
      if (!day || !day.articles.length) { showToast("这一天暂无简报，先选择一个有内容的日期"); return; }
      copyText(dailyPrompt(day), "今日速览已复制，打开 ChatGPT 粘贴即可");
    });

    document.addEventListener("click", (event) => {
      const closeButton = event.target.closest("[data-close]");
      if (closeButton) { closeOverlay(closeButton.dataset.close); return; }

      const navPrimary = event.target.closest("[data-primary]");
      if (navPrimary) {
        const key = navPrimary.dataset.primary;
        const item = navPrimary.closest(".primary-nav__item");
        if (state.primary === key && item) {
          const open = item.classList.toggle("is-open");
          navPrimary.setAttribute("aria-expanded", String(open));
        } else {
          setPrimary(key);
        }
        return;
      }
      const navSub = event.target.closest("[data-goto-primary]");
      if (navSub) {
        setPrimary(navSub.dataset.gotoPrimary, navSub.dataset.gotoSecondary);
        if (window.innerWidth <= 920) {
          const workspace = $(".workspace");
          if (workspace) workspace.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        return;
      }
      if (!event.target.closest(".primary-nav__item")) closePrimaryMenus();

      const secondaryBtn = event.target.closest("[data-secondary]");
      if (secondaryBtn) {
        state.secondary[state.primary] = secondaryBtn.dataset.secondary;
        renderSecondaryNav();
        renderFeed();
        updateChrome();
        return;
      }

      const calendarDay = event.target.closest("[data-calendar-date]");
      if (calendarDay && !calendarDay.disabled) { setSelectedDate(calendarDay.dataset.calendarDate); return; }
      const jumpDate = event.target.closest("[data-jump-date]");
      if (jumpDate) { setSelectedDate(jumpDate.dataset.jumpDate, { scrollToFeed: true }); return; }
      const openButton = event.target.closest("[data-open-article]");
      if (openButton) { openArticle(openButton.dataset.openArticle); return; }

      const actionButton = event.target.closest("[data-action]");
      if (actionButton) {
        const id = actionButton.dataset.id;
        const action = actionButton.dataset.action;
        if (action === "favorite") toggleFavorite(id);
        else if (action === "open") openArticle(id);
        else if (action === "toggle-fulltext") toggleFullText(actionButton);
        else if (action === "copy-chat") {
          const article = articleMap.get(id);
          if (article) copyText(chatPrompt(article), "解读指令已复制，打开 ChatGPT 粘贴即可");
        } else if (action === "copy-recite") {
          const card = EXTRAS.reciteCards.find((entry) => entry.id === id);
          if (card) copyText(recitePrompt(card), "背诵卡已复制，打开 ChatGPT 粘贴即可");
        } else if (action === "copy-job") {
          const job = EXTRAS.jobs.find((entry) => entry.id === id);
          if (job && state.profile) {
            const ev = evaluateJob(job, state.profile, todayISO());
            copyText(jobPrompt(job, ev), "岗位核验指令已复制，打开 ChatGPT 粘贴即可");
          }
        } else if (action === "open-profile") openProfile();
        return;
      }

      if (event.target.closest("#copyMonthBtn")) {
        const monthKey = state.selectedDate.slice(0, 7);
        copyText(monthPrompt(monthKey, getMonthSummary(monthKey)), "月度材料已复制，打开 ChatGPT 粘贴即可");
        return;
      }
      if (event.target.closest("#resetFiltersBtn")) {
        state.search = "";
        state.favoritesOnly = false;
        state.secondary[state.primary] = PRIMARY_MAP[state.primary].subs[0].key;
        if (searchInput) searchInput.value = "";
        updateSearchUi();
        renderPage();
        return;
      }
      if (event.target.closest("#profileClearBtn")) { clearProfile(); return; }
    });

    document.addEventListener("submit", (event) => {
      if (event.target && event.target.id === "profileForm") { event.preventDefault(); saveProfileFromForm(); }
    });

    document.addEventListener("input", (event) => {
      const field = event.target.closest("#sheetNote");
      if (!field) return;
      const id = field.dataset.noteId;
      const status = $("#noteStatus");
      if (status) status.textContent = "正在保存…";
      clearTimeout(state.savedTimer);
      state.savedTimer = setTimeout(() => {
        if (field.value.trim()) state.notes[id] = field.value;
        else delete state.notes[id];
        writeStorage(STORAGE.notes, state.notes);
        if (status) status.textContent = field.value.trim() ? "已自动保存在当前浏览器" : "笔记已清空";
      }, 280);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const order = ["sources", "profile", "article", "calendar", "month"];
      const openName = order.find((name) => {
        const overlay = document.getElementById(OVERLAYS[name]);
        return overlay && !overlay.hidden;
      });
      if (openName) closeOverlay(openName);
    });
  }

  function init() {
    initSelection();
    state.calendarMonth = state.selectedDate.slice(0, 7);
    renderPage();
    bindEvents();
  }

  init();
})();
