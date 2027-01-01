package org.bmsarchiver.unpack;

import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Takes the chosen kinds of files out of archives, into ZIP files, folders, or both. */
public class Packer {
    /** Where the results go. Names that are taken get a number, so nothing is ever replaced. */
    public interface Store {
        /** A new ZIP file. */
        Out zip(String name) throws IOException;

        /** A new folder for songs; `Out.file` makes the files in it. */
        Out folder(String name) throws IOException;
    }

    public interface Out {
        /** For a ZIP file, the file itself, and `path` is not used. */
        OutputStream file(String path) throws IOException;

        String name();

        void done() throws IOException;

        void discard();
    }

    public interface Listener {
        void progress(int source, long done, long total);
    }

    public static class Source {
        public final String name;
        public final Archive archive;
        public String result; // after the work: null, or what went wrong
        public int taken;

        public Source(String name, Archive archive) {
            this.name = name;
            this.archive = archive;
        }

        boolean[] wanted(boolean[] kinds) {
            boolean[] out = new boolean[archive.entries.size()];
            for (int i = 0; i < out.length; i++) {
                int kind = Paths.kindOf(archive.entries.get(i).path);
                out[i] = kind >= 0 && kind < Paths.KINDS && kinds[kind];
            }
            return out;
        }

        long size(boolean[] wanted) {
            long sum = 0;
            for (int i = 0; i < wanted.length; i++) if (wanted[i]) sum += Math.max(0, archive.entries.get(i).size);
            return sum;
        }
    }

    // Nanoki reads a ZIP file into memory as a whole, and at most 65,534 files in one.
    static final long MOST_BYTES = 1000000000L;
    static final int MOST_FILES = 65000;

    private final Store store;
    private final Listener listener;
    private volatile boolean stopped;
    private volatile Archive current;
    private ZipOutputStream zip;
    private Out zipFile;
    private long zipBytes;
    private int zipFiles;
    private Set<String> zipFolders = new HashSet<String>();
    public final List<String> made = new ArrayList<String>(); // what was made: "zip NAME" or "folder NAME"

    public Packer(Store store, Listener listener) {
        this.store = store;
        this.listener = listener;
    }

    public void stop() {
        stopped = true;
        Archive now = current;
        if (now != null) now.stop();
    }

    /** `together`: the name of the one ZIP file for everything, or null for one per archive. */
    public void run(List<Source> sources, boolean[] kinds, boolean zips, String together, boolean folders) throws IOException {
        long total = 0, done = 0;
        for (Source source : sources) total += source.size(source.wanted(kinds));
        try {
            for (int i = 0; i < sources.size(); i++) {
                Source source = sources.get(i);
                if (stopped) throw new Archive.Problem("stopped");
                boolean[] wanted = source.wanted(kinds);
                int count = 0;
                for (boolean one : wanted) if (one) count++;
                long size = source.size(wanted);
                if (count == 0) {
                    source.result = "nothing of that kind is inside";
                    continue;
                }
                one(i, source, wanted, count, size, zips, together, folders, done, total);
                done += size;
            }
            closeZip();
        } finally {
            if (zip != null) { // stopped or failed
                zip = null;
                zipFile.discard();
            }
        }
    }

    private void closeZip() throws IOException {
        if (zip == null) return;
        zip.close();
        zipFile.done();
        made.add("zip " + zipFile.name());
        zip = null;
    }

    private void one(final int index, final Source source, boolean[] wanted, int count, long size, boolean zips, String together,
            boolean folders, final long before, final long total) throws IOException {
        List<String> paths = new ArrayList<String>();
        final List<Archive.Entry> entries = source.archive.entries;
        for (int i = 0; i < wanted.length; i++) if (wanted[i]) paths.add(entries.get(i).path);
        final String shared = Paths.sharedFolder(paths);
        String stem = Paths.cleanName(Paths.stem(source.name));
        if (stem.isEmpty()) stem = "Songs";
        String top = shared.isEmpty() ? stem : shared.substring(0, shared.length() - 1);
        if (zips) {
            if (zip != null && (together == null || zipBytes + size > MOST_BYTES || zipFiles + count > MOST_FILES)) closeZip();
            if (zip == null) {
                zipFile = store.zip((together == null ? stem : together) + ".zip");
                zip = new ZipOutputStream(zipFile.file(null));
                zipBytes = zipFiles = 0;
                zipFolders.clear();
            }
            zipBytes += size;
            zipFiles += count;
        }
        String inZip = top;
        for (int n = 2; zips && !zipFolders.add(inZip.toLowerCase(Locale.ROOT)); n++) inZip = top + " (" + n + ")";
        final Out folder = folders ? store.folder(top) : null;
        final String zipTop = inZip + "/";
        final Set<String> used = new HashSet<String>();
        boolean kept = false;
        current = source.archive;
        try {
            source.archive.read(wanted, new Archive.Reader() {
                private OutputStream out;
                private long done = before, told;

                @Override
                public void begin(int entry) throws IOException {
                    String path = entries.get(entry).path.substring(shared.length());
                    String stem = Paths.stem(path), end = path.substring(stem.length());
                    for (int n = 2; !used.add(path.toLowerCase(Locale.ROOT)); n++) path = stem + " (" + n + ")" + end;
                    if (zip != null) {
                        String kind = Paths.ending(path);
                        boolean packs = Paths.kindOf(path) == Paths.CHART || kind.equals("wav") || kind.equals("bmp") || kind.equals("txt");
                        zip.setLevel(packs ? 3 : 0); // the rest is compressed already
                        zip.putNextEntry(new ZipEntry(zipTop + path));
                    }
                    if (folder != null) out = folder.file(path);
                }

                @Override
                public void data(byte[] bytes, int length) throws IOException {
                    if (zip != null) zip.write(bytes, 0, length);
                    if (out != null) out.write(bytes, 0, length);
                    done += length;
                    if (done - told > 500000) listener.progress(index, told = done, total);
                }

                @Override
                public void end(String broken) throws IOException {
                    if (zip != null) zip.closeEntry();
                    if (out != null) out.close();
                    out = null;
                    if (broken == null) source.taken++;
                    else source.result = "some files are damaged";
                }
            });
            kept = true;
        } catch (Archive.Problem problem) {
            if (stopped) throw problem;
            source.result = problem.getMessage();
            kept = source.taken > 0; // what came before the damage may still be of use
            if (zip != null) zip.closeEntry();
        } finally {
            current = null;
            if (folder != null) {
                if (kept) {
                    folder.done();
                    made.add("folder " + folder.name());
                } else {
                    folder.discard();
                }
            }
        }
        if (zips && together == null) {
            if (kept) {
                closeZip();
            } else {
                zip = null;
                zipFile.discard();
            }
        }
    }

    public static boolean[] kinds(int... chosen) {
        boolean[] out = new boolean[Paths.KINDS];
        for (int kind : chosen) out[kind] = true;
        return out;
    }
}
