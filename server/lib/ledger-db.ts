/**
 * 财务账本 SQLite 连接层（唯一接触 node:sqlite 的地方）。
 *
 * 设计要点：
 *  - node:sqlite 是 Node >=22.5 的内置实验模块，require 失败时只允许账本功能降级，
 *    绝不拖垮整个服务（调用方通过 probeSqlite() 判断）。
 *  - DatabaseSync 是同步 API；写操作统一经 withWrite() 的 Promise 串行链，
 *    避免两个异步 handler（导入 / 恢复）交错执行。
 *  - WAL 模式下读不阻塞写；恢复需要 close/reopen 连接，必须独占串行链。
 */
import * as fs from 'fs';
import * as path from 'path';
import { cfg, LEDGER_DB_PATH } from '../config';

'use strict';

/** node:sqlite 的结果/参数标量类型；实验模块无完整类型，这里只声明最小必要集合。 */
export type SqlValue = string | number | bigint | Uint8Array | null;

/** prepare().run() / .all() 绑定参数允许的类型（比返回值更宽松，含 undefined）。 */
export type SqlParam = SqlValue | boolean | undefined;

/** 一行查询结果：列名 → 值；具体形状由调用方用泛型 T 指定。 */
export type SqlRow = Record<string, SqlValue>;

/** prepare().run() 返回结果的最小形状。 */
export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

/** node:sqlite 预编译语句的最小必要接口。 */
export interface SqliteStatement {
  all<T extends object = SqlRow>(...params: SqlParam[]): T[];
  get<T extends object = SqlRow>(...params: SqlParam[]): T | undefined;
  run(...params: SqlParam[]): RunResult;
}

/** 连接句柄的最小必要接口（供上层 import type 使用，避免依赖实验模块类型）。 */
export interface DbHandle {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  close(): void;
}

/** DbHandle 的别名，保留给偏好 SqliteDatabase 命名的调用方。 */
export type SqliteDatabase = DbHandle;

/** node:sqlite 模块的最小必要形状：DatabaseSync 构造器 + 可选 backup()。 */
export interface SqliteModule {
  DatabaseSync: new (filePath: string, options?: { readOnly?: boolean }) => DbHandle;
  backup?: (db: DbHandle, dest: string) => Promise<void>;
}

/** probeSqlite() 的缓存结果。 */
export interface SqliteAvailability {
  available: boolean;
  reason: string;
  backup: boolean;
  experimental: boolean;
}

/** 交易表行（transactions）的最小数据形状，供上层按需扩展。 */
export interface TransactionRow extends SqlRow {
  txn_id: number;
  txn_date: string;
  txn_ts: string;
  direction: string;
  income_cent: number;
  expense_cent: number;
  amount_signed_cent: number;
  balance_cent: number;
}

/** 账本通用计数/聚合行（SELECT COUNT/MAX/MIN、PRAGMA 等结果）。 */
export interface LedgerRow extends SqlRow {
  [key: string]: SqlValue;
}

let sqliteMod: SqliteModule | null = null;
let availability: SqliteAvailability | null = null;
let db: DbHandle | null = null;
let writeChain: Promise<unknown> = Promise.resolve();
let restoring = false;

/** 探测 node:sqlite 可用性；模块加载期不抛异常，结果缓存。 */
export function probeSqlite(): SqliteAvailability {
  if (availability) return availability;
  try {
    // eslint-disable-next-line global-require
    sqliteMod = require('node:sqlite') as SqliteModule;
    if (!sqliteMod || typeof sqliteMod.DatabaseSync !== 'function') {
      throw new Error('node:sqlite 未导出 DatabaseSync');
    }
    availability = {
      available: true,
      reason: '',
      backup: typeof sqliteMod.backup === 'function',
      experimental: true,
    };
  } catch (e) {
    const err = e as { message?: string } | null | undefined;
    availability = {
      available: false,
      reason: String((err && err.message) || e),
      backup: false,
      experimental: false,
    };
  }
  return availability;
}

export function openDb(): DbHandle {
  const p = probeSqlite();
  if (!p.available) throw new Error(`node:sqlite unavailable: ${p.reason}`);
  if (!fs.existsSync(LEDGER_DB_PATH)) {
    throw new Error(`账本数据库不存在: ${LEDGER_DB_PATH}`);
  }
  const conn = new sqliteMod!.DatabaseSync(LEDGER_DB_PATH);
  conn.exec('PRAGMA journal_mode=WAL');
  conn.exec(`PRAGMA busy_timeout=${Math.max(100, cfg.ledger.busyTimeoutMs || 5000)}`);
  conn.exec('PRAGMA foreign_keys=ON');
  conn.exec('PRAGMA synchronous=NORMAL');
  return conn;
}

export function getDb(): DbHandle {
  if (!db) db = openDb();
  return db;
}

export function closeDb(): void {
  if (!db) return;
  try {
    db.close();
  } finally {
    db = null;
  }
}

export function reopenDb(): DbHandle {
  closeDb();
  return getDb();
}

/** 串行执行写操作；fn 可以同步也可以 async，返回值原样透传。 */
export function withWrite<T>(fn: (db: DbHandle) => T | Promise<T>): Promise<T> {
  const task = writeChain.then(() => fn(getDb()));
  // 任一任务失败不应打断后续串行链，但错误仍要抛给调用方
  writeChain = task.catch(() => {});
  return task;
}

/** 在单个 IMMEDIATE 事务内执行 fn，异常自动回滚。 */
export function withTransaction<T>(dbConn: DbHandle, fn: (db: DbHandle) => T): T {
  dbConn.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(dbConn);
    dbConn.exec('COMMIT');
    return out;
  } catch (e) {
    try {
      dbConn.exec('ROLLBACK');
    } catch {
      /* 回滚失败不覆盖原始异常 */
    }
    throw e;
  }
}

export function all<T extends object = SqlRow>(sql: string, ...params: SqlParam[]): T[] {
  return getDb().prepare(sql).all<T>(...params);
}

export function get<T extends object = SqlRow>(sql: string, ...params: SqlParam[]): T | undefined {
  return getDb().prepare(sql).get<T>(...params);
}

export function run(sql: string, ...params: SqlParam[]): RunResult {
  return getDb().prepare(sql).run(...params);
}

export function isRestoring(): boolean {
  return restoring;
}

export function setRestoring(v: unknown): void {
  restoring = Boolean(v);
}

/** 主库路径与伴生 WAL/SHM 文件（恢复换库前需要清理）。 */
export function dbSideFiles(): string[] {
  return [LEDGER_DB_PATH, `${LEDGER_DB_PATH}-wal`, `${LEDGER_DB_PATH}-shm`];
}

export function dbDir(): string {
  return path.dirname(LEDGER_DB_PATH);
}

export function getSqliteModule(): SqliteModule {
  probeSqlite();
  return sqliteMod as SqliteModule;
}

export { LEDGER_DB_PATH };
