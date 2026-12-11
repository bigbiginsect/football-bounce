const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// 加载真实表现层代码，只替换引擎边界，覆盖以前纯规则测试没有走到的事件处理链。
const cache = new Map();
class MenuSocket {
  static latest;
  readyState = 0;
  bufferedAmount = 0;
  constructor(address) { this.address = address; MenuSocket.latest = this; }
  close() { this.readyState = 3; }
  send(data) { this.sent = JSON.parse(data); }
  open() { this.readyState = 1; this.onopen(); }
}
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; }
  static WHITE = new Color();
}
const cc = { _decorator: { ccclass: () => target => target },
  Component: class { enabledInHierarchy = true; }, Vec3, Color,
  AudioClip: class {}, AudioSource: class { stop() {} playOneShot() {} },
  tween: target => { let values; let done; return {
    to(_duration, next) { values = next; return this; }, call(callback) { done = callback; return this; },
    start() { if (values?.position) target.setPosition(values.position.x, values.position.y); done?.(); },
  }; },
  isValid: (node, strict) => node.valid && (!strict || !node.destroying) };
function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  if (cache.has(filename)) return cache.get(filename);
  const exports = {}; cache.set(filename, exports);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, experimentalDecorators: true,
  } }).outputText;
  const requireLocal = name => {
    if (name === 'cc') return cc;
    if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), name + '.ts'));
    throw new Error(`Unexpected import ${name}`);
  };
  vm.runInNewContext(source, { exports, require: requireLocal, console, setTimeout, clearTimeout, WebSocket: MenuSocket }, { filename });
  return exports;
}
const { Boot } = load('assets/scripts/presentation/Boot.ts');
const { LanController } = load('assets/scripts/presentation/LanController.ts');
const { LanMenuView } = load('assets/scripts/presentation/LanMenuView.ts');
const { PrototypeView } = load('assets/scripts/presentation/PrototypeView.ts');
const { BallSurface } = load('assets/scripts/presentation/BallSurface.ts');
const { LineupView } = load('assets/scripts/presentation/LineupView.ts');
const { PlayerInfoView } = load('assets/scripts/presentation/PlayerInfoView.ts');
const { LineupEditor } = load('assets/scripts/application/LineupEditor.ts');
const { formationPositions } = load('assets/scripts/core/Lineup.ts');
const { CocosPhysics } = load('assets/scripts/adapters/physics/CocosPhysics.ts');
const { goalCelebrationSeconds, MatchFeedbackTracker, matchClock, overlayFor } =
  load('assets/scripts/presentation/MatchFeedback.ts');
const { LocalMatch } = load('assets/scripts/application/LocalMatch.ts');
const { LaunchGesture } = load('assets/scripts/core/LaunchGesture.ts');
const { prototypeConfig, freezeConfig, createPrototypeState, createStandardMatchState } =
  load('assets/scripts/core/PrototypeConfig.ts');
const { parsePlayerCatalog, playerGameplayValues, getPlayerTemplate } =
  load('assets/scripts/core/PlayerCatalog.ts');
const config = freezeConfig(prototypeConfig);
const catalog = parsePlayerCatalog(require('../assets/resources/config/players.json'));

test('远程大厅可分页浏览全部房间，列表刷新时一次触摸不会误加其他房间', t => {
  class Graphics { clear() {} roundRect() {} fill() {} }
  class Label { static HorizontalAlign = { LEFT: 0, CENTER: 1 };
    static VerticalAlign = { TOP: 0, CENTER: 1 }; static Overflow = { CLAMP: 1, SHRINK: 2 }; }
  class UITransform {
    setContentSize(width, height) { this.width = width; this.height = height; }
  }
  Object.assign(cc, { Graphics, Label, UITransform, Node: { EventType: { TOUCH_START: 'touch-start', TOUCH_END: 'touch-end' } } });
  t.after(() => { for (const key of ['Graphics', 'Label', 'UITransform', 'Node']) delete cc[key]; });

  const view = Object.create(LanMenuView.prototype);
  view.rows = []; view.buttons = []; view.remoteRoomButtons = []; view.remotePage = 0;
  view.node = (parent, name, width, height, y) => {
    const node = {
      name, parent, position: { x: 0, y }, children: [], components: new Map(), events: new Map(),
      addComponent(Type) {
        const component = new Type();
        component.node = this;
        this.components.set(Type, component);
        return component;
      },
      getComponent(Type) { return this.components.get(Type); },
      on(event, listener) { this.events.set(event, listener); },
      setPosition(x, y) { this.position = { x, y }; },
      active: true,
    };
    node.addComponent(UITransform).setContentSize(width, height);
    parent.children.push(node);
    return node;
  };
  const fixture = { children: [] };
  const parent = view.node(fixture, 'SafeContent', 720, 1280, 0);
  view.root = view.node(parent, 'ModeMenu', 720, 1280, 0);

  const joined = [];
  view.showRemote(true, { create() {}, join: code => joined.push(code), refresh() {}, back() {} });
  assert.ok(view.remoteRoomButtons.every(button => !button.rect.node.active));
  const rooms = Array.from({ length: 16 }, (_, index) => ({ code: `ROOM${String(index).padStart(2, '0')}`, status: 'Waiting' }));
  rooms[1].status = 'Selecting'; rooms[2].status = 'Playing'; rooms[3].status = 'Finished';
  view.setRemoteRooms(rooms);
  const row = index => view.remoteRoomButtons[index].rect.node;
  const tap = node => { node.events.get('touch-start')?.(); node.events.get('touch-end')(); };
  assert.match(view.remoteListLabel.string, /16 间房.*1\/4/);
  assert.match(view.remoteRoomButtons[1].caption.string, /满员/);
  assert.match(view.remoteRoomButtons[2].caption.string, /比赛中/);
  assert.match(view.remoteRoomButtons[3].caption.string, /已结束/);
  for (const index of [1, 2, 3]) tap(row(index));
  assert.deepEqual(joined, []);
  row(0).events.get('touch-start')();
  view.setRemoteRooms(rooms.slice(1));
  row(0).events.get('touch-end')();
  assert.deepEqual(joined, []);
  view.setRemoteRooms(rooms);
  for (let i = 0; i < 3; i++) tap(view.remoteNextPage.rect.node);
  assert.match(view.remoteListLabel.string, /4\/4/);
  tap(row(3));
  assert.deepEqual(joined, ['ROOM15']);
  view.setRemoteRooms(rooms.slice(4, 5));
  assert.equal(view.remoteListLabel.string, '共 1 间房');
  assert.equal(view.remoteNextPage.rect.node.active, false);
  assert.equal(row(1).active, false);
  const previousY = row(0).position.y;
  parent.getComponent(UITransform).setContentSize(940, 1120);
  view.resize();
  assert.equal(row(0).getComponent(UITransform).width, 740);
  assert.ok(row(0).position.y < previousY);
  for (const row of view.rows) {
    assert.ok(Math.abs(row.rect.node.position.y) + row.rect.height / 2 < 560);
  }
});

test('附近房间使用手机发现结果，点房间沿 Wi-Fi 建立连接，取消会释放选网', async t => {
  const calls = [], pages = [];
  cc.sys = { isNative: true, os: 'Android', OS: { ANDROID: 'Android' } };
  cc.native = { reflection: { callStaticMethod(_className, method, _signature, ...args) {
    calls.push([method, ...args]);
    if (method === 'searchResult') return JSON.stringify([{ address: '192.168.86.1', code: '0317' }]);
    return true;
  } } };
  const node = LanMenuView.prototype.node, showNearby = LanMenuView.prototype.showNearby;
  LanMenuView.prototype.node = () => ({ valid: true, destroy() { this.valid = false; } });
  LanMenuView.prototype.showNearby = function (rooms, message, actions) {
    pages.push({ rooms, message, actions });
    this.setBusy = (_message, cancel) => { this.cancel = cancel; };
  };
  const controller = new LanController(undefined, config, catalog, { seed: 1, randomState: 1, values: {} }, {});
  t.after(() => {
    controller.dispose(); delete cc.sys; delete cc.native;
    LanMenuView.prototype.node = node; LanMenuView.prototype.showNearby = showNearby;
  });
  controller.searchNearby();
  assert.match(pages[0].message, /正在查找/);
  await new Promise(resolve => setTimeout(resolve, 175));
  const { rooms, actions } = pages.at(-1);
  assert.equal(rooms[0].code, '0317');
  actions.join(rooms[0].address);
  assert.ok(calls.some(([method]) => method === 'useRoomNetwork'));
  assert.equal(MenuSocket.latest.address, 'ws://192.168.86.1:8765');
  controller.menu.cancel();
  assert.equal(MenuSocket.latest.readyState, 3);
  assert.ok(calls.some(([method]) => method === 'stop'));
  assert.match(pages.at(-1).message, /重新查找/);
});

test('切换屏幕比例时窗口保持整幅渲染，交互内容等比适配挖孔后的安全区', t => {
  const policies = [];
  let visible = { width: 720, height: 1600 };
  let safe = { width: 720, height: 1546, center: { x: 360, y: 773 } };
  cc.ResolutionPolicy = { FIXED_WIDTH: 1, FIXED_HEIGHT: 2 };
  cc.screen = { windowSize: { width: 1260, height: 2800 } };
  cc.sys = { getSafeAreaRect: () => safe };
  cc.view = { getVisibleSize: () => visible,
    setDesignResolutionSize: (width, height, policy) => policies.push([width, height, policy]) };
  t.after(() => { for (const key of ['ResolutionPolicy', 'screen', 'sys', 'view']) delete cc[key]; });
  const boot = new Boot();
  boot.content = {
    node: { setPosition(x, y) { this.position = [x, y]; }, setScale(x, y, z) { this.scale = [x, y, z]; } },
    setContentSize(width, height) { this.size = [width, height]; },
  };
  boot.layout();
  assert.deepEqual(policies, [[720, 1280, cc.ResolutionPolicy.FIXED_WIDTH]]);
  assert.deepEqual(boot.content.node.position, [0, -27]);
  assert.deepEqual(boot.content.node.scale, [1, 1, 1]);
  assert.deepEqual(boot.content.size, [720, 1546]);

  cc.screen.windowSize = { width: 800, height: 1280 };
  visible = { width: 800, height: 1280 };
  safe = { width: 800, height: 1240, center: { x: 400, y: 620 } };
  boot.layout();
  assert.deepEqual(policies.at(-1), [720, 1280, cc.ResolutionPolicy.FIXED_HEIGHT]);
  assert.deepEqual(boot.content.node.position, [0, -20]);
  assert.deepEqual(boot.content.node.scale, [1, 1, 1]);
  assert.deepEqual(boot.content.size, [800, 1240]);

  safe = { width: 640, height: 1020, center: { x: 417, y: 610 } };
  boot.layout();
  const scale = 1020 / 1120;
  assert.deepEqual(boot.content.node.position, [17, -30]);
  assert.deepEqual(boot.content.node.scale, [scale, scale, 1]);
  assert.ok(Math.abs(boot.content.size[0] - 640 / scale) < 1e-8);
  assert.ok(Math.abs(boot.content.size[1] - 1120) < 1e-8);
  let repeats = 0;
  boot.content.setContentSize = () => repeats++;
  boot.layout();
  assert.equal(repeats, 0);
});

function lineupGestureFixture() {
  const view = Object.create(LineupView.prototype);
  const editor = new LineupEditor(catalog, config);
  const pointNode = (x = 0, y = 0) => ({ position: { x, y }, children: [],
    setPosition(x, y) { this.position = { x, y }; }, setSiblingIndex() {}, destroy() { this.destroyed = true; } });
  const actionNode = (x, width) => ({ ...pointNode(x, -568), active: true, getComponent: () => ({ width, height: 66 }) });
  view.snapshot = editor.getSnapshot(); view.root = pointNode(); view.content = pointNode(0, 30);
  view.scrollOffset = 0; view.slotCards = []; view.benchCards = []; view.formationButtons = [];
  view.verticalExtra = 0;
  view.viewportWidth = 692; view.benchColumns = 4; view.benchColumnStep = 160; view.scrollScale = 1;
  view.title = {}; view.subtitle = {}; view.benchTitle = {}; view.confirmLabel = {};
  view.backButton = actionNode(-255, 150); view.confirmButton = actionNode(0, 470);
  view.targetRing = { node: pointNode(), clear() { this.target = null; },
    roundRect(x, y) { this.target = { x, y }; }, stroke() {} };
  view.local = point => point;
  view.playerCard = () => pointNode(); view.panel = (_parent, _name, _width, _height, x, y) => pointNode(x, y); view.label = () => ({});
  view.info = { isOpen: false, closeCount: 0, show(id) { this.isOpen = true; this.id = id; },
    close() { this.isOpen = false; this.closeCount++; }, dispose() { this.close(); },
    hitClose: PlayerInfoView.prototype.hitClose };
  view.catalog = catalog;
  view.conditions = { seed: 0, randomState: 0, values: {} };
  const edits = [];
  view.submit = edit => { edits.push(edit); if (editor.execute(edit)) view.setDraft(editor.getSnapshot()); };
  view.setDraft(editor.getSnapshot());
  const plain = value => JSON.parse(JSON.stringify(value));
  return { view, editor, edits, plain };
}
function hold(view, id, point) { view.touchStart(id, point); view.update(0.2); }

test('普通纵向滑动锁定滚动，即使随后停住超过长按时间也不换人', () => {
  const { view, edits } = lineupGestureFixture();
  view.touchStart(1, { x: -240, y: -380 }); view.update(0.199);
  view.touchMove(1, { x: -239, y: -300 }); view.update(1);
  assert.equal(view.touch.mode, 'scroll'); assert.equal(view.scrollOffset, 80);
  assert.equal(view.ghost, undefined);
  view.touchMove(1, { x: -144, y: -34 }); view.touchEnd(1, { x: -144, y: -34 });
  assert.equal(edits.length, 0); assert.equal(view.info.isOpen, false);
});

test('长按容差内不会提前抓起，0.2 秒后拖入仅提交一次且旧球员回仓', () => {
  const { view, editor, edits, plain } = lineupGestureFixture();
  const candidate = view.snapshot.bench[0];
  view.touchStart(1, { x: -240, y: -380 }); view.update(0.199);
  view.touchMove(1, { x: -230, y: -380 }); assert.equal(view.touch.mode, 'pending');
  view.update(0.001); assert.equal(view.touch.mode, 'drag'); assert.ok(view.ghost);
  const target = view.slotPoints[0]; view.touchMove(1, target); assert.ok(view.targetRing.target);
  view.touchEnd(1, target); view.touchEnd(1, target);
  assert.deepEqual(plain(edits), [{ type: 'ReplaceFromBench', templateId: candidate, slot: 0 }]);
  assert.equal(editor.getSnapshot().blue[0], candidate);
  assert.ok(editor.getSnapshot().bench.includes('van-dijk'));
  assert.ok(!view.snapshot.bench.includes(candidate)); assert.equal(view.ghost, undefined);
});

test('滚动深处抓人到顶部，自动滚回球场后按当前位置命中槽位', () => {
  const { view, editor, edits } = lineupGestureFixture(); view.setScroll(view.maxScroll());
  const offset = view.scrollOffset; const index = view.snapshot.bench.length - 1;
  const card = view.benchCards[index]; const id = view.snapshot.bench[index];
  hold(view, 1, { x: card.position.x, y: card.position.y + offset });
  const ghost = view.ghost; view.touchMove(1, { x: 0, y: 470 });
  for (let i = 0; i < 60; i++) view.update(1 / 30);
  assert.equal(view.scrollOffset, 0); assert.equal(ghost.position.y, 470);
  view.touchMove(1, view.slotPoints[2]); view.touchEnd(1, view.slotPoints[2]);
  assert.equal(edits.length, 1); assert.equal(editor.getSnapshot().blue[2], id);
});

test('部分滚动时替换使用实际屏幕坐标，换人保留滚动位置', () => {
  const { view, editor, edits } = lineupGestureFixture(); view.setScroll(150);
  const candidate = view.snapshot.bench[0];
  hold(view, 1, { x: -240, y: -230 });
  const target = { x: view.slotPoints[0].x, y: view.slotPoints[0].y + 150 };
  view.touchMove(1, target); view.touchEnd(1, target);
  assert.equal(edits.length, 1); assert.equal(editor.getSnapshot().blue[0], candidate);
  assert.equal(view.scrollOffset, 150); assert.equal(view.content.position.y, 180);
});

test('场上长按交换，原槽位与空白落点无变更', () => {
  const { view, editor, edits, plain } = lineupGestureFixture();
  hold(view, 1, view.slotPoints[0]); view.touchMove(1, view.slotPoints[1]); view.touchEnd(1, view.slotPoints[1]);
  assert.deepEqual(plain(edits), [{ type: 'SwapSlots', from: 0, to: 1 }]);
  assert.equal(editor.getSnapshot().blue[0], 'cristiano-ronaldo');
  hold(view, 2, view.slotPoints[0]); assert.equal(view.targetRing.target, null); view.touchEnd(2, view.slotPoints[0]);
  hold(view, 3, { x: -240, y: -380 }); view.touchMove(3, { x: 310, y: 200 });
  view.touchEnd(3, { x: 310, y: 200 });
  assert.equal(edits.length, 1); assert.equal(view.info.isOpen, false);
});

test('只有可见球场落点可换人，固定标题和确认区不作为拖动目标', () => {
  const { view, edits } = lineupGestureFixture(); view.setScroll(500);
  hold(view, 1, { x: -240, y: -380 + view.scrollOffset });
  const visible = { x: view.slotPoints[0].x, y: view.slotPoints[0].y + view.scrollOffset };
  const hidden = { x: view.slotPoints[2].x, y: view.slotPoints[2].y + view.scrollOffset };
  view.touchMove(1, visible);
  assert.equal(view.hitSlot(visible), 0);
  assert.ok(hidden.y > 470); // 第三槽位已滚入固定标题区域。
  assert.equal(view.hitSlot(hidden), null);
  view.touchEnd(1, hidden); assert.equal(edits.length, 0);
});

test('第二触点不可抢占、结束或取消拖动，取消后不会自动滚动或提交', () => {
  const { view, edits } = lineupGestureFixture(); view.setScroll(300);
  hold(view, 1, { x: -240, y: -80 }); const ghost = view.ghost;
  view.touchStart(2, view.slotPoints[0]); view.touchMove(2, view.slotPoints[1]);
  view.touchCancel(2); view.touchEnd(2, view.slotPoints[1]);
  assert.equal(view.touch.id, 1); assert.equal(edits.length, 0);
  view.touchMove(1, { x: 0, y: 470 }); view.touchCancel(1);
  const offset = view.scrollOffset; view.update(1); view.touchEnd(1, view.slotPoints[0]);
  assert.equal(view.scrollOffset, offset); assert.equal(edits.length, 0); assert.equal(ghost.destroyed, true);
});

test('轻点首发与候补查看信息，顶部关闭和底部返回均保留滚动', () => {
  const { view, edits } = lineupGestureFixture(); view.setScroll(150);
  const candidate = view.snapshot.bench[0];
  view.touchStart(1, { x: -240, y: -230 }); view.touchEnd(1, { x: -240, y: -230 });
  assert.equal(view.info.id, candidate); assert.equal(view.info.isOpen, true);
  view.touchStart(2, { x: 296, y: 535 }); view.touchEnd(2, { x: 296, y: 535 });
  assert.equal(view.info.isOpen, false); assert.equal(view.scrollOffset, 150);
  const point = { x: view.slotPoints[0].x, y: view.slotPoints[0].y + 150 };
  view.touchStart(3, point); view.touchEnd(3, point);
  assert.equal(view.info.id, 'van-dijk');
  view.touchStart(4, { x: 0, y: 0 }); view.touchMove(4, { x: 0, y: 400 }); view.touchEnd(4, { x: 0, y: 400 });
  assert.equal(view.info.isOpen, true); assert.equal(view.scrollOffset, 150);
  view.touchStart(5, { x: 0, y: -500 }); view.touchEnd(5, { x: 0, y: -500 });
  assert.equal(view.info.isOpen, false); assert.equal(view.scrollOffset, 150); assert.equal(edits.length, 0);
});

test('阵型选择只改变站位；双队确认及返回保留名单与阵型，切队回顶部', () => {
  const { view, editor, edits } = lineupGestureFixture();
  const before = [...view.snapshot.blue];
  view.touchStart(1, { x: 0, y: 433 }); view.touchEnd(1, { x: 0, y: 433 });
  assert.equal(view.snapshot.formationId, '2-2-1'); assert.deepEqual([...view.snapshot.blue], before);
  assert.equal(view.scrollOffset, 0); assert.equal(view.content.position.y, 30);
  view.setScroll(200); view.touchStart(2, { x: 77, y: -581 }); view.touchEnd(2, { x: 77, y: -581 });
  assert.equal(view.snapshot.side, 'red'); assert.equal(view.scrollOffset, 0);
  assert.equal(view.snapshot.formationId, '2-1-2');
  const candidate = view.snapshot.bench[0];
  hold(view, 3, { x: -240, y: -380 }); view.touchMove(3, view.slotPoints[4]); view.touchEnd(3, view.slotPoints[4]);
  view.touchStart(4, { x: -255, y: -581 }); view.touchEnd(4, { x: -255, y: -581 });
  assert.equal(view.snapshot.side, 'blue'); assert.equal(view.snapshot.formationId, '2-2-1');
  assert.equal(view.snapshot.red[4], candidate); assert.deepEqual([...view.snapshot.blue], before);
  view.submit({ type: 'ConfirmSide' }); view.submit({ type: 'ConfirmSide' });
  assert.equal(editor.toMatchLineups().red[4].templateId, candidate);
  assert.deepEqual(JSON.parse(JSON.stringify(editor.toMatchLineups().blue.map(p => p.position))),
    JSON.parse(JSON.stringify(formationPositions('2-2-1', 'blue'))));
  assert.ok(edits.every(edit => !['SelectSlot', 'DeployPlayer'].includes(edit.type)));
});

test('边缘自动滚动渐进、与帧率一致并受上下界限制', () => {
  const run = (hz, y, start) => {
    const { view } = lineupGestureFixture(); view.setScroll(start);
    const card = view.benchCards.find(card => card.position.y + start > -350 && card.position.y + start < 300);
    hold(view, 1, { x: card.position.x, y: card.position.y + start });
    view.touchMove(1, { x: 0, y });
    for (let i = 0; i < hz; i++) view.update(1 / hz);
    return view.scrollOffset;
  };
  assert.ok(Math.abs(run(30, 422, 400) - run(120, 422, 400)) < 1e-6);
  assert.ok(Math.abs(run(60, 422, 400) - 40) < 1e-6); // 半个边缘区域，一秒 360 单位。
  assert.equal(run(60, 470, 300), 0);
  const { view } = lineupGestureFixture(); hold(view, 1, { x: -240, y: -380 });
  view.touchMove(1, { x: 0, y: -530 });
  for (let i = 0; i < 160; i++) view.update(1 / 60);
  assert.equal(view.scrollOffset, view.maxScroll());
  const offset = view.scrollOffset; view.touchMove(1, { x: 350, y: 470 }); view.update(1);
  assert.equal(view.scrollOffset, offset);
});

test('所有阵型首发与首行候补处于首屏视口内，空仓库及滚动末尾边界正常', () => {
  const { view } = lineupGestureFixture();
  for (const formationId of ['2-1-2', '2-2-1', '1-2-2']) {
    view.submit({ type: 'SelectFormation', formationId });
    for (const point of view.slotPoints) {
      assert.ok(point.y - 56 > -530 && point.y + 56 < 470);
    }
    assert.equal(view.benchCards[0].position.y - 73, -453);
  }
  view.setScroll(10000); assert.equal(view.scrollOffset, view.maxScroll());
  const last = view.benchCards.at(-1); assert.ok(last.position.y + view.scrollOffset - 73 >= -530);
  view.setDraft({ ...view.snapshot, bench: [] }); assert.equal(view.scrollOffset, 0); assert.equal(view.maxScroll(), 0);
});

test('统一候补四列命中每张卡，列间空隙不抓人，末行完整可达', () => {
  const { view } = lineupGestureFixture();
  assert.deepEqual(view.benchCards.slice(0, 4).map(card => card.position.x), [-240, -80, 80, 240]);
  for (let index = 0; index < view.benchCards.length; index++) {
    const card = view.benchCards[index];
    view.setScroll(Math.max(0, -380 - card.position.y));
    const point = { x: card.position.x, y: card.position.y + view.scrollOffset };
    assert.equal(view.hitSource(point).templateId, view.snapshot.bench[index]);
  }
  view.setScroll(0);
  assert.equal(view.hitSource({ x: -160, y: -380 }), undefined);
  view.setScroll(view.maxScroll());
  assert.ok(view.benchCards.at(-1).position.y + view.scrollOffset - 73 >= -530);
});

test('长按取消和外部切队清理手势，帧时长异常不抓人', () => {
  const { view, editor } = lineupGestureFixture();
  view.touchStart(1, { x: -240, y: -380 }); view.update(NaN); view.update(Infinity); view.update(-1);
  assert.equal(view.touch.heldSeconds, 0); view.touchCancel(); view.update(1); assert.equal(view.ghost, undefined);
  hold(view, 2, { x: -240, y: -380 }); const ghost = view.ghost;
  editor.execute({ type: 'ConfirmSide' }); view.setDraft(editor.getSnapshot());
  assert.equal(view.touch, undefined); assert.equal(view.ghost, undefined); assert.equal(ghost.destroyed, true);
  assert.equal(view.scrollOffset, 0);
});

test('信息卡综合分仍只读派生自原五项评分', () => {
  const info = Object.create(PlayerInfoView.prototype);
  assert.equal(info.overall({ weight: 55, power: 84, precision: 96, mentality: 96, curve: 98 }), 86);
  assert.equal(info.overall({ weight: 95, power: 77, precision: 78, mentality: 95, curve: 72 }), 83);
});
function setup() {
  const boot = new Boot(); boot.config = config; boot.gesture = new LaunchGesture(config, boot.curveGuide);
  const physics = { restore(state) { this.state = state; }, launch() {}, step() {}, stop() {},
    sample() { return { players: this.state.players, ball: this.state.ball, goal: null }; } };
  boot.match = new LocalMatch(createPrototypeState('input-regression', config, 'normal'), physics, config);
  const rendered = []; boot.screen = { toField: point => point, render: (...args) => rendered.push(args) };
  const event = (x = 0, y = -2.5, id = 1) => ({ getID: () => id, getLocation: () => ({ x, y }),
    getUILocation: () => { throw new Error('不能将 UI 缩放坐标当作屏幕坐标'); } });
  return { boot, event, rendered };
}
test('统一赛前输入由 Boot 分发，失焦取消长按和拖动，销毁清理视图', () => {
  const { boot, event } = setup(); const { view } = lineupGestureFixture();
  boot.match = undefined; boot.screen = undefined; boot.lineupView = view;
  boot.beginTouch(event(-240, -380)); boot.update(0.21); assert.equal(view.touch.mode, 'drag');
  boot.pause(); assert.equal(view.touch, undefined); assert.equal(view.ghost, undefined);
  boot.beginTouch(event(-240, -380)); assert.equal(boot.paused, false);
  boot.update(0.21); boot.moveTouch(event(-144, -34)); boot.cancelTouch(event(-144, -34));
  boot.endTouch(event(-144, -34)); assert.equal(view.snapshot.blue[0], 'van-dijk');
  let disposed = false; view.dispose = () => { disposed = true; }; boot.onDestroy(); assert.equal(disposed, true);
});

test('停止后的首次按下立即开始下一次拖动，无需额外帧或重试', () => {
  const { boot, event } = setup();
  boot.beginTouch(event()); boot.endTouch(event(0, -3.5));
  for (let i = 0; i < 18; i++) boot.match.advance(config.fixedStep);
  assert.equal(boot.match.getSimulationStatus().reason, 'stopped');
  boot.beginTouch(event(0.7, 1)); boot.moveTouch(event(0.7, 0.5));
  assert.ok(boot.gesture.preview().aim);
  boot.endTouch(event(0.7, 0.5));
  assert.equal(boot.match.getAcceptedCommands().length, 2);
  assert.equal(boot.match.getSnapshot().phase, 'Simulating');
});
test('Boot 从瞄准线近中远端接手二指，出线前也可按住，只有第一指松手发射', () => {
  for (const fraction of [0.05, 0.5, 0.97]) {
    const { boot, event } = setup();
    const catchY = -2.5 + config.aimLength * fraction;
    boot.beginTouch(event()); boot.beginTouch(event(0, catchY, 2));
    boot.moveTouch(event(0, -4));
    boot.moveTouch(event(0.15, catchY, 2)); boot.endTouch(event(0.15, catchY, 2));
    assert.equal(boot.match.getAcceptedCommands().length, 0);
    assert.ok(boot.gesture.preview().aim.curve < 0);
    boot.endTouch(event(0, -4)); boot.endTouch(event(0, -4));
    assert.equal(boot.match.getAcceptedCommands().length, 1);
    assert.ok(boot.match.getSnapshot().curveFlight.bend < 0);
  }
});
test('弧线逐帧跟随第二指，静止球员、球和力度盘不随着弯度重新生成网格', () => {
  const { screen, state, aimStrokes } = viewFixture();
  const countClears = graphics => {
    const clear = graphics.clear;
    let count = 0;
    graphics.clear = () => { count++; clear(); };
    return () => count;
  };
  const power = countClears(screen.powerCircle), aim = countClears(screen.aim);
  const playerId = state.players[0].instanceId;
  const draw = curve => screen.render(structuredClone(state), {
    playerId, aim: { direction: { x: 1, y: 0 }, power: 0.5, curve },
  }, '', '');
  const heights = [0, 0.2, 0.4, 0.6].map(curve => {
    draw(curve);
    return Math.max(...aimStrokes[1].points.map(([, y]) => y));
  });
  assert.ok(heights.every((height, index) => index === 0 || height > heights[index - 1]));
  draw(0.6);
  assert.equal([...screen.bodyNodes.values()].reduce((total, body) => total + body.clears, 0), state.players.length);
  assert.equal(power(), 1);
  assert.equal(aim(), 4);
  screen.render(state, null, '', '');
  assert.equal(aimStrokes.length, 0);
});
test('blur 后缺少 focus 事件：首个真实按下同时恢复并选人，不吞掉第一次拖动', () => {
  const { boot, event, rendered } = setup();
  boot.pause(); assert.equal(boot.paused, true);
  assert.match(rendered.at(-1)[2], /已暂停/);
  boot.beginTouch(event()); assert.equal(boot.paused, false);
  boot.moveTouch(event(0, -3)); assert.ok(boot.gesture.preview().aim);
  boot.endTouch(event(0, -3)); assert.equal(boot.match.getAcceptedCommands().length, 1);
});
test('后台与停用仍禁止输入，前台恢复后第一次拖动有效', () => {
  const { boot, event } = setup();
  boot.hide(); boot.resume(); boot.beginTouch(event());
  assert.equal(boot.paused, true); assert.equal(boot.gesture.preview(), null);
  boot.show(); boot.enabledInHierarchy = false; boot.beginTouch(event());
  assert.equal(boot.gesture.preview(), null);
  boot.enabledInHierarchy = true; boot.beginTouch(event()); assert.ok(boot.gesture.preview());
});
test('运动中按下不延迟发射，第二触点不能结束当前拖动', () => {
  const { boot, event } = setup();
  boot.beginTouch(event()); boot.endTouch(event(0, -3, 2)); assert.ok(boot.gesture.preview());
  boot.endTouch(event(0, -3)); boot.beginTouch(event());
  assert.equal(boot.gesture.preview(), null);
  assert.equal(boot.match.getAcceptedCommands().length, 1);
});
test('联机客端只提交本方命令、不本地模拟，房间等待选人时仍推进心跳', () => {
  const { boot, event } = setup();
  const initial = { ...createStandardMatchState('lan-input', config, 5, catalog), activeOperatorId: 'blue' };
  boot.match = undefined; boot.remoteState = initial;
  boot.remoteStatus = { reason: 'ready', seconds: 0, droppedSeconds: 0 };
  let commands = [], ticks = 0, interrupts = 0;
  boot.lan = { isNetwork: true, side: 'red', launch: c => { commands.push(c); return { ok: true }; },
    tick: dt => ticks += dt, interrupt: () => interrupts++ };
  boot.beginTouch(event()); assert.equal(boot.gesture.preview(), null);
  boot.remoteState = { ...initial, activeOperatorId: 'red' };
  const player = initial.players.find(p => p.ownerId === 'red');
  boot.beginTouch(event(player.position.x, player.position.y));
  boot.endTouch(event(player.position.x, player.position.y - 0.5));
  assert.equal(commands.length, 1); assert.equal(commands[0].operatorId, 'red');
  const before = JSON.stringify(boot.remoteState); boot.update(0.1);
  assert.equal(JSON.stringify(boot.remoteState), before);
  assert.equal(boot.match, undefined); assert.equal(ticks, 0.1);
  boot.lineupView = { update() {}, touchCancel() {} }; boot.update(0.2);
  assert.ok(Math.abs(ticks - 0.3) < 1e-9);
  boot.hide(); assert.equal(interrupts, 1);
});
test('远程大厅用预设地址自动浏览并从列表加入，抢先满房后恢复列表', async t => {
  const adapter = load('assets/scripts/adapters/network/LanSocket.ts');
  const original = adapter.remoteServerEndpoint;
  adapter.remoteServerEndpoint = 'wss://example.com/football';
  const node = LanMenuView.prototype.node, showRemote = LanMenuView.prototype.showRemote;
  let menu;
  LanMenuView.prototype.node = () => ({ valid: true, destroy() { this.valid = false; } });
  LanMenuView.prototype.showRemote = function (configured, actions) {
    assert.equal(configured, true);
    menu = this; this.actions = actions;
    this.setRemoteRooms = rooms => { this.listed = rooms; };
    this.setBusy = (_message, cancel) => { this.cancel = cancel; };
    this.restore = message => { this.message = message; };
  };
  const controller = new LanController(undefined, config, catalog, { seed: 1, randomState: 1, values: {} }, {});
  t.after(() => {
    controller.dispose(); adapter.remoteServerEndpoint = original;
    LanMenuView.prototype.node = node; LanMenuView.prototype.showRemote = showRemote;
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const deliver = (socket, payload) => socket.onmessage({ data: JSON.stringify(payload) });
  controller.openRemote();
  const browsing = MenuSocket.latest;
  browsing.open(); await flush();
  assert.equal(browsing.address, adapter.remoteServerEndpoint);
  assert.equal(browsing.sent.action, 'List');
  deliver(browsing, { type: 'RemoteRoomList', rooms: [{ code: 'ABC123', status: 'Waiting' }] });
  await flush(); assert.equal(browsing.readyState, 3);
  menu.actions.join(menu.listed[0].code);
  const joining = MenuSocket.latest;
  joining.open(); await flush();
  assert.equal(joining.sent.action, 'Join');
  assert.equal(joining.sent.roomCode, 'ABC123');
  assert.equal(Object.hasOwn(joining.sent, 'accessKey'), false);
  deliver(joining, { type: 'Ended', reason: '房间已满或已关闭' });
  assert.match(menu.message, /已满/);
  const retry = MenuSocket.latest;
  retry.open(); await flush();
  assert.equal(retry.sent.action, 'List');
  deliver(retry, { type: 'RemoteRoomList', rooms: [] });
  await flush(); assert.equal(menu.listed.length, 0);
});
test('附近地址和远程握手失败后保留当前表单，取消连接后忽略迟到的成功事件', async () => {
  const conditions = { seed: 1, randomState: 1, values: {} };
  const controller = new LanController(undefined, config, catalog, conditions, {});
  const menu = {
    setBusy(message, cancel) { this.message = message; this.cancel = cancel; },
    restore(message) { this.message = message; this.cancel = undefined; },
  };
  controller.menu = menu;
  await controller.joinRoom('invalid');
  assert.match(menu.message, /房主的 IPv4/);
  assert.equal(controller.menu, menu);

  const remote = { action: 'Join', roomCode: 'ABC123' };
  const first = controller.joinRoom('wss://example.com', remote);
  const firstSocket = MenuSocket.latest;
  firstSocket.open(); await first;
  assert.equal(firstSocket.sent.roomCode, remote.roomCode);
  firstSocket.onmessage({ data: JSON.stringify({ type: 'Ended', reason: '房间已不存在' }) });
  assert.equal(menu.message, '房间已不存在');
  assert.equal(controller.menu, menu);
  assert.equal(controller.isNetwork, false);

  const retry = controller.joinRoom('wss://example.com', remote);
  const secondSocket = MenuSocket.latest;
  menu.cancel(); await retry;
  secondSocket.open();
  assert.equal(secondSocket.readyState, 3);
  assert.equal(menu.message, '已取消连接');
  assert.equal(controller.isNetwork, false);
});
test('常见竖屏球场等比铺满宽度，短屏保留球门和可点击的控件', t => {
  cc.Graphics = class {};
  t.after(() => { delete cc.Graphics; });
  const graphics = { clear() {}, rect() {}, roundRect() {}, fill() {} };
  const node = (width = 0, height = 62) => {
    const rect = { width, height, setContentSize(w, h) { this.width = w; this.height = h; } };
    return { rect, children: [], getComponent: type => type === cc.Graphics ? graphics : rect,
      setPosition(x, y) { this.x = x; this.y = y; }, setScale(x, y) { this.scale = [x, y]; } };
  };
  const screen = Object.create(PrototypeView.prototype);
  const field = node(config.fieldWidth * 80, config.fieldHeight * 80);
  const panels = ['scorePanel', 'turnPanel', 'infoPanel', 'activeRestartButton', 'modeButton'];
  for (const name of ['root', 'header', 'footer', ...panels]) screen[name] = node();
  Object.assign(screen, { config, field: { ...field.rect, node: field }, surround: graphics,
    blueScore: { node: { parent: node() } }, redScore: { node: { parent: node() } } });

  for (const [width, height, fillsWidth] of [[720, 1280, true], [720, 1560, true], [720, 1600, true],
    [680, 1450, true], [1024, 1280, false], [720, 1280, true]]) {
    screen.resize(width, height);
    const [scaleX, scaleY] = field.scale;
    assert.equal(scaleX, scaleY);
    const fieldWidth = field.rect.width * scaleX;
    assert.equal(Math.abs(fieldWidth - width) < 1e-8, fillsWidth);
    assert.ok(fieldWidth <= width + 1e-8);
    const fieldEnd = field.rect.height * scaleY / 2;
    const goalEnd = fieldEnd + config.goalDepth * 80 * scaleY;
    const goalHalfWidth = config.goalWidth * 80 * scaleX / 2;
    assert.ok(goalEnd + 6 <= height / 2 + 1e-8);
    for (const name of panels) {
      const panel = screen[name];
      const y = name === 'scorePanel' || name === 'turnPanel' ? screen.header.y : screen.footer.y;
      assert.ok(Math.abs(y) - panel.rect.height / 2 > fieldEnd);
      assert.ok(Math.abs(y) + panel.rect.height / 2 < height / 2);
      assert.ok(Math.abs(panel.x) - panel.rect.width / 2 > goalHalfWidth);
      assert.ok(Math.abs(panel.x) + panel.rect.width / 2 < width / 2);
    }
    assert.ok(screen.activeRestartButton.x + screen.activeRestartButton.rect.width / 2
      < screen.modeButton.x - screen.modeButton.rect.width / 2);
    for (const label of [screen.blueScore, screen.redScore]) {
      const badge = label.node.parent;
      assert.ok(Math.abs(badge.x) + badge.rect.width / 2 < screen.scorePanel.rect.width / 2);
    }
  }
});
test('触点转换使用渲染相机，适应视口偏移和不同缩放', () => {
  for (const scale of [0.5, 1, 1.5]) {
    const screen = Object.create(PrototypeView.prototype);
    screen.camera = { screenToWorld: p => new Vec3((p.x - 37) / scale, (p.y - 81) / scale, 0) };
    screen.field = { convertToNodeSpaceAR: p => new Vec3(p.x - 360, p.y - 640, 0) };
    const actual = screen.toField({ x: (360 + 1.25 * 80) * scale + 37, y: (640 - 2.5 * 80) * scale + 81 });
    assert.equal(actual.x, 1.25); assert.equal(actual.y, -2.5);
    screen.flipped = true;
    const flipped = screen.toField({ x: (360 + 1.25 * 80) * scale + 37, y: (640 - 2.5 * 80) * scale + 81 });
    assert.equal(flipped.x, -1.25); assert.equal(flipped.y, 2.5);
    const lineup = Object.create(LineupView.prototype); lineup.camera = screen.camera;
    lineup.root = { getComponent: () => ({ convertToNodeSpaceAR: point =>
      new Vec3(point.x - 360, point.y - 640, 0) }) };
    const local = lineup.local({ x: (360 - 158) * scale + 37, y: (640 - 380) * scale + 81 });
    assert.equal(local.x, -158); assert.equal(local.y, -380);
  }
});
function viewFixture() {
  const screen = Object.create(PrototypeView.prototype); screen.config = config;
  const ballPaths = []; const ballFills = []; const shadows = [];
  screen.turnRings = new Map(); screen.ringAngle = 0;
  screen.bodyNodes = new Map();
  screen.node = () => ({ setPosition(x, y) { this.position = { x, y }; }, addComponent() {
    return { node: this, clears: 0, clear() { this.clears++; }, circle() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {} };
  } });
  screen.drawTurnRing = () => {};
  screen.ballSurface = new BallSurface();
  screen.ball = { clear() { ballPaths.length = 0; ballFills.length = 0; shadows.length = 0; }, circle() {},
    ellipse(x, y, rx, ry) { shadows.push({ x, y, rx, ry }); },
    moveTo(x, y) { ballPaths.push([x, y]); }, lineTo(x, y) { ballPaths.push([x, y]); },
    fill() { ballFills.push(this.fillColor); }, stroke() {} };
  screen.status = {}; screen.info = {};
  screen.blueScore = {}; screen.redScore = {}; screen.clock = {}; screen.turnClock = {};
  screen.activeRestartButton = { active: true };
  screen.eventPanel = { active: false }; screen.eventTitle = {}; screen.eventDetail = {};
  screen.goalCelebration = { active: false }; screen.goalTitle = {}; screen.goalScore = {};
  const effect = () => ({ node: { setScale(x) { this.scale = x; }, setPosition(x, y) { this.position = [x, y]; } } });
  screen.goalCard = effect(); screen.goalConfetti = effect();
  screen.resultPanel = { active: false }; screen.resultTitle = {}; screen.resultScore = {};
  const circles = [];
  screen.powerCircle = { clear() { circles.length = 0; }, circle(x, y, radius) { circles.push({ x, y, radius }); }, fill() {} };
  const lines = []; const aimStrokes = []; let currentPath = [];
  screen.aim = { clear() { lines.length = 0; aimStrokes.length = 0; currentPath = []; },
    moveTo(x, y) { lines.push([x, y]); currentPath.push([x, y]); },
    lineTo(x, y) { lines.push([x, y]); currentPath.push([x, y]); },
    stroke() { aimStrokes.push({ points: currentPath, color: this.strokeColor, lineWidth: this.lineWidth }); currentPath = []; },
    circle() {}, fill() {} };
  const state = createPrototypeState('view', config, 'normal');
  return { screen, state, lines, aimStrokes, circles, ballPaths, ballFills, shadows };
}
test('球面在原地随碰撞自旋，黑色五边形与固定光照都保留', () => {
  const { screen, state, ballPaths, ballFills } = viewFixture();
  screen.render(state, null, '', '', 0);
  const first = ballPaths[0];
  assert.ok(ballFills.filter(color => color.r >= 24 && color.r < 65).length >= 4);
  assert.ok(ballFills.some(color => color.r === 245));
  screen.render(state, null, '', '', 90);
  const rotated = ballPaths[0];
  assert.ok(Math.hypot(first[0] - rotated[0], first[1] - rotated[1]) > 3);
  assert.ok(ballFills.some(color => color.r === 245));
});
test('直线位移滚动拼片并保持接地阴影偏移，停住不重画，复位恢复初始球面', () => {
  const { screen, state, ballPaths, shadows } = viewFixture();
  screen.render(state, null, '', '', 0);
  const initial = ballPaths.slice();
  const restShadow = shadows[0];
  const x = config.ballRadius * Math.PI / 2;
  const moving = { ...state, ball: { position: { x, y: state.ball.position.y }, velocity: { x: 1, y: 0 } } };
  screen.render(moving, null, '', '', 0);
  assert.ok(Math.abs(shadows[0].x - restShadow.x - x * 80) < 1e-8);
  assert.equal(shadows[0].y, restShadow.y);
  assert.notDeepEqual(ballPaths.map(([px, py]) => [px - x * 80, py]), initial);
  const lastPatch = ballPaths[0];
  screen.render({ ...moving, ball: { ...moving.ball, velocity: { x: 0, y: 0 } } }, null, '', '', 0);
  assert.equal(ballPaths[0], lastPatch);
  screen.render(state, null, '', '', 0, null, true);
  assert.deepEqual(ballPaths, initial);
});
test('沿两个方向滚动得到不同的球面朝向，完整一圈复原且拼片不越出球体', () => {
  const ball = new BallSurface(), r = config.ballRadius;
  const signature = () => JSON.stringify(ball.visiblePatches().map(patch => patch.vertices.map(point =>
    [Math.round(point.x * 1e6), Math.round(point.y * 1e6), Math.round(point.z * 1e6)])));
  const initial = signature();
  ball.move(r * Math.PI / 2, 0, r, 0);
  const right = signature();
  assert.notEqual(right, initial);
  ball.move(r * Math.PI * 1.5, 0, r, 0);
  assert.equal(signature(), initial);
  ball.move(0, r * Math.PI / 2, r, 0);
  assert.notEqual(signature(), right);
  for (const patch of ball.visiblePatches()) {
    assert.ok(patch.vertices.every(p => p.z >= 0 && Math.hypot(p.x, p.y) <= 1 + 1e-8));
  }
});
test('物理适配层限制线速度时不改写皮球自旋', () => {
  const physics = Object.create(CocosPhysics.prototype); physics.config = config;
  const body = spin => ({ angularVelocity: spin, linearVelocity: { length: () => 0 } });
  const player = body(0); const ball = body(100);
  physics.bodies = new Map([['a1', player], ['ball', ball]]);
  physics.limitSpeeds(); assert.equal(ball.angularVelocity, 100);
  ball.angularVelocity = -100; physics.limitSpeeds();
  assert.equal(ball.angularVelocity, -100);
  assert.equal(player.angularVelocity, 0);
});
test('碰撞冲量只供表现层消费，读取后清零', () => {
  const physics = Object.create(CocosPhysics.prototype); physics.strongestImpact = 0;
  physics.recordImpact(null, null, { getImpulse: () => ({ normalImpulses: [0.12, -0.38], tangentImpulses: [] }) });
  physics.recordImpact(null, null, { getImpulse: () => ({ normalImpulses: [0.2], tangentImpulses: [] }) });
  assert.equal(physics.consumeStrongestImpact(), 0.38);
  assert.equal(physics.consumeStrongestImpact(), 0);
  physics.recordImpact(null, null, { getImpulse: () => null });
  assert.equal(physics.consumeStrongestImpact(), 0);
});
test('物理接触回调只采集皮球碰到的球员并在同一步去重', () => {
  const physics = Object.create(CocosPhysics.prototype);
  physics.bodies = new Map([['a1', {}], ['b1', {}], ['ball', {}]]);
  physics.ballPlayerContacts = new Set();
  const collider = name => ({ node: { name } });
  physics.recordBallPlayerContact(collider('ball'), collider('a1'));
  physics.recordBallPlayerContact(collider('a1'), collider('ball'));
  physics.recordBallPlayerContact(collider('ball'), collider('Boundary'));
  physics.recordBallPlayerContact(collider('a1'), collider('b1'));
  assert.deepEqual([...physics.ballPlayerContacts], ['a1']);
});
test('反馈跟踪器对进球、开球违例、瞄准超时和终局各只发出一次事件', () => {
  const initial = createStandardMatchState('feedback', config, 7, catalog);
  const tracker = new MatchFeedbackTracker(); tracker.reset(initial);
  const other = initial.activeOperatorId === 'blue' ? 'red' : 'blue';
  const goal = { ...initial, revision: initial.revision + 1, turnNumber: 2, activeOperatorId: other,
    score: { ...initial.score, [initial.activeOperatorId]: 1 } };
  let events = tracker.observe(goal, 'goal');
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [{ type: 'goal', scorer: initial.activeOperatorId,
    score: { blue: goal.score.blue, red: goal.score.red } }]);
  assert.equal(tracker.observe(goal, 'goal').length, 0);
  const timeout = { ...goal, revision: goal.revision + 1, turnNumber: 3,
    activeOperatorId: initial.activeOperatorId };
  events = tracker.observe(timeout, 'turn-timeout');
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [{ type: 'turn-timeout',
    expiredSide: other, activeSide: initial.activeOperatorId }]);
  assert.equal(tracker.observe(timeout, 'turn-timeout').length, 0);
  const violation = { ...timeout, revision: timeout.revision + 1, turnNumber: 4,
    activeOperatorId: other };
  events = tracker.observe(violation, 'kickoff-violation');
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [{ type: 'kickoff-violation',
    violatingSide: initial.activeOperatorId, activeSide: other }]);
  assert.equal(tracker.observe(violation, 'kickoff-violation').length, 0);
  const finished = { ...violation, revision: violation.revision + 1, phase: 'Finished',
    result: { winnerId: initial.activeOperatorId, reason: 'TimeExpired' } };
  events = tracker.observe(finished, 'finished');
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [{ type: 'finished', winner: initial.activeOperatorId,
    score: { blue: finished.score.blue, red: finished.score.red } }]);
  assert.equal(tracker.observe(finished, 'finished').length, 0);
});
test('时钟和覆盖反馈文案来自状态变化结果', () => {
  assert.equal(matchClock(180000), '3:00');
  assert.equal(matchClock(59001), '1:00');
  assert.equal(matchClock(-1), '0:00');
  assert.deepEqual(JSON.parse(JSON.stringify(overlayFor({ type: 'goal', scorer: 'red',
    score: { blue: 2, red: 3 } }))), { type: 'goal', scorer: 'red', title: '红方进球！', detail: '蓝 2  :  3 红' });
  assert.deepEqual(JSON.parse(JSON.stringify(overlayFor({ type: 'turn-timeout', expiredSide: 'blue',
    activeSide: 'red' }))), { type: 'turn-timeout', title: '蓝方瞄准超时', detail: '轮到红方行动' });
  assert.deepEqual(JSON.parse(JSON.stringify(overlayFor({ type: 'kickoff-violation', violatingSide: 'blue',
    activeSide: 'red' }))), { type: 'kickoff-violation', title: '开球违例',
    detail: '蓝方开球直接入门 · 换红方开球' });
});
test('最后五秒高亮，事件覆盖层和终局面板按状态互斥显示', () => {
  const { screen, state } = viewFixture();
  const warning = { ...state, clock: { ...state.clock, turnRemainingMs: 5000 } };
  screen.render(warning, null, '蓝方行动 · 仅剩 5 秒', '第 1 回合', 0,
    overlayFor({ type: 'kickoff-violation', violatingSide: 'blue', activeSide: 'red' }));
  assert.equal(screen.turnClock.color.r, 255);
  assert.equal(screen.turnClock.string, '回合 5 秒');
  assert.equal(screen.eventPanel.active, true);
  assert.equal(screen.eventTitle.string, '开球违例');
  assert.equal(screen.goalCelebration.active, false);
  const finished = { ...warning, phase: 'Finished', score: { blue: 2, red: 1 },
    result: { winnerId: 'blue', reason: 'TimeExpired' } };
  screen.render(finished, null, '比赛结束', '第 9 回合');
  assert.equal(screen.resultPanel.active, true);
  assert.equal(screen.eventPanel.active, false);
  assert.equal(screen.activeRestartButton.active, false);
  assert.equal(screen.turnClock.string, '');
  assert.equal(screen.resultTitle.string, '蓝方获胜');
  assert.match(screen.resultScore.string, /蓝 2 : 1 红/);
});
test('红方在本机底部，旋转提示只围绕当前可发射的球员', () => {
  const { screen, circles } = viewFixture();
  const initial = createStandardMatchState('red-view', config, 5, catalog);
  const state = { ...initial, activeOperatorId: 'red' };
  const player = state.players.find(p => p.ownerId === 'red');
  screen.flipped = true;
  const read = () => [...screen.turnRings].filter(([, node]) => node.active);
  screen.render(state, { playerId: player.instanceId, aim: { direction: { x: 0, y: -1 }, power: 0.5 } }, '', '');
  assert.equal(read().length, 5);
  const node = screen.turnRings.get(player.instanceId);
  assert.equal(node.position.y, -player.position.y * 80); assert.ok(node.position.y < 0);
  assert.equal(circles[0].y, node.position.y);
  assert.equal(screen.redScore.string, '0 红');
  screen.render({ ...state, skills: { ...state.skills, forcedPlayerId: player.instanceId } }, null,
    '', '', 0, null, false, 0, 0.15);
  assert.deepEqual(read().map(([id]) => id), [player.instanceId]); assert.ok(node.angle > 0);
  screen.render({ ...state, phase: 'Simulating' }, null, '', '');
  assert.deepEqual(read(), []);
  screen.render({ ...state, activeOperatorId: 'blue' }, null, '', '');
  assert.equal(read().length, 5);
  assert.ok(read().every(([id]) => state.players.find(p => p.instanceId === id).ownerId === 'blue'));
});
test('终场进球的中央庆祝完整播放，比分即时刷新，结算在淡出后显示', () => {
  const { screen } = viewFixture();
  const state = createStandardMatchState('goal-celebration', config, 7, catalog);
  const boot = new Boot();
  boot.screen = screen;
  boot.feedbackTracker.reset(state);
  boot.remoteState = { ...state, phase: 'Finished', score: { blue: 0, red: 1 },
    result: { winnerId: 'red', reason: 'TimeExpired' } };
  boot.remoteStatus = { reason: 'goal', droppedSeconds: 0 };
  boot.update(0);
  assert.equal(screen.goalCelebration.active, true);
  assert.equal(screen.goalTitle.string, '红方进球！');
  assert.equal(screen.goalScore.string, '蓝 0  :  1 红');
  assert.equal(screen.redScore.string, '1 红');
  assert.equal(screen.goalCard.opacity, 0);
  assert.ok(screen.goalCard.node.scale < 1);
  assert.equal(screen.resultPanel.active, false);
  assert.equal(screen.eventPanel.active, false);

  boot.update(0.55);
  assert.equal(screen.goalCard.opacity, 255);
  assert.equal(screen.goalCard.node.scale, 1);
  assert.ok(Math.abs(screen.goalConfetti.node.scale - 1) < 1e-9);
  boot.update(goalCelebrationSeconds - 0.55 - 0.21);
  assert.equal(screen.goalCelebration.active, true);
  assert.ok(screen.goalCard.opacity > 0 && screen.goalCard.opacity < 255);
  boot.update(0.22);
  assert.equal(screen.goalCelebration.active, false);
  assert.equal(screen.resultPanel.active, true);
  assert.equal(screen.resultTitle.string, '红方获胜');
});
test('立体瞄准线由投影、主体和高光组成，无箭头且总长方向正确', () => {
  const { screen, state, aimStrokes } = viewFixture();
  for (const power of [0.01, 0.5, 1]) for (const direction of [{ x: 0, y: 1 }, { x: -1, y: 0 }]) {
    screen.render(state, { playerId: 'a1', aim: { direction, power } }, '', '');
    assert.equal(aimStrokes.length, 3);
    assert.deepEqual(aimStrokes.map(stroke => stroke.lineWidth), [8, 5, 2]);
    assert.ok(aimStrokes.every(stroke => stroke.points.length % 2 === 0));
    const [shadow, body, highlight] = aimStrokes;
    assert.equal(shadow.color.r, 9); assert.equal(body.color.g, 231); assert.equal(highlight.color.r, 255);
    const start = body.points[0], end = body.points.at(-1);
    assert.equal(Math.hypot(end[0] - start[0], end[1] - start[1]), config.aimLength * 80);
    assert.equal(end[0] - start[0], direction.x * config.aimLength * 80);
    assert.equal(end[1] - start[1], direction.y * config.aimLength * 80);
    assert.ok(Math.abs(Math.hypot(body.points[1][0]-start[0], body.points[1][1]-start[1])
      - config.aimDashLength*80) < 1e-8);
    assert.ok(Math.abs(Math.hypot(body.points[2][0]-body.points[1][0],
      body.points[2][1]-body.points[1][1]) - config.aimDashGap*80) < 1e-8);
  }
});
test('红方视角也会显示单独高亮的边框反射线', () => {
  const { screen, state, aimStrokes } = viewFixture();
  const placed = { ...state, players: state.players.map((p, index) => index === 0 ? { ...p, position: { x: 2.6, y: 0 } } : p) };
  screen.flipped = true;
  screen.render(placed, { playerId: placed.players[0].instanceId, aim: { direction: { x: 1, y: 0 }, power: 0.7 } }, '', '');
  const reflected = aimStrokes[3];
  assert.ok(reflected.color.r === 255 && reflected.color.g === 208);
  assert.ok(Math.abs(reflected.points[0][0] + (config.fieldWidth / 2 - config.playerRadius) * 80) < 1e-8);
  assert.ok(reflected.points.at(-1)[0] > reflected.points[0][0]);
});
test('C 罗干扰时瞄准线按权威技能状态摆动', () => {
  const { screen, state, aimStrokes } = viewFixture();
  const wobbling = { ...state, skills: { ...state.skills, aimWobble: {
    sourcePlayerId: 'b1', targetOperatorId: 'a', amplitudeDegrees: 9,
    frequencyHz: 1.4, phaseRadians: Math.PI / 2,
  } } };
  screen.render(wobbling, { playerId: 'a1', aim: { direction: { x: 1, y: 0 }, power: 0.5 } }, '', '');
  const body = aimStrokes[1]; const start = body.points[0]; const end = body.points.at(-1);
  assert.ok(end[0] > start[0]);
  assert.ok(end[1] > start[1]);
  assert.ok(Math.abs(Math.hypot(end[0] - start[0], end[1] - start[1]) - config.aimLength * 80) < 1e-8);
});
test('浅橘黄力度圆同心、透明，随力度增大并封顶，取消后清除', () => {
  const { screen, state, circles, lines } = viewFixture();
  const radii = [];
  for (const power of [0, 0.5, 1, 2]) {
    screen.render(state, { playerId: 'a1', aim: { direction: { x: 0, y: 1 }, power } }, '', '');
    assert.equal(circles.length, 1); assert.equal(circles[0].x, 0); assert.equal(circles[0].y, -200);
    radii.push(circles[0].radius);
    assert.equal(screen.powerCircle.fillColor.r, 255);
    assert.equal(screen.powerCircle.fillColor.g, 205);
    assert.equal(screen.powerCircle.fillColor.b, 135);
    assert.equal(screen.powerCircle.fillColor.a, Math.round(config.powerCircleOpacity * 255));
  }
  assert.ok(radii[0] < radii[1] && radii[1] < radii[2]);
  assert.ok(Math.abs(radii[2] - config.powerCircleMaxRadius * 80) < 1e-9); assert.equal(radii[3], radii[2]);
  screen.render(state, { playerId: 'a1', aim: null }, '', '');
  assert.equal(circles[0].radius, config.playerRadius*80); assert.equal(lines.length, 0);
  screen.render(state, null, '', ''); assert.equal(circles.length, 0); assert.equal(lines.length, 0);
});
test('球员精度决定瞄准线长度，力量决定同一拖动力度下的力度盘上限', () => {
  const { screen, aimStrokes, circles } = viewFixture();
  screen.catalog = catalog;
  const state = createStandardMatchState('attribute-visuals', config, 9, catalog);
  const lowPower = state.players.find(player => player.templateId === 'van-dijk');
  const highPower = state.players.find(player => player.templateId === 'cristiano-ronaldo');
  const highPrecision = state.players.find(player => player.templateId === 'messi');
  const lowPrecision = state.players.find(player => player.templateId === 'mbappe');
  const radius = player => {
    screen.render(state, { playerId: player.instanceId,
      aim: { direction: { x: 0, y: 1 }, power: 0.75 } }, '', '');
    return circles[0].radius;
  };
  assert.ok(radius(highPower) > radius(lowPower));
  assert.ok(Math.abs(radius(highPower) / 80
    - (config.playerRadius + (playerGameplayValues(getPlayerTemplate(catalog, highPower.templateId), config)
      .powerCircleMaxRadius - config.playerRadius) * 0.75)) < 1e-12);
  const length = player => {
    screen.render(state, { playerId: player.instanceId,
      aim: { direction: { x: 1, y: 0 }, power: 0.5 } }, '', '');
    const points = aimStrokes[1].points;
    return Math.hypot(points.at(-1)[0] - points[0][0], points.at(-1)[1] - points[0][1]);
  };
  assert.ok(length(highPrecision) > length(lowPrecision));
  assert.ok(Math.abs(length(highPrecision) / 80
    - playerGameplayValues(getPlayerTemplate(catalog, highPrecision.templateId), config).aimLength) < 1e-12);
});
test('视图随场景销毁后不再重复 destroy', () => {
  const screen = Object.create(PrototypeView.prototype); let calls = 0;
  screen.root = { valid: true, destroying: false, destroy() { calls++; this.destroying = true; } };
  screen.dispose(); screen.dispose(); assert.equal(calls, 1);
  screen.root.valid = false; screen.dispose(); assert.equal(calls, 1);
});
test('圆形头像节点按实例缓存，无头像球员改用姓名徽章', () => {
  class TestNode {
    constructor(name) { this.name = name; this.children = []; this.components = []; this.layer = 1; this.destroyed = false; }
    addChild(node) { this.children.push(node); }
    addComponent(ComponentType) { const item = new ComponentType(); item.node = this; this.components.push(item); return item; }
    getComponent(ComponentType) { return this.components.find(item => item instanceof ComponentType); }
    setPosition(x, y) { this.position = { x, y }; }
    destroy() { this.destroyed = true; }
  }
  cc.Node = TestNode;
  cc.UITransform = class { setContentSize(width, height) { this.size = { width, height }; } };
  cc.Mask = class { static Type = { GRAPHICS_ELLIPSE: 1 }; };
  cc.Sprite = class { static SizeMode = { CUSTOM: 2 }; };
  cc.Graphics = class { circle() {} fill() {} stroke() {} roundRect() {} };
  cc.Label = class { static HorizontalAlign = { CENTER: 1 }; static VerticalAlign = { CENTER: 1 }; static Overflow = { SHRINK: 1 }; };
  const screen = Object.create(PrototypeView.prototype);
  screen.config = config; screen.catalog = catalog;
  screen.portraitFrames = new Map(catalog.players.filter(player => player.portraitPath)
    .map(player => [player.id, { id: player.id }]));
  screen.portraitNodes = new Map(); screen.portraitLayer = new TestNode('Portraits');
  const state = createStandardMatchState('portraits', config, 9, catalog);
  screen.setPlayers(state);
  assert.equal(screen.portraitNodes.size, 10);
  assert.equal(screen.portraitLayer.children.length, 10);
  const first = screen.portraitNodes.get('blue-1').node;
  screen.setPlayers(state);
  assert.equal(screen.portraitLayer.children.length, 10);
  const changed = { ...state, players: state.players.map((player, index) =>
    index === 0 ? { ...player, templateId: 'neymar' } : player) };
  // 临时缺图时仍应有姓名占位；正式目录中的内马尔已有头像。
  screen.portraitFrames.delete('neymar');
  screen.setPlayers(changed);
  assert.equal(first.destroyed, true);
  assert.equal(screen.portraitNodes.get('blue-1').templateId, 'neymar');
  const fallback = screen.portraitNodes.get('blue-1').node;
  assert.ok(fallback.children.some(child => child.components.some(component => component.string === '内马尔')));
  assert.equal(screen.portraitLayer.children.length, 11);

  const lineup = Object.create(LineupView.prototype); lineup.catalog = catalog; lineup.portraits = screen.portraitFrames;
  const lineupCard = lineup.playerCard(new TestNode('Lineup'), 'neymar', true);
  assert.ok(lineupCard.children.some(child => child.name === 'Avatar'
    && child.children.some(text => text.components.some(component => component.string === '内马尔'))));
  const warehouse = Object.create(PlayerInfoView.prototype);
  warehouse.catalog = catalog; warehouse.portraits = screen.portraitFrames;
  const warehouseAvatar = warehouse.avatar(new TestNode('Warehouse'), 'neymar', 84, 0, 0);
  assert.ok(warehouseAvatar.children.some(text => text.components.some(component => component.string === '内马尔')));
});
test('实际统一视图构造仅创建一个滚动页，首发与候补分开且详情复用原视觉', () => {
  class UiNode {
    constructor(name) { this.name = name; this.children = []; this.components = []; this.layer = 1;
      this.position = { x: 0, y: 0 }; this.valid = true; this.active = true; this.destroying = false; }
    addChild(node) { this.children.push(node); node.parent = this; }
    addComponent(Type) { const component = new Type(); component.node = this; this.components.push(component); return component; }
    getComponent(Type) { return this.components.find(component => component instanceof Type); }
    setPosition(x, y) { this.position = { x, y }; }
    setScale(x, y, z) { this.scale = { x, y, z }; }
    setSiblingIndex(index) {
      if (!this.parent) return;
      const siblings = this.parent.children; siblings.splice(siblings.indexOf(this), 1); siblings.splice(index, 0, this);
    }
    destroy() { this.destroying = true; }
  }
  cc.Node = UiNode;
  cc.UITransform = class { setContentSize(width, height) { this.size = { width, height }; }
    get width() { return this.size.width; }
    get height() { return this.size.height; }
    convertToNodeSpaceAR(point) { return point; } };
  cc.Mask = class { static Type = { GRAPHICS_RECT: 1, GRAPHICS_ELLIPSE: 2 }; };
  cc.Sprite = class { static SizeMode = { CUSTOM: 1 }; };
  cc.Label = class { static HorizontalAlign = { CENTER: 1 }; static VerticalAlign = { CENTER: 1 }; static Overflow = { SHRINK: 1 }; };
  cc.Graphics = class { clear() {} circle() {} rect() {} roundRect() {} fill() {}
    stroke() { (this.strokes ??= []).push({ color: this.strokeColor, end: this.end }); }
    moveTo() {} lineTo(x, y) { this.end = { x, y }; } };
  const parent = new UiNode('Canvas'); parent.addComponent(cc.UITransform).setContentSize(720, 1280);
  const camera = { screenToWorld: point => point };
  const editor = new LineupEditor(catalog, config);
  const conditions = { seed: 11, randomState: 12,
    values: Object.fromEntries(catalog.players.map(player => [player.id, 'up'])) };
  const view = new LineupView(parent, camera, catalog, new Map(), edit => {
    if (editor.execute(edit)) view.setDraft(editor.getSnapshot());
  }, conditions);
  view.setDraft(editor.getSnapshot());
  assert.equal(parent.children.length, 1);
  const viewport = view.root.children.find(node => node.name === 'LineupViewport');
  assert.deepEqual(viewport.getComponent(cc.UITransform).size, { width: 692, height: 1000 });
  assert.ok(viewport.getComponent(cc.Mask));
  assert.equal(view.confirmLabel.node.parent, view.confirmButton);
  assert.deepEqual(view.confirmLabel.node.position, { x: 0, y: 0 });
  assert.equal(view.confirmButton.position.x, 0);
  const frame = view.content.children.find(node => node.name === 'PitchFrame');
  for (const labelNode of frame.children.filter(child => child.getComponent(cc.Label))) {
    const { height } = labelNode.getComponent(cc.UITransform);
    assert.ok(Math.abs(labelNode.position.y) - height / 2 > 270);
    assert.ok(Math.abs(labelNode.position.y) + height / 2 <= frame.getComponent(cc.UITransform).height / 2);
  }
  const zidane = view.benchCards.find(node => node.name === 'Card-zidane');
  const avatar = zidane.children.find(node => node.name === 'Avatar');
  const avatarText = avatar.children.find(child => child.getComponent(cc.Label));
  assert.equal(avatarText.getComponent(cc.Label).string, '齐祖');
  assert.ok(zidane.children.some(child => child.getComponent(cc.Label)?.string === '齐祖（齐达内）'));
  assert.equal(avatarText.getComponent(cc.Label).overflow, cc.Label.Overflow.SHRINK);
  assert.equal(avatarText.getComponent(cc.Label).enableWrapText, true);
  assert.ok(avatarText.getComponent(cc.UITransform).width < avatar.getComponent(cc.UITransform).width);
  view.resize(720, 1600);
  assert.deepEqual(viewport.getComponent(cc.UITransform).size, { width: 692, height: 1320 });
  const maxScroll = view.maxScroll();
  view.touchStart(10, { x: -240, y: -220 }); view.touchEnd(10, { x: -240, y: -220 });
  assert.equal(view.info.isOpen, true);
  assert.equal(view.info.infoPanel.getComponent(cc.UITransform).height, 1600);
  view.info.close();
  const confirmY = view.confirmButton.position.y + view.footer.position.y;
  view.touchStart(11, { x: 234, y: confirmY }); view.touchEnd(11, { x: 236, y: confirmY });
  assert.equal(view.snapshot.side, 'blue');
  view.touchStart(11, { x: 0, y: confirmY }); view.touchEnd(11, { x: 0, y: confirmY });
  assert.equal(view.snapshot.side, 'red');
  assert.equal(view.confirmButton.position.x, 77);
  view.touchStart(12, { x: -255, y: confirmY }); view.touchEnd(12, { x: -255, y: confirmY });
  assert.equal(view.snapshot.side, 'blue');
  view.resize(720, 1280);
  assert.equal(view.maxScroll() - maxScroll, 320);
  assert.equal(view.slotCards.length, 5); assert.equal(view.benchCards.length, catalog.players.length - 5);
  const firstCard = view.benchCards[0];
  view.resize(960, 1280);
  assert.equal(view.benchColumns, 5);
  assert.equal(view.benchCards[0], firstCard);
  assert.equal(view.benchCards[4].position.y, firstCard.position.y);
  assert.ok(view.benchCards[5].position.y < firstCard.position.y);
  view.resize(1152, 1280);
  assert.equal(view.benchColumns, 6);
  assert.equal(view.benchCards[5].position.y, firstCard.position.y);
  view.resize(680, 1120);
  assert.equal(view.benchColumns, 4);
  const scale = view.content.scale.x;
  const benchPoint = { x: firstCard.position.x * scale, y: view.contentOriginY + firstCard.position.y * scale };
  assert.ok(benchPoint.y - 73 * scale > -450);
  const slot = view.slotPoints[0];
  assert.equal(view.hitSlot({ x: slot.x * scale, y: view.contentOriginY + slot.y * scale }), 0);
  view.touchStart(15, benchPoint); view.touchEnd(15, benchPoint);
  assert.equal(view.info.isOpen, true);
  const detailScale = view.info.infoLayout.scale.x;
  assert.ok(detailScale < 1);
  const detailClose = { x: 296 * detailScale, y: 535 * detailScale };
  view.touchStart(16, detailClose); view.touchEnd(16, detailClose);
  assert.equal(view.info.isOpen, false);
  view.resize(720, 1280);
  const labels = node => node.components.filter(item => typeof item.string === 'string')
    .map(item => item.string).concat(node.children.flatMap(labels));
  const pageText = labels(view.root);
  assert.ok(view.benchCards[0].children.some(node => node.name === 'ConditionBadge'));
  assert.ok(!pageText.includes('上场') && !pageText.includes('返回仓库'));
  assert.deepEqual(view.benchCards[0].getComponent(cc.UITransform).size, { width: 150, height: 146 });
  const rarityRgb = load('assets/scripts/core/PlayerCatalog.ts').playerRarityPresentation(
    getPlayerTemplate(catalog, view.snapshot.bench[0]).rarity).rgb;
  const border = view.benchCards[0].getComponent(cc.Graphics).strokeColor;
  assert.deepEqual([border.r, border.g, border.b], Array.from(rarityRgb));
  view.touchStart(1, { x: -240, y: -380 }); view.touchEnd(1, { x: -240, y: -380 });
  assert.equal(view.info.isOpen, true); assert.ok(labels(view.root).includes('球员信息'));
  assert.ok(labels(view.root).includes('能力属性')); assert.ok(labels(view.root).includes('返回阵容'));
  const nodes = node => [node, ...node.children.flatMap(nodes)];
  const infoNodes = nodes(view.info.infoPanel);
  const quip = infoNodes.find(node => node.components.some(item => item.string?.startsWith('“')));
  assert.equal(quip.getComponent(cc.Label).overflow, cc.Label.Overflow.SHRINK);
  assert.deepEqual(quip.getComponent(cc.UITransform).size, { width: 370, height: 76 });
  const description = infoNodes.find(node => node.getComponent(cc.Label)?.enableWrapText
    && node.getComponent(cc.UITransform).size.width === 420);
  assert.deepEqual(description.getComponent(cc.UITransform).size, { width: 420, height: 82 });
  assert.equal(description.getComponent(cc.Label).overflow, cc.Label.Overflow.SHRINK);
  assert.ok(!labels(view.info.infoPanel).includes('已启用'));
  view.touchStart(2, { x: 296, y: 535 }); view.touchEnd(2, { x: 296, y: 535 });
  assert.equal(view.info.isOpen, false);
  view.info.show('toni-kroos', 'up');
  const conditionNodes = nodes(view.info.infoPanel);
  const precisionTile = conditionNodes.find(node => node.name === 'Stat-精准');
  assert.ok(labels(precisionTile).includes('118'));
  const deltaLabel = nodes(precisionTile).flatMap(node => node.components).find(item => item.string === '（+20）');
  assert.ok(deltaLabel); assert.ok(deltaLabel.color.g > deltaLabel.color.r);
  assert.equal(precisionTile.children.filter(node => node.name.startsWith('Crystal-')).length, 5);
  const endpoint = precisionTile.children.find(node => node.name === 'Crystal-4').getComponent(cc.Graphics).strokes[0].color;
  assert.ok(endpoint.r > endpoint.g);
  assert.ok(labels(view.info.infoPanel).includes('状态上扬'));
  assert.ok(conditionNodes.some(node => node.name === 'ConditionBadge'));
  assert.ok(labels(view.info.infoPanel).includes('心理'));
  view.info.show('toni-kroos', 'down');
  assert.ok(labels(view.info.infoPanel).includes('状态低迷'));
  assert.ok(labels(view.info.infoPanel).includes('（-20）'));
  view.info.show('toni-kroos', 'normal');
  assert.ok(!nodes(view.info.infoPanel).some(node => node.name === 'ConditionBadge'));
  const samples = new UiNode('AttributeSamples');
  for (const [value, reached, lineEnd] of [[0, 0, 144], [60, 3, 80], [75, 3, 104], [80, 4, 112], [100, 5, 144], [118, 5, 144]]) {
    view.info.stat(samples, 'sample', value, 0, 0, 'power');
    const tile = samples.children.at(-1);
    const crystals = tile.children.filter(node => node.name.startsWith('Crystal-'));
    assert.equal(crystals.length, 5);
    assert.deepEqual(crystals[0].getComponent(cc.UITransform).size, { width: 18, height: 18 });
    assert.deepEqual(crystals.map(node => node.position.x), [-41, -9, 23, 55, 87]);
    crystals.forEach((node, index) => {
      const color = node.getComponent(cc.Graphics).strokes[0].color;
      assert.equal(color.r === Math.round(204 * .72) && color.g === Math.round(211 * .72), index >= reached);
    });
    const track = tile.children.find(node => node.name === 'CrystalTrack').getComponent(cc.Graphics);
    assert.equal(track.lineWidth, 4.5);
    const strokes = track.strokes;
    assert.equal(strokes.at(-1).end.x, lineEnd);
    if (value === 0) assert.equal(strokes.length, 1);
    else if (value >= 60) assert.notDeepEqual(strokes[1].color, strokes.at(-1).color);
  }
  view.dispose(); view.dispose(); assert.equal(view.root.destroying, true);
});

test('四角弹簧碰撞体使用满弹性、零摩擦且保持静态', () => {
  class PhysicsNode {
    constructor(name) { this.name = name; this.children = []; this.components = []; this.active = true; }
    addChild(node) { this.children.push(node); }
    addComponent(Type) { const component = new Type(); component.node = this; this.components.push(component); return component; }
    setPosition(x, y) { this.position = { x, y }; }
  }
  cc.Node = PhysicsNode;
  cc.RigidBody2D = class {};
  cc.CircleCollider2D = class {};
  cc.ERigidBody2DType = { Static: 'static' };
  cc.PHYSICS_2D_PTM_RATIO = 32;
  const physics = Object.create(CocosPhysics.prototype);
  physics.root = new PhysicsNode('root'); physics.config = config;
  physics.cornerBumper(config.fieldWidth / 2, config.fieldHeight / 2, config.cornerBumperRadius);
  const node = physics.root.children[0];
  const body = node.components.find(item => item instanceof cc.RigidBody2D);
  const collider = node.components.find(item => item instanceof cc.CircleCollider2D);
  assert.equal(node.name, 'CornerSpring'); assert.equal(body.type, 'static'); assert.equal(body.group, 1);
  assert.equal(collider.radius, config.cornerBumperRadius * 32);
  assert.equal(collider.restitution, 1); assert.equal(collider.friction, 0);
});
test('物理发射读取当前球员专属冲量', () => {
  const physics = Object.create(CocosPhysics.prototype);
  physics.config = config;
  physics.impulses = new Map([['blue-1', playerGameplayValues(getPlayerTemplate(catalog, 'messi'), config).maxImpulse],
    ['blue-2', playerGameplayValues(getPlayerTemplate(catalog, 'cristiano-ronaldo'), config).maxImpulse]]);
  const calls = [];
  physics.bodies = new Map([...physics.impulses.keys()].map(id => [id, {
    applyLinearImpulseToCenter(vector) { calls.push({ id, x: vector.x, y: vector.y }); },
    linearVelocity: { length: () => 0 },
  }]));
  cc.Vec2 = class { constructor(x, y) { this.x = x; this.y = y; } };
  physics.launch({ playerId: 'blue-1', power: 1, direction: { x: 1, y: 0 } });
  physics.launch({ playerId: 'blue-2', power: 1, direction: { x: 1, y: 0 } });
  physics.launch({ playerId: 'blue-1', power: 1, direction: { x: 1, y: 0 } }, 1.15);
  assert.ok(calls[1].x > calls[0].x);
  assert.ok(Math.abs(calls[2].x - calls[0].x * 1.15) < 1e-12);
  assert.equal(calls[0].y, 0);
});
