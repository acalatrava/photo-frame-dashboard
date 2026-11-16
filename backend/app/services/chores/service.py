"""Household chores: recurring tasks assigned to people (or shared) and ticked off from the frames.

A chore is due on certain weekdays (all of them when none are set). A one-off chore ("once") has a due day and stays
on the list until it is ticked, then disappears from the next day on. A mandatory repeating chore behaves the same way
for its last missed day: if it was not ticked, it stays on the list the next day, and the next, until it is. Every assigned person has their own check
for the day; a chore without people is one shared check. Completion is stored per local day, so the next day
starts clean without any reset job. Ticking is an absolute state ("done" or "not done"): the last write wins.
"""
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from ...core.events import bus
from ...models import ChoreLog
from ...schemas.config import Chore, GlobalConfig

KEEP_DAYS = 120
# How far back a missed mandatory chore is looked for.
CARRY_DAYS = 60


class ChoreError(Exception):
    def __init__(self, status: int, msg: str):
        super().__init__(msg)
        self.status, self.msg = status, msg


def local_day(g: GlobalConfig, now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    return now.astimezone(ZoneInfo(g.general.timezone)).date().isoformat()


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def is_due(chore: Chore, day: str) -> bool:
    if not chore.enabled:
        return False
    d = datetime.strptime(day, "%Y-%m-%d").date()
    if chore.week_mode == "once":
        return day >= chore.start_date
    if chore.days and d.weekday() not in chore.days:
        return False
    if chore.week_mode == "even":
        return d.isocalendar().week % 2 == 0
    if chore.week_mode == "odd":
        return d.isocalendar().week % 2 == 1
    if chore.week_mode == "every":
        start = datetime.strptime(chore.start_date, "%Y-%m-%d").date()
        return ((_monday(d) - _monday(start)).days // 7) % chore.every_weeks == 0
    return True


def carries(chore: Chore) -> bool:
    """True for a repeating chore that has to be done, whichever day it ends up being done."""
    return bool(chore.enabled and chore.mandatory and chore.mandatory_since and chore.week_mode != "once")


def _previous_due(chore: Chore, day: str) -> str | None:
    """The last day before `day` on which the chore was due, not earlier than the day it became mandatory."""
    d = datetime.strptime(day, "%Y-%m-%d").date()
    floor = max(chore.since or "", chore.mandatory_since)
    for i in range(1, CARRY_DAYS + 1):
        prev = (d - timedelta(days=i)).isoformat()
        if prev < floor:
            return None
        if is_due(chore, prev):
            return prev
    return None


def _next_due(chore: Chore, day: str, limit: str) -> str | None:
    """The first day after `day`, up to `limit`, on which the chore is due again."""
    d = datetime.strptime(day, "%Y-%m-%d").date()
    for i in range(1, CARRY_DAYS + 1):
        nxt = (d + timedelta(days=i)).isoformat()
        if nxt > limit:
            return None
        if is_due(chore, nxt):
            return nxt
    return None


def _missed(chore: Chore, ticks: list[str], day: str) -> bool:
    """A mandatory chore whose last due day before `day` has not been ticked since."""
    last = _previous_due(chore, day)
    return last is not None and not any(last <= t < day for t in ticks)


def slots(chore: Chore, valid_people: set[str]) -> list[str]:
    """Person ids that have their own check; [""] for a shared chore."""
    people = [p for p in chore.person_ids if p in valid_people]
    return people or [""]


def snapshot(db: Session, g: GlobalConfig, day: str | None = None) -> dict:
    day = day or local_day(g)
    valid = {p.id for p in g.people}
    done = {(r.chore_id, r.person_id) for r in db.query(ChoreLog).filter(ChoreLog.day == day)}
    once_ids = [c.id for c in g.chores if c.week_mode == "once"]
    finished = {}
    if once_ids:
        for r in db.query(ChoreLog).filter(ChoreLog.chore_id.in_(once_ids)):
            key = (r.chore_id, r.person_id)
            finished[key] = min(finished.get(key, r.day), r.day)
    mandatory_ids = [c.id for c in g.chores if carries(c)]
    ticks: dict[tuple[str, str], list[str]] = {}
    if mandatory_ids:
        floor = (datetime.strptime(day, "%Y-%m-%d") - timedelta(days=CARRY_DAYS + 1)).date().isoformat()
        for r in db.query(ChoreLog).filter(ChoreLog.chore_id.in_(mandatory_ids), ChoreLog.day >= floor):
            ticks.setdefault((r.chore_id, r.person_id), []).append(r.day)
    items = []
    for c in g.chores:
        due = is_due(c, day)
        if not due and not carries(c):
            continue
        once = c.week_mode == "once"
        for pid in slots(c, valid):
            # A one-off chore ticked on an earlier day is finished and no longer shown.
            if once and finished.get((c.id, pid), day) < day:
                continue
            ticked = (c.id, pid) in done
            late = carries(c) and _missed(c, ticks.get((c.id, pid), []), day)
            if not due and not late:
                continue
            overdue = (once and c.start_date < day and not ticked) or (late and not ticked)
            items.append({"id": c.id, "title": c.title, "icon": c.icon, "person_id": pid or None,
                          "time": c.time or None, "done": ticked, "once": once, "overdue": overdue,
                          "mandatory": bool(c.mandatory and not once)})
    items.sort(key=lambda i: (not i["overdue"], i["time"] or "99:99", i["title"].lower()))
    return {"day": day, "configured": sum(1 for c in g.chores if c.enabled), "items": items}


def set_done(db: Session, g: GlobalConfig, chore_id: str, person_id: str, done: bool, device_id: str | None,
             day: str | None = None) -> dict:
    today = local_day(g)
    day = day or today
    # A frame that was offline may replay yesterday's ticks, but nothing older or in the future.
    allowed = {today, (datetime.strptime(today, "%Y-%m-%d") - timedelta(days=1)).date().isoformat()}
    if day not in allowed:
        raise ChoreError(422, "Día no permitido")
    chore = next((c for c in g.chores if c.id == chore_id), None)
    if not chore:
        raise ChoreError(404, "Tarea no encontrada")
    valid = {p.id for p in g.people}
    if person_id not in slots(chore, valid):
        raise ChoreError(422, "Esa persona no tiene asignada la tarea")
    row = (db.query(ChoreLog).filter(ChoreLog.chore_id == chore_id, ChoreLog.day == day,
                                     ChoreLog.person_id == person_id).first())
    if done and not row:
        db.add(ChoreLog(chore_id=chore_id, day=day, person_id=person_id, done_by_device=device_id))
    elif not done and row:
        db.delete(row)
    db.flush()
    bus.publish("chores.changed", {"day": day, "by": device_id})
    return snapshot(db, g, today)


def purge_old(db: Session, g: GlobalConfig) -> int:
    cutoff = (datetime.strptime(local_day(g), "%Y-%m-%d") - timedelta(days=KEEP_DAYS)).date().isoformat()
    n = db.query(ChoreLog).filter(ChoreLog.day < cutoff).delete()
    return n


def history(db: Session, g: GlobalConfig, days: int = 7) -> dict:
    """What was due on each of the previous `days` local days and whether it was ticked, newest day first.

    A repeating chore counts on the days it applied to and that are not before the day it was created. A one-off chore
    counts on its due day; if it was ticked on a later day, `done_on` says when.
    """
    today = datetime.strptime(local_day(g), "%Y-%m-%d")
    wanted = [(today - timedelta(days=i)).date().isoformat() for i in range(1, days + 1)]
    valid = {p.id for p in g.people}
    rows = db.query(ChoreLog).filter(ChoreLog.day >= wanted[-1]).all()
    ticked = {(r.chore_id, r.person_id, r.day) for r in rows}
    tick_days: dict[tuple[str, str], list[str]] = {}
    for r in rows:
        tick_days.setdefault((r.chore_id, r.person_id), []).append(r.day)
    today_s = today.date().isoformat()
    once_ids = [c.id for c in g.chores if c.week_mode == "once"]
    finished: dict[tuple[str, str], str] = {}
    if once_ids:
        for r in db.query(ChoreLog).filter(ChoreLog.chore_id.in_(once_ids)):
            key = (r.chore_id, r.person_id)
            finished[key] = min(finished.get(key, r.day), r.day)
    out = []
    for day in wanted:
        items = []
        for c in g.chores:
            if not c.enabled or (c.since and day < c.since):
                continue
            once = c.week_mode == "once"
            if once and c.start_date != day:
                continue
            if not once and not is_due(c, day):
                continue
            for pid in slots(c, valid):
                if once:
                    done_on = finished.get((c.id, pid))
                    done = done_on is not None
                elif carries(c) and day >= c.mandatory_since:
                    # A mandatory chore counts as done when it was ticked any day before it fell due again.
                    nxt = _next_due(c, day, today_s)
                    end = (datetime.strptime(nxt, "%Y-%m-%d") - timedelta(days=1)).date().isoformat() if nxt else today_s
                    hits = sorted(t for t in tick_days.get((c.id, pid), []) if day <= t <= end)
                    done_on = hits[0] if hits else None
                    done = done_on is not None
                else:
                    done_on = day if (c.id, pid, day) in ticked else None
                    done = done_on is not None
                items.append({"id": c.id, "title": c.title, "icon": c.icon, "person_id": pid or None,
                              "time": c.time or None, "done": done, "once": once,
                              "mandatory": bool(c.mandatory and not once),
                              "done_on": done_on if done and done_on != day else None})
        items.sort(key=lambda i: (i["time"] or "99:99", i["title"].lower()))
        out.append({"day": day, "items": items, "done": sum(1 for i in items if i["done"]), "total": len(items)})
    return {"today": today.date().isoformat(), "days": out}


def week_stats(db: Session, g: GlobalConfig) -> dict:
    """Per person: checks done / due over the last 7 local days (today included)."""
    today = datetime.strptime(local_day(g), "%Y-%m-%d")
    days = [(today - timedelta(days=i)).date().isoformat() for i in range(7)]
    valid = {p.id for p in g.people}
    done = {(r.chore_id, r.person_id, r.day) for r in db.query(ChoreLog).filter(ChoreLog.day.in_(days))}
    once_done = {(r.chore_id, r.person_id) for r in
                 db.query(ChoreLog).filter(ChoreLog.chore_id.in_([c.id for c in g.chores if c.week_mode == "once"]))}
    out: dict[str, dict] = {}
    for c in g.chores:
        for d in days:
            if c.week_mode == "once":
                if d != c.start_date or not c.enabled:
                    continue
                for pid in slots(c, valid):
                    o = out.setdefault(pid or "", {"done": 0, "due": 0})
                    o["due"] += 1
                    o["done"] += 1 if (c.id, pid) in once_done else 0
                continue
            if not is_due(c, d):
                continue
            for pid in slots(c, valid):
                o = out.setdefault(pid or "", {"done": 0, "due": 0})
                o["due"] += 1
                o["done"] += 1 if (c.id, pid, d) in done else 0
    return out
