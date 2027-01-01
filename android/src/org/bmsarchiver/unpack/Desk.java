package org.bmsarchiver.unpack;

import android.content.Context;
import android.net.Uri;
import android.util.Log;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The archives that the user chose, what is inside, and the work of taking files out of them. Nanozi and Nanoki share it. */
public class Desk {
    /** The page that shows it all. Its functions are showItems, showProgress and showDone. */
    public interface Page {
        void tell(String function, String arguments);
    }

    private static class Item {
        final int id;
        final String name;
        final long size;
        Opened file;
        Archive archive;
        String problem;
        volatile boolean gone;
        final int[] counts = new int[Paths.KINDS + 1];
        final long[] sizes = new long[Paths.KINDS + 1];

        Item(int id, String name, long size) {
            this.id = id;
            this.name = name;
            this.size = size;
        }

        synchronized void close() {
            gone = true;
            if (archive != null) archive.stop();
            if (file != null) file.close();
            file = null;
        }
    }

    private final Context app;
    private final String program;
    private final Page page;
    private final List<Item> items = new ArrayList<Item>(); // guarded by itself
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private int lastId;
    private volatile Packer packer;

    public Desk(Context app, String program, Page page) {
        this.app = app;
        this.program = program;
        this.page = page;
    }

    public void tellItems() {
        JSONArray list = new JSONArray();
        try {
            synchronized (items) {
                for (Item item : items) {
                    JSONArray counts = new JSONArray(), sizes = new JSONArray();
                    for (int count : item.counts) counts.put(count);
                    for (long size : item.sizes) sizes.put(size);
                    list.put(new JSONObject().put("id", item.id).put("name", item.name).put("size", item.size).put("counts", counts)
                            .put("sizes", sizes).put("ready", isReady(item)).put("problem", item.problem));
                }
            }
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
        page.tell("showItems", list.toString());
    }

    private static boolean isReady(Item item) {
        return item.archive != null && item.archive.entries != null && item.problem == null;
    }

    /** Add the archives and look into each. */
    public void add(List<Uri> uris) {
        for (final Uri uri : uris) {
            long[] size = {-1};
            String name = Opened.nameOf(app.getContentResolver(), uri, size);
            final Item item = new Item(++lastId, name == null ? "archive" : name, size[0]);
            synchronized (items) {
                items.add(item);
            }
            work.execute(new Runnable() {
                @Override
                public void run() {
                    look(item, uri);
                    tellItems();
                }
            });
        }
        tellItems();
    }

    private void look(Item item, Uri uri) {
        try {
            if (item.gone) return;
            Opened file = Opened.of(app.getContentResolver(), uri, app.getCacheDir());
            Archive archive = new Archive(program, file.channel);
            synchronized (item) {
                item.file = file;
                item.archive = archive;
                if (item.gone) item.close();
            }
            archive.list();
            for (Archive.Entry entry : archive.entries) {
                int kind = Paths.kindOf(entry.path);
                if (kind == Paths.NONE) continue;
                item.counts[kind]++;
                item.sizes[kind] += Math.max(0, entry.size);
            }
        } catch (IOException | RuntimeException failed) {
            Log.w("Unpack", item.name, failed);
            item.problem = failed instanceof Archive.Problem ? failed.getMessage() : "it could not be opened";
        }
    }

    /** Take an archive from the list; the file itself stays. 0: all. */
    public void remove(int id) {
        if (packer != null) return;
        synchronized (items) {
            for (int i = items.size() - 1; i >= 0; i--) if (id == 0 || items.get(i).id == id) items.remove(i).close();
        }
        tellItems();
    }

    /** `kinds`: a 0 or 1 for each kind in Paths. `together`: the name of the one ZIP file for everything, or "". */
    public void make(final String kinds, final boolean zips, final String together, final boolean folders) {
        final boolean[] chosen = new boolean[Paths.KINDS];
        for (int i = 0; i < chosen.length; i++) chosen[i] = kinds.charAt(i) == '1';
        final String name = Paths.cleanName(together);
        work.execute(new Runnable() {
            @Override
            public void run() {
                pack(chosen, zips, together.isEmpty() ? null : name.isEmpty() ? "Songs" : name, folders);
            }
        });
    }

    private void pack(boolean[] kinds, boolean zips, String together, boolean folders) {
        final List<Packer.Source> sources = new ArrayList<Packer.Source>();
        final List<Integer> ids = new ArrayList<Integer>();
        synchronized (items) {
            for (Item item : items) {
                if (!isReady(item)) continue;
                sources.add(new Packer.Source(item.name, item.archive));
                ids.add(item.id);
            }
        }
        final Packer mine = new Packer(new Documents(app.getContentResolver(), "Nanozi", "Nanoki"), new Packer.Listener() {
            @Override
            public void progress(int source, long done, long total) {
                page.tell("showProgress", ids.get(source) + "," + done + "," + total);
            }
        });
        packer = mine;
        String problem = null;
        try {
            mine.run(sources, kinds, zips, together, folders);
        } catch (Archive.Problem known) {
            problem = known.getMessage();
        } catch (IOException | RuntimeException failed) {
            Log.w("Unpack", failed);
            File place = app.getExternalFilesDir(null);
            problem = place != null && place.getUsableSpace() < 50000000 ? "there is not enough free space" : "the files could not be written";
        }
        packer = null;
        try {
            JSONArray results = new JSONArray(), made = new JSONArray(mine.made);
            for (int i = 0; i < sources.size(); i++) {
                results.put(new JSONObject().put("id", ids.get(i)).put("taken", sources.get(i).taken).put("problem", sources.get(i).result));
            }
            page.tell("showDone", new JSONObject().put("problem", problem).put("results", results).put("made", made).toString());
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
    }

    public boolean isPacking() {
        return packer != null;
    }

    public void stop() {
        Packer now = packer;
        if (now != null) now.stop();
    }

    public void close() {
        stop();
        synchronized (items) {
            for (Item item : items) item.close();
        }
        work.shutdown();
    }
}
