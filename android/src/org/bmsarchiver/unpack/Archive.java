package org.bmsarchiver.unpack;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.util.ArrayList;
import java.util.List;

/**
 * A ZIP, 7z or RAR file, read by the program in unpack/. The program has no access to files: it asks for parts of the archive.
 * Nothing here needs Android, so that the tests run without it and Nanoki can use it as it is.
 */
public class Archive {
    /** The message is shown to the user. */
    public static class Problem extends IOException {
        public Problem(String message) {
            super(message);
        }
    }

    public static class Entry {
        public final String path; // "" for a folder, a link, or a name that leads out of the archive
        public final long size; // -1: not told

        public Entry(String path, long size) {
            this.path = path;
            this.size = size;
        }
    }

    /** Gets the contents of the entries that were asked for. */
    public interface Reader {
        void begin(int entry) throws IOException;

        void data(byte[] bytes, int length) throws IOException;

        /** `broken`: null, or why the rest is missing. */
        void end(String broken) throws IOException;
    }

    /** Where the bytes of the archive come from. */
    public interface Bytes {
        long size() throws IOException;

        /** As in FileChannel: some bytes from there on. */
        int read(ByteBuffer to, long from) throws IOException;
    }

    private static final int MOST = 200000; // entries
    private static final String[] CHARSETS = {"UTF-8", "windows-31j", "x-windows-949", "EUC-KR", "GBK"};

    private final String program;
    private final Bytes file;
    private final int atOnce; // the most bytes that the program asks for at once
    private volatile Process running;
    private volatile boolean stopped;
    public List<Entry> entries;

    public Archive(String program, final FileChannel file) {
        this(program, new Bytes() {
            @Override
            public long size() throws IOException {
                return file.size();
            }

            @Override
            public int read(ByteBuffer to, long from) throws IOException {
                return file.read(to, from);
            }
        }, 1 << 18);
    }

    public Archive(String program, Bytes file, int atOnce) {
        this.program = program;
        this.file = file;
        this.atOnce = atOnce;
    }

    /** May be called from another thread. */
    public void stop() {
        stopped = true;
        Process now = running;
        if (now != null) now.destroy();
    }

    public void list() throws IOException {
        List<byte[]> names = new ArrayList<byte[]>();
        List<Long> sizes = new ArrayList<Long>();
        try {
            talk("list", null, null, names, sizes);
        } finally { // what came before a failure is there too
            List<String> paths = decode(names);
            List<Entry> found = new ArrayList<Entry>();
            for (int i = 0; i < paths.size(); i++) found.add(new Entry(Paths.clean(paths.get(i)), sizes.get(i)));
            entries = found;
        }
    }

    /** `wanted`: one for each entry. */
    public void read(boolean[] wanted, Reader reader) throws IOException {
        talk("read", wanted, reader, null, null);
    }

    private void talk(String what, boolean[] wanted, Reader reader, List<byte[]> names, List<Long> sizes) throws IOException {
        if (stopped) throw new Problem("stopped");
        Process mine = new ProcessBuilder(program, String.valueOf(file.size()), what, String.valueOf(atOnce)).start();
        running = mine;
        if (stopped) mine.destroy();
        try {
            DataInputStream in = new DataInputStream(new BufferedInputStream(mine.getInputStream(), 1 << 18));
            DataOutputStream out = new DataOutputStream(new BufferedOutputStream(mine.getOutputStream(), 1 << 18));
            if (wanted != null) {
                byte[] marks = new byte[wanted.length];
                for (int i = 0; i < marks.length; i++) marks[i] = (byte) (wanted[i] ? 1 : 0);
                out.writeInt(marks.length);
                out.write(marks);
                out.flush();
            }
            byte[] bytes = new byte[1 << 18];
            int at = nextWanted(wanted, -1);
            boolean begun = false;
            while (true) {
                int kind = in.read();
                if (kind == 'R') {
                    long offset = in.readLong();
                    int length = in.readInt();
                    ByteBuffer part = ByteBuffer.allocate(length);
                    while (part.hasRemaining()) {
                        int got = file.read(part, offset + part.position());
                        if (got <= 0) throw new Problem("the file could not be read to its end");
                    }
                    out.write(part.array());
                    out.flush();
                } else if (kind == 'E') {
                    long size = in.readLong();
                    byte[] name = new byte[length(in)];
                    in.readFully(name);
                    if (names.size() == MOST) throw new Problem("there are too many files inside");
                    names.add(name);
                    sizes.add(size);
                } else if (kind == 'D') {
                    if (!begun) reader.begin(at);
                    begun = true;
                    int length = in.readInt();
                    if (length > bytes.length) bytes = new byte[length];
                    in.readFully(bytes, 0, length);
                    reader.data(bytes, length);
                } else if (kind == 'N' || kind == 'B') {
                    if (!begun) reader.begin(at);
                    begun = false;
                    reader.end(kind == 'N' ? null : text(in));
                    at = nextWanted(wanted, at);
                } else if (kind == 'X') {
                    String why = text(in);
                    if (why.equals("password")) throw new Problem("it is locked with a password");
                    if (why.equals("split")) throw new Problem("it is one part of a split archive");
                    throw new Problem(isArchive() ? "it is damaged or not complete" + (why.equals("unknown error") ? "" : " (" + why + ")") : "it is not a ZIP, 7z or RAR file");
                } else if (kind == 'Z') {
                    return;
                } else {
                    throw new EOFException();
                }
            }
        } catch (Problem known) {
            throw known;
        } catch (IOException failed) {
            // A full disk also comes this way, from the reader.
            if (stopped) throw new Problem("stopped");
            throw failed instanceof EOFException ? new Problem("it could not be read") : failed;
        } finally {
            running = null;
            mine.destroy();
        }
    }

    private boolean isArchive() throws IOException {
        ByteBuffer start = ByteBuffer.allocate(4);
        file.read(start, 0);
        String magic = new String(start.array(), "ISO-8859-1");
        return magic.startsWith("PK") || magic.equals("Rar!") || magic.startsWith("7z");
    }

    private static int nextWanted(boolean[] wanted, int at) {
        if (wanted == null) return -1;
        do at++; while (at < wanted.length && !wanted[at]);
        return at;
    }

    private static int length(DataInputStream in) throws IOException {
        int length = in.readInt();
        if (length < 0 || length > 65535) throw new Problem("it is damaged");
        return length;
    }

    private static String text(DataInputStream in) throws IOException {
        byte[] bytes = new byte[length(in)];
        in.readFully(bytes);
        return new String(bytes, "UTF-8");
    }

    /** All names of an archive are in one character set: the first that fits them all. */
    public static List<String> decode(List<byte[]> names) {
        for (String set : CHARSETS) {
            if (!Charset.isSupported(set)) continue;
            List<String> out = new ArrayList<String>();
            try {
                for (byte[] name : names) {
                    out.add(Charset.forName(set).newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(name)).toString());
                }
                return out;
            } catch (CharacterCodingException other) {
                continue;
            }
        }
        List<String> out = new ArrayList<String>();
        for (byte[] name : names) out.add(new String(name, Charset.forName("ISO-8859-1")));
        return out;
    }
}
