import { Hono } from "hono";
import { dayKey, shiftDay, yesterdayKey } from "../shared/day";
import type { DaySummary, PostRow, Stats } from "../shared/types";
import { buildDigest, getDigest } from "./ai";
import { withDb } from "./db";
import type { Env, ExecutionContext } from "./env";
import { runFetch, storePosts } from "./fetch";

export { DigestDB } from "./do";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  if (!c.req.path.startsWith("/api/")) {
    if (!c.env.ASSETS) return c.text("前端尚未构建，请先 npm run build", 503);
    return c.env.ASSETS.fetch(c.req.raw);
  }
  c.env = withDb(c.env);
  await next();
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

function json(c: any, data: unknown, status = 200) {
  return c.json(data, status);
}

function tokenOk(c: any): boolean {
  const token = c.env.FETCH_TOKEN;
  if (!token) return true;
  const given = c.req.header("x-fetch-token") ?? new URL(c.req.url).searchParams.get("token");
  return given === token;
}

function rowToPost(r: any): PostRow {
  let media: any[] = [];
  let links: string[] = [];
  let metrics: any = {};
  try {
    media = JSON.parse(r.media || "[]");
    links = JSON.parse(r.links || "[]");
    metrics = JSON.parse(r.metrics || "{}");
  } catch {
    /* ignore */
  }
  return {
    id: r.id,
    authorId: r.author_id,
    handle: r.handle,
    authorName: r.author_name,
    avatarUrl: r.avatar_url,
    kind: r.kind,
    text: r.text,
    url: r.url,
    createdAt: r.created_at,
    createdTs: r.created_ts,
    day: r.day,
    lang: r.lang,
    media,
    links,
    metrics,
    quoteId: r.quote_id,
    replyToId: r.reply_to_id,
    score: r.score ?? null,
    note: r.note ?? null,
  };
}

app.get("/api/health", async (c) => {
  const posts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM posts").first<{ n: number }>();
  const authors = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM authors").first<{ n: number }>();
  return json(c, { ok: true, posts: posts?.n ?? 0, authors: authors?.n ?? 0 });
});

app.get("/api/days", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT p.day AS day,
            COUNT(*) AS total,
            SUM(CASE WHEN r.post_id IS NOT NULL THEN 1 ELSE 0 END) AS rated
       FROM posts p LEFT JOIN ratings r ON r.post_id = p.id
      GROUP BY p.day
      ORDER BY p.day DESC
      LIMIT 60`,
  ).all<{ day: string; total: number; rated: number }>();
  return json(c, (rows.results ?? []).map((r) => ({ day: r.day, total: r.total, rated: r.rated })) satisfies DaySummary[]);
});

app.get("/api/posts", async (c) => {
  const q = c.req.queries();
  const day = q.day?.[0] || yesterdayKey();
  const author = q.author?.[0];
  const search = q.q?.[0]?.trim();
  const unrated = q.unrated?.[0] === "1";
  const min = Number(q.min?.[0] ?? 0);
  const sort = q.sort?.[0] ?? "time";
  const limit = Math.min(Number(q.limit?.[0] ?? 300), 500);

  const where: string[] = ["p.day = ?"];
  const params: any[] = [day];
  if (author) {
    where.push("p.author_id = ?");
    params.push(author.toLowerCase());
  }
  if (search) {
    where.push("(p.text LIKE ? OR a.name LIKE ? OR a.handle LIKE ?)");
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  if (unrated) where.push("r.post_id IS NULL");
  if (min > 0) {
    where.push("r.score >= ?");
    params.push(min);
  }

  const order =
    sort === "score"
      ? "CASE WHEN r.score IS NULL THEN 0 ELSE 1 END DESC, r.score DESC, p.created_ts DESC"
      : sort === "engagement"
        ? "json_extract(p.metrics, '$.likes') DESC, p.created_ts DESC"
        : "p.created_ts DESC";

  const sql = `SELECT p.*, a.handle, a.name AS author_name, a.avatar_url, r.score, r.note
                 FROM posts p
                 JOIN authors a ON a.id = p.author_id
                 LEFT JOIN ratings r ON r.post_id = p.id
                WHERE ${where.join(" AND ")}
                ORDER BY ${order}
                LIMIT ?`;
  const rows = await c.env.DB.prepare(sql).bind(...params, limit).all<any>();
  return json(c, (rows.results ?? []).map(rowToPost));
});

app.get("/api/authors", async (c) => {
  const day = c.req.queries().day?.[0] || yesterdayKey();
  const rows = await c.env.DB.prepare(
    `SELECT a.id AS handle, a.name, a.avatar_url, COUNT(*) AS total,
            SUM(CASE WHEN r.post_id IS NOT NULL THEN 1 ELSE 0 END) AS rated
       FROM posts p
       JOIN authors a ON a.id = p.author_id
       LEFT JOIN ratings r ON r.post_id = p.id
      WHERE p.day = ?
      GROUP BY a.id
      ORDER BY total DESC`,
  )
    .bind(day)
    .all<any>();
  return json(c, rows.results ?? []);
});

app.get("/api/stats", async (c) => {
  const day = c.req.queries().day?.[0] || yesterdayKey();
  const base = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN r.post_id IS NOT NULL THEN 1 ELSE 0 END) AS rated,
            AVG(r.score) AS avg
       FROM posts p LEFT JOIN ratings r ON r.post_id = p.id
      WHERE p.day = ?`,
  )
    .bind(day)
    .first<any>();

  const authors = await c.env.DB.prepare(
    `SELECT a.handle, a.name, COUNT(*) AS total,
            SUM(CASE WHEN r.post_id IS NOT NULL THEN 1 ELSE 0 END) AS rated,
            AVG(r.score) AS avg
       FROM posts p
       JOIN authors a ON a.id = p.author_id
       LEFT JOIN ratings r ON r.post_id = p.id
      WHERE p.day = ?
      GROUP BY a.id
      HAVING rated > 0
      ORDER BY avg DESC, total DESC`,
  )
    .bind(day)
    .all<any>();

  const dist = await c.env.DB.prepare(
    `SELECT r.score AS score, COUNT(*) AS count
       FROM posts p JOIN ratings r ON r.post_id = p.id
      WHERE p.day = ?
      GROUP BY r.score ORDER BY r.score`,
  )
    .bind(day)
    .all<{ score: number; count: number }>();

  const stats: Stats = {
    day,
    total: base?.total ?? 0,
    rated: base?.rated ?? 0,
    avg: base?.avg == null ? null : Math.round(base.avg * 10) / 10,
    authors: (authors.results ?? []).map((a) => ({
      handle: a.handle,
      name: a.name,
      total: a.total,
      rated: a.rated,
      avg: a.avg == null ? null : Math.round(a.avg * 10) / 10,
    })),
    distribution: dist.results ?? [],
  };
  return json(c, stats);
});

app.post("/api/ratings", async (c) => {
  const body = await c.req.json<{ postId?: string; score?: number | null; note?: string }>();
  const postId = String(body.postId ?? "");
  if (!postId) return json(c, { error: "缺少 postId" }, 400);

  if (body.score === null || body.score === undefined) {
    await c.env.DB.prepare("DELETE FROM ratings WHERE post_id = ?").bind(postId).run();
    return json(c, { ok: true, postId, score: null });
  }

  const score = Number(body.score);
  if (!Number.isInteger(score) || score < 1 || score > 10) {
    return json(c, { error: "分数必须是 1~10 的整数" }, 400);
  }
  await c.env.DB.prepare(
    `INSERT INTO ratings (post_id, score, note, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET score = excluded.score, note = excluded.note, updated_at = excluded.updated_at`,
  )
    .bind(postId, score, body.note ?? null, new Date().toISOString())
    .run();
  return json(c, { ok: true, postId, score });
});

app.post("/api/fetch", async (c) => {
  if (!tokenOk(c)) return json(c, { error: "无权限" }, 403);
  const body = await c.req.json<{ day?: string }>().catch(() => ({}));
  const day = body.day || yesterdayKey();
  const summary = await runFetch(c.env, day, Number(c.env.BATCH_SIZE ?? 15));
  return json(c, summary);
});

// GET 版本：立即返回，抓取在后台跑完（方便浏览器地址栏/外部工具触发）
app.get("/api/fetch", async (c) => {
  if (!tokenOk(c)) return json(c, { error: "无权限" }, 403);
  const day = c.req.query("day") || yesterdayKey();
  const task = runFetch(c.env, day, Number(c.env.BATCH_SIZE ?? 3)).catch((e) => console.error("manual fetch failed", e));
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    await task;
  }
  return json(c, { started: true, day });
});

app.post("/api/ingest", async (c) => {
  if (!tokenOk(c)) return json(c, { error: "无权限" }, 403);
  const body = await c.req.json<{ posts?: any[] }>();
  const posts = Array.isArray(body.posts) ? body.posts : [];
  const written = await storePosts(c.env, posts);
  return json(c, { ok: true, written });
});

app.get("/api/digest", async (c) => {
  const day = c.req.queries().day?.[0] || yesterdayKey();
  const digest = await getDigest(c.env, day);
  return json(c, digest);
});

app.post("/api/digest", async (c) => {
  const body = await c.req.json<{ day?: string }>().catch(() => ({}));
  const day = body.day || yesterdayKey();
  const digest = await buildDigest(c.env, day);
  return json(c, digest);
});

export default {
  fetch: app.fetch,
  async scheduled(event: { cron: string }, env: Env, ctx: ExecutionContext) {
    const e = withDb(env);
    const today = dayKey();
    const yesterday = shiftDay(today, -1);
    ctx.waitUntil(
      (async () => {
        try {
          const s = await runFetch(e, yesterday, 3);
          if (s.pending === 0) await runFetch(e, today, 2);
          if (event.cron === "30 17 * * *" || event.cron === "0 19 * * *") {
            await buildDigest(e, yesterday);
          }
        } catch (err) {
          console.error("scheduled failed", err);
        }
      })(),
    );
  },
};
