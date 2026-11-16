package com.wesbos.homehq;

/**
 * Notices a tap on the frame from the accelerometer. A frame whose screen is really off does not report touches, but
 * a finger knocking on it still makes the whole device shudder for a moment.
 *
 * The detector looks at how much the acceleration vector changes from one sample to the next (the jerk). A tap is a
 * short spike well above the usual noise. The noise level is learned as it goes, so a frame on a wall next to a busy
 * road or a washing machine needs a harder knock than one on a quiet shelf. Slow movements such as tilting the frame
 * hardly change the vector between two samples and are ignored. Plain Java so it can be unit tested without Android.
 */
public final class TapDetector {
  public static final class Params {
    /** Smallest jerk (m/s^2 between two samples) that can count as a tap. */
    public double minJerk = 0.08;
    /** The spike must also be this many times the learned noise level. */
    public double noiseFactor = 6;
    /** Samples are ignored for this long after listening starts (the screen locking shakes the device). */
    public long settleMs = 1500;
    /** After a tap nothing else counts for this long, so one knock is one event. */
    public long gapMs = 2000;

    public static Params forSensitivity(String s) {
      Params p = new Params();
      if ("high".equals(s)) p.minJerk = 0.04;
      else if ("low".equals(s)) p.minJerk = 1.2;
      return p;
    }
  }

  private Params p;
  private double px, py, pz;
  private boolean havePrev;
  private double noise = 0.03;
  private long armedAt;
  private long lastFire = Long.MIN_VALUE / 2;

  public TapDetector(Params params) { this.p = params; }

  public synchronized void setParams(Params params) { this.p = params; }

  /** Starts a fresh listening period at time {@code t}. */
  public synchronized void arm(long t) {
    armedAt = t;
    havePrev = false;
    noise = 0.03;
  }

  /** Feeds one accelerometer sample; returns true when it is the start of a tap. */
  public synchronized boolean onSample(long t, double x, double y, double z) {
    if (!havePrev) { px = x; py = y; pz = z; havePrev = true; return false; }
    double jerk = Math.sqrt((x - px) * (x - px) + (y - py) * (y - py) + (z - pz) * (z - pz));
    px = x; py = y; pz = z;
    double threshold = Math.max(p.minJerk, p.noiseFactor * noise);
    boolean fire = false;
    if (t - armedAt >= p.settleMs && t - lastFire >= p.gapMs && jerk >= threshold) {
      fire = true;
      lastFire = t;
    }
    // A spike must not teach the detector that the room is noisy.
    noise += (Math.min(jerk, threshold) - noise) * 0.02;
    return fire;
  }
}
