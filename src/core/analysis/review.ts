import type { Segment } from "../plugin/types";
import type { AnalysisResult } from "./types";

/**
 * 复核合并：以主分析结果为底，另一个模型用来补充和加固。
 *
 * - 主分析已有的片段保持原来的边界与类型，只合并证据，并提高置信度；
 * - 另一个模型新找到、且与主结果不重叠的片段直接加入；
 * - 两个模型都命中同一段时，置信度加一点，但不改写主模型定下的边界。
 *
 * 这样复核不会悄悄扩大主结果已经定下的跳过范围；它只补充漏掉的片段，
 * 并让双方都确认过的片段更容易达到自动跳门槛。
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

/** 保留主片段的边界与类型，把复核模型的证据和置信度并进来。 */
function reinforce(segment: Segment, reviewer: Segment, bonus: number): Segment {
  const families = union(segment.families, reviewer.families);
  const status =
    segment.status === "open" || reviewer.status === "open" ? "open" : segment.status;
  return {
    ...segment,
    confidence: Math.min(
      1,
      Number((Math.max(segment.confidence, reviewer.confidence) + bonus).toFixed(2))
    ),
    evidence: union(segment.evidence, reviewer.evidence).slice(0, MAX_EVIDENCE),
    ...(families.length > 0 ? { families } : {}),
    ...(status ? { status } : {})
  };
}

function dedupe(segments: Segment[]): Segment[] {
  const seen = new Set<string>();
  const unique: Segment[] = [];
  for (const segment of segments) {
    const key = `${segment.start}|${segment.end}|${segment.kind}|${segment.status ?? "closed"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(segment);
  }
  return unique;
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
    segments: dedupe([...segments, ...added]).sort(
      (left, right) => left.start - right.start || left.end - right.end
    ),
    warnings: mergeWarnings(primary.warnings, reviewer.warnings),
    durationSec: primary.durationSec > 0 ? primary.durationSec : reviewer.durationSec
  };
}
