package souldew.compat;

/**
 * Hash codes for enum keys in {@link JHashMap}. On the JVM an enum's hashCode() is its identity hash, a number the
 * JVM hands out at run time. UPR iterates such a map in one place that changes the game: the "sensible held items"
 * of trainer Pokémon (Gen 4/5) add weakness berries in the order of Effectiveness.against(), a HashMap&lt;Type, …&gt;.
 * Measured with desktop 2.6.0's own bridge: the resulting ROM differs between Java 17, 21 and 27, and even on the
 * same Java when the bridge is started through another main class – nothing a second machine can reproduce. Here
 * an enum hashes as its ordinal, so these maps iterate in declaration order (NORMAL, FIGHTING, …): phones build
 * identical ROMs among themselves; against a desktop only that option can differ.
 */
public final class JvmIdentity {
    private JvmIdentity() {
    }

    /** Kept for the bridge (the generation does not change the order any more). */
    public static void useGeneration(int gen, Class<?> typeEnum) {
    }

    static int hash(Enum<?> e) {
        return e.ordinal();
    }
}
