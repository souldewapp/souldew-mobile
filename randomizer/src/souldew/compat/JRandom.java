package souldew.compat;

import java.util.Random;

/**
 * java.util.Random exactly as the JDK specifies it (the 48-bit LCG, nextInt(bound) with its rejection loop,
 * nextBoolean = next(1), …). TeaVM's Random seeds the same LCG but takes several methods from RandomGenerator's
 * defaults (another nextInt(bound), nextBoolean, nextFloat), so the same seed would give other numbers there.
 * UPR's RandomSource uses this class; with it a seed builds the same game as on the desktop's JVM.
 */
public class JRandom extends Random {
    private static final long MULTIPLIER = 0x5DEECE66DL;
    private static final long ADDEND = 0xBL;
    private static final long MASK = (1L << 48) - 1;
    private static final double DOUBLE_UNIT = 0x1.0p-53;

    /** Debug: when non-null, every call is recorded ("i:bound=result") – compare a JVM and a JavaScript run. */
    public static StringBuilder trace;
    /** Debug (JVM): the stack of call number traceStackAt is kept here. */
    public static int traceStackAt = -1;
    public static String traceStack;
    private static int traceCount;

    public static void startTrace(int stackAt) {
        trace = new StringBuilder();
        traceCount = 0;
        traceStackAt = stackAt;
        traceStack = null;
    }

    /** Debug: a marker line in the trace. */
    public static void note(String what) {
        if (trace != null) trace.append("# ").append(what).append('\n');
    }

    private static void rec(String what, long v) {
        if (trace == null) return;
        if (traceCount == traceStackAt) {
            StringBuilder sb = new StringBuilder();
            for (StackTraceElement e : new Throwable().getStackTrace()) sb.append(e).append('\n');
            traceStack = sb.toString();
        }
        trace.append(traceCount++).append(':').append(what).append('=').append(v).append('\n');
    }

    private long state;
    private double nextNextGaussian;
    private boolean haveNextNextGaussian;
    private boolean ready;

    public JRandom() {
        super(0L);
        ready = true;
        setSeed(System.currentTimeMillis() ^ 0x2545F4914F6CDD1DL);
    }

    public JRandom(long seed) {
        super(0L);
        ready = true;
        setSeed(seed);
    }

    @Override
    public synchronized void setSeed(long seed) {
        // (Random's constructor calls setSeed before this object's fields exist)
        if (!ready) return;
        state = (seed ^ MULTIPLIER) & MASK;
        haveNextNextGaussian = false;
    }

    @Override
    protected int next(int bits) {
        state = (state * MULTIPLIER + ADDEND) & MASK;
        return (int) (state >>> (48 - bits));
    }

    @Override
    public void nextBytes(byte[] bytes) {
        for (int i = 0, len = bytes.length; i < len; ) {
            for (int rnd = nextInt(), n = Math.min(len - i, 4); n-- > 0; rnd >>= 8) {
                bytes[i++] = (byte) rnd;
            }
        }
    }

    @Override
    public int nextInt() {
        int v = next(32);
        if (trace != null) rec("I", v);
        return v;
    }

    @Override
    public int nextInt(int bound) {
        int r = nextIntImpl(bound);
        if (trace != null) rec("i" + bound, r);
        return r;
    }

    private int nextIntImpl(int bound) {
        if (bound <= 0) throw new IllegalArgumentException("bound must be positive");
        int r = next(31);
        int m = bound - 1;
        if ((bound & m) == 0) {
            r = (int) ((bound * (long) r) >> 31);
        } else {
            for (int u = r; u - (r = u % bound) + m < 0; u = next(31)) {
                // rejection loop of java.util.Random
            }
        }
        return r;
    }

    @Override
    public long nextLong() {
        return ((long) next(32) << 32) + next(32);
    }

    @Override
    public boolean nextBoolean() {
        boolean b = next(1) != 0;
        if (trace != null) rec("b", b ? 1 : 0);
        return b;
    }

    @Override
    public float nextFloat() {
        return next(24) / ((float) (1 << 24));
    }

    @Override
    public double nextDouble() {
        double d = (((long) next(26) << 27) + next(27)) * DOUBLE_UNIT;
        if (trace != null) rec("d", (long) (d * 1e15));
        return d;
    }

    @Override
    public synchronized double nextGaussian() {
        // UPR never calls this; kept for completeness (StrictMath on the JVM, so not guaranteed bit-equal in JS)
        if (haveNextNextGaussian) {
            haveNextNextGaussian = false;
            return nextNextGaussian;
        }
        double v1, v2, s;
        do {
            v1 = 2 * nextDouble() - 1;
            v2 = 2 * nextDouble() - 1;
            s = v1 * v1 + v2 * v2;
        } while (s >= 1 || s == 0);
        double multiplier = Math.sqrt(-2 * Math.log(s) / s);
        nextNextGaussian = v2 * multiplier;
        haveNextNextGaussian = true;
        return v1 * multiplier;
    }
}
