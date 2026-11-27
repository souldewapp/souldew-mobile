package souldew.compat;

import java.util.AbstractSet;
import java.util.Collection;
import java.util.Iterator;
import java.util.Set;

/** java.util.HashSet with the JDK's sizing on top of {@link JHashMap} – iterates in the JDK's order. */
public class JHashSet<E> extends AbstractSet<E> implements Set<E>, Cloneable, java.io.Serializable {
    private static final Object PRESENT = new Object();
    private JHashMap<E, Object> map;

    public JHashSet() {
        map = new JHashMap<>();
    }

    public JHashSet(Collection<? extends E> c) {
        map = new JHashMap<>(Math.max((int) (c.size() / .75f) + 1, 16));
        addAll(c);
    }

    public JHashSet(int initialCapacity, float loadFactor) {
        map = new JHashMap<>(initialCapacity, loadFactor);
    }

    public JHashSet(int initialCapacity) {
        map = new JHashMap<>(initialCapacity);
    }

    @Override
    public Iterator<E> iterator() {
        return map.keySet().iterator();
    }

    @Override
    public int size() {
        return map.size();
    }

    @Override
    public boolean isEmpty() {
        return map.isEmpty();
    }

    @Override
    public boolean contains(Object o) {
        return map.containsKey(o);
    }

    @Override
    public boolean add(E e) {
        return map.put(e, PRESENT) == null;
    }

    @Override
    public boolean remove(Object o) {
        return map.remove(o) == PRESENT;
    }

    @Override
    public void clear() {
        map.clear();
    }

    @Override
    @SuppressWarnings("unchecked")
    public Object clone() {
        JHashSet<E> s = new JHashSet<>();
        s.map = (JHashMap<E, Object>) map.clone();
        return s;
    }
}
