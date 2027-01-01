package org.bmsarchiver.unpack;

import java.util.List;
import java.util.Locale;

/** Names of files: what kind they are, and where they go. */
public class Paths {
    public static final int CHART = 0, SOUND = 1, PICTURE = 2, VIDEO = 3, OTHER = 4, KINDS = 5, ARCHIVE = 5, NONE = -1;
    private static final String[] ENDINGS = { // the first three as in js/bms.js
        " bms bme bml pms bmson ", " wav ogg flac mp3 ", " png jpg jpeg bmp gif webp tga ",
        " mp4 webm m4v wmv mpg mpeg avi flv mov m1v m2v asf ogv mkv ", null, " zip 7z rar lzh lha ",
    };

    public static String ending(String path) {
        String name = path.substring(path.lastIndexOf('/') + 1);
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    public static int kindOf(String path) {
        if (path.isEmpty() || path.startsWith("__MACOSX/") || path.contains("/__MACOSX/")) return NONE;
        String name = path.substring(path.lastIndexOf('/') + 1).toLowerCase(Locale.ROOT);
        if (name.startsWith("._") || name.equals("thumbs.db") || name.equals("desktop.ini") || name.equals(".ds_store")) return NONE;
        String ending = " " + ending(path) + " ";
        for (int i = 0; i < ENDINGS.length; i++) if (ENDINGS[i] != null && ENDINGS[i].contains(ending)) return i;
        return OTHER;
    }

    /** A path that stays inside its folder and that Android can store, or "". */
    public static String clean(String path) {
        StringBuilder out = new StringBuilder();
        for (String part : path.replace('\\', '/').split("/")) {
            if (part.equals("..")) return "";
            String name = cleanName(part);
            if (name.isEmpty()) continue;
            if (out.length() > 0) out.append('/');
            out.append(name);
        }
        return path.endsWith("/") || path.endsWith("\\") ? "" : out.toString();
    }

    public static String cleanName(String name) {
        String out = name.replaceAll("[\\x00-\\x1f\\x7f:*?\"<>|/\\\\]", "_").trim();
        while (out.endsWith(".")) out = out.substring(0, out.length() - 1).trim();
        // 255 bytes at most; the ending stays
        String end = ending(out).isEmpty() || ending(out).length() > 8 ? "" : out.substring(out.lastIndexOf('.'));
        String stem = out.substring(0, out.length() - end.length());
        while (bytes(stem + end) > 200) stem = stem.substring(0, stem.offsetByCodePoints(stem.length(), -1));
        return stem + end;
    }

    private static int bytes(String text) {
        return text.getBytes(java.nio.charset.Charset.forName("UTF-8")).length;
    }

    /** The one folder that holds everything, with its "/", or "". */
    public static String sharedFolder(List<String> paths) {
        String first = null;
        for (String path : paths) {
            int slash = path.indexOf('/');
            if (slash < 0 || (first != null && !path.startsWith(first))) return "";
            first = path.substring(0, slash + 1);
        }
        return first == null ? "" : first;
    }

    public static String stem(String name) {
        String ending = ending(name);
        return ending.isEmpty() ? name : name.substring(0, name.length() - ending.length() - 1);
    }
}
