package org.bmsarchiver.play;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.PublicKey;
import java.security.Signature;
import java.util.Properties;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Newer pages, scripts and styles in place of those in the APK, so that most new versions need no installation.
 * A package is made by android/update/build.sh: a first line, the length of a signature, the signature, and a ZIP file. It is
 * taken only when it is signed with the key that the APK is signed with. The last version stays as a way back: a new one
 * that does not start is left on its own. Uses nothing of Android, so that it can be tested anywhere.
 */
class Updates {
    /** Why a package is not taken, for the player to read. */
    static class Problem extends Exception {
        Problem(String message) {
            super(message);
        }
    }

    static final byte[] HEAD = "NANOKI-UPDATE-1\n".getBytes();
    static final int MOST = 30 << 20, TRIES = 2;
    static final String ABOUT = "update.txt"; // version, name and shell
    private static final Pattern NAMES = Pattern.compile("play\\.html|update\\.txt|(js|css|fonts)/[A-Za-z0-9_-]+(\\.[A-Za-z0-9_-]+)+");

    private final File home;
    private final PublicKey key;
    private final int shell, base;
    private final String baseName;
    private Properties state = new Properties(); // active, previous, tries, good, failed
    private volatile File folder; // of the version in use, or null for the APK

    /** `shell`: which Java side this is; a package can need a newer one. `base`: the version of the APK. */
    Updates(File home, PublicKey key, int shell, int base, String baseName) {
        this.home = home;
        this.key = key;
        this.shell = shell;
        this.base = base;
        this.baseName = baseName;
        try {
            FileInputStream in = new FileInputStream(new File(home, "state"));
            try {
                state.load(in);
            } finally {
                in.close();
            }
        } catch (IOException | IllegalArgumentException none) {
            state = new Properties();
        }
        if (!usable(number("previous"))) state.remove("previous");
        if (!usable(number("active"))) state.remove("active"); // a newer APK was installed, or files are gone
        use();
    }

    private int number(String name) {
        try {
            return Integer.parseInt(state.getProperty(name, "0"));
        } catch (NumberFormatException wrong) {
            return 0;
        }
    }

    private boolean usable(int version) {
        return version > base && new File(place(version), "play.html").isFile() && new File(place(version), ABOUT).isFile();
    }

    private File place(int version) {
        return new File(home, String.valueOf(version));
    }

    private void use() {
        int active = number("active");
        folder = active == 0 ? null : place(active);
    }

    private void keep() throws IOException {
        home.mkdirs();
        File fresh = new File(home, "state.new");
        FileOutputStream out = new FileOutputStream(fresh);
        try {
            state.store(out, null);
            out.getFD().sync();
        } finally {
            out.close();
        }
        if (!fresh.renameTo(new File(home, "state"))) throw new IOException("not kept");
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) delete(one);
        file.delete();
    }

    /** A file of the version in use, or null when the APK has it. */
    InputStream open(String path) throws IOException {
        File from = folder;
        if (from == null || !NAMES.matcher(path).matches()) return null;
        File file = new File(from, path);
        return file.isFile() ? new FileInputStream(file) : null;
    }

    synchronized boolean isUpdated() {
        return folder != null;
    }

    synchronized String name() {
        return name(number("active"));
    }

    private String name(int version) {
        if (version == 0) return baseName;
        try {
            return about(new FileInputStream(new File(place(version), ABOUT))).getProperty("name", "?");
        } catch (IOException gone) {
            return "?";
        }
    }

    private static Properties about(InputStream in) throws IOException {
        try {
            Properties about = new Properties();
            about.load(in);
            return about;
        } catch (IllegalArgumentException wrong) {
            throw new IOException(wrong);
        } finally {
            in.close();
        }
    }

    /** Before the page loads. A new version gets two tries, as the player can also close the app too early. */
    synchronized void starting() {
        if (!isTried()) return;
        if (number("tries") >= TRIES) {
            fail();
            return;
        }
        state.setProperty("tries", String.valueOf(number("tries") + 1));
        try {
            keep();
        } catch (IOException full) {
            fail(); // else nothing would stop a bad one
        }
    }

    /** Whether the version in use has not started once yet. */
    synchronized boolean isTried() {
        return folder != null && state.getProperty("good") == null;
    }

    synchronized void started() {
        if (!isTried()) return;
        state.setProperty("good", "1");
        try {
            keep();
        } catch (IOException full) {
            state.remove("good");
        }
    }

    /** Back to the version before, which did start. False when there was no new one. */
    synchronized boolean fail() {
        if (folder == null) return false;
        String failed = name();
        back(number("previous"));
        state.setProperty("failed", failed);
        try {
            keep();
        } catch (IOException full) {
            // it is so until the app ends
        }
        return true;
    }

    /** Back to the version of the APK, as the player asks. */
    synchronized void reset() throws IOException {
        back(0);
        keep();
        for (File one : list()) delete(one);
    }

    private void back(int version) {
        state.clear();
        if (usable(version)) {
            state.setProperty("active", String.valueOf(version));
            state.setProperty("good", "1");
        }
        use();
    }

    private File[] list() {
        File[] all = home.listFiles();
        int count = 0;
        if (all != null) for (File one : all) if (one.isDirectory()) count++;
        File[] folders = new File[count];
        if (all != null) for (File one : all) if (one.isDirectory()) folders[--count] = one;
        return folders;
    }

    /** The name of a version that did not start, once, or "". */
    synchronized String failed() {
        Object failed = state.remove("failed");
        if (failed == null) return "";
        try {
            keep();
        } catch (IOException full) {
            // told again next time
        }
        return failed.toString();
    }

    private static byte[] read(InputStream in, int most) throws IOException, Problem {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[1 << 16];
        for (int got = in.read(part); got >= 0; got = in.read(part)) {
            out.write(part, 0, got);
            if (out.size() > most) throw new Problem("That file is not an update for Nanoki.");
        }
        return out.toByteArray();
    }

    /** The ZIP file in a package, once its signature is checked. */
    private byte[] checked(InputStream in) throws IOException, Problem {
        byte[] all = read(in, MOST);
        Problem other = new Problem("That file is not an update for Nanoki.");
        if (all.length < HEAD.length + 4) throw other;
        for (int i = 0; i < HEAD.length; i++) if (all[i] != HEAD[i]) throw other;
        DataInputStream data = new DataInputStream(new ByteArrayInputStream(all, HEAD.length, all.length - HEAD.length));
        int length = data.readInt();
        if (length < 1 || length > 4096 || length > data.available()) throw other;
        byte[] mark = new byte[length];
        data.readFully(mark);
        byte[] zip = new byte[data.available()];
        data.readFully(zip);
        try {
            Signature check = Signature.getInstance("SHA256withRSA");
            check.initVerify(key);
            check.update(HEAD);
            check.update(zip);
            if (check.verify(mark)) return zip;
        } catch (GeneralSecurityException wrong) {
            // as below
        }
        throw new Problem("That update is damaged, or was not made by the maker of this game.");
    }

    /** Take a package. It is used from the next time that the page loads. Gives its name. */
    synchronized String install(InputStream in) throws IOException, Problem {
        byte[] zip = checked(in);
        File fresh = new File(home, "fresh");
        delete(fresh);
        try {
            ZipInputStream files = new ZipInputStream(new ByteArrayInputStream(zip));
            int size = 0;
            for (ZipEntry entry = files.getNextEntry(); entry != null; entry = files.getNextEntry()) {
                if (!NAMES.matcher(entry.getName()).matches()) throw new Problem("That update holds an unknown file.");
                byte[] data = read(files, MOST);
                size += data.length;
                if (size > MOST) throw new Problem("That update is too large.");
                File file = new File(fresh, entry.getName());
                file.getParentFile().mkdirs();
                OutputStream out = new FileOutputStream(file);
                try {
                    out.write(data);
                } finally {
                    out.close();
                }
            }
            if (!new File(fresh, "play.html").isFile()) throw new Problem("That update is not complete.");
            Properties about = about(new FileInputStream(new File(fresh, ABOUT)));
            int version, needs;
            try {
                version = Integer.parseInt(about.getProperty("version"));
                needs = Integer.parseInt(about.getProperty("shell"));
            } catch (NumberFormatException wrong) {
                throw new Problem("That update is not complete.");
            }
            String name = about.getProperty("name", "?");
            int active = number("active");
            if (needs > shell) throw new Problem("Nanoki " + name + " needs the new APK to be installed.");
            if (version == Math.max(active, base)) throw new Problem("Nanoki " + name + " is here already.");
            if (version < base) throw new Problem("Nanoki " + name + " is older than the installed app.");
            boolean good = state.getProperty("good") != null;
            int previous = good ? active : number("previous");
            if (previous == version) previous = 0; // its folder is written again
            state.clear();
            if (previous > 0) state.setProperty("previous", String.valueOf(previous));
            delete(place(version));
            if (!fresh.renameTo(place(version))) throw new IOException("not moved");
            state.setProperty("active", String.valueOf(version));
            keep();
            for (File one : list()) {
                if (!one.equals(place(version)) && !one.equals(place(previous)) && !one.equals(folder)) delete(one);
            }
            use();
            return name;
        } finally {
            delete(fresh);
        }
    }
}
