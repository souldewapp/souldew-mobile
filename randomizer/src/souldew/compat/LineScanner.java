package souldew.compat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;

/**
 * The part of java.util.Scanner UPR uses (new Scanner(stream, "UTF-8"), hasNextLine, nextLine, close) – TeaVM has
 * no Scanner. Lines end like Scanner's: \r\n, \n, \r, U+2028, U+2029 or U+0085.
 */
public final class LineScanner {
    private final String text;
    private int pos;

    public LineScanner(InputStream in, String charset) {
        if (in == null) throw new NullPointerException();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        try {
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        text = new String(b.toByteArray(), Charset.forName(charset));
    }

    public boolean hasNextLine() {
        return pos < text.length();
    }

    public String nextLine() {
        if (pos >= text.length()) throw new java.util.NoSuchElementException("No line found");
        int i = pos;
        while (i < text.length()) {
            char c = text.charAt(i);
            if (c == '\n' || c == '\r' || c == ' ' || c == ' ' || c == '\u0085') break;
            i++;
        }
        String line = text.substring(pos, i);
        if (i < text.length()) {
            if (text.charAt(i) == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i += 2;
            else i += 1;
        }
        pos = i;
        return line;
    }

    public void close() {
    }
}
