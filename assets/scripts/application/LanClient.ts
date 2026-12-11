import type { Command } from '../core/Command';
import type { ConditionSession, GameState, Vector2Data } from '../core/GameState';
import type { PlayerCatalog } from '../core/PlayerCatalog';
import type { PrototypeConfig } from '../core/PrototypeConfig';
import { aimMatchesTurn, applyMotion, cloneLan, decodeLan, lanSettings, lanSignature, validAimMessage, validConditions,
    validRoom, validSnapshot, validStatus } from '../core/LanProtocol';
import type { AimMessage, MotionMessage, RoomStatus, SimulationStatus, ClientMessage, TeamSelection } from '../core/LanProtocol';
import type { LanPeer } from './LanTransport';
import type { RemoteHello, RemoteRequest } from '../core/RemoteProtocol';
import { remoteSettings, validRemoteRoom } from '../core/RemoteProtocol';
import type { LanSide } from '../core/LanProtocol';

export interface LanClientHooks {
    welcomed(conditions: ConditionSession): void;
    roomChanged(room: RoomStatus): void;
    snapshot(state: GameState, status: SimulationStatus, ballAngle: number): void;
    aimChanged?(message: AimMessage): void;
    rejected(reason: string): void;
    ended(reason: string): void;
}
/** 客端不持有 LocalMatch / PhysicsPort；完整快照是恢复与校正的唯一来源。 */
export class LanClient {
    private closed = false;
    private room?: RoomStatus;
    private idle = 0;
    private heartbeat = 0;
    private latest?: GameState;
    private motionSeconds = 0;
    private pending?: string;
    private pendingTurn = 0;
    private pendingSeconds = 0;
    private conditions?: ConditionSession;
    private started = false;
    private assignedSide: LanSide = 'red';
    private readonly signature: string;
    private readonly isRemote: boolean;
    constructor(private readonly peer: LanPeer, private readonly config: PrototypeConfig,
        private readonly catalog: PlayerCatalog, private readonly hooks: LanClientHooks,
        private remoteRequest?: RemoteRequest) {
        this.signature = lanSignature(config, catalog);
        this.isRemote = Boolean(remoteRequest);
        peer.onMessage = data => this.receive(data);
        peer.onClose = () => this.close(this.isRemote ? '服务器连接已断开，本场已中止' : '房主已断开，本场已中止');
    }
    /** 组合层先保存实例再启动，发送失败的同步回调也能正确清理实例。 */
    start(): void {
        if (this.started || this.closed) return;
        this.started = true;
        const remoteRequest = this.remoteRequest;
        this.remoteRequest = undefined;
        this.send(remoteRequest ? { type: 'RemoteHello', protocol: remoteSettings.protocol, signature: this.signature, ...remoteRequest }
            : { type: 'Hello', signature: this.signature });
    }
    get side(): LanSide { return this.assignedSide; }
    getRoom(): RoomStatus | undefined { return this.room && cloneLan(this.room); }
    private receive(data: unknown): void {
        if (this.closed) return;
        const v = decodeLan(data);
        if (!v) { this.close('收到无效房间消息'); return; }
        this.idle = 0;
        if (v.type === 'Ended' && typeof v.reason === 'string') { this.close(v.reason.slice(0, 160)); return; }
        if (!this.room) {
            if (v.type !== 'Welcome' || v.signature !== this.signature || !validRoom(v.room)
                || v.room.stage !== 'Selecting' || !validConditions(v.conditions, this.catalog)
                || (v.side !== 'blue' && v.side !== 'red')
                || (this.isRemote ? !validRemoteRoom(v.room) : v.side !== 'red' || v.room.kind !== undefined)) {
                this.close('房间握手失败，请确认游戏版本一致'); return;
            }
            this.assignedSide = v.side;
            this.conditions = cloneLan(v.conditions); this.room = cloneLan(v.room);
            this.hooks.welcomed(cloneLan(v.conditions)); this.hooks.roomChanged(cloneLan(v.room)); return;
        }
        if (v.type === 'Pong') return;
        if (v.type === 'Rejected' && typeof v.reason === 'string') {
            if (v.commandId === this.pending) this.pending = undefined;
            this.hooks.rejected(v.reason.slice(0, 160)); return;
        }
        if (v.type === 'Lobby' && validRoom(v.room) && v.room.roomId === this.room.roomId) {
            if (v.room.kind !== this.room.kind || v.room.code !== this.room.code) { this.close('房间身份异常'); return; }
            if (v.room.round < this.room.round) return;
            if (v.room.round > this.room.round) {
                if (this.room.stage !== 'Finished' || v.room.stage !== 'Selecting') {
                    this.close('房间回合状态异常'); return;
                }
                this.latest = undefined; this.motionSeconds = 0; this.pending = undefined;
            } else if ((this.room.stage === 'Playing' && v.room.stage === 'Selecting')
                || (this.room.stage === 'Finished' && v.room.stage !== 'Finished')) return;
            this.room = cloneLan(v.room); this.hooks.roomChanged(cloneLan(v.room)); return;
        }
        if (v.type === 'Aim') {
            const opponent = this.side === 'blue' ? 'red' : 'blue';
            if (validAimMessage(v) && aimMatchesTurn(v, this.latest, opponent)) this.hooks.aimChanged?.(v);
            return;
        }
        if (v.type === 'Motion') {
            const latest = this.latest;
            if (!latest || v.round !== this.room.round || v.turnNumber !== latest.turnNumber
                || typeof v.revision === 'number' && v.revision <= latest.revision) return;
            const state = applyMotion(v, latest, this.config);
            if (!state) { this.close('收到无效的比赛位置'); return; }
            const { seconds, droppedSeconds, ballAngle } = v as unknown as MotionMessage;
            if (seconds <= this.motionSeconds) return;
            this.latest = state; this.motionSeconds = seconds;
            this.hooks.snapshot(state, { reason: 'moving', seconds, droppedSeconds }, ballAngle); return;
        }
        if (v.type === 'Snapshot') {
            if (v.round !== this.room.round) return;
            if (!validSnapshot(v.state, this.config, this.catalog) || !validStatus(v.status)
                || typeof v.ballAngle !== 'number' || !Number.isFinite(v.ballAngle)
                || JSON.stringify(v.state.conditions) !== JSON.stringify(this.conditions)) {
                this.close('收到不兼容的比赛快照'); return;
            }
            if (v.state.matchId !== `${this.room.roomId}-${this.room.round}`) { this.close('比赛身份不一致'); return; }
            if (this.latest && v.state.revision <= this.latest.revision) return;
            this.latest = v.state; this.motionSeconds = v.status.seconds;
            // 物理发射异常可能直接结算到下一回合，不一定收到中间的Simulating快照。
            if (v.state.phase !== 'Aiming' || v.state.turnNumber !== this.pendingTurn) this.pending = undefined;
            this.hooks.snapshot(cloneLan(v.state), cloneLan(v.status), v.ballAngle); return;
        }
        this.close('房间消息不兼容');
    }
    ready(selection: TeamSelection): void {
        if (this.room?.stage === 'Selecting') this.send({ type: 'Ready', round: this.room.round, selection });
    }
    preview(message: AimMessage): void {
        if (!this.pending && aimMatchesTurn(message, this.latest, this.side)) this.send(message);
    }
    launch(command: Command): boolean {
        if (!this.room || this.room.stage !== 'Playing' || this.pending || this.closed) return false;
        this.pending = command.commandId; this.pendingTurn = command.turnNumber; this.pendingSeconds = 0;
        this.send({ type: 'Launch', command }); return !this.closed;
    }
    rematch(): void {
        if (this.room?.stage === 'Finished') this.send({ type: 'Rematch', round: this.room.round });
    }
    tick(seconds: number): void {
        if (this.closed || !Number.isFinite(seconds) || seconds < 0) return;
        this.idle += seconds; this.heartbeat += seconds;
        if (this.pending) this.pendingSeconds += seconds;
        if (this.idle >= lanSettings.timeoutSeconds || this.pendingSeconds >= lanSettings.timeoutSeconds && this.pending) {
            this.close('连接超时，本场已中止'); return;
        }
        if (this.room && this.heartbeat >= lanSettings.heartbeatSeconds) {
            this.heartbeat = 0; this.send({ type: 'Ping' });
        }
    }
    private send(message: ClientMessage | RemoteHello): void {
        if (this.closed) return;
        try { this.peer.send(JSON.stringify(message)); } catch { this.close('连接发送失败，本场已中止'); }
    }
    close(reason = '已退出房间'): void {
        if (this.closed) return;
        this.closed = true;
        this.remoteRequest = undefined;
        try { this.peer.send(JSON.stringify({ type: 'Leave' })); } catch { /* 连接可能已关闭。 */ }
        this.peer.onClose = undefined; this.peer.onMessage = undefined; this.peer.close(); this.hooks.ended(reason);
    }
}

interface MotionFrame {
    readonly state: GameState;
    readonly seconds: number;
    readonly angle: number;
}

/** 仅给渲染补帧。以权威物理步为时间轴，无后续样本时停在最后一个位置。 */
export class MotionPlayback {
    private static readonly delaySeconds = 0.075;
    private readonly frames: MotionFrame[] = [];
    private time = 0;

    clear(): void { this.frames.length = 0; }

    push(state: GameState, seconds: number, angle: number): void {
        const latest = this.frames[this.frames.length - 1];
        if (state.phase !== 'Simulating' || (latest && (state.matchId !== latest.state.matchId
            || state.turnNumber !== latest.state.turnNumber))) this.clear();
        if (state.phase !== 'Simulating') return;
        if (this.frames.length === 0) this.time = seconds - MotionPlayback.delaySeconds;
        else if (latest && seconds <= latest.seconds) return;
        this.frames.push({ state, seconds, angle });
        if (this.frames.length > 12) this.frames.shift();
    }

    advance(deltaSeconds: number): MotionFrame | undefined {
        const latest = this.frames[this.frames.length - 1];
        if (!latest) return undefined;
        const lag = latest.seconds - this.time;
        const pace = Math.max(0.85, Math.min(1.15, 1 + 2 * (lag - MotionPlayback.delaySeconds)));
        this.time = Math.min(latest.seconds, this.time + Math.max(0, deltaSeconds) * pace);
        // 长暂停或批量消息后回到缓冲区，避免排队播放过时的画面。
        this.time = Math.max(this.time, latest.seconds - MotionPlayback.delaySeconds * 2);
        while (this.frames.length > 1 && this.frames[1].seconds <= this.time) this.frames.shift();
        const [from, to] = this.frames;
        if (!to || this.time <= from.seconds) return from;
        const t = (this.time - from.seconds) / (to.seconds - from.seconds);
        const position = (a: Vector2Data, b: Vector2Data): Vector2Data => a.x === b.x && a.y === b.y ? b
            : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const spin = ((to.angle - from.angle + 180) % 360 + 360) % 360 - 180;
        const players = to.state.players.map((player, i) => {
            const previous = from.state.players[i];
            return previous?.instanceId === player.instanceId
                ? { ...player, position: position(previous.position, player.position) } : player;
        });
        return { seconds: this.time, angle: from.angle + spin * t, state: { ...to.state, players,
            ball: { ...to.state.ball, position: position(from.state.ball.position, to.state.ball.position) } } };
    }
}
