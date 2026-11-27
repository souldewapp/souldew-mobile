package souldew.rando;

import souldew.compat.Res;

import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

/**
 * Test entry on a normal JVM: the patched UPR + Bridge with real files – separates "the patches changed something"
 * from "TeaVM's JavaScript computes something else" when a checksum differs.
 *   java -cp randomizer/build/jvm souldew.rando.JvmMain <upr-res.bin> randomize <rom> <out> <settings> <seed> <result.json>
 */
public class JvmMain {
    public static void main(String[] a) throws Exception {
        loadRes(a[0]);
        if ("randomize".equals(a[1])) {
            String settings = new String(Files.readAllBytes(Paths.get(a[4])), StandardCharsets.UTF_8);
            if (a.length > 7) souldew.compat.JRandom.startTrace(Integer.parseInt(a[7]));
            String r = Bridge.randomize(a[2], a[3], settings, Long.parseLong(a[5]));
            if (a.length > 7) {
                Files.write(Paths.get(a[6] + ".trace"), souldew.compat.JRandom.trace.toString().getBytes(StandardCharsets.UTF_8));
                if (souldew.compat.JRandom.traceStack != null) System.out.println(souldew.compat.JRandom.traceStack);
            }
            try (FileOutputStream o = new FileOutputStream(a[6])) {
                o.write(r.getBytes(StandardCharsets.UTF_8));
            }
        } else if ("info".equals(a[1])) {
            System.out.println(Bridge.info(a[2]));
        }
    }

    static void loadRes(String file) throws Exception {
        Res.loadPack(Files.readAllBytes(Paths.get(file)));
    }
}
