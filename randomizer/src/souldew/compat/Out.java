package souldew.compat;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.Arrays;

/**
 * Hooks in UPR's NDSRom.saveTo (see randomizer/prepare.mjs). Without a sink (on the JVM) they do what UPR did.
 * With a sink – the phone's output file – "copy n bytes of the original ROM to here" is recorded instead of
 * reading 100+ MB through JavaScript, and the shell assembles the file from the original and the changed parts.
 */
public final class Out {
    private Out() {
    }

    public interface Sink {
        /** The output gets len bytes of the original ROM from src at dst. */
        void copyFromBase(int dst, int src, int len) throws IOException;
    }

    private static Sink sink;

    public static void use(Sink s) {
        sink = s;
    }

    public static boolean active() {
        return sink != null;
    }

    /** NDSRom.copy(from, to, bytes): true when recorded (both file pointers then stand after the range). */
    public static boolean copy(RandomAccessFile from, RandomAccessFile to, int bytes) throws IOException {
        if (sink == null) return false;
        int src = (int) from.getFilePointer();
        int dst = (int) to.getFilePointer();
        if (bytes > 0) sink.copyFromBase(dst, src, bytes);
        from.seek(src + bytes);
        to.seek(dst + bytes);
        return true;
    }

    /**
     * A file UPR writes back (every file it read, changed or not): when it is byte for byte the file at
     * [origStart, origEnd) of the original, a copy is recorded instead of the bytes.
     */
    public static void write(RandomAccessFile base, RandomAccessFile to, byte[] contents, int origStart, int origEnd) throws IOException {
        if (sink != null && origEnd - origStart == contents.length && contents.length > 0) {
            long keep = base.getFilePointer();
            byte[] orig = new byte[contents.length];
            base.seek(origStart);
            base.readFully(orig);
            base.seek(keep);
            if (Arrays.equals(orig, contents)) {
                int dst = (int) to.getFilePointer();
                sink.copyFromBase(dst, origStart, contents.length);
                to.seek(dst + contents.length);
                return;
            }
        }
        to.write(contents);
    }
}
