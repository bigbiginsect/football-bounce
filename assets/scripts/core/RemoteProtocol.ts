import { decodeLan, record } from './LanProtocol';

export interface RemoteHello {
    readonly type: 'RemoteHello'; readonly signature: string; readonly protocol: number;
    readonly action: 'Create' | 'Join' | 'List'; readonly roomCode: string;
}
export interface RemoteRequest { readonly action: 'Create' | 'Join'; readonly roomCode: string }
export interface RemoteRoomSummary {
    readonly code: string;
    readonly status: 'Waiting' | 'Selecting' | 'Playing' | 'Finished';
}
export const remoteSettings = Object.freeze({ protocol: 4, port: 8766, maxRooms: 4, roomLimit: 16,
    maxConnections: 16, messagesPerSecond: 40, refreshSeconds: 3 });
export function isRoomCode(value: unknown): value is string { return typeof value === 'string' && /^[A-Z0-9]{6}$/.test(value); }
export function parseRemoteHello(data: unknown): RemoteHello | null {
    const v = decodeLan(data);
    if (!v || v.type !== 'RemoteHello' || typeof v.signature !== 'string' || v.signature.length > 160
        || (v.action !== 'Create' && v.action !== 'Join' && v.action !== 'List') || typeof v.roomCode !== 'string'
        || (v.action === 'Join' ? !isRoomCode(v.roomCode) : v.roomCode !== '')) return null;
    // 旧客户端没有独立的远程协议版本，统一由 Gateway 回复版本不兼容。
    return { type: 'RemoteHello', signature: v.signature, protocol: typeof v.protocol === 'number' ? v.protocol : 0,
        action: v.action, roomCode: v.roomCode };
}
export function parseRemoteRoomList(value: unknown): readonly RemoteRoomSummary[] | null {
    if (!record(value) || value.type !== 'RemoteRoomList' || !Array.isArray(value.rooms)
        || value.rooms.length > remoteSettings.roomLimit) return null;
    const rooms: RemoteRoomSummary[] = [];
    const codes = new Set<string>();
    for (const room of value.rooms) {
        if (!record(room) || !isRoomCode(room.code) || codes.has(room.code)
            || (room.status !== 'Waiting' && room.status !== 'Selecting' && room.status !== 'Playing' && room.status !== 'Finished')) return null;
        codes.add(room.code);
        rooms.push({ code: room.code, status: room.status });
    }
    return rooms;
}
export function validRemoteRoom(value: unknown): boolean {
    return record(value) && value.kind === 'Remote' && isRoomCode(value.code);
}
