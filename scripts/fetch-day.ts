/**
 * 本地抓取 / 补抓脚本。
 *
 *   npm run fetch -- --day=yesterday --handle=karpathy
 *   npm run fetch -- --day=2026-12-21 --following=kuangketongxue --push=http://127.0.0.1:8787
 *   npm run fetch -- --day=today --handle=a,b,c --out=posts.json
 */
import { dayKey, dayRange, shiftDay, yesterdayKey } from "../src/shared/day";
import { normalizePage } from "../src/shared/normalize";
import type { NormalizedPost } from "../src/shared/types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const API = "https://api.fxtwitter.com/2";

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function resolveDay(input?: string): string {
  if (!input || input === "yesterday") return yesterdayKey();
  if (input === "today") return dayKey();
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  throw new Error(`无法识别的日期：${input}`);
}

async function apiGet(path: string): Promise<any> {
  const res = await fetch(`${API}${path}`, { headers: { "user-agent": UA, accept: "application/json" } });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchAuthor(handle: string, day: string, maxPages = 3): Promise<NormalizedPost[]> {
  const { start, end } = dayRange(day);
  const since = Math.floor(start / 1000);
  const out: NormalizedPost[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const qs = new URLSearchParams({
      count: "100",
      with_replies: "true",
      groupthreads: "true",
      since: String(since),
    });
    if (cursor) qs.set("cursor", cursor);
    const data = await apiGet(`/profile/${encodeURIComponent(handle)}/statuses?${qs}`);
    if (!data) break;
    for (const p of normalizePage(data, { start, end }, day)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    cursor = data?.cursor?.bottom ?? null;
    if (!cursor) break;
  }
  return out;
}

async function fetchFollowing(root: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 12; page++) {
    const qs = new URLSearchParams({ count: "100" });
    if (cursor) qs.set("cursor", cursor);
    const data = await apiGet(`/profile/${encodeURIComponent(root)}/following?${qs}`);
    for (const u of data?.results ?? []) {
      const h = String(u?.screen_name ?? "").replace(/^@/, "").toLowerCase();
      if (h) out.push(h);
    }
    cursor = data?.cursor?.bottom ?? null;
    if (!cursor) break;
  }
  return [...new Set(out)];
}

async function main() {
  const day = resolveDay(arg("day"));
  const handles = (arg("handle") ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);
  const following = arg("following")?.replace(/^@/, "").toLowerCase();
  const push = arg("push");
  const out = arg("out");

  let targets = handles;
  if (following) {
    console.log(`读取 @${following} 的关注列表…`);
    targets = await fetchFollowing(following);
    console.log(`关注 ${targets.length} 个博主`);
  }
  if (!targets.length) throw new Error("请用 --handle= 或 --following= 指定要抓的博主");

  const all: NormalizedPost[] = [];
  let done = 0;
  for (const h of targets) {
    try {
      const posts = await fetchAuthor(h, day);
      all.push(...posts);
      done += 1;
      process.stdout.write(`\r${done}/${targets.length} · ${all.length} 条`);
    } catch (err) {
      console.error(`\n@${h} 失败：${(err as Error).message}`);
    }
  }
  console.log(`\n共 ${all.length} 条（${day}）`);

  if (push) {
    const res = await fetch(`${push.replace(/\/$/, "")}/api/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ posts: all }),
    });
    console.log(`推送：HTTP ${res.status}`, await res.text());
  }
  if (out) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(out, JSON.stringify(all, null, 2), "utf8");
    console.log(`已写入 ${out}`);
  }
  if (!push && !out) {
    for (const p of all.slice(0, 3)) {
      console.log(`\n@${p.handle} [${p.kind}] ${p.createdAt}\n${p.text.slice(0, 120)}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
