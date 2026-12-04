/** 仅存 JSON 数据；坐标为米、速度为米/秒，球场中心为原点，右/上为正。 */
export interface Vector2Data { readonly x: number; readonly y: number }
export interface BodyState {
    readonly position: Vector2Data;
    readonly velocity: Vector2Data;
}
export interface PlayerAttributes {
    readonly weight: number;
    readonly power: number;
    readonly precision: number;
    readonly mentality: number;
    readonly curve: number;
}
export type PlayerCondition = 'up' | 'normal' | 'down';
export interface ConditionSession {
    readonly seed: number;
    readonly randomState: number;
    readonly values: Readonly<Record<string, PlayerCondition>>;
}
export interface PlayerState extends BodyState {
    readonly instanceId: string;
    readonly templateId: string;
    readonly ownerId: string;
    /** 标准比赛保存基础评分；练习占位实例可以省略。加成始终从基础值派生。 */
    readonly attributes?: PlayerAttributes;
    readonly skill?: {
        readonly id: string;
        readonly params: Readonly<Record<string, string | number | boolean>>;
    };
}
export type MatchPhase = 'Aiming' | 'Simulating' | 'Resolving' | 'Finished';
export interface KickoffState {
    readonly players: readonly { readonly instanceId: string; readonly position: Vector2Data }[];
    readonly ballPosition: Vector2Data;
    /** true 表示下一次有效发射仍受“开球不能直接进球”限制。 */
    readonly pending: boolean;
}
export interface AimWobbleEffect {
    readonly sourcePlayerId: string;
    readonly targetOperatorId: string;
    readonly amplitudeDegrees: number;
    readonly frequencyHz: number;
    readonly phaseRadians: number;
}
export interface MatchSkillState {
    /** 只累计对应技能球员的正常发射；奖励行动不计入。 */
    readonly launchCounts: Readonly<Record<string, number>>;
    readonly aimWobble: AimWobbleEffect | null;
    /** 仅在一次已武装的模拟期间存在；接触事实随快照保存。 */
    readonly bonus: null | { readonly playerId: string; readonly opponentHit: boolean };
    /** 奖励回合只能由该实例行动。 */
    readonly forcedPlayerId: string | null;
}
/** 发射后尚未结束的弧线段，位置、弦长及中点偏移均为米。 */
export interface CurveFlight {
    readonly playerId: string;
    readonly origin: Vector2Data;
    readonly direction: Vector2Data;
    readonly length: number;
    readonly bend: number;
}
export interface GameState {
    readonly schemaVersion: 6;
    readonly conditions: ConditionSession;
    readonly revision: number;
    readonly matchId: string;
    readonly modeId: string;
    readonly configVersion: string;
    readonly catalogVersion: string;
    readonly turnNumber: number;
    readonly phase: MatchPhase;
    readonly activeOperatorId: string;
    readonly clock: {
        readonly matchDurationMs: number;
        readonly elapsedMs: number;
        readonly remainingMs: number;
        readonly turnDurationMs: number;
        readonly turnRemainingMs: number;
    };
    readonly random: {
        readonly seed: number;
        readonly state: number;
        readonly firstOperatorId: string;
    };
    readonly score: Readonly<Record<string, number>>;
    readonly players: readonly PlayerState[];
    readonly ball: BodyState;
    readonly curveFlight?: CurveFlight;
    readonly kickoff: KickoffState;
    readonly skills: MatchSkillState;
    readonly result: null | { readonly winnerId: string | null; readonly reason: 'TimeExpired' };
}
