package souldew.rando;

import org.teavm.jso.typedarrays.Int8Array;
import org.teavm.runtime.fs.VirtualFile;
import org.teavm.runtime.fs.VirtualFileAccessor;
import org.teavm.runtime.fs.VirtualFileSystem;
import souldew.compat.Out;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * java.io for UPR in the browser: exactly two files. /rom.&lt;ext&gt; reads ranges of the original ROM from the host
 * (in the app: synchronous range requests to the shell from the Web Worker – a 512 MB DS ROM never has to fit into
 * JavaScript), /out.&lt;ext&gt; collects the new ROM as a list of segments – bytes UPR wrote, or "this range of the
 * original" (souldew.compat.Out) – that the host applies in order to build the file. Nothing else exists, so UPR's
 * temp folder isn't writable and DS files stay in memory, as UPR does then on the desktop as well.
 */
final class JsVfs implements VirtualFileSystem {
    final Main.RomSource src;
    final int srcSize;
    final String romName;
    final String outName;
    final List<Object[]> segments = new ArrayList<>();
    int outSize;

    JsVfs(Main.RomSource src, String ext) {
        this.src = src;
        this.srcSize = src.getSize();
        this.romName = "rom." + ext;
        this.outName = "out." + ext;
    }

    // ---- reading the original: a small block cache (UPR reads the DS file tables 4 bytes at a time) ----
    private static final int BLOCK = 64 * 1024;
    private static final int BLOCKS = 48;
    private final int[] blockIds = new int[BLOCKS];
    private final byte[][] blockData = new byte[BLOCKS][];
    private final long[] blockUse = new long[BLOCKS];
    private long tick;
    long bytesFetched;
    int fetches;

    {
        for (int i = 0; i < BLOCKS; i++) blockIds[i] = -1;
    }

    private byte[] fetch(int pos, int len) {
        fetches++;
        bytesFetched += len;
        Int8Array a = src.read(pos, len);
        if (a == null || a.getLength() != len) throw new IllegalStateException("could not read the ROM at " + pos + " (+" + len + ")");
        return a.copyToJavaArray();
    }

    private byte[] block(int id) {
        int free = 0;
        long oldest = Long.MAX_VALUE;
        for (int i = 0; i < BLOCKS; i++) {
            if (blockIds[i] == id) {
                blockUse[i] = ++tick;
                return blockData[i];
            }
            if (blockUse[i] < oldest) {
                oldest = blockUse[i];
                free = i;
            }
        }
        int start = id * BLOCK;
        byte[] d = fetch(start, Math.min(BLOCK, srcSize - start));
        blockIds[free] = id;
        blockData[free] = d;
        blockUse[free] = ++tick;
        return d;
    }

    /** Copies [pos, pos+len) of the original into buf at off. */
    void readBase(int pos, byte[] buf, int off, int len) {
        if (len >= 2 * BLOCK) {
            byte[] d = fetch(pos, len);
            System.arraycopy(d, 0, buf, off, len);
            return;
        }
        while (len > 0) {
            int id = pos / BLOCK;
            byte[] b = block(id);
            int in = pos - id * BLOCK;
            int n = Math.min(len, b.length - in);
            System.arraycopy(b, in, buf, off, n);
            pos += n;
            off += n;
            len -= n;
        }
    }

    // ---- the output plan ----
    void literal(int dst, byte[] buf, int off, int len) {
        if (len <= 0) return;
        byte[] copy = new byte[len];
        System.arraycopy(buf, off, copy, 0, len);
        segments.add(new Object[]{dst, copy});
        outSize = Math.max(outSize, dst + len);
    }

    final Out.Sink sink = (dst, srcPos, len) -> {
        segments.add(new Object[]{dst, srcPos, len});
        outSize = Math.max(outSize, dst + len);
    };

    /** Reads back from the output as written so far (UPR reads the new header to compute its CRC). */
    void readOut(int pos, byte[] buf, int off, int len) {
        for (int i = 0; i < len; i++) buf[off + i] = 0;
        for (Object[] s : segments) {
            int dst = (Integer) s[0];
            int slen = s.length == 2 ? ((byte[]) s[1]).length : (Integer) s[2];
            int a = Math.max(dst, pos);
            int b = Math.min(dst + slen, pos + len);
            if (a >= b) continue;
            if (s.length == 2) {
                System.arraycopy((byte[]) s[1], a - dst, buf, off + a - pos, b - a);
            } else {
                readBase((Integer) s[1] + (a - dst), buf, off + a - pos, b - a);
            }
        }
    }

    // ---- VirtualFileSystem ----
    @Override
    public String getUserDir() {
        return "/";
    }

    @Override
    public VirtualFile getFile(String path) {
        if (path.equals("/") || path.isEmpty()) return root;
        String name = path.startsWith("/") ? path.substring(1) : path;
        if (name.equals(romName)) return romFile;
        if (name.equals(outName)) return outFile;
        return new Missing(name);
    }

    @Override
    public boolean isWindows() {
        return false;
    }

    @Override
    public String canonicalize(String path) {
        return path;
    }

    @Override
    public String[] getRoots() {
        return new String[]{"/"};
    }

    private abstract static class Base implements VirtualFile {
        @Override
        public String[] listFiles() {
            return null;
        }

        @Override
        public boolean createFile(String fileName) {
            return false;
        }

        @Override
        public boolean createDirectory(String fileName) {
            return false;
        }

        @Override
        public boolean delete() {
            return false;
        }

        @Override
        public boolean adopt(VirtualFile file, String fileName) {
            return false;
        }

        @Override
        public boolean canRead() {
            return isFile();
        }

        @Override
        public boolean canWrite() {
            return false;
        }

        @Override
        public long lastModified() {
            return 0;
        }

        @Override
        public boolean setLastModified(long lastModified) {
            return false;
        }

        @Override
        public boolean setReadOnly(boolean readOnly) {
            return false;
        }

        @Override
        public int length() {
            return 0;
        }

        @Override
        public VirtualFileAccessor createAccessor(boolean readable, boolean writable, boolean append) {
            return null;
        }
    }

    private static final class Missing extends Base {
        final String name;

        Missing(String name) {
            this.name = name;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public boolean isDirectory() {
            return false;
        }

        @Override
        public boolean isFile() {
            return false;
        }
    }

    private final VirtualFile root = new Base() {
        @Override
        public String getName() {
            return "";
        }

        @Override
        public boolean isDirectory() {
            return true;
        }

        @Override
        public boolean isFile() {
            return false;
        }

        @Override
        public String[] listFiles() {
            return new String[]{romName, outName};
        }

        @Override
        public boolean createFile(String fileName) {
            return fileName.equals(outName);
        }
    };

    private final VirtualFile romFile = new Base() {
        @Override
        public String getName() {
            return romName;
        }

        @Override
        public boolean isDirectory() {
            return false;
        }

        @Override
        public boolean isFile() {
            return true;
        }

        @Override
        public int length() {
            return srcSize;
        }

        @Override
        public VirtualFileAccessor createAccessor(boolean readable, boolean writable, boolean append) {
            if (writable) return null;
            return new Accessor() {
                @Override
                public int read(byte[] buffer, int offset, int limit) {
                    limit = Math.max(0, Math.min(srcSize - pos, limit));
                    if (limit > 0) {
                        readBase(pos, buffer, offset, limit);
                        pos += limit;
                    }
                    return limit;
                }

                @Override
                public void write(byte[] buffer, int offset, int limit) throws IOException {
                    throw new IOException("the original ROM is read-only");
                }

                @Override
                public int size() {
                    return srcSize;
                }
            };
        }
    };

    private final VirtualFile outFile = new Base() {
        @Override
        public String getName() {
            return outName;
        }

        @Override
        public boolean isDirectory() {
            return false;
        }

        @Override
        public boolean isFile() {
            return true;
        }

        @Override
        public boolean canWrite() {
            return true;
        }

        @Override
        public int length() {
            return outSize;
        }

        @Override
        public VirtualFileAccessor createAccessor(boolean readable, boolean writable, boolean append) {
            if (!append) {
                // FileOutputStream / RandomAccessFile "rw" on a fresh output: start empty
                if (writable && !readable) {
                    segments.clear();
                    outSize = 0;
                }
            }
            Accessor a = new Accessor() {
                @Override
                public int read(byte[] buffer, int offset, int limit) {
                    limit = Math.max(0, Math.min(outSize - pos, limit));
                    if (limit > 0) {
                        readOut(pos, buffer, offset, limit);
                        pos += limit;
                    }
                    return limit;
                }

                @Override
                public void write(byte[] buffer, int offset, int limit) {
                    literal(pos, buffer, offset, limit);
                    pos += limit;
                }

                @Override
                public int size() {
                    return outSize;
                }

                @Override
                public void resize(int size) {
                    outSize = size;
                }
            };
            if (append) a.pos = outSize;
            return a;
        }
    };

    private abstract static class Accessor implements VirtualFileAccessor {
        int pos;

        @Override
        public int tell() {
            return pos;
        }

        @Override
        public void seek(int target) {
            pos = target;
        }

        @Override
        public void skip(int amount) {
            pos += amount;
        }

        @Override
        public void resize(int size) throws IOException {
            throw new IOException("read-only");
        }

        @Override
        public void close() {
        }

        @Override
        public void flush() {
        }
    }
}
