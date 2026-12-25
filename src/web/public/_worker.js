// Cloudflare Pages 高级模式入口：静态资源照常由 Pages 提供，
// /api/* 在服务端转发给已部署的 Worker（Worker 负责数据库与抓取）。
// 这样页面可以通过 pages.dev 访问；API_ORIGIN 可在 Pages 环境变量里覆盖。
const DEFAULT_API_ORIGIN = "https://x-digest.rest-reminder-ai.workers.dev";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const origin = env.API_ORIGIN || DEFAULT_API_ORIGIN;
      const target = new URL(url.pathname + url.search, origin);
      try {
        const init = {
          method: request.method,
          headers: request.headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
          signal: AbortSignal.timeout(9000),
        };
        const res = await fetch(target.toString(), init);
        const headers = new Headers(res.headers);
        headers.set("x-proxied-by", "pages");
        return new Response(res.body, { status: res.status, headers });
      } catch (e) {
        return new Response(JSON.stringify({ proxyError: String(e), target: target.toString() }), {
          status: 502,
          headers: { "content-type": "application/json" },
        });
      }
    }
    return env.ASSETS.fetch(request);
  },
};
