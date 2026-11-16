import com.wesbos.homehq.TapDetector;

import java.util.Random;

/** Plain-Java checks for the tap detector. Run with kiosk/test/run.sh. */
public class TapDetectorTest {
  static int failures = 0;

  static void check(boolean ok, String what) {
    System.out.println((ok ? "PASS  " : "FAIL  ") + what);
    if (!ok) failures++;
  }

  static final Random RND = new Random(7);

  /** Feeds {@code ms} of resting samples at 50 Hz with the given noise; returns how many taps were reported. */
  static int rest(TapDetector d, long[] clock, long ms, double noise) {
    int n = 0;
    for (long i = 0; i < ms; i += 20) {
      clock[0] += 20;
      if (d.onSample(clock[0], (RND.nextDouble() - 0.5) * noise, (RND.nextDouble() - 0.5) * noise, 9.81 + (RND.nextDouble() - 0.5) * noise)) n++;
    }
    return n;
  }

  /** A knock: three samples shaking by {@code size}. */
  static int knock(TapDetector d, long[] clock, double size) {
    int n = 0;
    double[] shape = {1, -0.8, 0.4};
    for (double s : shape) {
      clock[0] += 20;
      if (d.onSample(clock[0], 0, 0, 9.81 + size * s)) n++;
    }
    return n;
  }

  static TapDetector fresh(String sens) {
    TapDetector d = new TapDetector(TapDetector.Params.forSensitivity(sens));
    d.arm(0);
    return d;
  }

  public static void main(String[] args) {
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      check(rest(d, c, 60000, 0.04) == 0, "a wall-mounted frame's small resting noise does not wake it");
      check(knock(d, c, 0.12) == 1, "a gentle knock wakes a stationary frame without shaking it");
    }
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      rest(d, c, 4000, 0.04);
      check(knock(d, c, 1.5) == 1, "a firm knock on a still frame is one tap");
      check(rest(d, c, 3000, 0.04) == 0, "and the quiet afterwards is not");
    }
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      int n = rest(d, c, 1000, 0.04) + knock(d, c, 2.0);
      check(n == 0, "a knock right after the screen locked is ignored (settling)");
    }
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      rest(d, c, 4000, 0.04);
      int n = knock(d, c, 1.5);
      c[0] += 300; n += knock(d, c, 1.5);
      check(n == 1, "two knocks within the gap count once (n=" + n + ")");
      rest(d, c, 2500, 0.04);
      check(knock(d, c, 1.5) == 1, "a later knock counts again");
    }
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      rest(d, c, 4000, 0.04);
      int n = 0;
      for (int i = 0; i < 100; i++) { c[0] += 20; n += d.onSample(c[0], 0, 0, 9.81 + i * 0.01) ? 1 : 0; }
      check(n == 0, "a slow tilt of the frame is not a tap");
    }
    {
      TapDetector d = fresh("medium"); long[] c = {0};
      int n = rest(d, c, 20000, 0.8);
      check(n == 0, "constant vibration does not fire by itself (n=" + n + ")");
      n = knock(d, c, 1.0);
      check(n == 0, "a weak knock is lost in a shaky place");
    }
    {
      TapDetector low = fresh("low"), high = fresh("high"); long[] a = {0}, b = {0};
      rest(low, a, 4000, 0.02); rest(high, b, 4000, 0.02);
      check(knock(low, a, 0.5) == 0 && knock(high, b, 0.5) == 1, "a light knock is felt on high sensitivity but not on low");
    }
    System.out.println(failures == 0 ? "ALL PASSED" : failures + " FAILED");
    if (failures > 0) System.exit(1);
  }
}
