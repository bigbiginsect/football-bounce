package com.cocos.game;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.SystemClock;

import com.cocos.lib.GlobalObject;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 附近空房只在前台响应查找。比赛连接仍走 Cocos WebSocket。 */
public final class LanRoomDiscovery {
    private static final String FIND = "football-room/1 find ";
    private static final String ROOM = "football-room/1 room ";
    private static final int MAX_ROOMS = 4;
    private static boolean foreground;
    private static DatagramSocket host;
    private static WifiManager.MulticastLock hostLock;
    private static Search search;
    private static ConnectivityManager boundManager;

    private LanRoomDiscovery() {}

    static synchronized void setForeground(boolean value) {
        foreground = value;
        if (!value) stop();
    }

    public static synchronized boolean advertise(int port, String code) {
        stopAdvertising();
        if (!foreground || !code.matches("[0-9]{4}")) return false;
        try {
            DatagramSocket socket = new DatagramSocket(port);
            host = socket;
            Context context = GlobalObject.getContext();
            if (context != null) {
                WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    try {
                        hostLock = wifi.createMulticastLock("football-rooms");
                        hostLock.acquire();
                    } catch (RuntimeException ignored) { /* 热点网关的单播请求仍可到达。 */ }
                }
            }
            new Thread(() -> {
                try (DatagramSocket ignored = socket) {
                    answerQueries(socket, code);
                } catch (IOException ignored) { /* 退出房间时关闭套接字会结束接收。 */ }
            }, "football-room-host").start();
            return true;
        } catch (IOException | RuntimeException error) {
            stopAdvertising();
            return false;
        }
    }

    static void answerQueries(DatagramSocket socket, String code) throws IOException {
        DatagramPacket request = new DatagramPacket(new byte[96], 96);
        while (!socket.isClosed()) {
            request.setLength(request.getData().length);
            socket.receive(request);
            String message = packetText(request);
            if (!(request.getAddress() instanceof Inet4Address) || !message.startsWith(FIND)) continue;
            String nonce = message.substring(FIND.length());
            if (!nonce.matches("[a-f0-9]{32}")) continue;
            byte[] reply = (ROOM + nonce + " " + code).getBytes(StandardCharsets.US_ASCII);
            try { socket.send(new DatagramPacket(reply, reply.length, request.getSocketAddress())); }
            catch (IOException ignored) { /* 一台客机掉线时继续响应其他设备。 */ }
        }
    }

    public static synchronized void stopAdvertising() {
        if (host != null) { host.close(); host = null; }
        if (hostLock != null) {
            if (hostLock.isHeld()) hostLock.release();
            hostLock = null;
        }
    }

    public static synchronized boolean search(int port) {
        stopSearch();
        if (!foreground || GlobalObject.getContext() == null) return false;
        ConnectivityManager manager = (ConnectivityManager) GlobalObject.getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null) return false;
        Search next = new Search(manager, port);
        search = next;
        new Thread(next, "football-room-search").start();
        return true;
    }

    public static synchronized String searchResult() { return search == null ? "" : search.result; }

    // Cocos 的原生 WebSocket 没有逐套接字选网接口。附近客机退出时恢复系统默认网络。
    public static synchronized boolean useRoomNetwork() {
        if (!foreground || search == null || search.network == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            if (!search.manager.bindProcessToNetwork(search.network)) return false;
            boundManager = search.manager;
            return true;
        } catch (RuntimeException error) { return false; }
    }

    private static void stopSearch() {
        if (search != null) { search.cancel(); search = null; }
    }

    public static synchronized void stop() {
        stopAdvertising();
        stopSearch();
        if (boundManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            boundManager.bindProcessToNetwork(null);
            boundManager = null;
        }
    }

    private static final class Search implements Runnable {
        final ConnectivityManager manager;
        final int port;
        volatile String result = "";
        volatile Network network;
        private boolean cancelled;
        private DatagramSocket socket;

        Search(ConnectivityManager manager, int port) { this.manager = manager; this.port = port; }

        @Override public void run() {
            try {
                Set<InetAddress> targets = wifiTargets();
                if (targets.isEmpty()) { result = "no-wifi"; return; }
                try (DatagramSocket probe = new DatagramSocket(null)) {
                    synchronized (this) {
                        if (cancelled) return;
                        socket = probe;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) network.bindSocket(probe);
                    probe.setBroadcast(true);
                    probe.bind(new InetSocketAddress(0));
                    Map<String, String> rooms = queryRooms(probe, port, targets);
                    JSONArray response = new JSONArray();
                    for (Map.Entry<String, String> room : rooms.entrySet()) {
                        response.put(new JSONObject().put("address", room.getKey()).put("code", room.getValue()));
                    }
                    result = response.toString();
                }
            } catch (IOException | JSONException | RuntimeException error) { result = "unavailable"; }
        }

        synchronized void cancel() {
            cancelled = true;
            if (socket != null) socket.close();
        }

        @SuppressWarnings("deprecation")
        private Set<InetAddress> wifiTargets() throws IOException {
            for (Network candidate : manager.getAllNetworks()) {
                NetworkCapabilities capabilities = manager.getNetworkCapabilities(candidate);
                LinkProperties link = manager.getLinkProperties(candidate);
                if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || link == null) continue;
                Set<InetAddress> targets = new LinkedHashSet<>();
                for (LinkAddress address : link.getLinkAddresses()) {
                    int prefix = address.getPrefixLength();
                    if (!(address.getAddress() instanceof Inet4Address) || prefix <= 0 || prefix >= 31) continue;
                    byte[] bytes = address.getAddress().getAddress();
                    int bits = -1 >>> prefix;
                    for (int index = 3; index >= 0; index--, bits >>>= 8) bytes[index] |= (byte) bits;
                    targets.add(InetAddress.getByAddress(bytes));
                }
                if (targets.isEmpty()) continue;
                for (RouteInfo route : link.getRoutes()) {
                    // 手机热点的网关就是房主。单播也适用于热点屏蔽广播的情况。
                    InetAddress gateway = route.getGateway();
                    if (route.isDefaultRoute() && gateway instanceof Inet4Address && !gateway.isAnyLocalAddress()) targets.add(gateway);
                }
                network = candidate;
                return targets;
            }
            return java.util.Collections.emptySet();
        }
    }

    static Map<String, String> queryRooms(DatagramSocket socket, int port, Set<InetAddress> targets) throws IOException {
        String nonce = UUID.randomUUID().toString().replace("-", "");
        byte[] request = (FIND + nonce).getBytes(StandardCharsets.US_ASCII);
        String replyHeader = ROOM + nonce + " ";
        Map<String, String> rooms = new LinkedHashMap<>();
        DatagramPacket reply = new DatagramPacket(new byte[96], 96);
        for (int attempt = 0; attempt < 3 && rooms.size() < MAX_ROOMS; attempt++) {
            for (InetAddress target : targets) {
                try { socket.send(new DatagramPacket(request, request.length, target, port)); }
                catch (IOException ignored) { /* 广播受阻时仍尝试其他目的地址。 */ }
            }
            long deadline = SystemClock.elapsedRealtime() + 450;
            while (rooms.size() < MAX_ROOMS) {
                long remaining = deadline - SystemClock.elapsedRealtime();
                if (remaining <= 0) break;
                socket.setSoTimeout((int) remaining);
                reply.setLength(reply.getData().length);
                try { socket.receive(reply); } catch (SocketTimeoutException timeout) { break; }
                if (reply.getPort() != port || !(reply.getAddress() instanceof Inet4Address)) continue;
                String message = packetText(reply);
                if (!message.startsWith(replyHeader)) continue;
                String code = message.substring(replyHeader.length());
                if (code.matches("[0-9]{4}")) rooms.put(reply.getAddress().getHostAddress(), code);
            }
        }
        return rooms;
    }

    private static String packetText(DatagramPacket packet) {
        return new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.US_ASCII);
    }
}
