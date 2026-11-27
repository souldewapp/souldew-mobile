package souldew.compat;

/**
 * Character.UnicodeBlock.of(c) != null for a BMP char, as on the desktop's Java 17 (Unicode 13): every BMP char is
 * in a block except U+0870–U+089F (a block only since Unicode 14) and U+2FE0–U+2FEF. Measured with the desktop's
 * bundled Temurin 17.0.21; UPR's Gen 5 text reader uses it to decide between a char and a \\xXXXX escape.
 */
public final class UBlock {
    private UBlock() {
    }

    public static boolean defined(int c) {
        return c >= 0 && c <= 0xFFFF && !(c >= 0x0870 && c <= 0x089F) && !(c >= 0x2FE0 && c <= 0x2FEF);
    }
}
