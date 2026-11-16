# Home HQ: chores, cameras and Frigate

## Chores (*Tareas*)

Admin panel > *Tareas*. A chore has a title, an icon, an optional time, the people who do it and the weekdays it applies to.

- Every selected person gets **their own check** each day: "Hacer la cama" for two children is two checks. A chore
  with nobody selected is one shared check for the whole house ("Casa" column on the frame).
- No weekday selected means every day.
- **Weeks it repeats**: every week, even weeks, odd weeks, or every N weeks (2 to 12) counting from a starting week.
  Even/odd use the ISO week number (the week of 19 October 2026 is week 43, odd). ISO years with 53 weeks have two odd
  weeks in a row at the New Year, which is why *Cada varias semanas* is the reliable option for a strict alternation.
  Example: "Cambiar las sábanas", Saturday, every 2 weeks starting this week.
- The *Hoy* screen shows each person's pending chores under their calendar events; tap one to tick it (a message offers
  to undo). Shared chores only appear in the *Tareas* tab and in the counter of the *Tareas* card.
- On the frame the *Tareas* tab appears as soon as at least one chore exists. Tap a chore to tick it, tap again to undo.
  The *Hoy* screen shows how far each person is.
- Completion is stored per local day (server time zone), so every day starts clean without a reset job. Ticks are absolute
  states ("done" / "not done"): the last tap wins, even when two frames disagree. A frame that is offline queues its
  taps and replays them (today or yesterday only) when it reconnects. History older than 120 days is deleted.
- People do not need a Home Assistant account.

### Alert when a chore is due

A chore that has a **time** takes over the whole screen when that time comes, with a sound of its own (*Tarea*, a short
rising tune and a bright ding that repeats until it is dealt with). If the screen is resting, the frame lights up first and
shows the alert at full brightness, even at night. The alert offers **Hecho** (ticks it for everyone it names), **Posponer**
(it comes back after 10 minutes, if it is still not done) and **Cerrar**.

- Chores with the same time are shown together: one chore for several people is one alert that names them all.
- Nothing appears for a chore that is already ticked, and an overdue one-off chore does not keep ringing every day.
- A frame that was busy (an alarm, the hourly show) or has just restarted still reminds within the next 5 minutes.
- Per frame, under *Marcos > Sonido*: switch it on or off, the sound (including *Tarea*), the volume, how long it stays
  (default 15 s), the snooze minutes (0 hides the button) and whether the chore is read aloud. There is a *Probar aviso de
  tarea* button, and the trigger API accepts `{"action": "chore"}` for the same test.

### Managing many chores in the panel

*Tareas* is built for long lists. Search by name, filter by person (or the whole house) and by kind (repeating, one-off,
paused), and group the list by person or as a plain list sorted by time. Each chore is one row (kind, schedule, who, time);
click it to edit it in a window, where it can also be duplicated (handy to give the same chore to another person) or
deleted. Each person's group has an **Añadir para …** button. Changes are kept until *Guardar* is pressed; a note says so
while there are unsaved changes.

### Mandatory chores

A repeating chore can be marked **Obligatoria** in the panel (off by default). If nobody ticks it on a day it is due, it comes back the next day, and the one after, until somebody does (the litter box, for instance). Only days since the chore was made mandatory count, and the look-back is capped at 60 days. A carried chore shows as overdue on the frame and still raises its timed alert. In the history a missed day turns into done when it is ticked late, and shows the day it was finally done.

### History

On the frame, the *Tareas* tab has a row of days: today and the previous 7. Each past day shows how many chores were done
(green when all, amber when some, red when none). Tap a day to see, per person, what was done and what was missed (a one-off
chore that was ticked later says on which day). The history is read only; to correct yesterday, tick it from the panel's
data or from the frame before midnight. In the panel, *Tareas > Últimos días* shows the same week.

- A chore is only counted from the day it was created (`since`, filled in by the server), so a new chore does not appear as
  missed on days when it did not exist. Chores saved before this existed count for the whole history.
- The history is calculated from the chores as they are now: a chore that has been changed or deleted is shown as its current
  rules say. Ticks are kept 120 days. REST: `GET /api/v1/device/chores/history?days=7` (up to 30) and
  `GET /api/v1/admin/chores/history`.
- Status: tested with automated tests and in a desktop browser; not tried on the PF1007L itself.

## Cameras (*Cámaras*)

Admin panel > *Cámaras*. Sources:

| Source | Needs | How it is fetched |
| --- | --- | --- |
| Frigate | Frigate URL (for example `http://192.168.1.10:5000`) | `GET /api/<camera>/latest.jpg` |
| Home Assistant camera | the `camera.*` entity (it is authorised automatically) | `GET /api/camera_proxy/<entity>` |
| Image URL | any JPEG snapshot URL | plain GET |

Use *Detectar cámaras de Frigate* to list the cameras and pick them from a menu, then *Vista previa* to check one.

Design: the frames never talk to Frigate or Home Assistant. The backend fetches snapshots and republishes them as a
multipart MJPEG stream from a signed per-device URL (`/media/cam/<device>/<camera>/stream`), which the WebView shows in
a plain image. Credentials stay on the server, no extra ports are opened on the frame, and every Frigate version works.
The grid refreshes a snapshot every 3 s; tapping a camera opens the live stream (1 to 10 frames per second, set per camera).
Limits: at most 8 simultaneous streams, a stream is cut after 15 minutes, and the frame leaves the stream when you
change tab or after 5 minutes. Frigate's own `Authentication` (port 8971) is not supported yet: use the unauthenticated
port 5000 from your LAN, or put the URL behind your network rules.

Status: automated tests use a mock Frigate and a mock Home Assistant; it has not been tried against real cameras.

## Orden de las pantallas

En el panel de administración, **Marcos → Pantallas**, puedes cambiar el orden de la barra lateral del marco con los botones subir/bajar. «Hoy» siempre es la primera y «Ajustes» siempre la última, pegada al reloj; el resto es libre. El orden es global (`general.nav_order`) y los marcos lo aplican al recibir la configuración, sin reiniciar.
