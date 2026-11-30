import { describe, expect, it } from "vitest";
import type { Segment } from "../../plugin/types";
import type { AnalysisResult } from "../types";
import { mergeReviewResults } from "../review";
import { sponsorSegment } from "../../../../tests/helpers/segments";

function result(
  segments: Segment[],
  overrides: Partial<AnalysisResult> = {}
): AnalysisResult {
  return {
    videoKey: "bilibili:BV1:1",
    video: { site: "bilibili", videoId: "BV1", partId: "1" },
    source: "decision",
    mode: "full",
    segments,
    warnings: [],
    durationSec: 600,
    ...overrides
  };
}

describe("复核结果合并", () => {
  it("两个模型命中同一段时取两边更长的边界，并提高置信度、合并证据", () => {
    const primary = result([
      sponsorSegment(100, 120, { confidence: 0.8, evidence: ["主模型证据"] })
    ]);
    const reviewer = result(
      [
        sponsorSegment(98, 123, {
          confidence: 0.9,
          evidence: ["复核证据"],
          families: ["ad_word"]
        })
      ],
      { source: "llm" }
    );

    const merged = mergeReviewResults(primary, reviewer);
    expect(merged.segments).toHaveLength(1);
    expect(merged.segments[0]).toMatchObject({
      start: 98,
      end: 123,
      kind: "sponsor",
      confidence: 0.95,
      evidence: ["主模型证据", "复核证据"],
      families: ["ad_word"]
    });
    // 合并不能改到主结果本身。
    expect(primary.segments[0]?.confidence).toBe(0.8);
    expect(primary.segments[0]?.evidence).toEqual(["主模型证据"]);
  });

  it("复核模型找到更早的起点时，最终结果跟着变长", () => {
    const merged = mergeReviewResults(
      result([sponsorSegment(981.74, 1026, { confidence: 1 })]),
      result([sponsorSegment(886, 1025, { confidence: 0.98 })], { source: "llm" })
    );
    expect(merged.segments).toHaveLength(1);
    expect(merged.segments[0]).toMatchObject({ start: 886, end: 1026 });
  });

  it("更短的复核片段不会把主片段缩回去", () => {
    const merged = mergeReviewResults(
      result([sponsorSegment(100, 200, { confidence: 0.8 })]),
      result([sponsorSegment(110, 150, { confidence: 0.95 })], { source: "llm" })
    );
    expect(merged.segments[0]).toMatchObject({ start: 100, end: 200 });
  });

  it("另一个模型新找到的片段会加入结果", () => {
    const merged = mergeReviewResults(
      result([sponsorSegment(100, 120)]),
      result([sponsorSegment(300, 320)], { source: "llm" })
    );
    expect(merged.segments.map((segment) => [segment.start, segment.end])).toEqual([
      [100, 120],
      [300, 320]
    ]);
  });

  it("重叠不足一半时按另一段处理，不抬高主片段", () => {
    const merged = mergeReviewResults(
      result([sponsorSegment(100, 120, { confidence: 0.8 })]),
      result([sponsorSegment(115, 140, { confidence: 0.9 })], { source: "llm" })
    );
    expect(merged.segments).toHaveLength(2);
    expect(merged.segments[0]?.confidence).toBe(0.8);
  });

  it("零长度片段不因重合加置信度，只按重复片段去重", () => {
    const merged = mergeReviewResults(
      result([sponsorSegment(100, 100, { confidence: 0.8 })]),
      result([sponsorSegment(100, 100, { confidence: 0.9 })], { source: "llm" })
    );
    expect(merged.segments).toHaveLength(1);
    expect(merged.segments[0]?.confidence).toBe(0.8);
  });

  it("同一条复核片段覆盖多段主结果时，合并成一段且只加一次置信度", () => {
    const merged = mergeReviewResults(
      result([
        sponsorSegment(100, 110, { confidence: 0.7 }),
        sponsorSegment(110, 120, { confidence: 0.7 })
      ]),
      result([sponsorSegment(99, 121, { confidence: 0.8 })], { source: "llm" })
    );
    expect(merged.segments).toHaveLength(1);
    expect(merged.segments[0]).toMatchObject({ start: 99, end: 121, confidence: 0.85 });
  });

  it("沿用主分析的证据形态，并去重警告", () => {
    const warning = { code: "partial" as const, message: "没有读完" };
    const merged = mergeReviewResults(
      result([], { mode: "full", warnings: [warning] }),
      result([], { mode: "danmaku", warnings: [warning], source: "llm" })
    );
    expect(merged.mode).toBe("full");
    expect(merged.warnings).toEqual([warning]);
    expect(merged.source).toBe("decision");
    expect(merged.reviewed).toBe(true);
  });
});
