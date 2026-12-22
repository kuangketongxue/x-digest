import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayKey } from "../src/shared/day";
import { normalizePage, normalizeTimelineItem } from "../src/shared/normalize";

const page = JSON.parse(readFileSync(new URL("./fixtures/statuses-sample.json", import.meta.url), "utf8"));

function rangeOf(items: any[]) {
  const ts = items.map((i) => Number(i.created_timestamp ?? 0) * 1000).filter(Boolean);
  const min = Math.min(...ts);
  const max = Math.max(...ts);
  return { start: min - 1000, end: max + 1000, day: dayKey(new Date(max)) };
}

describe("normalize fxtwitter statuses", () => {
  it("真实样例能摊平成帖子", () => {
    const { start, end, day } = rangeOf(page.results);
    const posts = normalizePage(page, { start, end }, day);
    expect(posts.length).toBeGreaterThan(5);
    for (const p of posts) {
      expect(p.id).toMatch(/^\d+$/);
      expect(p.handle).toBe("cloudflare");
      expect(p.authorId).toBe("cloudflare");
      expect(p.createdTs).toBeGreaterThanOrEqual(start);
      expect(p.createdTs).toBeLessThan(end);
      expect(p.url).toContain("/status/");
    }
  });

  it("媒体与外链被解析", () => {
    const { start, end, day } = rangeOf(page.results);
    const posts = normalizePage(page, { start, end }, day);
    const withMedia = posts.find((p) => p.media.length > 0);
    if (withMedia) {
      expect(["photo", "video", "gif"]).toContain(withMedia.media[0].type);
      expect(withMedia.media[0].url).toMatch(/^https:/);
    }
    for (const p of posts) {
      expect(Array.isArray(p.links)).toBe(true);
    }
  });

  it("串推条目会被摊平，回复自己标成 thread", () => {
    const base = page.results[0];
    const first = { ...base, id: "9001", replying_to: null, quote: null, reposted_by: null };
    const second = {
      ...base,
      id: "9002",
      replying_to: { screen_name: "Cloudflare", id: "9001" },
      quote: null,
      reposted_by: null,
    };
    const thread = { type: "thread", conversation_id: "9001", statuses: [first, second], truncated: false };
    const { start, end, day } = rangeOf(page.results);
    const posts = normalizeTimelineItem(thread, { start, end }, day);
    expect(posts.map((p) => p.id)).toEqual(["9001", "9002"]);
    expect(posts[1].kind).toBe("thread");
  });

  it("默认排除转推和回复他人", () => {
    const base = page.results[0];
    const { start, end, day } = rangeOf(page.results);
    const retweet = { ...base, id: "9101", reposted_by: { screen_name: "someone" } };
    const reply = { ...base, id: "9102", replying_to: { screen_name: "someone", id: "1" } };
    expect(normalizeTimelineItem(retweet, { start, end }, day)).toHaveLength(0);
    expect(normalizeTimelineItem(reply, { start, end }, day)).toHaveLength(0);
    expect(normalizeTimelineItem(retweet, { start, end }, day, { includeRetweets: true })).toHaveLength(1);
    expect(normalizeTimelineItem(reply, { start, end }, day, { includeRepliesToOthers: true })).toHaveLength(1);
  });

  it("窗口外的帖子被丢弃", () => {
    const base = page.results[0];
    const ts = Number(base.created_timestamp) * 1000;
    const posts = normalizeTimelineItem(base, { start: ts + 1000, end: ts + 5000 }, "2026-12-22");
    expect(posts).toHaveLength(0);
  });
});
