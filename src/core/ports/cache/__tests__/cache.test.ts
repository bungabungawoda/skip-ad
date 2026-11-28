import { describe, expect, it, vi } from "vitest";
import {
  CACHE_FORMAT_KEY,
  CACHE_FORMAT_VERSION,
  CACHE_INDEX_KEY,
  CACHE_PREFIX,
  createStorageCache,
  makeCacheKey,
  type CacheEntry
} from "../store";
import type { AnalysisResult } from "../../../analysis/types";
import type { VideoKey } from "../../../plugin/types";
import { createMemoryStorageArea } from "../../../../../tests/helpers/memory-storage";

function result(bvid = "BVSynthetic001"): AnalysisResult {
  const video: VideoKey = { site: "bilibili", videoId: bvid, partId: "1" };
  return {
    videoKey: bvid,
    video,
    mode: "full",
    segments: [],
    warnings: [],
    durationSec: 0
  };
}

function entry(createdAt = 0): CacheEntry {
  return { result: result(), createdAt };
}

function indexOf(data: Map<string, unknown>): Record<string, { createdAt: number; bytes: number }> {
  return data.get(CACHE_INDEX_KEY) as Record<string, { createdAt: number; bytes: number }>;
}

const encoder = new TextEncoder();
const bytes = (value: unknown): number => encoder.encode(JSON.stringify(value)).byteLength;

/** 和 store 的计费口径一致：索引本身、索引键名、缓存条目及其在索引里的键名。 */
function totalBytes(index: Record<string, { createdAt: number; bytes: number }>): number {
  let total =
    bytes({ [CACHE_INDEX_KEY]: index, [CACHE_FORMAT_KEY]: CACHE_FORMAT_VERSION }) +
    bytes(CACHE_INDEX_KEY) +
    bytes(CACHE_FORMAT_KEY);
  for (const [key, entry] of Object.entries(index)) {
    total += entry.bytes + bytes(key);
  }
  return total;
}

describe("cache store", () => {
  it("builds stable cache keys", () => {
    expect(
      makeCacheKey({
        key: { site: "bilibili", videoId: "BVSynthetic001", partId: "2" },
        analyzerId: "bilibili",
        analyzerVersion: "1",
        model: "m",
        promptVersion: "v1"
      })
    ).toBe("bilibili:BVSynthetic001:2:bilibili:1:m:v1");
  });

  it("stores, deletes, and clears storage entries", async () => {
    const area = createMemoryStorageArea();
    const cache = createStorageCache(area);
    await cache.set("k", entry());
    expect(await cache.get("k")).not.toBeNull();
    await cache.delete("k");
    expect(await cache.get("k")).toBeNull();
    await cache.set("k2", entry());
    await cache.clear();
    expect(await cache.get("k2")).toBeNull();
  });

  it("结果长期保存，不再随时间过期", async () => {
    const area = createMemoryStorageArea();
    const cache = createStorageCache(area);
    await cache.set("k", entry(0));
    // createdAt 是很久以前也不影响读取；只有手动清除或大小淘汰才删除。
    expect(await cache.get("k")).toMatchObject({ createdAt: 0 });
  });

  it("扩展重载后新建缓存实例仍能读到同一份 storage 里的结果", async () => {
    const area = createMemoryStorageArea();
    const beforeReload = createStorageCache(area);
    await beforeReload.set("k", entry(1));

    // 重载会重建 Service Worker 和缓存实例，并执行一次启动清理。
    const afterReload = createStorageCache(area);
    await afterReload.trim();
    expect(await afterReload.get("k")).toMatchObject({ createdAt: 1 });
  });

  it("只保存视频标识与广告区间所需字段，不落盘证据和理由", async () => {
    const area = createMemoryStorageArea();
    const cache = createStorageCache(area);
    const verbose = result();
    verbose.segments = [
      {
        start: 10,
        end: 20,
        kind: "sponsor",
        confidence: 0.9,
        evidence: ["真实字幕证据不应进缓存"],
        reason: "详细判定理由不应进缓存",
        families: ["ad_word"],
        status: "closed"
      }
    ];
    await cache.set("k", { result: verbose, createdAt: 1 });

    const stored = area.data.get(`${CACHE_PREFIX}k`) as CacheEntry;
    expect(stored.result.segments[0]).toEqual({
      start: 10,
      end: 20,
      kind: "sponsor",
      confidence: 0.9,
      evidence: [],
      reason: "",
      families: ["ad_word"],
      status: "closed"
    });
    expect(JSON.stringify(stored)).not.toContain("真实字幕证据");
    expect(JSON.stringify(stored)).not.toContain("详细判定理由");
  });

  it("首次使用新版缓存时清掉旧格式条目", async () => {
    const area = createMemoryStorageArea();
    area.data.set(`${CACHE_PREFIX}legacy`, entry());
    area.data.set(CACHE_INDEX_KEY, { legacy: 0 });

    const cache = createStorageCache(area);
    expect(await cache.get("legacy")).toBeNull();
    expect(area.data.has(`${CACHE_PREFIX}legacy`)).toBe(false);
    expect(area.data.get(CACHE_FORMAT_KEY)).toBe(CACHE_FORMAT_VERSION);
  });

  it("超过上限时删掉最旧的条目，把空间留给新结果", async () => {
    const area = createMemoryStorageArea();
    const seed = createStorageCache(area, { maxBytes: 1_000_000 });
    await seed.set("a", entry(1));
    await seed.set("b", entry(2));
    const twoEntries = totalBytes(indexOf(area.data));

    const cache = createStorageCache(area, { maxBytes: twoEntries + 20 });
    await cache.set("c", entry(3));
    expect(await cache.get("a")).toBeNull();
    expect(await cache.get("b")).not.toBeNull();
    expect(await cache.get("c")).not.toBeNull();
  });

  it("单条结果本身就超过上限时不写入", async () => {
    const area = createMemoryStorageArea();
    const cache = createStorageCache(area, { maxBytes: 50 });
    await cache.set("k", entry());
    expect(await cache.get("k")).toBeNull();
    expect(indexOf(area.data)).toEqual({});
  });

  it("trim 在启动时清掉超过上限的旧条目", async () => {
    const area = createMemoryStorageArea();
    const seed = createStorageCache(area, { maxBytes: 1_000_000 });
    await seed.set("a", entry(1));
    await seed.set("b", entry(2));
    const sizes = indexOf(area.data);
    const withoutOldest = totalBytes(indexOf(area.data)) - sizes.a!.bytes - bytes("a") + 20;

    const cache = createStorageCache(area, { maxBytes: withoutOldest });
    expect(await cache.trim()).toBe(1);
    expect(await cache.get("a")).toBeNull();
    expect(await cache.get("b")).not.toBeNull();
  });

  it("清空会连索引和索引外的缓存条目一起删掉", async () => {
    const area = createMemoryStorageArea();
    const cache = createStorageCache(area);
    await cache.set("a", entry());
    area.data.set(`${CACHE_PREFIX}orphan`, entry());
    await expect(cache.clear()).resolves.toBe(true);
    expect([...area.data.keys()].filter((key) => key.startsWith(CACHE_PREFIX))).toEqual([]);
    expect(area.data.get(CACHE_INDEX_KEY)).toEqual({});
  });

  it("删除数据失败时保留索引，返回 false", async () => {
    const area = createMemoryStorageArea();
    const remove = vi.fn(async () => {
      throw new Error("storage 删除失败");
    });
    const cache = createStorageCache({ ...area, remove });
    await cache.set("a", entry());
    await expect(cache.delete("a")).resolves.toBe(false);
    expect(indexOf(area.data).a).toBeDefined();
    expect(area.data.has(`${CACHE_PREFIX}a`)).toBe(true);
  });

  it("清空失败时保留索引和数据", async () => {
    const area = createMemoryStorageArea();
    const remove = vi.fn(async () => {
      throw new Error("storage 清空失败");
    });
    const cache = createStorageCache({ ...area, remove });
    await cache.set("a", entry());
    await expect(cache.clear()).resolves.toBe(false);
    expect(indexOf(area.data).a).toBeDefined();
    expect(area.data.has(`${CACHE_PREFIX}a`)).toBe(true);
  });

  it("大小清理失败时保留索引，下一轮还能重试", async () => {
    const area = createMemoryStorageArea();
    const seed = createStorageCache(area, { maxBytes: 1_000_000 });
    await seed.set("a", entry(1));
    await seed.set("b", entry(2));
    const sizes = indexOf(area.data);
    const remove = vi.fn(async () => {
      throw new Error("storage 清理失败");
    });
    const cache = createStorageCache(
      { ...area, remove },
      { maxBytes: totalBytes(indexOf(area.data)) - sizes.a!.bytes - bytes("a") + 20 }
    );
    await expect(cache.trim()).resolves.toBe(0);
    expect(indexOf(area.data).a).toBeDefined();
    expect(area.data.has(`${CACHE_PREFIX}a`)).toBe(true);
  });
});
