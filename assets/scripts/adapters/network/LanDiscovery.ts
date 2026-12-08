import { native, sys } from 'cc';
import { lanSettings } from '../../core/LanProtocol';

export interface NearbyRoom {
    readonly address: string;
    readonly code: string;
}

const roomClass = 'com/cocos/game/LanRoomDiscovery';

function call(method: string, signature: string, ...args: Array<string | number>): unknown {
    if (!sys?.isNative || sys.os !== sys.OS.ANDROID) return undefined;
    return native.reflection.callStaticMethod(roomClass, method, signature, ...args);
}

export const lanDiscovery = {
    advertise: (code: string): boolean => call('advertise', '(ILjava/lang/String;)Z', lanSettings.port, code) === true,
    stopAdvertising: (): void => { call('stopAdvertising', '()V'); },
    startSearch: (): boolean => call('search', '(I)Z', lanSettings.port) === true,
    readSearch(): readonly NearbyRoom[] | undefined {
        const result = call('searchResult', '()Ljava/lang/String;');
        if (result === '') return undefined;
        if (result === 'no-wifi') throw new Error('请先连接房主热点或同一个 Wi-Fi');
        if (typeof result !== 'string' || !result.startsWith('[')) throw new Error('暂时无法查找房间，请重试');
        return JSON.parse(result) as NearbyRoom[];
    },
    useRoomNetwork: (): boolean => call('useRoomNetwork', '()Z') === true,
    stop: (): void => { call('stop', '()V'); },
};
