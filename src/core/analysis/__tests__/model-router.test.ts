import { describe, expect, it, vi } from "vitest";
import type { AnalysisResult } from "../types";
import { createModelAnalyzer } from "../model-router";
import type { SegmentAnalyzer, SegmentAnalyzerRun } from "../../plugin/types";
import type { RuntimeSettings } from "../../ports/messages";
import { DEFAULT_POLICY } from "../../policy/policy";
import { LlmError } from "../../ports/llm/errors";

function settings(overrides: Partial<RuntimeSettings> = {}): RuntimeSettings {
  return {
    policy: DEFAULT_POLICY,
    llmConfigured: true,
    decisionConfigured: true,
    analysisConfigured: true,
    model: "llm-model",
    decisionModel: "decision-model",
    siteSwitches: {},
    ...overrides
  };
}

function result(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    videoKey: "bilibili:BV1:1",
    video: { site: "bilibili", videoId: "BV1", partId: "1" },
    mode: "full",
    segments: [],
    warnings: [],
    durationSec: 600,
    ...overrides
  };
}

function analyzer(run: () => Promise<AnalysisResult>): SegmentAnalyzer & {
  analyze: ReturnType<typeof vi.fn>;
} {
  return { analyze: vi.fn(run) } as SegmentAnalyzer & {
    analyze: ReturnType<typeof vi.fn>;
  };
}

function run(): SegmentAnalyzerRun {
  return {
    video: { site: "bilibili", videoId: "BV1", partId: "1" },
    currentTime: 0,
    signal: new AbortController().signal
  };
}

describe("主分析器选择", () => {
  it("默认优先决策模型", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings()
    });
    await composed?.analyze(run());
    expect(decision.analyze).toHaveBeenCalledTimes(1);
    expect(llm.analyze).not.toHaveBeenCalled();
  });

  it("用户选择 LLM 优先时只跑 LLM", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings({ preferLlm: true })
    });
    await composed?.analyze(run());
    expect(llm.analyze).toHaveBeenCalledTimes(1);
    expect(decision.analyze).not.toHaveBeenCalled();
  });

  it("优先链没有配置时用另一条", async () => {
    const decision = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm: null,
      decision,
      readSettings: async () => settings({ llmConfigured: false, preferLlm: true })
    });
    await composed?.analyze(run());
    expect(decision.analyze).toHaveBeenCalledTimes(1);
  });

  it("选中的链失败时直接报错，不改用另一条", async () => {
    const decision = analyzer(async () => {
      throw new LlmError("network down", "network");
    });
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings()
    });
    await expect(composed?.analyze(run())).rejects.toMatchObject({ kind: "network" });
    expect(llm.analyze).not.toHaveBeenCalled();
  });

  it("没有配置任何分析器时返回 null", () => {
    expect(
      createModelAnalyzer({
        llm: null,
        decision: null,
        readSettings: async () => settings()
      })
    ).toBeNull();
  });
});

describe("复核模型选择", () => {
  it("主结果是决策模型时，复核用 LLM，并强制重新请求", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings()
    });
    await composed?.review?.(run(), result({ source: "decision" }));
    expect(llm.analyze).toHaveBeenCalledTimes(1);
    expect(llm.analyze.mock.calls[0]?.[0]).toMatchObject({ force: true });
    expect(decision.analyze).not.toHaveBeenCalled();
  });

  it("主结果是 LLM 时，复核用决策模型，不受当前优先开关影响", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings({ preferLlm: false })
    });
    await composed?.review?.(run(), result({ source: "llm" }));
    expect(decision.analyze).toHaveBeenCalledTimes(1);
    expect(llm.analyze).not.toHaveBeenCalled();
  });

  it("旧结果没有来源时按当前优先开关选另一条", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings({ preferLlm: true })
    });
    await composed?.review?.(run(), result());
    expect(decision.analyze).toHaveBeenCalledTimes(1);
    expect(llm.analyze).not.toHaveBeenCalled();
  });

  it("旧结果没有来源且当前不优先 LLM 时，复核用 LLM", async () => {
    const decision = analyzer(async () => result());
    const llm = analyzer(async () => result());
    const composed = createModelAnalyzer({
      llm,
      decision,
      readSettings: async () => settings({ preferLlm: false })
    });
    await composed?.review?.(run(), result());
    expect(llm.analyze).toHaveBeenCalledTimes(1);
    expect(decision.analyze).not.toHaveBeenCalled();
  });

  it("只配置了一条模型时拒绝复核", async () => {
    const composed = createModelAnalyzer({
      llm: analyzer(async () => result()),
      decision: null,
      readSettings: async () => settings({ decisionConfigured: false })
    });
    await expect(composed?.review?.(run(), result({ source: "llm" }))).rejects.toThrow(
      "需要同时配置 LLM 和决策模型"
    );
  });

  it("设置显示两条都已配置但复核模型实例缺失时拒绝复核", async () => {
    const composed = createModelAnalyzer({
      llm: null,
      decision: analyzer(async () => result()),
      readSettings: async () => settings()
    });
    await expect(
      composed?.review?.(run(), result({ source: "decision" }))
    ).rejects.toThrow("需要同时配置 LLM 和决策模型");
  });

  it("复核模型返回失败时不合并，交给界面保留原结果", async () => {
    const composed = createModelAnalyzer({
      llm: analyzer(async () =>
        result({
          warnings: [{ code: "llm_failed", message: "复核模型超时" }]
        })
      ),
      decision: analyzer(async () => result()),
      readSettings: async () => settings()
    });
    await expect(
      composed?.review?.(run(), result({ source: "decision" }))
    ).rejects.toThrow("复核模型超时");
  });

  it("复核模型没读到证据时不算一次完成的复核", async () => {
    const composed = createModelAnalyzer({
      llm: analyzer(async () =>
        result({
          warnings: [{ code: "no_context", message: "没有读到字幕或弹幕" }]
        })
      ),
      decision: analyzer(async () => result()),
      readSettings: async () => settings()
    });
    await expect(
      composed?.review?.(run(), result({ source: "decision" }))
    ).rejects.toThrow("没有读到字幕或弹幕");
  });
});
