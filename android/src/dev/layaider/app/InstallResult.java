package dev.layaider.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import java.lang.ref.WeakReference;

/** Forward Android's install prompt only to a visible launcher. */
public final class InstallResult extends BroadcastReceiver {
    private static WeakReference<MainActivity> foreground = new WeakReference<>(null);
    private static Intent waiting;
    private static String message, outcome;

    static void resume(MainActivity activity) {
        foreground = new WeakReference<>(activity);
        deliver();
    }
    static void pause(MainActivity activity) {
        if (foreground.get() == activity) foreground.clear();
    }
    private static void deliver() {
        MainActivity activity = foreground.get();
        if (activity == null || message == null) return;
        Intent prompt = waiting;
        String text = message;
        waiting = null;
        message = null;
        activity.installResult(prompt, text, outcome);
    }
    @Override public void onReceive(Context context, Intent result) {
        if (!"dev.layaider.app.INSTALL".equals(result.getAction())) return;
        int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        waiting = null;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            waiting = result.getParcelableExtra(Intent.EXTRA_INTENT);
            message = waiting == null ? "Android could not open the installer." : "Confirm the update in Android.";
        } else if (status == PackageInstaller.STATUS_SUCCESS) message = "Update installed. Reopen Layaider.";
        else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) message = "Installation cancelled.";
        else message = "Android declined the installation (status " + status + "). Keep your current app.";
        outcome = waiting != null ? "waiting" :
                status == PackageInstaller.STATUS_SUCCESS ? "installed" :
                status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : "failed";
        context.getSharedPreferences("launcher",Context.MODE_PRIVATE).edit()
                .putString("installOutcome",outcome).putString("installNote",message).apply();
        deliver();
    }
}
