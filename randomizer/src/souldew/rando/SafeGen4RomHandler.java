package souldew.rando;

import com.dabomstew.pkrandom.pokemon.StaticEncounter;
import com.dabomstew.pkrandom.romhandlers.Gen4RomHandler;

import java.util.ArrayList;
import java.util.List;

/**
 * Desktop SoulLinkBridge.SafeGen4RomHandler, unchanged in behaviour: ROM hacks rewrite event scripts, so UPR's
 * hardcoded static-encounter script offsets can point past the end of a file (Definitive HeartGold) – detected once,
 * statics are then treated as unavailable; Marill cry entries that don't hold Marill are dropped.
 */
public class SafeGen4RomHandler extends Gen4RomHandler {
    boolean staticsBroken;
    int marillEntriesRemoved;

    public SafeGen4RomHandler(java.util.Random random) {
        super(random);
    }

    void probeStatics() {
        try {
            super.getStaticPokemon();
        } catch (RuntimeException e) {
            staticsBroken = true;
        }
        try {
            marillEntriesRemoved += sdSanitizeMarillCryScripts();
        } catch (Exception e) {
            Bridge.warn("Could not validate intro script offsets: " + e);
        }
    }

    @Override
    public List<StaticEncounter> getStaticPokemon() {
        if (staticsBroken) return new ArrayList<StaticEncounter>();
        return super.getStaticPokemon();
    }

    @Override
    public boolean setStaticPokemon(List<StaticEncounter> statics) {
        if (staticsBroken) return true;
        return super.setStaticPokemon(statics);
    }

    @Override
    public boolean canChangeStaticPokemon() {
        return !staticsBroken && super.canChangeStaticPokemon();
    }
}
