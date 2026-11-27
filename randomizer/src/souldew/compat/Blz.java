package souldew.compat;

/**
 * UPR's BLZ compressor for DS code (patched call sites in NDSRom/NDSY9Entry, see prepare.mjs). With an
 * implementation set (the phone: web/rando/blz.js, the same algorithm on typed arrays) that one runs; otherwise
 * UPR's own cuecompressors.BLZCoder.
 */
public final class Blz {
    private Blz() {
    }

    public interface Impl {
        byte[] encode(byte[] data, boolean arm9, boolean best);
    }

    public static Impl impl;

    public static byte[] encode(byte[] data, boolean arm9, boolean best, String reference) {
        if (impl != null && !"GARC".equals(reference)) return impl.encode(data, arm9, best);
        return new cuecompressors.BLZCoder(null).BLZ_EncodePub(data, arm9, best, reference);
    }
}
