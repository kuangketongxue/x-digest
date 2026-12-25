# X 日报 · 昨日所关注

每天自动把你 **在 X 上关注的人** 前一天发的帖子收进一个网页，你可以给每条帖子打 1–10 分。
全部跑在 Cloudflare 免费额度内：**不需要服务器、不需要 X 开发者账号、不需要 Cookie、不需要 D1，长期 0 成本**。

- 抓取：[fxtwitter API v2](https://docs.fxembed.com/api/introduction/)（公开接口，无需登录）
- 定时：Cloudflare Workers Cron Trigger，每天北京时间 00:00–04:00 每分钟处理一批（每批 3 个博主）
- 存储：一个 Durable Object 内置的 SQLite（`DigestDB`），随 Worker 一起部署，不用另建数据库
- 前端：React + Vite，构建后由同一个 Worker 托管
- 摘要：Workers AI（可选；不可用时自动退化为摘录）

```
Cron(每分钟) → 抓取器 → fxtwitter API
                  ↓
       Durable Object（SQLite） ← 读写 ← Worker API ← React 前端
```

## 本地跑起来

```bash
npm install
npm run build               # 构建前端到 dist/web
npm run dev                 # 启动 Worker，http://127.0.0.1:8787
```

另开一个终端，抓一天数据塞进本地库：

```bash
npm run fetch -- --day=yesterday --following=你的用户名 --push=http://127.0.0.1:8787
```

浏览器打开 <http://127.0.0.1:8787>。也可以只抓几个博主：

```bash
npm run fetch -- --day=2026-12-21 --handle=karpathy,Cloudflare --out=posts.json
```

## 部署到自己的 Cloudflare

前置：有 Cloudflare 账号（免费版即可），装了 Node 18+。

```bash
# 1. 登录（浏览器授权一次）；也可以用 CLOUDFLARE_API_TOKEN 环境变量
npx wrangler login

# 2. 改成你的用户名
#    wrangler.toml → [vars] FOLLOWING_OF = "你的用户名"

# 3. 构建 + 部署
npm run deploy
```

部署后打开 `https://x-digest.<你的子域名>.workers.dev`。存储会自动初始化，不需要建库、不需要迁移。

首次部署后的当天午夜，Cron 会自动开始抓取；也可以手动触发一次（`?token=` 仅在设了 `FETCH_TOKEN` 时需要）：

```bash
curl "https://x-digest.<子域名>.workers.dev/api/fetch?day=2026-12-21"
```

> 用 API Token 部署时，权限只需要 **Workers 脚本 → 编辑**，不需要 D1、不需要 KV。

### 可选：pages.dev 备用入口

`src/web/public/_worker.js` 是 Cloudflare Pages 高级模式入口：静态页面由 Pages 提供，
`/api/*` 在服务端转发给上面部署的 Worker，多一个 `https://<项目名>.pages.dev` 地址：

```bash
npx wrangler pages project create 你的项目名 --production-branch main
npx wrangler pages deploy dist/web --project-name 你的项目名 --branch main
```

`API_ORIGIN` 默认指向作者的 Worker，可在 Pages 环境变量里覆盖成你自己的 Worker 地址。
（`src/web/public/_worker.js` 里的 `DEFAULT_API_ORIGIN` 也需要改成你的。）

### 可选：只让自己能访问

在 Cloudflare Zero Trust 里给 `*.workers.dev` 或自定义域名开 **Access**（邮箱验证码，免费），
整站（包括 `/api`）就都有了登录保护。代码里不需要改任何东西。

### 可选：保护补抓接口

```bash
npx wrangler secret put FETCH_TOKEN
```

之后 `/api/fetch`、`/api/ingest` 需要请求头 `x-fetch-token`（或 `?token=`）。
页面上的评分接口不受影响。

## 抓取是怎么工作的

1. **关注列表**：每 12 小时读一次 `/2/profile/<你>/following`，把博主写进 `authors`；每次只拉一页，游标存 `meta`。
   今天新关注的人，最晚明天就会进日报；取关的人不会删历史帖子。
2. **每日任务**：每次抓取都为「当前所有博主」在 `fetch_tasks` 里补一行待抓任务（`INSERT OR IGNORE`，不会重置已有进度）。
3. **分批抓**：Cron 每分钟认领 3 个博主，调 `/2/profile/<handle>/statuses?since=…&with_replies=true&groupthreads=true`，
   最多翻 2 页，只保留落在北京时间 00:00–24:00 的帖子。单批有 18 秒软截止，避免撞上 Worker 免费版 30 秒墙钟。
4. **过滤**：默认收原创、引用、自己回复自己的串推；排除纯转推和回复别人。可以在 `normalize.ts` 改。
5. **幂等**：帖子按 X id `UPDATE`，重复抓不会产生重复行。
6. **限流**：fxtwitter 偶发 404/500 会自动重试；连续失败会冷却 60 秒，下一轮继续。

> 注意：`/2/profile/<handle>/statuses` 实测**必须带 `with_replies=true`**，否则返回 500。
> 代码里已经固定带上，不要删。

## 打分

- 每条帖子右下角 10 根竖条，点第 n 根就是 n 分；再点同一根取消。
- 键盘：`1`–`9`、`0`（10 分）、`J`/`K` 上下移动。
- 筛选：只看未评分、按博主、按分数、按点赞、搜索正文。
- 统计页：分数分布、博主平均分、已评数量。
- 数据都在 Durable Object 的 `ratings` 表里。

## AI 摘要

每天 01:30 和 03:00（北京时间）各生成一次「昨日摘要」，存在 `digests` 表；页面上也可以点「重新生成」。

- 默认模型：`@cf/meta/llama-3.1-8b-instruct`，可用 `AI_MODEL` 变量改。
- 启用方式：在 `wrangler.toml` 末尾取消 `[ai]` 那三行的注释，然后重新 `npm run deploy`（需要 Token 带 Workers AI 权限）。
- Workers AI 免费额度用完或绑定不存在时，自动退化为「按点赞数摘录」，页面顶部会标「昨日摘录」。

## 项目结构

```
src/shared/     日期分桶、fxtwitter 响应标准化、类型
src/worker/     Hono 路由、Cron 抓取、Durable Object 存储、Workers AI 摘要
src/web/        React 页面（时间线 / 统计）
scripts/        本地抓取与补抓 CLI
tests/          单元测试（含真实接口样例）
```

## 开发

```bash
npm test            # vitest
npm run build       # 只构建前端
npx wrangler deploy # 部署（会先用 dist/web 作为静态资源）
```

## 已知边界

- 只支持单人使用，没有账号体系；靠 Cloudflare Access 保护。
- 抓取依赖 fxtwitter 这个第三方公开服务；它挂了或改字段，抓取会失败，页面顶部会提示，修 `src/shared/normalize.ts` 即可。
- 关注列表如果被设为不可见，会读不到；在 `wrangler.toml` 的 `HANDLES` 里写一份名单兜底。
- 单日单个博主最多收 80 条（`maxPerAuthor`），防止刷屏刷满页面。
- Durable Object SQLite 的免费额度：每天 10 万次请求、5GB 存储，个人使用绰绰有余。

## 开源与合规

MIT License。请**只用于个人阅读自己关注的内容**，不要拿去做公开的数据服务、转售或大规模抓取。
X 的内容版权归原作者，抓取与展示请遵守 X 的服务条款和你所在地区的法律。
项目不含任何凭证，部署密钥由你自己管理。

## License

MIT
