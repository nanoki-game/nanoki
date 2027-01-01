package org.bmsarchiver.unpack;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.List;

/**
 * Takes an archive apart into a folder of the app, for the time of an import: files of 7z and RAR archives cannot be read one by
 * one, because many are packed as one block. They are named by numbers, so no name from an archive reaches the disk.
 */
public class Unpacker {
    public interface Listener {
        void progress(int percent);
    }

    public static class Result {
        public final int id;
        public final List<String> paths = new ArrayList<String>();
        public final List<Long> sizes = new ArrayList<Long>();
        public String problem; // null, or why some files are missing

        Result(int id) {
            this.id = id;
        }
    }

    static final long SPARE = 100000000; // bytes that stay free on the device

    private final File folder;
    private int lastId, stoppedId; // guarded by this object
    private volatile Archive current;

    /** `folder`: only for this; all in it is deleted. */
    public Unpacker(File folder) {
        this.folder = folder;
        clear();
    }

    public File file(int id, int number) {
        return new File(folder, id + "/" + number);
    }

    /** The number of a new run. After clear() it is no longer wanted. */
    public synchronized int begin() {
        return ++lastId;
    }

    public synchronized boolean isWanted(int id) {
        return id > stoppedId;
    }

    /** Stop, and delete all that was taken out. */
    public synchronized void clear() {
        stoppedId = lastId;
        Archive now = current;
        if (now != null) now.stop();
        delete(folder);
    }

    private static void delete(File one) {
        File[] inside = one.listFiles();
        if (inside != null) for (File file : inside) delete(file);
        one.delete();
    }

    /** All that a song can need. `videos`: these too. */
    public Result run(final int id, String program, FileChannel file, boolean videos, final Listener listener) throws IOException {
        final Archive archive = new Archive(program, file);
        synchronized (this) {
            if (!isWanted(id)) throw new Archive.Problem("stopped");
            current = archive;
        }
        final Result result = new Result(id);
        final File mine = new File(folder, String.valueOf(id));
        try {
            archive.list();
            final boolean[] wanted = new boolean[archive.entries.size()];
            long sum = 0;
            for (int i = 0; i < wanted.length; i++) {
                int kind = Paths.kindOf(archive.entries.get(i).path);
                wanted[i] = kind == Paths.CHART || kind == Paths.SOUND || kind == Paths.PICTURE || kind == Paths.ARCHIVE || (kind == Paths.VIDEO && videos);
                if (wanted[i]) sum += Math.max(0, archive.entries.get(i).size);
            }
            final long total = sum;
            mine.mkdirs();
            if (mine.getUsableSpace() < total + SPARE) throw new Archive.Problem("there is not enough free space");
            archive.read(wanted, new Archive.Reader() {
                private OutputStream out;
                private int entry, told = -1;
                private long size, done, checked;

                @Override
                public void begin(int number) throws IOException {
                    entry = number;
                    size = 0;
                    out = new BufferedOutputStream(new FileOutputStream(Unpacker.this.file(id, result.paths.size())), 1 << 16);
                }

                @Override
                public void data(byte[] bytes, int length) throws IOException {
                    out.write(bytes, 0, length);
                    size += length;
                    done += length;
                    if (done - checked > 50000000) { // an archive can lie about the sizes
                        checked = done;
                        if (mine.getUsableSpace() < SPARE) throw new Archive.Problem("there is not enough free space");
                    }
                    int percent = total == 0 ? 0 : (int) Math.min(99, done * 100 / total);
                    if (percent != told) listener.progress(told = percent);
                }

                @Override
                public void end(String broken) throws IOException {
                    out.close();
                    if (broken == null) {
                        result.paths.add(archive.entries.get(entry).path);
                        result.sizes.add(size);
                    } else {
                        result.problem = "some files are damaged";
                    }
                }
            });
        } catch (Archive.Problem problem) {
            if (result.paths.isEmpty() || !isWanted(id)) throw problem;
            result.problem = problem.getMessage(); // what came before the damage may still be of use
        } finally {
            current = null;
        }
        return result;
    }
}
