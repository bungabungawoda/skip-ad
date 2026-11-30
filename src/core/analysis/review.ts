import type { Segment } from "../plugin/types";
import type { AnalysisResult } from "./types";

/**
 * 复核合并：两个模型各自给出结果，合并时取并集。
 *
 * - 两个模型命中同一段时，边界取两边合起来的最长范围，类型取置信度高的一方；
 * - 另一个模型新找到、且与主结果不重叠的片段直接加入；
 * - 两个模型都命中同一段时，置信度加一点。
 *
 * 复核模型是独立跑的，不能只把它当成给主结果加置信度的证据。主分析只看到
 * 品牌出现得晚，就会把前面的铺垫截掉；复核模型看到了完整上下文，给出的更早
 * 起点必须能进入最终结果，否则复核等于没有独立判断。
 */

/** 两个模型都命中同一段时加多少置信度。 */
const AGREEMENT_BONUS = 0.05;
/** 重叠部分达到较短一段的这个比例，才算两个模型说的是同一段。 */
const MATCH_COVERAGE = 0.5;
const MAX_EVIDENCE = 8;

function overlapSeconds(left: Segment, right: Segment): number {
  return Math.max(0, Math.min(left.end, right.end) - Math.max(left.start, right.start));
}

function sameSegment(left: Segment, right: Segment): boolean {
  const shorter = Math.min(left.end - left.start, right.end - right.start);
  if (shorter <= 0) return false;
  return overlapSeconds(left, right) / shorter >= MATCH_COVERAGE;
}

function union<T>(left: readonly T[] | undefined, right: readonly T[] | undefined): T[] {
  return [...new Set([...(left ?? []), ...(right ?? [])])];
}

function cloneSegment(segment: Segment): Segment {
  return {
    ...segment,
    evidence: [...segment.evidence],
    ...(segment.families ? { families: [...segment.families] } : {})
  };
}

/** 合并两个模型对同一段的判断：边界取并集，类型取更可信的一方。 */
function reinforce(segment: Segment, reviewer: Segment, bonus: number): Segment {
  const families = union(segment.families, reviewer.families);
  const status =
    segment.status === "open" || reviewer.status === "open" ? "open" : segment.status;
  const stronger = reviewer.confidence > segment.confidence ? reviewer : segment;
  return {
    ...segment,
    start: Math.min(segment.start, reviewer.start),
    end: Math.max(segment.end, reviewer.end),
    kind: stronger.kind,
    confidence: Math.min(
      1,
      Number((Math.max(segment.confidence, reviewer.confidence) + bonus).toFixed(2))
    ),
    evidence: union(segment.evidence, reviewer.evidence).slice(0, MAX_EVIDENCE),
    ...(families.length > 0 ? { families } : {}),
    ...(status ? { status } : {})
  };
}

/** 同一段被多个主片段扩成相同范围时，只留一条。 */
function dedupe(segments: Segment[]): Segment[] {
  const byRange = new Map<string, Segment>();
  const order: string[] = [];
  const unique: Segment[] = [];
  for (const segment of segments) {
    const key = `${segment.start}|${segment.end}|${segment.status ?? "closed"}`;
    const existing = byRange.get(key);
    if (existing) {
      // 零长度片段本来就是无效输入，重复时保留第一条，不拿复核置信度抬它。
      if (!(existing.end > existing.start)) continue;
      const stronger = segment.confidence > existing.confidence ? segment : existing;
      existing.kind = stronger.kind;
      existing.confidence = Math.max(existing.confidence, segment.confidence);
      existing.evidence = union(existing.evidence, segment.evidence).slice(0, MAX_EVIDENCE);
      const families = union(existing.families, segment.families);
      if (families.length > 0) existing.families = families;
      else delete existing.families;
      if (segment.status === "open") existing.status = "open";
      continue;
    }
    byRange.set(key, segment);
    order.push(key);
  }
  for (const key of order) {
    const segment = byRange.get(key);
    if (segment) unique.push(segment);
  }
  return unique;
}

function byStart(segments: Segment[]): Segment[] {
  return segments.sort(
    (left, right) => left.start - right.start || left.end - right.end
  );
}

function mergeWarnings(
  primary: AnalysisResult["warnings"],
  reviewer: AnalysisResult["warnings"]
): AnalysisResult["warnings"] {
  const seen = new Set<string>();
  const merged: AnalysisResult["warnings"] = [];
  for (const warning of [...primary, ...reviewer]) {
    const key = `${warning.code}\u0000${warning.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(warning);
  }
  return merged;
}

function matchingIndexes(primary: readonly Segment[], candidate: Segment): number[] {
  const matches: number[] = [];
  primary.forEach((segment, index) => {
    if (sameSegment(segment, candidate)) matches.push(index);
  });
  return matches;
}

/** 把复核片段并进主片段；同一条复核片段覆盖多段时，每段只加一次置信度。 */
function applyCandidate(
  segments: Segment[],
  reinforced: Set<number>,
  matches: readonly number[],
  candidate: Segment
): void {
  for (const index of matches) {
    const current = segments[index];
    if (!current) continue;
    const bonus = reinforced.has(index) ? 0 : AGREEMENT_BONUS;
    reinforced.add(index);
    segments[index] = reinforce(current, candidate, bonus);
  }
}

export function mergeReviewResults(
  primary: AnalysisResult,
  reviewer: AnalysisResult
): AnalysisResult {
  const segments = primary.segments.map(cloneSegment);
  const reinforced = new Set<number>();
  const added: Segment[] = [];

  for (const candidate of reviewer.segments) {
    const matches = matchingIndexes(primary.segments, candidate);
    if (matches.length === 0) {
      added.push(cloneSegment(candidate));
      continue;
    }
    applyCandidate(segments, reinforced, matches, candidate);
  }

  return {
    videoKey: primary.videoKey,
    video: primary.video,
    ...(primary.source ? { source: primary.source } : {}),
    reviewed: true,
    // 证据形态沿用主分析：复核只补判定，不改变主分析读到的证据类型。
    mode: primary.mode,
    segments: byStart(dedupe([...segments, ...added])),
    warnings: mergeWarnings(primary.warnings, reviewer.warnings),
    durationSec: primary.durationSec > 0 ? primary.durationSec : reviewer.durationSec
  };
}
