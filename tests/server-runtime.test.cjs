const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { createComputerServer, serverConfig, socketPeer, loadDependencies } = require('../server/main.cjs');
const { LanClient } = require('../.test-output/application/LanClient.js');
const { prototypeConfig, freezeConfig } = require('../.test-output/core/PrototypeConfig.js');
const { parsePlayerCatalog } = require('../.test-output/core/PlayerCatalog.js');
const { defaultLineups } = require('../.test-output/core/Lineup.js');
const { lanSignature } = require('../.test-output/core/LanProtocol.js');
const { remoteSettings } = require('../.test-output/core/RemoteProtocol.js');
let box2d;
try { box2d = require(process.env.CREATOR_BOX2D_MODULE_PATH || '../server/node_modules/@cocos/box2d'); } catch {}
test('电脑启动配置校验、默认回环监听与WebSocket发送/非法消息关闭', () => {
    assert.equal(serverConfig({}).port, 8766);
    assert.equal(serverConfig({}).host, '127.0.0.1');
    for (const env of [{ FOOTBALL_PORT: 'bad' }, { FOOTBALL_MAX_ROOMS: '999' }, { FOOTBALL_WS_PATH: '/healthz' }])
        assert.throws(() => serverConfig(env));
    const socket = new EventEmitter(); socket.readyState = 1; socket.bufferedAmount = 0;
    socket.send = (data, cb) => { socket.sent = data; cb?.(); };
    socket.close = () => { socket.readyState = 3; }; socket.terminate = () => { socket.readyState = 3; };
    const peer = socketPeer(socket, 100); let received, closed = 0;
    peer.onMessage = data => received = data; peer.onClose = () => closed++;
    socket.emit('message', Buffer.from('hello'), false); assert.equal(received, 'hello');
    peer.send('world'); assert.equal(socket.sent, 'world');
    socket.bufferedAmount = 401; assert.throws(() => peer.send('slow'), /拥塞/);
    socket.emit('message', Buffer.from([0]), true); assert.equal(closed, 1); assert.equal(socket.readyState, 3);
});
test('真实服务组合层用Box2D贯通两远程客户端、连续运动与关闭释放（传输事件替身）', async t => {
    if (!box2d) { t.skip('需要@cocos/box2d或CREATOR_BOX2D_MODULE_PATH'); return; }
    let wss;
    class Wss extends EventEmitter {
        clients = new Set(); constructor(options) { super(); this.options = options; wss = this; }
        close(cb) { cb?.(); }
    }
    const server = createComputerServer({ WebSocketServer: Wss, box2d,
        config: serverConfig({}), runtime: path.resolve(__dirname, '../.test-output'),
        logger: { log() {}, error: reason => assert.fail(reason) } });
    t.after(() => server.close());
    assert.equal(wss.options.maxPayload, 65536); assert.equal(wss.options.perMessageDeflate, false);
    const queue = [], clients = [], pump = () => { let n = 0; while (queue.length) { assert.ok(++n < 1000); queue.shift()(); } };
    const config = freezeConfig(prototypeConfig), catalog = parsePlayerCatalog(require('../assets/resources/config/players.json'));
    const selection = { formationId: '2-1-2', templateIds: defaultLineups().blue.map(p => p.templateId) };
    const connect = (action, roomCode = '') => {
        const socket = new EventEmitter(); socket.readyState = 1; socket.bufferedAmount = 0;
        socket.send = (data, cb) => { queue.push(() => peer.onMessage?.(data)); cb?.(); };
        socket.close = () => { if (socket.readyState === 3) return; socket.readyState = 3;
            queue.push(() => { socket.emit('close'); peer.onClose?.(); }); };
        socket.terminate = socket.close; wss.clients.add(socket); socket.on('close', () => wss.clients.delete(socket));
        const peer = { send: data => queue.push(() => socket.emit('message', Buffer.from(data), false)), close: () => socket.close() };
        wss.emit('connection', socket);
        const events = { snapshots: [], ended: [] };
        const client = new LanClient(peer, config, catalog, { welcomed() {}, roomChanged() {},
            snapshot: s => events.snapshots.push(s), rejected: reason => assert.fail(reason), ended: r => events.ended.push(r),
        }, { action, roomCode });
        clients.push(client); client.start(); pump(); return { client, events };
    };
    const blue = connect('Create'), red = connect('Join', blue.client.getRoom().code);
    blue.client.ready(selection); red.client.ready(selection); pump();
    let state = blue.events.snapshots.at(-1); assert.deepEqual(state, red.events.snapshots.at(-1));
    const active = state.activeOperatorId === 'blue' ? blue : red;
    const player = state.players.find(p => p.ownerId === state.activeOperatorId);
    active.client.launch({ type: 'Launch', commandId: 'runtime-shot', matchId: state.matchId, turnNumber: state.turnNumber,
        operatorId: state.activeOperatorId, playerId: player.instanceId, power: 0.4, direction: { x: 0, y: state.activeOperatorId === 'blue' ? 1 : -1 } }); pump();
    assert.equal(blue.events.snapshots.at(-1).phase, 'Simulating');
    for (let i = 0; i < 950 && blue.events.snapshots.at(-1).phase === 'Simulating'; i++) {
        for (const client of clients) client.tick(1 / 60); pump(); server.gateway.tick(1 / 60); pump();
    }
    assert.equal(blue.events.snapshots.at(-1).phase, 'Aiming');
    assert.deepEqual(blue.events.snapshots.at(-1), red.events.snapshots.at(-1));
    assert.ok(blue.events.snapshots.some(s => Math.abs(s.players.find(p => p.instanceId === player.instanceId).position.y - player.position.y) > 0.1));
    await server.close(); pump(); assert.deepEqual(server.gateway.getStats(), { rooms: 0, connections: 0 });
    assert.equal(blue.events.ended.length, 1); assert.equal(red.events.ended.length, 1);
});
test('真实电脑服务在 WebSocket 上完成大厅浏览、双方发射、结算、重开与断线', { timeout: 20000 }, async t => {
    let dependencies;
    try { dependencies = loadDependencies(); } catch { t.skip('server的ws/Box2D依赖尚未安装，须联网安装后复验'); return; }
    const allowed = await new Promise((resolve, reject) => {
        const probe = net.createServer(socket => socket.end());
        probe.on('error', reject); probe.listen(0, '127.0.0.1', () => {
            let canConnect = true; const socket = net.connect(probe.address().port, '127.0.0.1');
            socket.on('error', error => { if (['EACCES', 'EPERM'].includes(error.code)) canConnect = false; else reject(error); });
            socket.on('close', () => probe.close(() => resolve(canConnect)));
        });
    });
    if (!allowed) { t.skip('沙箱拒绝TCP回环连接'); return; }
    const server = createComputerServer({ ...dependencies, config: serverConfig({ FOOTBALL_PORT: '0' }),
        runtime: path.resolve(__dirname, '../.test-output'), logger: { log() {}, error() {} } });
    t.after(() => server.close()); const address = await server.listen();
    const health = await fetch(`http://127.0.0.1:${address.port}/healthz`); assert.deepEqual(await health.json(), { ok: true });
    const config = freezeConfig(prototypeConfig), catalog = parsePlayerCatalog(require('../assets/resources/config/players.json'));
    const pause = () => new Promise(resolve => setTimeout(resolve, 5));
    const waitFor = async predicate => {
        const deadline = Date.now() + 3000;
        for (;;) {
            const result = predicate(); if (result) return result;
            if (Date.now() >= deadline) throw new Error('等待真实 WebSocket 消息超时');
            await pause();
        }
    };
    const open = async () => {
        const socket = new WebSocket(`ws://127.0.0.1:${address.port}/football`);
        t.after(() => socket.close());
        await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
        return socket;
    };
    const query = async (protocol = remoteSettings.protocol) => {
        const socket = await open();
        let response, closed = false;
        socket.onmessage = event => { response = JSON.parse(event.data); };
        socket.onclose = () => { closed = true; };
        socket.send(JSON.stringify({ type: 'RemoteHello', action: 'List', roomCode: '', protocol, signature: lanSignature(config, catalog) }));
        return waitFor(() => closed && response);
    };
    const connect = async (action, roomCode = '') => {
        const socket = await open();
        const peer = { send: data => socket.send(data), close: () => socket.close() };
        const session = { socket, frames: new Map(), pongs: 0 };
        socket.onmessage = event => {
            if (JSON.parse(event.data).type === 'Pong') session.pongs++;
            peer.onMessage?.(event.data);
        };
        socket.onclose = () => peer.onClose?.();
        const client = new LanClient(peer, config, catalog, { welcomed() {}, roomChanged() {},
            snapshot: state => {
                session.frames.set(`${state.matchId}:${state.revision}`, state);
                if (session.frames.size > 40) session.frames.delete(session.frames.keys().next().value);
            }, rejected: reason => { session.rejection = reason; }, ended: reason => { session.ended = reason; },
        }, { action, roomCode });
        session.client = client; client.start();
        await waitFor(() => client.getRoom() || session.ended);
        return session;
    };
    assert.match((await query(3)).reason, /不一致/);
    assert.deepEqual(await query(), { type: 'RemoteRoomList', rooms: [] });
    const blue = await connect('Create'), another = await connect('Create');
    const blueCode = blue.client.getRoom().code, anotherCode = another.client.getRoom().code;
    const listed = (await query()).rooms;
    assert.deepEqual(listed, [{ code: blueCode, status: 'Waiting' }, { code: anotherCode, status: 'Waiting' }]);
    assert.deepEqual(server.gateway.getStats(), { rooms: 2, connections: 2 });
    const red = await connect('Join', listed[0].code);
    assert.deepEqual((await query()).rooms, [{ code: blueCode, status: 'Selecting' }, listed[1]]);
    assert.match((await connect('Join', blueCode)).ended, /已满/);
    another.client.close();
    await waitFor(() => server.gateway.getStats().rooms === 1);
    assert.match((await connect('Join', anotherCode)).ended, /不存在/);
    assert.equal(blue.client.side, 'blue'); assert.equal(red.client.side, 'red');
    const parties = [blue, red];
    const ping = async () => {
        const counts = parties.map(session => session.pongs);
        for (const { client } of parties) client.tick(1);
        await waitFor(() => parties.every((session, index) => session.pongs > counts[index]));
    };
    const shared = predicate => {
        for (const [id, state] of [...blue.frames].reverse()) {
            const other = red.frames.get(id);
            if (other && predicate(state)) { assert.deepEqual(state, other); return state; }
        }
    };
    const ready = () => {
        const selection = { formationId: '2-1-2', templateIds: defaultLineups().blue.map(p => p.templateId) };
        for (const { client } of parties) client.ready(selection);
    };
    ready();
    let state = await waitFor(() => shared(frame => frame.phase === 'Aiming'));
    assert.deepEqual((await query()).rooms, [{ code: blueCode, status: 'Playing' }]);
    const firstMatch = state.matchId;
    const acted = new Set();
    for (let shot = 0; shot < 2; shot++) {
        const { activeOperatorId: side, turnNumber } = state;
        const player = state.players.find(p => p.ownerId === side && p.templateId === 'van-dijk');
        const active = side === 'blue' ? blue : red; acted.add(side);
        assert.equal(active.client.launch({ type: 'Launch', commandId: `real-shot-${shot}`, matchId: firstMatch, turnNumber,
            operatorId: side, playerId: player.instanceId, power: 0.18, direction: { x: 1, y: 0 } }), true);
        await waitFor(() => shared(frame => frame.phase === 'Simulating' && frame.turnNumber === turnNumber));
        // 推进权威时钟，仍由真实 Box2D 按固定步完成物理，快照由实际套接字传输。
        const settled = () => shared(frame => frame.phase === 'Aiming' && frame.turnNumber > turnNumber);
        for (let step = 0; step < 240 && !settled(); step++) {
            if (step % 20 === 0) await ping();
            server.gateway.tick(0.1); await pause();
        }
        state = await waitFor(settled);
        assert.ok(state.players.find(p => p.instanceId === player.instanceId).position.x > player.position.x);
    }
    assert.deepEqual([...acted].sort(), ['blue', 'red']);
    assert.equal(blue.rejection, undefined); assert.equal(red.rejection, undefined);
    const clockSteps = Math.ceil(state.clock.remainingMs / 6000);
    for (let step = 0; step < clockSteps; step++) {
        await ping(); server.gateway.tick(6);
    }
    const finished = await waitFor(() => shared(frame => frame.phase === 'Finished'));
    assert.equal(finished.clock.remainingMs, 0); assert.ok(finished.result);
    assert.deepEqual((await query()).rooms, [{ code: blueCode, status: 'Finished' }]);

    blue.client.rematch();
    await waitFor(() => parties.every(({ client }) => client.getRoom().round === 2 && client.getRoom().stage === 'Selecting'));
    ready();
    await waitFor(() => shared(frame => frame.matchId !== firstMatch && frame.phase === 'Aiming'));
    red.socket.close();
    await waitFor(() => blue.ended);
    assert.match(blue.ended, /断开/);
    await waitFor(() => server.gateway.getStats().connections === 0);
    assert.deepEqual((await query()).rooms, []);
});
