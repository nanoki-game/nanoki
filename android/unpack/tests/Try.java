import java.io.*; import java.nio.channels.FileChannel; import java.util.*;
import org.bmsarchiver.unpack.*;

/** Takes archives apart as the app does, into a folder of this computer: Try PROGRAM OUT zip|folder|both|one KINDS ARCHIVE… */
public class Try {
    public static void main(String[] a) throws Exception {
        final File out = new File(a[1]);
        boolean[] kinds = new boolean[5];
        for (char c : a[3].toCharArray()) kinds[c - '0'] = true;
        List<Packer.Source> all = new ArrayList<>();
        for (int i = 4; i < a.length; i++) {
            Archive one = new Archive(a[0], FileChannel.open(java.nio.file.Paths.get(a[i])));
            String name = new File(a[i]).getName();
            try { one.list(); } catch (Archive.Problem p) { System.out.println(name + ": " + p.getMessage()); continue; }
            int[] n = new int[6]; for (Archive.Entry e : one.entries) { int k = org.bmsarchiver.unpack.Paths.kindOf(e.path); if (k >= 0) n[k]++; }
            System.out.println(name + " has " + Arrays.toString(n)); all.add(new Packer.Source(name, one));
        }
        Packer p = new Packer(new Packer.Store() {
            Packer.Out at(final File top, final boolean zip) { return new Packer.Out() {
                public OutputStream file(String path) throws IOException { File f = zip ? top : new File(top, path); f.getParentFile().mkdirs(); if (f.exists()) throw new IOException("exists " + f); return new BufferedOutputStream(new FileOutputStream(f)); }
                public String name() { return top.getName(); } public void done() {} public void discard() { System.out.println("discard " + top.getName()); } }; }
            File free(String d, String n) { File f = new File(out, d + "/" + n); for (int i = 2; f.exists(); i++) f = new File(out, d + "/" + n + " (" + i + ")"); return f; }
            public Packer.Out zip(String n) { return at(free("zip", n), true); }
            public Packer.Out folder(String n) { File f = free("folder", n); f.mkdirs(); return at(f, false); }
        }, new Packer.Listener() { public void progress(int s, long d, long t) {} });
        String m = a[2]; p.run(all, kinds, !m.equals("folder"), m.equals("one") ? "All" : null, m.equals("folder") || m.equals("both"));
        for (Packer.Source s : all) System.out.println(s.name + " -> " + s.taken + (s.result == null ? "" : ", " + s.result));
        System.out.println(p.made);
    }
}
