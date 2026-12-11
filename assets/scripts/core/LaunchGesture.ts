import type { BodyState, CurveFlight, GameState, PlayerState, Vector2Data } from './GameState';
import type { Command } from './Command';
import { matchPlayerAttributes, playerAimLength } from './PlayerCatalog';
import { effectiveAimDirection } from './PlayerSkills';
import type { PrototypeConfig } from './PrototypeConfig';
import { firstBoundaryImpact } from './BoundaryGeometry';

export const maxBendToLength = 0.23;
export type AimGuide = Omit<CurveFlight, 'playerId' | 'bend'> & { readonly maxBend: number };
// 手机试玩参数。用统一的横拉行程控制归一化弯度，实际偏移仍由球员属性决定。
const fullCurveDrag = 0.85;
const curveGuideSegments = 24;

export function aimGuide(player: PlayerState, state: GameState, direction: Vector2Data, config: PrototypeConfig,
    alreadyAdjusted = false): AimGuide {
    const attributes = matchPlayerAttributes(player, state);
    const length = playerAimLength(attributes?.precision ?? 50, player.skill, config);
    const maxBend = Math.min(length * maxBendToLength,
        config.aimCurveMaxBend * Math.min(1.25, (attributes?.curve ?? 50) / 100));
    return { origin: player.position, direction: alreadyAdjusted ? direction : effectiveAimDirection(state, direction), length, maxBend };
}

/** 首尾固定的抛物线，bend 为弦中点处实际横向位移。 */
export function aimOffset(direction: Vector2Data, length: number, bend: number, distance: number): Vector2Data {
    const progress = distance / length;
    const lateral = 4 * bend * progress * (1 - progress);
    return { x: direction.x * distance - direction.y * lateral, y: direction.y * distance + direction.x * lateral };
}

/** 只预测固定边界。弧线碰撞即结束，余下导线从碰撞点沿切线反射。 */
export function aimPath(guide: AimGuide, curve: number, config: PrototypeConfig) {
    const { origin, length } = guide;
    const bend = curve * guide.maxBend;
    const points: (Vector2Data & { readonly distance: number; readonly impact?: true })[] = [{ ...origin, distance: 0 }];
    let direction = guide.direction;
    let distance = 0; let bounces = 0; let segment = 0;
    let curved = bend !== 0;
    while (distance < length - 1e-8 && bounces < 6) {
        const from = points[points.length - 1];
        const next = curved ? Math.min(length, ++segment * length / curveGuideSegments) : length;
        const offset = curved ? aimOffset(direction, length, bend, next)
            : { x: direction.x * (next - distance), y: direction.y * (next - distance) };
        const base = curved ? origin : from;
        const to = { x: base.x + offset.x, y: base.y + offset.y };
        const hit = firstBoundaryImpact(from, to, config.playerRadius, config);
        if (!hit) {
            points.push({ ...to, distance: next }); distance = next; continue;
        }
        distance += (next - distance) * hit.fraction;
        if (hit.fraction > 0) points.push({ x: from.x + (to.x - from.x) * hit.fraction,
            y: from.y + (to.y - from.y) * hit.fraction, distance, impact: true });
        else points[points.length - 1] = { ...from, impact: true };
        if (curved) {
            const slope = (4 * bend / length) * (1 - 2 * distance / length);
            const norm = Math.hypot(1, slope);
            direction = { x: (direction.x - direction.y * slope) / norm,
                y: (direction.y + direction.x * slope) / norm };
            curved = false;
        }
        const { x, y } = hit.normal;
        const support = 2 * (direction.x * x + direction.y * y);
        direction = { x: direction.x - support * x, y: direction.y - support * y };
        bounces++;
    }
    return points;
}

export function curveVelocity(flight: CurveFlight, body: BodyState, seconds: number, stopSpeed: number): Vector2Data | null {
    const { direction, origin, length, bend } = flight;
    const distance = (body.position.x - origin.x) * direction.x + (body.position.y - origin.y) * direction.y;
    const speed = Math.hypot(body.velocity.x, body.velocity.y);
    if (distance >= length || speed <= stopSpeed) return null;
    const slopeAt = (x: number) => (4 * bend / length) * (1 - 2 * x / length);
    const start = Math.max(0, distance);
    const halfStep = seconds * speed / (2 * Math.hypot(1, slopeAt(start)));
    const slope = slopeAt(Math.min(length, start + halfStep));
    const scale = speed / Math.hypot(1, slope);
    return { x: (direction.x - direction.y * slope) * scale, y: (direction.y + direction.x * slope) * scale };
}

export function mapDrag(start: Vector2Data, current: Vector2Data, config: PrototypeConfig): Pick<Command, 'direction' | 'power' | 'curve'> | null {
    const x = start.x - current.x; const y = start.y - current.y;
    const distance = Math.hypot(x, y);
    if (!Number.isFinite(distance) || distance <= config.dragDeadZone) return null;
    return { direction: { x: x / distance, y: y / distance },
        power: Math.min(1, (distance - config.dragDeadZone) / (config.fullPowerDrag - config.dragDeadZone)) };
}

interface CurveTouch {
    readonly id: number;
    readonly initial: number;
    point: Vector2Data;
    captured: boolean;
    adjustment: number;
}

/** 第一指控制发射；只有命中当前瞄准线的第二指才可调整中点。 */
export class LaunchGesture {
    private active: { id: number; playerId: string; start: Vector2Data; current: Vector2Data;
        curve: number; curveTouch?: CurveTouch } | null = null;
    constructor(private readonly config: PrototypeConfig,
        private readonly guideFor?: (playerId: string, direction: Vector2Data) => AimGuide | undefined) {}
    begin(id: number, playerId: string, point: Vector2Data): boolean {
        if (this.active) return false;
        this.active = { id, playerId, start: { ...point }, current: { ...point }, curve: 0 }; return true;
    }
    beginCurve(id: number, point: Vector2Data): boolean {
        const active = this.active;
        if (!this.guideFor || !active || active.id === id || active.curveTouch
            || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
        const guide = this.currentGuide();
        active.curveTouch = { id, initial: active.curve, point: { ...point }, adjustment: active.curve,
            captured: !!guide && this.hitsGuide(point, guide, active.curve) };
        return true;
    }
    private currentGuide(): AimGuide | undefined {
        const active = this.active;
        if (!active) return undefined;
        const aim = mapDrag(active.start, active.current, this.config);
        const guide = aim && this.guideFor?.(active.playerId, aim.direction);
        return guide && guide.maxBend > 0 ? guide : undefined;
    }
    private hitsGuide(point: Vector2Data, guide: AimGuide, curve: number): boolean {
        const radiusSquared = this.config.aimCurveTouchRadius ** 2;
        const path = aimPath(guide, curve, this.config);
        // 检查整条曲线的等宽触摸范围，覆盖虚线空隙和首尾。
        for (let i = 1; i < path.length; i++) {
            const start = path[i - 1]; const end = path[i];
            const x = point.x - start.x; const y = point.y - start.y;
            const dx = end.x - start.x; const dy = end.y - start.y;
            const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
            if ((x - t * dx) ** 2 + (y - t * dy) ** 2 <= radiusSquared) return true;
        }
        return false;
    }
    tracks(id: number): boolean {
        return this.active?.id === id || this.active?.curveTouch?.id === id;
    }
    move(id: number, point: Vector2Data): void {
        const active = this.active;
        if (!active) return;
        const primary = active.id === id;
        if (primary) active.current = { ...point };
        const touch = active.curveTouch;
        if (!touch || (primary && touch.captured)) return;
        if (!primary && (touch.id !== id || !Number.isFinite(point.x) || !Number.isFinite(point.y))) return;
        const guide = this.currentGuide();
        if (!primary) {
            if (guide && touch.captured) {
                // 用当前发射轴投影本次横移。第一指改变朝向时，静止的第二指不会造成弯度跳变。
                const { direction } = guide;
                const lateral = (point.y - touch.point.y) * direction.x - (point.x - touch.point.x) * direction.y;
                touch.adjustment += lateral / fullCurveDrag;
                active.curve = Math.max(-1, Math.min(1, touch.adjustment));
            }
            touch.point = { ...point };
        }
        // 线在第二指下面出现或移动过来时也能接手，从接手后的位移开始调弯。
        if (!touch.captured && guide) touch.captured = this.hitsGuide(touch.point, guide, active.curve);
    }
    preview() {
        if (!this.active) return null;
        const aim = mapDrag(this.active.start, this.active.current, this.config);
        const curve = this.active.curve;
        return { playerId: this.active.playerId, aim: aim && (curve === 0 ? aim : { ...aim, curve }) };
    }
    end(id: number, point: Vector2Data) {
        if (this.active?.curveTouch?.id === id) {
            this.move(id, point); this.active.curveTouch = undefined; return null;
        }
        if (this.active?.id !== id) return null;
        this.move(id, point); const result = this.preview(); this.cancel(); return result;
    }
    cancel(id?: number): void {
        if (id === undefined || this.active?.id === id) { this.active = null; return; }
        if (this.active?.curveTouch?.id === id) {
            this.active.curve = this.active.curveTouch.initial; this.active.curveTouch = undefined;
        }
    }
}
