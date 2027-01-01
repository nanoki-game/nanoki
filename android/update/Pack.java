import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Makes an update package, see Updates.java: java Pack.java KEYSTORE OUT VERSION NAME SHELL FILE... */
public class Pack {
    public static void main(String[] args) throws Exception {
        ByteArrayOutputStream zip = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(zip)) {
            put(out, "update.txt", ("version=" + args[2] + "\nname=" + args[3] + "\nshell=" + args[4] + "\n").getBytes("UTF-8"));
            for (int i = 5; i < args.length; i++) put(out, args[i], Files.readAllBytes(new File(args[i]).toPath()));
        }
        char[] password = System.getenv("KEY_PASS").toCharArray();
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(args[0])) {
            keys.load(in, password);
        }
        byte[] head = "NANOKI-UPDATE-1\n".getBytes("UTF-8");
        Signature sign = Signature.getInstance("SHA256withRSA");
        sign.initSign((PrivateKey) keys.getKey(keys.aliases().nextElement(), password));
        sign.update(head);
        sign.update(zip.toByteArray());
        byte[] mark = sign.sign();
        try (DataOutputStream out = new DataOutputStream(new FileOutputStream(args[1]))) {
            out.write(head);
            out.writeInt(mark.length);
            out.write(mark);
            out.write(zip.toByteArray());
        }
    }

    private static void put(ZipOutputStream out, String name, byte[] data) throws Exception {
        out.putNextEntry(new ZipEntry(name));
        out.write(data);
        out.closeEntry();
    }
}
