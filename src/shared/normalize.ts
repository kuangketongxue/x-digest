import type { MediaItem, NormalizedPost, PostKind } from "./types";

export interface NormalizeOptions {
  includeRetweets?: boolean;
  includeRepliesToOthers?: boolean;
  /** 每个作者最多收多少条，防止单日刷屏把页面塞满 */
  maxPerAuthor?: number;
}

const DEFAULTS: Required<NormalizeOptions> = {
  includeRetweets: false,
  includeRepliesToOthers: false,
  maxPerAuthor: 60,
};

function handleOf(author: any): string {
  return String(author?.screen_name ?? "").replace(/^@/, "").toLowerCase();
}

function mediaOf(item: any): MediaItem[] {
  const out: MediaItem[] = [];
  const m = item?.media ?? {};
  for (const p of m.photos ?? []) {
    if (p?.url) out.push({ type: "photo", url: p.url, alt: p.alt_text });
  }
  for (const v of m.videos ?? []) {
    if (v?.url) out.push({ type: "video", url: v.url, thumb: v.thumbnail_url });
  }
  for (const g of m.gifs ?? []) {
    if (g?.url) out.push({ type: "gif", url: g.url, thumb: g.thumbnail_url });
  }
  if (m.external?.url) {
    out.push({ type: m.external.type === "video" ? "video" : "photo", url: m.external.url, thumb: m.external.thumbnail_url });
  }
  return out.slice(0, 6);
}

function linksOf(item: any): string[] {
  const facets = item?.raw_text?.facets ?? [];
  const out: string[] = [];
  for (const f of facets) {
    if (f?.type !== "url") continue;
    const u = f.expanded_url ?? f.url;
    if (typeof u === "string" && u.startsWith("http")) out.push(u);
  }
  return [...new Set(out)].slice(0, 8);
}

function kindOf(item: any): PostKind {
  if (item?.reposted_by) return "retweet";
  if (item?.quote?.id) return "quote";
  if (item?.replying_to) {
    const to = String(item.replying_to.screen_name ?? "").toLowerCase();
    return to && to === handleOf(item.author) ? "thread" : "reply";
  }
  return "original";
}

function one(item: any, day: string): NormalizedPost | null {
  if (!item || typeof item !== "object") return null;
  if (item.type === "tombstone" || item.type === "deleted") return null;
  const id = String(item.id ?? "");
  const author = item.author;
  const handle = handleOf(author);
  const ts = Number(item.created_timestamp ?? 0);
  if (!id || !handle || !ts) return null;

  return {
    id,
    authorId: handle,
    handle,
    authorName: String(author?.name ?? handle),
    avatarUrl: author?.avatar_url,
    kind: kindOf(item),
    text: String(item.text ?? "").trim(),
    url: String(item.url ?? `https://x.com/${handle}/status/${id}`),
    createdAt: new Date(ts * 1000).toISOString(),
    createdTs: ts * 1000,
    day,
    lang: item.lang ?? undefined,
    media: mediaOf(item),
    links: linksOf(item),
    metrics: {
      likes: Number(item.likes ?? 0),
      reposts: Number(item.reposts ?? 0),
      replies: Number(item.replies ?? 0),
      quotes: Number(item.quotes ?? 0),
      views: item.views == null ? undefined : Number(item.views),
      bookmarks: item.bookmarks == null ? undefined : Number(item.bookmarks),
    },
    quoteId: item.quote?.id ? String(item.quote.id) : undefined,
    replyToId: item.replying_to?.id ? String(item.replying_to.id) : undefined,
  };
}

/**
 * 把 fxtwitter 的一个时间线条目（status 或 groupthreads 后的 thread）摊平成帖子数组。
 * 只保留落在 [start, end) 内、且符合过滤规则的帖子。
 */
export function normalizeTimelineItem(
  item: any,
  range: { start: number; end: number },
  day: string,
  options: NormalizeOptions = {},
): NormalizedPost[] {
  const opts = { ...DEFAULTS, ...options };
  const raw: any[] = [];
  if (item?.type === "thread" && Array.isArray(item.statuses)) {
    raw.push(...item.statuses);
  } else if (item?.type === "status" || item?.id) {
    raw.push(item);
  }

  const out: NormalizedPost[] = [];
  for (const s of raw) {
    const post = one(s, day);
    if (!post) continue;
    if (post.createdTs < range.start || post.createdTs >= range.end) continue;
    if (post.kind === "retweet" && !opts.includeRetweets) continue;
    if (post.kind === "reply" && !opts.includeRepliesToOthers) continue;
    if (!post.text && post.media.length === 0 && !post.quoteId) continue;
    out.push(post);
  }

  // 同一作者单日上限 + 按 id 去重
  const seen = new Set<string>();
  const limited: NormalizedPost[] = [];
  for (const p of out) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    limited.push(p);
    if (limited.length >= opts.maxPerAuthor) break;
  }
  return limited;
}

/** 把一整页 statuses 结果摊平 */
export function normalizePage(
  data: any,
  range: { start: number; end: number },
  day: string,
  options: NormalizeOptions = {},
): NormalizedPost[] {
  const out: NormalizedPost[] = [];
  for (const item of data?.results ?? []) {
    out.push(...normalizeTimelineItem(item, range, day, options));
  }
  return out;
}
