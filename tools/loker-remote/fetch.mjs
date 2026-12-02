// Kumpulkan loker REMOTE yang bisa dilamar dari Indonesia, dari API/RSS resmi (bukan scraping HTML).
//
// Jalankan (Node 18+):
//   node tools/loker-remote/fetch.mjs                       → semua cakupan
//   node tools/loker-remote/fetch.mjs --scope=indonesia,asia → hanya yang khusus Indonesia / Asia
//   node tools/loker-remote/fetch.mjs --q=design,marketing   → hanya yang cocok kata kunci
//   node tools/loker-remote/fetch.mjs --days=14              → maksimal umur lowongan
//
// Hasil di tools/loker-remote/out/:
//   jobs.json      data rapi (dipakai ulang / diimpor ke tempat lain)
//   jobs.csv       buka di Excel / Google Sheets untuk dikurasi
//   lynk-input.txt Nama + Deskripsi siap salin ke produk lynk.id (format dibaca tema Papan Loker)
//   snapshot.json  pratinjau tema Papan Loker (salin ke templates/papan-loker/ untuk dicoba lokal)
//
// Aturan sumber: SELALU tampilkan nama sumber & arahkan tombol "Lamar" ke URL asli.
// Jangan ambil terlalu sering — 1–4x sehari sudah cukup (Remotive meminta maks. 4x/hari).

import { mkdir, readFile, writeFile } from "node:fs/promises";

const HERE = new URL("./", import.meta.url);
const OUT = new URL("out/", HERE);
const cfg = JSON.parse(await readFile(new URL("config.json", HERE), "utf8"));

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([\w-]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] ?? "true"] : [a, "true"];
}));
const SCOPES = new Set((args.scope || "indonesia,asia,worldwide").split(",").map((s) => s.trim()));
const QUERY = (args.q || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const MAX_AGE = +(args.days || cfg.maxAgeDays || 30);
const UA = "Mozilla/5.0 (compatible; loker-remote/1.0)";

/* ---------------- Utilitas ---------------- */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•" };
const decode = (s) => String(s ?? "")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const fixMojibake = (s) => /Ã|â€|Â/.test(s) ? (() => { try { const t = Buffer.from(s, "latin1").toString("utf8"); return t.includes("�") ? s : t; } catch { return s; } })() : s;
function htmlToText(html) {
  let s = decode(html); // beberapa sumber meng-escape HTML dua kali
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|ul|ol|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = fixMojibake(decode(s));
  return s.replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);
const tidy = (s) => fixMojibake(decode(String(s ?? ""))).replace(/\s+/g, " ").trim();
const toISO = (v) => {
  if (v == null || v === "") return "";
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return isNaN(d) ? "" : d.toISOString();
};
async function get(url, as = "json") {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: as === "json" ? "application/json" : "*/*" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return as === "json" ? r.json() : r.text();
}

/* ---------- Bisa dilamar dari Indonesia? → "indonesia" | "asia" | "worldwide" | "" ---------- */
const RE_ID = /indonesia|jakarta|bandung|surabaya|yogya|jogja|bali|medan|semarang|\bwib\b/i;
const RE_ASIA = /\bapac\b|asia|\bsea\b|south[- ]?east|pacific|utc ?\+ ?[5-9]|gmt ?\+ ?[5-9]/i;
const RE_WORLD = /worldwide|anywhere|global|world|remote$|^remote\b(?!\s*[-–(,:]?\s*(us|usa|uk|eu|europe|canada|americas|latam|north america|united))/i;
function scopeOf(loc) {
  const t = tidy(Array.isArray(loc) ? loc.join(", ") : loc);
  if (!t) return "";
  if (RE_ID.test(t)) return "indonesia";
  if (RE_ASIA.test(t)) return "asia";
  if (RE_WORLD.test(t)) return "worldwide";
  return "";
}
const SCOPE_LABEL = { indonesia: "Indonesia", asia: "Asia", worldwide: "Worldwide" };

const TYPE_MAP = [
  [/intern|magang/i, "Magang"], [/part/i, "Part-time"], [/contract|kontrak|contractor/i, "Kontrak"],
  [/freelance/i, "Freelance"], [/full/i, "Full-time"]
];
const typeOf = (s) => { const t = tidy(Array.isArray(s) ? s.join(" ") : s); for (const [re, v] of TYPE_MAP) if (re.test(t)) return v; return ""; };
const money = (n) => n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n);
function salaryText(min, max, cur = "USD", period = "") {
  min = +min || 0; max = +max || 0;
  if (!min && !max) return "";
  const sym = { USD: "$", EUR: "€", GBP: "£", IDR: "Rp" }[cur] ?? `${cur} `;
  const per = { annual: "/tahun", year: "/tahun", yearly: "/tahun", month: "/bulan", monthly: "/bulan", hour: "/jam", hourly: "/jam" }[String(period).toLowerCase()] ?? "";
  const r = min && max && min !== max ? `${sym}${money(min)}–${sym}${money(max)}` : `${sym}${money(max || min)}`;
  return r + per;
}

/* ---------------- Sumber ---------------- */
const SOURCES = {
  async remotive() {
    const d = await get("https://remotive.com/api/remote-jobs");
    return d.jobs.map((j) => ({
      id: j.id, source: "Remotive", title: j.title, company: j.company_name, logo: j.company_logo,
      location: j.candidate_required_location, type: typeOf(j.job_type), category: j.category, tags: j.tags,
      salary: tidy(j.salary), posted: toISO(j.publication_date), url: j.url, html: j.description
    }));
  },

  async remoteok() {
    const d = await get("https://remoteok.com/api");
    return d.filter((j) => j.id).map((j) => ({
      id: j.id, source: "Remote OK", title: j.position, company: j.company, logo: j.company_logo || j.logo,
      location: j.location || "", type: "", category: (j.tags || [])[0] || "", tags: j.tags,
      salary: salaryText(j.salary_min, j.salary_max, "USD", "annual"), posted: toISO(j.date), url: j.url, html: j.description
    }));
  },

  async weworkremotely() {
    const xml = await get("https://weworkremotely.com/remote-jobs.rss", "text");
    const tag = (s, t) => { const m = s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim() : ""; };
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
      const full = tidy(tag(it, "title"));
      const i = full.indexOf(": ");
      const link = tag(it, "link") || tag(it, "guid");
      return {
        id: link.split("/").pop(), source: "We Work Remotely",
        title: i > 0 ? full.slice(i + 2) : full, company: i > 0 ? full.slice(0, i) : "",
        logo: (it.match(/<media:content[^>]+url="([^"]+)"/) || [])[1] || "",
        location: [tag(it, "region"), tag(it, "country")].filter(Boolean).join(", "),
        type: typeOf(tag(it, "type")), category: tidy(tag(it, "category")), tags: [],
        salary: "", posted: toISO(tag(it, "pubDate")), url: link, html: tag(it, "description")
      };
    });
  },

  async jobicy() {
    const out = [];
    for (const geo of ["apac", ""]) { // APAC dulu, lalu umum (disaring "Anywhere")
      const d = await get(`https://jobicy.com/api/v2/remote-jobs?count=100${geo ? `&geo=${geo}` : ""}`);
      for (const j of d.jobs || []) out.push({
        id: j.id, source: "Jobicy", title: j.jobTitle, company: j.companyName, logo: j.companyLogo,
        location: j.jobGeo, type: typeOf(j.jobType), category: (j.jobIndustry || [])[0] || "", tags: j.jobIndustry || [],
        salary: salaryText(j.salaryMin ?? j.annualSalaryMin, j.salaryMax ?? j.annualSalaryMax, j.salaryCurrency || "USD", j.salaryPeriod || (j.annualSalaryMin ? "annual" : "")),
        posted: toISO(j.pubDate), deadline: toISO(j.expiryDate), url: j.url, html: j.jobDescription || j.jobExcerpt
      });
    }
    return out;
  },

  async himalayas() {
    const out = [];
    for (let page = 1; page <= (cfg.himalayasPages || 5); page++) {
      const d = await get(`https://himalayas.app/jobs/api/search?country=Indonesia&page=${page}`);
      for (const j of d.jobs || []) {
        const lr = j.locationRestrictions || [];
        // [] = bebas negara; daftar pendek yang memuat Indonesia = memang menyasar Indonesia/Asia
        const location = !lr.length ? "Worldwide" : lr.includes("Indonesia") ? (lr.length <= 12 ? lr.join(", ") : "Worldwide") : lr.join(", ");
        out.push({
          id: j.guid, source: "Himalayas", title: j.title, company: j.companyName, logo: j.companyLogo,
          location, type: typeOf(j.employmentType), category: (j.parentCategories || [])[0] || "", tags: j.categories || [],
          salary: salaryText(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
          posted: toISO(j.pubDate), deadline: toISO(j.expiryDate), url: j.applicationLink || j.guid, html: j.description || j.excerpt
        });
      }
      if (!d.jobs?.length) break;
    }
    return out;
  },

  // Halaman karier perusahaan (Greenhouse/Lever/Ashby) — isi daftar slug di config.json → "ats".
  // Hanya diambil yang jelas remote.
  async ats() {
    const out = [], remote = /remote|wfh|work from home|anywhere/i;
    for (const slug of cfg.ats?.greenhouse || []) {
      const d = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
      for (const j of d.jobs || []) {
        const loc = j.location?.name || "";
        if (!remote.test(`${j.title} ${loc}`)) continue;
        out.push({ id: j.id, source: `Karier ${slug}`, title: j.title, company: slug, logo: "", location: loc, type: "", category: "", tags: [],
          salary: "", posted: toISO(j.updated_at), url: j.absolute_url, html: j.content });
      }
    }
    for (const slug of cfg.ats?.lever || []) {
      const d = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
      for (const j of d || []) {
        const loc = j.categories?.location || "";
        if (j.workplaceType !== "remote" && !remote.test(`${j.text} ${loc}`)) continue;
        out.push({ id: j.id, source: `Karier ${slug}`, title: j.text, company: slug, logo: "", location: loc || "Remote", type: typeOf(j.categories?.commitment),
          category: j.categories?.team || "", tags: [], salary: "", posted: toISO(j.createdAt), url: j.hostedUrl, html: j.description });
      }
    }
    for (const slug of cfg.ats?.ashby || []) {
      const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
      for (const j of d.jobs || []) {
        if (!j.isRemote && !remote.test(`${j.title} ${j.location}`)) continue;
        out.push({ id: j.id, source: `Karier ${slug}`, title: j.title, company: slug, logo: "", location: j.location || "Remote", type: typeOf(j.employmentType),
          category: j.department || "", tags: [], salary: "", posted: toISO(j.publishedAt), url: j.jobUrl, html: j.descriptionHtml });
      }
    }
    return out;
  }
};

/* ---------------- Jalankan ---------------- */
const names = Object.keys(SOURCES).filter((n) => cfg.sources?.[n] !== false);
const results = await Promise.allSettled(names.map((n) => SOURCES[n]()));

const raw = [];
results.forEach((r, i) => {
  if (r.status === "fulfilled") { console.log(`✓ ${names[i].padEnd(15)} ${r.value.length} lowongan`); raw.push(...r.value.slice(0, cfg.maxPerSource || 300)); }
  else console.warn(`✗ ${names[i].padEnd(15)} gagal: ${r.reason?.message || r.reason}`);
});

const reIn = (cfg.include || []).map((s) => new RegExp(s, "i"));
const reEx = (cfg.exclude || []).map((s) => new RegExp(s, "i"));
const cutoff = Date.now() - MAX_AGE * 864e5;
const seen = new Set();
const stats = { lokasi: 0, umur: 0, filter: 0, duplikat: 0 };

const jobs = [];
for (const r of raw) {
  const title = tidy(r.title), company = tidy(r.company);
  if (!title || !r.url) continue;
  let scope = scopeOf(r.location);
  if (!scope && !tidy(r.location)) { // lokasi kosong → cari petunjuk di deskripsi
    const head = htmlToText(r.html).slice(0, 1500);
    scope = /\b(work from )?anywhere\b|worldwide|any country|fully remote,? global/i.test(head) ? "worldwide" : "";
  }
  if (!scope || !SCOPES.has(scope)) { stats.lokasi++; continue; }
  if (r.posted && Date.parse(r.posted) < cutoff) { stats.umur++; continue; }
  if (r.deadline && Date.parse(r.deadline) < Date.now()) { stats.umur++; continue; }
  const text = htmlToText(r.html);
  const hay = `${title} ${company} ${r.category} ${(r.tags || []).join(" ")}`;
  if (reEx.some((re) => re.test(hay)) || (reIn.length && !reIn.some((re) => re.test(hay))) ||
      (QUERY.length && !QUERY.some((q) => `${hay} ${text}`.toLowerCase().includes(q)))) { stats.filter++; continue; }
  const key = `${title}|${company}`.toLowerCase().replace(/[^a-z0-9|]/g, "");
  if (seen.has(key)) { stats.duplikat++; continue; }
  seen.add(key);
  jobs.push({
    id: `${r.source.toLowerCase().replace(/[^a-z0-9]+/g, "")}-${String(r.id).replace(/[^\w-]/g, "").slice(-40)}`,
    source: r.source, title, company, logo: r.logo || "",
    location: tidy(Array.isArray(r.location) ? r.location.join(", ") : r.location) || "Worldwide",
    scope, type: r.type || "", category: tidy(r.category), tags: (r.tags || []).map(tidy).filter(Boolean).slice(0, 8),
    salary: r.salary || "", posted: r.posted || "", deadline: r.deadline || "",
    url: r.url, excerpt: clip(text, 700)
  });
}

const ORDER = { indonesia: 0, asia: 1, worldwide: 2 };
jobs.sort((a, b) => ORDER[a.scope] - ORDER[b.scope] || (b.posted || "").localeCompare(a.posted || ""));

/* ---------------- Tulis hasil ---------------- */
await mkdir(OUT, { recursive: true });
const now = new Date().toISOString();
await writeFile(new URL("jobs.json", OUT), JSON.stringify({ updated_at: now, count: jobs.length, jobs }, null, 2) + "\n");

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const COLS = ["scope", "title", "company", "location", "type", "salary", "category", "posted", "deadline", "source", "url"];
await writeFile(new URL("jobs.csv", OUT), "﻿" + [COLS.join(","), ...jobs.map((j) => COLS.map((c) => csvCell(j[c])).join(","))].join("\r\n") + "\r\n");

// Format yang dibaca tema Papan Loker: nama "Posisi — Perusahaan — Lokasi" + baris "Kunci: nilai".
const safe = (s) => s.replace(/\s+[—–|·@-]\s+/g, ", "); // pemisah di judul akan memecah nama
const day = (iso) => (iso ? iso.slice(0, 10) : "");
function lynkProduct(j) {
  const loc = `Remote (${SCOPE_LABEL[j.scope]})`;
  const lines = [
    `Perusahaan: ${j.company || "-"}`,
    `Lokasi: ${loc}${j.scope !== "worldwide" && !/^(indonesia|asia|asia only)$/i.test(j.location) ? ` (${j.location})` : ""}`,
    "Sistem kerja: Remote",
    j.type ? `Tipe: ${j.type}` : null,
    j.salary ? `Gaji: ${j.salary}` : null,
    j.category ? `Kategori: ${j.category}` : null,
    j.posted ? `Dibuka: ${day(j.posted)}` : null,
    j.deadline ? `Batas: ${day(j.deadline)}` : null,
    "",
    j.excerpt,
    "",
    `Sumber: ${j.source} — lamar di ${j.url}`
  ].filter((l) => l !== null);
  return { name: [safe(j.title), safe(j.company), loc].filter(Boolean).join(" — "), description: lines.join("\n") };
}

await writeFile(new URL("lynk-input.txt", OUT), jobs.map((j, i) => {
  const p = lynkProduct(j);
  return `#${i + 1} ─────────────────────────────\nNAMA:\n${p.name}\n\nDESKRIPSI:\n${p.description}\n`;
}).join("\n"));

await writeFile(new URL("snapshot.json", OUT), JSON.stringify({
  products: jobs.map((j) => {
    const p = lynkProduct(j);
    return {
      id: j.id, name: p.name, type: "digital", price: 0, original_price: 0, price_type: "fixed", min_price: null,
      image: j.logo || "", has_variants: false, requires_shipping: false,
      url: j.url, checkout_url: j.url, description: p.description,
      in_stock: true, limit_per_checkout: 0, cart_ok: false
    };
  }),
  payment_methods: [], fee_paid_by_seller: false, updated_at: now, snapshot: true
}, null, 2) + "\n");

const by = (k) => Object.entries(jobs.reduce((m, j) => ((m[j[k]] = (m[j[k]] || 0) + 1), m), {})).map(([a, b]) => `${a} ${b}`).join(", ");
console.log(`\n${jobs.length} loker remote tersimpan (dari ${raw.length} mentah)`);
console.log(`  cakupan : ${by("scope") || "-"}`);
console.log(`  sumber  : ${by("source") || "-"}`);
console.log(`  dibuang : lokasi tidak cocok ${stats.lokasi}, kedaluwarsa ${stats.umur}, filter ${stats.filter}, duplikat ${stats.duplikat}`);
console.log(`  → ${new URL("jobs.json", OUT).pathname.replace(/^\/(\w:)/, "$1")} (+ jobs.csv, lynk-input.txt, snapshot.json)`);
