package org.bmsarchiver.unpack;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Puts the results in Documents/, where they stay when the app is uninstalled. An app may add files there without a permission;
 * since Android 11 as plain files, which is much faster for a song of a thousand sounds, and before that through MediaStore.
 */
public class Documents implements Packer.Store {
    private final ContentResolver resolver;
    private final String zips, folders;
    private boolean plain = Build.VERSION.SDK_INT >= 30;

    /** The names of the folders in Documents/. */
    public Documents(ContentResolver resolver, String zips, String folders) {
        this.resolver = resolver;
        this.zips = zips;
        this.folders = folders;
    }

    private static File root() {
        return Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
    }

    private static String free(String folder, String name) {
        String ending = name.endsWith(".zip") ? ".zip" : "", stem = name.substring(0, name.length() - ending.length()), out = name;
        for (int n = 2; new File(root(), folder + "/" + out).exists(); n++) out = stem + " (" + n + ")" + ending;
        return out;
    }

    @Override
    public Packer.Out zip(String name) {
        return new Place(zips, free(zips, name), true);
    }

    @Override
    public Packer.Out folder(String name) throws IOException {
        Place place = new Place(folders, free(folders, name), false);
        place.file(".nomedia").close(); // or a music app would list every key sound
        return place;
    }

    private class Place implements Packer.Out {
        private final String folder, name;
        private final boolean zip;
        private final List<File> files = new ArrayList<File>();
        private final List<Uri> rows = new ArrayList<Uri>();

        Place(String folder, String name, boolean zip) {
            this.folder = folder;
            this.name = name;
            this.zip = zip;
        }

        @Override
        public String name() {
            return name;
        }

        @Override
        public OutputStream file(String path) throws IOException {
            String whole = folder + "/" + name + (zip ? "" : "/" + path);
            if (plain) {
                File file = new File(root(), whole);
                try {
                    file.getParentFile().mkdirs();
                    OutputStream out = new FileOutputStream(file);
                    files.add(file);
                    return new BufferedOutputStream(out, 1 << 16);
                } catch (IOException refused) {
                    if (root().getUsableSpace() < 1000000) throw refused; // full
                    plain = false;
                }
            }
            int slash = whole.lastIndexOf('/');
            ContentValues file = new ContentValues();
            file.put("_display_name", whole.substring(slash + 1));
            file.put("mime_type", zip ? "application/zip" : "application/octet-stream");
            file.put("relative_path", "Documents/" + whole.substring(0, slash + 1));
            Uri row = resolver.insert(MediaStore.Files.getContentUri("external_primary"), file);
            OutputStream out = row == null ? null : resolver.openOutputStream(row, "w");
            if (out == null) throw new IOException("no file");
            rows.add(row);
            return new BufferedOutputStream(out, 1 << 16);
        }

        @Override
        public void done() {
        }

        /** Only what this object made is deleted. */
        @Override
        public void discard() {
            for (File file : files) {
                file.delete();
                if (zip) continue;
                File top = new File(root(), folder + "/" + name);
                for (File up = file.getParentFile(); up.getPath().startsWith(top.getPath()) && up.delete(); ) up = up.getParentFile();
            }
            for (Uri row : rows) resolver.delete(row, null, null);
        }
    }
}
