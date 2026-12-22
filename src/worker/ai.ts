import type { Env } from "./env";

interface DigestPost {
  handle: string;
  name: string;
  text: string;
  likes: number;
  views: number | null;
}

const DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct";

async function loadPosts(env: Env, day: string): Promise<DigestPost[]> {
  const rows = await env.DB.prepare(
    `SELECT a.handle, a.name, p.text, p.metrics
       FROM posts p JOIN authors a ON a.id = p.author_id
      WHERE p.day = ?
      ORDER BY json_extract(p.metrics, '$.likes') DESC, p.created_ts DESC
      LIMIT 120`,
  )
    .bind(day)
    .all<{ handle: string; name: string; text: string; metrics: string }>();

  return (rows.results ?? []).map((r) => {
    let metrics: any = {};
    try {
      metrics = JSON.parse(r.metrics || "{}");
    } catch {
      /* ignore */
    }
    return {
      handle: r.handle,
      name: r.name,
      text: r.text.slice(0, 400),
      likes: Number(metrics.likes ?? 0),
      views: metrics.views == null ? null : Number(metrics.views),
    };
  });
}

function extractive(posts: DigestPost[], day: string): string {
  if (!posts.length) return `${day} 没有收到帖子。`;
  const top = posts.slice(0, 6);
  const lines = top.map((p) => `• @${p.handle}：${p.text.replace(/\s+/g, " ").slice(0, 90)}${p.text.length > 90 ? "…" : ""}（赞 ${p.likes}）`);
  return [`${day} 共 ${posts.length} 条帖子。自动摘录（AI 不可用时的兜底）：`, ...lines].join("\n");
}

export async function getDigest(env: Env, day: string): Promise<{ mode: string; content: string; createdAt: string } | null> {
  const row = await env.DB.prepare("SELECT mode, content, created_at FROM digests WHERE day = ?").bind(day).first<{
    mode: string;
    content: string;
    created_at: string;
  }>();
  if (!row) return null;
  return { mode: row.mode, content: row.content, createdAt: row.created_at };
}

export async function buildDigest(env: Env, day: string): Promise<{ mode: string; content: string }> {
  const posts = await loadPosts(env, day);
  if (!posts.length) {
    const content = `${day} 没有收到帖子。`;
    await save(env, day, "empty", content);
    return { mode: "empty", content };
  }

  const listing = posts
    .map((p, i) => `${i + 1}. @${p.handle}（赞 ${p.likes}${p.views ? `，阅 ${p.views}` : ""}）：${p.text.replace(/\s+/g, " ")}`)
    .join("\n");

  const prompt = `你在为一位读者整理「昨天在 X 上关注的人发了什么」。下面是 ${day}（北京时间）的帖子清单，按点赞数排序，共 ${posts.length} 条。

请用简体中文写一份不超过 350 字的摘要，要求：
1. 先给 3~5 条「今日要点」，每条一句话，说清是谁、说了什么、为什么值得看；
2. 再给「优先看这 3 条」，指出最值得花时间的帖子和理由；
3. 不要复述全部帖子，不要客套话，不要 markdown 标题，用「• 」开头列点即可。

帖子清单：
${listing}`;

  const model = env.AI_MODEL || DEFAULT_MODEL;
  try {
    if (!env.AI) throw new Error("未绑定 Workers AI");
    const res: any = await env.AI.run(model, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: 900,
      temperature: 0.3,
    });
    const text = typeof res === "string" ? res : res?.response;
    if (!text || typeof text !== "string") throw new Error("AI 返回为空");
    await save(env, day, "ai", text.trim());
    return { mode: "ai", content: text.trim() };
  } catch (err) {
    const content = extractive(posts, day);
    await save(env, day, "extractive", content);
    console.error("digest fallback:", (err as Error).message);
    return { mode: "extractive", content };
  }
}

async function save(env: Env, day: string, mode: string, content: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO digests (day, mode, content, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET mode = excluded.mode, content = excluded.content, created_at = excluded.created_at",
  )
    .bind(day, mode, content, new Date().toISOString())
    .run();
}
