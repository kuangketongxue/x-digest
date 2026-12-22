import type { DaySummary, PostRow, Stats } from "../shared/types";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json() as Promise<T>;
}

export interface AuthorRow {
  handle: string;
  name: string;
  avatar_url?: string;
  total: number;
  rated: number;
}

export interface Digest {
  mode: string;
  content: string;
  createdAt?: string;
}

export interface PostQuery {
  day: string;
  author?: string;
  q?: string;
  unrated?: boolean;
  min?: number;
  sort?: "time" | "score" | "engagement";
}

export const api = {
  days: () => get<DaySummary[]>("/api/days"),
  posts: (q: PostQuery) => {
    const p = new URLSearchParams({ day: q.day, sort: q.sort ?? "time" });
    if (q.author) p.set("author", q.author);
    if (q.q) p.set("q", q.q);
    if (q.unrated) p.set("unrated", "1");
    if (q.min) p.set("min", String(q.min));
    return get<PostRow[]>(`/api/posts?${p}`);
  },
  authors: (day: string) => get<AuthorRow[]>(`/api/authors?day=${day}`),
  stats: (day: string) => get<Stats>(`/api/stats?day=${day}`),
  digest: (day: string) => get<Digest | null>(`/api/digest?day=${day}`),
  rate: (postId: string, score: number | null) => post<{ ok: boolean; score: number | null }>("/api/ratings", { postId, score }),
  fetchDay: (day: string) => post<Record<string, unknown>>("/api/fetch", { day }),
  buildDigest: (day: string) => post<Digest>("/api/digest", { day }),
};
