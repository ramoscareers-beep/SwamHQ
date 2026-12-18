"""Incremental observation. Only the monitor's own SQLite store is opened for writes."""
import base64
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import struct
import threading
import time
from collections import Counter

import agy_transcripts
import antigravity_source
import claude_source
from activity import agent, cloud_event, event, local_event, short_id
from observe import discovery, IDENT, metadata, records, tail, MAX_LINE, own_start

MIB = 1024 * 1024
INITIAL_COUNT = 60000
HISTORY_COUNT = 10000
INVALID = (TypeError, AttributeError, IndexError, KeyError, ValueError, OverflowError, RecursionError)


def dump(obj):
    return json.dumps(obj, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def fingerprint(file, pos):
    """Verify an append still follows the same prefix without storing raw log text."""
    old = file.tell()
    digest = hashlib.blake2s(digest_size=16)
    for start in (0, max(0, pos - 512)):
        file.seek(start)
        digest.update(file.read(min(512, pos - start)))
    file.seek(old)
    return digest.digest()


def rotated_id(e):
    # A new record can reuse an old byte offset after rotation.
    return short_id(f"{e['id']}/{e['ts']}/{e['kind']}")


def history_page(rows, limit, latest):
    """One lookahead row distinguishes the last full page from a page with more history."""
    older = None
    if len(rows) > limit:
        rows.pop()
        seq, _, ts = rows[-1]
        # Preserve SQLite's exact sort key and freeze the initial snapshot's high-water mark.
        # All subsequent arrivals, including backfill, reach the client via snapshot(after).
        older = base64.urlsafe_b64encode(struct.pack(">dQQ", ts, seq, latest)).decode("ascii")
    rows.reverse()
    return rows, older


class Monitor:
    def __init__(self, folder, feeds, database, *, claude=None, brain=None, antigravity=None, codex=True):
        self.folder = Path(folder) if codex else None
        self.feeds = Path(feeds) if codex else None
        self.claude = claude
        self.brain = brain
        self.antigravity = antigravity
        self.database = Path(database)
        self.database.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
        self.stop = threading.Event()
        self.paths = {}
        self.health = {}
        self.writer = sqlite3.connect(database, check_same_thread=False, timeout=3)
        self.writer.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS agents(uid TEXT PRIMARY KEY, meta TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events(
                seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE,
                uid TEXT NOT NULL, pos INTEGER NOT NULL, ts REAL NOT NULL, body TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS chronology ON events(ts);
            CREATE TABLE IF NOT EXISTS cursors(
                key TEXT PRIMARY KEY, uid TEXT, pos INTEGER, back INTEGER, boundary INTEGER, mtime INTEGER);
            CREATE TABLE IF NOT EXISTS fingerprints(key TEXT PRIMARY KEY, anchor BLOB);
        """)
        self.states = {key: dict(uid=uid, pos=pos, back=back, boundary=boundary, mtime=mtime)
                       for key, uid, pos, back, boundary, mtime in self.writer.execute("SELECT * FROM cursors")}
        self.agents = {uid: json.loads(body) for uid, body in self.writer.execute("SELECT * FROM agents")}
        self.anchors = dict(self.writer.execute("SELECT key,anchor FROM fingerprints"))
        self.sources = {}
        self.issues = 0
        self.last_scan = 0

    def save_agent(self, a):
        old = self.agents.get(a["id"])
        if old is None:
            self.writer.execute("INSERT OR IGNORE INTO agents VALUES (?,?)", (a["id"], dump(a)))
            self.agents[a["id"]] = a
        elif (a["source"] == old["source"] == "antigravity" and
              old["project"] == agy_transcripts.PROJECT and a["project"] != old["project"]):
            # A collector now supplies a workspace and possibly an owning session.
            # Keep earlier activity in the same timeline when the project changes.
            a["born"] = min(a["born"], old["born"])
            rows = self.writer.execute("SELECT seq,body FROM events WHERE uid=?", (a["id"],)).fetchall()
            for seq, data in rows:
                e = json.loads(data)
                e.update(project=a["project"], session=a["session"], parent=a["parent"])
                self.writer.execute("UPDATE events SET body=? WHERE seq=?", (dump(e), seq))
            self.writer.execute("UPDATE agents SET meta=? WHERE uid=?", (dump(a), a["id"]))
            self.agents[a["id"]] = a
        elif old["source"] != a["source"] or old["session"] != a["session"]:
            raise ValueError("Conflicting thread identity")
        elif a["source"] in ("cloud", "antigravity") and old["born"] > a["born"]:
            # Large captures can be read tail-first and then backfilled.
            self.writer.execute("UPDATE agents SET meta=? WHERE uid=?", (dump(a), a["id"]))
            self.agents[a["id"]] = a

    def save_event(self, e, offset):
        if e:
            sql = "INSERT OR IGNORE INTO events(id,uid,pos,ts,body) VALUES(?,?,?,?,?)"
            added = self.writer.execute(sql, (e["id"], e["agent"], offset, e["ts"], dump(e)))
            if not added.rowcount:
                stored = self.writer.execute("SELECT body FROM events WHERE id=?", (e["id"],)).fetchone()
                previous = json.loads(stored[0])
                if e["ts"] != previous["ts"] or e["kind"] != previous["kind"]:
                    e["id"] = rotated_id(e)
                    self.writer.execute(sql, (e["id"], e["agent"], offset, e["ts"], dump(e)))

    def consume(self, file, stop, uid, provider, path):
        for offset, row in records(file, stop, codex=provider == "local"):
            try:
                if provider in ("cloud", "antigravityFeeds"):
                    pair = (cloud_event(uid, offset, row) if provider == "cloud"
                            else antigravity_source.parse(path, offset, row))
                    if pair:
                        a, e = pair
                        self.save_agent(a)
                        self.save_event(e, offset)
                else:
                    parse = {"local": local_event, "claude": claude_source.parse,
                             "antigravity": agy_transcripts.parse}[provider]
                    self.save_event(parse(self.agents[uid], offset, row), offset)
            except (OSError, *INVALID):
                self.issues += 1

    def persist(self, key, s):
        self.states[key] = s
        self.writer.execute("INSERT OR REPLACE INTO cursors VALUES (?,?,?,?,?,?)",
                            (key, s["uid"], s["pos"], s["back"], s["boundary"], s["mtime"]))

    def observe(self, path, provider):
        key = provider + "/" + (path.name if provider in ("local", "cloud") else short_id(str(path)))
        stat = path.stat()
        size = stat.st_size
        s = self.states.get(key)
        anchor = self.anchors.get(key)
        if s and anchor and size == s["pos"] and s["mtime"] == stat.st_mtime_ns:
            self.paths[s["uid"]] = path
            self.sources[key] = (path, provider)
            return
        with path.open("rb") as file:
            if s and not anchor:
                # Compatibility for journals created before prefix checks.
                if provider == "local" and metadata(file)["id"] != s["uid"]:
                    s = None
            if not s or size < s["pos"] or (anchor and fingerprint(file, s["pos"]) != anchor):
                first = 0
                if provider in ("cloud", "antigravityFeeds"):
                    uid = path.stem
                    if not IDENT.fullmatch(uid):
                        return
                    if provider == "antigravityFeeds":
                        uid = "antigravity:" + uid
                else:
                    if provider == "local":
                        info = metadata(file)
                        first = own_start(file, info)
                        a = agent(info)
                    elif provider == "claude":
                        a = claude_source.identify(path, file)
                    else:
                        a = agy_transcripts.identify(path, file)
                        # A removed capture can leave richer metadata in the index.
                        old = self.agents.get(a["id"])
                        if old and old["project"] != agy_transcripts.PROJECT:
                            a = {**old, "born": min(old["born"], a["born"])}
                    self.save_agent(a)
                    uid = a["id"]
                    self.save_event(event(a, -1, a["born"], "created", "Subagent created" if a["parent"] else "Session opened",
                                          "lobby" if a["parent"] else "lead", "unknown"), -1)
                # Establish the live tail before starting any expensive historical work.
                tail(file, size, MIB)
                start = file.tell()
                if start >= size:
                    # A long final record may span the entire first window.
                    tail(file, size, MAX_LINE + 1)
                    start = file.tell()
                start = max(start, first)
                s = dict(uid=uid, pos=start, back=first, boundary=start, mtime=stat.st_mtime_ns)
            if s["pos"] < size:
                file.seek(s["pos"])
                self.consume(file, size, s["uid"], provider, path)
                s["pos"] = file.tell()
            s["mtime"] = stat.st_mtime_ns
            current = fingerprint(file, s["pos"])
            if current != anchor:
                self.anchors[key] = current
                self.writer.execute("INSERT OR REPLACE INTO fingerprints VALUES (?,?)", (key, current))
            self.persist(key, s)
        self.paths[s["uid"]] = path
        self.sources[key] = (path, provider)

    def backfill(self, budget=4*MIB):
        """Low priority history batches, alternating with the live polling loop."""
        pending = 0
        for key, (path, provider) in self.sources.items():
            s = self.states[key]
            if s["back"] >= s["boundary"]:
                continue
            if budget > 0:
                try:
                    with path.open("rb") as file:
                        if fingerprint(file, s["pos"]) != self.anchors.get(key):
                            # Rescan before associating bytes from a rotated file.
                            continue
                        file.seek(s["back"])
                        start = file.tell()
                        # Respect line boundaries, even on oversized image records.
                        end = min(start + budget, s["boundary"])
                        if end < s["boundary"]:
                            file.seek(end)
                            while file.tell() < s["boundary"]:
                                line = file.readline(min(MIB, s["boundary"] - file.tell()))
                                if not line or line.endswith(b"\n"):
                                    break
                            end = file.tell()
                        file.seek(start)
                        self.consume(file, end, s["uid"], provider, path)
                        s["back"] = end
                        budget -= end-start
                        self.persist(key, s)
                except OSError:
                    self.issues += 1
                    budget = 0
            pending += max(0, s["boundary"] - s["back"])
        return pending

    def scan(self):
        self.sources = {}
        self.paths = {}
        unavailable = 0
        def feeds(folder):
            return (p for p in folder.glob("*.jsonl") if not p.is_symlink() and p.is_file())

        providers = (("local", self.folder, discovery), ("cloud", self.feeds, feeds),
                     ("claude", self.claude, claude_source.discover),
                     ("antigravityFeeds", self.antigravity, feeds),
                     ("antigravity", self.brain, agy_transcripts.discover))
        with self.writer:
            for provider, folder, discover in providers:
                if folder is None:
                    continue
                try:
                    for path in discover(folder):
                        if provider == "antigravity":
                            uid = agy_transcripts.identity(path)
                            if uid in self.paths and self.agents.get(uid, {}).get("project") not in (None, agy_transcripts.PROJECT):
                                continue
                        try:
                            self.observe(path, provider)
                        except (OSError, *INVALID):
                            unavailable += 1
                except (OSError, RuntimeError):
                    unavailable += 1
        self.last_scan = time.time()
        counts = Counter(provider for _, provider in self.sources.values())
        self.health = dict(scanned=self.last_scan, local=counts["local"], cloud=counts["cloud"],
                           claude=counts["claude"], antigravity=counts["antigravity"],
                           antigravityFeeds=counts["antigravityFeeds"], missing=unavailable,
                           invalid=self.issues, available=bool(self.folder and self.folder.is_dir()), connected=list(self.paths),
                           pending=sum(self.states[k]["boundary"] - self.states[k]["back"] for k in self.sources))

    def run(self):
        while not self.stop.is_set():
            try:
                if time.time() - self.last_scan >= 1.05:
                    self.scan()
                if self.health.get("pending", 0):
                    with self.writer:
                        n = self.backfill()
                    self.health = {**self.health, "pending": n}
            except (OSError, sqlite3.Error):
                self.health = {**self.health, "error": "Scan failed. Retrying."}
                self.stop.wait(2)
            self.stop.wait(0.12 if self.health.get("pending") else 0.35)

    def preview(self, key):
        # Never accept paths or arbitrary offsets from a client.
        db = sqlite3.connect(self.database)
        try:
            row = db.execute("SELECT uid,pos,ts,body FROM events WHERE id=?", (key,)).fetchone()
        finally:
            db.close()
        if row and row[1] >= 0:
            uid, pos, ts, body = row
            a = self.agents.get(uid)
            path = self.paths.get(uid)
            if a and path and a["source"] == "local" and self.folder and not path.is_symlink() and path.resolve().is_relative_to(self.folder.resolve()):
                try:
                    with path.open("rb") as file:
                        if metadata(file)["id"] != uid:
                            return {}
                        file.seek(pos)
                        item = local_event(a, pos, json.loads(file.readline(MAX_LINE)), True)
                        if item and key in (item["id"], rotated_id(item)) and item["ts"] == ts and item["kind"] == json.loads(body)["kind"]:
                            return {k:item[k] for k in ("detail","command","output","diff","result") if k in item}
                except (OSError, *INVALID):
                    pass
        return {}

    def snapshot(self, after=0):
        db = sqlite3.connect(self.database)
        try:
            db.execute("BEGIN")
            latest = db.execute("SELECT COALESCE(MAX(seq),0) FROM events").fetchone()[0]
            reset = not after or after > latest
            extra = {}
            if reset:
                rows = db.execute("SELECT seq,body,ts FROM events ORDER BY ts DESC,seq DESC LIMIT ?",
                                  (INITIAL_COUNT + 1,)).fetchall()
                rows, extra["older"] = history_page(rows, INITIAL_COUNT, latest)
            else:
                rows = db.execute("SELECT seq,body FROM events WHERE seq>? ORDER BY seq LIMIT 8000", (after,)).fetchall()
            cursor = latest if reset or not rows else rows[-1][0]
            people = [m for m, in db.execute("SELECT meta FROM agents")] if rows or reset else []
            head = dump(dict(cursor=cursor, reset=reset, health=self.health, now=time.time(), **extra))
            return (head[:-1] + ',"agents":[' + ','.join(people) + '],"events":[' +
                    ','.join(row[1] for row in rows) + ']}').encode()
        finally:
            db.close()

    def history(self, cursor):
        """Return events strictly preceding the first (timestamp, sequence) of the next page."""
        if not isinstance(cursor, str) or not re.fullmatch(r"[A-Za-z0-9_-]{32}", cursor):
            raise ValueError("Invalid history cursor")
        ts, seq, latest = struct.unpack(">dQQ", base64.urlsafe_b64decode(cursor))
        if not math.isfinite(ts) or not 0 < seq <= latest < 2**63:
            raise ValueError("Invalid history cursor")
        db = sqlite3.connect(self.database)
        try:
            db.execute("BEGIN")
            valid = db.execute("""SELECT 1 FROM events WHERE seq=? AND ts=?
                                  AND EXISTS (SELECT 1 FROM events WHERE seq=?)""",
                               (seq, ts, latest)).fetchone()
            if not valid:
                raise ValueError("Stale history cursor")
            rows = db.execute("""SELECT seq,body,ts FROM events
                                 WHERE (ts,seq) < (?,?) AND seq <= ?
                                 ORDER BY ts DESC,seq DESC LIMIT ?""",
                              (ts, seq, latest, HISTORY_COUNT + 1)).fetchall()
            rows, older = history_page(rows, HISTORY_COUNT, latest)
            return ('{"older":' + dump(older) + ',"events":[' +
                    ','.join(row[1] for row in rows) + ']}').encode()
        finally:
            db.close()
