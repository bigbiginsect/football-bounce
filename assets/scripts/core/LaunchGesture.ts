import type { BodyState, CurveFlight, GameState, PlayerState, Vector2Data } from './GameState';
import type { Command } from './Command';
import { matchPlayerAttributes, playerAimLength } from './PlayerCatalog';
import { effectiveAimDirection } from './PlayerSkills';
import type { PrototypeConfig } from './PrototypeConfig';

export const maxBendToLength = 0.23;
export type AimGuide = Omit<CurveFlight, 'playerId' | 'bend'> & { readonly maxBend: number };

export function aimGuide(player: PlayerState, state: GameState, rawDirection: Vector2Data, config: PrototypeConfig): AimGuide {
    const attributes = matchPlayerAttributes(player, state);
    const length = playerAimLength(attributes?.precision ?? 50, player.skill, config);
    const maxBend = Math.min(length * maxBendToLength,
        config.aimCurveMaxBend * Math.min(1.25, (attributes?.curve ?? 50) / 100));
    return { origin: player.position, direction: effectiveAimDirection(state, rawDirection), length, maxBend };
}

/** 首尾固定的抛物线，bend 为弦中点处实际横向位移。 */
export function aimOffset(direction: Vector2Data, length: number, bend: number, distance: number): Vector2Data {
    const progress = distance / length;
    const lateral = 4 * bend * progress * (1 - progress);
    return { x: direction.x * distance - direction.y * lateral, y: direction.y * distance + direction.x * lateral };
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
    readonly start: Vector2Data;
    readonly direction: Vector2Data;
    readonly initial: number;
    readonly maxBend: number;
}

/** 第一指控制发射；只有命中当前瞄准线的第二指才可调整中点。 */
export class LaunchGesture {
    private active: { id: number; playerId: string; start: Vector2Data; current: Vector2Data;
        curve: number; curveTouch?: CurveTouch } | null = null;
    constructor(private readonly config: PrototypeConfig) {}
    begin(id: number, playerId: string, point: Vector2Data): boolean {
        if (this.active) return false;
        this.active = { id, playerId, start: { ...point }, current: { ...point }, curve: 0 }; return true;
    }
    beginCurve(id: number, point: Vector2Data, guide: AimGuide): boolean {
        const active = this.active;
        if (!active || active.id === id || active.curveTouch || guide.maxBend <= 0) return false;
        const x = point.x - guide.origin.x; const y = point.y - guide.origin.y;
        const along = Math.max(0, Math.min(guide.length, x * guide.direction.x + y * guide.direction.y));
        const target = aimOffset(guide.direction, guide.length, active.curve * guide.maxBend, along);
        if (!(Math.hypot(x - target.x, y - target.y) <= this.config.aimCurveTouchRadius)) return false;
        active.curveTouch = { id, start: { ...point }, direction: guide.direction,
            initial: active.curve, maxBend: guide.maxBend };
        return true;
    }
    move(id: number, point: Vector2Data): void {
        const active = this.active;
        if (!active) return;
        if (active.id === id) active.current = { ...point };
        const touch = active.curveTouch;
        if (touch?.id === id && Number.isFinite(point.x) && Number.isFinite(point.y)) {
            const lateral = (point.y - touch.start.y) * touch.direction.x - (point.x - touch.start.x) * touch.direction.y;
            active.curve = Math.max(-1, Math.min(1, touch.initial + lateral / touch.maxBend));
        }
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
