const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Box2DPhysics } = require('../.test-output/adapters/physics/Box2DPhysics.js');
const { LocalMatch } = require('../.test-output/application/LocalMatch.js');
const { prototypeConfig, freezeConfig, createStandardMatchState } = require('../.test-output/core/PrototypeConfig.js');
const { parsePlayerCatalog, createPlayerConditions, getPlayerTemplate, playerGameplayValues } = require('../.test-output/core/PlayerCatalog.js');
const { validSnapshot } = require('../.test-output/core/LanProtocol.js');
const { aimOffset, aimPath } = require('../.test-output/core/LaunchGesture.js');
let b2;
try { b2 = require(process.env.CREATOR_BOX2D_MODULE_PATH || '../server/node_modules/@cocos/box2d'); } catch { /* 环境缺少依赖时明确跳过。 */ }
const catalog = parsePlayerCatalog(require('../assets/resources/config/players.json')), config = freezeConfig(prototypeConfig);
function state() { return createStandardMatchState('physics', config, 5, catalog, undefined, createPlayerConditions(catalog, 5)); }
function setup(t) {
    if (!b2) { t.skip('需要server依赖@cocos/box2d，或通过CREATOR_BOX2D_MODULE_PATH复用Creator安装'); return; }
    const s = state(), physics = new Box2DPhysics(b2, config, s, catalog);
    t.after(() => physics.dispose()); return { s, physics };
}
test('瞄准按球员半径在边框、端线、球门后壁和角簧处反射', () => {
    const path = (origin, direction, curve = 0) => aimPath({ origin, direction, length: 2, maxBend: 0.4 }, curve, config);
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
    const right = path({ x: 2.6, y: 0 }, { x: 1, y: 0 });
    near(right[1].x, config.fieldWidth / 2 - config.playerRadius);
    near(right.at(-1).x, 1.6);
    const end = path({ x: 2, y: 4.5 }, { x: 0, y: 1 });
    near(end[1].y, config.fieldHeight / 2 - config.playerRadius);
    const goal = path({ x: 0, y: 4.5 }, { x: 0, y: 1 });
    near(goal[1].y, config.fieldHeight / 2 + config.goalDepth - config.playerRadius);
    assert.ok(goal.at(-1).y < goal[1].y);
    const diagonal = Math.SQRT1_2;
    const corner = path({ x: 2.5, y: 4.35 }, { x: diagonal, y: diagonal });
    near(Math.hypot(config.fieldWidth / 2 - corner[1].x, config.fieldHeight / 2 - corner[1].y),
        config.cornerBumperRadius + config.playerRadius);
    assert.ok(corner.at(-1).x < corner[1].x && corner.at(-1).y < corner[1].y);
    const curved = path({ x: 2.6, y: 0 }, { x: 1, y: 0 }, 1);
    const impact = curved.at(-2); near(impact.x, config.fieldWidth / 2 - config.playerRadius);
    assert.ok(curved.at(-1).x < impact.x && curved.at(-1).y > impact.y);
});

test('真实 Box2D 进入球门后与侧门框及后壁碰撞反弹', t => {
    const f = setup(t); if (!f) return;
    const { s, physics } = f;
    const player = s.players[0];
    for (const [position, velocity, axis, limit] of [
        [{ x: 0.79, y: 5.57 }, { x: 3, y: 0 }, 'x', config.goalWidth / 2 - config.playerRadius],
        [{ x: 0, y: 5.36 }, { x: 0, y: 4 }, 'y', config.fieldHeight / 2 + config.goalDepth - config.playerRadius],
    ]) {
        physics.restore({ ...s, players: s.players.map(body => body === player ? { ...body, position, velocity } : body) });
        let bounced = false;
        for (let step = 0; step < 16; step++) {
            physics.step(config.fixedStep);
            const body = physics.sample().players.find(body => body.instanceId === player.instanceId);
            assert.ok(body.position[axis] <= limit + 0.02);
            bounced ||= body.velocity[axis] < -0.1;
        }
        assert.ok(bounced);
    }
});
test('电脑真实Box2D按球员质量/力量发射，快照仅含JSON且速度受上限约束', t => {
    const f = setup(t); if (!f) return; const { s, physics } = f;
    const player = s.players[0], values = playerGameplayValues(getPlayerTemplate(catalog, player.templateId), config);
    physics.launch({ playerId: player.instanceId, direction: { x: 0, y: 1 }, power: 0.3 });
    let frame = physics.sample();
    // 引擎包的向量内部使用Float32，验证物理关系时保留相应数值容差。
    assert.ok(Math.abs(frame.players[0].velocity.y - values.maxImpulse * 0.3 / values.mass) < 1e-6);
    physics.launch({ playerId: player.instanceId, direction: { x: 1, y: 0 }, power: 1 }, 100);
    frame = physics.sample(); assert.ok(Math.hypot(frame.players[0].velocity.x, frame.players[0].velocity.y) <= config.maxSpeed + 1e-8);
    assert.deepEqual(JSON.parse(JSON.stringify(frame)), frame);
});
test('真实 Box2D 皮球低速短距离停稳并换手，高速第一步保持原减速', t => {
    const f = setup(t); if (!f) return;
    const { s, physics } = f;
    const initial = { ...s, phase: 'Simulating', ball: { ...s.ball, velocity: { x: 0.25, y: 0 } } };
    const match = new LocalMatch(initial, physics, config);
    let stoppedStep = 0;
    for (let step = 1; step <= 48 && match.getSnapshot().phase === 'Simulating'; step++) {
        match.advance(config.fixedStep);
        if (!stoppedStep && match.getSnapshot().ball.velocity.x === 0) stoppedStep = step;
    }
    const settled = match.getSnapshot();
    assert.ok(stoppedStep > 0 && stoppedStep * config.fixedStep < 0.5);
    assert.ok(settled.ball.position.x > 0 && settled.ball.position.x < 0.07);
    assert.equal(settled.phase, 'Aiming'); assert.equal(settled.turnNumber, initial.turnNumber + 1);
    const fast = { ...s, ball: { ...s.ball, velocity: { x: 5, y: 0 } } };
    const control = new Box2DPhysics(b2, freezeConfig({ ...config, ballRollingResistance: 0 }), fast, catalog);
    t.after(() => control.dispose());
    physics.restore(fast); physics.step(config.fixedStep); control.step(config.fixedStep);
    assert.deepEqual(physics.sample().ball, control.sample().ball);
});
test('电脑真实Box2D球员撞球、报告接触，门线通道与进球复位经LocalMatch结算', t => {
    const f = setup(t); if (!f) return;
    const s = f.s, player = s.players.find(p => p.ownerId === s.activeOperatorId);
    const placed = { ...s, players: s.players.map(p => p === player ? { ...p, position: { x: 0, y: -1 } } : p),
        kickoff: { ...s.kickoff, pending: false } };
    const match = new LocalMatch(placed, f.physics, config);
    assert.equal(match.execute({ type: 'Launch', matchId: s.matchId, commandId: 'strike', turnNumber: 1,
        operatorId: s.activeOperatorId, playerId: player.instanceId, direction: { x: 0, y: 1 }, power: 1 }, s.activeOperatorId).ok, true);
    let ballMoved = false;
    for (let i = 0; i < 900 && match.getSnapshot().phase === 'Simulating'; i++) {
        match.advance(config.fixedStep); const current = match.getSnapshot();
        ballMoved ||= Math.abs(current.ball.position.y) > 0.1;
        assert.equal(validSnapshot(current, config, catalog), true);
    }
    assert.equal(ballMoved, true); assert.notEqual(match.getSimulationStatus().reason, 'invalid');
    const nearGoal = { ...s, kickoff: { ...s.kickoff, pending: false },
        ball: { position: { x: 0, y: config.fieldHeight / 2 - 0.3 }, velocity: { x: 0, y: 5 } } };
    const goalMatch = new LocalMatch({ ...nearGoal, phase: 'Simulating' }, f.physics, config);
    for (let i = 0; i < 30 && goalMatch.getSnapshot().phase === 'Simulating'; i++) goalMatch.advance(config.fixedStep);
    assert.equal(goalMatch.getSnapshot().score.blue, 1);
    assert.equal(goalMatch.getSimulationStatus().reason, 'goal');
    assert.deepEqual(goalMatch.getSnapshot().ball.position, { x: 0, y: 0 });
    assert.equal(goalMatch.getSnapshot().activeOperatorId, 'red');
});
test('电脑真实Box2D接触实例供技能规则使用，静止与恢复/释放无旧速度', t => {
    const f = setup(t); if (!f) return;
    const s = f.s; const p = s.players[0];
    f.physics.restore({ ...s, players: s.players.map(item => item === p ? { ...item, position: { x: 0, y: -0.6 }, velocity: { x: 0, y: 2 } } : item) });
    const contacts = new Set();
    for (let i = 0; i < 40; i++) { f.physics.step(config.fixedStep); for (const id of f.physics.sample().ballPlayerContacts) contacts.add(id); }
    assert.ok(contacts.has(p.instanceId));
    f.physics.stop(); assert.ok(f.physics.sample().players.every(p => p.velocity.x === 0 && p.velocity.y === 0));
    f.physics.restore(s); assert.deepEqual(f.physics.sample().ball, s.ball);
    f.physics.dispose(); f.physics.dispose(); assert.throws(() => f.physics.step(config.fixedStep), /释放/);
});

function curveMatch(s, physics, start, curve) {
    const player = s.players.find(p => p.ownerId === s.activeOperatorId);
    const placed = { ...s, ball: { ...s.ball, position: { x: 0, y: 1.8 } },
        players: s.players.map((p, index) => ({ ...p, position: p === player ? start
            : { x: -2.4 + (index % 5) * 1.2, y: index < 5 ? -3.8 : 3.8 } })) };
    const match = new LocalMatch(placed, physics, config);
    assert.equal(match.execute({ type: 'Launch', matchId: s.matchId, commandId: 'curve', turnNumber: s.turnNumber,
        operatorId: player.ownerId, playerId: player.instanceId, direction: { x: 1, y: 0 }, power: 0.9, curve }, player.ownerId).ok, true);
    const body = match => match.getSnapshot().players.find(p => p.instanceId === player.instanceId);
    return { match, body };
}

test('真实 Box2D 左右弧线经过瞄准线中段，序列化恢复后继续弧线', t => {
    const f = setup(t); if (!f) return;
    const start = { x: -1.6, y: -0.6 };
    for (const sign of [-1, 1]) {
        const { match, body } = curveMatch(f.s, f.physics, start, sign);
        const justLaunched = JSON.parse(JSON.stringify(match.getSnapshot()));
        const curve = justLaunched.curveFlight;
        assert.equal(Math.sign(curve.bend), sign);
        const launchWorld = new Box2DPhysics(b2, config, justLaunched, catalog);
        t.after(() => launchWorld.dispose());
        const restoredLaunch = new LocalMatch(justLaunched, launchWorld, config);
        restoredLaunch.advance(config.fixedStep); match.advance(config.fixedStep);
        assert.ok(Math.hypot(body(match).position.x - body(restoredLaunch).position.x,
            body(match).position.y - body(restoredLaunch).position.y) < 1e-5);
        for (let step = 0; step < 60 && body(match).position.x - start.x < curve.length / 2; step++) {
            match.advance(config.fixedStep);
            assert.ok(validSnapshot(match.getSnapshot(), config, catalog));
        }
        const position = body(match).position;
        const expected = aimOffset(curve.direction, curve.length, curve.bend, position.x - start.x);
        assert.ok((position.y - start.y) * sign > 0.1);
        assert.ok(Math.abs(position.y - start.y - expected.y) < 0.07);
        const snapshot = JSON.parse(JSON.stringify(match.getSnapshot()));
        assert.equal(validSnapshot({ ...snapshot, curveFlight: { ...snapshot.curveFlight, bend: 5 } }, config, catalog), false);
        const secondWorld = new Box2DPhysics(b2, config, snapshot, catalog);
        t.after(() => secondWorld.dispose());
        const restored = new LocalMatch(snapshot, secondWorld, config);
        for (let step = 0; step < 4; step++) { match.advance(config.fixedStep); restored.advance(config.fixedStep); }
        assert.ok(Math.hypot(body(match).position.x - body(restored).position.x,
            body(match).position.y - body(restored).position.y) < 1e-5);
    }
});

test('真实 Box2D 撞墙结束弧线并保留反弹速度', t => {
    const f = setup(t); if (!f) return;
    const { match, body } = curveMatch(f.s, f.physics, { x: 2.6, y: 0 }, 1);
    for (let step = 0; step < 20 && match.getSnapshot().curveFlight; step++) match.advance(config.fixedStep);
    assert.equal(match.getSnapshot().curveFlight, undefined);
    assert.equal(match.getSnapshot().phase, 'Simulating');
    assert.ok(body(match).velocity.x < 0);
    match.advance(config.fixedStep);
    assert.ok(body(match).velocity.x < 0);
});
