package in.paypause.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * Reads notifications only after the user turns on notification access. The text is checked on the phone:
 * nothing is sent anywhere and nothing is saved.
 */
public class WatchService extends NotificationListenerService {
    private static final String CHANNEL = "warnings";
    private final LinkedHashSet<Integer> warned = new LinkedHashSet<Integer>();
    private List<String[]> patterns;
    private List<String> labels;
    private List<Integer> points;
    private int threshold = 3;

    static boolean on(Context c) {
        return c.getSharedPreferences("watch", MODE_PRIVATE).getBoolean("on", false);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (!on(this) || getPackageName().equals(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if ((n.flags & (Notification.FLAG_ONGOING_EVENT | 0x200 /* group summary */)) != 0 || n.extras == null) return;
        String text = read(n.extras);
        if (text.isEmpty() || warned.contains(text.hashCode()) || !loadRules()) return;
        int score = 0;
        StringBuilder why = new StringBuilder();
        for (int i = 0; i < patterns.size(); i++) {
            if (!Warnings.found(text, patterns.get(i))) continue;
            score += points.get(i);
            if (why.length() > 0) why.append(", ");
            why.append(labels.get(i));
        }
        if (score < threshold) return;
        warned.add(text.hashCode());
        if (warned.size() > 50) warned.remove(warned.iterator().next());
        warn(text, why.toString(), score);
    }

    private static String read(Bundle extras) {
        StringBuilder s = new StringBuilder();
        for (String key : new String[] {Notification.EXTRA_TITLE, "android.bigText", Notification.EXTRA_TEXT}) {
            CharSequence v = extras.getCharSequence(key);
            if (v != null && s.indexOf(v.toString()) < 0) s.append(v).append('\n');
        }
        CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) for (CharSequence line : lines) s.append(line).append('\n');
        return s.length() > 4000 ? s.substring(0, 4000) : s.toString().trim();
    }

    private boolean loadRules() {
        if (patterns != null) return true;
        try {
            InputStream in = getAssets().open("data/rules.json");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            in.close();
            JSONObject rules = new JSONObject(out.toString("UTF-8"));
            threshold = rules.getJSONObject("levels").getInt("medium");
            JSONArray all = rules.getJSONArray("text");
            List<String[]> p = new ArrayList<String[]>();
            labels = new ArrayList<String>();
            points = new ArrayList<Integer>();
            for (int i = 0; i < all.length(); i++) {
                JSONObject r = all.getJSONObject(i);
                JSONArray list = r.getJSONArray("patterns");
                String[] a = new String[list.length()];
                for (int k = 0; k < a.length; k++) a[k] = list.getString(k);
                p.add(a);
                labels.add(r.getString("label"));
                points.add(r.getInt("points"));
            }
            patterns = p;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void warn(String text, String why, int score) {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_SEND)
                .setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? 0x04000000 /* immutable */ : 0);
        Notification.Builder b = new Notification.Builder(this)
                .setSmallIcon(R.drawable.icon)
                .setContentTitle("Warning signs in a message. Do not pay yet.")
                .setContentText(why)
                .setStyle(new Notification.BigTextStyle().bigText(why + ". Tap to check it."))
                .setContentIntent(PendingIntent.getActivity(this, text.hashCode(), open, flags))
                .setAutoCancel(true);
        // Android 8+ needs a channel; this SDK is older, so it is created by reflection.
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Class<?> type = Class.forName("android.app.NotificationChannel");
                Object channel = type.getConstructor(String.class, CharSequence.class, int.class)
                        .newInstance(CHANNEL, "Scam warnings", 4);
                NotificationManager.class.getMethod("createNotificationChannel", type).invoke(manager, channel);
                Notification.Builder.class.getMethod("setChannelId", String.class).invoke(b, CHANNEL);
            } catch (Exception ignored) { }
        }
        manager.notify(text.hashCode(), b.build());
    }
}
