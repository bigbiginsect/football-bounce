import { Color, Graphics, Label, Node, UITransform, isValid } from 'cc';
import type { LanSide, RoomStatus } from '../core/LanProtocol';
import type { RemoteRoomSummary } from '../core/RemoteProtocol';
import type { NearbyRoom } from '../adapters/network/LanDiscovery';

interface MenuRow {
    readonly rect: UITransform;
    readonly width: number;
    readonly y: number;
    readonly resizeWidth?: (width: number) => void;
}
interface MenuButton extends MenuRow {
    readonly caption: Label;
    visible: boolean;
}
const roomsPerPage = 4;
const remoteRoomStatusText: Record<RemoteRoomSummary['status'], string> = {
    Waiting: '加入', Selecting: '满员 · 选人中', Playing: '比赛中', Finished: '已结束',
};

/** 菜单只发出意图，不直接写比赛状态。 */
export class LanMenuView {
    readonly root: Node;
    private status?: Label;
    private readonly rows: MenuRow[] = [];
    private readonly buttons: MenuButton[] = [];
    private cancelButton?: MenuButton;
    private remoteRooms: readonly RemoteRoomSummary[] = [];
    private remotePage = 0;
    private remoteListLabel?: Label;
    private remoteRoomButtons: MenuButton[] = [];
    private remoteNextPage?: MenuButton;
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
    showRemote(configured: boolean, actions: { create(): void; join(code: string): void; refresh(): void; back(): void }): void {
        this.label(this.root, '远程房间', 515, 42);
        if (configured) {
            this.button('创建房间', 405, actions.create);
            this.remoteListLabel = this.label(this.root, '正在查找房间…', 320, 22, 610, 60, true);
            for (let index = 0; index < roomsPerPage; index++) {
                const roomAtRow = () => this.remoteRooms[this.remotePage * roomsPerPage + index];
                let touchedCode: string | undefined;
                const button = this.button('', 240 - index * 96, () => {
                    const room = roomAtRow();
                    if (room?.status === 'Waiting' && room.code === touchedCode) actions.join(room.code);
                    touchedCode = undefined;
                });
                button.rect.node.on(Node.EventType.TOUCH_START, () => { touchedCode = roomAtRow()?.code; });
                this.remoteRoomButtons.push(button);
            }
            this.remoteNextPage = this.button('下一页', -150, () => {
                this.remotePage = (this.remotePage + 1) % Math.ceil(this.remoteRooms.length / roomsPerPage);
                this.setRemoteRooms(this.remoteRooms);
            });
            this.button('刷新房间', -252, actions.refresh);
            this.setRemoteRooms([], '正在查找房间…');
        } else {
            this.label(this.root, '此安装包尚未配置远程服务器', 305, 24);
        }
        this.button('返回', -355, actions.back);
        this.status = this.label(this.root, '', -505, 22, 610, 120, true);
        this.status.color = new Color(255, 211, 135);
        this.resize();
    }
    setRemoteRooms(rooms: readonly RemoteRoomSummary[], message = ''): void {
        this.remoteRooms = rooms;
        const pages = Math.max(1, Math.ceil(rooms.length / roomsPerPage));
        this.remotePage = Math.min(this.remotePage, pages - 1);
        const pageText = pages > 1 ? ` · 第 ${this.remotePage + 1}/${pages} 页` : '';
        if (this.remoteListLabel) this.remoteListLabel.string = message || (rooms.length
            ? `共 ${rooms.length} 间房${pageText}` : '暂无房间，可以创建一间');
        this.remoteRoomButtons.forEach((button, index) => {
            const room = rooms[this.remotePage * roomsPerPage + index];
            this.setButtonVisible(button, Boolean(room));
            if (!room) return;
            button.caption.string = `房间 ${room.code}　·　${remoteRoomStatusText[room.status]}`;
            button.caption.color = room.status === 'Waiting' ? new Color(224, 240, 242) : new Color(155, 181, 184);
        });
        if (this.remoteNextPage) {
            this.remoteNextPage.caption.string = this.remotePage + 1 < pages ? '下一页' : '回到第一页';
            this.setButtonVisible(this.remoteNextPage, pages > 1);
        }
    }
    private setButtonVisible(button: MenuButton, visible: boolean): void {
        button.visible = visible;
        button.rect.node.active = visible && !this.cancelButton;
    }
    resize(): void {
        const { width, height } = this.root.parent!.getComponent(UITransform)!;
        this.root.getComponent(UITransform)!.setContentSize(width, height);
        // 固定文字行和按钮高度，优先调节空隙。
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
    showRoom(room: RoomStatus, side: LanSide, choose: () => void, leave: () => void, nearbyCode?: string): void {
        for (const child of [...this.root.children]) child.destroy();
        this.rows.length = 0; this.buttons.length = 0; this.cancelButton = undefined;
        this.status = undefined;
        const remote = room.kind === 'Remote';
        this.label(this.root, remote ? `远程房间 · 你是${side === 'blue' ? '蓝' : '红'}队`
            : side === 'blue' ? '附近房间 · 你是蓝队房主' : '附近房间 · 你是红队客人', 455, 32);
        this.label(this.root, remote ? `房间 ${room.code}`
            : side === 'blue' ? `房间 ${nearbyCode ?? ''} · 请和朋友连接同一个 Wi-Fi 或热点` : '已连接房主', 365, 27);
        this.label(this.root, remote ? (room.connected ? '双方准备完成后开始比赛' : '让朋友打开「远程联机」，点击这个房间加入') : side === 'blue'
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
        for (const button of this.buttons) button.rect.node.active = button.visible;
        this.setMessage(message);
    }
    setMessage(message: string): void { if (this.status) this.status.string = message; }
    dispose(): void {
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
    private button(text: string, y: number, action: () => void, track = true): MenuButton {
        const width = 600; const height = 84;
        const node = this.node(this.root, text, width, height, y);
        const g = node.addComponent(Graphics); g.fillColor = new Color(35, 119, 112);
        this.drawBox(g, width, height, 16);
        const caption = this.label(node, text, 0, 28, width - 48);
        const captionRect = caption.node.getComponent(UITransform)!;
        node.on(Node.EventType.TOUCH_END, action);
        const row = { rect: node.getComponent(UITransform)!, width, y, caption, visible: true, resizeWidth: (nextWidth: number) => {
            this.drawBox(g, nextWidth, height, 16);
            captionRect.setContentSize(nextWidth - 48, captionRect.height);
        } };
        if (track) { this.rows.push(row); this.buttons.push(row); }
        return row;
    }
    private drawBox(g: Graphics, width: number, height: number, radius: number): void {
        g.clear(); g.roundRect(-width / 2, -height / 2, width, height, radius); g.fill();
    }
}
