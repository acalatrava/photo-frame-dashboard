# Frameo AVE-V5 Max (RK3326): initial ADB report

Initial, read-only identification of one AVE-V5 Max, reported by its owner on
2026-11-04. This is a separate build from the other RK3326 Frameo frames in this
repository. Do not apply their root or flash procedures based on the SoC alone.

## Observed identity and access

| Item | Observed value |
| --- | --- |
| Frame model | AVE-V5 Max |
| Product / device | `rk3326_go` / `rk3326_go` |
| Manufacturer / platform | `rockchip` / `rk3326` |
| Android | 9 (SDK 28) |
| Build ID | `AVE-V5 Max.user.2026-08-10+09:24:43` |
| Fingerprint | `rockchip/rk3326_go/rk3326_go:9/PI/zhouliang08100923:user/release-keys` |
| ADB route | Network ADB at port 5555; connected after a frame restart and IP change |
| ADB identity | `uid=2000(shell)`; `su -c id` returns `uid=0(root)` |
| ADB properties | `service.adb.tcp.port=5555`; `persist.sys.usb.config=adb`; `sys.usb.config=adb` |

The owner enabled ADB in Frameo settings. The first network connection was
`unauthorized` without a visible authorization prompt. After restarting the frame,
the old address (`192.168.1.143`) was offline; the router showed the new address
(`192.168.1.144`), where ADB connected successfully. The Mac did not enumerate a
USB ADB device during this check. This does not establish whether USB data works
with another cable or port.

The ADB serial, Wi-Fi details, and other unit identifiers are intentionally omitted.

## HomeHQ and startup (2026-11-04)

HomeHQ 3.7 (version code 20), with its bundled dashboard, was installed using
`adb install -r`. The existing WebView is Google WebView 125.0.6422.3.
The display is 1920×1080 at density 240; no density override was needed.

Enable HomeHQ's HOME alias, wait for the activity to finish enabling it, then
select it as the default home:

```sh
adb shell pm grant com.wesbos.homehq android.permission.WRITE_SECURE_SETTINGS
adb shell am start -n com.wesbos.homehq/.MainActivity --ez home true --es url app
# Wait for HomeHQ to appear before selecting its HOME component.
adb shell cmd package set-home-activity com.wesbos.homehq/.Home
```

A real reboot completed and brought HomeHQ to the foreground automatically.
Network ADB remained available, but DHCP assigned another IP; re-identify the
frame rather than assuming the previous address. Frameo remains installed as a
fallback. To restore the original HOME selection:

```sh
adb shell cmd package set-home-activity net.frameo.frame/.ui.activities.AWaitForDeferredInitCompleted
```

The dashboard's fixed 1280×800 stage initially left black side bars on this
16:9 screen. A local dashboard update expands the logical stage to match the
viewport while preserving a uniform scale. The updated APK was installed and
visually checked on this frame; viewport calculations were also checked at
1280×800 and 1920×1200 (16:10), and 1280×720 and 1920×1080 (16:9).

## Sensors and audio

`dumpsys sensorservice` exposes one accelerometer with live readings. No light,
proximity or gyroscope sensor is exposed. The RK809 audio codec exposes playback
and capture, and Android declares speaker and built-in microphone routes.
A temporary app recorded and played back ten seconds; the owner heard no voice.
Physical microphone functionality is therefore unconfirmed. Speaker playback
has not been independently confirmed with a known audible sample. The temporary
app was uninstalled; recorded audio remained in RAM only.

## Further hardware checks

### Display off and touch wake (2026-11-04)

Two temporary tests turned the backlight fully off: writing zero to
`/sys/class/backlight/backlight/brightness` as root, and Android's
`input keyevent 223` (sleep). In the first test, no raw touchscreen events were
observed from `/dev/input/event2` during the capture interval. In both tests the
owner reported that touching the panel did not wake it. Android sleep reported
`mWakefulness=Asleep` and `Display Power: state=OFF`.

Both tests restored the display automatically; `input keyevent 224` returned it
to `Awake` / `ON`. The touch controller is `gsl3673_800x1280`; no gesture or
double-tap wake switch was found in the inspected sysfs paths. Touch wake from
real display-off has therefore not been achieved on this firmware. HomeHQ's
black overlay preserves touch wake with some residual backlight; real sleep
needs another wake source, such as the power key or a remote wake command.
HomeHQ was not made a device administrator or switched permanently to real
display-off during these tests.

Continue with read-only ADB inspection first. Check the Frameo version, kernel,
memory, storage layout, `ro.debuggable`, `ro.secure`, SELinux state, and whether a
storage backup can be obtained. Do not flash a boot image or run another RK3326 frame's
commands until the exact board, partition layout, and a verified backup are known.

Network ADB is reachable by other devices on the local network. Keep it on a
trusted network and turn it off in Frameo settings when it is no longer needed.
