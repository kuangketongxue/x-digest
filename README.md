# X 日报 · 昨日所关注

每天自动把你 **在 X 上关注的人** 前一天发的帖子收进一个网页，你可以给每条帖子打 1–10 分。
全部跑在 Cloudflare 免费额度内：**不需要服务器、不需要 X 开发者账号、不需要 Cookie，长期 0 成本**。

- 抓取：[fxtwitter API v2](https://docs.fxembed.com/api/introduction/)（公开接口，无需登录）
- 定时：Cloudflare Workers Cron Trigger，每天北京时间 00:00–04:00 每 2 分钟处理一批
- 存储：Cloudflare D1（SQLite）
- 前端：React + Vite，构建后由同一个 Worker 托管
- 摘要：Workers AI（免费额度；不可用时自动退化为摘录）

```
Cron(每2分钟) → 抓取器 → fxtwitter API
                    ↓
                 D1 数据库  ← 读写 ← Worker API ← React 前端
```

## 本地跑起来

```bash
npm install
npm run db:migrate          # 建本地 D1 表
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

前置：有 Cloudflare 账号，装了 Node 18+。

```bash
# 1. 登录（浏览器授权一次）
npx wrangler login

# 2. 建数据库，把输出的 database_id 填进 wrangler.toml
npx wrangler d1 create x-digest-db

# 3. 建表
npx wrangler d1 migrations apply x-digest-db

# 4. 改成你的用户名
#    wrangler.toml → [vars] FOLLOWING_OF = "你的用户名"

# 5. 构建 + 部署
npm run deploy
```

部署后打开 `https://x-digest.<你的子域名>.workers.dev`。

首次部署后的当天午夜，Cron 会自动开始抓取；也可以手动触发一次：

```bash
curl -X POST https://x-digest.<子域名>.workers.dev/api/fetch \
  -H "content-type: application/json" \
  -d '{"day":"2026-12-21"}'
```

### 可选：只让自己能访问

在 Cloudflare Zero Trust 里给 `*.workers.dev` 或自定义域名开 **Access**（邮箱验证码，免费），
整站（包括 `/api`）就都有了登录保护。代码里不需要改任何东西。

### 可选：保护补抓接口

在 Worker 里加一个 secret：

```bash
npx wrangler secret put FETCH_TOKEN
```

之后 `/api/fetch`、`/api/ingest` 需要请求头 `x-fetch-token`（或 `?token=`）。
页面上的评分接口不受影响，因为整站已经在 Access 后面。

## 抓取是怎么工作的

1. **关注列表**：每 12 小时读一次 `/2/profile/<你>/following`，把博主写进 `authors`。
   所以今天新关注的人，最晚明天就会进日报；取关的人不会删历史帖子。
2. **每日任务**：每天为「当前所有博主」在 `fetch_tasks` 里补一行待抓任务（`INSERT OR IGNORE`，不会重置已有进度）。
3. **分批抓**：Cron 每分钟认领 3 个博主，调 `/2/profile/<handle>/statuses?since=…&with_replies=true&groupthreads=true`，
   最多翻 2 页，只保留落在北京时间 00:00–24:00 的帖子。单批有 18 秒软截止，避免撞上 Worker 免费版 30 秒墙钟。
4. **过滤**：默认收原创、引用、自己回复自己的串推；排除纯转推和回复别人。可以在 `normalize.ts` 改。
5. **幂等**：帖子按 X id `ON CONFLICT` 更新，重复抓不会产生重复行。
6. **限流**：遇到 429/403 会把任务退回队列，下一轮（2 分钟后）继续。

> 注意：`/2/profile/<handle>/statuses` 实测**必须带 `with_replies=true`**，否则返回 500。
> 代码里已经固定带上，不要删。

## 打分

- 每条帖子右下角 10 根竖条，点第 n 根就是 n 分；再点同一根取消。
- 键盘：`1`–`9`、`0`（10 分）、`J`/`K` 上下移动、`R` 无绑定（用页面「刷新」）。
- 筛选：只看未评分、按博主、按分数、按点赞、搜索正文。
- 统计页：分数分布、博主平均分、已评数量。
- 数据都在 `ratings` 表，随时可以导出：

```bash
npx wrangler d1 execute x-digest-db --remote --command "SELECT * FROM ratings" --json > ratings.json
```

## AI 摘要

每天 01:30 和 03:00（北京时间）各生成一次「昨日摘要」，存在 `digests` 表；
页面上也可以点「重新生成」。

- 默认模型：`@cf/meta/llama-3.1-8b-instruct`，可用 `AI_MODEL` 变量改。
- 启用方式：在 `wrangler.toml` 末尾取消 `[ai]` 那三行的注释，然后重新 `npm run deploy`。
- Workers AI 免费额度用完或绑定不存在时，自动退化为「按点赞数摘录」，页面顶部会标「昨日摘录」。
- 想彻底关掉 AI：把 `AI_MODEL` 设成空字符串之外的不存在模型即可，或直接删掉 `POST /api/digest` 的调用。

## 备份

D1 数据可以随时导出：

```bash
npx wrangler d1 export x-digest-db --remote --output=backup.sql
```

## 项目结构

```
src/shared/     日期分桶、fxtwitter 响应标准化、类型
src/worker/     Hono 路由、Cron 抓取、D1 读写、Workers AI 摘要
src/web/        React 页面（时间线 / 统计）
migrations/     D1 建表 SQL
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

## 开源与合规

MIT License。请**只用于个人阅读自己关注的内容**，不要拿去做公开的数据服务、转售或大规模抓取。
X 的内容版权归原作者，抓取与展示请遵守 X 的服务条款和你所在地区的法律。
项目不含任何凭证，部署密钥由你自己管理。

## License

MIT
