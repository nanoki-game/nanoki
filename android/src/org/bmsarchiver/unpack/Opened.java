package org.bmsarchiver.unpack;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.FileChannel;

/** A file of another app that can be read at any place. */
public class Opened {
    private static final String COPY = "archive";

    public final FileChannel channel;
    private final ParcelFileDescriptor file;
    private final File copy; // only of a file that cannot be read at any place, as from a cloud

    private Opened(FileChannel channel, ParcelFileDescriptor file, File copy) {
        this.channel = channel;
        this.file = file;
        this.copy = copy;
    }

    public static Opened of(ContentResolver resolver, Uri uri, File cache) throws IOException {
        ParcelFileDescriptor file = resolver.openFileDescriptor(uri, "r");
        if (file == null) throw new IOException("no file");
        FileChannel channel = new FileInputStream(file.getFileDescriptor()).getChannel();
        try {
            channel.position(0);
            if (file.getStatSize() <= 0) throw new IOException("no size");
            return new Opened(channel, file, null);
        } catch (IOException stream) {
            file.close();
        }
        File copy = File.createTempFile(COPY, null, cache);
        try {
            InputStream in = resolver.openInputStream(uri);
            if (in == null) throw new IOException("no data");
            OutputStream out = new FileOutputStream(copy);
            try {
                byte[] bytes = new byte[1 << 17];
                for (int got = in.read(bytes); got > 0; got = in.read(bytes)) out.write(bytes, 0, got);
            } finally {
                out.close();
                in.close();
            }
            return new Opened(new FileInputStream(copy).getChannel(), null, copy);
        } catch (IOException failed) {
            copy.delete();
            throw failed;
        }
    }

    public void close() {
        try {
            channel.close();
            if (file != null) file.close();
        } catch (IOException ignored) {
            Log.w("Unpack", ignored);
        }
        if (copy != null) copy.delete();
    }

    /** Delete the copies that an earlier run of the app could not. */
    public static void tidy(File cache) {
        File[] old = cache.listFiles();
        if (old != null) for (File file : old) if (file.isFile() && file.getName().startsWith(COPY)) file.delete();
    }

    /** The name, or null when the other app does not tell. */
    static String nameOf(ContentResolver resolver, Uri uri, long[] size) {
        String name = null;
        try {
            Cursor row = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null);
            if (row == null) return uri.getLastPathSegment();
            try {
                if (row.moveToFirst()) {
                    name = row.getString(0);
                    if (!row.isNull(1)) size[0] = row.getLong(1);
                }
            } finally {
                row.close();
            }
        } catch (RuntimeException failed) { // each storage app has its own errors
            Log.w("Unpack", failed);
        }
        return name;
    }
}
