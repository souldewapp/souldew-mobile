package souldew.compat;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * UPR's bundled files (config/*.ini|*.tbl|customnames.rncn, patches/**.ips, newgui/Bundle.properties) – on the JVM
 * they come from the jar via getResourceAsStream; here the host adds them once before the first run
 * (web/rando/upr-res.bin, built by randomizer/build.mjs from the same UPR source tag).
 */
public final class Res {
    private Res() {
    }

    private static final Map<String, byte[]> FILES = new LinkedHashMap<>();

    /** upr-res.bin: u32 count, then per file u16 name length, u32 data length, name (UTF-8), data – little endian. */
    public static void loadPack(byte[] b) {
        int n = u32(b, 0);
        int p = 4;
        for (int i = 0; i < n; i++) {
            int nameLen = (b[p] & 0xFF) | ((b[p + 1] & 0xFF) << 8);
            int len = u32(b, p + 2);
            p += 6;
            String name = new String(b, p, nameLen, java.nio.charset.StandardCharsets.UTF_8);
            p += nameLen;
            byte[] data = new byte[len];
            System.arraycopy(b, p, data, 0, len);
            p += len;
            FILES.put(name, data);
        }
    }

    private static int u32(byte[] b, int p) {
        return (b[p] & 0xFF) | ((b[p + 1] & 0xFF) << 8) | ((b[p + 2] & 0xFF) << 16) | ((b[p + 3] & 0xFF) << 24);
    }

    public static void put(String name, byte[] data) {
        FILES.put(name, data);
    }

    public static boolean has(String name) {
        return FILES.containsKey(name);
    }

    public static byte[] bytes(String name) {
        return FILES.get(name);
    }

    /** Like Class.getResourceAsStream: null when there is no such file. */
    public static InputStream open(String name) {
        byte[] b = FILES.get(name);
        return b == null ? null : new ByteArrayInputStream(b);
    }

    /** Stand-in for Class.getResource(...) != null. */
    public static Object find(String name) {
        return FILES.containsKey(name) ? name : null;
    }
}
