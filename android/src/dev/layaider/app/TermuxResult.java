package dev.layaider.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Explicit one-shot callback from the installed Termux app. */
public final class TermuxResult extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent data) {
        TermuxAccess.receive(data);
    }
}
