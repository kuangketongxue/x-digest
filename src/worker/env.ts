export interface Env {
  DB: D1Database;
  /** Durable Object：真正存数据的 SQLite（env.DB 由 withDb 代理到它） */
  DIGEST_DO?: any;
  ASSETS: Fetcher;
  AI?: Ai;
  /** 抓谁的关注列表，例如 kuangketongxue */
  FOLLOWING_OF?: string;
  /** 备用：逗号分隔的 handle 名单（关注列表读不到时用） */
  HANDLES?: string;
  /** 外部抓取/补抓接口的令牌；留空则不校验 */
  FETCH_TOKEN?: string;
  /** Workers AI 模型，留空用默认 */
  AI_MODEL?: string;
  /** 每天每批处理多少个博主 */
  BATCH_SIZE?: string;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean; meta?: unknown }>;
  run(): Promise<{ success?: boolean; meta?: unknown }>;
}

export interface Fetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface Ai {
  run(model: string, input: unknown): Promise<any>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}
