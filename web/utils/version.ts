/**
 * 构建期版本信息：由 vite.config.ts 的 define 注入为字符串字面量
 * （版本号取 package.json，commit 取构建时的 git HEAD）。
 * 仅前端（Vite 管线）可用；服务端版本经 /api/version 单独提供。
 */
declare const __WD_VERSION__: string;
declare const __WD_COMMIT__: string;
declare const __WD_BUILD_TIME__: string;

/** 应用版本号（package.json 的 version） */
export const APP_VERSION: string = __WD_VERSION__;

/** 构建时最后一次 commit 的短 id（非 git 环境构建为空串） */
export const GIT_COMMIT: string = __WD_COMMIT__;

/** 前端构建时间（ISO 8601，构建配置求值时刻；dev 下为 Vite 启动时刻） */
export const BUILD_TIME: string = __WD_BUILD_TIME__;
