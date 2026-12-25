# AGENTS.md

## 项目定位

`x-digest` 是一个单用户的 X（Twitter）日报站：每天自动抓取「我关注的人」前一天发的帖子，
在网页上按时间流展示，并可给每条帖子打 1–10 分。全部跑在 Cloudflare 免费额度内，长期 0 成本。

## 怎么跑

```bash
npm install
npm run build             # 构建前端到 dist/web
npm run dev               # Worker + 静态资源，http://127.0.0.1:8787
npm test                  # vitest
npm run fetch -- --day=yesterday --handle=karpathy
```

部署：改 `wrangler.toml` 的 `FOLLOWING_OF` → `npm run deploy`。不需要建库、不需要迁移。

## 技术栈

- Worker：Hono + Durable Object（内置 SQLite 存储）+ Workers Cron + Workers AI（可选）
- 前端：React 18 + Vite，构建产物由同一个 Worker 托管
- 抓取：fxtwitter API v2（公开、无需凭证）
- 测试：Vitest（含真实接口样例 fixture）

## 目录与约定

- `src/shared/`：日期分桶（一律 Asia/Shanghai）、fxtwitter 响应标准化、类型
- `src/worker/`：路由、Cron 抓取、摘要；存储三件套 `do.ts`（DigestDB）、`db.ts`（D1 风格适配器 + withDb 代理）、`schema.ts`（建表 SQL）
- `src/web/`：React 页面
- `scripts/`：本地抓取 / 补抓 CLI

约定：

- 日期一律用 `src/shared/day.ts` 的 `dayKey/dayRange`，不要手写时区。
- 作者主键是小写 handle，不是 X 的 user id。
- 帖子按 X id 幂等 upsert；评分存在 `ratings`，1–10 整数。
- 业务代码照常写 `env.DB.prepare(...)`；入口用 `withDb(env)` 套一层代理，实际执行在 Durable Object 的 SQLite 上。
- 不提交个人关注列表、`.dev.vars`、`.wrangler/`、`dist/`、`.workbuddy/`。

## 关键约束（改之前先看）

- `/2/profile/<handle>/statuses` **必须带 `with_replies=true`**，否则 500。
- Worker 免费版墙钟 30 秒：单批 3 个博主、18 秒软截止、每页最多 2 页。
- fxtwitter 偶发 404/500（同一 URL 重试就好）：`apiGet` 有退避重试；连续失败会冷却 60 秒。
- 关注列表每 12 小时同步一次，每次只拉一页，游标存在 `meta`。
- 免费版子请求上限 50：不要放大批次或并发。
- 静态资源开着 `run_worker_first = true`，`/api/*` 才不会被 SPA 回退截走。
- 部署用 API Token 时只需要 **Workers 脚本 → 编辑**（本项目的账号 Token 没有 D1 权限，存储已改成 DO，不要退回 D1）。

## 当前状态（2026-12-25）

- 已上线：https://x-digest.rest-reminder-ai.workers.dev （账号 rest-reminder-ai 子域，DO 存储，Cron 每天 00:00–03:59 北京时间每分钟一批）。
- 备用入口（Pages 代理）：https://kuang-x-digest.pages.dev （项目 kuang-x-digest，`src/web/public/_worker.js` 把 /api 转发给上面的 Worker；`npm run deploy:pages`）。注意本机直连 pages.dev 也不稳定（实测 2/6 成功），只是备用。
- 2026-12-25 19:xx 实测：workers.dev 在本机 DNS 被污染（假 IP），pages.dev 可解析但连接时通时断；要稳定不挂 VPN 只能绑自定义域名（账号下暂无 zone）。
- 已设 secret `FETCH_TOKEN`（值在 `.workbuddy/fetch-token.txt`，不入库）；`/api/fetch` 支持 GET 触发后台抓取。
- 本机直接访问 workers.dev 被 DNS 污染，需要开 sing-box 代理或用自定义域名；GitHub 直连也不通，推送走 `.workbuddy/push-github.mjs`（GitHub API）。
- GitHub：https://github.com/kuangketongxue/x-digest（公开）。
- 待办：绑定自定义域名（账号下暂无 zone）；给 `HANDLES` 配兜底名单；验证 00:00 的首次自动 Cron。
