import { Camera, Color, Graphics, Label, Mask, Node, Sprite, SpriteFrame,
    UITransform, Vec3, isValid } from 'cc';
import type { ConditionSession, PlayerState, Vector2Data } from '../core/GameState';
import type { PlayerCatalog } from '../core/PlayerCatalog';
import { getPlayerTemplate, playerAuraBonuses, playerRarityPresentation } from '../core/PlayerCatalog';
import { formationDefinitions, formationPositions } from '../core/Lineup';
import type { FormationId } from '../core/Lineup';
import type { LineupDraftSnapshot, LineupEdit } from '../application/LineupEditor';
import { avatarName, drawConditionBadge, PlayerInfoView } from './PlayerInfoView';

/** 720×1280 设计坐标中的交互初值，按试玩调整，不改变规则层。 */
export const lineupInteraction = Object.freeze({
    holdSeconds: 0.2, moveTolerance: 14, edgeSize: 96, maxEdgeSpeed: 720,
    viewportTop: 470, viewportBottom: -530, viewportWidth: 692,
    benchFirstY: -380, rowStep: 158, benchColumns: 4, benchColumnStep: 160,
    benchCardWidth: 150, benchCardHeight: 146,
});
const viewportHeight = lineupInteraction.viewportTop - lineupInteraction.viewportBottom;
const viewportCenterY = (lineupInteraction.viewportTop + lineupInteraction.viewportBottom) / 2;
const firstBenchRowDepth = lineupInteraction.viewportTop - lineupInteraction.benchFirstY + lineupInteraction.benchCardHeight / 2;
const footerActionY = -568;
type Source = { kind: 'bench'; templateId: string }
    | { kind: 'slot'; slot: number; templateId: string };
type Touch = { id: number; start: Vector2Data; last: Vector2Data; source?: Source;
    mode: 'pending' | 'scroll' | 'drag' | 'button' | 'modal'; heldSeconds: number;
    button?: 'back' | 'confirm'; formationId?: FormationId; close?: boolean };

/** 唯一赛前页面；内容连续滚动，阵容只通过 LineupEditor 修改。 */
export class LineupView {
    readonly root: Node;
    private readonly header: Node;
    private readonly footer: Node;
    private readonly headerBackground: Node;
    private readonly footerBackground: Node;
    private readonly menuButton?: Node;
    private readonly viewport: UITransform;
    private readonly content: Node;
    private readonly title: Label;
    private readonly subtitle: Label;
    private readonly benchTitle: Label;
    private readonly confirmLabel: Label;
    private readonly backButton: Node;
    private readonly confirmButton: Node;
    private readonly targetRing: Graphics;
    private readonly info: PlayerInfoView;
    private snapshot!: LineupDraftSnapshot;
    private slotPoints: readonly Vector2Data[] = [];
    private readonly slotCards: Node[] = [];
    private readonly benchCards: Node[] = [];
    private readonly formationButtons: { id: FormationId; node: Node }[] = [];
    private scrollOffset = 0;
    private verticalExtra = 0;
    private viewportWidth: number = lineupInteraction.viewportWidth;
    private benchColumns: number = lineupInteraction.benchColumns;
    private benchColumnStep: number = lineupInteraction.benchColumnStep;
    private scrollScale = 1;
    private touch?: Touch;
    private ghost?: Node;

    constructor(parent: Node, private readonly camera: Camera, private readonly catalog: PlayerCatalog,
        private readonly portraits: ReadonlyMap<string, SpriteFrame>,
        private readonly submit: (edit: LineupEdit) => void,
        private readonly conditions: ConditionSession = { seed: 0, randomState: 0, values: {} },
        exit?: () => void) {
        this.root = this.node(parent, 'LineupScreen', 720, 1280);
        const viewport = this.node(this.root, 'LineupViewport', lineupInteraction.viewportWidth, viewportHeight);
        this.viewport = viewport.getComponent(UITransform)!;
        viewport.setPosition(0, viewportCenterY);
        const mask = viewport.addComponent(Mask); mask.type = Mask.Type.GRAPHICS_RECT;
        this.content = this.node(viewport, 'LineupContent', lineupInteraction.viewportWidth, viewportHeight);
        this.content.setPosition(0, -viewportCenterY);
        this.drawPitch();
        this.benchTitle = this.label(this.content, '', -178, -230, 25, 300);
        this.label(this.content, '上滑浏览 · 长按球员拖入球场', 132, -230, 17, 330);
        this.label(this.content, '轻点查看信息 · 拖到位置后松手换人', 0, -266, 17, 640);
        this.targetRing = this.node(this.content, 'DropTarget', lineupInteraction.viewportWidth, viewportHeight).addComponent(Graphics);
        // 固定标题/操作区与拖动头像均在滚动遮罩之外。
        this.header = this.node(this.root, 'Header', 720, 170);
        this.headerBackground = this.panel(this.header, 'HeaderBackground', 720, 170, 0, 555, new Color(12, 37, 49), 0);
        this.title = this.label(this.header, '', 0, 588, 35, 320);
        this.subtitle = this.label(this.header, '', 0, 535, 20, 650);
        this.label(this.header, '上下滑动浏览 · 长按拖动换人', 0, 498, 18, 650);
        this.footer = this.node(this.root, 'Footer', 720, 110);
        this.footerBackground = this.panel(this.footer, 'FooterBackground', 720, 110, 0, -585, new Color(12, 37, 49), 0);
        this.backButton = this.button(this.footer, -255, footerActionY, 150, '返回蓝队', new Color(48, 72, 88));
        this.confirmButton = this.button(this.footer, 0, footerActionY, 470, '', new Color(47, 150, 126));
        this.confirmLabel = this.label(this.confirmButton, '', 0, 0, 25, 438);
        this.label(this.footer, '长按首发可拖动交换站位', 0, -618, 16, 650);
        this.info = new PlayerInfoView(this.root, catalog, portraits);
        if (exit) {
            this.menuButton = this.button(this.header, -256, 588, 156, '返回菜单', new Color(48, 72, 88));
            this.menuButton.on(Node.EventType.TOUCH_END, exit);
        }
        const { width, height } = parent.getComponent(UITransform)!;
        this.resize(width, height);
    }

    resize(width: number, height: number): void {
        this.clearGesture();
        this.verticalExtra = (height - 1280) / 2;
        this.viewportWidth = Math.min(1024, Math.max(664, width - 28));
        this.benchColumns = Math.min(6, Math.max(lineupInteraction.benchColumns,
            Math.floor((this.viewportWidth - 52) / lineupInteraction.benchColumnStep)));
        this.benchColumnStep = Math.min(180, Math.max(lineupInteraction.benchColumnStep,
            (this.viewportWidth - 52) / this.benchColumns));
        const availableHeight = viewportHeight + 2 * this.verticalExtra;
        // 短屏只缩紧滚动区，确保首行候补与首发区在首屏可见。
        this.scrollScale = Math.min(1, (availableHeight - 12) / firstBenchRowDepth);
        this.header.setPosition(0, this.verticalExtra);
        this.footer.setPosition(0, -this.verticalExtra);
        this.headerBackground.setScale(width / 720, 1, 1);
        this.footerBackground.setScale(width / 720, 1, 1);
        this.menuButton?.setPosition(Math.min(-248, -width / 2 + 104), 588);
        this.viewport.setContentSize(this.viewportWidth, availableHeight);
        this.root.getComponent(UITransform)!.setContentSize(width, height);
        this.content.setScale(this.scrollScale, this.scrollScale, 1);
        this.placeBenchCards();
        this.info.resize();
        this.setScroll(this.scrollOffset);
    }

    setDraft(snapshot: LineupDraftSnapshot): void {
        this.clearGesture();
        const sideChanged = this.snapshot?.side !== snapshot.side;
        this.snapshot = snapshot;
        if (sideChanged) { this.scrollOffset = 0; this.info.close(); }
        const sideName = snapshot.side === 'blue' ? '蓝队' : '红队';
        this.title.string = sideName + ' · 选择首发';
        this.title.color = snapshot.side === 'blue' ? new Color(111, 201, 255) : new Color(255, 133, 134);
        this.subtitle.string = snapshot.singleSide ? '联机选人 · 仅设置自己的 5 个位置' : snapshot.side === 'blue' ? '第 1 步 / 2 · 布置蓝队的 5 个位置'
            : '第 2 步 / 2 · 布置红队的 5 个位置';
        this.confirmLabel.string = snapshot.singleSide ? '确认阵容 · 准备比赛' : snapshot.side === 'blue' ? '确认蓝队 →' : '确认红队 · 开始比赛';
        this.backButton.active = !snapshot.singleSide && snapshot.side === 'red';
        this.confirmButton.setPosition(this.backButton.active ? 77 : 0, footerActionY);
        this.benchTitle.string = '候补仓库 · ' + snapshot.bench.length + ' 人';
        this.slotPoints = formationPositions(snapshot.formationId, 'blue').map(point => ({
            x: point.x * 90, y: 102 + (point.y + 3) * 170,
        }));
        for (const node of [...this.slotCards, ...this.benchCards]) node.destroy();
        for (const item of this.formationButtons) item.node.destroy();
        this.slotCards.length = 0; this.benchCards.length = 0; this.formationButtons.length = 0;
        formationDefinitions.forEach((formation, index) => {
            const x = (index - 1) * 194;
            const selected = formation.id === snapshot.formationId;
            const node = this.panel(this.content, 'Formation-' + formation.id, 180, 50, x, 433,
                selected ? new Color(47, 150, 126) : new Color(35, 70, 81), 14);
            this.label(node, formation.label, 0, 0, 22, 174);
            this.formationButtons.push({ id: formation.id, node });
        });
        snapshot[snapshot.side].forEach((id, slot) => {
            const card = this.playerCard(this.content, id, true);
            card.setPosition(this.slotPoints[slot].x, this.slotPoints[slot].y);
            this.slotCards.push(card);
        });
        for (const id of snapshot.bench) this.benchCards.push(this.playerCard(this.content, id, false));
        this.placeBenchCards();
        this.targetRing.node.setSiblingIndex(this.content.children.length - 1);
        this.setScroll(this.scrollOffset);
    }
    private placeBenchCards(): void {
        this.benchCards.forEach((card, index) => {
            card.setPosition((index % this.benchColumns - (this.benchColumns - 1) / 2) * this.benchColumnStep,
                lineupInteraction.benchFirstY - Math.floor(index / this.benchColumns) * lineupInteraction.rowStep);
        });
    }

    touchStart(id: number, screenPoint: Vector2Data): boolean {
        if (this.touch) return true; // 第二触点不接管本次手势。
        const point = this.local(screenPoint);
        if (this.info.isOpen) {
            this.touch = { id, start: point, last: point, mode: 'modal', heldSeconds: 0,
                close: this.info.hitClose(point) }; return true;
        }
        const button = this.hitsFooterButton(this.backButton, point) ? 'back'
            : this.hitsFooterButton(this.confirmButton, point) ? 'confirm' : undefined;
        if (button) {
            this.touch = { id, start: point, last: point, mode: 'button', heldSeconds: 0, button };
            return true;
        }
        if (!this.insideViewport(point)) return true;
        const source = this.hitSource(point);
        const formationId = this.hitFormation(point);
        this.touch = { id, start: point, last: point, mode: 'pending', heldSeconds: 0, source,
            formationId: formationId ?? undefined };
        return true;
    }

    touchMove(id: number, screenPoint: Vector2Data): void {
        const touch = this.touch; if (!touch || touch.id !== id) return;
        const point = this.local(screenPoint);
        if (touch.mode === 'pending' && this.distance(point, touch.start) > lineupInteraction.moveTolerance) {
            touch.mode = 'scroll'; touch.source = undefined; touch.formationId = undefined;
            this.setScroll(this.scrollOffset + point.y - touch.start.y);
        } else if (touch.mode === 'scroll') {
            this.setScroll(this.scrollOffset + point.y - touch.last.y);
        } else if (touch.mode === 'drag') {
            this.placeGhost(point); this.showTarget(this.hitSlot(point));
        }
        touch.last = point;
    }

    /** 由 Boot 提供帧时长，长按不读取系统时间，自动滚动与帧率无关。 */
    update(deltaSeconds: number): void {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return;
        const touch = this.touch; if (!touch || this.info.isOpen) return;
        if (touch.mode === 'pending' && touch.source) {
            touch.heldSeconds += deltaSeconds;
            if (touch.heldSeconds >= lineupInteraction.holdSeconds) {
                touch.mode = 'drag';
                this.ghost = this.playerCard(this.root, touch.source.templateId, true);
                this.placeGhost(touch.last); this.showTarget(this.hitSlot(touch.last));
            }
        }
        if (touch.mode !== 'drag') return;
        const { viewportTop, viewportBottom, edgeSize, maxEdgeSpeed } = lineupInteraction;
        const point = touch.last;
        if (Math.abs(point.x) > this.viewportWidth / 2) return;
        const top = Math.max(0, Math.min(1, (point.y - (viewportTop + this.verticalExtra - edgeSize)) / edgeSize));
        const bottom = Math.max(0, Math.min(1, (viewportBottom - this.verticalExtra + edgeSize - point.y) / edgeSize));
        // 卡顿单帧限位，避免拖动时内容突然跳过目标。
        this.setScroll(this.scrollOffset + (bottom - top) * maxEdgeSpeed * Math.min(deltaSeconds, 0.05));
        this.showTarget(this.hitSlot(point));
    }

    touchEnd(id: number, screenPoint: Vector2Data): void {
        const touch = this.touch; if (!touch || touch.id !== id) return;
        const point = this.local(screenPoint);
        this.clearGesture(); // 提交前释放手势，setDraft 重建节点不会遗留拖动状态。
        const shortTap = this.distance(point, touch.start) <= lineupInteraction.moveTolerance;
        if (touch.mode === 'modal') {
            if (shortTap && touch.close && this.info.hitClose(point)) this.info.close();
            return;
        }
        if (touch.mode === 'button' && shortTap) {
            const back = touch.button === 'back';
            if (this.hitsFooterButton(back ? this.backButton : this.confirmButton, point)) {
                this.submit({ type: back ? 'BackToBlue' : 'ConfirmSide' });
            }
            return;
        }
        if (touch.mode === 'pending' && shortTap) {
            if (touch.source) {
                const id = touch.source.templateId;
                const side = this.snapshot.side;
                // 赛前仅预览当前队已上阵球员的己方半场光环，候补尚未获得场上技能。
                const players: PlayerState[] = this.snapshot[side].map((templateId, index) => ({
                    instanceId: `${side}-${index}`, templateId, ownerId: side,
                    position: { x: 0, y: side === 'blue' ? -1 : 1 }, velocity: { x: 0, y: 0 },
                    skill: getPlayerTemplate(this.catalog, templateId).skill,
                }));
                const target = players.find(p => p.templateId === id);
                this.info.show(id, this.conditions?.values[id] ?? 'normal',
                    target ? playerAuraBonuses(target, { players }) : {});
            }
            else if (touch.formationId) this.submit({ type: 'SelectFormation', formationId: touch.formationId });
            return;
        }
        if (touch.mode !== 'drag' || !touch.source) return;
        const slot = this.hitSlot(point); if (slot === null) return;
        if (touch.source.kind === 'bench') this.submit({ type: 'ReplaceFromBench',
            templateId: touch.source.templateId, slot });
        else if (slot !== touch.source.slot) this.submit({ type: 'SwapSlots', from: touch.source.slot, to: slot });
    }

    touchCancel(id?: number): void {
        if (id !== undefined && this.touch?.id !== id) return;
        this.clearGesture();
    }
    private distance(a: Vector2Data, b: Vector2Data): number { return Math.hypot(a.x - b.x, a.y - b.y); }
    private clearGesture(): void {
        this.touch = undefined; this.showTarget(null);
        this.ghost?.destroy(); this.ghost = undefined;
    }
    private setScroll(offset: number): void {
        this.scrollOffset = Math.max(0, Math.min(this.maxScroll(), offset));
        this.content.setPosition(0, this.contentOriginY - viewportCenterY);
    }
    private get contentOriginY(): number {
        // 等比缩放时，以遮罩上沿为锚点，再叠加滚动偏移。
        return this.verticalExtra + (1 - this.scrollScale) * lineupInteraction.viewportTop + this.scrollOffset;
    }
    private toContent(point: Vector2Data): Vector2Data {
        return { x: point.x / this.scrollScale, y: (point.y - this.contentOriginY) / this.scrollScale };
    }
    private maxScroll(): number {
        const rows = Math.ceil(this.benchCards.length / this.benchColumns);
        const bottom = rows > 0 ? lineupInteraction.benchFirstY - (rows - 1) * lineupInteraction.rowStep
            - lineupInteraction.benchCardHeight / 2 - 12 : -280;
        return Math.max(0, (lineupInteraction.viewportTop - bottom) * this.scrollScale - (viewportHeight + 2 * this.verticalExtra));
    }
    private insideViewport(point: Vector2Data): boolean {
        return Math.abs(point.x) <= this.viewportWidth / 2
            && point.y >= lineupInteraction.viewportBottom - this.verticalExtra
            && point.y <= lineupInteraction.viewportTop + this.verticalExtra;
    }
    private hitsFooterButton(button: Node, point: Vector2Data): boolean {
        if (!button.active) return false;
        const { width, height } = button.getComponent(UITransform)!;
        return Math.abs(point.x - button.position.x) <= width / 2
            && Math.abs(point.y + this.verticalExtra - button.position.y) <= height / 2;
    }
    private hitSlot(point: Vector2Data): number | null {
        if (!this.insideViewport(point)) return null;
        const { x, y } = this.toContent(point);
        const slot = this.slotPoints.findIndex(p => Math.abs(x - p.x) <= 60 && Math.abs(y - p.y) <= 56);
        return slot < 0 ? null : slot;
    }
    private hitSource(point: Vector2Data): Source | undefined {
        const slot = this.hitSlot(point);
        if (slot !== null) return { kind: 'slot', slot, templateId: this.snapshot[this.snapshot.side][slot] };
        const { x, y } = this.toContent(point);
        const index = this.benchCards.findIndex(card => Math.abs(x - card.position.x) <= lineupInteraction.benchCardWidth / 2
            && Math.abs(y - card.position.y) <= lineupInteraction.benchCardHeight / 2);
        return index < 0 ? undefined : { kind: 'bench', templateId: this.snapshot.bench[index] };
    }
    private hitFormation(point: Vector2Data): FormationId | null {
        const { x, y } = this.toContent(point);
        return this.formationButtons.find(item => Math.abs(x - item.node.position.x) <= 90
            && Math.abs(y - item.node.position.y) <= 25)?.id ?? null;
    }
    private placeGhost(point: Vector2Data): void {
        this.ghost?.setPosition(point.x, point.y);
        this.ghost?.setSiblingIndex(this.root.children.length - 1);
    }
    private showTarget(slot: number | null): void {
        this.targetRing.clear();
        if (slot === null || (this.touch?.source?.kind === 'slot' && this.touch.source.slot === slot)) return;
        this.targetRing.strokeColor = new Color(255, 219, 113); this.targetRing.lineWidth = 6;
        this.targetRing.roundRect(this.slotPoints[slot].x - 63, this.slotPoints[slot].y - 59, 126, 118, 18);
        this.targetRing.stroke();
    }
    private local(point: Vector2Data): Vector2Data {
        const world = this.camera.screenToWorld(new Vec3(point.x, point.y, 0));
        const local = this.root.getComponent(UITransform)!.convertToNodeSpaceAR(world);
        return { x: local.x, y: local.y };
    }
    private drawPitch(): void {
        const frame = this.panel(this.content, 'PitchFrame', 660, 600, 0, 96, new Color(18, 57, 52), 24);
        const pitch = this.panel(frame, 'Pitch', 620, 560, 0, 0, new Color(34, 124, 82), 12);
        const art = pitch.getComponent(Graphics)!;
        art.fillColor = new Color(28, 106, 74);
        for (let i = 0; i < 8; i += 2) { art.rect(-300, -270 + i * 67.5, 600, 67.5); art.fill(); }
        art.strokeColor = new Color(193, 239, 206, 160); art.lineWidth = 3;
        art.rect(-300, -270, 600, 540); art.rect(-125, -270, 250, 70); art.stroke();
        art.moveTo(-300, 270); art.lineTo(300, 270); art.stroke();
        this.label(frame, '↑ 进攻方向', 0, 286, 16, 250, 26);
        this.label(frame, '己方球门', 0, -286, 16, 250, 26);
    }
    private playerCard(parent: Node, id: string, field: boolean): Node {
        const template = getPlayerTemplate(this.catalog, id); const frame = this.portraits.get(id);
        const width = field ? 120 : lineupInteraction.benchCardWidth;
        const height = field ? 108 : lineupInteraction.benchCardHeight;
        const card = this.panel(parent, 'Card-' + id, width, height, 0, 0,
            field ? new Color(11, 42, 54, 240) : new Color(29, 42, 59), 18);
        const [r, green, b] = playerRarityPresentation(template.rarity).rgb;
        const rarity = new Color(r, green, b);
        const g = card.getComponent(Graphics)!; g.strokeColor = rarity;
        g.lineWidth = field ? 4 : 2.5; g.stroke();
        if (!field) this.panel(card, 'TierAccent', 72, 4, 0, 68, rarity, 2);
        const size = field ? 68 : 86;
        const avatar = this.node(card, 'Avatar', size, size); avatar.setPosition(0, field ? 15 : 13);
        if (frame) {
            const mask = avatar.addComponent(Mask); mask.type = Mask.Type.GRAPHICS_ELLIPSE; mask.segments = 32;
            const image = this.node(avatar, 'Image', size, size);
            const sprite = image.addComponent(Sprite); sprite.sizeMode = Sprite.SizeMode.CUSTOM; sprite.spriteFrame = frame;
        } else {
            const art = avatar.addComponent(Graphics); art.fillColor = new Color(24, 91, 104);
            art.circle(0, 0, size / 2); art.fill();
            const name = avatarName(template.name);
            this.label(avatar, name, 0, 0, name.length > 4 ? 13 : 16,
                size - 14, Math.round(size * 0.62), new Color(233, 247, 246), true);
        }
        this.label(card, template.name, 0, field ? -34 : -49, 18, field ? 108 : 134, 28,
            new Color(240, 244, 248));
        const condition = this.conditions?.values[id] ?? 'normal';
        if (condition !== 'normal') {
            const badge = this.node(card, 'ConditionBadge', 28, 34);
            badge.setPosition(width / 2 - 18, height / 2 - 23);
            drawConditionBadge(badge.addComponent(Graphics), condition, 0, 0, 27);
        }
        return card;
    }
    private button(parent: Node, x: number, y: number, width: number, name: string, color: Color): Node {
        const button = this.panel(parent, name, width, 66, x, y, color, 16);
        if (name) this.label(button, name, 0, 0, 22, width - 16);
        return button;
    }
    private panel(parent: Node, name: string, width: number, height: number,
        x: number, y: number, color: Color, radius: number): Node {
        const node = this.node(parent, name, width, height); node.setPosition(x, y);
        const g = node.addComponent(Graphics); g.fillColor = color;
        if (radius) g.roundRect(-width / 2, -height / 2, width, height, radius);
        else g.rect(-width / 2, -height / 2, width, height);
        g.fill(); return node;
    }
    private node(parent: Node, name: string, width: number, height: number): Node {
        const node = new Node(name); node.layer = parent.layer; parent.addChild(node);
        node.addComponent(UITransform).setContentSize(width, height); return node;
    }
    private label(parent: Node, text: string, x: number, y: number, size: number, width: number, height = size + 12,
        color = new Color(233, 247, 246), wrap = false): Label {
        const node = this.node(parent, 'Text', width, height); node.setPosition(x, y);
        const label = node.addComponent(Label); label.fontSize = size;
        label.lineHeight = size + 4; label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER; label.color = color;
        label.overflow = Label.Overflow.SHRINK; label.enableWrapText = wrap; label.string = text;
        return label;
    }
    dispose(): void { this.clearGesture(); this.info.dispose(); if (isValid(this.root, true)) this.root.destroy(); }
}
