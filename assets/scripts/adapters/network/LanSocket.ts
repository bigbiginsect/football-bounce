import type { LanPeer } from '../../application/LanTransport';
import { decodeLan, lanSettings } from '../../core/LanProtocol';
import { parseRemoteRoomList, remoteSettings, type RemoteHello, type RemoteRoomSummary } from '../../core/RemoteProtocol';

// 此公网 WSS 入口随 APK 分发，电脑上的转发凭据单独保管。
export const remoteServerEndpoint: string = 'wss://deed-coasting-overstuff.ngrok-free.dev/football';

interface NativeConnection {
    readonly readyState: number;
    send(data: string, callback?: (error?: string) => void): void;
    close(code?: number, reason?: string): void;
    onmessage: (data: unknown) => void;
    onclose: (error?: string) => void;
    onerror: (error?: string) => void;
}
interface NativeServer {
    listen(port: number, callback: (error?: string) => void): void;
    close(callback?: (error?: string) => void): void;
    onconnection: (connection: NativeConnection) => void;
    onclose: (error?: string) => void;
}
type NativeServerConstructor = new () => NativeServer;
// Cocos 3.8.8 的 WebSocketServerConnection::OPEN 与客户端 WebSocket.OPEN 的值不同。
const nativeConnectionOpen = 2;
function serverConstructor(): NativeServerConstructor | undefined {
    return (globalThis as typeof globalThis & { WebSocketServer?: NativeServerConstructor }).WebSocketServer;
}
export function canHostLan(): boolean { return typeof serverConstructor() === 'function'; }

/** Cocos 3.8.8 原生全局 WebSocketServer；Web端不假装创建成功。 */
export class LanSocketServer {
    private server?: NativeServer;
    private readonly peers = new Set<LanPeer>();
    private closed = false;
    private listening = false;
    private finishListen?: (error?: Error) => void;
    constructor(private readonly port: number = lanSettings.port) {}
    async listen(accept: (peer: LanPeer) => void, failed: (reason: string) => void): Promise<void> {
        if (this.closed || this.server) throw new Error('房间服务无法再次启动');
        const Server = serverConstructor();
        if (!Server) throw new Error('此预览不能创建房间。请使用启用附近联机的 Android 版本。');
        const server = new Server(); this.server = server;
        server.onconnection = connection => {
            if (this.closed) { connection.close(); return; }
            const peer: LanPeer = {
                send: data => {
                    if (connection.readyState !== nativeConnectionOpen) throw new Error('连接已关闭或尚未就绪');
                    connection.send(data, error => { if (error) { peer.onClose?.(); connection.close(); } });
                },
                close: () => { this.peers.delete(peer); connection.close(); },
            };
            connection.onmessage = data => peer.onMessage?.(data);
            connection.onclose = () => { this.peers.delete(peer); peer.onClose?.(); };
            connection.onerror = () => { peer.onClose?.(); connection.close(); };
            this.peers.add(peer); accept(peer);
        };
        server.onclose = () => { if (!this.closed) { this.close(); failed('房间服务已停止'); } };
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => this.stop(new Error('创建房间超时，请重试')), lanSettings.handshakeSeconds * 1000);
            this.finishListen = error => {
                clearTimeout(timer);
                this.finishListen = undefined;
                if (error) reject(error); else resolve();
            };
            try {
                server.listen(this.port, error => {
                    if (error) {
                        this.server = undefined;
                        this.stop(new Error(`创建房间失败，端口可能被占用（${error}）`));
                    } else if (this.closed) {
                        // 原生线程开始监听前调用 close 可能无效，等迟到的成功回调释放端口。
                        server.close(); this.server = undefined;
                    } else {
                        this.listening = true;
                        this.finishListen?.();
                    }
                });
            } catch (error) {
                this.server = undefined;
                this.stop(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
    close(): void { this.stop(new Error('房间已取消')); }
    private stop(error: Error): void {
        if (this.closed) return;
        this.closed = true;
        this.finishListen?.(error);
        for (const peer of Array.from(this.peers)) peer.close();
        this.peers.clear();
        if (this.listening) { this.server?.close(); this.server = undefined; }
    }
}

/** 附近发现返回 IPv4，连接适配层也接受指定端口。 */
export function lanAddress(input: string): string {
    const match = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(input.trim());
    if (!match) throw new Error('房主的 IPv4 地址无效');
    const parts = match[1].split('.').map(Number);
    const port = match[2] ? Number(match[2]) : lanSettings.port;
    if (parts.some(x => x > 255) || parts[0] === 0 || parts[0] >= 224 || parts[3] === 255 || port < 1 || port > 65535)
        throw new Error('房主地址或端口无效');
    return `ws://${parts.join('.')}:${port}`;
}
export interface LanConnectAttempt { readonly result: Promise<LanPeer>; cancel(): void }
export interface RemoteListAttempt { readonly result: Promise<readonly RemoteRoomSummary[]>; cancel(): void }
export function connectLan(input: string): LanConnectAttempt {
    return connectSocket(lanAddress(input), '无法连接房主，请确认对方仍在房间内且连接同一热点或 Wi-Fi');
}
/** 远程消息只通过 TLS 发送，预设地址中不携带凭据。 */
export function remoteAddress(input: string): string {
    const value = input.trim();
    const parts = /^wss:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(\/[^\s?#]*)?$/i.exec(value);
    if (value.length > 300 || !parts) throw new Error('安装包的远程服务器地址无效，请使用配置了 wss:// 入口的版本');
    const [, host, port, path] = parts;
    if (host[0] === '[') {
        const ip = host.slice(1, -1); const halves = ip.split('::');
        const groups = halves.map(half => half ? half.split(':') : []);
        if (halves.length > 2 || groups.some(group => group.some(x => !/^[0-9a-f]{1,4}$/i.test(x)))
            || (halves.length === 2 ? groups[0].length + groups[1].length >= 8 : groups[0].length !== 8))
            throw new Error('IPv6服务器地址无效');
    } else if (host.length > 253 || host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
        || (/^[0-9.]+$/.test(host) && (host.split('.').length !== 4 || host.split('.').some(x => Number(x) > 255))))
        throw new Error('服务器域名或IP无效');
    if (port && (Number(port) < 1 || Number(port) > 65535)) throw new Error('服务器端口无效');
    return `wss://${host}${port ? `:${Number(port)}` : ''}${path ?? '/football'}`;
}
export function connectRemote(input: string): LanConnectAttempt {
    return connectSocket(remoteAddress(input), '无法连接电脑服务，请确认服务和公网入口正在运行');
}
export function listRemoteRooms(endpoint: string, signature: string): RemoteListAttempt {
    const attempt = connectRemote(endpoint);
    let cancelled = false;
    let cancel = () => attempt.cancel();
    const result = attempt.result.then(peer => new Promise<readonly RemoteRoomSummary[]>((resolve, reject) => {
        if (cancelled) { reject(new Error('已取消查找')); return; }
        const finish = (rooms: readonly RemoteRoomSummary[] | Error): void => {
            clearTimeout(timeout);
            peer.onClose = undefined; peer.onMessage = undefined;
            peer.close();
            cancel = () => {};
            if (rooms instanceof Error) reject(rooms); else resolve(rooms);
        };
        const timeout = setTimeout(() => finish(new Error('读取远程房间超时')), lanSettings.handshakeSeconds * 1000);
        cancel = () => finish(new Error('已取消查找'));
        peer.onClose = () => finish(new Error('读取房间时电脑服务已断开'));
        peer.onMessage = data => {
            const message = decodeLan(data);
            if (message?.type === 'Ended' && typeof message.reason === 'string') {
                finish(new Error(message.reason.slice(0, 160))); return;
            }
            finish(parseRemoteRoomList(message) ?? new Error('收到不兼容的房间列表'));
        };
        const request: RemoteHello = { type: 'RemoteHello', action: 'List', roomCode: '', protocol: remoteSettings.protocol, signature };
        try { peer.send(JSON.stringify(request)); } catch { finish(new Error('无法向电脑服务请求房间列表')); }
    }));
    return { result, cancel: () => { cancelled = true; cancel(); } };
}
function connectSocket(address: string, failureMessage: string): LanConnectAttempt {
    const socket = new WebSocket(address);
    let settled = false;
    let rejectPending: (error: Error) => void = () => {};
    let timer: ReturnType<typeof setTimeout>;
    const result = new Promise<LanPeer>((resolve, reject) => {
        rejectPending = reject;
        const fail = (): void => {
            if (settled) return;
            settled = true; clearTimeout(timer); socket.close(); reject(new Error(failureMessage));
        };
        timer = setTimeout(fail, lanSettings.handshakeSeconds * 1000);
        socket.onerror = fail; socket.onclose = fail;
        socket.onopen = () => {
            if (settled) { socket.close(); return; }
            settled = true; clearTimeout(timer);
            const peer: LanPeer = {
                send: data => {
                    if (socket.readyState !== 1) throw new Error('连接已关闭');
                    if (socket.bufferedAmount > lanSettings.maxMessageLength * 2) throw new Error('网络拥塞');
                    socket.send(data);
                },
                close: () => socket.close(),
            };
            socket.onmessage = event => peer.onMessage?.(event.data);
            socket.onclose = () => peer.onClose?.();
            socket.onerror = () => { peer.onClose?.(); socket.close(); };
            resolve(peer);
        };
    });
    return { result, cancel: () => {
        if (!settled) { settled = true; clearTimeout(timer); rejectPending(new Error('已取消连接')); }
        socket.close();
    } };
}
