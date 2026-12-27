package in.paypause.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The same warning words as js/rules.js, in plain Java so it can run while the app is closed. */
public final class Warnings {
    private static final Pattern NOT_BEFORE = Pattern.compile("(\\bno|\\bnot|\\bnever|\\bwithout|\\bcannot|n't)\\s+(\\w+\\s+){0,2}$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern NOT_AFTER = Pattern.compile("^\\s*(కాదు|లేదు|नहीं)");

    private Warnings() { }

    /** True if one of the patterns appears and is not negated. */
    public static boolean found(String text, String[] patterns) {
        for (String p : patterns) {
            Matcher m = Pattern.compile(p, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE).matcher(text);
            while (m.find()) {
                String before = text.substring(Math.max(0, m.start() - 30), m.start());
                if (!NOT_BEFORE.matcher(before).find() && !NOT_AFTER.matcher(text.substring(m.end())).find()) return true;
            }
        }
        return false;
    }
}
