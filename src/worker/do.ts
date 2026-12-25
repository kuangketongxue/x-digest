import { SCHEMA } from "./schema";

interface ExecResult {
  rows: Record<string, unknown>[];
  changes: number;
}

/**
 * 整个站点的数据库：一个名为 x-digest 的 Durable Object，内部是 SQLite。
 * Worker 通过 /rpc 把 SQL 发进来执行，因此不需要 D1 的任何权限。
 */
export class DigestDB {
  private ctx: any;

  constructor(ctx: any, _env: unknown) {
    this.ctx = ctx;
    for (const ddl of SCHEMA) ctx.storage.sql.exec(ddl);
  }

  async fetch(req: Request): Promise<Response> {
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
    const body = (await req.json()) as {
      op: "exec" | "batch";
      statements: { sql: string; params: unknown[] }[];
    };

    if (body.op === "batch") {
      const results: ExecResult[] = [];
      this.ctx.storage.transactionSync(() => {
        for (const s of body.statements) results.push(this.execOne(s.sql, s.params));
      });
      return Response.json({ results });
    }

    return Response.json(this.execOne(body.statements[0].sql, body.statements[0].params));
  }

  private execOne(sql: string, params: unknown[]): ExecResult {
    const cursor = this.ctx.storage.sql.exec(sql, ...params);
    const rows = cursor.toArray() as Record<string, unknown>[];
    return { rows, changes: Number(cursor.rowsWritten ?? 0) };
  }
}
