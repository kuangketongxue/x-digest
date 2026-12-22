// 本地/远程快速补抓：反复调用 /api/fetch 直到某天没有待抓任务
// 用法：node scripts/seed-local.mjs [day] [baseUrl]
const day = process.argv[2] || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const base = process.argv[3] || "http://127.0.0.1:8787";

let total = 0;
for (let i = 0; i < 120; i++) {
  const res = await fetch(`${base}/api/fetch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ day }),
  });
  if (!res.ok) {
    console.error("HTTP", res.status, await res.text());
    break;
  }
  const s = await res.json();
  total += s.posts || 0;
  console.log(`#${i} done=${s.done} posts=${s.posts} pending=${s.pending} failed=${s.failed} errors=${s.errors?.length ?? 0}`);
  if (!s.pending) break;
}
console.log(`完成，共 ${total} 条（${day}）`);
