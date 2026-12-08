import { Color, EditBox, Graphics, Label, Node, UITransform, isValid } from 'cc';
import type { LanSide, RoomStatus } from '../core/LanProtocol';
import type { NearbyRoom } from '../adapters/network/LanDiscovery';

interface MenuRow {
    readonly rect: UITransform;
    readonly width: number;
    readonly y: number;
    readonly resizeWidth?: (width: number) => void;
}

/** 菜单只发出意图，不直接写比赛状态。 */
export class LanMenuView {
    readonly root: Node;
    private status?: Label;
    private accessKey?: EditBox;
    private readonly rows: MenuRow[] = [];
    private readonly buttons: MenuRow[] = [];
    private cancelButton?: MenuRow;
    constructor(parent: Node, actions?: { local(): void; host(): void; nearby(): void; remote?(): void }, message = '') {
        this.root = this.node(parent, 'ModeMenu', 720, 1280, 0);
        if (!actions) return;
        this.label(this.root, '足球弹弹乐', 460, 48);
        this.label(this.root, '和朋友，来一场比赛', 395, 23);
        this.button('同机双人', 235, actions.local);
        this.button('附近联机 · 创建房间', 100, actions.host);
        this.button('附近联机 · 查找房间', -30, actions.nearby);
        this.label(this.root, '先连接房主热点，或连接同一个 Wi-Fi', -110, 22);
        if (actions.remote) this.button('远程联机 · 连接电脑服务', -245, actions.remote);
        this.status = this.label(this.root, message, -430, 22, 610, 150, true);
        this.status.color = new Color(255, 211, 135);
        this.resize();
    }
    showNearby(rooms: readonly NearbyRoom[], message: string,
        actions: { join(address: string): void; refresh(): void; back(): void }): void {
        this.label(this.root, '附近房间', 495, 42);
        this.label(this.root, '连接同一个热点或 Wi-Fi 后，点房间加入', 415, 23);
        rooms.forEach((room, index) => this.button(`加入房间 ${room.code}`, 305 - index * 102,
            () => actions.join(room.address)));
        this.status = this.label(this.root, message, -130, 22, 610, 110, true);
        this.status.color = new Color(255, 211, 135);
        this.button('重新查找', -275, actions.refresh);
        this.button('返回', -385, actions.back);
        this.resize();
    }
    showRemote(actions: { create(address: string, key: string): void; join(address: string, key: string, code: string): void; back(): void }): void {
        this.label(this.root, '远程联机', 540, 42);
        this.label(this.root, '两台手机可使用各自的网络', 475, 23);
        this.label(this.root, '服务器地址', 405, 22);
        const address = this.edit('ServerAddress', 340, 'wss://服务器域名/football', 300);
        this.label(this.root, '连接口令 · 由电脑服务提供', 245, 22);
        const key = this.edit('AccessKey', 180, '输入电脑显示的连接口令', 128, EditBox.InputFlag.PASSWORD);
        this.accessKey = key;
        this.label(this.root, '房间码 · 加入时填写', 85, 22);
        const code = this.edit('RoomCode', 20, '6位房间码', 6);
        this.button('创建远程房间', -110, () => actions.create(address.string, key.string));
        this.button('加入远程房间', -225, () => actions.join(address.string, key.string, code.string));
        this.button('返回', -345, actions.back);
        this.label(this.root, '先启动电脑服务 · 创建后把房间码告诉同学', -430, 20);
        this.status = this.label(this.root, '', -535, 22, 610, 150, true);
        this.status.color = new Color(255, 211, 135);
        this.resize();
    }
    resize(): void {
        const { width, height } = this.root.parent!.getComponent(UITransform)!;
        this.root.getComponent(UITransform)!.setContentSize(width, height);
        // 固定文字行和按钮高度，优先调节空隙，避免短屏上压小输入框。
        const rowsHeight = this.rows.reduce((sum, row) => sum + row.rect.height, 0);
        const gapScale = Math.min(1.35, (height - rowsHeight) / (1280 - rowsHeight));
        const widthDelta = Math.min(width, 860) - 720;
        let top = (rowsHeight + gapScale * (1280 - rowsHeight)) / 2;
        let previousBottom = 640;
        for (const row of this.rows) {
            const halfHeight = row.rect.height / 2;
            top -= gapScale * (previousBottom - row.y - halfHeight);
            this.placeRow(row, top - halfHeight, widthDelta);
            top -= row.rect.height;
            previousBottom = row.y - halfHeight;
        }
        if (this.cancelButton) {
            const lastButton = this.buttons[this.buttons.length - 1];
            this.placeRow(this.cancelButton, lastButton?.rect.node.position.y ?? 0, widthDelta);
        }
    }
    private placeRow(row: MenuRow, y: number, widthDelta: number): void {
        row.rect.node.setPosition(0, y);
        const width = row.width + widthDelta;
        if (row.rect.width !== width) {
            row.rect.setContentSize(width, row.rect.height);
            row.resizeWidth?.(width);
        }
    }
    private edit(name: string, y: number, placeholderText: string, maxLength: number, inputFlag = EditBox.InputFlag.DEFAULT): EditBox {
        const width = 600; const height = 76; const editorWidth = width - 36;
        const field = this.node(this.root, name, width, height, y);
        // EditBox 的 Sprite 与底色使用独立节点。编辑区略窄，给文字两侧留出内边距。
        const background = this.node(field, 'Background', width, height, 0);
        const input = this.node(field, 'Input', editorWidth, height, 0);
        // EditBox 首次启用时根据输入模式创建输入控件，先配置单行和口令属性。
        input.active = false;
        const value = this.node(input, 'Value', editorWidth, height, 0).addComponent(Label);
        value.color = new Color(20, 40, 50); value.fontSize = 26;
        const placeholder = this.node(input, 'Placeholder', editorWidth, height, 0).addComponent(Label);
        placeholder.string = placeholderText; placeholder.fontSize = 22; placeholder.color = new Color(110, 130, 140);
        const edit = input.addComponent(EditBox);
        edit.textLabel = value; edit.placeholderLabel = placeholder;
        edit.maxLength = maxLength; edit.inputMode = EditBox.InputMode.SINGLE_LINE; edit.inputFlag = inputFlag;
        for (const label of [value, placeholder]) {
            // 绑定文字时 Cocos 的默认多行模式会将其顶对齐，切为单行后再设置基线。
            label.node.getComponent(UITransform)!.setAnchorPoint(0, 1);
            label.horizontalAlign = Label.HorizontalAlign.LEFT;
            label.verticalAlign = Label.VerticalAlign.CENTER;
            label.lineHeight = label.fontSize + 4;
            label.overflow = Label.Overflow.CLAMP;
        }
        input.active = true;
        field.on(Node.EventType.TOUCH_END, () => edit.focus());
        const g = background.addComponent(Graphics); g.fillColor = new Color(230, 240, 242);
        this.drawBox(g, width, height, 12);
        this.rows.push({ rect: field.getComponent(UITransform)!, width, y, resizeWidth: nextWidth => {
            background.getComponent(UITransform)!.setContentSize(nextWidth, height);
            input.getComponent(UITransform)!.setContentSize(nextWidth - 36, height);
            this.drawBox(g, nextWidth, height, 12);
        } });
        return edit;
    }
    showRoom(room: RoomStatus, side: LanSide, choose: () => void, leave: () => void, nearbyCode?: string): void {
        for (const child of [...this.root.children]) child.destroy();
        this.rows.length = 0; this.buttons.length = 0; this.cancelButton = undefined;
        this.status = undefined;
        const remote = room.kind === 'Remote';
        this.label(this.root, remote ? `远程房间 · 你是${side === 'blue' ? '蓝' : '红'}队`
            : side === 'blue' ? '附近房间 · 你是蓝队房主' : '附近房间 · 你是红队客人', 455, 32);
        this.label(this.root, remote ? `房间码：${room.code}`
            : side === 'blue' ? `房间 ${nearbyCode ?? ''} · 请和朋友连接同一个 Wi-Fi 或热点` : '已连接房主', 365, 27);
        this.label(this.root, remote ? '同学连接同一服务器，输入此房间码加入\n双方准备完成后开始比赛' : side === 'blue'
            ? '让朋友打开「附近联机 · 查找房间」\n找到这个房间后点一下即可加入'
            : '各自选择首发和阵型\n双方准备完成后开始比赛', 270, 22, 620, 100, true);
        const ready = side === 'blue' ? room.blueReady : room.redReady;
        this.button(ready ? '已准备 · 等待对方' : '选择我的阵容', 60, () => { if (!ready) choose(); });
        const status = this.label(this.root, '', -105, 27, 620, 160, true);
        status.string = `${room.connected ? '双方已连接' : '等待同学加入…'}\n蓝队 ${room.blueReady ? '已准备' : '未准备'}　·　红队 ${room.redReady ? '已准备' : '未准备'}`;
        this.button('退出房间', -280, leave);
        this.resize();
    }
    setBusy(message: string, cancel: () => void): void {
        this.setMessage(message);
        for (const button of this.buttons) button.rect.node.active = false;
        this.cancelButton = this.button('取消', 0, cancel, false);
        this.resize();
    }
    restore(message: string): void {
        if (this.cancelButton) {
            this.cancelButton.rect.node.active = false;
            this.cancelButton.rect.node.destroy();
            this.cancelButton = undefined;
        }
        for (const button of this.buttons) button.rect.node.active = true;
        this.setMessage(message);
    }
    setMessage(message: string): void { if (this.status) this.status.string = message; }
    clearAccessKey(): void { if (this.accessKey && isValid(this.accessKey, true)) this.accessKey.string = ''; }
    dispose(): void {
        this.clearAccessKey();
        this.accessKey = undefined;
        if (isValid(this.root, true)) this.root.destroy();
    }
    private node(parent: Node, name: string, width: number, height: number, y: number): Node {
        const node = new Node(name); node.layer = parent.layer; parent.addChild(node);
        node.addComponent(UITransform).setContentSize(width, height); node.setPosition(0, y); return node;
    }
    private label(parent: Node, text: string, y: number, size: number, width = 660, height = size + 14, wrap = false): Label {
        const label = this.node(parent, 'Text', width, height, y).addComponent(Label);
        label.fontSize = size; label.lineHeight = size + 8;
        label.horizontalAlign = Label.HorizontalAlign.CENTER; label.verticalAlign = Label.VerticalAlign.CENTER;
        label.overflow = Label.Overflow.SHRINK; label.enableWrapText = wrap;
        label.color = new Color(224, 240, 242); label.string = text;
        if (parent === this.root) this.rows.push({ rect: label.node.getComponent(UITransform)!, width, y });
        return label;
    }
    private button(text: string, y: number, action: () => void, track = true): MenuRow {
        const width = 600; const height = 84;
        const node = this.node(this.root, text, width, height, y);
        const g = node.addComponent(Graphics); g.fillColor = new Color(35, 119, 112);
        this.drawBox(g, width, height, 16);
        const caption = this.label(node, text, 0, 28, width - 48).node.getComponent(UITransform)!;
        node.on(Node.EventType.TOUCH_END, action);
        const row = { rect: node.getComponent(UITransform)!, width, y, resizeWidth: (nextWidth: number) => {
            this.drawBox(g, nextWidth, height, 16);
            caption.setContentSize(nextWidth - 48, caption.height);
        } };
        if (track) { this.rows.push(row); this.buttons.push(row); }
        return row;
    }
    private drawBox(g: Graphics, width: number, height: number, radius: number): void {
        g.clear(); g.roundRect(-width / 2, -height / 2, width, height, radius); g.fill();
    }
}
