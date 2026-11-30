import { describe, expect, it } from "vitest";
import {
  canApplyResult,
  MEDIA_DURATION_SAMPLE_INTERVAL_MS,
  playerDurationReachedFullLength,
  shouldClearRun,
  shouldRetryAfterMediaDurationJump,
  shouldSampleMediaDuration,
  shouldStartAnalysis
} from "../run-guard";

describe("会话令牌贯穿异步回写", () => {
  const video = { id: "same-element" };

  it("切换分 P 复用同一 video 元素时，旧结果不得写入新会话", () => {
    expect(
      canApplyResult({ runToken: 2, analyzing: true, cancelled: false, video }, 1, video)
    ).toBe(false);
    expect(
      canApplyResult({ runToken: 1, analyzing: true, cancelled: false, video }, 1, video)
    ).toBe(true);
  });

  it("旧分析的 finally 不得清掉新分析的 analyzing 标志", () => {
    expect(
      shouldClearRun({ runToken: 2, analyzing: true, cancelled: false, video }, 1)
    ).toBe(false);
    expect(
      shouldClearRun({ runToken: 2, analyzing: true, cancelled: false, video }, 2)
    ).toBe(true);
  });

  it("取消后 tick 不再立刻重复发起分析", () => {
    const base = {
      analyzing: false,
      cancelled: true,
      resultPresent: false,
      nextAnalysisAt: 0,
      now: 1_000
    };
    expect(shouldStartAnalysis(base)).toBe(false);
    expect(shouldStartAnalysis({ ...base, cancelled: false })).toBe(true);
    expect(shouldStartAnalysis({ ...base, cancelled: false, analyzing: true })).toBe(false);
    expect(shouldStartAnalysis({ ...base, cancelled: false, resultPresent: true })).toBe(false);
    expect(
      shouldStartAnalysis({ ...base, cancelled: false, nextAnalysisAt: 2_000, now: 1_000 })
    ).toBe(false);
  });
});

describe("播放器时长跃升后的重试判定", () => {
  const base = {
    resultPresent: true,
    resultMode: "danmaku" as const,
    resultDurationSec: 2180,
    previousDuration: 680,
    currentDuration: 2180
  };

  it("试看流换成完整流、上次只有弹幕时重试", () => {
    expect(shouldRetryAfterMediaDurationJump(base)).toBe(true);
  });

  it("已有字幕全文时不重试", () => {
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, resultMode: "full" })
    ).toBe(false);
  });

  it("还没有分析结果、时长没变或变短时都不重试", () => {
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, resultPresent: false })
    ).toBe(false);
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, currentDuration: 680.5 })
    ).toBe(false);
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, currentDuration: 600 })
    ).toBe(false);
  });

  it("没有上一次时长基线时不重试", () => {
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, previousDuration: 0 })
    ).toBe(false);
  });

  it("播放器变长但没有到分析时的完整时长时不重试", () => {
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, currentDuration: 1200 })
    ).toBe(false);
    expect(
      shouldRetryAfterMediaDurationJump({ ...base, resultDurationSec: 0 })
    ).toBe(false);
  });

  it("普通完整视频的时长小幅修正不算试看解锁", () => {
    expect(
      shouldRetryAfterMediaDurationJump({
        resultPresent: true,
        resultMode: "danmaku",
        resultDurationSec: 600,
        previousDuration: 595,
        currentDuration: 605
      })
    ).toBe(false);
  });

  it("播放器时长在完整时长的取整误差内算已到达", () => {
    expect(playerDurationReachedFullLength(2180.12, 2180)).toBe(true);
    expect(playerDurationReachedFullLength(2176, 2180)).toBe(true);
    expect(playerDurationReachedFullLength(2150, 2180)).toBe(false);
    expect(playerDurationReachedFullLength(2100, 2180)).toBe(false);
  });
});

describe("播放器时长采样节流", () => {
  const first = 1_000_000;

  it("没有采样过时立即采样", () => {
    expect(shouldSampleMediaDuration(null, first)).toBe(true);
  });

  it("间隔不足 5 秒时不重复读取", () => {
    expect(
      shouldSampleMediaDuration(first, first + MEDIA_DURATION_SAMPLE_INTERVAL_MS - 1)
    ).toBe(false);
  });

  it("满 5 秒后再次采样", () => {
    expect(
      shouldSampleMediaDuration(first, first + MEDIA_DURATION_SAMPLE_INTERVAL_MS)
    ).toBe(true);
  });
});
