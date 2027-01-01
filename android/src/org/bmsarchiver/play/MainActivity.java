package org.bmsarchiver.play;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.security.PublicKey;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.bmsarchiver.unpack.Archive;
import org.bmsarchiver.unpack.Desk;
import org.bmsarchiver.unpack.Opened;
import org.bmsarchiver.unpack.Unpacker;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Shows play.html from the files in the app, on the whole screen, at the highest refresh rate.
 * No lambdas here: the build uses dx, which cannot turn them into code that Android runs.
 */
public class MainActivity extends Activity {
    static final String HOST = "app.invalid"; // never a real address
    WebView web;
    volatile float rate;

    private final Runnable readRate = new Runnable() {
        @Override
        public void run() {
            rate = getWindowManager().getDefaultDisplay().getRefreshRate();
            web.postDelayed(this, 1000);
        }
    };

    static final int FILES = 1, FOLDER = 2, SAVE = 3, SCAN = 4, ARCHIVES = 5, MOST_FILES = 300000;

    /** A file that the player chose. The page reads it at picked/N. */
    static class Picked {
        final String path;
        final long size;
        final Uri uri;
        String at; // for Songs, when it is in the folder that is scanned

        Picked(String path, long size, Uri uri) {
            this.path = path;
            this.size = size;
            this.uri = uri;
        }
    }

    volatile List<Picked> picked = Collections.emptyList();

    void tellPicked(int count) {
        web.evaluateJavascript("filesPicked(" + count + ")", null);
    }

    static final String COPIES = "Documents/Nanoki/";
    private final Object copying = new Object();

    private void write(Uri place, String text) throws IOException {
        // "t" cuts off the rest of a longer file that is replaced
        OutputStream out = getContentResolver().openOutputStream(place, "wt");
        if (out == null) throw new IOException("no such file");
        try {
            out.write(text.getBytes("UTF-8"));
        } finally {
            out.close();
        }
    }

    private boolean isThere(Uri place) {
        Cursor found = getContentResolver().query(place, new String[] {"_id"}, null, null, null);
        if (found == null) return false;
        try {
            return found.moveToFirst();
        } finally {
            found.close();
        }
    }

    /**
     * Write the copy over the last one of this installation, or to a new file. An app needs no permission for its own
     * files there; those of an earlier installation are no longer its own, so they are left alone.
     */
    boolean writeCopy(String name, String text) {
        synchronized (copying) {
            SharedPreferences kept = getPreferences(MODE_PRIVATE);
            String last = kept.getString("copy", null);
            try {
                if (last != null && isThere(Uri.parse(last))) {
                    write(Uri.parse(last), text);
                    return true;
                }
            } catch (IOException | RuntimeException gone) {
                Log.w("Nanoki", "a new copy is made", gone);
            }
            try {
                ContentValues file = new ContentValues();
                file.put("_display_name", name);
                file.put("mime_type", "application/json");
                file.put("relative_path", COPIES);
                Uri place = getContentResolver().insert(MediaStore.Files.getContentUri("external_primary"), file);
                if (place == null) return false;
                write(place, text);
                kept.edit().putString("copy", place.toString()).apply();
                return true;
            } catch (IOException | RuntimeException failed) {
                Log.w("Nanoki", "no copy", failed);
                return false;
            }
        }
    }

    /** The folder that "Scan" reads, or null. Android keeps the permission until the app is uninstalled. */
    Uri songFolder() {
        String chosen = getPreferences(MODE_PRIVATE).getString("folder", "");
        Uri any = null;
        for (UriPermission kept : getContentResolver().getPersistedUriPermissions()) {
            if (!kept.isReadPermission()) continue;
            if (any == null || kept.getUri().toString().equals(chosen)) any = kept.getUri();
        }
        return any;
    }

    /** The earlier folders stay open to the app too, because songs in them are read where they are. */
    private void keepFolder(Uri tree, Intent data) {
        int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        getContentResolver().takePersistableUriPermission(tree, flags | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getPreferences(MODE_PRIVATE).edit().putString("folder", tree.toString()).apply();
    }

    void askForFiles(int request) {
        // Any type: some apps save ZIP files with a wrong one.
        Intent ask = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(ask, request);
        } catch (ActivityNotFoundException none) {
            if (request == FILES) tellPicked(-1);
        }
    }

    void askForFolder(int request) {
        Intent ask = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        if (request == SCAN) { // begins where the copies are
            ask.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            ask.putExtra("android.provider.extra.INITIAL_URI", DocumentsContract.buildDocumentUri(
                    "com.android.externalstorage.documents", "primary:Documents/Nanoki"));
        }
        try {
            startActivityForResult(ask, request);
        } catch (ActivityNotFoundException none) {
            tellPicked(-1);
        }
    }

    /** List the files in another thread, because a folder can hold thousands. */
    void find(final int request, final Uri tree, final Intent data) {
        new Thread() {
            @Override
            public void run() {
                int count;
                try {
                    if (request == SCAN && data != null) keepFolder(tree, data);
                    List<Picked> found = request == FILES ? chosen(data) : inFolder(tree, request == SCAN);
                    picked = found;
                    count = found.size();
                } catch (RuntimeException failed) { // each storage app has its own errors
                    Log.w("Nanoki", "no files", failed);
                    count = -1;
                }
                final int all = count;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        tellPicked(all);
                    }
                });
            }
        }.start();
    }

    String toSave; // the text of the backup while the player chooses a place

    void tellSaved(int done) {
        web.evaluateJavascript("fileSaved(" + done + ")", null);
    }

    /** Write the backup to the place that the player chose. */
    private void save(final Uri place) {
        final String text = toSave;
        toSave = null;
        new Thread() {
            @Override
            public void run() {
                int done = -1;
                try {
                    if (text != null) {
                        write(place, text);
                        done = 1;
                    }
                } catch (IOException | RuntimeException failed) { // each storage app has its own errors
                    done = -1;
                }
                final int all = done;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        tellSaved(all);
                    }
                });
            }
        }.start();
    }

    @Override
    protected void onActivityResult(final int request, int result, final Intent data) {
        super.onActivityResult(request, result, data);
        if (request == SAVE) {
            if (result == RESULT_OK && data != null && data.getData() != null) {
                save(data.getData());
            } else {
                toSave = null;
                tellSaved(0);
            }
            return;
        }
        if (request == ARCHIVES && result == RESULT_OK && data != null) desk.add(urisIn(data));
        if (request != FILES && request != FOLDER && request != SCAN) return;
        if (result != RESULT_OK || data == null) {
            tellPicked(0);
            return;
        }
        find(request, data.getData(), data);
    }

    private static List<Uri> urisIn(Intent data) {
        List<Uri> uris = new ArrayList<Uri>();
        ClipData many = data.getClipData();
        if (many != null) {
            for (int i = 0; i < many.getItemCount(); i++) if (many.getItemAt(i).getUri() != null) uris.add(many.getItemAt(i).getUri());
        }
        if (uris.isEmpty() && data.getData() != null) uris.add(data.getData());
        return uris;
    }

    private List<Picked> chosen(Intent data) {
        List<Uri> uris = urisIn(data);
        List<Picked> found = new ArrayList<Picked>();
        String[] columns = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        for (Uri uri : uris) {
            Cursor row = getContentResolver().query(uri, columns, null, null, null);
            if (row == null) continue;
            try {
                if (row.moveToFirst()) found.add(new Picked(row.getString(0), row.getLong(1), uri));
            } finally {
                row.close();
            }
        }
        return found;
    }

    private List<Picked> inFolder(Uri tree, boolean scan) {
        boolean isPlain = scan && STORAGE.equals(tree.getAuthority());
        Set<String> known = knownFolders;
        List<Picked> found = new ArrayList<Picked>();
        ArrayDeque<String[]> folders = new ArrayDeque<String[]>(); // {document, path}
        folders.add(new String[] {DocumentsContract.getTreeDocumentId(tree), ""});
        String[] columns = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE};
        while (!folders.isEmpty() && found.size() < MOST_FILES) {
            String[] folder = folders.remove();
            Cursor row = getContentResolver().query(
                    DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder[0]), columns, null, null, null);
            if (row == null) {
                if (folder[1].isEmpty()) throw new IllegalStateException("the folder is gone");
                continue;
            }
            try {
                while (row.moveToNext()) {
                    String path = folder[1] + row.getString(1);
                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(row.getString(2))) {
                        if (!isPlain || !known.contains(row.getString(0))) folders.add(new String[] {row.getString(0), path + "/"});
                    } else {
                        Picked file = new Picked(path, row.getLong(3), DocumentsContract.buildDocumentUriUsingTree(tree, row.getString(0)));
                        if (isPlain) file.at = row.getString(0);
                        found.add(file);
                    }
                }
            } finally {
                row.close();
            }
        }
        return found;
    }

    /** Answers picked/list and picked/N. */
    WebResourceResponse readPicked(String name) throws IOException {
        List<Picked> files = picked;
        try {
            if (!"list".equals(name)) {
                InputStream data = getContentResolver().openInputStream(files.get(Integer.parseInt(name)).uri);
                if (data == null) throw new IOException("no data");
                return new WebResourceResponse("application/octet-stream", null, data);
            }
            JSONArray list = new JSONArray();
            for (Picked file : files) list.put(new JSONObject().put("path", file.path).put("size", file.size).put("at", file.at));
            return new WebResourceResponse("application/json", "utf-8",
                    new ByteArrayInputStream(list.toString().getBytes("UTF-8")));
        } catch (JSONException | RuntimeException failed) {
            throw new IOException(failed);
        }
    }

    /* The songs in Documents/Nanoki, see Songs.java. */

    static final String STORAGE = "com.android.externalstorage.documents";
    volatile Set<String> knownFolders = Collections.emptySet(); // folders of songs in the list, which a scan leaves out
    private final Map<Integer, List<String[]>> batches = new HashMap<Integer, List<String[]>>(); // guarded by itself
    private int lastBatch;
    final Songs songs = new Songs(Environment.getExternalStorageDirectory(), new Songs.Access() {
        /** The document in a folder that the player chose. */
        private Uri find(String place) throws IOException {
            for (UriPermission kept : getContentResolver().getPersistedUriPermissions()) {
                Uri tree = kept.getUri();
                if (!STORAGE.equals(tree.getAuthority())) continue;
                String top = DocumentsContract.getTreeDocumentId(tree);
                if (place.startsWith(top.endsWith(":") ? top : top + "/")) return DocumentsContract.buildDocumentUriUsingTree(tree, place);
            }
            throw new IOException("not in a chosen folder");
        }

        @Override
        public InputStream open(String place) throws IOException {
            try {
                InputStream in = getContentResolver().openInputStream(find(place));
                if (in == null) throw new IOException("no data");
                return in;
            } catch (RuntimeException refused) {
                throw new IOException(refused);
            }
        }

        @Override
        public OutputStream replace(String place) throws IOException {
            try {
                OutputStream out = getContentResolver().openOutputStream(find(place), "wt");
                if (out == null) throw new IOException("no data");
                return out;
            } catch (RuntimeException refused) {
                throw new IOException(refused);
            }
        }

        @Override
        public void delete(String place) throws IOException {
            try {
                if (!DocumentsContract.deleteDocument(getContentResolver(), find(place))) throw new IOException("not deleted");
            } catch (RuntimeException refused) {
                throw new IOException(refused);
            }
        }
    });

    /** What an import can copy: picked/N, unpacked/ID/N, converted, or at/PLACE. */
    InputStream openSource(String name) throws IOException {
        InputStream in;
        try {
            if (name.equals("converted")) return new FileInputStream(newVideo());
            if (name.startsWith("at/")) return songs.open(name.substring(3));
            String[] parts = name.split("/");
            if (parts[0].equals("unpacked")) return new FileInputStream(unpacker.file(Integer.parseInt(parts[1]), Integer.parseInt(parts[2])));
            in = getContentResolver().openInputStream(picked.get(Integer.parseInt(parts[1])).uri);
        } catch (RuntimeException wrong) {
            throw new IOException(wrong);
        }
        if (in == null) throw new IOException("no data");
        return in;
    }

    void tellCopied(final int done) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript("copiedSong(" + done + ")", null);
            }
        });
    }

    WebResourceResponse readSongs(String number) throws IOException {
        List<String[]> files;
        synchronized (batches) {
            files = batches.remove(Integer.parseInt(number));
        }
        if (files == null) throw new IOException("read already");
        return new WebResourceResponse("application/octet-stream", null, songs.batch(files));
    }

    /* Old videos, which Android cannot show, are turned into WebM by the program in android/convert/. */

    volatile Process converter;

    File converterProgram() {
        return new File(getApplicationInfo().nativeLibraryDir, "libconvert.so");
    }

    File oldVideo() {
        return new File(getCacheDir(), "old-video");
    }

    File newVideo() {
        return new File(getCacheDir(), "new-video.webm");
    }

    void tellConverted(final int done) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript("converted(" + done + ")", null);
            }
        });
    }

    void stopConverter() {
        Process running = converter;
        converter = null;
        if (running != null) running.destroy();
        oldVideo().delete();
        newVideo().delete();
    }

    /** Run the program, and tell the page each percent that it prints. */
    void convert() {
        int code = -1;
        Process mine = null;
        try {
            mine = new ProcessBuilder(converterProgram().getPath(), oldVideo().getPath(), newVideo().getPath())
                    .redirectErrorStream(true).start();
            converter = mine;
            mine.getOutputStream().close();
            BufferedReader lines = new BufferedReader(new InputStreamReader(mine.getInputStream(), "UTF-8"));
            for (String line = lines.readLine(); line != null; line = lines.readLine()) {
                if (line.matches("[0-9]{1,2}") && converter == mine) tellConverted(Integer.parseInt(line));
                else if (!line.equals("100")) Log.w("Nanoki", line);
            }
            code = mine.waitFor();
        } catch (IOException | InterruptedException failed) {
            Log.w("Nanoki", failed);
        }
        if (mine == null || converter == mine) tellConverted(code == 0 ? 100 : -1); // else it was stopped
    }

    /* 7z and RAR files, and all that Nanozi does, by the program in android/unpack/. */

    Desk desk;
    Unpacker unpacker;
    volatile String unpackedList = "{}"; // what the last archive held, at unpacked/list; its files are at unpacked/ID/N

    File unpackProgram() {
        return new File(getApplicationInfo().nativeLibraryDir, "libunpack.so");
    }

    File putArchive() {
        return new File(getCacheDir(), "put-archive");
    }

    /** Take out what a song can need, and tell the page how far it is; then 100, or -1 and why it failed. */
    void unpack(final int id, String place, boolean videos) {
        int done = -1;
        String problem = "it could not be read";
        Opened opened = null;
        FileInputStream own = null;
        try {
            String[] parts = place.split("/"); // picked/N, unpacked/ID/N, or put
            if (parts[0].equals("picked")) {
                opened = Opened.of(getContentResolver(), picked.get(Integer.parseInt(parts[1])).uri, getCacheDir());
            } else {
                own = new FileInputStream(parts[0].equals("put") ? putArchive()
                        : unpacker.file(Integer.parseInt(parts[1]), Integer.parseInt(parts[2])));
            }
            Unpacker.Result result = unpacker.run(id, unpackProgram().getPath(), opened == null ? own.getChannel() : opened.channel, videos,
                    new Unpacker.Listener() {
                        @Override
                        public void progress(int percent) {
                            tellUnpacked(id, percent, null);
                        }
                    });
            JSONArray files = new JSONArray();
            for (int i = 0; i < result.paths.size(); i++) {
                files.put(new JSONObject().put("path", result.paths.get(i)).put("size", result.sizes.get(i)));
            }
            unpackedList = new JSONObject().put("id", id).put("files", files).put("problem", result.problem).toString();
            done = 100;
            problem = null;
        } catch (Archive.Problem known) {
            problem = known.getMessage();
        } catch (IOException | JSONException | RuntimeException failed) {
            Log.w("Nanoki", failed);
        } finally {
            if (opened != null) opened.close();
            try {
                if (own != null) own.close();
            } catch (IOException ignored) {
                Log.w("Nanoki", ignored);
            }
        }
        tellUnpacked(id, done, problem);
    }

    void tellUnpacked(final int id, final int done, String problem) {
        final String call = "unpacked(" + done + "," + (problem == null ? "null" : JSONObject.quote(problem)) + ")";
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (unpacker.isWanted(id)) web.evaluateJavascript(call, null);
            }
        });
    }

    WebResourceResponse readUnpacked(String name) throws IOException {
        InputStream data;
        if (name.equals("list")) {
            data = new ByteArrayInputStream(unpackedList.getBytes("UTF-8"));
        } else {
            try {
                String[] parts = name.split("/");
                data = new FileInputStream(unpacker.file(Integer.parseInt(parts[0]), Integer.parseInt(parts[1])));
            } catch (RuntimeException wrong) {
                throw new IOException(wrong);
            }
        }
        return new WebResourceResponse(name.equals("list") ? "application/json" : "application/octet-stream", null, data);
    }

    boolean append(File file, String part) {
        try {
            OutputStream out = new FileOutputStream(file, true);
            try {
                out.write(Base64.decode(part, Base64.DEFAULT));
            } finally {
                out.close();
            }
            return true;
        } catch (IOException | RuntimeException failed) { // no space, for one
            return false;
        }
    }

    /* Files that another app opens with Nanoki or shares with it. The page takes them when it can. */

    volatile Intent given;

    private void take(Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // it was taken then
        given = intent;
        web.evaluateJavascript("window.filesGiven && filesGiven()", null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        take(intent);
    }

    /* Newer pages without a new APK, see Updates.java. */

    /** What this Java side can do. An update that needs more tells its number; raise it with every change that the page relies on. */
    static final int SHELL = 1;
    static final int PATIENCE = 30000; // milliseconds for the first start of an update
    Updates updates;

    private void findUpdates() {
        try {
            PackageInfo own = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
            PublicKey key = CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(own.signatures[0].toByteArray())).getPublicKey();
            updates = new Updates(new File(getFilesDir(), "updates"), key, SHELL, own.versionCode, own.versionName);
            updates.starting();
        } catch (PackageManager.NameNotFoundException | CertificateException | RuntimeException impossible) {
            Log.w("Nanoki", "no updates", impossible);
            updates = null;
        }
    }

    private final Runnable giveUp = new Runnable() {
        @Override
        public void run() {
            if (updates == null || !updates.isTried()) return;
            updates.fail();
            openPage();
        }
    };

    void openPage() {
        web.removeCallbacks(giveUp);
        web.loadUrl("https://" + HOST + "/play.html");
        if (updates != null && updates.isTried()) web.postDelayed(giveUp, PATIENCE);
    }

    /** What the page can ask the app. */
    public class Bridge {
        /** Whether songs can be plain files in Documents/Nanoki: from Android 11 an app may put them there without a permission. */
        @JavascriptInterface
        public boolean canKeep() {
            return Build.VERSION.SDK_INT >= 30;
        }

        /** The folder for a song, or "" when none can be made. */
        @JavascriptInterface
        public String songPlace(String name, String id) {
            try {
                return songs.folder(name, id);
            } catch (IOException | RuntimeException refused) {
                Log.w("Nanoki", "no folder", refused);
                return "";
            }
        }

        /** Copy files into it, lines of "size, source, path". The page hears of it through copiedSong(). */
        @JavascriptInterface
        public void songCopy(final String folder, final String files) {
            new Thread() {
                @Override
                public void run() {
                    int done = -1;
                    try {
                        songs.copy(folder, Songs.table(files, 3), new Songs.Source() {
                            @Override
                            public InputStream open(String name) throws IOException {
                                return openSource(name);
                            }
                        }, new Songs.Listener() {
                            @Override
                            public void progress(int percent) {
                                tellCopied(percent);
                            }
                        });
                        done = 100;
                    } catch (IOException | RuntimeException failed) {
                        Log.w("Nanoki", "not copied", failed);
                    }
                    tellCopied(done);
                }
            }.start();
        }

        /** Write a small file, as Base64. */
        @JavascriptInterface
        public boolean songPut(String place, String data) {
            try {
                songs.put(place, Base64.decode(data, Base64.DEFAULT));
                return true;
            } catch (IOException | RuntimeException failed) {
                Log.w("Nanoki", "not written", failed);
                return false;
            }
        }

        @JavascriptInterface
        public boolean songThere(String place) {
            return songs.canRead(place);
        }

        /** Ask for files, lines of "size, place"; they are at songs/N, one after the other. */
        @JavascriptInterface
        public int songBatch(String files) {
            synchronized (batches) {
                batches.put(++lastBatch, Songs.table(files, 2));
                return lastBatch;
            }
        }

        /** Delete files of a song that the game put there. `all`: the folder too. */
        @JavascriptInterface
        public void songDrop(String folder, String id, String paths, boolean all) {
            List<String> files = Arrays.asList(paths.split("\n"));
            if (all) songs.dropAll(folder, id, files); else songs.drop(folder, id, files);
        }

        /** The folders, one in a line, that the next scans leave out. */
        @JavascriptInterface
        public void songsKnown(String folders) {
            knownFolders = new HashSet<String>(Arrays.asList(folders.split("\n")));
        }

        @JavascriptInterface
        public boolean canConvert() {
            return converterProgram().canExecute();
        }

        /** Add a part of an old video, as Base64. An empty text begins a new one. */
        @JavascriptInterface
        public boolean convertPut(String part) {
            if (part.isEmpty()) {
                stopConverter();
                return true;
            }
            return append(oldVideo(), part);
        }

        /** Convert what was put. The page hears of it through converted(), and reads the result at converted. */
        @JavascriptInterface
        public void convertRun() {
            new Thread() {
                @Override
                public void run() {
                    convert();
                }
            }.start();
        }

        @JavascriptInterface
        public void convertStop() {
            stopConverter();
        }

        @JavascriptInterface
        public boolean canUnpack() {
            return unpackProgram().canExecute();
        }

        /** Add a part of an archive that the page has, as Base64. An empty text begins a new one. */
        @JavascriptInterface
        public boolean unpackPut(String part) {
            if (!part.isEmpty()) return append(putArchive(), part);
            putArchive().delete();
            return true;
        }

        /** Take apart the archive at `place`. The page hears of it through unpacked(). */
        @JavascriptInterface
        public void unpack(final String place, final boolean videos) {
            final int id = unpacker.begin();
            new Thread() {
                @Override
                public void run() {
                    MainActivity.this.unpack(id, place, videos);
                }
            }.start();
        }

        /** Stop, and delete all that was taken out. */
        @JavascriptInterface
        public void unpackClear() {
            unpacker.clear();
            putArchive().delete();
        }

        /** Whether another app gave files that are not taken yet. */
        @JavascriptInterface
        public boolean hasGiven() {
            return given != null;
        }

        /** Take them, as in pick(). */
        @JavascriptInterface
        public void takeGiven() {
            Intent files = given;
            given = null;
            if (files != null) find(FILES, null, files);
        }

        /* The archive tools: the page hears of them through archives.showItems() and the like. */

        @JavascriptInterface
        public void deskPick() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    askForFiles(ARCHIVES);
                }
            });
        }

        @JavascriptInterface
        public void deskRemove(int id) {
            desk.remove(id);
        }

        @JavascriptInterface
        public void deskMake(String kinds, boolean zips, String together, boolean folders) {
            desk.make(kinds, zips, together, folders);
        }

        @JavascriptInterface
        public void deskStop() {
            desk.stop();
        }

        /** The version in use, such as 0.86. */
        @JavascriptInterface
        public String version() {
            return updates == null ? "" : updates.name();
        }

        @JavascriptInterface
        public boolean isUpdated() {
            return updates != null && updates.isUpdated();
        }

        /** The page is there and its songs are read. */
        @JavascriptInterface
        public void started() {
            if (updates != null) updates.started();
        }

        /** An update that did not start, told once, or "". */
        @JavascriptInterface
        public String updateFailed() {
            return updates == null ? "" : updates.failed();
        }

        /** Take the first of the files that the player chose as an update. The page hears of it through updated(). */
        @JavascriptInterface
        public void update() {
            new Thread() {
                @Override
                public void run() {
                    String name = "", problem = "";
                    try {
                        InputStream in = getContentResolver().openInputStream(picked.get(0).uri);
                        if (in == null) throw new IOException("no data");
                        try {
                            name = updates.install(in);
                        } finally {
                            in.close();
                        }
                    } catch (Updates.Problem known) {
                        problem = known.getMessage();
                    } catch (IOException | RuntimeException failed) {
                        Log.w("Nanoki", "not updated", failed);
                        problem = "The update could not be read or kept.";
                    }
                    final String call = "updated(" + JSONObject.quote(name) + "," + JSONObject.quote(problem) + ")";
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            web.evaluateJavascript(call, null);
                        }
                    });
                }
            }.start();
        }

        /** Go back to the version in the APK. */
        @JavascriptInterface
        public boolean updateReset() {
            try {
                updates.reset();
                return true;
            } catch (IOException | RuntimeException failed) {
                Log.w("Nanoki", "not reset", failed);
                return false;
            }
        }

        /** Load the page of the version in use. */
        @JavascriptInterface
        public void restart() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openPage();
                }
            });
        }

        @JavascriptInterface
        public float screenRate() {
            return rate;
        }

        /** Whether a copy can be kept outside the app: from Android 10 without any permission. */
        @JavascriptInterface
        public boolean canCopy() {
            return Build.VERSION.SDK_INT >= 29;
        }

        /** Keep a copy that stays when the app is uninstalled. The page hears of it through copyKept(). */
        @JavascriptInterface
        public void copy(final String name, final String text) {
            new Thread() {
                @Override
                public void run() {
                    final boolean done = writeCopy(name, text);
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            web.evaluateJavascript("copyKept(" + done + ")", null);
                        }
                    });
                }
            }.start();
        }

        /** Let the player choose where to keep a backup. The page hears of it through fileSaved(). */
        @JavascriptInterface
        public void save(final String name, final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent ask = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
                    toSave = text;
                    try {
                        startActivityForResult(ask, SAVE);
                    } catch (ActivityNotFoundException none) {
                        toSave = null;
                        tellSaved(-1);
                    }
                }
            });
        }

        /** Let the player choose files or a folder. The page hears of it through filesPicked(). */
        @JavascriptInterface
        public void pick(final boolean folder) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (folder) {
                        askForFolder(FOLDER);
                        return;
                    }
                    askForFiles(FILES);
                }
            });
        }

        /** The folder that is scanned, as the player knows it; empty when none was chosen. */
        @JavascriptInterface
        public String folder() {
            Uri tree = songFolder();
            if (tree == null) return "";
            String document = DocumentsContract.getTreeDocumentId(tree);
            return document.substring(document.indexOf(':') + 1);
        }

        /** List the files of that folder. The player chooses it the first time, and with `other`. Then as in pick(). */
        @JavascriptInterface
        public void scan(final boolean other) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Uri tree = songFolder();
                    if (tree == null || other) askForFolder(SCAN);
                    else find(SCAN, tree, null);
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Opened.tidy(getCacheDir());
        unpacker = new Unpacker(new File(getCacheDir(), "unpacked"));
        putArchive().delete();
        findUpdates();
        web = new WebView(this);
        desk = new Desk(this, unpackProgram().getPath(), new Desk.Page() {
            @Override
            public void tell(final String function, final String arguments) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        web.evaluateJavascript("archives." + function + "(" + arguments + ")", null);
                    }
                });
            }
        });
        web.setBackgroundColor(0xff0e0f13);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true); // the settings of the game
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false); // the preview begins on the home screen
        settings.setTextZoom(100);
        settings.setSupportZoom(false); // two fingers must not zoom a game
        settings.setBuiltInZoomControls(false);
        web.addJavascriptInterface(new Bridge(), "AndroidApp");
        web.setWebViewClient(new Files());
        setContentView(web);
        openPage();
        if (state == null) take(getIntent());
    }

    /** Ask for the fastest mode that keeps the resolution. The system may refuse, as when saving power. */
    private void askForFastScreen() {
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode best = display.getMode();
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() == best.getPhysicalWidth()
                    && mode.getPhysicalHeight() == best.getPhysicalHeight()
                    && mode.getRefreshRate() > best.getRefreshRate()) {
                best = mode;
            }
        }
        WindowManager.LayoutParams window = getWindow().getAttributes();
        window.preferredDisplayModeId = best.getModeId();
        getWindow().setAttributes(window);
        try { // from Android 15 each view also has a rate; -4 is REQUESTED_FRAME_RATE_CATEGORY_HIGH
            View.class.getMethod("setRequestedFrameRate", float.class).invoke(web, -4f);
        } catch (ReflectiveOperationException older) {
            // not needed there
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        askForFastScreen();
        web.removeCallbacks(readRate);
        readRate.run();
        if (updates != null && updates.isTried()) {
            web.removeCallbacks(giveUp);
            web.postDelayed(giveUp, PATIENCE);
        }
    }

    @Override
    protected void onPause() {
        web.evaluateJavascript("pause()", null);
        web.removeCallbacks(readRate);
        web.removeCallbacks(giveUp); // a page that is not seen may stand still
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        stopConverter();
        unpacker.clear();
        desk.close();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    /** Back pauses a song or closes a screen first, and leaves the app from the home screen. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("goBack()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) finish();
            }
        });
    }

    /** Answers every request from the files in the app or those the player chose; nothing goes to the network. */
    class Files extends WebViewClient {
        // Overrides a method of Android 7, which the API 23 used by the build does not know.
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !HOST.equals(request.getUrl().getHost());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if ("data".equals(request.getUrl().getScheme())) return null;
            String path = request.getUrl().getPath();
            if (HOST.equals(request.getUrl().getHost()) && path != null && path.length() > 1) {
                try {
                    if (path.equals("/converted")) {
                        return new WebResourceResponse("video/webm", null, new FileInputStream(newVideo()));
                    }
                    if (path.startsWith("/picked/")) return readPicked(path.substring(8));
                    if (path.startsWith("/songs/")) return readSongs(path.substring(7));
                    if (path.startsWith("/unpacked/")) return readUnpacked(path.substring(10));
                    String type = type(path);
                    InputStream newer = updates == null ? null : updates.open(path.substring(1));
                    return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null,
                            newer != null ? newer : getAssets().open(path.substring(1)));
                } catch (IOException missing) {
                    // answered below
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        private String type(String path) {
            if (path.endsWith(".html")) return "text/html";
            if (path.endsWith(".js")) return "text/javascript";
            if (path.endsWith(".css")) return "text/css";
            if (path.endsWith(".json")) return "application/json";
            if (path.endsWith(".woff2")) return "font/woff2";
            return path.endsWith(".mp3") ? "audio/mpeg" : "application/octet-stream";
        }
    }
}
