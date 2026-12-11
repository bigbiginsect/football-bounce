import type { PrototypeConfig } from './PrototypeConfig';
import type { Vector2Data } from './GameState';

export interface BoundaryWall {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export interface CornerBumper {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
}

/** 圆心位于场地四个边界交点；朝场内的四分之一圆把物体导离直角。 */
export function createCornerBumpers(c: PrototypeConfig): CornerBumper[] {
    const result: CornerBumper[] = [];
    for (const x of [-c.fieldWidth / 2, c.fieldWidth / 2]) {
        for (const y of [-c.fieldHeight / 2, c.fieldHeight / 2]) {
            result.push({ x, y, radius: c.cornerBumperRadius });
        }
    }
    return result;
}

/** 墙体坐标使用米；球门侧壁从门线向外延伸，不能侵入场内形成挡球台阶。 */
export function createBoundaryWalls(c: PrototypeConfig): BoundaryWall[] {
    const walls: BoundaryWall[] = [
        { x: -c.fieldWidth / 2 - c.wallThickness / 2, y: 0,
            width: c.wallThickness, height: c.fieldHeight + 2 * c.wallThickness },
        { x: c.fieldWidth / 2 + c.wallThickness / 2, y: 0,
            width: c.wallThickness, height: c.fieldHeight + 2 * c.wallThickness },
    ];
    const endSegment = (c.fieldWidth - c.goalWidth) / 2;
    for (const side of [-1, 1]) {
        const x = side * (c.goalWidth / 2 + endSegment / 2);
        for (const end of [-1, 1]) {
            walls.push({ x, y: end * (c.fieldHeight + c.wallThickness) / 2,
                width: endSegment, height: c.wallThickness });
        }
    }
    for (const end of [-1, 1]) walls.push(...createGoalWalls(c, end));
    return walls;
}

/** 门口保持开放，左右门框和后壁的同一组矩形也供渲染使用。 */
export function createGoalWalls(c: PrototypeConfig, end: number): readonly [BoundaryWall, BoundaryWall, BoundaryWall] {
    const lineY = end * c.fieldHeight / 2;
    const y = lineY + end * (c.goalDepth + c.wallThickness) / 2;
    const x = (c.goalWidth + c.wallThickness) / 2;
    const side = { y, width: c.wallThickness, height: c.goalDepth + c.wallThickness };
    return [{ x: -x, ...side }, { x, ...side }, { x: 0, y: lineY + end * (c.goalDepth + c.wallThickness / 2),
        width: c.goalWidth + 2 * c.wallThickness, height: c.wallThickness }];
}

const geometry = new WeakMap<PrototypeConfig, { walls: BoundaryWall[]; bumpers: CornerBumper[] }>();

/** 把移动圆心扫过扩张后的墙体，矩形拐角用圆弧，角簧用原半径加球员半径。 */
export function firstBoundaryImpact(from: Vector2Data, to: Vector2Data, radius: number, config: PrototypeConfig) {
    let boundary = geometry.get(config);
    if (!boundary) {
        boundary = { walls: createBoundaryWalls(config), bumpers: createCornerBumpers(config) };
        geometry.set(config, boundary);
    }
    const dx = to.x - from.x; const dy = to.y - from.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= 1e-12) return undefined;
    let fraction = Infinity; let normal: Vector2Data | undefined;
    const overlap = 0.012; // Box2D 接触面内的轻微穿入量，单位为米。
    const consider = (time: number, nx: number, ny: number) => {
        const speed = dx * nx + dy * ny;
        if (speed >= -1e-8 || time > 1 || time * -speed < -overlap) return;
        const clamped = Math.max(0, time);
        if (clamped < fraction) { fraction = clamped; normal = { x: nx, y: ny }; }
    };
    const circle = (x: number, y: number, r: number, sx = 0, sy = 0) => {
        const ox = from.x - x; const oy = from.y - y;
        const dot = ox * dx + oy * dy;
        const offset = ox * ox + oy * oy - r * r;
        const discriminant = dot * dot - lengthSquared * offset;
        if (dot >= 0 || discriminant < 0 || offset < -2 * r * overlap) return;
        const time = offset <= 0 ? 0 : (-dot - Math.sqrt(discriminant)) / lengthSquared;
        const nx = ox + dx * time; const ny = oy + dy * time;
        const magnitude = Math.hypot(nx, ny);
        if (nx * sx >= 0 && ny * sy >= 0 && magnitude > 0) consider(time, nx / magnitude, ny / magnitude);
    };
    for (const { x, y, width, height } of boundary.walls) {
        const halfWidth = width / 2; const halfHeight = height / 2;
        if (Math.max(from.x, to.x) < x - halfWidth - radius || Math.min(from.x, to.x) > x + halfWidth + radius
            || Math.max(from.y, to.y) < y - halfHeight - radius || Math.min(from.y, to.y) > y + halfHeight + radius) continue;
        const sx = dx > 0 ? -1 : 1; const sy = dy > 0 ? -1 : 1;
        if (Math.abs(dx) > 1e-8) {
            const t = (x + sx * (halfWidth + radius) - from.x) / dx;
            if (Math.abs(from.y + dy * Math.max(0, t) - y) <= halfHeight) consider(t, sx, 0);
        }
        if (Math.abs(dy) > 1e-8) {
            const t = (y + sy * (halfHeight + radius) - from.y) / dy;
            if (Math.abs(from.x + dx * Math.max(0, t) - x) <= halfWidth) consider(t, 0, sy);
        }
        for (const cx of [-1, 1]) for (const cy of [-1, 1]) {
            circle(x + cx * halfWidth, y + cy * halfHeight, radius, cx, cy);
        }
    }
    for (const bumper of boundary.bumpers) circle(bumper.x, bumper.y, bumper.radius + radius);
    return normal ? { fraction, normal } : undefined;
}

/** 圆形物体可沿门柱角的圆弧通行；仅用球场和球门两个缩小矩形会误判该区域。 */
export function isPlayablePosition(position: Vector2Data, radius: number, c: PrototypeConfig): boolean {
    const tolerance = 0.04;
    const x = Math.abs(position.x);
    const y = Math.abs(position.y);
    const halfField = c.fieldHeight / 2;
    const halfGoal = c.goalWidth / 2;
    const withinPitch = x <= c.fieldWidth / 2 - radius + tolerance
        && y <= halfField - radius + tolerance;
    const withinGoal = x <= halfGoal - radius + tolerance
        && y >= halfField - radius - tolerance
        && y <= halfField + c.goalDepth - radius + tolerance;
    // 门柱角 (halfGoal, halfField) 之外的四分之一圆区域，物体不会与端线墙或侧壁相交。
    const aroundPost = x <= halfGoal && y <= halfField
        && Math.hypot(halfGoal - x, halfField - y) >= radius - tolerance;
    return withinPitch || withinGoal || aroundPost;
}
