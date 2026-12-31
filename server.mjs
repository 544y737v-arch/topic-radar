import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const PUBLIC_DIR = path.join(__dirname, "public");
const SOURCES_FILE = path.join(DATA_DIR, "sources.json");
const ITEMS_FILE = path.join(DATA_DIR, "items.json");
const META_FILE = path.join(DATA_DIR, "meta.json");
const ENV_FILE = path.join(__dirname, ".env");
const PORT = Number(process.env.PORT || 3888);

// Load local .env if present (without overriding existing env vars)
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  }
}

fs.mkdirSync(DATA_DIR, { recursive: true });

// Curated high-signal sources ONLY: AI, Biology, Medicine, Frontier Tech (zero noisy games/politics!)
const DEFAULT_SOURCES = [
  { id: "arxiv-ai", name: "arXiv AI 前沿论文", category: "ai", type: "rss", url: "https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=18", enabled: true },
  { id: "mit-ai", name: "MIT Technology Review", category: "ai", type: "rss", url: "https://www.technologyreview.com/feed/", enabled: true },
  { id: "tc-ai", name: "TechCrunch AI", category: "ai", type: "rss", url: "https://techcrunch.com/category/artificial-intelligence/feed/", enabled: true },
  { id: "nature", name: "Nature 自然期刊", category: "bio", type: "rss", url: "https://www.nature.com/nature.rss", enabled: true },
  { id: "quanta", name: "Quanta 量子杂志", category: "bio", type: "rss", url: "https://api.quantamagazine.org/feed/", enabled: true },
  { id: "sd-bio", name: "ScienceDaily 生物与基因", category: "bio", type: "rss", url: "https://www.sciencedaily.com/rss/plants_animals/genetics.xml", enabled: true },
  { id: "statnews", name: "STAT News 顶级医药", category: "med", type: "rss", url: "https://www.statnews.com/feed/", enabled: true },
  { id: "sd-med", name: "ScienceDaily 医学突破", category: "med", type: "rss", url: "https://www.sciencedaily.com/rss/health_medicine.xml", enabled: true },
  { id: "mit-health", name: "MIT 生命科学与健康", category: "med", type: "rss", url: "https://news.mit.edu/topic/mithealth-rss.xml", enabled: true },
  { id: "ieee", name: "IEEE Spectrum 硬核工程", category: "frontier", type: "rss", url: "https://spectrum.ieee.org/feeds/feed.rss", enabled: true },
  { id: "ars-sci", name: "Ars Technica 科学前沿", category: "frontier", type: "rss", url: "https://feeds.arstechnica.com/arstechnica/science", enabled: true },
  { id: "sd-tech", name: "ScienceDaily 前沿科技", category: "frontier", type: "rss", url: "https://www.sciencedaily.com/rss/top/technology.xml", enabled: true },
];

function readJson(file, fallback) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  return fallback;
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

if (!fs.existsSync(SOURCES_FILE)) writeJson(SOURCES_FILE, DEFAULT_SOURCES);
if (!fs.existsSync(ITEMS_FILE)) writeJson(ITEMS_FILE, []);
if (!fs.existsSync(META_FILE)) writeJson(META_FILE, { lastFetchAt: null, isFetching: false, sourceStatus: {} });

function decodeEntities(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#8217;|&#x2019;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&#8212;/g, " - ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssOrAtom(xml, source) {
  const items = [];
  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const blockRe = isAtom ? /<entry[\s>]([\s\S]*?)<\/entry>/gi : /<item[\s>]([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = blockRe.exec(xml)) !== null && items.length < 18) {
    const block = m[1];
    const getTag = (tag) => {
      const r = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
      const mm = block.match(r);
      return mm ? decodeEntities(mm[1]) : "";
    };
    const title = getTag("title");
    let link = getTag("link");
    if (!link) {
      const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch) link = hrefMatch[1];
    }
    const rawSummary = getTag("description") || getTag("summary") || getTag("content:encoded") || getTag("content");
    const summary = rawSummary.replace(/^The post .*? appeared first on .*$/i, "").trim().slice(0, 320);

    // Filter out empty-summary noise or tiny blurbs (< 28 chars) so EVERY item has a real brief!
    if (!title || !link || summary.length < 28) continue;

    const pubRaw = getTag("pubDate") || getTag("updated") || getTag("published") || getTag("dc:date");
    const ts = pubRaw ? Date.parse(pubRaw) : Date.now();
    const validTs = Number.isFinite(ts) ? ts : Date.now();
    const publishedAt = new Date(validTs).toISOString();
    const bjDateKey = new Date(validTs + 8 * 3600 * 1000).toISOString().slice(0, 10);

    items.push({
      id: crypto.createHash("sha256").update(link).digest("base64url").slice(0, 16),
      title,
      url: link,
      summary,
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
      publishedAt,
      dateKey: bjDateKey,
    });
  }
  return items;
}

function fetchTextWithCurl(url, ms = 15000) {
  return new Promise((resolve, reject) => {
    const args = [
      "-sSL",
      "--compressed",
      "--max-time", String(Math.ceil(ms / 1000)),
      "-A", "TopicRadarFrontierBrief/2.0 (contact: local@research.tool)",
      url,
    ];
    execFile("curl", args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error(err.message || "curl failed"));
      if (!stdout || !stdout.trim()) return reject(new Error("empty response"));
      resolve(stdout);
    });
  });
}

function postJsonWithCurl(url, payload, headers = {}, ms = 90000) {
  return new Promise((resolve, reject) => {
    const args = [
      "-sS",
      "--max-time", String(Math.ceil(ms / 1000)),
      "-X", "POST",
      "-H", "Content-Type: application/json",
    ];
    for (const [k, v] of Object.entries(headers)) {
      args.push("-H", `${k}: ${v}`);
    }
    args.push("--data-binary", "@-", url);

    const child = execFile("curl", args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message || "curl post failed"));
      if (!stdout || !stdout.trim()) return reject(new Error("empty api response"));
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(new Error(`invalid json response: ${stdout.slice(0, 200)}`));
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

const EDITORIAL_SYSTEM_PROMPT = `你是顶级中文科技、AI、生命科学与硬核商业深度自媒体主编。你的任务是审阅海外前沿资讯和论文，过滤水文，并把真正有价值的内容改写成让中文观众一眼看懂、想点开看的选题卡片。

【筛选标准】
- 必须过滤（keep: false）：播客预告、纯政治口水战、年度盘点/合集水文、公司常规人事/融资小新闻、无实质数据或技术突破的泛泛评论、普通养生常识。
- 必须保留（keep: true）：AI 大模型/算力/大厂真实内幕、基因编辑/衰老/脑科学突破、抗癌/新药/临床重大发现、核聚变/量子/芯片/机器人等硬核工程进展。

【文风铁律（极其重要）】
1. titleZh（14–26字）：彻底说人话！必须先理解原文在讲什么，再用中文自媒体爆款口吻提炼核心冲突、反常识结论或具体突破。严禁学术腔、严禁直译英文长句、严禁堆砌晦涩英文缩写。
   - 反面教材（禁止）：《通过功能对齐连接感知和分析动力学》《新型双特异性抗体在三期临床中展示出显著无进展生存期改善》
   - 正面示范（学习）：《Meta AI 掌门人私下泼冷水：公司对外吹的 AI 故事全是画大饼》《不用切肿瘤也能杀癌细胞？新型双抗药物三期临床数据出炉》《算力逼疯美国电网：为什么硅谷巨头开始疯狂抢购燃气轮机？》
2. summaryZh（55–100字，严格两句话）：第一句用通俗大白话讲清“到底发生了什么/发现了什么具体突破或数据”；第二句讲清“这事为什么重要、对普通人或行业意味着什么”。
3. rating（1–5整数）：5=可直接做一期深度爆款的重磅选题，4=优质备选选题，3=值得跟踪的行业信号；被过滤（keep: false）的统一给 1。

【输出格式】
严格输出合法 JSON 对象，格式为：
{"items":[{"id":"原样返回id","keep":true,"titleZh":"...","summaryZh":"...","rating":4}]}`;

async function curateBatchWithDeepSeek(batch) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return [];
  const baseUrl = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";

  const compactInput = batch.map((it) => ({
    id: it.id,
    source: it.sourceName,
    category: it.category,
    title: it.title,
    summary: it.summary,
  }));

  const resp = await postJsonWithCurl(
    `${baseUrl}/chat/completions`,
    {
      model,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: EDITORIAL_SYSTEM_PROMPT },
        {
          role: "user",
          content: `请审阅以下 ${compactInput.length} 条最新海外前沿条目，按要求筛选并改写为大白话中文选题卡片，严格返回 JSON：\n${JSON.stringify(compactInput)}`,
        },
      ],
    },
    { Authorization: `Bearer ${apiKey}` },
    120000
  );

  if (resp.error) {
    throw new Error(`DeepSeek API error: ${resp.error.message || JSON.stringify(resp.error)}`);
  }
  const content = resp.choices?.[0]?.message?.content || "";
  const cleaned = content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed.items) ? parsed.items : [];
}

async function translateMissingItems(items) {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.log("[TopicRadar] No DEEPSEEK_API_KEY found; skipping automatic AI curation.");
    return 0;
  }
  const pending = items.filter((it) => !it.aiCurated).slice(0, 60);
  if (!pending.length) return 0;

  let curatedCount = 0;
  const BATCH_SIZE = 15;
  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE);
    try {
      const results = await curateBatchWithDeepSeek(batch);
      const map = new Map(results.map((r) => [r.id, r]));
      for (const it of batch) {
        const u = map.get(it.id);
        if (!u) continue;
        it.aiCurated = true;
        it.curatedBy = process.env.DEEPSEEK_MODEL || "deepseek-flash";
        it.keep = Boolean(u.keep);
        if (it.keep) {
          if (u.titleZh) it.titleZh = String(u.titleZh).trim();
          if (u.summaryZh) it.summaryZh = String(u.summaryZh).trim();
          it.rating = Math.min(5, Math.max(1, Number(u.rating) || 3));
        } else {
          it.rating = 1;
        }
        curatedCount++;
      }
      console.log(`[TopicRadar] DeepSeek (${process.env.DEEPSEEK_MODEL || "deepseek-flash"}) curated batch ${i / BATCH_SIZE + 1}: ${results.length} items.`);
    } catch (err) {
      console.error(`[TopicRadar] DeepSeek curation error on batch ${i / BATCH_SIZE + 1}:`, err.message);
    }
  }
  return curatedCount;
}

let isFetching = false;

async function runFetchAll() {
  if (isFetching) return { skipped: true };
  isFetching = true;
  const sources = readJson(SOURCES_FILE, DEFAULT_SOURCES).filter((s) => s.enabled);
  const existing = readJson(ITEMS_FILE, []);
  const byUrl = new Map(existing.map((it) => [it.url, it]));
  const status = {};
  let added = 0;

  await Promise.allSettled(
    sources.map(async (src) => {
      try {
        const xml = await fetchTextWithCurl(src.url);
        const fetched = parseRssOrAtom(xml, src);
        status[src.id] = { ok: true, count: fetched.length, name: src.name };
        for (const item of fetched) {
          if (!byUrl.has(item.url)) {
            byUrl.set(item.url, { ...item, saved: false, fetchedAt: new Date().toISOString() });
            added++;
          }
        }
      } catch (err) {
        status[src.id] = { ok: false, error: err.message, name: src.name };
      }
    })
  );

  const all = Array.from(byUrl.values()).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const pruned = all.filter((it, idx) => it.saved || idx < 800);
  await translateMissingItems(pruned);
  writeJson(ITEMS_FILE, pruned);
  const meta = { lastFetchAt: new Date().toISOString(), isFetching: false, added, total: pruned.length, sourceStatus: status };
  writeJson(META_FILE, meta);
  isFetching = false;
  console.log(`[TopicRadar] Fetched ${sources.length} frontier sources: +${added} new, ${pruned.length} total.`);
  return meta;
}

function scheduleDailyFetch() {
  setInterval(() => {
    const now = new Date();
    const meta = readJson(META_FILE, {});
    const todayKey = now.toISOString().slice(0, 10);
    const lastDay = (meta.lastFetchAt || "").slice(0, 10);
    if (now.getHours() >= 8 && now.getMinutes() >= 30 && lastDay !== todayKey && !isFetching) {
      runFetchAll().catch(() => {});
    }
  }, 60 * 1000 * 10);
}
if (!process.argv.includes("--fetch-once")) {
  scheduleDailyFetch();
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function sendJson(res, obj, code = 200) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch { resolve({}); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const p = u.pathname;

  if (p === "/api/state" && req.method === "GET") {
    return sendJson(res, {
      items: readJson(ITEMS_FILE, []),
      sources: readJson(SOURCES_FILE, DEFAULT_SOURCES),
      meta: { ...readJson(META_FILE, {}), isFetching },
    });
  }

  if (p === "/api/fetch" && req.method === "POST") {
    const meta = await runFetchAll();
    return sendJson(res, meta);
  }

  if (p === "/api/bookmark" && req.method === "POST") {
    const { id, saved } = await readBody(req);
    const items = readJson(ITEMS_FILE, []);
    const target = items.find((i) => i.id === id);
    if (!target) return sendJson(res, { error: "Not found" }, 404);
    target.saved = Boolean(saved);
    writeJson(ITEMS_FILE, items);
    return sendJson(res, { ok: true, item: target });
  }

  if (p === "/api/sources" && req.method === "POST") {
    const { name, url, category } = await readBody(req);
    if (!name || !url) return sendJson(res, { error: "Missing name or url" }, 400);
    const sources = readJson(SOURCES_FILE, DEFAULT_SOURCES);
    const id = "custom_" + Date.now().toString(36);
    sources.push({ id, name: name.trim(), url: url.trim(), category: category || "frontier", type: "rss", enabled: true });
    writeJson(SOURCES_FILE, sources);
    return sendJson(res, { ok: true, sources });
  }

  if (p === "/api/sources/toggle" && req.method === "POST") {
    const { id, enabled } = await readBody(req);
    const sources = readJson(SOURCES_FILE, DEFAULT_SOURCES);
    const s = sources.find((x) => x.id === id);
    if (s) s.enabled = Boolean(enabled);
    writeJson(SOURCES_FILE, sources);
    return sendJson(res, { ok: true, sources });
  }

  if (p === "/api/sources/delete" && req.method === "POST") {
    const { id } = await readBody(req);
    const sources = readJson(SOURCES_FILE, DEFAULT_SOURCES).filter((x) => x.id !== id);
    writeJson(SOURCES_FILE, sources);
    return sendJson(res, { ok: true, sources });
  }

  const filePath = path.join(PUBLIC_DIR, p === "/" ? "index.html" : p);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});

if (process.argv.includes("--fetch-once")) {
  runFetchAll()
    .then((meta) => {
      console.log(JSON.stringify({ ok: true, added: meta.added, total: meta.total }));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
} else {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`[TopicRadar] Frontier Science & Tech Radar running at http://127.0.0.1:${PORT}`);
    if (process.argv.includes("--fetch-now")) {
      runFetchAll().catch(() => {});
    }
  });
}
