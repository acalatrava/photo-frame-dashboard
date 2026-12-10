package com.wesbos.homehq;

public class WatchdogTest {
  static int failed;

  static void check(String name, boolean ok) {
    System.out.println((ok ? "PASS  " : "FAIL  ") + name);
    if (!ok) failed++;
  }

  static final long H = 3_600_000L, M = 60_000L;

  /** A healthy frame that has been up for an hour, touched a minute ago. */
  static Watchdog.State healthy() {
    Watchdog.State s = new Watchdog.State();
    s.processStart = 0; s.now = H; s.uiBeat = s.now - 3000; s.pageLive = true;
    s.visibleSince = 5 * M; s.pageBeat = s.now - 2000; s.lastTouch = s.now - M; s.hour = 15;
    return s;
  }

  public static void main(String[] args) {
    check("a healthy frame is left alone", Watchdog.verdict(healthy()) == null);

    Watchdog.State s = healthy(); s.now = M; s.uiBeat = 0;
    check("nothing restarts during the first two minutes", Watchdog.verdict(s) == null);

    s = healthy(); s.uiBeat = s.now - 50_000;
    check("a main thread that stopped answering restarts the app", "ui".equals(Watchdog.verdict(s)));

    s = healthy(); s.pageBeat = s.now - 100_000;
    check("a page that stopped reporting restarts the app", "page".equals(Watchdog.verdict(s)));

    s = healthy(); s.pageBeat = s.now - 100_000; s.visibleSince = s.now - 10_000;
    check("a page that has only just become visible gets time to report", Watchdog.verdict(s) == null);

    s = healthy(); s.pageBeat = s.now - 100_000; s.pageLive = false;
    check("a page that is loading or failed is not judged", Watchdog.verdict(s) == null);

    s = healthy(); s.touchPending = s.now - 25_000;
    check("a touch the page never acknowledged restarts the app", "touch".equals(Watchdog.verdict(s)));

    s = healthy(); s.touchPending = s.now - 5_000;
    check("a touch still being handled is fine", Watchdog.verdict(s) == null);

    s = healthy(); s.touchPending = s.now - 25_000; s.visibleSince = s.now - 10_000;
    check("a touch right after coming back to the screen is given time", Watchdog.verdict(s) == null);

    s = healthy(); s.pageBeat = s.now - 100_000; s.sinceRestart = 3 * M;
    check("a restart that just happened is not repeated", Watchdog.verdict(s) == null);

    s = healthy(); s.now = 7 * H; s.uiBeat = s.now - 1000; s.pageBeat = s.now - 1000; s.hour = 4; s.lastTouch = s.now - 30 * M;
    check("the app restarts itself at night after a long run", "nightly".equals(Watchdog.verdict(s)));

    s.hour = 14;
    check("not during the day", Watchdog.verdict(s) == null);

    s.hour = 4; s.lastTouch = s.now - 2 * M;
    check("not while somebody is using it", Watchdog.verdict(s) == null);

    s.lastTouch = s.now - 30 * M; s.now = 5 * H; s.uiBeat = s.now - 1000; s.pageBeat = s.now - 1000;
    check("not when it was started only a few hours ago", Watchdog.verdict(s) == null);

    System.out.println(failed == 0 ? "ALL PASSED" : failed + " FAILED");
    if (failed > 0) System.exit(1);
  }
}
