interface Point3 {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

interface Orientation extends Point3 { readonly w: number }

function dot(a: Point3, b: Point3): number { return a.x * b.x + a.y * b.y + a.z * b.z; }

function cross(a: Point3, b: Point3): Point3 {
    return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function unit(p: Point3): Point3 {
    const length = Math.hypot(p.x, p.y, p.z);
    return { x: p.x / length, y: p.y / length, z: p.z / length };
}

function multiply(a: Orientation, b: Orientation): Orientation {
    const axis = cross(a, b);
    return { x: a.w * b.x + b.w * a.x + axis.x, y: a.w * b.y + b.w * a.y + axis.y,
        z: a.w * b.z + b.w * a.z + axis.z, w: a.w * b.w - dot(a, b) };
}

function rotate(p: Point3, q: Orientation): Point3 {
    const t = cross(q, p);
    const u = cross(q, t);
    return { x: p.x + 2 * (q.w * t.x + u.x), y: p.y + 2 * (q.w * t.y + u.y), z: p.z + 2 * (q.w * t.z + u.z) };
}

// 正二十面体截角后形成十二块黑色五边形，白色六边形由球面底色补齐。
const phi = (1 + Math.sqrt(5)) / 2;
const normals: Point3[] = [];
for (const a of [-1, 1]) {
    for (const b of [-phi, phi]) normals.push(unit({ x: 0, y: a, z: b }), unit({ x: b, y: 0, z: a }), unit({ x: a, y: b, z: 0 }));
}
const patches = normals.map(normal => {
    const right = { x: normal.z, y: 0, z: -normal.x };
    const up = unit(cross(normal, right));
    const across = unit(right);
    const neighbors = normals.filter(n => n !== normal && dot(n, normal) > 0);
    neighbors.sort((a, b) => Math.atan2(dot(a, up), dot(a, across)) - Math.atan2(dot(b, up), dot(b, across)));
    return { normal, vertices: neighbors.map(n => unit({ x: normal.x * 2 + n.x, y: normal.y * 2 + n.y, z: normal.z * 2 + n.z })) };
});

function clipToFront(points: readonly Point3[]): Point3[] {
    const front: Point3[] = [];
    let previous = points[points.length - 1];
    for (const point of points) {
        if ((previous.z < 0) !== (point.z < 0)) {
            const t = previous.z / (previous.z - point.z);
            front.push({ x: previous.x + (point.x - previous.x) * t, y: previous.y + (point.y - previous.y) * t, z: 0 });
        }
        if (point.z >= 0) front.push(point);
        previous = point;
    }
    return front;
}

const initial = { x: Math.sin(0.23), y: 0, z: 0, w: Math.cos(0.23) };

/** 球面绕运动方向的垂轴滚动，再叠加 Box2D 在平面内产生的自旋。 */
export class BallSurface {
    private orientation = initial;

    reset(): void { this.orientation = initial; }

    move(dx: number, dy: number, radius: number, spinDegrees: number): void {
        const distance = Math.hypot(dx, dy);
        if (distance > 0) {
            const halfAngle = distance / (2 * radius);
            const scale = Math.sin(halfAngle) / distance;
            this.orientation = multiply({ x: -dy * scale, y: dx * scale, z: 0, w: Math.cos(halfAngle) }, this.orientation);
        }
        const spin = (spinDegrees % 360) * Math.PI / 360;
        if (spin !== 0) {
            this.orientation = multiply({ x: 0, y: 0, z: Math.sin(spin), w: Math.cos(spin) }, this.orientation);
        }
    }

    visiblePatches(): { vertices: Point3[]; normal: Point3 }[] {
        const result: { vertices: Point3[]; normal: Point3 }[] = [];
        for (const patch of patches) {
            const normal = rotate(patch.normal, this.orientation);
            if (normal.z < -0.4) continue;
            const vertices = clipToFront(patch.vertices.map(p => rotate(p, this.orientation)));
            if (vertices.length >= 3) result.push({ normal, vertices });
        }
        return result;
    }
}
