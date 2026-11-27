package souldew.compat;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.MissingResourceException;

/**
 * UPR's newgui/Bundle.properties (texts of the spoiler log and the code tweaks) without java.util.ResourceBundle,
 * which TeaVM only supports for bundles known at compile time. Parses the .properties format: key=value or
 * key: value, \\uXXXX escapes, \\n \\t, line continuations, # and ! comments.
 */
public final class Bundle {
    public static final Bundle INSTANCE = new Bundle();
    private Map<String, String> map;

    private Bundle() {
    }

    private Map<String, String> map() {
        if (map == null) {
            map = new HashMap<>();
            byte[] b = Res.bytes("newgui/Bundle.properties");
            if (b != null) parse(new String(b, StandardCharsets.ISO_8859_1), map);
        }
        return map;
    }

    public String getString(String key) {
        String v = map().get(key);
        if (v == null) throw new MissingResourceException("Can't find resource for bundle", "Bundle", key);
        return v;
    }

    static void parse(String text, Map<String, String> out) {
        String[] lines = text.split("\r\n|\r|\n", -1);
        StringBuilder logical = null;
        for (String raw : lines) {
            String line = logical == null ? stripLeading(raw) : stripLeading(raw);
            if (logical == null) {
                if (line.isEmpty() || line.charAt(0) == '#' || line.charAt(0) == '!') continue;
                logical = new StringBuilder();
            }
            int bs = 0;
            for (int i = line.length() - 1; i >= 0 && line.charAt(i) == '\\'; i--) bs++;
            if (bs % 2 == 1) {
                logical.append(line, 0, line.length() - 1);
                continue;
            }
            logical.append(line);
            entry(logical.toString(), out);
            logical = null;
        }
        if (logical != null) entry(logical.toString(), out);
    }

    private static String stripLeading(String s) {
        int i = 0;
        while (i < s.length() && (s.charAt(i) == ' ' || s.charAt(i) == '\t' || s.charAt(i) == '\f')) i++;
        return s.substring(i);
    }

    private static void entry(String s, Map<String, String> out) {
        int i = 0;
        StringBuilder key = new StringBuilder();
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                i = unescape(s, i, key);
                continue;
            }
            if (c == '=' || c == ':' || c == ' ' || c == '\t' || c == '\f') break;
            key.append(c);
            i++;
        }
        while (i < s.length() && (s.charAt(i) == ' ' || s.charAt(i) == '\t' || s.charAt(i) == '\f')) i++;
        if (i < s.length() && (s.charAt(i) == '=' || s.charAt(i) == ':')) i++;
        while (i < s.length() && (s.charAt(i) == ' ' || s.charAt(i) == '\t' || s.charAt(i) == '\f')) i++;
        StringBuilder val = new StringBuilder();
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                i = unescape(s, i, val);
                continue;
            }
            val.append(c);
            i++;
        }
        out.put(key.toString(), val.toString());
    }

    private static int unescape(String s, int i, StringBuilder to) {
        char n = s.charAt(i + 1);
        switch (n) {
            case 'n': to.append('\n'); return i + 2;
            case 't': to.append('\t'); return i + 2;
            case 'r': to.append('\r'); return i + 2;
            case 'f': to.append('\f'); return i + 2;
            case 'u':
                if (i + 6 <= s.length()) {
                    to.append((char) Integer.parseInt(s.substring(i + 2, i + 6), 16));
                    return i + 6;
                }
                to.append('u');
                return i + 2;
            default:
                to.append(n);
                return i + 2;
        }
    }
}
