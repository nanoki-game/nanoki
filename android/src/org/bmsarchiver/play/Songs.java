package org.bmsarchiver.play;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

import org.bmsarchiver.unpack.Paths;

/**
 * The songs as plain files in Documents/Nanoki, where they stay when the app is uninstalled. A place is what Android's own file
 * picker calls a document: "primary:Documents/Nanoki/Song/a.ogg". Files that this installation made are opened as plain files.
 * All others need the folder that the player chose for "Scan", and go through `Access`.
 */
class Songs {
    /** The files in the folders that the player chose. Each throws when none of these folders holds the place. */
    interface Access {
        InputStream open(String place) throws IOException;

        OutputStream replace(String place) throws IOException;

        void delete(String place) throws IOException;
    }

    interface Source {
        InputStream open(String name) throws IOException;
    }

    interface Listener {
        void progress(int percent);
    }

    static final String VOLUME = "primary:", HOME = VOLUME + "Documents/Nanoki", MARK = "nanoki-song.json";
    private static final long SPARE = 100000000; // bytes that stay free on the device
    private static final int LARGE = 4000000, AHEAD = 24;

    private final File volume;
    private final Access access;
    private final ExecutorService readers = Executors.newFixedThreadPool(4, new ThreadFactory() {
        @Override
        public Thread newThread(Runnable work) {
            Thread thread = new Thread(work, "songs");
            thread.setDaemon(true);
            return thread;
        }
    });
    private volatile String notOurs = "?"; // the folder whose files had to be opened through `access` last

    Songs(File volume, Access access) {
        this.volume = volume;
        this.access = access;
    }

    /** The plain file of a place, or null when it is on another volume or would leave it. */
    private File file(String place) {
        if (!place.startsWith(VOLUME) || ("/" + place.substring(VOLUME.length()) + "/").contains("/../")) return null;
        return new File(volume, place.substring(VOLUME.length()));
    }

    private static String above(String place) {
        int slash = place.lastIndexOf('/');
        return slash < 0 ? place : place.substring(0, slash);
    }

    InputStream open(String place) throws IOException {
        File file = file(place);
        String folder = above(place);
        IOException first = null;
        if (folder.equals(notOurs)) {
            try {
                return access.open(place);
            } catch (IOException moved) {
                notOurs = "?";
            }
        }
        try {
            if (file != null) return new FileInputStream(file);
        } catch (IOException refused) {
            first = refused;
        }
        try {
            InputStream in = access.open(place);
            notOurs = folder;
            return in;
        } catch (IOException none) {
            throw first == null ? none : first;
        }
    }

    /** Whether the place can be read. */
    boolean canRead(String place) {
        try {
            open(place).close();
            return true;
        } catch (IOException gone) {
            return false;
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[1 << 16];
            for (int got = in.read(part); got >= 0; got = in.read(part)) out.write(part, 0, got);
            return out.toByteArray();
        } finally {
            in.close();
        }
    }

    private boolean isMarked(String folder, String id) {
        try {
            return new String(readAll(open(folder + "/" + MARK)), "UTF-8").contains("\"id\":\"" + id + "\"");
        } catch (IOException none) {
            return false;
        }
    }

    /** A folder for a song: the one it has from before, or a new one. Nothing that is there is ever replaced. */
    String folder(String name, String id) throws IOException {
        String clean = Paths.cleanName(name);
        while (clean.startsWith(".")) clean = clean.substring(1).trim(); // hidden otherwise
        if (clean.isEmpty()) clean = id;
        for (int n = 1; n < 1000; n++) {
            String place = HOME + "/" + clean + (n > 1 ? " (" + n + ")" : "");
            File folder = file(place);
            if (folder.exists()) {
                if (isMarked(place, id)) return place;
                continue;
            }
            if (!folder.mkdirs()) throw new IOException("no folder");
            try {
                new FileOutputStream(new File(folder, ".nomedia")).close(); // or a music app would list every key sound
                put(place + "/" + MARK, ("{\"id\":\"" + id + "\",\"complete\":false}").getBytes("UTF-8"));
            } catch (IOException refused) {
                delete(place, new ArrayList<String>());
                throw refused;
            }
            return place;
        }
        throw new IOException("no name is free");
    }

    /** Write a small file, over the one that the game put there before. */
    void put(String place, byte[] bytes) throws IOException {
        OutputStream out = create(place);
        try {
            out.write(bytes);
        } finally {
            out.close();
        }
    }

    private OutputStream create(String place) throws IOException {
        File file = file(place);
        if (file == null) return access.replace(place);
        try {
            file.getParentFile().mkdirs();
            return new FileOutputStream(file);
        } catch (IOException refused) {
            if (!file.exists()) throw refused;
            return access.replace(place); // from an earlier installation
        }
    }

    /** Copy files into a folder, four at a time. Each is {size, source, path in the folder}. */
    void copy(final String folder, List<String[]> files, final Source source, final Listener listener) throws IOException {
        long sum = 0;
        for (String[] one : files) sum += Long.parseLong(one[0]);
        if (volume.getUsableSpace() < sum + SPARE) throw new IOException("full");
        final long total = Math.max(sum, 1);
        final long[] done = {0};
        final int[] told = {-1};
        List<Future<Void>> work = new ArrayList<Future<Void>>();
        for (final String[] one : files) {
            work.add(readers.submit(new Callable<Void>() {
                @Override
                public Void call() throws IOException {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("stopped");
                    String place = folder + "/" + one[2];
                    long size = Long.parseLong(one[0]);
                    File there = file(place);
                    if (there == null || !Paths.clean(one[2]).equals(one[2])) throw new IOException("a wrong name");
                    if (there.length() != size || size == 0) write(one[1], place, size);
                    synchronized (done) {
                        done[0] += size;
                        int percent = (int) Math.min(99, done[0] * 100 / total);
                        if (percent != told[0]) listener.progress(told[0] = percent);
                    }
                    return null;
                }

                private void write(String from, String place, long size) throws IOException {
                    InputStream in = source.open(from);
                    try {
                        OutputStream out = new BufferedOutputStream(create(place), 1 << 16);
                        try {
                            byte[] part = new byte[1 << 16];
                            long sent = 0;
                            for (int got = in.read(part); got >= 0; got = in.read(part)) {
                                out.write(part, 0, got);
                                sent += got;
                            }
                            if (sent != size) throw new IOException("another size");
                        } finally {
                            out.close();
                        }
                    } finally {
                        in.close();
                    }
                }
            }));
        }
        IOException failed = null;
        for (Future<Void> one : work) { // each is waited for, so that nothing is written after this returns
            try {
                if (failed != null) one.cancel(false);
                if (!one.isCancelled()) one.get();
            } catch (ExecutionException | InterruptedException problem) {
                if (failed == null) failed = new IOException(problem);
            }
        }
        if (failed != null) throw failed;
    }

    /** Delete these files of a song in a folder that the game made for it, and the folders that are empty then. */
    void drop(String folder, String id, List<String> paths) {
        if (folder.startsWith(HOME + "/") && isMarked(folder, id)) delete(folder, paths);
    }

    private void delete(String folder, List<String> paths) {
        for (String path : paths) remove(folder, path);
    }

    /** With these the folder goes too, when nothing else is in it. */
    void dropAll(String folder, String id, List<String> paths) {
        if (!folder.startsWith(HOME + "/") || !isMarked(folder, id)) return;
        delete(folder, paths);
        remove(folder, ".nomedia");
        remove(folder, MARK);
        File top = file(folder);
        if (top != null) top.delete(); // only an empty folder goes this way
    }

    private void remove(String folder, String path) {
        String place = folder + "/" + path;
        File file = file(place);
        if (file == null || path.isEmpty() || file.isDirectory()) return;
        if (!file.delete() && file.exists()) {
            try {
                access.delete(place);
            } catch (IOException kept) {
                return;
            }
        }
        String top = file(folder).getPath();
        for (File up = file.getParentFile(); up != null && up.getPath().startsWith(top + "/") && up.delete(); ) up = up.getParentFile();
    }

    /** Many files as one stream, read ahead: one request for each of a thousand sounds would be slow. Each is {size, place}. */
    InputStream batch(List<String[]> files) throws IOException {
        if (files.size() == 1) return open(files.get(0)[1]);
        return new Batch(files);
    }

    private class Batch extends InputStream {
        private final List<String[]> files;
        private final ArrayDeque<Future<byte[]>> ahead = new ArrayDeque<Future<byte[]>>(); // null for a large file
        private int next, at; // the next file to ask for; the place in `now`
        private int current = -1;
        private byte[] now = new byte[0];
        private InputStream large;
        private long left; // of the large file
        private long rest; // of all

        Batch(List<String[]> files) {
            this.files = files;
            for (String[] one : files) rest += Long.parseLong(one[0]);
        }

        /** All that will come: the web view takes this for the length. */
        @Override
        public int available() {
            return (int) Math.min(Integer.MAX_VALUE, rest);
        }

        private byte[] read(String place, int size) {
            byte[] out = new byte[size]; // zeros for what is missing, so that the others keep their places
            try {
                InputStream in = open(place);
                try {
                    for (int done = 0; done < size; ) {
                        int got = in.read(out, done, size - done);
                        if (got < 0) break;
                        done += got;
                    }
                } finally {
                    in.close();
                }
            } catch (IOException missing) {
                return out;
            }
            return out;
        }

        private void askAhead() {
            for (; next < files.size() && next <= current + AHEAD; next++) {
                final String[] one = files.get(next);
                final long size = Long.parseLong(one[0]);
                ahead.add(readers.submit(new Callable<byte[]>() {
                    @Override
                    public byte[] call() {
                        return size > LARGE ? new byte[0] : read(one[1], (int) size);
                    }
                }));
            }
        }

        /** Go on to the next file. */
        private boolean turn() throws IOException {
            if (current + 1 >= files.size()) return false;
            askAhead();
            current++;
            try {
                now = ahead.remove().get();
            } catch (ExecutionException | InterruptedException failed) {
                throw new IOException(failed);
            }
            at = 0;
            long size = Long.parseLong(files.get(current)[0]);
            if (size > LARGE) {
                left = size;
                try {
                    large = open(files.get(current)[1]);
                } catch (IOException missing) {
                    large = null;
                }
            }
            return true;
        }

        @Override
        public int read(byte[] out, int from, int length) throws IOException {
            if (length == 0) return 0;
            while (at >= now.length && left == 0) if (!turn()) return -1;
            if (left > 0) {
                int most = (int) Math.min(length, left), got = large == null ? -1 : large.read(out, from, most);
                if (got < 0) { // missing or shorter than it was
                    got = most;
                    java.util.Arrays.fill(out, from, from + got, (byte) 0);
                }
                left -= got;
                rest -= got;
                if (left == 0) closeLarge();
                return got;
            }
            int most = Math.min(length, now.length - at);
            System.arraycopy(now, at, out, from, most);
            at += most;
            rest -= most;
            return most;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 255;
        }

        private void closeLarge() throws IOException {
            if (large != null) large.close();
            large = null;
        }

        @Override
        public void close() throws IOException {
            for (Future<byte[]> one : ahead) one.cancel(false);
            closeLarge();
        }
    }

    /** Lines of values with tabs between them; the last value may be anything. */
    static List<String[]> table(String text, int columns) {
        List<String[]> out = new ArrayList<String[]>();
        for (String line : text.split("\n")) {
            String[] row = line.split("\t", columns);
            if (row.length == columns) out.add(row);
        }
        return out;
    }
}
