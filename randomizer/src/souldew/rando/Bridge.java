package souldew.rando;

import com.dabomstew.pkrandom.FileFunctions;
import com.dabomstew.pkrandom.MiscTweak;
import com.dabomstew.pkrandom.RandomSource;
import com.dabomstew.pkrandom.Randomizer;
import com.dabomstew.pkrandom.Settings;
import com.dabomstew.pkrandom.SoulLinkTables;
import com.dabomstew.pkrandom.pokemon.Encounter;
import com.dabomstew.pkrandom.pokemon.EncounterSet;
import com.dabomstew.pkrandom.pokemon.Evolution;
import com.dabomstew.pkrandom.pokemon.Pokemon;
import com.dabomstew.pkrandom.pokemon.StaticEncounter;
import com.dabomstew.pkrandom.pokemon.Type;
import com.dabomstew.pkrandom.romhandlers.Gen1RomHandler;
import com.dabomstew.pkrandom.romhandlers.Gen2RomHandler;
import com.dabomstew.pkrandom.romhandlers.Gen3RomHandler;
import com.dabomstew.pkrandom.romhandlers.Gen4RomHandler;
import com.dabomstew.pkrandom.romhandlers.Gen5RomHandler;
import com.dabomstew.pkrandom.romhandlers.RomHandler;
import souldew.compat.Bundle;
import souldew.compat.JvmIdentity;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The desktop's tools/upr-bridge/SoulLinkBridge.java for the phone: the same steps in the same order (load the ROM
 * with the safe Gen 4/5 handlers, read key=value settings, tweakForRom, randomize with a fixed seed, export the data
 * the tracker needs), without reflection (SoulLinkTables) and with results returned instead of printed.
 * File paths go through java.io – on the phone a virtual file system (JsVfs), on the JVM real files (JvmMain).
 */
public final class Bridge {
    private Bridge() {
    }

    private static final List<String> warnings = new ArrayList<>();
    /** Optional progress callback: phase names "load", "randomize", "save", "export". */
    public static java.util.function.Consumer<String> progress;

    static void warn(String w) {
        warnings.add(w);
    }

    private static void phase(String p) {
        if (progress != null) progress.accept(p);
    }

    static RomHandler load(String path) throws Exception {
        java.util.Random random = RandomSource.instance();
        RomHandler handler = null;
        int gen = 0;
        if (new Gen4RomHandler.Factory().isLoadable(path)) {
            handler = new SafeGen4RomHandler(random);
            gen = 4;
        } else if (new Gen5RomHandler.Factory().isLoadable(path)) {
            SafeGen5RomHandler.enableFairyByte();
            handler = new SafeGen5RomHandler(random);
            gen = 5;
        } else {
            RomHandler.Factory[] factories = {new Gen1RomHandler.Factory(), new Gen2RomHandler.Factory(), new Gen3RomHandler.Factory()};
            for (int i = 0; i < factories.length; i++) {
                if (factories[i].isLoadable(path)) {
                    handler = factories[i].create(random);
                    gen = i + 1;
                    break;
                }
            }
        }
        if (handler == null) {
            throw new IllegalArgumentException("ROM is not supported by Universal Pokemon Randomizer ZX (Gen 1-5): " + path);
        }
        JvmIdentity.useGeneration(gen, Type.class);
        if (!handler.loadRom(path)) {
            throw new IllegalStateException("UPR could not load the ROM");
        }
        if (handler instanceof SafeGen4RomHandler) ((SafeGen4RomHandler) handler).probeStatics();
        if (handler instanceof SafeGen5RomHandler) ((SafeGen5RomHandler) handler).probe();
        return handler;
    }

    /** The bridge's `info` command → its @@JSON object (or {"error": …}). */
    public static String info(String rom) {
        warnings.clear();
        try {
            RomHandler h = load(rom);
            StringBuilder sb = new StringBuilder("{");
            sb.append("\"romName\":").append(json(h.getROMName())).append(',');
            sb.append("\"romCode\":").append(json(h.getROMCode())).append(',');
            sb.append("\"valid\":").append(h.isRomValid()).append(',');
            sb.append("\"generation\":").append(h.generationOfPokemon()).append(',');
            sb.append("\"pokemonCount\":").append(h.getPokemon().size() - 1).append(',');
            boolean safe4 = h instanceof SafeGen4RomHandler;
            boolean statics5Broken = h instanceof SafeGen5RomHandler && ((SafeGen5RomHandler) h).staticsBroken;
            sb.append("\"introScriptFixes\":").append(safe4 ? ((SafeGen4RomHandler) h).marillEntriesRemoved : 0).append(',');
            sb.append("\"staticsSupported\":").append(safe4 ? !((SafeGen4RomHandler) h).staticsBroken : !statics5Broken && h.canChangeStaticPokemon()).append(',');
            sb.append("\"fairyInGame\":").append(h.typeInGame(Type.FAIRY)).append(',');
            int available = h.miscTweaksAvailable();
            sb.append("\"miscTweaks\":[");
            boolean first = true;
            for (MiscTweak mt : MiscTweak.allTweaks) {
                if ((available & mt.getValue()) != 0) {
                    if (!first) sb.append(',');
                    first = false;
                    sb.append(json(SoulLinkTables.tweakName(mt)));
                }
            }
            sb.append("],\"starters\":[");
            first = true;
            for (Pokemon p : h.getStarters()) {
                if (!first) sb.append(',');
                first = false;
                sb.append(json(p.fullName()));
            }
            sb.append("],\"warnings\":").append(jsonList(warnings)).append('}');
            return sb.toString();
        } catch (Throwable t) {
            return errorJson(t);
        }
    }

    public static String fields() {
        return SoulLinkTables.FIELDS_JSON;
    }

    static Settings readSettings(String text) throws Exception {
        Map<String, String> props = new LinkedHashMap<String, String>();
        for (String raw : text.split("\r\n|\r|\n")) {
            String line = raw.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            int eq = line.indexOf('=');
            if (eq < 0) continue;
            props.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
        }
        Settings s;
        String base = props.remove("@base");
        if (base != null && !base.isEmpty()) {
            s = Settings.fromString(base);
        } else {
            s = new Settings();
            SoulLinkTables.fillDefaults(s);
        }
        String tweaks = props.remove("@miscTweaks");
        if (tweaks != null) {
            int value = 0;
            for (String name : tweaks.split(",")) {
                name = name.trim();
                if (name.isEmpty()) continue;
                value |= SoulLinkTables.tweak(name).getValue();
            }
            s.setCurrentMiscTweaks(value);
        }
        for (Map.Entry<String, String> e : props.entrySet()) {
            int r = SoulLinkTables.set(s, e.getKey(), e.getValue());
            if (r < 0) warn("Unknown setting ignored: " + e.getKey());
            else if (r > 0) warn("Unsupported setting type for " + e.getKey());
        }
        return s;
    }

    /**
     * The bridge's `randomize` command. Writes the ROM to {@code out} and returns
     * {"settingsString", "check", "warnings", "log", "data"} – or {"error": …} like the bridge's @@ERROR line.
     */
    public static String randomize(String rom, String out, String settingsText, long seed) {
        warnings.clear();
        try {
            Settings settings = readSettings(settingsText);
            settings.setCustomNames(FileFunctions.getCustomNames());
            phase("load");
            RomHandler h = load(rom);
            settings.setRomName(h.getROMName());
            boolean staticsBroken = (h instanceof SafeGen4RomHandler && ((SafeGen4RomHandler) h).staticsBroken)
                || (h instanceof SafeGen5RomHandler && ((SafeGen5RomHandler) h).staticsBroken);
            if (staticsBroken && settings.getStaticPokemonMod() != Settings.StaticPokemonMod.UNCHANGED) {
                SoulLinkTables.set(settings, "staticPokemonMod", "UNCHANGED");
                warn("Static Pokemon cannot be randomized in this ROM hack (scripts differ from vanilla) - left unchanged");
            }
            Settings.TweakForROMFeedback fb = settings.tweakForRom(h);
            if (fb.isChangedStarter()) warn("Custom starters were adjusted for this ROM");
            if (fb.isRemovedCodeTweaks()) warn("Some code tweaks are not supported by this ROM and were removed");
            String settingsString = settings.toString();

            phase("randomize");
            ByteArrayOutputStream logBytes = new ByteArrayOutputStream();
            PrintStream log = new PrintStream(logBytes, true, "UTF-8");
            int check = new Randomizer(settings, h, Bundle.INSTANCE, false).randomize(out, log, seed);
            log.close();
            phase("export");
            String data = exportData(h, settings, seed, check);
            return "{\"settingsString\":" + json(settingsString) + ",\"check\":" + check + ",\"warnings\":" + jsonList(warnings)
                + ",\"log\":" + json(new String(logBytes.toByteArray(), "UTF-8")) + ",\"data\":" + data + "}";
        } catch (Throwable t) {
            return errorJson(t);
        }
    }

    private static String errorJson(Throwable t) {
        StringBuilder trace = new StringBuilder();
        for (StackTraceElement el : t.getStackTrace()) {
            if (trace.length() > 4000) break;
            trace.append(el).append('\n');
        }
        return "{\"error\":" + json(String.valueOf(t)) + ",\"trace\":" + json(trace.toString()) + ",\"warnings\":" + jsonList(warnings) + "}";
    }

    static String exportData(RomHandler h, Settings settings, long seed, int check) {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"seed\":").append(json(String.valueOf(seed))).append(',');
        sb.append("\"checkValue\":").append(check).append(',');
        sb.append("\"settingsString\":").append(json(settings.toString())).append(',');
        sb.append("\"romName\":").append(json(h.getROMName())).append(',');
        sb.append("\"pokemon\":[");
        List<Pokemon> list = h.getPokemonInclFormes();
        boolean first = true;
        for (Pokemon p : list) {
            if (p == null) continue;
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"id\":").append(p.number)
              .append(",\"name\":").append(json(p.fullName()))
              .append(",\"forme\":").append(p.formeNumber)
              .append(",\"types\":[").append(json(p.primaryType == null ? null : p.primaryType.name()));
            if (p.secondaryType != null) sb.append(',').append(json(p.secondaryType.name()));
            sb.append("],\"stats\":[").append(p.hp).append(',').append(p.attack).append(',').append(p.defense)
              .append(',').append(p.spatk).append(',').append(p.spdef).append(',').append(p.speed).append(']')
              .append(",\"abilities\":[").append(json(h.abilityName(p.ability1))).append(',')
              .append(json(h.abilityName(p.ability2))).append(',').append(json(p.ability3 > 0 ? h.abilityName(p.ability3) : "")).append(']')
              .append(",\"catchRate\":").append(p.catchRate)
              .append(",\"evolvesTo\":[");
            boolean f2 = true;
            for (Evolution e : p.evolutionsFrom) {
                if (!f2) sb.append(',');
                f2 = false;
                sb.append("{\"to\":").append(e.to.number).append(",\"method\":").append(json(e.type.name()))
                  .append(",\"param\":").append(e.extraInfo).append('}');
            }
            sb.append("],\"evolvesFrom\":[");
            f2 = true;
            for (Evolution e : p.evolutionsTo) {
                if (!f2) sb.append(',');
                f2 = false;
                sb.append(e.from.number);
            }
            sb.append("]}");
        }
        sb.append("],\"starters\":[");
        first = true;
        for (Pokemon p : h.getStarters()) {
            if (!first) sb.append(',');
            first = false;
            sb.append(p.number);
        }
        sb.append("],\"encounters\":[");
        first = true;
        List<EncounterSet> sets = new ArrayList<EncounterSet>();
        try {
            sets = h.getEncounters(true);
        } catch (Exception ignored) {
            // as on the desktop: no encounters for this ROM
        }
        for (EncounterSet es : sets) {
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"area\":").append(json(es.displayName)).append(",\"rate\":").append(es.rate).append(",\"slots\":[");
            boolean f2 = true;
            for (Encounter enc : es.encounters) {
                if (enc.pokemon == null) continue;
                if (!f2) sb.append(',');
                f2 = false;
                sb.append('[').append(enc.pokemon.number).append(',').append(enc.level).append(',')
                  .append(Math.max(enc.level, enc.maxLevel)).append(']');
            }
            sb.append("]}");
        }
        sb.append("],\"statics\":[");
        first = true;
        List<StaticEncounter> statics = new ArrayList<StaticEncounter>();
        try {
            statics = h.getStaticPokemon();
        } catch (Exception ignored) {
            // as on the desktop
        }
        for (StaticEncounter se : statics) {
            if (se.pkmn == null) continue;
            if (!first) sb.append(',');
            first = false;
            sb.append('[').append(se.pkmn.number).append(',').append(se.level).append(']');
        }
        sb.append("]}");
        return sb.toString();
    }

    static String jsonList(List<String> list) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(json(list.get(i)));
        }
        return sb.append(']').toString();
    }

    static String json(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        String hex = Integer.toHexString(c);
                        sb.append("\\u");
                        for (int k = hex.length(); k < 4; k++) sb.append('0');
                        sb.append(hex);
                    } else {
                        sb.append(c);
                    }
            }
        }
        return sb.append('"').toString();
    }
}
