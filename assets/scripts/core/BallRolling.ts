import type { Vector2Data } from './GameState';
import type { PrototypeConfig } from './PrototypeConfig';

/** 草地滚阻补在常规线性阻尼之外。减速度为米/秒²，高速过渡到零，末段钳制到静止。 */
export function ballRollingVelocity(velocity: Vector2Data, seconds: number, config: PrototypeConfig): Vector2Data | undefined {
    const speed = Math.hypot(velocity.x, velocity.y);
    const transition = config.ballRollingTransitionSpeed;
    if (speed === 0 || speed >= transition || config.ballRollingResistance === 0) return undefined;
    const deceleration = config.ballRollingResistance * (1 - speed / transition);
    const scale = Math.max(0, 1 - deceleration * seconds / speed);
    return scale === 0 ? { x: 0, y: 0 } : { x: velocity.x * scale, y: velocity.y * scale };
}
