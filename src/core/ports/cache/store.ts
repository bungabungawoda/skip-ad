import type { Segment } from "../../plugin/types";
import type { AnalysisResult } from "../../analysis/types";
import type { VideoKey } from "../../plugin/types";
import { videoKeyString } from "../../lib/video-key";
import { errorText } from "../../lib/error";
import { logWarn } from "../../lib/log";
import { createSerializedQueue } from "../serialized-queue";

export interface CacheEntry {
  result: AnalysisResult;
  createdAt: number;
}

export interface CacheStore {
  get(key: string): Promise<CacheEntry | null>;
  set(key: string, entry: CacheEntry): Promise<void>;
  /** 返回是否成功删掉缓存数据和索引；重新分析据此决定要不要继续。 */
  delete(key: string): Promise<boolean>;
  /** 返回是否成功清掉缓存数据和索引。 */
  clear(): Promise<boolean>;
  /** 清掉超出大小上限的最旧条目，返回删掉的条数。 */
  trim(): Promise<number>;
}

export const CACHE_PREFIX = "skipad-cache:";
/** 索引键：cacheKey → 创建时间与占用字节数。清理靠它，不必扫整个 storage。 */
export const CACHE_INDEX_KEY = "skipad-cache-index";
/** 缓存格式版本。旧版写入过完整分析结果，首次启动时整批清掉。 */
export const CACHE_FORMAT_KEY = "skipad-cache-format";
export const CACHE_FORMAT_VERSION = 2;
export const CACHE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * 缓存键最终形态：
 * site / videoId / partId / analyzerId / analyzerVersion / model / promptVersion。
 * 用户改写的类型描述通过 effectivePromptVersion 折进 promptVersion。
 * 字幕与弹幕不参与键，同一条视频只保留一份分析结果。
 */
export function makeCacheKey(input: {
  key: VideoKey;
  analyzerId: string;
  analyzerVersion: string;
  model: string;
  promptVersion: string;
}): string {
  return `${videoKeyString(input.key)}:${input.analyzerId}:${input.analyzerVersion}:${input.model}:${input.promptVersion}`;
}

export interface StorageAreaLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

interface CacheIndexEntry {
  createdAt: number;
  bytes: number;
}

type CacheIndex = Record<string, CacheIndexEntry>;

function isCacheEntry(value: unknown): value is CacheEntry {
  if (typeof value !== "object" || value === null) return false;
  const record = value as { result?: unknown; createdAt?: unknown };
  return (
    typeof record.createdAt === "number" &&
    Number.isFinite(record.createdAt) &&
    typeof record.result === "object" &&
    record.result !== null
  );
}

/** 索引必须是数字字段完整的表才可信；坏了就整批重建，避免留下算不进上限的孤儿条目。 */
function readIndex(value: unknown): CacheIndex | null {
  if (typeof value !== "object" || value === null) return null;
  const out: CacheIndex = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) return null;
    const record = raw as { createdAt?: unknown; bytes?: unknown };
    if (
      typeof record.createdAt !== "number" ||
      !Number.isFinite(record.createdAt) ||
      typeof record.bytes !== "number" ||
      !Number.isFinite(record.bytes) ||
      record.bytes < 0
    ) {
      return null;
    }
    out[key] = { createdAt: record.createdAt, bytes: record.bytes };
  }
  return out;
}

/** 只保留复用所需的字段：原始证据和说明不落盘，避免缓存随视频数量变大。 */
function compactSegment(segment: Segment): Segment {
  return {
    start: segment.start,
    end: segment.end,
    kind: segment.kind,
    confidence: segment.confidence,
    evidence: [],
    reason: "",
    ...(segment.families ? { families: [...segment.families] } : {}),
    ...(segment.status ? { status: segment.status } : {})
  };
}

function compactResult(result: AnalysisResult): AnalysisResult {
  return {
    videoKey: result.videoKey,
    video: result.video,
    ...(result.source ? { source: result.source } : {}),
    ...(result.reviewed ? { reviewed: true } : {}),
    mode: result.mode,
    segments: result.segments.map(compactSegment),
    warnings: result.warnings.map((warning) => ({
      code: warning.code,
      message: warning.message
    })),
    durationSec: result.durationSec
  };
}

const encoder = new TextEncoder();

function byteSize(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

/**
 * 分析结果缓存：长期保存，总占用不超过 2 MB，超过后按创建时间删掉最旧的结果。
 *
 * 只落盘视频标识、片段区间和判定所需的最小字段；字幕、弹幕、证据原文与理由
 * 都不进缓存。设置页可以随时手动清空。
 */
export function createStorageCache(
  area: StorageAreaLike,
  options: { maxBytes?: number } = {}
): CacheStore {
  const maxBytes = options.maxBytes ?? CACHE_MAX_BYTES;
  const storageKey = (key: string): string => `${CACHE_PREFIX}${key}`;
  /** 索引的串行读改写：两个标签页同时写缓存时不能互相覆盖。 */
  const serialize = createSerializedQueue();
  /** 索引只在后台 Service Worker 里维护，一个进程一份内存副本。 */
  let index: CacheIndex | null = null;

  const indexBytes = (value: CacheIndex): number => {
    let total = byteSize(value) + byteSize(CACHE_INDEX_KEY) + byteSize(CACHE_FORMAT_KEY);
    for (const [key, entry] of Object.entries(value)) {
      total += entry.bytes + byteSize(key);
    }
    return total;
  };

  const commitIndex = async (next: CacheIndex): Promise<void> => {
    await area.set({
      [CACHE_INDEX_KEY]: next,
      [CACHE_FORMAT_KEY]: CACHE_FORMAT_VERSION
    });
    index = next;
  };

  /** 删除旧格式或索引损坏时的全部缓存数据，再建一份空索引。 */
  const resetStorage = async (): Promise<CacheIndex> => {
    const stored = await area.get(null);
    const keys = Object.keys(stored).filter(
      (key) => key.startsWith(CACHE_PREFIX) || key === CACHE_INDEX_KEY
    );
    if (keys.length > 0) await area.remove(keys);
    const empty: CacheIndex = {};
    await commitIndex(empty);
    return empty;
  };

  const ensureIndex = async (): Promise<CacheIndex> => {
    if (index) return index;
    const stored = await area.get([CACHE_INDEX_KEY, CACHE_FORMAT_KEY]);
    if (stored[CACHE_FORMAT_KEY] !== CACHE_FORMAT_VERSION) {
      index = await resetStorage();
      return index;
    }
    const parsed = readIndex(stored[CACHE_INDEX_KEY]);
    if (!parsed) {
      index = await resetStorage();
      return index;
    }
    index = parsed;
    return index;
  };

  const dropFromIndex = async (keys: string[]): Promise<void> => {
    const current = await ensureIndex();
    const next = { ...current };
    let changed = false;
    for (const key of keys) {
      if (key in next) {
        delete next[key];
        changed = true;
      }
    }
    if (changed) await commitIndex(next);
  };

  /** 按最旧优先删除，直到索引和数据都回到上限以内。 */
  const enforceLimit = async (
    current: CacheIndex,
    protectedKey?: string
  ): Promise<{ next: CacheIndex; removed: number }> => {
    const next = { ...current };
    if (indexBytes(next) <= maxBytes) return { next, removed: 0 };

    const oldest = Object.entries(next)
      .filter(([key]) => key !== protectedKey)
      .sort(
        ([leftKey, left], [rightKey, right]) =>
          left.createdAt - right.createdAt || leftKey.localeCompare(rightKey)
      );
    const removed: string[] = [];
    for (const [key] of oldest) {
      delete next[key];
      removed.push(key);
      if (indexBytes(next) <= maxBytes) break;
    }
    // 单条就超过上限时，连刚写入的这条也删掉，缓存不能突破硬上限。
    if (protectedKey && protectedKey in next && indexBytes(next) > maxBytes) {
      delete next[protectedKey];
      removed.push(protectedKey);
    }
    if (removed.length > 0) await area.remove(removed.map(storageKey));
    return { next, removed: removed.length };
  };

  return {
    async get(key) {
      const cacheKey = storageKey(key);
      try {
        await ensureIndex();
        const stored = await area.get(cacheKey);
        const entry = stored[cacheKey];
        return isCacheEntry(entry) ? entry : null;
      } catch (error) {
        // 缓存是可选加速层：storage 不可用时按未命中处理，不能让分析整体失败。
        logWarn("缓存读取失败，按未命中继续", { cacheKey, error: errorText(error) });
        return null;
      }
    },
    async set(key, entry) {
      await serialize(async () => {
        try {
          const current = { ...(await ensureIndex()) };
          const storedEntry: CacheEntry = {
            result: compactResult(entry.result),
            createdAt: entry.createdAt
          };
          current[key] = {
            createdAt: entry.createdAt,
            bytes: byteSize(storageKey(key)) + byteSize(storedEntry)
          };
          // 条目与索引一次写入：两个键同一次 storage.set，不会只写一半。
          await area.set({
            [storageKey(key)]: storedEntry,
            [CACHE_INDEX_KEY]: current
          });
          const trimmed = await enforceLimit(current, key);
          await commitIndex(trimmed.next);
        } catch (error) {
          logWarn("缓存写入失败，结果仍可用", {
            cacheKey: storageKey(key),
            error: errorText(error)
          });
        }
      });
    },
    async delete(key) {
      return serialize(async () => {
        try {
          await area.remove(storageKey(key));
          await dropFromIndex([key]);
          return true;
        } catch (error) {
          logWarn("缓存删除失败", { cacheKey: storageKey(key), error: errorText(error) });
          return false;
        }
      });
    },
    async clear() {
      return serialize(async () => {
        try {
          const stored = await area.get(null);
          const keys = Object.keys(stored).filter(
            (key) => key.startsWith(CACHE_PREFIX) || key === CACHE_INDEX_KEY
          );
          if (keys.length > 0) await area.remove(keys);
          await commitIndex({});
          return true;
        } catch (error) {
          logWarn("缓存清空失败", errorText(error));
          return false;
        }
      });
    },
    async trim() {
      try {
        return await serialize(async () => {
          const current = await ensureIndex();
          const trimmed = await enforceLimit(current);
          if (trimmed.removed > 0) await commitIndex(trimmed.next);
          return trimmed.removed;
        });
      } catch (error) {
        logWarn("缓存大小清理失败", errorText(error));
        return 0;
      }
    }
  };
}
