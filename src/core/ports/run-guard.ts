import type { AnalysisMode } from "../analysis/types";

/**
 * 内容脚本的会话竞态守卫：把「这次异步回写还属不属于当前会话」
 * 集中成纯函数，避免 runToken 判断散落在各处、漏掉某一处就串台。
 */

export interface RunSnapshot {
  /** 当前会话的令牌，每次开始分析或取消分析都会自增。 */
  runToken: number;
  analyzing: boolean;
  cancelled: boolean;
  /** 发起分析时绑定的 video 元素；分 P 或 SPA 切换时可能复用同一个元素。 */
  video: unknown;
}

/** 异步结果能否写回当前会话：令牌一致、未取消、video 元素仍是同一个。 */
export function canApplyResult(state: RunSnapshot, token: number, video: unknown): boolean {
  return token === state.runToken && !state.cancelled && state.video === video;
}

/** 旧分析的 finally 只能清理自己那一轮，不能把新分析的 analyzing 标志抹掉。 */
export function shouldClearRun(state: RunSnapshot, token: number): boolean {
  return token === state.runToken;
}

interface StartAnalysisInput {
  analyzing: boolean;
  cancelled: boolean;
  resultPresent: boolean;
  nextAnalysisAt: number;
  now: number;
}

/** tick 到点是否要发起分析：正在跑、已取消、已有完整结果、未到退避时间都不发。 */
export function shouldStartAnalysis(input: StartAnalysisInput): boolean {
  if (input.analyzing || input.cancelled) return false;
  if (input.resultPresent) return false;
  return input.now >= input.nextAnalysisAt;
}

/** 播放器时长只增加一点点时按同一段媒体处理，避免取整误差触发重跑。 */
export const MEDIA_DURATION_JUMP_SECONDS = 1;
/** 分析时的播放器时长比接口完整时长短这么多，才算分析的是试看流。 */
const PREVIEW_DURATION_GAP_SECONDS = 5;
/** 试看解锁不会在几毫秒内发生，播放器时长每 5 秒采样一次就够。 */
export const MEDIA_DURATION_SAMPLE_INTERVAL_MS = 5_000;

/** 播放器时长采样节流：第一次立即采样，之后按固定间隔采样。 */
export function shouldSampleMediaDuration(
  lastSampleAt: number | null,
  now: number
): boolean {
  if (!Number.isFinite(now)) return false;
  if (lastSampleAt === null || !Number.isFinite(lastSampleAt)) return true;
  return now - lastSampleAt >= MEDIA_DURATION_SAMPLE_INTERVAL_MS;
}

interface MediaDurationChangeInput {
  resultPresent: boolean;
  /** 上一次分析拿到的证据形态；full 表示已经有字幕全文。 */
  resultMode: AnalysisMode | null;
  /** 上一次分析认定的完整视频时长。 */
  resultDurationSec: number;
  /** 上一次读到的播放器时长；0 表示还没拿到过有效值。 */
  previousDuration: number;
  /** 本次读到的播放器时长。 */
  currentDuration: number;
}

/**
 * 试看流换成完整流时，同一个 <video> 元素不会换，URL 也不会变，
 * 只有媒体重新加载、时长明显变长。此时如果上次只拿到弹幕，
 * 说明字幕可能随完整流一起解锁，需要绕过缓存再分析一次。
 */
export function mediaDurationJumped(
  previousDuration: number,
  currentDuration: number
): boolean {
  if (!Number.isFinite(previousDuration) || previousDuration <= 0) return false;
  if (!Number.isFinite(currentDuration) || currentDuration <= 0) return false;
  return currentDuration > previousDuration + MEDIA_DURATION_JUMP_SECONDS;
}

/** 播放器时长是否已经到达分析时接口给出的完整视频时长。 */
export function playerDurationReachedFullLength(
  currentDuration: number,
  analyzedDuration: number
): boolean {
  if (!Number.isFinite(currentDuration) || currentDuration <= 0) return false;
  if (!Number.isFinite(analyzedDuration) || analyzedDuration <= 0) return false;
  // 接口时长取整到秒，播放器时长可能多出零点几秒；留 5 秒余量足以覆盖。
  return Math.abs(currentDuration - analyzedDuration) <= 5;
}

export function shouldRetryAfterMediaDurationJump(
  input: MediaDurationChangeInput
): boolean {
  if (!input.resultPresent) return false;
  if (input.resultMode === "full") return false;
  if (
    !Number.isFinite(input.resultDurationSec) ||
    input.resultDurationSec <= input.previousDuration + PREVIEW_DURATION_GAP_SECONDS
  ) {
    return false;
  }
  if (!mediaDurationJumped(input.previousDuration, input.currentDuration)) return false;
  // 只有播放器真的变长到接口给出的完整时长，才说明是同一视频解锁，而不是换了下一条。
  return playerDurationReachedFullLength(
    input.currentDuration,
    input.resultDurationSec
  );
}
