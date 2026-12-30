#!/bin/sh
# Fetch the bike share example's data: New York's bike share trips (Citi Bike's System Data, under
# its data licence; data/NOTICE), derived into two files under data/ (gitignored), which the compose
# `s3-init` service uploads. A second run is a no-op.
#
# - stations.csv: every station some trip of November 2026 started from, where it stands, what that
#   month's trips did there, and the year it was first in service.
# - rides.csv: one row per ordered pair of stations that November 2026 rode between at least 20
#   times. 20 keeps 40,089 of the month's 618K pairs: OpenFlights' order of edges, not SNB's.
#
# The year a station was first in service is read from the trips, as the system publishes no
# opening dates: it is the first December, from 2013's to 2025's, in which a trip started within
# 60 m of where the station stands now, and 2026 for a station no earlier December saw. Station ids
# changed in 2021, so a place is matched, not an id; 60 m holds a dock moved along its block and
# does not reach the next station. One month a year is enough for a year's resolution, and it is the
# smallest month of the year, so the timeline plays the network from Lower Manhattan's 283 to
# today's 2,393.
#
# Nothing is downloaded whole. 2013 to 2023 are one zip a year, of up to 1.6 GB, and each December is
# read out of it by HTTP range requests (the zip's directory, then that one member), checked by its
# CRC as it is read; 2024 on are a zip a month, read the same way. The system writes its latest
# release over no URL, so the bytes are not pinned: what the derivation writes is, and a change in
# any December fails here, read and re-pinned on purpose, not a different dev graph. The derived
# files are kept in infra/dev/.cache/ (gitignored), so a run with the cache — CI's, keyed on this
# file — copies them instead of reading the trips again, some three minutes.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
cache="$(cd "$here/../.." && pwd)/.cache/bikeshare"

if command -v sha256sum >/dev/null; then sha256() { sha256sum "$@"; }
else sha256() { shasum -a 256 "$@"; }; fi

# What the derivation below writes: 2,393 stations, 40,089 pairs.
stations_csv="3cc500bdd2f47a515a16a8c5e606abedd6d9afbf74d0b65778f70f4f50fe0885"
rides_csv="5e77e9923d52388177efdfca22400db4f228ae36a6260a544b395d4ae64a74b4"
out="$here/data"
stamp="$stations_csv $rides_csv"

if [ -f "$out/.sha256" ] && [ "$(cat "$out/.sha256")" = "$stamp" ]; then
  echo "seed: bike share stations already in $out"
  exit 0
fi
rm -f "$out/stations.csv" "$out/rides.csv" "$out/.sha256"
if [ -f "$cache/stations.csv" ] && [ -f "$cache/rides.csv" ] &&
  echo "$stations_csv  $cache/stations.csv" | sha256 -c - >/dev/null 2>&1 &&
  echo "$rides_csv  $cache/rides.csv" | sha256 -c - >/dev/null 2>&1; then
  echo "seed: bike share stations from $cache"
  cp "$cache/stations.csv" "$cache/rides.csv" "$out/"
else
command -v python3 >/dev/null || { echo "seed: needs python3" >&2; exit 1; }
echo "seed: reading New York's bike share trips, a December a year from 2013 and November 2026"
python3 - "$out" <<'PY'
import collections, csv, datetime, http.client, io, math, re, statistics, sys, urllib.request, zipfile

out = sys.argv[1]
BASE = "https://s3.amazonaws.com/tripdata"
MONTH = "202611"
MIN_RIDES = 20
WITHIN_M = 60


class Remote(io.RawIOBase):
    """A file over HTTP, read by range requests: zipfile seeks to the directory, then to a member."""

    def __init__(self, url):
        head = urllib.request.urlopen(urllib.request.Request(url, method="HEAD"))
        self.url, self.pos, self.size = url, 0, int(head.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def readinto(self, buffer):
        if self.pos >= self.size:
            return 0
        end = min(self.pos + len(buffer), self.size) - 1
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end}"})
        for attempt in range(5):
            try:
                data = urllib.request.urlopen(request, timeout=60).read()
                break
            except (OSError, http.client.HTTPException):  # a reset, or a body cut short
                if attempt == 4:
                    raise
        buffer[: len(data)] = data
        self.pos += len(data)
        return len(data)


def archive(name):
    return zipfile.ZipFile(io.BufferedReader(Remote(f"{BASE}/{name}-citibike-tripdata.zip"), 8 << 20))


def members(z, month):
    """The month's CSVs in an archive, however it is laid out: a folder a month, parts `_1` or
    `-part1` (once `.csv_1.csv`), or a zip a month inside the year's."""
    own = re.compile(rf"(^|/){month}-citibike-tripdata(\.csv)?([_-](part)?\d+)?\.(csv|zip)$")
    for info in sorted(z.infolist(), key=lambda i: i.filename):
        if "__MACOSX" in info.filename or not own.search(info.filename):
            continue
        if info.filename.endswith(".zip"):
            yield from members(zipfile.ZipFile(io.BytesIO(z.read(info))), month)
        else:
            yield z.open(info)


def trips(z, month):
    """The month's trips, keyed by header: lower case, `_` for a space, `lat`/`lng` for latitude
    and longitude, so 2013's `start station latitude` and 2021's `start_lat` are one name."""
    n = 0
    for f in members(z, month):
        rows = csv.reader(io.TextIOWrapper(f, encoding="utf-8", newline=""))
        header = [h.strip().lower().replace(" ", "_").replace("latitude", "lat").replace("longitude", "lng") for h in next(rows)]
        for row in rows:
            n += 1
            yield dict(zip(header, row))
    if not n:
        sys.exit(f"seed: no trips for {month}")


def start(trip):
    """Where a trip from a station started, or None: 2013 to 2020 name the columns after the station."""
    lat = trip.get("start_station_lat", trip.get("start_lat"))
    lng = trip.get("start_station_lng", trip.get("start_lng"))
    try:
        return float(lat), float(lng)
    except (TypeError, ValueError):
        return None


# Where each station stood, each December: the commonest place a trip from it started, as for
# November 2026 below, since an electric bike's own fix scatters round its dock (December 2022's
# trips start from some 480K distinct places, one station's spread over metres). Kept on a grid of
# about 100 m, so a station looks only next door.
cell = lambda lat, lng: (math.floor(lat * 1000), math.floor(lng * 1000))
seen = {}
for year in range(2013, 2026):
    z = archive(str(year) if year < 2024 else f"{year}12")
    at_station = collections.defaultdict(collections.Counter)
    for trip in trips(z, f"{year}12"):
        at = trip["start_station_id"] not in ("", "NULL") and start(trip)
        if at:
            at_station[trip["start_station_id"]][(round(at[0], 5), round(at[1], 5))] += 1
    grid = collections.defaultdict(set)
    for places_ in at_station.values():
        (lat, lng), _ = places_.most_common(1)[0]
        grid[cell(lat, lng)].add((lat, lng))
    seen[year] = grid
    print(f"seed: December {year}: {len(at_station)} stations trips started from", file=sys.stderr)


def near(grid, lat, lng):
    ci, cj = cell(lat, lng)
    metres_lng = 111_320 * math.cos(math.radians(lat))
    return any(
        math.hypot((a - lat) * 111_320, (b - lng) * metres_lng) <= WITHIN_M
        for i in (ci - 1, ci, ci + 1)
        for j in (cj - 1, cj, cj + 1)
        for a, b in grid.get((i, j), ())
    )


# November 2026, every trip from a station.
name, places, arrivals, members_, electric, minutes, pairs = {}, {}, collections.Counter(), collections.Counter(), collections.Counter(), collections.defaultdict(list), collections.Counter()
for trip in trips(archive(MONTH), MONTH):
    s, e = trip["start_station_id"], trip["end_station_id"]
    if e:
        arrivals[e] += 1
    at = s and start(trip)
    if not at:
        continue
    name[s] = trip["start_station_name"]
    # A docked bike reports its station's place; an electric one its own fix, scattered round it.
    # The commonest place is the dock's.
    places.setdefault(s, collections.Counter())[(round(at[0], 5), round(at[1], 5))] += 1
    members_[s] += trip["member_casual"] == "member"
    electric[s] += trip["rideable_type"] == "electric_bike"
    began, ended = (datetime.datetime.fromisoformat(trip[k]) for k in ("started_at", "ended_at"))
    minutes[s].append((ended - began).total_seconds() / 60)
    if e and e != s:
        pairs[(s, e)] += 1

stations = []
for s in sorted(name):
    (lat, lng), _ = places[s].most_common(1)[0]
    since = next((year for year in sorted(seen) if near(seen[year], lat, lng)), 2026)
    trips_ = len(minutes[s])
    stations.append([s, name[s], lat, lng, since, trips_, arrivals[s],
                     round(100 * members_[s] / trips_, 1), round(100 * electric[s] / trips_, 1),
                     round(statistics.median(minutes[s]), 1)])

with open(f"{out}/stations.csv", "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    # `year_opened`: a name that says year, so the assistant reads the column as one (fossil's
    # YEAR_WORDS) and not as a number.
    w.writerow(["id", "name", "lat", "lon", "year_opened", "trips", "arrivals", "members", "electric", "median_minutes"])
    w.writerows(stations)
with open(f"{out}/rides.csv", "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    # The system's own names for a trip's two ends: a column named for what it holds is how a
    # reader (and the assistant, by HoPF's name feature) tells it references a station's id.
    w.writerow(["start_station_id", "end_station_id"])
    w.writerows(sorted(p for p, n in pairs.items() if n >= MIN_RIDES))
PY
fi

for pin in "stations.csv $stations_csv" "rides.csv $rides_csv"; do
  set -- $pin
  if [ "$(sha256 "$out/$1" | cut -d' ' -f1)" != "$2" ]; then
    echo "seed: $out/$1 is not the pinned derivation (sha256 $2)" >&2
    exit 1
  fi
  echo "$out/$1: OK"
done
mkdir -p "$cache"
cp "$out/stations.csv" "$out/rides.csv" "$cache/"
echo "$stamp" > "$out/.sha256"
echo "seed: bike share stations ready in $out ($(du -sh "$out" | cut -f1)); \`make dev\` uploads it"
