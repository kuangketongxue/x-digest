export type PostKind = "original" | "quote" | "reply" | "thread" | "retweet";

export interface MediaItem {
  type: "photo" | "video" | "gif";
  url: string;
  thumb?: string;
  alt?: string;
}

export interface PostMetrics {
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  views?: number;
  bookmarks?: number;
}

export interface NormalizedPost {
  id: string;
  authorId: string;
  handle: string;
  authorName: string;
  avatarUrl?: string;
  kind: PostKind;
  text: string;
  url: string;
  createdAt: string;
  createdTs: number;
  day: string;
  lang?: string;
  media: MediaItem[];
  links: string[];
  metrics: PostMetrics;
  quoteId?: string;
  replyToId?: string;
}

export interface PostRow extends NormalizedPost {
  score: number | null;
  note?: string | null;
}

export interface AuthorInput {
  id: string;
  xId?: string;
  handle: string;
  name?: string;
  avatarUrl?: string;
  bio?: string;
  followers?: number;
}

export interface DaySummary {
  day: string;
  total: number;
  rated: number;
}

export interface AuthorStat {
  handle: string;
  name: string;
  total: number;
  rated: number;
  avg: number | null;
}

export interface Stats {
  day: string;
  total: number;
  rated: number;
  avg: number | null;
  authors: AuthorStat[];
  distribution: { score: number; count: number }[];
}
