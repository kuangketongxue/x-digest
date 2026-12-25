import type { Env } from "./env";

interface ExecResult {
  rows: any[];
  changes: number;
}

/** 把 Durable Object 的 SQLite 包装成和 D1 一样的 prepare/bind/all/first/run/batch 接口 */
class DoStmt {
  constructor(
    private db: DoDB,
    public sql: string,
    public params: unknown[] = [],
  ) {}

  bind(...values: unknown[]) {
    return new DoStmt(this.db, this.sql, values);
  }

  async all<T = any>(): Promise<{ results: T[]; success: boolean }> {
    const r = await this.db.exec(this.sql, this.params);
    return { results: r.rows as T[], success: true };
  }

  async first<T = any>(_colName?: string): Promise<T | null> {
    const r = await this.all<T>();
    return (r.results[0] ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: { changes: number } }> {
    const r = await this.db.exec(this.sql, this.params);
    return { success: true, meta: { changes: r.changes } };
  }
}

export class DoDB {
  private stub: any;

  constructor(ns: any) {
    this.stub = ns.get(ns.idFromName("x-digest"));
  }

  prepare(sql: string) {
    return new DoStmt(this, sql);
  }

  async exec(sql: string, params: unknown[]): Promise<ExecResult> {
    return this.call({ op: "exec", statements: [{ sql, params }] });
  }

  async batch(stmts: DoStmt[]): Promise<unknown[]> {
    const r = await this.call({
      op: "batch",
      statements: stmts.map((s) => ({ sql: s.sql, params: s.params })),
    });
    return r.results ?? [];
  }

  private async call(payload: unknown): Promise<any> {
    const res = await this.stub.fetch("https://do/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`DO rpc ${res.status}: ${await res.text()}`);
    return res.json();
  }
}

/** 给 env 套一层代理，让所有 env.DB.prepare(...) 的代码原样跑在 Durable Object 上 */
export function withDb(env: Env): Env {
  if (!env.DIGEST_DO) return env;
  const db = new DoDB(env.DIGEST_DO);
  return new Proxy(env as any, {
    get(target, prop) {
      if (prop === "DB") return db;
      return target[prop];
    },
  }) as Env;
}
