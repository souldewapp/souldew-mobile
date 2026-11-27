package souldew.rando;

import com.dabomstew.pkrandom.constants.Gen5Constants;
import com.dabomstew.pkrandom.newnds.NARCArchive;
import com.dabomstew.pkrandom.pokemon.Move;
import com.dabomstew.pkrandom.pokemon.Pokemon;
import com.dabomstew.pkrandom.pokemon.StaticEncounter;
import com.dabomstew.pkrandom.pokemon.Type;
import com.dabomstew.pkrandom.romhandlers.Gen5RomHandler;

import java.util.ArrayList;
import java.util.List;

/**
 * Desktop SoulLinkBridge.SafeGen5RomHandler, unchanged in behaviour: Gen 5 hacks (Blaze Black 2 Redux, …) add Fairy
 * as type byte 17 – read as Fairy, the Gen 6 chart for such a ROM, written back as 17; statics whose scripts the
 * hack rewrote are treated as unavailable.
 */
public class SafeGen5RomHandler extends Gen5RomHandler {
    static final int FAIRY_BYTE = 17;
    boolean staticsBroken;
    boolean fairy;

    public SafeGen5RomHandler(java.util.Random random) {
        super(random);
    }

    static void enableFairyByte() {
        if (Gen5Constants.typeTable.length > FAIRY_BYTE && Gen5Constants.typeTable[FAIRY_BYTE] == null) {
            Gen5Constants.typeTable[FAIRY_BYTE] = Type.FAIRY;
        }
    }

    void probe() {
        for (Move m : getMoves()) if (m != null && m.type == Type.FAIRY) fairy = true;
        for (Pokemon p : getPokemonInclFormes()) {
            if (p != null && (p.primaryType == Type.FAIRY || p.secondaryType == Type.FAIRY)) fairy = true;
        }
        if (fairy) Bridge.warn("This ROM hack adds the Fairy type - kept as it is, with the Gen 6 type chart for the randomizer's choices");
        try {
            List<StaticEncounter> list = super.getStaticPokemon();
            for (StaticEncounter se : list) if (se == null || se.pkmn == null) throw new IllegalStateException("empty static");
        } catch (RuntimeException e) {
            staticsBroken = true;
        }
    }

    @Override
    public boolean isEffectivenessUpdated() {
        return fairy || super.isEffectivenessUpdated();
    }

    @Override
    public boolean typeInGame(Type type) {
        if (type == Type.FAIRY) return fairy;
        return super.typeInGame(type);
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

    @Override
    public List<Integer> getSensibleHeldItemsFor(com.dabomstew.pkrandom.pokemon.TrainerPokemon tp, boolean consumableOnly, List<Move> moves, int[] pokeMoves) {
        try {
            return super.getSensibleHeldItemsFor(tp, consumableOnly, moves, pokeMoves);
        } catch (RuntimeException e) {
            return consumableOnly ? getAllConsumableHeldItems() : getAllHeldItems();
        }
    }

    @Override
    public void writeNARC(String name, NARCArchive narc) throws java.io.IOException {
        if (fairy) sdRestoreFairy(narc, FAIRY_BYTE);
        super.writeNARC(name, narc);
    }
}
