package family.bit128.pixvids;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;
import android.util.Log;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Runs the Pixvids server on this phone, and keeps it running while a video is being worked on. */
public class Engine extends Service {
    interface Watcher { void changed(); }

    // Read and written on the main thread only.
    static int port;
    static String error;
    static Watcher watcher;
    /** Made anew each time the app starts. Every request must carry it, so other apps can't get in. */
    static final String TOKEN = token();

    private static final String CLOSE = "close";
    private final Handler main = new Handler(Looper.getMainLooper());
    private Process process;
    private PowerManager.WakeLock awake;
    private boolean started, busy, leaving;

    private static String token() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent != null && CLOSE.equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        leaving = false;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("engine", "Pixvids is running", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        if (!started) {
            started = true;
            port = 0;
            error = null;
            awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pixvids:work");
            new Thread(this::run, "engine").start();
        }
        return START_NOT_STICKY;
    }

    private Notification notice() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent close = PendingIntent.getService(this, 1, new Intent(this, Engine.class).setAction(CLOSE), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, "engine").setSmallIcon(R.drawable.status).setColor(getColor(R.color.orange)).setContentTitle("Pixvids")
            .setContentText(busy ? "Working on your video" : "Ready").setContentIntent(open).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Close", close).build()).build();
    }

    private void run() {
        try {
            File app = unpack(), data = new File(getFilesDir(), "data"), libs = new File(getApplicationInfo().nativeLibraryDir), tmp = new File(getCacheDir(), "tmp");
            data.mkdirs();
            tmp.mkdirs();
            ProcessBuilder b = new ProcessBuilder(new File(libs, "libnode.so").getPath(), "--use-bundled-ca", new File(app, "server/main.mjs").getPath());
            Map<String, String> env = b.environment();
            env.put("LD_LIBRARY_PATH", libs.getPath());
            env.put("HOME", getFilesDir().getPath());
            env.put("TMPDIR", tmp.getPath());
            env.put("OPENSSL_CONF", "/dev/null");
            env.put("PIXVIDS_DATA", data.getPath());
            env.put("PIXVIDS_AUTH", "local");
            env.put("PIXVIDS_LOCAL_TOKEN", TOKEN);
            env.put("PIXVIDS_FFMPEG", new File(libs, "libffmpeg.so").getPath());
            env.put("PIXVIDS_FFPROBE", new File(libs, "libffprobe.so").getPath());
            env.put("HOST", "127.0.0.1");
            Process p = b.directory(app).redirectErrorStream(true).start();
            main.post(() -> { process = p; if (!started) p.destroy(); });
            String line, last = "";
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                while ((line = r.readLine()) != null) {
                    if (line.startsWith("PIXVIDS_PORT=")) { int n = Integer.parseInt(line.substring(13)); main.post(() -> { port = n; tell(); }); }
                    else if (line.startsWith("PIXVIDS_BUSY=")) { boolean on = line.endsWith("1"); main.post(() -> work(on)); }
                    else { Log.i("Pixvids", line); if (!line.isBlank()) last = line; }
                }
            }
            int code = p.waitFor();
            fail("The engine stopped (" + code + "). " + last);
        } catch (Exception e) {
            Log.e("Pixvids", "engine", e);
            fail(String.valueOf(e.getMessage()));
        }
    }

    private void fail(String why) { main.post(() -> { if (!started) return; error = why; port = 0; tell(); stopSelf(); }); }

    private static void tell() { if (watcher != null) watcher.changed(); }

    /** The phone may sleep between jobs, but not in the middle of one. */
    private void work(boolean on) {
        if (!started) return;
        busy = on;
        if (on && !awake.isHeld()) awake.acquire(TimeUnit.HOURS.toMillis(6));
        if (!on && awake.isHeld()) awake.release();
        getSystemService(NotificationManager.class).notify(1, notice());
        if (!on && leaving) stopSelf();
    }

    /** The server's files, unpacked once for each version installed. */
    private File unpack() throws Exception {
        long stamp = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
        File dir = new File(getFilesDir(), "app-" + stamp), done = new File(dir, ".done");
        if (done.exists()) return dir;
        File[] old = getFilesDir().listFiles((d, n) -> n.startsWith("app-"));
        if (old != null) for (File f : old) remove(f);
        String root = dir.getCanonicalPath() + File.separator;
        try (ZipInputStream zip = new ZipInputStream(getAssets().open("server.zip"))) {
            byte[] part = new byte[1 << 16];
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                File f = new File(dir, e.getName());
                if (!f.getCanonicalPath().startsWith(root)) throw new IOException("bad file name");
                if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs();
                try (OutputStream out = new FileOutputStream(f)) { for (int n; (n = zip.read(part)) > 0; ) out.write(part, 0, n); }
            }
        }
        Files.write(done.toPath(), new byte[0]);
        return dir;
    }

    private static void remove(File f) {
        File[] in = f.listFiles();
        if (in != null) for (File x : in) remove(x);
        f.delete();
    }

    /** Swiped away: finish what is being made, then stop. */
    @Override public void onTaskRemoved(Intent intent) { if (busy) leaving = true; else stopSelf(); }

    /** Android 15 allows six hours a day in the background. */
    @Override public void onTimeout(int id, int type) { stopSelf(); }

    @Override public void onDestroy() {
        started = false;
        port = 0;
        if (awake != null && awake.isHeld()) awake.release();
        if (process != null) process.destroy();
        tell();
    }
}
