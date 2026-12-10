package com.wesbos.homehq;

/**
 * Decides when the app should restart itself. A wall frame runs for weeks, and the page or the WebView underneath it
 * sometimes stops answering touches in a way that reloading the page does not cure; a fresh process does.
 * Pure logic with no Android classes, so it can be tested on a computer. All times are milliseconds on one clock.
 */
final class Watchdog {
  static final long GRACE_MS = 2 * 60_000L;
  static final long COOLDOWN_MS = 10 * 60_000L;
  static final long UI_STALL_MS = 45_000L;
  static final long PAGE_STALL_MS = 90_000L;
  static final long TOUCH_STALL_MS = 20_000L;
  static final long NIGHT_MIN_UPTIME_MS = 6 * 3_600_000L;
  static final long NIGHT_QUIET_MS = 10 * 60_000L;
  static final int NIGHT_HOUR = 4;

  /** What the app knows about itself at one moment. */
  static final class State {
    long now, processStart;
    /** Time since the last restart this watchdog caused; a huge number when there was none. */
    long sinceRestart = Long.MAX_VALUE;
    /** When the app's own main thread last ran the check posted to it. */
    long uiBeat;
    /** True while the bundled page is on screen and loaded (not during a load, an error or another site). */
    boolean pageLive;
    /** When the activity became visible, and when the page last said it was alive. */
    long visibleSince, pageBeat;
    /** When a touch arrived that the page has not yet acknowledged (0 = none), and the last touch of any kind. */
    long touchPending, lastTouch;
    int hour;
  }

  /** The reason to restart now, or null. */
  static String verdict(State s) {
    long uptime = s.now - s.processStart;
    if (uptime < GRACE_MS) return null;
    if (s.pageLive && uptime >= NIGHT_MIN_UPTIME_MS && s.hour == NIGHT_HOUR && s.now - s.lastTouch >= NIGHT_QUIET_MS) return "nightly";
    if (s.sinceRestart < COOLDOWN_MS) return null;
    if (s.now - s.uiBeat > UI_STALL_MS) return "ui";
    if (!s.pageLive || s.visibleSince == 0) return null;
    if (s.now - Math.max(s.pageBeat, s.visibleSince) > PAGE_STALL_MS) return "page";
    if (s.touchPending != 0 && s.now - s.touchPending > TOUCH_STALL_MS && s.now - s.visibleSince > TOUCH_STALL_MS) return "touch";
    return null;
  }
}
