import { Node, UITransform, UIOpacity, Graphics, Color, Label, Vec3, isValid, Camera,
    Mask, Sprite, SpriteFrame } from 'cc';
import type { GameState, Vector2Data } from '../core/GameState';
import type { PrototypeConfig } from '../core/PrototypeConfig';
import { aimGuide, aimOffset, type LaunchGesture } from '../core/LaunchGesture';
import type { PlayerCatalog } from '../core/PlayerCatalog';
import { getPlayerTemplate, matchPlayerTemplate, playerGameplayValues } from '../core/PlayerCatalog';
import type { MatchOverlay, MatchSide } from './MatchFeedback';
import { goalCelebrationSeconds, matchClock, sideLabel } from './MatchFeedback';
import { avatarName, drawConditionBadge } from './PlayerInfoView';
import { BallSurface } from './BallSurface';

const pixelsPerMeter = 80;
const goalMargin = 6;
const panelGap = 8;
const buttonHeight = 62;
const endSpaceMin = buttonHeight + 2 * (panelGap - 1);
const blueInk = new Color(27, 74, 117);
const redInk = new Color(143, 43, 65);

function samePoint(a: Vector2Data, b: Vector2Data): boolean { return a.x === b.x && a.y === b.y; }

/** 从权威位置和自旋绘制皮球，物理节点不挂在本视图下。 */
export class PrototypeView {
    readonly root: Node;
    private readonly field: UITransform;
    private readonly surround: Graphics;
    private readonly header: Node;
    private readonly footer: Node;
    private readonly scorePanel: Node;
    private readonly turnPanel: Node;
    private readonly infoPanel: Node;
    private readonly modeButton?: Node;
    private readonly bodies: Graphics;
    private readonly ball: Graphics;
    private readonly ballSurface = new BallSurface();
    private readonly portraitLayer: Node;
    private readonly portraitNodes = new Map<string, { node: Node; templateId: string }>();
    private readonly powerCircle: Graphics;
    private readonly aim: Graphics;
    private readonly status: Label;
    private readonly info: Label;
    private readonly blueScore: Label;
    private readonly redScore: Label;
    private readonly clock: Label;
    private readonly turnClock: Label;
    private readonly activeRestartButton: Node;
    private readonly eventPanel: Node;
    private readonly eventTitle: Label;
    private readonly eventDetail: Label;
    private readonly goalCelebration: Node;
    private readonly goalCard: UIOpacity;
    private readonly goalConfetti: UIOpacity;
    private readonly goalTitle: Label;
    private readonly goalScore: Label;
    private readonly resultPanel: Node;
    private readonly resultTitle: Label;
    private readonly resultScore: Label;
    private bodyFrame?: GameState;
    private ballFrame?: { readonly matchId: string; readonly position: Vector2Data; readonly angle: number; readonly respotted: boolean };
    private powerFrame?: readonly number[];
    private aimFrame?: readonly number[];

    constructor(parent: Node, private readonly camera: Camera, private readonly config: PrototypeConfig, restart: () => void,
        editLineups: () => void,
        private readonly catalog?: PlayerCatalog, private readonly portraitFrames?: ReadonlyMap<string, SpriteFrame>,
        networkExit?: () => void, modeMenu?: () => void) {
        this.root = this.node(parent, 'Match', 720, 1280);
        this.surround = this.node(this.root, 'PitchSurround', 0, 0).addComponent(Graphics);
        this.header = this.node(this.root, 'MatchHeader', 0, 0);
        const panelColor = new Color(15, 31, 45, 245);
        this.scorePanel = this.panel(this.header, 'MatchScore', 210, buttonHeight, 0, 0,
            new Color(255, 243, 208), 12);
        this.turnPanel = this.panel(this.header, 'MatchTurn', 210, buttonHeight, 0, 0, panelColor, 12);
        const blueBadge = this.panel(this.scorePanel, 'BlueScore', 86, 32, -51, 10, new Color(163, 217, 255), 12);
        const redBadge = this.panel(this.scorePanel, 'RedScore', 86, 32, 51, 10, new Color(255, 181, 191), 12);
        this.blueScore = this.label(blueBadge, '', 0, 23, 28);
        this.blueScore.color = blueInk; this.blueScore.isBold = true;
        this.redScore = this.label(redBadge, '', 0, 23, 28);
        this.redScore.color = redInk; this.redScore.isBold = true;
        const divider = this.label(this.scorePanel, ':', 10, 22);
        divider.color = new Color(121, 90, 52); divider.isBold = true;
        this.clock = this.label(this.scorePanel, '', -17, 18, 24);
        this.clock.color = new Color(84, 67, 57);
        this.turnClock = this.label(this.turnPanel, '', 17, 20, 24);
        this.status = this.label(this.turnPanel, '', -11, 17, 38, true);
        const field = this.node(this.root, 'Field', config.fieldWidth * pixelsPerMeter, config.fieldHeight * pixelsPerMeter);
        this.field = field.getComponent(UITransform)!;
        const g = field.addComponent(Graphics);
        const w = config.fieldWidth * pixelsPerMeter; const h = config.fieldHeight * pixelsPerMeter;
        this.drawGrass(g, w, h);
        this.drawCornerSprings(g, w, h);
        g.strokeColor = new Color(234, 244, 223, 232); g.lineWidth = 3;
        const goalWidth = config.goalWidth * pixelsPerMeter;
        const goalDepth = config.goalDepth * pixelsPerMeter;
        g.rect(-goalWidth / 2, h / 2, goalWidth, goalDepth);
        g.rect(-goalWidth / 2, -h / 2 - goalDepth, goalWidth, goalDepth);
        // 边线内移半个描边宽度，草皮贴边时仍能看到完整的线。
        const sideLine = w / 2 - g.lineWidth / 2;
        g.moveTo(-sideLine, -h / 2); g.lineTo(-sideLine, h / 2); g.lineTo(-goalWidth / 2, h / 2);
        g.moveTo(goalWidth / 2, h / 2); g.lineTo(sideLine, h / 2); g.lineTo(sideLine, -h / 2);
        g.lineTo(goalWidth / 2, -h / 2); g.moveTo(-goalWidth / 2, -h / 2); g.lineTo(-sideLine, -h / 2);
        g.moveTo(-w / 2, 0); g.lineTo(w / 2, 0); g.stroke();
        g.circle(0, 0, 72); g.stroke();
        g.rect(-120, -h / 2, 240, 115); g.rect(-120, h / 2 - 115, 240, 115); g.stroke();
        this.powerCircle = this.node(field, 'PowerCircle', w, h).addComponent(Graphics);
        this.bodies = this.node(field, 'Bodies', w, h).addComponent(Graphics);
        this.ball = this.node(field, 'Ball', w, h).addComponent(Graphics);
        this.portraitLayer = this.node(field, 'Portraits', w, h);
        this.aim = this.node(field, 'Aim', w, h).addComponent(Graphics);
        this.footer = this.node(this.root, 'MatchFooter', 0, 0);
        this.infoPanel = this.panel(this.footer, 'MatchInfo', 210, buttonHeight, 0, 0, panelColor, 12);
        this.info = this.label(this.infoPanel, '', 0, 17, 56, true);
        this.activeRestartButton = this.button(this.footer, networkExit ? '退出房间' : '重新开始', 0, 0, networkExit ?? restart, 210);
        if (modeMenu) this.modeButton = this.button(this.footer, '切换模式', 0, 0, modeMenu, 100);

        this.eventPanel = this.panel(this.root, 'EventFeedback', 520, 174, 0, 20,
            new Color(18, 30, 39, 238), 22);
        this.eventTitle = this.label(this.eventPanel, '', 28, 40);
        this.eventTitle.color = new Color(255, 157, 91);
        this.eventDetail = this.label(this.eventPanel, '', -30, 25, 60, true);
        this.eventPanel.active = false;

        this.goalCelebration = this.node(this.root, 'GoalCelebration', 636, 320);
        const confetti = this.node(this.goalCelebration, 'Confetti', 636, 320);
        this.goalConfetti = confetti.addComponent(UIOpacity);
        this.drawGoalConfetti(this.node(confetti, 'Pieces', 636, 320).addComponent(Graphics));
        const card = this.node(this.goalCelebration, 'GoalCard', 492, 192);
        this.goalCard = card.addComponent(UIOpacity);
        this.drawGoalCard(this.node(card, 'CardFace', 492, 192).addComponent(Graphics));
        this.goalTitle = this.label(card, '', 28, 65, 78);
        this.goalTitle.isBold = true;
        const goalBadge = this.panel(card, 'GoalScore', 246, 54, 0, -44, new Color(26, 53, 69), 22);
        this.goalScore = this.label(goalBadge, '', 0, 30, 42);
        this.goalScore.isBold = true;
        this.goalCelebration.active = false;

        this.resultPanel = this.panel(this.root, 'MatchResult', 590, 370, 0, 12,
            new Color(10, 23, 34, 248), 26);
        this.resultTitle = this.label(this.resultPanel, '', 105, 42);
        this.resultScore = this.label(this.resultPanel, '', 40, 31);
        this.label(this.resultPanel, '比赛时间结束', -14, 20).color = new Color(177, 194, 202);
        this.button(this.resultPanel, '再来一局', -137, -112, restart, 240);
        this.button(this.resultPanel, networkExit ? '退出房间' : '调整阵容', 137, -112, networkExit ?? editLineups, 240);
        this.resultPanel.active = false;
        const { width, height } = parent.getComponent(UITransform)!;
        this.resize(width, height);
    }
    resize(width: number, height: number): void {
        this.root.getComponent(UITransform)!.setContentSize(width, height);
        const goalDepth = this.config.goalDepth * pixelsPerMeter;
        const goalWidth = this.config.goalWidth * pixelsPerMeter;
        // 普通竖屏按宽度缩放。短屏至少留出完整球门和一行控件所需的高度。
        const scale = Math.min(width / this.field.width,
            (height - 2 * goalMargin) / (this.field.height + 2 * goalDepth),
            (height - 2 * endSpaceMin) / this.field.height);
        this.field.node.setScale(scale, scale, 1);
        const fieldEdge = this.field.height * scale / 2;
        const endCenter = (height / 2 + fieldEdge) / 2;
        const wingWidth = Math.min(320, (width - goalWidth * scale) / 2 - 2 * panelGap);
        const wingX = width / 2 - panelGap - wingWidth / 2;
        this.header.setPosition(0, endCenter);
        this.footer.setPosition(0, -endCenter);
        this.layoutPanel(this.scorePanel, -wingX, wingWidth);
        const scoreBadgeWidth = (wingWidth - 42) / 2;
        const scoreBadgeX = (scoreBadgeWidth + 26) / 2;
        this.layoutPanel(this.blueScore.node.parent!, -scoreBadgeX, scoreBadgeWidth, 10);
        this.layoutPanel(this.redScore.node.parent!, scoreBadgeX, scoreBadgeWidth, 10);
        this.layoutPanel(this.turnPanel, wingX, wingWidth);
        this.layoutPanel(this.infoPanel, wingX, wingWidth);
        const actionWidth = this.modeButton ? (wingWidth - panelGap) / 2 : wingWidth;
        const actionOffset = this.modeButton ? (actionWidth + panelGap) / 2 : 0;
        this.layoutPanel(this.activeRestartButton, -wingX - actionOffset, actionWidth);
        if (this.modeButton) this.layoutPanel(this.modeButton, -wingX + actionOffset, actionWidth);
        this.drawSurround(width, height, fieldEdge);
    }
    private drawSurround(width: number, height: number, fieldEdge: number): void {
        const graphics = this.surround;
        graphics.clear();
        graphics.fillColor = new Color(12, 27, 37);
        graphics.rect(-width / 2, -height / 2, width, height); graphics.fill();
        graphics.fillColor = new Color(20, 49, 55);
        graphics.rect(-width / 2, fieldEdge, width, 5);
        graphics.rect(-width / 2, -fieldEdge - 5, width, 5);
        graphics.fill();
    }
    private layoutPanel(row: Node, x: number, width: number, y = 0): void {
        row.setPosition(x, y);
        const rect = row.getComponent(UITransform)!;
        rect.setContentSize(width, rect.height);
        for (const child of row.children) {
            if (!child.getComponent(Label)) continue;
            const label = child.getComponent(UITransform)!;
            label.setContentSize(width - 12, label.height);
        }
        this.drawPanel(row, 12);
    }
    private drawGoalCard(graphics: Graphics): void {
        graphics.fillColor = new Color(9, 30, 38, 180);
        graphics.roundRect(-246, -103, 492, 192, 36); graphics.fill();
        graphics.fillColor = new Color(246, 169, 66);
        graphics.roundRect(-246, -96, 492, 192, 36); graphics.fill();
        graphics.fillColor = new Color(255, 247, 220);
        graphics.roundRect(-238, -88, 476, 176, 29); graphics.fill();
    }
    private drawGoalConfetti(graphics: Graphics): void {
        const colors = [new Color(255, 219, 104), new Color(113, 204, 255),
            new Color(255, 145, 167), new Color(181, 239, 155)];
        for (let index = 0; index < 20; index++) {
            const angle = index * Math.PI / 10;
            const x = Math.cos(angle) * (266 + index % 3 * 18);
            const y = Math.sin(angle) * (119 + index % 4 * 9);
            const size = 5 + index % 3 * 3;
            graphics.fillColor = colors[index % colors.length];
            if (index % 2 === 0) {
                graphics.circle(x, y, size * 0.65);
            } else {
                graphics.moveTo(x, y + size * 1.4);
                graphics.lineTo(x + size, y);
                graphics.lineTo(x, y - size * 1.4);
                graphics.lineTo(x - size, y);
                graphics.close();
            }
            graphics.fill();
        }
    }
    private renderGoal(goal: Extract<MatchOverlay, { type: 'goal' }> | null, elapsed: number): void {
        this.goalCelebration.active = goal !== null;
        if (!goal) return;
        this.goalTitle.string = goal.title;
        this.goalTitle.color = goal.scorer === 'blue' ? blueInk : redInk;
        this.goalScore.string = goal.detail;
        const entrance = Math.min(1, elapsed / 0.4);
        const settling = entrance - 1;
        const bounce = 1 + 2.7 * settling ** 3 + 1.7 * settling ** 2;
        const exit = Math.max(0, (elapsed - (goalCelebrationSeconds - 0.4)) / 0.4);
        const scale = (0.64 + 0.36 * bounce) * (1 - 0.08 * exit);
        this.goalCard.node.setScale(scale, scale, 1);
        this.goalCard.node.setPosition(0, -26 * (1 - entrance) + 16 * exit);
        this.goalCard.opacity = Math.round(255 * Math.min(1, elapsed / 0.12) * (1 - exit));
        const spread = 0.52 + 0.48 * Math.min(1, elapsed / 0.55);
        this.goalConfetti.node.setScale(spread, spread, 1);
        const confettiAlpha = Math.min(1, elapsed / 0.18) * Math.min(1, (goalCelebrationSeconds - elapsed) / 0.65);
        this.goalConfetti.opacity = Math.round(255 * confettiAlpha);
    }
    private drawGrass(g: Graphics, width: number, height: number): void {
        // 横向修剪条纹和细草纹只绘制一次；固定种子避免每次重开时草地外观跳变。
        const bands = 12;
        const bandHeight = height / bands;
        for (let index = 0; index < bands; index++) {
            const y = -height / 2 + index * bandHeight;
            g.fillColor = index % 2 === 0 ? new Color(42, 132, 73) : new Color(34, 111, 62);
            g.rect(-width / 2, y, width, bandHeight); g.fill();
            // 条纹内部的微弱亮度变化，让色带看起来像顺逆向压平的草叶。
            g.fillColor = new Color(145, 200, 119, 11);
            g.rect(-width / 2, y + bandHeight * 0.16, width, bandHeight * 0.22); g.fill();
        }

        let seed = 0x6d2b79f5;
        const random = (): number => {
            seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
            return (seed >>> 0) / 0x100000000;
        };
        // 细短笔触作为草叶颗粒，按颜色合批；全部限制在球场矩形以内。
        for (const color of [new Color(167, 216, 133, 35), new Color(8, 55, 33, 37)]) {
            g.fillColor = color;
            for (let index = 0; index < 1500; index++) {
                const x = -width / 2 + random() * (width - 2);
                const y = -height / 2 + random() * (height - 6);
                g.rect(x, y, 0.7 + random() * 0.9, 1.5 + random() * 4.5);
            }
            g.fill();
        }

        g.fillColor = new Color(5, 39, 27, 48);
        g.rect(-width / 2, -height / 2, 12, height);
        g.rect(width / 2 - 12, -height / 2, 12, height);
        g.rect(-width / 2, -height / 2, width, 10);
        g.rect(-width / 2, height / 2 - 10, width, 10);
        g.fill();
    }
    private drawCornerSprings(g: Graphics, width: number, height: number): void {
        const radius = this.config.cornerBumperRadius * pixelsPerMeter;
        const sector = (cx: number, cy: number, sx: number, sy: number, r: number): void => {
            g.moveTo(cx, cy);
            for (let step = 0; step <= 14; step++) {
                const angle = step / 14 * Math.PI / 2;
                g.lineTo(cx - sx * Math.cos(angle) * r, cy - sy * Math.sin(angle) * r);
            }
            g.lineTo(cx, cy); g.fill();
        };
        const curve = (cx: number, cy: number, sx: number, sy: number, r: number): void => {
            for (let step = 0; step <= 14; step++) {
                const angle = step / 14 * Math.PI / 2;
                const x = cx - sx * Math.cos(angle) * r;
                const y = cy - sy * Math.sin(angle) * r;
                if (step === 0) g.moveTo(x, y); else g.lineTo(x, y);
            }
            g.stroke();
        };
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
            const x = sx * width / 2; const y = sy * height / 2;
            g.fillColor = new Color(77, 38, 26, 230); sector(x, y, sx, sy, radius + 4);
            g.fillColor = new Color(244, 128, 42); sector(x, y, sx, sy, radius);
            g.strokeColor = new Color(255, 230, 106); g.lineWidth = 7;
            curve(x, y, sx, sy, radius * 0.78);
            g.strokeColor = new Color(255, 249, 205); g.lineWidth = 3;
            curve(x, y, sx, sy, radius * 0.56);
            g.fillColor = new Color(255, 229, 88);
            g.circle(x - sx * radius * 0.34, y - sy * radius * 0.34, 5); g.fill();
        }
    }
    private node(parent: Node, name: string, width: number, height: number): Node {
        const node = new Node(name); node.layer = parent.layer; parent.addChild(node);
        node.addComponent(UITransform).setContentSize(width, height); return node;
    }
    private panel(parent: Node, name: string, width: number, height: number, x: number, y: number,
        color: Color, radius: number): Node {
        const node = this.node(parent, name, width, height); node.setPosition(x, y);
        node.addComponent(Graphics).fillColor = color;
        this.drawPanel(node, radius);
        return node;
    }
    private drawPanel(node: Node, radius: number): void {
        const { width, height } = node.getComponent(UITransform)!;
        const graphics = node.getComponent(Graphics)!;
        graphics.clear();
        graphics.roundRect(-width / 2, -height / 2, width, height, radius); graphics.fill();
    }
    private label(parent: Node, text: string, y: number, size: number, height = size + 8, wrap = false,
        width = parent.getComponent(UITransform)!.width - 24): Label {
        const node = this.node(parent, 'Text', width, height); node.setPosition(0, y);
        const label = node.addComponent(Label); label.fontSize = size;
        label.lineHeight = size + 4; label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER; label.color = new Color(235, 244, 242);
        label.overflow = Label.Overflow.SHRINK; label.enableWrapText = wrap; label.string = text;
        return label;
    }
    private button(parent: Node, text: string, x: number, y: number, action: () => void, width: number): Node {
        const node = this.panel(parent, text, width, buttonHeight, x, y, new Color(45, 69, 94), 12);
        this.label(node, text, 0, 22);
        node.on(Node.EventType.TOUCH_END, action);
        return node;
    }
    /** 只在创建或更换阵容时调整节点；逐帧渲染只更新位置。 */
    setPlayers(state: GameState): void {
        if (!this.catalog || !this.portraitFrames) return;
        for (const [id, item] of this.portraitNodes) {
            const player = state.players.find(entry => entry.instanceId === id);
            if (!player || player.templateId !== item.templateId) {
                item.node.destroy(); this.portraitNodes.delete(id);
            }
        }
        const diameter = this.config.playerRadius * 2 * pixelsPerMeter - 8;
        for (const player of state.players) {
            if (this.portraitNodes.has(player.instanceId)) continue;
            const template = getPlayerTemplate(this.catalog, player.templateId);
            const frame = this.portraitFrames.get(template.id);
            const node = this.node(this.portraitLayer, player.instanceId, diameter, diameter);
            if (frame) {
                const mask = node.addComponent(Mask); mask.type = Mask.Type.GRAPHICS_ELLIPSE; mask.segments = 32;
                const imageNode = this.node(node, 'Image', diameter, diameter);
                const sprite = imageNode.addComponent(Sprite); sprite.sizeMode = Sprite.SizeMode.CUSTOM;
                sprite.spriteFrame = frame;
            } else {
                const placeholder = node.addComponent(Graphics); placeholder.fillColor = new Color(15, 55, 66, 215);
                placeholder.circle(0, 0, diameter / 2); placeholder.fill();
                const name = avatarName(template.name);
                const text = this.label(node, name, 0, name.length > 5 ? 8 : 10,
                    Math.round(diameter * 0.62), true, diameter - 8);
                text.lineHeight = text.fontSize + 1;
            }
            this.portraitNodes.set(player.instanceId, { node, templateId: player.templateId });
        }
    }
    toField(point: Vector2Data): Vector2Data {
        // 与 Cocos UI 命中检测保持一致：屏幕 → 实际渲染相机 → 球场局部坐标。
        // getUILocation 仅按 view 缩放换算，不能代替带相机/预览视口的世界坐标转换。
        const world = this.camera.screenToWorld(new Vec3(point.x, point.y, 0));
        const local = this.field.convertToNodeSpaceAR(world);
        return { x: local.x / pixelsPerMeter, y: local.y / pixelsPerMeter };
    }
    private drawBodies(state: GameState): void {
        const previous = this.bodyFrame;
        // 皮球运动不会使静止球员的网格失效。
        if (previous && previous.activeOperatorId === state.activeOperatorId
            && previous.players.length === state.players.length && state.players.every((player, index) => {
                const last = previous.players[index];
                return player.instanceId === last.instanceId && player.ownerId === last.ownerId && player.templateId === last.templateId
                    && samePoint(player.position, last.position)
                    && state.conditions.values[player.templateId] === previous.conditions.values[last.templateId];
            })) return;
        this.bodyFrame = state;
        const g = this.bodies; g.clear();
        for (const player of state.players) {
            g.fillColor = player.ownerId === 'blue' ? new Color(68, 167, 255) : new Color(245, 105, 102);
            g.circle(player.position.x * pixelsPerMeter, player.position.y * pixelsPerMeter, this.config.playerRadius * pixelsPerMeter); g.fill();
            g.strokeColor = player.ownerId === state.activeOperatorId ? new Color(255, 220, 90) : Color.WHITE;
            g.lineWidth = player.ownerId === state.activeOperatorId ? 4 : 2; g.stroke();
            this.portraitNodes?.get(player.instanceId)?.node.setPosition(
                player.position.x * pixelsPerMeter, player.position.y * pixelsPerMeter);
            const condition = state.conditions.values[player.templateId] ?? 'normal';
            if (condition !== 'normal') {
                const x = player.position.x * pixelsPerMeter + this.config.playerRadius * pixelsPerMeter + 7;
                drawConditionBadge(g, condition, x, player.position.y * pixelsPerMeter, 19);
            }
        }
    }
    private drawAim(state: GameState, gesture: ReturnType<LaunchGesture['preview']>): void {
        const player = gesture && state.players.find(p => p.instanceId === gesture.playerId);
        if (!player) {
            if (this.powerFrame) { this.powerCircle.clear(); this.powerFrame = undefined; }
            if (this.aimFrame) { this.aim.clear(); this.aimFrame = undefined; }
            return;
        }
        const x = player.position.x * pixelsPerMeter; const y = player.position.y * pixelsPerMeter;
        const shot = gesture?.aim;
        const power = Math.max(0, Math.min(1, shot?.power ?? 0));
        const maxRadius = this.catalog
            ? playerGameplayValues(matchPlayerTemplate(getPlayerTemplate(this.catalog, player.templateId), player, state), this.config)
                .powerCircleMaxRadius
            : this.config.powerCircleMaxRadius;
        const radius = this.config.playerRadius + (maxRadius - this.config.playerRadius) * power;
        const powerFrame = [x, y, radius];
        if (!powerFrame.every((value, index) => value === this.powerFrame?.[index])) {
            this.powerFrame = powerFrame;
            const circle = this.powerCircle; circle.clear();
            circle.fillColor = new Color(255, 205, 135, Math.round(255 * this.config.powerCircleOpacity));
            circle.circle(x, y, radius * pixelsPerMeter); circle.fill();
        }
        if (shot) {
            const guide = aimGuide(player, state, shot.direction, this.config);
            const direction = guide.direction;
            const length = guide.length * pixelsPerMeter;
            const bend = (shot.curve ?? 0) * guide.maxBend * pixelsPerMeter;
            const aimFrame = [x, y, direction.x, direction.y, length, bend];
            if (aimFrame.every((value, index) => value === this.aimFrame?.[index])) return;
            this.aimFrame = aimFrame;
            const a = this.aim; a.clear();
            const dash = this.config.aimDashLength * pixelsPerMeter;
            const spacing = (this.config.aimDashLength + this.config.aimDashGap) * pixelsPerMeter;
            const drawDashes = (offsetX: number, offsetY: number): void => {
                const segment = (start: number, end: number): void => {
                    const from = aimOffset(direction, length, bend, start);
                    const to = aimOffset(direction, length, bend, end);
                    a.moveTo(x + from.x + offsetX, y + from.y + offsetY);
                    a.lineTo(x + to.x + offsetX, y + to.y + offsetY);
                };
                let lastEnd = 0;
                for (let offset = 0; offset < length; offset += spacing) {
                    const end = Math.min(offset + dash, length);
                    segment(offset, end);
                    lastEnd = end;
                }
                // 用短平线明确精度长度的准确终点；这是钝头收尾，不形成箭头或尖角。
                if (lastEnd < length - 1e-6) {
                    const capStart = Math.max(lastEnd, length - dash * 0.35);
                    segment(capStart, length);
                }
                a.stroke();
            };
            // 深色投影、青白主体和窄高光组成三层虚线；末端保持平直，不再绘制箭头尖角。
            a.strokeColor = new Color(9, 37, 51, 185); a.lineWidth = 8;
            drawDashes(2.5, -3);
            a.strokeColor = new Color(151, 231, 238, 245); a.lineWidth = 5;
            drawDashes(0, 0);
            a.strokeColor = new Color(255, 255, 255, 235); a.lineWidth = 2;
            drawDashes(-direction.y * 1.2, direction.x * 1.2);
        } else if (this.aimFrame) {
            this.aim.clear(); this.aimFrame = undefined;
        }
    }
    render(state: GameState, gesture: ReturnType<LaunchGesture['preview']>, status: string, info: string,
        ballAngle = 0, feedback: MatchOverlay | null = null, ballRespotted = false, feedbackElapsed = 0): void {
        this.drawBodies(state);
        this.drawBall(state, ballAngle, ballRespotted);
        this.drawAim(state, gesture);
        const activeSide = state.activeOperatorId as MatchSide;
        const turnSeconds = Math.max(0, Math.ceil(state.clock.turnRemainingMs / 1000));
        const warning = state.phase === 'Aiming' && turnSeconds <= 5;
        const finished = state.phase === 'Finished';
        this.blueScore.string = `蓝 ${state.score.blue ?? 0}`;
        this.redScore.string = `${state.score.red ?? 0} 红`;
        this.clock.string = `比赛 ${matchClock(state.clock.remainingMs)}`;
        this.turnClock.string = state.phase === 'Aiming' ? `回合 ${turnSeconds} 秒` : finished ? '' : '运动中';
        this.turnClock.color = warning ? new Color(255, 115, 92) : new Color(210, 226, 231);
        this.status.string = status;
        this.status.color = warning ? new Color(255, 164, 80)
            : activeSide === 'blue' ? new Color(115, 196, 255) : new Color(255, 143, 139);
        this.info.string = info;
        this.activeRestartButton.active = !finished;
        const goal = feedback?.type === 'goal' ? feedback : null;
        this.resultPanel.active = finished && !goal;
        if (finished) {
            const winner = state.result?.winnerId as MatchSide | null | undefined;
            this.resultTitle.string = winner === null ? '本场平局' : winner ? `${sideLabel(winner)}获胜` : '比赛结束';
            this.resultTitle.color = winner === 'blue' ? new Color(105, 190, 255)
                : winner === 'red' ? new Color(255, 129, 126) : new Color(255, 218, 112);
            this.resultScore.string = `最终比分　蓝 ${state.score.blue ?? 0} : ${state.score.red ?? 0} 红`;
        }
        this.renderGoal(goal, feedbackElapsed);
        this.eventPanel.active = !finished && feedback !== null && feedback.type !== 'goal';
        if (this.eventPanel.active && feedback) {
            this.eventTitle.string = feedback.title;
            this.eventDetail.string = feedback.detail;
        }
    }
    private drawBall(state: GameState, angle: number, respotted: boolean): void {
        const position = state.ball.position;
        const previous = this.ballFrame;
        const reset = !previous || previous.matchId !== state.matchId || (respotted && !previous.respotted);
        this.ballFrame = { matchId: state.matchId, position, angle, respotted };
        if (reset) this.ballSurface.reset();
        else if (samePoint(position, previous.position) && angle === previous.angle) return;
        else this.ballSurface.move(position.x - previous.position.x, position.y - previous.position.y,
            this.config.ballRadius, angle - previous.angle);

        const g = this.ball;
        const x = position.x * pixelsPerMeter, y = position.y * pixelsPerMeter;
        const r = this.config.ballRadius * pixelsPerMeter;
        g.clear();
        // 阴影和球体照明跟随场地光源，球面拼片独立滚动。
        g.fillColor = new Color(5, 24, 19, 112); g.ellipse(x + r * 0.28, y - r * 0.38, r * 1.02, r * 0.80); g.fill();
        g.fillColor = new Color(148, 156, 148); g.circle(x, y, r); g.fill();
        g.fillColor = new Color(216, 219, 206); g.circle(x - r * 0.05, y + r * 0.07, r * 0.92); g.fill();
        g.fillColor = new Color(245, 244, 232); g.circle(x - r * 0.12, y + r * 0.16, r * 0.76); g.fill();
        g.fillColor = new Color(255, 254, 248, 200); g.circle(x - r * 0.28, y + r * 0.36, r * 0.32); g.fill();
        for (const { vertices, normal } of this.ballSurface.visiblePatches()) {
            const light = Math.round(Math.max(0, normal.z * 0.7 - normal.x * 0.38 + normal.y * 0.45) * 33);
            g.fillColor = new Color(24 + light, 29 + light, 32 + light);
            const first = vertices[0];
            g.moveTo(x + first.x * r, y + first.y * r);
            for (const point of vertices.slice(1)) g.lineTo(x + point.x * r, y + point.y * r);
            g.lineTo(x + first.x * r, y + first.y * r); g.fill();
        }
    }
    dispose(): void { if (isValid(this.root, true)) this.root.destroy(); }
}
