import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type AuthorRow, type Digest } from "./api";
import { dayLabel, shiftDay, timeLabel, todayKey, yesterdayKey } from "../shared/day";
import type { MediaItem, PostRow, Stats } from "../shared/types";

const KIND_LABEL: Record<string, string> = {
  quote: "引用",
  thread: "串推",
  reply: "回复",
  retweet: "转推",
};

const nf = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

function fmt(n?: number): string {
  if (n == null) return "—";
  return n >= 10000 ? nf.format(n) : String(n);
}

function ScoreBar({ post, onRate }: { post: PostRow; onRate: (id: string, score: number | null) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || post.score || 0;
  return (
    <div
      className="score"
      role="group"
      aria-label="给这条打分，1 到 10"
      onMouseLeave={() => setHover(0)}
    >
      <div className="bars">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            className={`bar${n <= shown ? " on" : ""}`}
            title={`${n} 分`}
            aria-label={`${n} 分`}
            aria-pressed={post.score === n}
            onMouseEnter={() => setHover(n)}
            onClick={(e) => {
              e.stopPropagation();
              onRate(post.id, post.score === n ? null : n);
            }}
          />
        ))}
      </div>
      <span className="score-num">{post.score ?? "—"}</span>
    </div>
  );
}

function Media({ items }: { items: MediaItem[] }) {
  if (!items.length) return null;
  const photos = items.filter((m) => m.type === "photo").slice(0, 4);
  const video = items.find((m) => m.type === "video" && m.thumb);
  return (
    <div className={`media n${Math.min(photos.length || 1, 4)}`}>
      {photos.map((m, i) => (
        <img key={i} src={m.url} alt={m.alt ?? ""} loading="lazy" />
      ))}
      {video && (
        <a className="video" href={video.url} target="_blank" rel="noreferrer" aria-label="播放视频">
          <img src={video.thumb} alt="视频封面" loading="lazy" />
          <span className="play" />
        </a>
      )}
    </div>
  );
}

function PostCard({
  post,
  active,
  onActivate,
  onRate,
}: {
  post: PostRow;
  active: boolean;
  onActivate: () => void;
  onRate: (id: string, score: number | null) => void;
}) {
  return (
    <article
      id={`post-${post.id}`}
      className={`post${active ? " active" : ""}`}
      onMouseEnter={onActivate}
      onClick={onActivate}
    >
      <div className="rail">
        <span className="time">{timeLabel(post.createdAt)}</span>
        <span className="tick" />
      </div>
      <div className="body">
        <div className="who">
          {post.avatarUrl && <img className="avatar" src={post.avatarUrl} alt="" loading="lazy" />}
          <span className="name">{post.authorName}</span>
          <a className="handle" href={`https://x.com/${post.handle}`} target="_blank" rel="noreferrer">
            @{post.handle}
          </a>
          {KIND_LABEL[post.kind] && <span className={`kind k-${post.kind}`}>{KIND_LABEL[post.kind]}</span>}
        </div>
        {post.text && <p className="text">{post.text}</p>}
        <Media items={post.media} />
        <div className="foot">
          <div className="metrics">
            <span>赞 {fmt(post.metrics.likes)}</span>
            <span>转 {fmt(post.metrics.reposts)}</span>
            {post.metrics.views != null && <span>阅 {fmt(post.metrics.views)}</span>}
          </div>
          <a className="orig" href={post.url} target="_blank" rel="noreferrer">
            原帖
          </a>
          <ScoreBar post={post} onRate={onRate} />
        </div>
      </div>
    </article>
  );
}

function StatsView({ stats }: { stats: Stats | null }) {
  if (!stats) return <div className="empty">正在统计…</div>;
  const max = Math.max(1, ...stats.distribution.map((d) => d.count));
  return (
    <div className="stats">
      <div className="stat-cards">
        <div>
          <span>帖子</span>
          <strong>{stats.total}</strong>
        </div>
        <div>
          <span>已评分</span>
          <strong>{stats.rated}</strong>
        </div>
        <div>
          <span>平均分</span>
          <strong>{stats.avg ?? "—"}</strong>
        </div>
      </div>

      <section className="block">
        <h2>分数分布</h2>
        {stats.rated === 0 ? (
          <p className="muted">还没有打分。回到时间线，按 1–0 给帖子打分后这里会长出来。</p>
        ) : (
          <div className="dist">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
              const count = stats.distribution.find((d) => d.score === n)?.count ?? 0;
              return (
                <div className="dist-col" key={n}>
                  <em>{count || ""}</em>
                  <div className="dist-bar" style={{ height: `${Math.max(2, (count / max) * 100)}%` }} />
                  <span>{n}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="block">
        <h2>博主平均分</h2>
        {stats.authors.length === 0 ? (
          <p className="muted">还没有博主被评分。</p>
        ) : (
          <ul className="rank">
            {stats.authors.map((a) => (
              <li key={a.handle}>
                <span className="rank-name" title={a.name}>
                  @{a.handle}
                </span>
                <div className="rank-bar">
                  <i style={{ width: `${((a.avg ?? 0) / 10) * 100}%` }} />
                </div>
                <span className="rank-score">{a.avg}</span>
                <span className="rank-n">{a.rated} 条</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function App() {
  const [day, setDay] = useState<string>(() => {
    const q = new URLSearchParams(location.search).get("day");
    return q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : yesterdayKey();
  });
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [authors, setAuthors] = useState<AuthorRow[]>([]);
  const [days, setDays] = useState<{ day: string; total: number; rated: number }[]>([]);
  const [digest, setDigest] = useState<Digest | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [view, setView] = useState<"feed" | "stats">("feed");
  const [author, setAuthor] = useState("");
  const [unrated, setUnrated] = useState(false);
  const [sort, setSort] = useState<"time" | "score" | "engagement">("time");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "fetch" | "digest">(null);
  const pending = useRef(new Map<string, number | null>());

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const loadDays = useCallback(async () => {
    try {
      setDays(await api.days());
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, a, d] = await Promise.all([
        api.posts({ day, author, q: debounced, unrated, sort }),
        api.authors(day),
        api.digest(day),
      ]);
      setPosts(p);
      setAuthors(a);
      setDigest(d);
      if (!activeId || !p.some((x) => x.id === activeId)) setActiveId(p[0]?.id ?? null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [day, author, debounced, unrated, sort, activeId]);

  useEffect(() => {
    void loadDays();
  }, [loadDays]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, author, debounced, unrated, sort]);

  useEffect(() => {
    if (view !== "stats") return;
    let alive = true;
    api
      .stats(day)
      .then((s) => alive && setStats(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [view, day, posts]);

  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set("day", day);
    history.replaceState(null, "", url);
  }, [day]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const rate = useCallback(
    async (postId: string, score: number | null) => {
      const prev = posts.find((p) => p.id === postId)?.score ?? null;
      pending.current.set(postId, score);
      setPosts((list) => list.map((p) => (p.id === postId ? { ...p, score } : p)));
      try {
        await api.rate(postId, score);
      } catch {
        setPosts((list) => list.map((p) => (p.id === postId ? { ...p, score: prev } : p)));
        setToast("评分没保存上，再试一次");
      } finally {
        pending.current.delete(postId);
      }
    },
    [posts],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "0" && e.key <= "9") {
        const n = e.key === "0" ? 10 : Number(e.key);
        const id = activeId ?? posts[0]?.id;
        if (id) {
          e.preventDefault();
          void rate(id, n);
        }
        return;
      }
      if (e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const idx = posts.findIndex((p) => p.id === activeId);
        const next = e.key === "j" || e.key === "ArrowDown" ? Math.min(posts.length - 1, idx + 1) : Math.max(0, idx - 1);
        const target = posts[next];
        if (target) {
          setActiveId(target.id);
          document.getElementById(`post-${target.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeId, posts, rate]);

  const rated = useMemo(() => posts.filter((p) => p.score != null).length, [posts]);
  const avg = useMemo(() => {
    const scored = posts.filter((p) => p.score != null);
    if (!scored.length) return null;
    return Math.round((scored.reduce((s, p) => s + (p.score ?? 0), 0) / scored.length) * 10) / 10;
  }, [posts]);

  const isYesterday = day === yesterdayKey();
  const isToday = day === todayKey();
  const [, mm, dd] = day.split("-");

  async function fetchNow() {
    setBusy("fetch");
    try {
      const r = (await api.fetchDay(day)) as { posts?: number; done?: number; pending?: number; errors?: { handle: string; error: string }[] };
      await load();
      await loadDays();
      setToast(`抓完 ${r.done ?? 0} 个博主，收到 ${r.posts ?? 0} 条帖子${r.pending ? `，还剩 ${r.pending} 个排队` : ""}`);
      if (r.errors?.length) setToast((t) => `${t}；${r.errors![0].handle}: ${r.errors![0].error}`);
    } catch (e) {
      setToast(`抓取失败：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  async function makeDigest() {
    setBusy("digest");
    try {
      const d = await api.buildDigest(day);
      setDigest(d);
      setToast(d.mode === "ai" ? "摘要已生成" : "AI 不可用，已用自动摘录兜底");
    } catch (e) {
      setToast(`生成失败：${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="shell">
      <header className="masthead">
        <div className="masthead-main">
          <div className="kicker">
            {isToday ? "今天" : isYesterday ? "昨日" : "日报"} · {dayLabel(day)}
          </div>
          <h1 className="date">
            {Number(mm)}
            <span className="unit">月</span>
            {Number(dd)}
            <span className="unit">日</span>
          </h1>
        </div>
        <div className="masthead-side">
          <div className="counts">
            <strong>{posts.length}</strong> 条 · 已评 <strong>{rated}</strong>
            {avg != null && (
              <>
                {" "}
                · 均分 <strong>{avg}</strong>
              </>
            )}
          </div>
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${posts.length ? (rated / posts.length) * 100 : 0}%` }} />
          </div>
          <div className="hint">按 1–0 打分 · J / K 移动 · 再按同一分取消</div>
        </div>
      </header>

      {digest && (
        <section className="digest">
          <div className="digest-head">
            <span>{digest.mode === "ai" ? "昨日摘要" : "昨日摘录"}</span>
            <button type="button" onClick={makeDigest} disabled={busy === "digest"}>
              {busy === "digest" ? "生成中…" : "重新生成"}
            </button>
          </div>
          <div className="digest-body">{digest.content}</div>
        </section>
      )}

      <div className="toolbar">
        <div className="dates">
          <button type="button" aria-label="前一天" onClick={() => setDay(shiftDay(day, -1))}>
            ←
          </button>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button type="button" aria-label="后一天" onClick={() => setDay(shiftDay(day, 1))}>
            →
          </button>
        </div>

        <input
          className="search"
          type="search"
          placeholder="搜正文或博主"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select value={author} onChange={(e) => setAuthor(e.target.value)} aria-label="按博主筛选">
          <option value="">全部博主</option>
          {authors.map((a) => (
            <option key={a.handle} value={a.handle}>
              @{a.handle}（{a.total}）
            </option>
          ))}
        </select>

        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="排序">
          <option value="time">按时间</option>
          <option value="score">按分数</option>
          <option value="engagement">按点赞</option>
        </select>

        <button type="button" className={`toggle${unrated ? " on" : ""}`} onClick={() => setUnrated((v) => !v)}>
          只看未评分
        </button>

        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "feed"} className={view === "feed" ? "on" : ""} onClick={() => setView("feed")}>
            时间线
          </button>
          <button type="button" role="tab" aria-selected={view === "stats"} className={view === "stats" ? "on" : ""} onClick={() => setView("stats")}>
            统计
          </button>
        </div>

        <button type="button" className="refresh" onClick={() => void load()} title="刷新">
          刷新
        </button>
      </div>

      {days.length > 0 && (
        <div className="day-chips">
          {days.slice(0, 8).map((d) => (
            <button key={d.day} type="button" className={d.day === day ? "on" : ""} onClick={() => setDay(d.day)}>
              {d.day.slice(5).replace("-", "/")} · {d.total}
            </button>
          ))}
        </div>
      )}

      {error && <div className="error">读取失败：{error}</div>}

      {view === "stats" ? (
        <StatsView stats={stats} />
      ) : loading && posts.length === 0 ? (
        <div className="empty">正在加载…</div>
      ) : posts.length === 0 ? (
        <div className="empty">
          <p>这一天还没有数据。</p>
          <p className="muted">
            定时任务每天 00:05 开始抓，通常 1 小时内完成。也可以现在手动抓一次（会占用几分钟）。
          </p>
          <button type="button" className="primary" onClick={fetchNow} disabled={busy === "fetch"}>
            {busy === "fetch" ? "抓取中…" : "立即抓取这一天"}
          </button>
          {!digest && (
            <button type="button" className="ghost" onClick={makeDigest} disabled={busy === "digest"}>
              生成摘要
            </button>
          )}
        </div>
      ) : (
        <>
          {!digest && (
            <div className="digest-empty">
              <span>还没有摘要。</span>
              <button type="button" onClick={makeDigest} disabled={busy === "digest"}>
                {busy === "digest" ? "生成中…" : "生成昨日摘要"}
              </button>
            </div>
          )}
          <main className="feed">
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                active={p.id === activeId}
                onActivate={() => setActiveId(p.id)}
                onRate={(id, score) => void rate(id, score)}
              />
            ))}
          </main>
        </>
      )}

      <footer className="foot-note">
        数据来自 fxtwitter 公开接口 · 仅个人阅读使用 · 评分只存在你自己的库里
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
