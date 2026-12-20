/**
 * 后端共享类型声明。
 *
 * zero-dependency 约定不变：这里只放 TypeScript 编译期类型，不产生任何运行时代码，
 * 也不引入第三方依赖。`import type` 在编译后会被完全擦除。
 * 各业务模块的文件内私有 interface 仍就近声明（见 AGENTS.md：类型尽量内联）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/** HTTP 请求 / 响应统一别名，避免各模块重复写完整类型名 */
export type Req = IncomingMessage;
export type Res = ServerResponse;

/** 任意 JSON 值（响应体、解析后的配置片段等） */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** JSON 对象形态的请求体；字段在业务侧按需断言 */
export interface JsonObject {
  [key: string]: unknown;
}

/** 解析后的 Cookie 键值表 */
export type Cookies = Record<string, string>;

/** 统一错误响应体（前后端契约） */
export interface ApiError {
  error: string;
}

/** 统一成功响应体 */
export interface ApiOk {
  ok: true;
}

/** JWT payload：exp/iat 单位秒；dfp/pwd 仅「记住密码」会话携带 */
export interface JwtPayload {
  sub: string;
  iat: number;
  exp: number;
  dfp?: string;
  pwd?: string;
  [key: string]: unknown;
}

/** 可写入 HTTP 响应的 body 类型 */
export type ResponseBody = string | Buffer | Uint8Array | JsonValue | object;
