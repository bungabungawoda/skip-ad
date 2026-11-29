/**
 * 主分析器的选择：默认决策模型优先，用户也可以在设置里选 LLM 优先。
 * 主分析只按配置选一条链，失败就报错；只有用户手动点复核时，才跑另一条并合并结果。
 */

import type { SegmentAnalyzer } from "../plugin/types";
import type { RuntimeSettings } from "../ports/messages";
import type { AnalysisResult } from "./types";
import { mergeReviewResults } from "./review";
import { t } from "../i18n";

interface ModelAnalyzerDeps {
  llm: SegmentAnalyzer | null;
  decision: SegmentAnalyzer | null;
  readSettings(): Promise<RuntimeSettings>;
}

/**
 * 复核模型没有读到任何证据时，不能把「没分析成」当成「没有广告」。
 * 字幕读取失败仍可能有弹幕可用，所以只认明确的「完全没有上下文」标记。
 */
const NO_EVIDENCE_CODES = new Set([
  "no_context",
  "player_data_unavailable",
  "transcript_fetch_failed"
]);

function reviewFailure(result: AnalysisResult): string | null {
  const failed = result.warnings.find((warning) => warning.code === "llm_failed");
  if (failed) return failed.message;
  if (result.segments.length > 0) return null;
  const missing = result.warnings.find((warning) => NO_EVIDENCE_CODES.has(warning.code));
  return missing?.message ?? null;
}

function chooseAnalyzer(
  deps: ModelAnalyzerDeps,
  settings: RuntimeSettings
): SegmentAnalyzer {
  const preferred = settings.preferLlm ? deps.llm : deps.decision;
  const preferredConfigured = settings.preferLlm
    ? settings.llmConfigured
    : settings.decisionConfigured;
  const fallback = settings.preferLlm ? deps.decision : deps.llm;
  const analyzer = preferredConfigured && preferred ? preferred : fallback ?? preferred;
  if (!analyzer) throw new Error("没有可用的分析模型");
  return analyzer;
}

function chooseReviewer(
  deps: ModelAnalyzerDeps,
  settings: RuntimeSettings,
  primary: AnalysisResult
): SegmentAnalyzer {
  if (!settings.llmConfigured || !settings.decisionConfigured) {
    throw new Error(t("review.needBoth"));
  }
  // 主结果记录了产出它的模型链；用户中途改了「优先用 LLM」也不会因此复核同一条链。
  const useLlm = primary.source
    ? primary.source === "llm"
    : settings.preferLlm === true;
  const reviewer = useLlm ? deps.decision : deps.llm;
  if (!reviewer) throw new Error(t("review.needBoth"));
  return reviewer;
}

async function reviewWithOtherModel(
  deps: ModelAnalyzerDeps,
  run: Parameters<SegmentAnalyzer["analyze"]>[0],
  primary: AnalysisResult
): Promise<AnalysisResult> {
  const settings = await deps.readSettings();
  const reviewer = chooseReviewer(deps, settings, primary);
  // 复核是用户主动发起的，必须真的请求另一个模型，不复用它在别的分析里留下的缓存。
  const secondary = await reviewer.analyze({ ...run, force: true });
  const failure = reviewFailure(secondary);
  if (failure) {
    // 复核模型没跑完时不覆盖原结果，界面会保留主结果并提示失败原因。
    throw new Error(failure);
  }
  return mergeReviewResults(primary, secondary);
}

export function createModelAnalyzer(deps: ModelAnalyzerDeps): SegmentAnalyzer | null {
  if (!deps.llm && !deps.decision) return null;
  return {
    async analyze(run) {
      return chooseAnalyzer(deps, await deps.readSettings()).analyze(run);
    },
    async review(run, primary: AnalysisResult) {
      return reviewWithOtherModel(deps, run, primary);
    }
  };
}
