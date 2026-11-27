#!/usr/bin/env node
// Universal Pokemon Randomizer ZX for the phone, step 1: fetch UPR's source at the exact tag of the desktop's
// PokeRandoZX.jar (4.6.1), check it, and write a patched copy that TeaVM can turn into JavaScript.
//
//   node randomizer/prepare.mjs        → randomizer/build/gen (Java), randomizer/build/upr-res.bin (UPR's data files)
//
// Every change to UPR is listed below as an exact text replacement that must match once (or as often as stated) –
// a different UPR version fails here instead of building something subtly different. None of them changes what
// UPR computes; they swap what JavaScript can't do (reflection, the class-path resources, java.awt, the JVM's
// HashMap order and java.util.Random algorithms) for equivalents. Determinism against the desktop's jar is checked
// by randomizer/test/compare.mjs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, cpSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TAG = 'v4.6.1';
const URL_ = `https://github.com/Ajarmar/universal-pokemon-randomizer-zx/archive/refs/tags/${TAG}.tar.gz`;
const SHA256 = 'b1d7702f55f8b22d924f562a646eea6b017b1eb833cfc5946645bb81bd9ce71e';
const dl = join(here, '_upr');
const tarball = join(dl, `upr-${TAG}.tar.gz`);
const srcRoot = join(dl, `universal-pokemon-randomizer-zx-${TAG.slice(1)}`, 'src');
const gen = join(here, 'build', 'gen');
const JAVA_HOME = process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@21';

mkdirSync(dl, { recursive: true });
if (!existsSync(tarball)) {
  console.log(`downloading ${URL_}`);
  execFileSync('curl', ['-sfL', '-o', tarball, URL_]);
}
const sum = createHash('sha256').update(readFileSync(tarball)).digest('hex');
if (sum !== SHA256) throw new Error(`UPR ${TAG}: SHA-256 ${sum} – expected ${SHA256}`);
if (!existsSync(srcRoot)) execFileSync('tar', ['-xzf', tarball, '-C', dl]);

rmSync(join(here, 'build'), { recursive: true, force: true });
mkdirSync(gen, { recursive: true });

// ---- which sources: everything but the Swing GUI and the command line front end ----------------------------------
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const all = walk(srcRoot);
const skip = (p) => /com\/dabomstew\/pkrandom\/(newgui|cli)\//.test(p);
const javaFiles = all.filter((p) => p.endsWith('.java') && !skip(p));

// ---- patches -----------------------------------------------------------------------------------------------------
const files = new Map(javaFiles.map((p) => [relative(srcRoot, p), readFileSync(p, 'utf8')]));
const used = new Set();
function patch(file, from, to, times = 1) {
  const s = files.get(file);
  if (s == null) throw new Error(`patch: no ${file}`);
  const n = s.split(from).length - 1;
  if (n !== times) throw new Error(`patch ${file}: "${from.slice(0, 60)}…" found ${n}×, expected ${times}×`);
  files.set(file, s.split(from).join(to));
  used.add(file);
}
const P = 'com/dabomstew/pkrandom/';

// 1. HashMap/HashSet → JHashMap/JHashSet (the JDK's iteration order; TeaVM's own iterates differently)
for (const [f, s] of files) {
  if (!/\bHash(Map|Set)\b/.test(s)) continue;
  let t = s.replace(/^import java\.util\.Hash(Map|Set);\r?\n/gm, '')
    .replace(/\bjava\.util\.Hash(Map|Set)\b/g, 'souldew.compat.JHash$1')
    .replace(/\bHash(Map|Set)\b/g, 'JHash$1')
    .replace(/^(package [\w.]+;)/m, '$1\nimport souldew.compat.JHashMap;\nimport souldew.compat.JHashSet;');
  files.set(f, t);
}
// Collectors.toMap builds a java.util.HashMap: the same map, but a JHashMap (duplicate keys still throw)
for (const g of [3, 4, 5, 6, 7]) {
  patch(`${P}constants/Gen${g}Constants.java`, '.collect(Collectors.toMap(kv -> kv[0], kv -> kv[1]));',
    '.collect(Collectors.toMap(kv -> kv[0], kv -> kv[1], (a, b) -> { throw new IllegalStateException("Duplicate key " + a); }, JHashMap::new));');
}

// 2. java.util.Random → JRandom (the JDK's algorithms for nextInt(bound), nextBoolean, …)
patch(`${P}RandomSource.java`, 'new Random()', 'new souldew.compat.JRandom()', 4);

// 3. UPR's bundled files: Res instead of the class path
patch(`${P}FileFunctions.java`, 'FileFunctions.class.getResource("/com/dabomstew/pkrandom/config/" + filename) != null',
  'souldew.compat.Res.find("config/" + filename) != null');
patch(`${P}FileFunctions.java`, 'FileFunctions.class.getResourceAsStream("/com/dabomstew/pkrandom/config/" + filename)',
  'souldew.compat.Res.open("config/" + filename)');
patch(`${P}FileFunctions.java`, 'FileFunctions.class.getResourceAsStream("/com/dabomstew/pkrandom/patches/" + filename)',
  'souldew.compat.Res.open("patches/" + filename)');
// the jar's own folder (config files next to the jar would override the bundled ones – there are none)
patch(`${P}SysConstants.java`, `            File fh = Utils.getExecutionLocation().getParentFile();
            return fh.getAbsolutePath() + File.separator;`, '            return "/sd-no-root/";');
patch(`${P}Utils.java`, 'import com.dabomstew.pkrandom.newgui.NewRandomizerGUI;\n', '');
patch(`${P}Utils.java`, `        URL location = NewRandomizerGUI.class.getProtectionDomain().getCodeSource().getLocation();
        String file = location.getFile();
        String plusEncoded = file.replaceAll("\\\\+", "%2b");
        return new File(java.net.URLDecoder.decode(plusEncoded, "UTF-8"));`, '        throw new UnsupportedEncodingException("no jar here");');

// 4. ResourceBundle (log texts, code tweak names) → souldew.compat.Bundle (same Bundle.properties)
patch(`${P}MiscTweak.java`, 'import java.util.ResourceBundle;\n', '');
patch(`${P}MiscTweak.java`, 'private static final ResourceBundle bundle = ResourceBundle.getBundle("com/dabomstew/pkrandom/newgui/Bundle");',
  'private static final souldew.compat.Bundle bundle = souldew.compat.Bundle.INSTANCE;');
patch(`${P}Randomizer.java`, 'private final ResourceBundle bundle;', 'private final souldew.compat.Bundle bundle;');
patch(`${P}Randomizer.java`, 'public Randomizer(Settings settings, RomHandler romHandler, ResourceBundle bundle, boolean saveAsDirectory) {',
  'public Randomizer(Settings settings, RomHandler romHandler, souldew.compat.Bundle bundle, boolean saveAsDirectory) {');

// 5. DS ROMs: files stay in memory (UPR's choice when its temp folder isn't writable – the output is the same), and
//    writing the new ROM records "copy n bytes from the original" instead of moving them through JavaScript
//    (souldew.compat.Out: the shell assembles the file from the original and the changed parts)
patch(`${P}newnds/NDSRom.java`, '        tmpFolder.mkdir();\n        if (tmpFolder.canWrite()) {', '        if (!souldew.compat.Out.active() && tmpFolder.mkdir() && tmpFolder.canWrite()) {');
patch(`${P}newnds/NDSRom.java`, `    private void copy(RandomAccessFile from, RandomAccessFile to, int bytes) throws IOException {
`, `    private void copy(RandomAccessFile from, RandomAccessFile to, int bytes) throws IOException {
        if (souldew.compat.Out.copy(from, to, bytes)) return;
`);
// a changed-looking file that is byte for byte the original (UPR writes back every file it read) → also a copy
patch(`${P}newnds/NDSRom.java`, `                byte[] customContents = filesByID.get(fid).getOverrideContents();
                if (customContents != null) {
                    // copy custom
                    fNew.seek(offset_of_file);
                    fNew.write(customContents);`, `                byte[] customContents = filesByID.get(fid).getOverrideContents();
                if (customContents != null) {
                    // copy custom
                    fNew.seek(offset_of_file);
                    souldew.compat.Out.write(this.baseRom, fNew, customContents, readFromByteArr(fat, fid * 8, 4), readFromByteArr(fat, fid * 8 + 4, 4));`);
patch(`${P}newnds/NDSRom.java`, `                byte[] customContents = entry.getOverrideContents();
                if (customContents != null) {
                    // copy custom
                    fNew.seek(offset_of_file);
                    fNew.write(customContents);`, `                byte[] customContents = entry.getOverrideContents();
                if (customContents != null) {
                    // copy custom
                    fNew.seek(offset_of_file);
                    souldew.compat.Out.write(this.baseRom, fNew, customContents, readFromByteArr(fat, fid * 8, 4), readFromByteArr(fat, fid * 8 + 4, 4));`);

// 6. what SoulLinkBridge reached by reflection: Settings fields (package-private for the generated setter table),
//    and two helpers inside the Gen 4/5 handlers with the bridge's exact logic
{
  const f = `${P}Settings.java`;
  const s = files.get(f);
  let n = 0;
  files.set(f, s.replace(/^(    )private (?!static\b)(?!class\b)(?!enum\b)([\w<>[\], .]+ \w+( = [^;]+)?;.*)$/gm, (m, a, b) => {
    n++;
    return a + b;
  }));
  if (n < 149) throw new Error(`Settings: only ${n} fields opened`);
}
patch(`${P}romhandlers/Gen4RomHandler.java`, `    private static class ScriptEntry {`, `    /**
     * souldew (was reflection in SoulLinkBridge.sanitizeMarillCryScripts): randomizeIntroPokemon() always rewrites
     * Marill's cry id at hardcoded script offsets; in hacks some of those offsets hold other script bytes, so only
     * entries that really contain Marill (#183) stay. Returns how many were removed.
     */
    public int sdSanitizeMarillCryScripts() {
        int removed = 0;
        List<ScriptEntry> list = romEntry == null ? null : romEntry.marillCryScriptEntries;
        NARCArchive narc = scriptNarc;
        if (list == null || narc == null) return 0;
        java.util.Iterator<ScriptEntry> it = list.iterator();
        while (it.hasNext()) {
            ScriptEntry se = it.next();
            int file = se.scriptFile;
            int off = se.scriptOffset;
            byte[] data = file < narc.files.size() ? narc.files.get(file) : null;
            boolean ok = data != null && off + 1 < data.length && ((data[off] & 0xFF) | ((data[off + 1] & 0xFF) << 8)) == 183;
            if (!ok) {
                it.remove();
                removed++;
            }
        }
        return removed;
    }

    private static class ScriptEntry {`);
patch(`${P}romhandlers/Gen5RomHandler.java`, `    private NARCArchive pokeNarc, moveNarc, stringsNarc, storyTextNarc, scriptNarc, shopNarc;`,
  `    private NARCArchive pokeNarc, moveNarc, stringsNarc, storyTextNarc, scriptNarc, shopNarc;

    /**
     * souldew (was reflection in SoulLinkBridge.SafeGen5RomHandler.restoreFairy): UPR wrote Fairy as 0 (Normal) –
     * put byte 17 back where the data in memory says Fairy.
     */
    public void sdRestoreFairy(NARCArchive narc, int fairyByte) {
        if (narc == moveNarc) {
            for (int i = 1; i < moves.length && i < narc.files.size(); i++) {
                if (moves[i] != null && moves[i].type == Type.FAIRY) narc.files.get(i)[0] = (byte) fairyByte;
            }
        } else if (narc == pokeNarc) {
            int formeOffset = Gen5Constants.getFormeOffset(romEntry.romType);
            for (int i = 1; i < pokes.length; i++) {
                Pokemon p = pokes[i];
                int file = i <= Gen5Constants.pokemonCount ? i : i + formeOffset;
                if (p == null || file >= narc.files.size()) continue;
                byte[] d = narc.files.get(file);
                if (p.primaryType == Type.FAIRY) d[6] = (byte) fairyByte;
                if (p.secondaryType == Type.FAIRY || (p.secondaryType == null && p.primaryType == Type.FAIRY)) d[7] = (byte) fairyByte;
            }
        }
    }`);

// 7. what TeaVM's class library lacks: java.util.Scanner (only hasNextLine/nextLine are used), Character.UnicodeBlock
//    (only "is this char in any block" – the JDK 17 table, see souldew.compat.LineScanner/UBlock), System.exit in the
//    BLZ compressor's command-line error path (never reached from UPR)
for (const [f, s] of files) {
  if (!/\bScanner\b/.test(s)) continue;
  files.set(f, s.replace(/^import java\.util\.Scanner;\r?\n/gm, '').replace(/\bnew Scanner\(/g, 'new souldew.compat.LineScanner(').replace(/\bScanner (\w+) =/g, 'souldew.compat.LineScanner $1 ='));
  used.add(f);
}
patch('pptxt/PPTxtHandler.java', 'Character.UnicodeBlock.of(encText.get(i).get(j).get(k)) != null', 'souldew.compat.UBlock.defined(encText.get(i).get(j).get(k))');
patch('cuecompressors/BLZCoder.java', '        System.out.print(text);\n        System.exit(0);', '        throw new IllegalStateException(text);');

// 8. BLZ compression of DS code through souldew.compat.Blz (the phone swaps in a typed-array port, web/rando/blz.js)
patch(`${P}newnds/NDSRom.java`, 'newARM9 = new BLZCoder(null).BLZ_EncodePub(newARM9, true, false, "arm9.bin");',
  'newARM9 = souldew.compat.Blz.encode(newARM9, true, false, "arm9.bin");');
patch(`${P}newnds/NDSY9Entry.java`, 'buf = new BLZCoder(null).BLZ_EncodePub(buf, false, false, "overlay " + overlay_id);',
  'buf = souldew.compat.Blz.encode(buf, false, false, "overlay " + overlay_id);');

// ---- write the sources, the data files ---------------------------------------------------------------------------
for (const [f, s] of files) {
  mkdirSync(dirname(join(gen, f)), { recursive: true });
  writeFileSync(join(gen, f), s);
}
const res = all.filter((p) => !p.endsWith('.java') && /com\/dabomstew\/pkrandom\/(config|patches)\//.test(p))
  .concat([join(srcRoot, P, 'newgui', 'Bundle.properties')]);
const parts = [];
const head = Buffer.alloc(4);
head.writeUInt32LE(res.length);
parts.push(head);
for (const p of res) {
  const name = Buffer.from(relative(join(srcRoot, P), p));
  const data = readFileSync(p);
  const h = Buffer.alloc(6);
  h.writeUInt16LE(name.length, 0);
  h.writeUInt32LE(data.length, 2);
  parts.push(h, name, data);
}
writeFileSync(join(here, 'build', 'upr-res.bin'), Buffer.concat(parts));

// ---- generated tables (the bridge's reflection, resolved at build time) --------------------------------------------
const jvm = join(here, 'build', 'jvm');
mkdirSync(jvm, { recursive: true });
const javac = join(JAVA_HOME, 'bin', 'javac');
const opts = ['-nowarn', '-encoding', 'UTF-8', '--release', '11', '-d', jvm, '-cp', jvm];
const javacList = (name, list) => {
  writeFileSync(join(here, 'build', name), list.join('\n'));
  execFileSync(javac, [...opts, `@${join(here, 'build', name)}`], { stdio: ['ignore', 'ignore', 'inherit'] });
};
// pass 1: UPR + compat + the table generator; pass 2 (after the tables exist): the bridge and its JVM test entry
javacList('javac1.txt', [...walk(gen), ...walk(join(here, 'src', 'souldew', 'compat')), join(here, 'src', 'souldew', 'rando', 'GenTables.java')].filter((p) => p.endsWith('.java')));
execFileSync(join(JAVA_HOME, 'bin', 'java'), ['-cp', jvm, 'souldew.rando.GenTables', join(gen, P, 'SoulLinkTables.java'), join(here, 'build', 'upr-res.bin')], { stdio: 'inherit' });
javacList('javac2.txt', [join(gen, P, 'SoulLinkTables.java'), ...['Bridge', 'SafeGen4RomHandler', 'SafeGen5RomHandler', 'JvmMain'].map((c) => join(here, 'src', 'souldew', 'rando', `${c}.java`))]);
console.log(`UPR ${TAG}: ${files.size} sources (${used.size} patched), ${res.length} data files → randomizer/build`);
