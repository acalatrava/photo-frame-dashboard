import io
from datetime import datetime

import pytest
from PIL import Image

from app.schemas.config import migrate_device
from tests.helpers import connect_ha, set_config, wait_for
from tests.mock_frigate import MockFrigate
from tests.mock_ha import MockServer


def auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def mock():
    s = MockServer().start()
    yield s
    s.stop()


@pytest.fixture()
def frigate():
    f = MockFrigate().start()
    yield f
    f.stop()


PEOPLE = [{"id": "ana", "name": "Ana", "color": "#2D5BFF"}, {"id": "leo", "name": "Leo", "color": "#E8541E"}]


def test_chores_per_person_weekdays_and_day_reset(paired):
    c, dev, token = paired
    today_wd = datetime.now().weekday()
    other = (today_wd + 3) % 7
    set_config(c, people=PEOPLE, chores=[
        {"id": "basura", "title": "Sacar la basura", "icon": "box", "person_ids": ["ana", "leo"]},
        {"id": "cama", "title": "Hacer la cama", "person_ids": ["leo"], "days": [today_wd]},
        {"id": "otro", "title": "Otro día", "person_ids": ["ana"], "days": [other]},
        {"id": "casa", "title": "Ventilar", "person_ids": []},
    ])
    dash = c.get("/api/v1/device/dashboard", headers=auth(token)).json()["chores"]
    keys = {(i["id"], i["person_id"]) for i in dash["items"]}
    assert keys == {("basura", "ana"), ("basura", "leo"), ("cama", "leo"), ("casa", None)}
    assert not any(i["done"] for i in dash["items"])

    r = c.post("/api/v1/device/chores/done", headers=auth(token),
               json={"ops": [{"chore_id": "basura", "person_id": "leo", "done": True}]})
    assert r.status_code == 200 and r.json()["errors"] == []
    done = {(i["id"], i["person_id"]) for i in r.json()["chores"]["items"] if i["done"]}
    assert done == {("basura", "leo")}  # Ana's check is independent

    # absolute and idempotent: repeating the same op changes nothing, then it can be undone
    c.post("/api/v1/device/chores/done", headers=auth(token),
           json={"ops": [{"chore_id": "basura", "person_id": "leo", "done": True}] * 2})
    r = c.post("/api/v1/device/chores/done", headers=auth(token),
               json={"ops": [{"chore_id": "basura", "person_id": "leo", "done": False}]})
    assert not any(i["done"] for i in r.json()["chores"]["items"])


def test_chores_validation(paired):
    c, dev, token = paired
    set_config(c, people=PEOPLE, chores=[{"id": "a", "title": "A", "person_ids": ["ana"]}])
    h = auth(token)
    bad = c.post("/api/v1/device/chores/done", headers=h, json={"ops": [
        {"chore_id": "a", "person_id": "leo", "done": True},           # not assigned
        {"chore_id": "zzz", "person_id": "", "done": True},            # unknown chore
        {"chore_id": "a", "person_id": "ana", "done": True, "day": "2001-01-01"},  # too old
    ]}).json()
    assert len(bad["errors"]) == 3
    assert not any(i["done"] for i in bad["chores"]["items"])
    cfg = c.get("/api/v1/admin/config").json()["config"]
    cfg["chores"] = [{"id": "x", "title": "X", "days": [9]}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422
    cfg["chores"] = [{"id": "x", "title": "X", "icon": "nope"}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422


def test_cover_controls_and_entity_meta(paired, mock):
    c, dev, token = paired
    connect_ha(c, mock, authorized=("cover.persiana_salon", "scene.cine", "camera.entrada"))
    ents = {e["entity_id"]: e for e in c.get("/api/v1/admin/homeassistant/entities").json()}
    assert ents["cover.persiana_salon"]["controllable"] and "camera.entrada" in ents
    set_config(c, homeassistant={"entity_meta": {"scene.cine": {"name": "Peli", "icon": "film", "color": "#112233"}}})
    dash = c.get("/api/v1/device/dashboard", headers=auth(token)).json()
    assert dash["ha"]["meta"]["scene.cine"] == {"name": "Peli", "icon": "film", "color": "#112233"}
    cover = next(e for e in dash["ha"]["entities"] if e["entity_id"] == "cover.persiana_salon")
    assert cover["attributes"]["current_position"] == 0
    h = auth(token)
    assert c.post("/api/v1/device/ha/service", headers=h, json={
        "entity_id": "cover.persiana_salon", "service": "set_cover_position", "data": {"position": 40}}).status_code == 200
    wait_for(lambda: mock.ha.states["cover.persiana_salon"]["attributes"]["current_position"] == 40)
    assert c.post("/api/v1/device/ha/service", headers=h, json={
        "entity_id": "cover.persiana_salon", "service": "set_cover_position", "data": {"position": 140}}).status_code == 422
    assert c.post("/api/v1/device/ha/service", headers=h, json={
        "entity_id": "cover.persiana_salon", "service": "open_cover"}).status_code == 200
    wait_for(lambda: mock.ha.states["cover.persiana_salon"]["state"] == "open")
    bad = c.get("/api/v1/admin/config").json()["config"]
    bad["homeassistant"]["entity_meta"] = {"scene.cine": {"icon": "nope"}}
    assert c.put("/api/v1/admin/config", json=bad).status_code == 422


def jpeg_ok(data):
    return Image.open(io.BytesIO(data)).format == "JPEG"


def test_frigate_cameras_snapshot_and_signed_stream(paired, frigate):
    c, dev, token = paired
    set_config(c, frigate={"url": frigate.url}, cameras=[
        {"id": "patio", "name": "Patio", "source": "frigate", "frigate_camera": "patio", "fps": 10},
        {"id": "off", "name": "Apagada", "source": "frigate", "frigate_camera": "entrada", "enabled": False},
    ])
    assert c.get("/api/v1/admin/frigate/cameras").json() == ["entrada", "patio"]
    assert jpeg_ok(c.get("/api/v1/admin/cameras/patio/snapshot").content)

    cams = c.get("/api/v1/device/dashboard", headers=auth(token)).json()["cameras"]
    assert [x["id"] for x in cams] == ["patio"]  # disabled cameras are not offered
    snap = c.get(cams[0]["snapshot"])
    assert snap.status_code == 200 and jpeg_ok(snap.content)
    # tampered signature or other camera -> refused
    assert c.get(cams[0]["snapshot"][:-3] + "abc").status_code == 403
    assert c.get(cams[0]["snapshot"].replace("/patio/", "/off/")).status_code == 403

    with c.stream("GET", cams[0]["stream"]) as r:
        assert r.status_code == 200 and r.headers["content-type"].startswith("multipart/x-mixed-replace")
        buf = b""
        for chunk in r.iter_bytes():
            buf += chunk
            if buf.count(b"--homehqframe") >= 3:
                break
    assert buf.count(b"Content-Type: image/jpeg") >= 3


def test_ha_camera_requires_authorisation_and_hides_token(paired, mock):
    c, dev, token = paired
    connect_ha(c, mock, authorized=("camera.entrada",))
    set_config(c, cameras=[{"id": "ent", "name": "Entrada", "source": "ha", "ha_entity": "camera.entrada"}])
    cams = c.get("/api/v1/device/dashboard", headers=auth(token)).json()
    assert jpeg_ok(c.get(cams["cameras"][0]["snapshot"]).content)
    assert "secret-cam-token" not in str(cams)
    set_config(c, homeassistant={"authorized_entities": []})
    assert c.get(cams["cameras"][0]["snapshot"]).status_code == 502  # no longer authorised


def test_camera_failures_are_clean(paired):
    c, dev, token = paired
    set_config(c, frigate={"url": "http://127.0.0.1:1"}, cameras=[
        {"id": "p", "name": "P", "source": "frigate", "frigate_camera": "patio"}])
    cams = c.get("/api/v1/device/dashboard", headers=auth(token)).json()["cameras"]
    assert c.get(cams[0]["stream"]).status_code == 502
    assert c.get("/api/v1/admin/frigate/cameras").status_code == 502
    cfg = c.get("/api/v1/admin/config").json()["config"]
    cfg["cameras"] = [{"id": "z", "name": "Z", "source": "ha", "ha_entity": "light.x"}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422


def test_old_sensor_defaults_are_migrated_but_custom_values_kept():
    old = {"presence": {"min_abs_lux": 8, "min_rel_change": 0.25}}
    assert migrate_device(old)["presence"]["min_abs_lux"] == 2.5
    custom = {"presence": {"min_abs_lux": 8, "min_rel_change": 0.4}}
    assert migrate_device(custom)["presence"]["min_abs_lux"] == 8


def test_week_recurrence_modes():
    from datetime import date, timedelta

    from app.schemas.config import Chore
    from app.services.chores.service import is_due

    def due(c, d):
        return is_due(c, d.isoformat())

    monday = date(2026, 10, 19)  # ISO week 43 (odd)
    assert monday.isocalendar().week == 43
    odd = Chore(id="a", title="A", week_mode="odd")
    even = Chore(id="b", title="B", week_mode="even")
    assert due(odd, monday) and due(odd, monday + timedelta(days=6)) and not due(odd, monday + timedelta(days=7))
    assert not due(even, monday) and due(even, monday + timedelta(days=7))

    every3 = Chore(id="c", title="C", week_mode="every", every_weeks=3, start_date="2026-10-21", days=[5])
    saturday = monday + timedelta(days=5)
    assert due(every3, saturday)                          # week of the start date
    assert not due(every3, saturday + timedelta(days=7))
    assert not due(every3, saturday + timedelta(days=14))
    assert due(every3, saturday + timedelta(days=21))
    assert not due(every3, monday)                        # right week, wrong weekday
    assert due(every3, saturday - timedelta(days=21))     # also counts backwards from the start

    assert due(Chore(id="d", title="D"), monday)          # default: every week, every day


def test_week_recurrence_validation(paired):
    c, dev, token = paired
    cfg = c.get("/api/v1/admin/config").json()["config"]
    cfg["chores"] = [{"id": "x", "title": "X", "week_mode": "every", "every_weeks": 2}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422     # needs a start date
    cfg["chores"] = [{"id": "x", "title": "X", "week_mode": "every", "every_weeks": 1, "start_date": "2026-10-19"}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422     # "every 1 week" is just "all"
    cfg["chores"] = [{"id": "x", "title": "X", "week_mode": "every", "every_weeks": 2, "start_date": "2026-10-19"}]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 200


def test_nav_order_is_validated_normalised_and_sent_to_frames(paired):
    c, dev, token = paired
    boot = c.get("/api/v1/device/bootstrap", headers=auth(token)).json()["config"]["general"]
    assert boot["nav_order"] == ["calendar", "photos", "chores", "house", "cameras", "shopping", "menu", "music"]
    cfg = c.get("/api/v1/admin/config").json()["config"]
    cfg["general"]["nav_order"] = ["shopping", "house", "house"]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 200
    boot = c.get("/api/v1/device/bootstrap", headers=auth(token)).json()["config"]["general"]
    assert boot["nav_order"] == ["shopping", "house", "calendar", "photos", "chores", "cameras", "menu", "music"]
    cfg["general"]["nav_order"] = ["settings"]
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 422


def test_chore_history_shows_what_was_ticked_and_what_was_missed(paired):
    from datetime import date, timedelta
    c, dev, token = paired
    h = auth(token)
    today = date.today()
    iso = lambda back: (today - timedelta(days=back)).isoformat()  # noqa: E731
    set_config(c, people=PEOPLE, chores=[
        {"id": "cama", "title": "Hacer la cama", "person_ids": ["leo"], "since": iso(30), "time": "08:00"},
        {"id": "basura", "title": "Basura", "person_ids": ["ana"], "since": iso(30)},
        {"id": "pago", "title": "Pagar la luz", "week_mode": "once", "start_date": iso(2), "since": iso(30)},
        {"id": "nueva", "title": "Recién creada", "person_ids": []},
    ])
    cfg = c.get("/api/v1/admin/config").json()["config"]
    assert next(x for x in cfg["chores"] if x["id"] == "nueva")["since"] == today.isoformat()

    c.post("/api/v1/device/chores/done", headers=h, json={"ops": [
        {"chore_id": "cama", "person_id": "leo", "done": True, "day": iso(1)}]})
    hist = c.get("/api/v1/device/chores/history?days=7", headers=h).json()
    assert [d["day"] for d in hist["days"]] == [iso(i) for i in range(1, 8)]
    yesterday = hist["days"][0]
    got = {(i["id"], i["done"]) for i in yesterday["items"]}
    assert got == {("cama", True), ("basura", False)}
    assert (yesterday["done"], yesterday["total"]) == (1, 2)
    assert not any(i["id"] == "nueva" for d in hist["days"] for i in d["items"])

    due_day = next(d for d in hist["days"] if d["day"] == iso(2))
    pago = next(i for i in due_day["items"] if i["id"] == "pago")
    assert pago["done"] is False
    assert not any(i["id"] == "pago" for d in hist["days"] if d["day"] != iso(2) for i in d["items"])

    c.post("/api/v1/device/chores/done", headers=h, json={"ops": [{"chore_id": "pago", "person_id": "", "done": True}]})
    again = c.get("/api/v1/admin/chores/history?days=7").json()
    pago = next(i for d in again["days"] if d["day"] == iso(2) for i in d["items"] if i["id"] == "pago")
    assert pago["done"] is True and pago["done_on"] == today.isoformat()
    assert c.get("/api/v1/device/chores/history?days=99", headers=h).status_code == 422


def test_chore_alert_defaults_and_task_sound(paired):
    from app.schemas.config import DeviceConfig
    c, dev, token = paired
    alert = DeviceConfig().sounds.chore_alert
    assert alert.enabled and alert.sound == "task" and alert.snooze_min == 10 and alert.duration_s == 15
    off = DeviceConfig.model_validate({"sounds": {"chore_alert": {"enabled": False, "snooze_min": 0}}}).sounds.chore_alert
    assert not off.enabled and off.snooze_min == 0
    r = c.post("/api/v1/admin/devices/%s/trigger" % dev, json={"action": "alert", "message": "x", "sound": "task"})
    assert r.status_code == 200, r.text
    assert c.post("/api/v1/admin/devices/%s/trigger" % dev, json={"action": "chore"}).status_code == 200


def test_old_chore_alert_length_and_tap_wake_defaults():
    from app.schemas.config import DeviceConfig
    old = DeviceConfig.model_validate(migrate_device({"sounds": {"chore_alert": {"duration_s": 90, "snooze_min": 5}}}))
    assert old.sounds.chore_alert.duration_s == 15 and old.sounds.chore_alert.snooze_min == 5
    kept = DeviceConfig.model_validate(migrate_device({"sounds": {"chore_alert": {"duration_s": 40}}}))
    assert kept.sounds.chore_alert.duration_s == 40
    d = DeviceConfig().display
    assert d.wake_on_tap is True and d.tap_sensitivity == "medium"


def test_always_on_brightness_becomes_manual_that_never_sleeps():
    from app.schemas.config import DeviceConfig
    old = DeviceConfig.model_validate(migrate_device({"display": {"brightness_mode": "always_on", "brightness_max": 70}}))
    assert old.display.brightness_mode == "manual" and old.display.screen_off == "never"
    assert old.display.brightness_level == 70
    manual = DeviceConfig.model_validate(migrate_device({"display": {"brightness_mode": "manual", "brightness_max": 55, "screen_off": "black"}}))
    assert manual.display.brightness_level == 55 and manual.display.screen_off == "black"
    fresh = DeviceConfig().display
    assert fresh.rest_dim is False and fresh.rest_brightness == 10
    assert DeviceConfig.model_validate({"photos": {"fit": "fill"}}).photos.fit == "fill"


@pytest.fixture()
def memory_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from sqlalchemy.pool import StaticPool
    from app.core.db import Base
    import app.models  # noqa: F401
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        yield db
    engine.dispose()


def _house(chores):
    from app.schemas.config import GlobalConfig
    base = GlobalConfig().model_dump()
    base["people"] = PEOPLE
    base["chores"] = chores
    return GlobalConfig.model_validate(base)


def _ticks(db, chore, day, person=""):
    from app.models import ChoreLog
    db.add(ChoreLog(chore_id=chore, day=day, person_id=person))
    db.flush()


def _item(snap, chore_id):
    return next((i for i in snap["items"] if i["id"] == chore_id), None)


def test_mandatory_chore_comes_back_until_it_is_done(memory_db):
    from app.services.chores import service
    # Mondays and Thursdays: 2026-11-02 is a Monday.
    rule = {"days": [0, 3], "since": "2026-10-01", "person_ids": ["leo"]}
    g = _house([
        {"id": "arenero", "title": "Arenero", "mandatory": True, "mandatory_since": "2026-11-01", **rule},
        {"id": "plantas", "title": "Plantas", **rule},
    ])
    db = memory_db

    monday = service.snapshot(db, g, "2026-11-02")
    assert _item(monday, "arenero")["overdue"] is False and _item(monday, "arenero")["mandatory"] is True
    assert _item(monday, "plantas")["mandatory"] is False

    for day in ("2026-11-03", "2026-11-04"):
        snap = service.snapshot(db, g, day)
        assert _item(snap, "arenero")["overdue"] is True and _item(snap, "arenero")["done"] is False
        assert _item(snap, "plantas") is None

    _ticks(db, "arenero", "2026-11-04", "leo")
    wednesday = service.snapshot(db, g, "2026-11-04")
    assert _item(wednesday, "arenero")["done"] is True and _item(wednesday, "arenero")["overdue"] is False
    thursday = service.snapshot(db, g, "2026-11-05")
    assert _item(thursday, "arenero")["overdue"] is False and _item(thursday, "arenero")["done"] is False
    _ticks(db, "arenero", "2026-11-05", "leo")
    assert _item(service.snapshot(db, g, "2026-11-06"), "arenero") is None

    # Missed on Monday and again on Thursday: one single pending check, not two.
    assert _item(service.snapshot(db, g, "2026-11-10"), "arenero")["overdue"] is True
    thursday_again = service.snapshot(db, g, "2026-11-12")
    assert len([i for i in thursday_again["items"] if i["id"] == "arenero"]) == 1
    assert _item(thursday_again, "arenero")["overdue"] is True


def test_a_chore_made_mandatory_today_does_not_bring_back_old_days(memory_db):
    from app.services.chores import service
    g = _house([{"id": "arenero", "title": "Arenero", "days": [0], "since": "2026-10-01", "mandatory": True,
                 "mandatory_since": "2026-11-03"}])
    db = memory_db
    assert _item(service.snapshot(db, g, "2026-11-04"), "arenero") is None
    assert _item(service.snapshot(db, g, "2026-11-09"), "arenero")["overdue"] is False
    assert _item(service.snapshot(db, g, "2026-11-10"), "arenero")["overdue"] is True


def test_mandatory_history_counts_a_late_tick_and_the_server_stamps_the_day(paired, memory_db, monkeypatch):
    from datetime import date
    from app.services.chores import service
    g = _house([{"id": "arenero", "title": "Arenero", "days": [0, 3], "since": "2026-10-01", "mandatory": True,
                 "mandatory_since": "2026-11-01"}])
    db = memory_db
    _ticks(db, "arenero", "2026-11-04")
    with monkeypatch.context() as patch:
        patch.setattr(service, "local_day", lambda *_a, **_k: "2026-11-06")
        hist = service.history(db, g, 7)
    days = {d["day"]: d["items"] for d in hist["days"]}
    monday = next(i for i in days["2026-11-02"])
    assert monday["done"] is True and monday["done_on"] == "2026-11-04" and monday["mandatory"] is True
    thursday_items = days["2026-11-05"]
    assert thursday_items[0]["done"] is False

    c, dev, token = paired
    set_config(c, people=PEOPLE, chores=[{"id": "gato", "title": "Gato", "mandatory": True}])
    cfg = c.get("/api/v1/admin/config").json()["config"]
    assert next(x for x in cfg["chores"] if x["id"] == "gato")["mandatory_since"] == date.today().isoformat()
    cfg["chores"][0]["mandatory"] = False
    assert c.put("/api/v1/admin/config", json=cfg).status_code == 200
    cfg = c.get("/api/v1/admin/config").json()["config"]
    assert cfg["chores"][0]["mandatory_since"] == ""
