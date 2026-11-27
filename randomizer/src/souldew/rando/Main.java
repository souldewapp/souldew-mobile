package souldew.rando;

import org.teavm.jso.JSBody;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;
import org.teavm.jso.JSProperty;
import org.teavm.jso.core.JSArray;
import org.teavm.jso.typedarrays.Int8Array;
import org.teavm.runtime.fs.VirtualFileSystemProvider;
import souldew.compat.Out;
import souldew.compat.Res;

/**
 * The randomizer as a JavaScript module (TeaVM): web/rando/worker.js calls these from a Web Worker.
 *
 *   loadResources(Int8Array upr-res.bin)
 *   info(src, ext)                                → JSON (the bridge's `info`)
 *   randomize(src, ext, settingsText, seed, onPhase) → JSON {settingsString, check, warnings, log, data} | {error}
 *   takeOutput()                                  → {size, segments: [{dst, data: Int8Array} | {dst, src, len}]}
 *
 * src is {size, read(pos, len) → Int8Array} over the original ROM. The output segments are applied in order onto
 * an empty file of `size` bytes ("src" segments copy from the original).
 */
public final class Main {
    private Main() {
    }

    public interface RomSource extends JSObject {
        @JSProperty
        int getSize();

        Int8Array read(int pos, int len);
    }

    @JSFunctor
    public interface PhaseCallback extends JSObject {
        void call(String phase);
    }

    @JSFunctor
    public interface BlzFunction extends JSObject {
        Int8Array call(Int8Array data, boolean arm9, boolean best);
    }

    private static JsVfs last;

    /** The BLZ compressor in plain JavaScript (web/rando/blz.js) – UPR's Java one is ~10× slower under TeaVM. */
    @JSExport
    public static void setBlz(BlzFunction f) {
        souldew.compat.Blz.impl = f == null ? null : (data, arm9, best) -> {
            Int8Array r = f.call(Int8Array.fromJavaArray(data), arm9, best);
            return r == null ? null : r.copyToJavaArray();
        };
    }

    public static void main(String[] args) {
        // nothing to do until the worker calls an export
    }

    @JSExport
    public static void loadResources(Int8Array pack) {
        Res.loadPack(pack.copyToJavaArray());
    }

    private static JsVfs mount(RomSource src, String ext) {
        JsVfs fs = new JsVfs(src, ext);
        VirtualFileSystemProvider.setInstance(fs);
        Out.use(fs.sink);
        return fs;
    }

    @JSExport
    public static String info(RomSource src, String ext) {
        JsVfs fs = mount(src, ext);
        try {
            return Bridge.info("/" + fs.romName);
        } finally {
            Out.use(null);
        }
    }

    @JSExport
    public static String fields() {
        return Bridge.fields();
    }

    @JSExport
    public static String randomize(RomSource src, String ext, String settingsText, String seed, PhaseCallback onPhase) {
        JsVfs fs = mount(src, ext);
        last = fs;
        Bridge.progress = onPhase == null ? null : onPhase::call;
        try {
            long s;
            try {
                s = Long.parseLong(seed.trim());
            } catch (NumberFormatException e) {
                return "{\"error\":\"java.lang.NumberFormatException: For input string: " + Bridge.json(seed).replace("\"", "") + "\"}";
            }
            String r = Bridge.randomize("/" + fs.romName, "/" + fs.outName, settingsText, s);
            return r.substring(0, r.length() - 1) + ",\"io\":{\"fetches\":" + fs.fetches + ",\"bytes\":" + fs.bytesFetched
                + ",\"segments\":" + fs.segments.size() + "}}";
        } finally {
            Bridge.progress = null;
            Out.use(null);
        }
    }

    /** Debug: record every random number of the next run (see JRandom.trace). */
    @JSExport
    public static void startTrace() {
        souldew.compat.JRandom.startTrace(-1);
    }

    @JSExport
    public static String takeTrace() {
        String t = souldew.compat.JRandom.trace == null ? "" : souldew.compat.JRandom.trace.toString();
        souldew.compat.JRandom.trace = null;
        return t;
    }

    @JSExport
    public static JSObject takeOutput() {
        JsVfs fs = last;
        last = null;
        if (fs == null) return null;
        JSArray<JSObject> list = new JSArray<>();
        for (Object[] s : fs.segments) {
            if (s.length == 2) list.push(literal((Integer) s[0], Int8Array.fromJavaArray((byte[]) s[1])));
            else list.push(copy((Integer) s[0], (Integer) s[1], (Integer) s[2]));
        }
        return output(fs.outSize, list);
    }

    @JSBody(params = {"dst", "data"}, script = "return {dst: dst, data: data};")
    private static native JSObject literal(int dst, Int8Array data);

    @JSBody(params = {"dst", "src", "len"}, script = "return {dst: dst, src: src, len: len};")
    private static native JSObject copy(int dst, int src, int len);

    @JSBody(params = {"size", "segments"}, script = "return {size: size, segments: segments};")
    private static native JSObject output(int size, JSArray<JSObject> segments);
}
