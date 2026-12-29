package lab.sukharev.blockcode;

import android.content.Context;
import android.content.pm.PackageInfo;

/** Версия приложения из манифеста (versionName задаётся сборкой Gradle). */
final class BuildConfigInfo {
    private BuildConfigInfo() {
    }

    static String version(Context ctx) {
        try {
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return p.versionName == null ? "" : p.versionName;
        } catch (Exception e) {
            return "";
        }
    }
}
