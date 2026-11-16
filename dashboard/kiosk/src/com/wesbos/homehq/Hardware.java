package com.wesbos.homehq;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayDeque;

/**
 * Light sensor, activity detection and real screen off/on for the frame. While the screen is really off, the
 * accelerometer listens for a knock on the frame, because a screen in that state does not report touches.
 *
 * One instance lives for the whole process, so sensing continues while the activity is paused (for example
 * when the screen is really off). Samples are taken from sensor callbacks and from a one second tick, because
 * the frame's light sensor only reports when the value changes.
 *
 * All of that runs on its own thread: the main thread is the one that hands touches to the WebView, and the
 * frame's single slow CPU cannot afford to make it wait for sensor maths.
 */
final class Hardware implements SensorEventListener {
  static final String TAG = "HomeHQ";
  static final int LOG_MAX = 900;
  static final long TICK_MS = 1000;

  /** Receives events destined for the page; may be called on the main thread. */
  interface Sink { void emit(String event, String json); }

  private static Hardware instance;

  static synchronized Hardware get(Context c) {
    if (instance == null) instance = new Hardware(c.getApplicationContext());
    return instance;
  }

  private final Context ctx;
  private final HandlerThread worker = new HandlerThread("hq-sensor");
  private final Handler main;
  private final SensorManager sm;
  private final Sensor light;
  private final Sensor accel;
  private final TapDetector tap = new TapDetector(new TapDetector.Params());
  private volatile boolean wakeOnTap = true;
  private boolean tapListening;
  private final PowerManager pm;
  private final DevicePolicyManager dpm;
  private final ComponentName admin;
  private final ArrayDeque<double[]> log = new ArrayDeque<>();
  private final ActivityDetector detector = new ActivityDetector(new ActivityDetector.Params());
  private final LightsOffDetector lightsOff = new LightsOffDetector(new LightsOffDetector.Params());
  private volatile boolean lightsOffEnabled = true;
  private long lastLuxEmit;
  private PowerManager.WakeLock cpuLock;

  private volatile Sink sink;
  private volatile boolean lightEnabled = true;
  private ActivityDetector.Params base = new ActivityDetector.Params();
  private String sensitivity = "medium";
  private String override = "";
  private boolean started;
  private volatile double lastLux = -1;
  private volatile long lastSampleT;
  private volatile long lastEventT;
  private volatile double lastBaseline;
  private volatile boolean lastActive;
  volatile String screen = "on";

  private final Runnable tick = new Runnable() {
    @Override public void run() {
      long now = System.currentTimeMillis();
      if (lastLux >= 0 && now - lastSampleT >= TICK_MS - 100) feed(now, lastLux);
      main.postDelayed(this, TICK_MS);
    }
  };

  private Hardware(Context c) {
    ctx = c;
    worker.start();
    main = new Handler(worker.getLooper());
    sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
    light = sm != null ? sm.getDefaultSensor(Sensor.TYPE_LIGHT) : null;
    accel = sm != null ? sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) : null;
    pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
    dpm = (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
    admin = new ComponentName(c, AdminReceiver.class);
  }

  void setSink(Sink s) { sink = s; }

  synchronized void start() {
    if (started) return;
    started = true;
    if (light != null) sm.registerListener(this, light, SensorManager.SENSOR_DELAY_NORMAL, main);
    else Log.w(TAG, "No light sensor on this device");
    main.postDelayed(tick, TICK_MS);
  }

  synchronized void stop() {
    if (!started) return;
    started = false;
    if (sm != null) sm.unregisterListener(this);
    tapListening = false;
    main.removeCallbacks(tick);
    releaseCpuLock();
  }

  // ------------------------------------------------------------ configuration
  /** Applies the presence section of the device configuration pushed by the backend. */
  synchronized void applyPresence(JSONObject p) {
    if (p == null) return;
    ActivityDetector.Params b = new ActivityDetector.Params();
    b.minAbsLux = p.optDouble("min_abs_lux", b.minAbsLux);
    b.minRelChange = p.optDouble("min_rel_change", b.minRelChange);
    b.minGapMs = (long) (p.optDouble("min_event_gap_s", b.minGapMs / 1000.0) * 1000);
    b.holdMs = (long) (p.optDouble("activity_hold_s", b.holdMs / 1000.0) * 1000);
    base = b;
    sensitivity = p.optString("sensitivity", "medium");
    String provider = p.optString("provider", "light_sensor");
    lightEnabled = p.optBoolean("enabled", true) && ("light_sensor".equals(provider) || "combined".equals(provider));
    lightsOffEnabled = p.optBoolean("sleep_on_lights_off", true);
    lightsOff.setOffLux(p.optDouble("lights_off_lux", 10));
    refreshParams();
  }

  /** Applies the display section: whether a knock wakes a screen that is really off, and how light it may be. */
  synchronized void applyDisplay(JSONObject d) {
    if (d == null) return;
    wakeOnTap = d.optBoolean("wake_on_tap", true);
    tap.setParams(TapDetector.Params.forSensitivity(d.optString("tap_sensitivity", "medium")));
    if (!wakeOnTap) stopTapListening();
    else if ("off".equals(screen)) startTapListening();
  }

  private synchronized void startTapListening() {
    if (tapListening || accel == null || !wakeOnTap || sm == null) return;
    tap.arm(System.currentTimeMillis());
    tapListening = sm.registerListener(this, accel, SensorManager.SENSOR_DELAY_GAME, main);
  }

  private synchronized void stopTapListening() {
    if (!tapListening) return;
    tapListening = false;
    if (sm != null && accel != null) sm.unregisterListener(this, accel);
  }

  synchronized void setSensitivityOverride(String v) {
    override = v == null ? "" : v;
    refreshParams();
  }

  private void refreshParams() {
    String s = override.isEmpty() ? sensitivity : override;
    detector.setParams(base.withSensitivity(s));
  }

  // ------------------------------------------------------------ sensing
  @Override public void onSensorChanged(SensorEvent e) {
    if (e.values == null || e.values.length == 0) return;
    long now = System.currentTimeMillis();
    if (e.sensor.getType() == Sensor.TYPE_ACCELEROMETER) {
      if (e.values.length >= 3 && tap.onSample(now, e.values[0], e.values[1], e.values[2])) {
        Sink s = sink;
        if (s != null) s.emit("tap", "{\"t\":" + now + "}");
      }
      return;
    }
    // This sensor delivers two near-simultaneous readings per cycle (differing by about 1 lux); keep the first.
    if (now - lastEventT < 50) return;
    lastEventT = now;
    lastLux = e.values[0];
    feed(now, lastLux);
  }

  @Override public void onAccuracyChanged(Sensor s, int accuracy) { }

  private void feed(long t, double lux) {
    ActivityDetector.Result r = detector.onSample(t, lux);
    lastSampleT = t;
    lastBaseline = r.baseline;
    lastActive = r.active;
    synchronized (log) {
      log.addLast(new double[] {t, lux, r.baseline, r.active ? 1 : 0});
      while (log.size() > LOG_MAX) log.removeFirst();
    }
    boolean off = lightsOff.onSample(t, lux);
    Sink s = sink;
    if (s == null) return;
    try {
      // The page needs a reading about once a second, not on every callback.
      if (t - lastLuxEmit >= 900 || r.event || off) {
        lastLuxEmit = t;
        JSONObject o = new JSONObject();
        o.put("t", t); o.put("lux", round(lux)); o.put("baseline", round(r.baseline)); o.put("active", r.active);
        s.emit("lux", o.toString());
      }
      if (off && lightsOffEnabled) {
        JSONObject o = new JSONObject();
        o.put("t", t); o.put("lux", round(lux));
        s.emit("lights_off", o.toString());
      }
      if (r.event && lightEnabled && !off) {
        JSONObject a = new JSONObject();
        a.put("t", t); a.put("lux", round(lux)); a.put("delta", round(r.smoothed - r.baseline));
        s.emit("activity", a.toString());
      }
    } catch (JSONException ignored) { }
  }

  /** Called when the app changes the backlight, so the resulting change in the reading is not taken for the room. */
  void noteBrightnessChange() { lightsOff.suppressUntil(System.currentTimeMillis() + 12000); }

  private static double round(double v) { return Math.round(v * 10.0) / 10.0; }

  JSONObject sensorInfo() {
    JSONObject o = new JSONObject();
    try {
      o.put("hasSensor", light != null);
      o.put("hasAccelerometer", accel != null);
      if (light != null) {
        o.put("name", light.getName()); o.put("vendor", light.getVendor());
        o.put("maxRange", light.getMaximumRange()); o.put("resolution", light.getResolution());
        o.put("minDelayUs", light.getMinDelay());
      }
      o.put("lux", lastLux < 0 ? JSONObject.NULL : round(lastLux));
      o.put("baseline", round(lastBaseline)); o.put("active", lastActive);
    } catch (JSONException ignored) { }
    return o;
  }

  JSONArray sensorLog() {
    JSONArray a = new JSONArray();
    synchronized (log) {
      for (double[] s : log) {
        JSONArray row = new JSONArray();
        try { row.put((long) s[0]); row.put(round(s[1])); row.put(round(s[2])); row.put((int) s[3]); } catch (JSONException ignored) { }
        a.put(row);
      }
    }
    return a;
  }

  // ------------------------------------------------------------ screen
  boolean adminActive() { return dpm != null && dpm.isAdminActive(admin); }

  // Opt-in diagnostic workaround for the AVE panel losing scanout after DRM suspend.
  private volatile boolean backlightSleeping;
  private int savedBacklight = 128;
  boolean backlightSleeping() { return backlightSleeping; }
  private boolean backlightOnly() {
    return "AVE-V5 Max".equals(android.os.Build.MODEL)
        && "1".equals(ctx.getSharedPreferences("hq", Context.MODE_PRIVATE)
            .getString("hq.display.backlight_only", ""));
  }
  private boolean writeBacklight(int value) {
    Process p = null;
    try {
      if (value < 0 || value > 65535) return false;
      p = new ProcessBuilder("su", "-c", "echo " + value
          + " > /sys/class/backlight/backlight/brightness").start();
      if (!p.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) { p.destroy(); return false; }
      return p.exitValue() == 0;
    } catch (Exception e) { Log.w(TAG, "Backlight write failed", e); return false; }
  }
  /** The raw level of the panel's backlight, or -1 when this frame does not expose it. */
  int backlightRaw() {
    try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader(
        "/sys/class/backlight/backlight/brightness"))) {
      return Integer.parseInt(r.readLine().trim());
    } catch (Exception e) { return -1; }
  }

  private boolean sleepBacklight() {
    // Already dark: the level worth restoring is the one saved when it went dark, not the zero that is there now.
    if (backlightSleeping) return true;
    try {
      int raw = backlightRaw();
      if (raw > 0) savedBacklight = raw;
      acquireCpuLock();
      if (!writeBacklight(0)) { releaseCpuLock(); return false; }
      backlightSleeping = true;
      screen = "off";
      startTapListening();
      Log.i(TAG, "Backlight-only sleep; panel kept initialized");
      return true;
    } catch (Exception e) { releaseCpuLock(); Log.w(TAG, "Backlight sleep failed", e); return false; }
  }

  String screenCapability() { return adminActive() ? "device_admin (lockNow)" : "black_only"; }

  /**
   * Turns the screen really off when the app is a device administrator; returns false otherwise so the caller can
   * fall back to a black overlay. A partial wake lock keeps the CPU (and so the light sensor) running meanwhile.
   */
  boolean sleepReal() {
    if (backlightOnly()) return sleepBacklight();
    if (!adminActive()) return false;
    try {
      acquireCpuLock();
      dpm.lockNow();
      screen = "off";
      startTapListening();
      return true;
    } catch (SecurityException e) {
      Log.w(TAG, "lockNow refused", e);
      releaseCpuLock();
      return false;
    }
  }

  /** Brings the screen back after a real off (touch cannot do it, only a wake-up). */
  @SuppressWarnings("deprecation")
  void wakeReal() {
    if (backlightSleeping) {
      boolean restored = false;
      for (int attempt = 0; attempt < 3 && !restored; attempt++) restored = writeBacklight(savedBacklight);
      // If root keeps refusing, Android's own brightness pipeline (nudged by the activity) brings the light back.
      if (!restored) Log.e(TAG, "Could not restore backlight directly; leaving it to Android");
      backlightSleeping = false;
    }
    stopTapListening();
    PowerManager.WakeLock w = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK
        | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE, "homehq:wake");
    w.acquire(3000);
    releaseCpuLock();
  }

  private void acquireCpuLock() {
    if (cpuLock == null) cpuLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "homehq:sensor");
    if (!cpuLock.isHeld()) cpuLock.acquire();
  }

  private void releaseCpuLock() {
    if (cpuLock != null && cpuLock.isHeld()) cpuLock.release();
  }

  boolean isInteractive() { return pm.isInteractive(); }

  Context context() { return ctx; }
}
