import { _decorator, Camera, Canvas, Component, EventTouch, input, Input, game, Game, screen, sys, view, ResolutionPolicy,
    Label, Node, UITransform, JsonAsset, SpriteFrame, assetManager, AssetManager, isValid,
    AudioClip, AudioSource } from 'cc';
import { LocalMatch } from '../application/LocalMatch';
import { MotionPlayback } from '../application/LanClient';
import { createStandardMatchState, freezeConfig, prototypeConfig, PrototypeConfig } from '../core/PrototypeConfig';
import { aimGuide, LaunchGesture } from '../core/LaunchGesture';
import { CocosPhysics } from '../adapters/physics/CocosPhysics';
import { PrototypeView } from './PrototypeView';
import { createPlayerConditions, parsePlayerCatalog, PlayerCatalog } from '../core/PlayerCatalog';
import type { ConditionSession, GameState, Vector2Data } from '../core/GameState';
import { aimMatchesTurn, lanSettings, type AimMessage, type SimulationStatus } from '../core/LanProtocol';
import { effectiveAimDirection } from '../core/PlayerSkills';
import { LanController } from './LanController';
import { LineupEditor, LineupEdit } from '../application/LineupEditor';
import type { MatchLineups } from '../core/Lineup';
import { LineupView } from './LineupView';
import { goalCelebrationSeconds, MatchFeedbackTracker, MatchOverlay, overlayFor } from './MatchFeedback';

const { ccclass } = _decorator;
const designWidth = 720;
const designHeight = 1280;
const minLayoutWidth = 680;
const minLayoutHeight = 1120;
let sessionSequence = 0;
type SoundCue = 'launch' | 'collision' | 'goal' | 'timeout' | 'finish';

/** 组合应用、输入与视图；比分和阶段只由 LocalMatch 写入。 */
@ccclass('Boot')
export class Boot extends Component {
    private camera!: Camera;
    private content?: UITransform;
    private fitWidth?: boolean;
    private layoutMetrics: readonly number[] = [];
    private config!: PrototypeConfig;
    private catalog!: PlayerCatalog;
    private conditions: ConditionSession = { seed: 0, randomState: 0, values: {} };
    private portraitFrames = new Map<string, SpriteFrame>();
    private match?: LocalMatch;
    private lan?: LanController;
    private remoteState?: GameState;
    private remoteStatus?: SimulationStatus;
    private remoteBallAngle = 0;
    private readonly playback = new MotionPlayback();
    private opponentAim?: AimMessage;
    private sentAim?: AimMessage;
    private aimTime = 0;
    private gestureTurn = 0;
    private physics?: CocosPhysics;
    private screen?: PrototypeView;
    private lineupView?: LineupView;
    private lineupEditor?: LineupEditor;
    private lineups?: MatchLineups;
    private gesture?: LaunchGesture;
    private readonly feedbackTracker = new MatchFeedbackTracker();
    private feedbackOverlay: MatchOverlay | null = null;
    private feedbackSeconds = 0;
    private collisionCooldown = 0;
    private audioSource?: AudioSource;
    private audioClips = new Map<SoundCue, AudioClip>();
    private commandSequence = 0;
    private paused = false;
    private background = false;
    private skipFrame = true;
    private listening = false;
    private message = '';

    start(): void {
        const camera = this.node.getComponent(Canvas)?.cameraComponent;
        if (!camera) { this.showStartupError(new Error('启动场景缺少 Canvas 相机')); return; }
        this.camera = camera;
        const content = new Node('SafeContent');
        content.layer = this.node.layer;
        this.node.addChild(content);
        this.content = content.addComponent(UITransform);
        this.content.setContentSize(designWidth, designHeight);
        view.on('canvas-resize', this.layout, this);
        this.layout();
        void this.initialize().catch(error => this.showStartupError(error));
    }
    private readonly layout = (): void => {
        const content = this.content;
        if (!content) return;
        const frame = screen.windowSize;
        if (frame.width <= 0 || frame.height <= 0) return;
        const fitWidth = frame.width * designHeight <= frame.height * designWidth;
        if (fitWidth !== this.fitWidth) {
            this.fitWidth = fitWidth;
            view.setDesignResolutionSize(designWidth, designHeight,
                fitWidth ? ResolutionPolicy.FIXED_WIDTH : ResolutionPolicy.FIXED_HEIGHT);
        }

        // 优先按安全区实际宽高重排，空间不足以容纳最小布局时再等比缩放内容。
        const visible = view.getVisibleSize();
        const safe = sys.getSafeAreaRect(false);
        const scale = Math.min(1, safe.width / minLayoutWidth, safe.height / minLayoutHeight);
        if (!(scale > 0)) return;
        const x = safe.center.x - visible.width / 2;
        const y = safe.center.y - visible.height / 2;
        const width = safe.width / scale;
        const height = safe.height / scale;
        const metrics = [frame.width, frame.height, width, height, scale, x, y];
        if (metrics.every((value, index) => value === this.layoutMetrics[index])) return;
        this.layoutMetrics = metrics;
        content.node.setPosition(x, y);
        content.node.setScale(scale, scale, 1);
        content.setContentSize(width, height);
        this.gesture?.cancel();
        this.lan?.resize();
        this.lineupView?.resize(width, height);
        this.screen?.resize(width, height);
    };
    private async initialize(): Promise<void> {
        this.config = freezeConfig(prototypeConfig);
        // 编辑器预览可能早于 resources 目录导入启动，先显式装入该资源包。
        const bundle = await new Promise<AssetManager.Bundle>((resolve, reject) =>
            assetManager.loadBundle('resources', (error, value) => error ? reject(error) : resolve(value)));
        const catalogAsset = await new Promise<JsonAsset>((resolve, reject) =>
            bundle.load('config/players', JsonAsset, (error, asset) => error ? reject(error) : resolve(asset)));
        this.catalog = parsePlayerCatalog(catalogAsset.json);
        this.conditions = createPlayerConditions(this.catalog, (Date.now() ^ Math.imul(++sessionSequence, 0x9e3779b9)) >>> 0);
        const frameLoads: Promise<readonly [string, SpriteFrame]>[] = [];
        for (const template of this.catalog.players) {
            const portraitPath = template.portraitPath;
            if (!portraitPath) continue;
            frameLoads.push(new Promise<readonly [string, SpriteFrame]>((resolve, reject) =>
                bundle.load(`${portraitPath}/spriteFrame`, SpriteFrame, (error, frame) =>
                    error ? reject(error) : resolve([template.id, frame]))));
        }
        const frames = await Promise.all(frameLoads);
        const soundCues: readonly SoundCue[] = ['launch', 'collision', 'goal', 'timeout', 'finish'];
        const sounds = await Promise.all(soundCues.map(cue =>
            new Promise<readonly [SoundCue, AudioClip]>((resolve, reject) =>
                bundle.load(`sfx/${cue}`, AudioClip, (error, clip) =>
                    error ? reject(error) : resolve([cue, clip])))));
        if (!isValid(this.node, true)) return;
        this.portraitFrames = new Map(frames);
        this.audioClips = new Map(sounds);
        const audioNode = new Node('MatchAudio'); audioNode.layer = this.node.layer; this.node.addChild(audioNode);
        this.audioSource = audioNode.addComponent(AudioSource); this.audioSource.volume = 0.8;
        this.gesture = new LaunchGesture(this.config, this.curveGuide);
        this.lan = new LanController(this.content!.node, this.config, this.catalog, this.conditions, {
            local: () => this.openLineup(),
            choose: (side, conditions) => {
                this.openLineup(side, conditions);
            },
            clear: () => this.clearMatch(),
            createMatch: (lineups, matchId, conditions) => {
                this.clearMatch();
                const state = createStandardMatchState(matchId, this.config,
                    (Date.now() ^ Math.imul(++sessionSequence, 0x9e3779b9)) >>> 0, this.catalog, lineups, conditions);
                this.physics = new CocosPhysics(this.node.scene!, this.config, state, this.catalog);
                this.match = new LocalMatch(state, this.physics, this.config);
                this.createNetworkScreen(state); this.feedbackTracker.reset(state);
                this.skipFrame = true; this.draw(); return this.match;
            },
            snapshot: (state, status, angle) => {
                if (this.remoteState?.matchId !== state.matchId) {
                    this.clearMatch(); this.createNetworkScreen(state); this.feedbackTracker.reset(state);
                }
                this.remoteState = state; this.remoteStatus = status; this.remoteBallAngle = angle;
                this.playback.push(state, status.seconds, angle);
                this.collectFeedback(state, status);
            },
            aimChanged: message => { this.opponentAim = message.preview ? message : undefined; },
            rejected: reason => { this.message = `操作被拒绝：${reason}`; },
            ballAngle: () => this.physics?.getBallAngle() ?? 0,
        });
        this.lan.openMenu(); this.listen();
    }
    private showStartupError(error: unknown): void {
        if (!isValid(this.node, true)) return;
        try {
            this.physics?.dispose(); this.physics = undefined; this.screen?.dispose(); this.screen = undefined;
            this.lineupView?.dispose(); this.lineupView = undefined;
            const node = new Node('StartupError'); node.layer = this.node.layer; (this.content?.node ?? this.node).addChild(node);
            node.addComponent(UITransform).setContentSize(650, 300);
            const label = node.addComponent(Label); label.fontSize = 24; label.lineHeight = 30;
            label.overflow = Label.Overflow.SHRINK; label.enableWrapText = true;
            label.string = `原型启动失败\n${String(error)}\n请检查球员资源、配置或 Box2D 模块后重新运行`;
            console.error(error);
        } catch (displayError) { console.error(error, displayError); }
    }
    private clearMatch(): void {
        this.gesture?.cancel(); this.physics?.dispose(); this.physics = undefined;
        this.screen?.dispose(); this.screen = undefined; this.match = undefined;
        this.remoteState = undefined; this.remoteStatus = undefined; this.remoteBallAngle = 0;
        this.playback.clear(); this.opponentAim = undefined; this.sentAim = undefined; this.aimTime = 0;
        this.lineupView?.dispose(); this.lineupView = undefined; this.lineupEditor = undefined;
        this.audioSource?.stop(); this.feedbackTracker.reset();
        this.feedbackOverlay = null; this.feedbackSeconds = 0; this.collisionCooldown = 0; this.message = '';
    }
    private createNetworkScreen(state: GameState): void {
        const team = (side: 'blue' | 'red') => state.players.filter(p => p.ownerId === side).map(p => ({
            templateId: p.templateId, position: state.kickoff.players.find(k => k.instanceId === p.instanceId)!.position,
        }));
        this.lineups = { blue: team('blue'), red: team('red') };
        this.lineupView?.dispose(); this.lineupView = undefined; this.lineupEditor = undefined;
        this.screen = new PrototypeView(this.content!.node, this.camera, this.config, () => this.lan?.rematch(),
            () => this.lan?.rematch(), this.catalog, this.portraitFrames, () => this.lan?.openMenu('已退出房间'),
            undefined, this.lan?.side === 'red');
        this.screen.setPlayers(state);
    }
    private getState(): GameState | undefined { return this.match?.getSnapshot() ?? this.remoteState; }
    private readonly curveGuide = (playerId: string, direction: Vector2Data) => {
        const state = this.getState();
        if (state?.phase !== 'Aiming') return undefined;
        const player = state.players.find(candidate => candidate.instanceId === playerId);
        return player && player.ownerId === state.activeOperatorId ? aimGuide(player, state, direction, this.config) : undefined;
    };
    private getStatus(): SimulationStatus | undefined { return this.match?.getSimulationStatus() ?? this.remoteStatus; }
    private openLineup(side?: 'blue' | 'red', conditions = this.conditions): void {
        this.gesture?.cancel(); this.physics?.dispose(); this.physics = undefined;
        this.screen?.dispose(); this.screen = undefined; this.match = undefined;
        this.audioSource?.stop(); this.feedbackTracker.reset();
        this.feedbackOverlay = null; this.feedbackSeconds = 0; this.collisionCooldown = 0;
        this.lineupView?.dispose();
        this.lineupEditor = new LineupEditor(this.catalog, this.config, this.lineups, side);
        this.lineupView = new LineupView(this.content!.node, this.camera, this.catalog, this.portraitFrames,
            edit => this.submitLineup(edit), conditions, () => this.lan?.openMenu());
        this.lineupView.setDraft(this.lineupEditor.getSnapshot());
        this.message = '';
    }
    private submitLineup(edit: LineupEdit): void {
        if (!this.lineupEditor?.execute(edit)) return;
        const snapshot = this.lineupEditor.getSnapshot();
        if (!snapshot.ready) {
            this.lineupView?.setDraft(snapshot);
            return;
        }
        if (this.lan?.isNetwork) {
            const selection = { formationId: snapshot.formationId, templateIds: snapshot[snapshot.side] };
            this.lineupView?.dispose(); this.lineupView = undefined; this.lineupEditor = undefined;
            this.lan.ready(selection); return;
        }
        this.lineups = this.lineupEditor.toMatchLineups();
        this.lineupView?.dispose(); this.lineupView = undefined; this.lineupEditor = undefined;
        this.screen = new PrototypeView(this.content!.node, this.camera, this.config, () => {
            if (!this.gesture?.preview()) this.reset();
        }, () => this.openLineup(), this.catalog, this.portraitFrames, undefined, () => this.lan?.openMenu());
        this.reset();
    }
    private reset(): void {
        this.gesture?.cancel(); this.physics?.dispose(); this.physics = undefined;
        this.audioSource?.stop(); this.feedbackOverlay = null; this.feedbackSeconds = 0; this.collisionCooldown = 0;
        // 会话 ID 来自组合层，规则核心不读取真实系统时间。
        const sequence = ++sessionSequence;
        const seed = (Date.now() ^ Math.imul(sequence, 0x9e3779b9)) >>> 0;
        const state = createStandardMatchState(`local-${Date.now()}-${sequence}`, this.config, seed,
            this.catalog, this.lineups, this.conditions);
        this.physics = new CocosPhysics(this.node.scene!, this.config, state, this.catalog);
        this.match = new LocalMatch(state, this.physics, this.config);
        this.feedbackTracker.reset(state);
        this.screen?.setPlayers(state);
        this.message = ''; this.skipFrame = true; this.draw();
    }
    private readonly beginTouch = (event: EventTouch): void => {
        const id = event.getID(); if (id === null) return;
        if (this.background || !this.enabledInHierarchy) return;
        if (this.paused) this.resume();
        if (this.lineupView) {
            this.lineupView.touchStart(id, event.getLocation()); return;
        }
        if (!this.screen) return;
        // 编辑器嵌入预览失焦后不一定先收到 window.focus；真实触摸本身即可恢复前台输入。
        // 同一个 TOUCH_START 继续用于选人，不能让用户的第一次拖动只负责解除暂停。
        const state = this.getState(); if (state?.phase !== 'Aiming') return;
        if (this.lan?.side && state.activeOperatorId !== this.lan.side) return;
        const point = this.screen.toField(event.getLocation());
        const current = this.gesture?.preview();
        if (current) {
            const aiming = state.players.find(player => player.instanceId === current.playerId);
            if (aiming?.ownerId === state.activeOperatorId) this.gesture?.beginCurve(id, point);
            return;
        }
        const player = state.players.find(p => p.ownerId === state.activeOperatorId
            && (!state.skills.forcedPlayerId || p.instanceId === state.skills.forcedPlayerId)
            && Math.hypot(p.position.x - point.x, p.position.y - point.y) <= this.config.playerRadius);
        if (player && this.gesture!.begin(id, player.instanceId, point)) this.gestureTurn = state.turnNumber;
    };
    private readonly moveTouch = (event: EventTouch): void => {
        const id = event.getID(); if (id === null) return;
        if (this.lineupView) { this.lineupView.touchMove(id, event.getLocation()); return; }
        if (this.screen && this.gesture?.tracks(id)) this.gesture.move(id, this.screen.toField(event.getLocation()));
    };
    private readonly endTouch = (event: EventTouch): void => {
        const id = event.getID(); if (id === null) return;
        if (this.lineupView) { this.lineupView.touchEnd(id, event.getLocation()); return; }
        if (this.paused || !this.screen || !this.gesture?.tracks(id)) return;
        const launch = this.gesture?.end(id, this.screen.toField(event.getLocation()));
        if (!launch?.aim) return;
        const state = this.getState();
        if (!state || state.phase !== 'Aiming' || state.turnNumber !== this.gestureTurn) return;
        this.shareAim(state, null, 0);
        const operatorId = this.lan?.side ?? state.activeOperatorId;
        const command = { type: 'Launch' as const, commandId: `${state.matchId}-${operatorId}-${++this.commandSequence}`,
            matchId: state.matchId, turnNumber: state.turnNumber, operatorId, playerId: launch.playerId,
            ...launch.aim };
        const result = this.lan?.isNetwork ? this.lan.launch(command) : this.match!.execute(command, operatorId);
        this.message = result.ok ? '' : `操作被拒绝：${result.reason}`;
        if (result.ok) this.playCue('launch', 0.75);
    };
    private readonly cancelTouch = (event: EventTouch): void => {
        const id = event.getID(); if (id !== null) this.gesture?.cancel(id);
        if (id !== null) this.lineupView?.touchCancel(id);
    };
    private readonly pause = (): void => {
        this.lan?.interrupt();
        this.paused = true; this.gesture?.cancel(); this.lineupView?.touchCancel();
        this.audioSource?.stop();
        this.match?.discardAccumulatedTime();
        this.draw();
    };
    private readonly resume = (): void => {
        if (this.background) return;
        this.paused = false; this.skipFrame = true;
    };
    private readonly hide = (): void => { this.background = true; this.pause(); };
    private readonly show = (): void => { this.background = false; this.layout(); this.resume(); };
    private listen(): void {
        if (this.listening) return; this.listening = true;
        input.on(Input.EventType.TOUCH_START, this.beginTouch, this);
        input.on(Input.EventType.TOUCH_MOVE, this.moveTouch, this);
        input.on(Input.EventType.TOUCH_END, this.endTouch, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.cancelTouch, this);
        game.on(Game.EVENT_HIDE, this.hide, this); game.on(Game.EVENT_SHOW, this.show, this);
        if (typeof window !== 'undefined') {
            window.addEventListener('blur', this.pause); window.addEventListener('focus', this.resume);
        }
    }
    onEnable(): void { if (this.match || this.lineupEditor || this.lan) { this.resume(); this.listen(); } }
    onDisable(): void {
        this.pause(); this.listening = false;
        input.off(Input.EventType.TOUCH_START, this.beginTouch, this);
        input.off(Input.EventType.TOUCH_MOVE, this.moveTouch, this);
        input.off(Input.EventType.TOUCH_END, this.endTouch, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.cancelTouch, this);
        game.off(Game.EVENT_HIDE, this.hide, this); game.off(Game.EVENT_SHOW, this.show, this);
        if (typeof window !== 'undefined') {
            window.removeEventListener('blur', this.pause); window.removeEventListener('focus', this.resume);
        }
    }
    update(deltaSeconds: number): void {
        if (this.paused) return;
        this.lan?.tick(deltaSeconds);
        if (this.lineupView) { this.lineupView.update(deltaSeconds); return; }
        this.feedbackSeconds = Math.max(0, this.feedbackSeconds - deltaSeconds);
        if (this.feedbackSeconds <= 0) this.feedbackOverlay = null;
        this.collisionCooldown = Math.max(0, this.collisionCooldown - deltaSeconds);
        if (this.skipFrame) this.skipFrame = false; else if (!this.lan?.isNetwork) this.match?.advance(deltaSeconds);
        const state = this.getState(); const status = this.getStatus();
        if (state && status) {
            this.collectFeedback(state, status);
            this.draw(state, status, deltaSeconds);
        }
    }
    private collectFeedback(state: GameState, status: SimulationStatus): void {
        const events = this.feedbackTracker.observe(state, status.reason);
        let suppressCollision = false;
        for (const event of events) {
            const overlay = overlayFor(event);
            if (overlay && (overlay.type === 'goal' || this.feedbackOverlay?.type !== 'goal')) {
                this.feedbackOverlay = overlay;
                this.feedbackSeconds = overlay.type === 'goal' ? goalCelebrationSeconds
                    : overlay.type === 'kickoff-violation' ? 1.25 : 0.95;
            }
            if (event.type === 'goal') { this.playCue('goal'); suppressCollision = true; }
            else if (event.type === 'kickoff-violation') {
                this.playCue('timeout', 0.9); suppressCollision = true;
            }
            else if (event.type === 'turn-timeout') this.playCue('timeout', 0.85);
            else { this.playCue('finish'); suppressCollision = true; }
        }
        const impact = this.physics?.consumeStrongestImpact() ?? 0;
        if (!suppressCollision && impact >= 0.035 && this.collisionCooldown <= 0) {
            this.playCue('collision', Math.min(1, 0.25 + impact * 0.9));
            this.collisionCooldown = 0.11;
        }
    }
    private playCue(cue: SoundCue, volume = 1): void {
        const clip = this.audioClips.get(cue);
        if (!clip || this.background) return;
        this.audioSource?.playOneShot(clip, volume);
    }
    private shareAim(state: GameState, gesture: ReturnType<LaunchGesture['preview']>, deltaSeconds: number): void {
        const lan = this.lan;
        if (!lan?.side || state.phase !== 'Aiming' || state.activeOperatorId !== lan.side) {
            this.sentAim = undefined; this.aimTime = 0; return;
        }
        this.aimTime += deltaSeconds;
        const last = this.sentAim?.turnNumber === state.turnNumber ? this.sentAim.preview : null;
        const shot = gesture?.aim;
        if (shot && last && this.aimTime < lanSettings.aimSeconds) return;
        const preview = shot ? { playerId: gesture!.playerId,
            aim: { ...shot, direction: effectiveAimDirection(state, shot.direction) } } : null;
        if (preview ? last && last.playerId === preview.playerId && last.aim.power === preview.aim.power
            && last.aim.curve === preview.aim.curve && last.aim.direction.x === preview.aim.direction.x
            && last.aim.direction.y === preview.aim.direction.y : !last) return;
        this.sentAim = { type: 'Aim', matchId: state.matchId, turnNumber: state.turnNumber, preview };
        this.aimTime = 0;
        lan.preview(this.sentAim);
    }
    private draw(state = this.getState(), status = this.getStatus(), deltaSeconds = 0): void {
        if (!state || !status || !this.screen) return;
        let gesture = this.gesture?.preview() ?? null;
        const selected = gesture && state.players.find(player => player.instanceId === gesture!.playerId);
        if (gesture && (state.phase !== 'Aiming' || state.turnNumber !== this.gestureTurn || selected?.ownerId !== state.activeOperatorId
            || Boolean(state.skills.forcedPlayerId && selected.instanceId !== state.skills.forcedPlayerId))) {
            this.gesture?.cancel(); gesture = null;
        }
        const side = state.activeOperatorId === 'blue' ? '蓝方' : '红方';
        const reasons = { ready: `${side}行动`, moving: '运动中，请等待停止', stopped: `${side}行动`,
            timeout: `运动超时，${side}行动`, invalid: `物理状态异常，${side}行动`,
            goal: `进球！${side}开球`, 'kickoff-violation': `开球违例，换${side}开球`,
            'turn-timeout': `瞄准超时，${side}行动`, 'skill-bonus': '内马尔连击 · 追加行动',
            finished: '比赛结束' };
        const result = state.result?.winnerId === null ? '平局'
            : state.result?.winnerId === 'blue' ? '蓝方获胜' : state.result ? '红方获胜' : '';
        const turnSeconds = Math.ceil(state.clock.turnRemainingMs / 1000);
        const skillTitle = state.skills.forcedPlayerId ? '内马尔连击 · 追加行动'
            : state.skills.aimWobble?.targetOperatorId === state.activeOperatorId ? 'C罗干扰 · 瞄准摆动中' : '';
        const title = this.paused ? '已暂停，回到画面继续'
            : state.phase === 'Finished' ? `比赛结束 · ${result}`
                : gesture ? `${skillTitle ? `${skillTitle} · ` : ''}力度 ${Math.round((gesture.aim?.power ?? 0) * 100)}% · 二指弯线，松手发射`
                    : state.phase === 'Aiming' && turnSeconds <= 5 ? `${side}行动 · 仅剩 ${turnSeconds} 秒`
                        : skillTitle || reasons[status.reason];
        const forcedPlayer = state.skills.forcedPlayerId
            ? state.players.find(player => player.instanceId === state.skills.forcedPlayerId) : undefined;
        const networkTitle = this.lan?.side && state.phase === 'Aiming' && !gesture
            ? state.activeOperatorId === this.lan.side ? '轮到你了 · 拖动己方球员发射' : '等待对方操作' : title;
        const turnInfo = `第 ${state.turnNumber} 回合 · 先手 ${state.random.firstOperatorId === 'blue' ? '蓝方' : '红方'}`
            + (this.lan?.side ? this.lan.side === 'blue' ? ' · 你是蓝队' : ' · 你是红队' : '');
        const restriction = forcedPlayer ? '仅可操作内马尔' : '';
        const lag = status.droppedSeconds > 0.01 ? '卡顿已限步' : '';
        const notices = restriction && lag ? `${restriction} · ${lag}` : restriction || lag;
        const opponent = this.opponentAim;
        const watching = opponent && aimMatchesTurn(opponent, state, state.activeOperatorId) ? opponent.preview : null;
        if (!watching) this.opponentAim = undefined;
        const motion = this.playback.advance(deltaSeconds);
        const display = motion ? { ...state, ball: motion.state.ball, players: motion.state.players } : state;
        this.screen.render(display, gesture ?? watching, this.message || networkTitle, notices ? `${turnInfo}\n${notices}` : turnInfo,
            this.physics?.getBallAngle?.() ?? motion?.angle ?? this.remoteBallAngle, this.feedbackOverlay,
            status.reason === 'goal' || status.reason === 'kickoff-violation' || status.reason === 'invalid',
            this.feedbackOverlay?.type === 'goal' ? goalCelebrationSeconds - this.feedbackSeconds : 0,
            deltaSeconds, !gesture && Boolean(watching));
        this.shareAim(state, gesture, deltaSeconds);
    }
    onDestroy(): void {
        if (this.content) view.off('canvas-resize', this.layout, this);
        this.lan?.dispose();
        this.audioSource?.stop(); this.physics?.dispose(); this.screen?.dispose(); this.lineupView?.dispose();
    }
}
