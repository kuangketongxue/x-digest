import { dayRange } from "../shared/day";
import { normalizePage } from "../shared/normalize";
import type { AuthorInput, NormalizedPost } from "../shared/types";
import type { Env } from "./env";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const API = "https://api.fxtwitter.com/2";

/** 线上 Worker 免费版墙钟 30s，单批必须留足余量 */
const CONCURRENCY = 1;
const MAX_PAGES_PER_AUTHOR = 2;
const STALE_MS = 3 * 60 * 1000;
const SYNC_INTERVAL_MS = 12 * 3600 * 1000;
const COOLDOWN_MS = 60 * 1000;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const RETRYABLE = new Set([404, 429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * fxtwitter 偶发返回 404/500（同一 URL 重试一次就正常），
 * 所以这里对可重试状态码做几次退避重试，别把偶发失败当成永久失败。
 */
async function apiGet(path: string, retries = 2): Promise<any> {
  let last: unknown = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(`${API}${path}`, {
        headers: { "user-agent": UA, accept: "application/json" },
      });
      if (res.status === 204) return null;
      if (res.ok) return await res.json();
      const err = new HttpError(res.status, `${path} -> HTTP ${res.status}`);
      if (!RETRYABLE.has(res.status) || attempt === retries - 1) throw err;
      last = err;
    } catch (err) {
      const e = err as HttpError;
      if (e instanceof HttpError && !RETRYABLE.has(e.status)) throw e;
      last = e;
      if (attempt === retries - 1) throw e;
    }
    await sleep(1000 * (attempt + 1));
  }
  throw last instanceof Error ? last : new Error("请求失败");
}

function nowIso(): string {
  return new Date().toISOString();
}

async function getMeta(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

async function setMeta(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  )
    .bind(key, value)
    .run();
}

async function delMeta(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM meta WHERE key = ?").bind(key).run();
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (true) {
      const i = index++;
      if (i >= items.length) return;
      await fn(items[i]);
    }
  });
  await Promise.all(runners);
}

export async function upsertAuthors(env: Env, authors: AuthorInput[]): Promise<void> {
  if (!authors.length) return;
  const ts = nowIso();
  for (const part of chunk(authors, 100)) {
    await env.DB.batch(
      part.map((a) =>
        env.DB
          .prepare(
            `INSERT INTO authors (id, x_id, handle, name, avatar_url, bio, followers, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               x_id = COALESCE(excluded.x_id, authors.x_id),
               name = COALESCE(excluded.name, authors.name),
               avatar_url = COALESCE(excluded.avatar_url, authors.avatar_url),
               bio = COALESCE(excluded.bio, authors.bio),
               followers = COALESCE(excluded.followers, authors.followers),
               updated_at = excluded.updated_at`,
          )
          .bind(
            a.id,
            a.xId ?? null,
            a.handle,
            a.name ?? a.handle,
            a.avatarUrl ?? null,
            a.bio ?? null,
            a.followers ?? 0,
            ts,
          ),
      ),
    );
  }
}

/**
 * 关注列表每 12 小时同步一次，但**每次只拉一页**，
 * 避免同步本身吃掉 Worker 的 30 秒墙钟。游标存在 meta 里，下一轮接着拉。
 */
export async function syncFollowingPage(env: Env): Promise<{ done: boolean; total: number; error?: string }> {
  const root = (env.FOLLOWING_OF ?? "").replace(/^@/, "").trim();
  const manual = (env.HANDLES ?? "")
    .split(",")
    .map((s) => s.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);

  if (!root) {
    if (manual.length) {
      await upsertAuthors(
        env,
        manual.map((h) => ({ id: h, handle: h, name: h })),
      );
      await setMeta(env, "following_synced_at", nowIso());
      return { done: true, total: manual.length };
    }
    return { done: false, total: 0, error: "未配置 FOLLOWING_OF" };
  }

  let cursor = await getMeta(env, "following_cursor");
  if (!cursor && manual.length) {
    await upsertAuthors(
      env,
      manual.map((h) => ({ id: h, handle: h, name: h })),
    );
  }

  try {
    const qs = new URLSearchParams({ count: "100" });
    if (cursor) qs.set("cursor", cursor);
    const data = await apiGet(`/profile/${encodeURIComponent(root)}/following?${qs}`);
    const batch: AuthorInput[] = [];
    for (const u of data?.results ?? []) {
      const handle = String(u?.screen_name ?? "").replace(/^@/, "").toLowerCase();
      if (!handle) continue;
      batch.push({
        id: handle,
        xId: String(u.id ?? ""),
        handle,
        name: u.name ?? handle,
        avatarUrl: u.avatar_url,
        bio: u.description,
        followers: Number(u.followers ?? 0),
      });
    }
    await upsertAuthors(env, batch);

    const next = data?.cursor?.bottom ?? null;
    if (next) {
      await setMeta(env, "following_cursor", next);
      return { done: false, total: batch.length };
    }
    await setMeta(env, "following_synced_at", nowIso());
    await setMeta(env, "following_root", root);
    await delMeta(env, "following_cursor");
    return { done: true, total: batch.length };
  } catch (err) {
    return { done: false, total: 0, error: `关注列表读取失败：${(err as Error).message}` };
  }
}

/** 需要时同步一页关注列表 */
export async function ensureAuthors(env: Env): Promise<{ synced: boolean; total: number; error?: string }> {
  const last = await getMeta(env, "following_synced_at");
  const age = last ? Date.now() - Date.parse(last) : Infinity;
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM authors").first<{ n: number }>();
  const need = !last || age > SYNC_INTERVAL_MS || (count?.n ?? 0) === 0;
  if (!need) return { synced: false, total: count?.n ?? 0 };
  const r = await syncFollowingPage(env);
  return { synced: true, total: r.total, error: r.error };
}

/**
 * 每天的任务表都按「当前关注列表」补齐，而不是固定死在某一天的人数。
 * INSERT OR IGNORE 保证已存在的任务不被重置，新关注的博主会自动补进当天队列。
 */
async function seedTasks(env: Env, day: string): Promise<number> {
  const authors = await env.DB.prepare("SELECT id FROM authors WHERE active = 1").all<{ id: string }>();
  const ids = authors.results ?? [];
  if (!ids.length) return 0;
  const ts = nowIso();
  for (const part of chunk(ids, 100)) {
    await env.DB.batch(
      part.map((a) =>
        env.DB
          .prepare("INSERT OR IGNORE INTO fetch_tasks (day, author_id, status, updated_at) VALUES (?, ?, 'pending', ?)")
          .bind(day, a.id, ts),
      ),
    );
  }
  return ids.length;
}

/** 抓一个博主某天的帖子（最多 2 页；受 deadline 约束，别把 Worker 墙钟吃光） */
export async function fetchAuthorDay(
  env: Env,
  handle: string,
  day: string,
  deadline = Number.POSITIVE_INFINITY,
): Promise<NormalizedPost[]> {
  const { start, end } = dayRange(day);
  const since = Math.floor(start / 1000);
  const out: NormalizedPost[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;

  for (let page = 0; page < MAX_PAGES_PER_AUTHOR; page++) {
    if (Date.now() > deadline) break;
    const qs = new URLSearchParams({
      count: "100",
      with_replies: "true",
      groupthreads: "true",
      since: String(since),
    });
    if (cursor) qs.set("cursor", cursor);
    const data = await apiGet(`/profile/${encodeURIComponent(handle)}/statuses?${qs}`);
    if (!data) break;
    const posts = normalizePage(data, { start, end }, day, { maxPerAuthor: 80 });
    for (const p of posts) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    cursor = data?.cursor?.bottom ?? null;
    if (!cursor) break;
    // 一页没满，说明没有更多了，别多花一次请求
    if ((data.results ?? []).length < 50) break;
  }
  return out;
}

export async function storePosts(env: Env, posts: NormalizedPost[]): Promise<number> {
  if (!posts.length) return 0;
  const ts = nowIso();
  const byAuthor = new Map<string, NormalizedPost>();
  for (const p of posts) byAuthor.set(p.authorId, p);
  await upsertAuthors(
    env,
    [...byAuthor.values()].map((p) => ({
      id: p.authorId,
      handle: p.handle,
      name: p.authorName,
      avatarUrl: p.avatarUrl,
    })),
  );

  let written = 0;
  for (const part of chunk(posts, 50)) {
    await env.DB.batch(
      part.map((p) =>
        env.DB
          .prepare(
            `INSERT INTO posts (id, day, author_id, kind, text, url, created_at, created_ts, lang, media, links, metrics, quote_id, reply_to_id, ingested_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               text = excluded.text,
               media = excluded.media,
               links = excluded.links,
               metrics = excluded.metrics,
               ingested_at = excluded.ingested_at`,
          )
          .bind(
            p.id,
            p.day,
            p.authorId,
            p.kind,
            p.text,
            p.url,
            p.createdAt,
            p.createdTs,
            p.lang ?? null,
            JSON.stringify(p.media),
            JSON.stringify(p.links),
            JSON.stringify(p.metrics),
            p.quoteId ?? null,
            p.replyToId ?? null,
            ts,
          ),
      ),
    );
    written += part.length;
  }
  return written;
}

export interface FetchSummary {
  day: string;
  tasks: number;
  posts: number;
  done: number;
  failed: number;
  pending: number;
  errors: { handle: string; error: string }[];
  authorSync?: { total: number; error?: string };
}

/** 处理某天的一批抓取任务；Cron 每 1 分钟调用一次 */
export async function runFetch(env: Env, day: string, maxTasks?: number): Promise<FetchSummary> {
  const summary: FetchSummary = {
    day,
    tasks: 0,
    posts: 0,
    done: 0,
    failed: 0,
    pending: 0,
    errors: [],
  };

  // 上次被墙钟打断的任务：超过 3 分钟还在 in_progress 的，退回队列
  await env.DB.prepare(
    "UPDATE fetch_tasks SET status = 'pending', error = '上次执行中断，已重排' WHERE day = ? AND status = 'in_progress' AND updated_at < ?",
  )
    .bind(day, new Date(Date.now() - STALE_MS).toISOString())
    .run();

  // 连续失败说明 fxtwitter 在限流，冷却一分钟，别继续烧请求
  const cooldown = await getMeta(env, "cooldown_until");
  if (cooldown && Date.parse(cooldown) > Date.now()) {
    const left = await env.DB
      .prepare("SELECT COUNT(*) AS n FROM fetch_tasks WHERE day = ? AND status = 'pending'")
      .bind(day)
      .first<{ n: number }>();
    return { ...summary, pending: left?.n ?? 0, errors: [{ handle: "-", error: "限流冷却中，下一轮继续" }] };
  }

  const sync = await ensureAuthors(env);
  summary.authorSync = sync;

  const batchSize = maxTasks ?? Number(env.BATCH_SIZE ?? 3);
  summary.tasks = await seedTasks(env, day);

  const claimed = await env.DB
    .prepare(
      `UPDATE fetch_tasks
         SET status = 'in_progress', attempts = attempts + 1, updated_at = ?
       WHERE status = 'pending' AND author_id IN (
         SELECT author_id FROM fetch_tasks
         WHERE day = ? AND status = 'pending'
         ORDER BY attempts ASC, author_id ASC
         LIMIT ?
       )
       RETURNING author_id, attempts`,
    )
    .bind(nowIso(), day, batchSize)
    .all<{ author_id: string; attempts: number }>();

  const rows = claimed.results ?? [];
  let softFails = 0;
  const deadline = Date.now() + 18000;
  const processed = new Set<string>();

  await pool(rows, CONCURRENCY, async (row) => {
    if (Date.now() > deadline) return;
    const handle = row.author_id;
    try {
      const posts = await fetchAuthorDay(env, handle, day, deadline);
      await storePosts(env, posts);
      await env.DB.prepare(
        "UPDATE fetch_tasks SET status = 'done', posts = ?, error = NULL, updated_at = ? WHERE day = ? AND author_id = ?",
      )
        .bind(posts.length, nowIso(), day, handle)
        .run();
      processed.add(handle);
      summary.posts += posts.length;
      summary.done += 1;
      softFails = 0;
    } catch (err) {
      const e = err as Error & { status?: number };
      const permanent = (e.status === 404 && (row.attempts ?? 0) >= 8) || (e.status === 403 && (row.attempts ?? 0) >= 2);
      await env.DB.prepare(
        "UPDATE fetch_tasks SET status = ?, error = ?, updated_at = ? WHERE day = ? AND author_id = ?",
      )
        .bind(permanent ? "failed" : "pending", e.message.slice(0, 300), nowIso(), day, handle)
        .run();
      processed.add(handle);
      if (permanent) summary.failed += 1;
      summary.errors.push({ handle, error: e.message });
      if (e.status === 404 || e.status === 429 || (e.status ?? 0) >= 500) {
        softFails += 1;
        if (softFails >= 2) {
          await setMeta(env, "cooldown_until", new Date(Date.now() + COOLDOWN_MS).toISOString());
        }
      } else {
        softFails = 0;
      }
    }
  });

  // 本批时间到了但还没处理的，退回队列，下一轮接着来
  const unprocessed = rows.filter((r) => !processed.has(r.author_id));
  if (unprocessed.length) {
    await env.DB.batch(
      unprocessed.map((r) =>
        env.DB
          .prepare("UPDATE fetch_tasks SET status = 'pending', error = '本批时间到，下轮继续', updated_at = ? WHERE day = ? AND author_id = ?")
          .bind(nowIso(), day, r.author_id),
      ),
    );
  }

  const left = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM fetch_tasks WHERE day = ? AND status = 'pending'")
    .bind(day)
    .first<{ n: number }>();
  summary.pending = left?.n ?? 0;
  return summary;
}
