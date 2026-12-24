#!/bin/sh
# Fetch the affordability example's data: what a home costs and what a job pays in Spain, by
# autonomous community and year. Six INE tables through its JSON API, one CSV of the Ministry of
# Housing (MIVAU) and the IGN's population nuclei, all CC BY 4.0, and the Banco de España's housing
# indicators, reusable citing it (data/NOTICE), derived into three JSON files under data/
# (gitignored), which the compose `s3-init` service uploads. A second run is a no-op.
#
# Both publishers answer their latest release at these URLs, so every answer is pinned to its
# digest: a new release is a failure here, read and re-pinned on purpose, not a different dev graph.
# keasy.github.io's affordability story reads the same answers (data/stories/affordability there).
#
# Downloads land in infra/dev/.cache/ (gitignored) and are checked against the digests pinned here.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
cache="$(cd "$here/../.." && pwd)/.cache"

if command -v sha256sum >/dev/null; then sha256() { sha256sum "$@"; }
else sha256() { shasum -a 256 "$@"; }; fi
needs() {
  for tool in "$@"; do
    command -v "$tool" >/dev/null || { echo "seed: needs $tool" >&2; exit 1; }
  done
}
# fetch URL SHA256 FILE: download URL to FILE unless FILE already has SHA256.
fetch() {
  if [ ! -f "$3" ] || ! echo "$2  $3" | sha256 -c - >/dev/null 2>&1; then
    echo "seed: downloading $1"
    curl -fL --retry 5 --retry-all-errors -A "Mozilla/5.0" -o "$3.part" "$1"
    mv "$3.part" "$3"
  fi
  echo "$2  $3" | sha256 -c -
}

api="https://servicios.ine.es/wstempus/js/ES/DATOS_TABLA"
# MIVAU, appraised value of free-market housing (euros a square metre), quarterly, Spain, its
# communities and provinces, 1995 on: the catalogue's distribution of datos.gob.es/es/catalogo/
# e05233601-valor-tasado-de-la-vivienda.
appraised_url="https://cdn.mivau.gob.es/portal-web-mivau/Datos_MIVAU/CSV/VDP006_01.csv"
appraised="72c4286a017b492e826fe91f4973f95b19d8649febd36c5a21d563a09cd11d8e"
# INE, Housing Price Index (prices of the sales notarised, 2015 = 100), quarterly, Spain and its
# communities, 2007 on.
sales="33f817f1ddecd61d7435f31381efdc58afdd8a935a4296bbda5fb18741d84ad7"
# INE, Quarterly Labour Cost Survey (ETCL): wage cost per worker and month, the mean, by community,
# 2000 on. The one wage that reaches back before 2008 and forward into the current year, from one
# survey: what years of pay are counted in.
salary="c24f63bd18a0e391ca5c4c48f27bae5aeff5ea66d10651e654f315b9044a4de8"
# INE, Annual Wage Structure Survey: gross annual earnings per worker, mean and percentiles, by sex
# and community, 2008 on. The only median, so the only measure of how far the mean is from it.
wages="e4c86f9d77db1a07ecbe14cd467024cad3877d7b1a9695c8bd4a1ac2b43d2911"
# INE, Annual Wage Structure Survey: mean gross annual earnings by sex and age, Spain, 2008 on.
wages_age="b7300ce4f9716912af3c3e6e67fd2648368011a7ff296e00f2417348021e147a"
# INE, Mortgage statistics: mean interest rate and mean term at the start of the mortgages
# constituted, monthly, Spain, 2009 on.
rate="bcfda59a5b1fb6356997459e90651c2fa0dc0f65b9e50ecf6e8a941a5d5cb272"
term="262b0ace55329f0b259fa233725cc62f6e5afb775f8d45600db570e1f952c95c"
# IGN, population nuclei (OGC API Features, collection `nuc`), without their outlines, in pages of
# 10,000: a point per nucleus and whether it is the capital of the State or of a community. As in
# the housing example, where a region is drawn is its capital's point. Not pinned: each answer
# carries the time it was served (`timeStamp`), so no two downloads share a digest; what is pinned
# is regions.json, the points taken from it.
nuclei="https://api-features.ign.es/collections/nuc/items?f=json&skipGeometry=true&limit=10000"
# Banco de España, housing market indicators (its statistical table si_1_5), quarterly, Spain, 1987
# on: the years of the median household's gross income a free-market home of 93.75 m² costs, and the
# share of that household's income the first year's payments take on a standard loan of 80 % of its
# value. The bank's own measure, of a household and not a worker: the one that reaches before 2000.
indicators_url="https://www.bde.es/webbe/es/estadisticas/compartido/datos/csv/si_1_5.csv"
indicators="69e1177419208bf0f12b6105fb3f1dbc632d47194011f8231b1611527abf6c4f"
# What the derivation below writes from those: 19 regions, their years, Spain's years.
regions_json="b8964c0b540179b6fd5b38fe5fdf3e6e8fd5a27589a3eacc401e06706d2c04bb"
region_years_json="b94d9a9e636f3ecc3478513e1250924a75e0658e28c914c8e62afd63f5700523"
years_json="033eda1745913a6113e05d6a60441582b4ce04a549128932831ae07a46b47a43"
out="$here/data"
stamp="$regions_json $region_years_json $years_json"

if [ -f "$out/.sha256" ] && [ "$(cat "$out/.sha256")" = "$stamp" ]; then
  echo "seed: affordability tables already in $out"
  exit 0
fi
needs curl python3
mkdir -p "$cache"
fetch "$appraised_url" "$appraised" "$cache/mivau-VDP006_01.csv"
fetch "$api/25171?nult=100&tip=AM" "$sales" "$cache/ine-25171.json"
fetch "$api/59392?nult=120&tip=AM" "$salary" "$cache/ine-59392.json"
fetch "$api/28191?nult=30&tip=AM" "$wages" "$cache/ine-28191.json"
fetch "$api/28189?nult=30&tip=AM" "$wages_age" "$cache/ine-28189.json"
fetch "$api/24457?nult=400&tip=AM" "$rate" "$cache/ine-24457.json"
fetch "$api/24458?nult=400&tip=AM" "$term" "$cache/ine-24458.json"
fetch "$indicators_url" "$indicators" "$cache/bde-si_1_5.csv"
# The nuclei come in pages of 10,000; the last one is short.
offset=0
while :; do
  page="$cache/ign-nuc-$offset.json"
  curl -fsSL --retry 5 --retry-all-errors -o "$page" "$nuclei&offset=$offset"
  [ "$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["features"]))' "$page")" = 10000 ] || break
  offset=$((offset + 10000))
done

rm -f "$out/regions.json" "$out/region-years.json" "$out/years.json" "$out/.sha256"
# A region's year is a calendar year from 2000, the first the labour cost survey covers, to the
# current one; Spain's years start in 1987, the first of the Banco de España's indicators, and
# before 2000 carry what is published for them (the indicators, and from 1995 the appraised value).
# A year's value is the mean of its quarters (of its months, for the mortgages), and a full year has
# all four: a year that lacks one has none (Melilla's appraised value in 2013), since a mean of
# three is a different number. The exception is the last year, still running: it is the quarters
# both the appraised value and the wage cost have published (`quarters`, 2 in 2026: January to June),
# and its other measures are left out unless they cover the same quarters. A half year's wage cost
# is about 1 % under its year's (one of the two extra payments falls in June), which the page says.
#
# A year's wage (`salary`) is the ETCL's wage cost per worker and month times twelve: gross pay,
# extra payments included, the mean of every worker in industry, construction and services. The
# EES's annual earnings are a second, narrower measure from 2008 to its last survey: a mean and the
# percentiles around the median.
#
# A community is the INE's code, which the MIVAU's CSV shares; Ceuta and Melilla have prices and
# neither wage survey, so their wages are absent, not zero. The MIVAU writes a missing quarter as 0
# or nothing.
#
# - regions.json: code, name (the INE's), and `latitude`, `longitude`: the point of the nucleus the
#   IGN marks as capital of the community (Ceuta's and Melilla's, their own); where it marks two
#   (Canarias), the more populous.
# - region-years.json: region, year, a `name` that is the region's and the year (what a vertex is
#   labelled by), its region's point (so the graph draws it there), `quarters`, `appraisedPerM2`
#   (MIVAU, €/m²), `salesIndex` (INE, 2015 = 100, from 2007), `salary` (ETCL, €), and the EES's
#   `wageMedian`, `wageMean`, `wageP10`, `wageP25`, `wageP75`, `wageP90` (€) where it has that year.
# - years.json: Spain's, named as the INE names Spain and the year, at the point of the capital of
#   the State, the same measures, the EES's mean gross annual earnings of workers aged 25 to 29
#   (`wage25to29`), the mean interest rate (%) and term (years) of the mortgages on homes
#   constituted that year (`mortgageRate`, `mortgageTerm`; none before 2009), and the Banco de
#   España's `priceToIncome` (years) and `householdEffort` (%).
python3 - "$cache" "$out" <<'PY'
import csv, glob, json, statistics, sys

cache, out = sys.argv[1:]

def ine(table):
    return json.load(open(f"{cache}/ine-{table}.json", encoding="utf-8"))

def meta(series):
    return {m["T3_Variable"]: m for m in series["MetaData"]}

def area(m):
    a = m.get("Comunidades y Ciudades Autónomas") or m["Total Nacional"]
    return a["Codigo"] or "00", a["Nombre"]

QUARTER = {"T1": 1, "T2": 2, "T3": 3, "T4": 4}

def quarterly(points):
    """{(year, quarter): value} of a quarterly INE series; T1..T4 in T3_Periodo, else by order."""
    by, seen = {}, {}
    for p in sorted(points, key=lambda p: p["Fecha"]):
        if p["Valor"] is None:
            continue
        q = QUARTER.get(p.get("T3_Periodo", ""))
        if q is None:
            seen[p["Anyo"]] = seen.get(p["Anyo"], 0) + 1
            q = seen[p["Anyo"]]
        by[(p["Anyo"], q)] = p["Valor"]
    return by

def monthly(points):
    by = {}
    for p in sorted(points, key=lambda p: p["Fecha"]):
        if p["Valor"] is not None:
            by.setdefault(p["Anyo"], []).append(p["Valor"])
    return by

appraised = {}
for row in csv.DictReader(open(f"{cache}/mivau-VDP006_01.csv", encoding="utf-8-sig"), delimiter=";"):
    value = row["VALOR_TASADO_EUR_M2"].replace(",", ".")
    if row["NIVEL_TERRITORIAL"] == "CCAA" and value not in ("", "0"):
        appraised.setdefault(row["COD_CCAA"], {})[(int(row["ANIO"]), int(row["TRIMESTRE"]))] = float(value)

sales, names = {}, {}
for s in ine(25171):
    m = meta(s)
    if m["Índices y Tasas"]["Nombre"] == "Índice" and m["General, vivienda nueva y de segunda mano"]["Nombre"] == "General":
        code, name = area(m)
        names[code] = name
        sales[code] = quarterly(s["Data"])

salary = {}
for s in ine(59392):
    m = meta(s)
    if m["Componentes del coste"]["Nombre"] == "Coste salarial total por trabajador" and m["Tipo de dato"]["Nombre"] == "Euros":
        salary[area(m)[0]] = quarterly(s["Data"])
if len(salary) != 18:
    raise SystemExit(f"seed: table 59392 has {len(salary)} areas with a wage cost, not Spain and 17 communities")

WAGES = {"Mediana": "wageMedian", "Media": "wageMean", "Percentil 10": "wageP10",
         "Cuartil inferior": "wageP25", "Cuartil superior": "wageP75", "Percentil 90": "wageP90"}
wages = {}
for s in ine(28191):
    m = meta(s)
    if m["Sexo"]["Nombre"] != "Ambos sexos":
        continue
    measure = (m.get("Percentiles simples") or m["Medidas estadísticas"])["Nombre"]
    for p in s["Data"]:
        wages.setdefault(area(m)[0], {}).setdefault(p["Anyo"], {})[WAGES[measure]] = p["Valor"]

young = {}
for s in ine(28189):
    m = meta(s)
    if m["Sexo"]["Nombre"] == "Ambos sexos" and m.get("Grupos de edad", {}).get("Codigo") == "Y25T29":
        young = {p["Anyo"]: p["Valor"] for p in s["Data"]}

def homes(table, measure):
    for s in ine(table):
        m = meta(s)
        if m["Naturaleza de la finca"]["Nombre"] == "Viviendas" and m.get("Tipo de interés", {}).get("Nombre", "Total") == "Total":
            return monthly(s["Data"])
    raise SystemExit(f"seed: table {table} has no {measure} for homes")

rate, term = homes(24457, "rate"), homes(24458, "term")

# The bank's CSV: a column per series, its code in the first row; a row per period, "MAR 1987".
MONTH_QUARTER = {"MAR": 1, "JUN": 2, "SEP": 3, "DIC": 4}
INDICATORS = {"D_TKB57110_IPV": "priceToIncome", "D_TKB57210_IPV": "householdEffort"}
bank = {key: {} for key in INDICATORS.values()}
with open(f"{cache}/bde-si_1_5.csv", encoding="latin-1") as f:
    rows = list(csv.reader(f))
columns = {i: INDICATORS[code] for i, code in enumerate(rows[0]) if code in INDICATORS}
if len(columns) != len(INDICATORS):
    raise SystemExit("seed: the Banco de España's si_1_5 no longer has both indicators")
for row in rows:
    period = row[0].split(" ")
    if len(period) == 2 and period[0] in MONTH_QUARTER and period[1].isdigit():
        for i, key in columns.items():
            if i < len(row) and row[i] not in ("", "_"):
                bank[key][(int(period[1]), MONTH_QUARTER[period[0]])] = float(row[i])

# `capital` is six flags; the first marks the capital of the State, the second of a community.
capitals = {}
for page in sorted(glob.glob(f"{cache}/ign-nuc-*.json")):
    for feature in json.load(open(page, encoding="utf-8"))["features"]:
        n = feature["properties"]
        for flag, code in ((0, "00"), (1, n["codine"][:2])):
            if n["capital"][flag] == "1":
                best = capitals.get((flag, code))
                if best is None or (n["habitantes"] or 0) > (best["habitantes"] or 0):
                    capitals[(flag, code)] = n
CODES = {  # The IGN's nuclei carry a province's code; a community is the INE's.
    "04": "01", "11": "01", "14": "01", "18": "01", "21": "01", "23": "01", "29": "01", "41": "01",
    "22": "02", "44": "02", "50": "02", "33": "03", "07": "04", "35": "05", "38": "05", "39": "06",
    "05": "07", "09": "07", "24": "07", "34": "07", "37": "07", "40": "07", "42": "07", "47": "07", "49": "07",
    "02": "08", "13": "08", "16": "08", "19": "08", "45": "08", "08": "09", "17": "09", "25": "09", "43": "09",
    "03": "10", "12": "10", "46": "10", "06": "11", "10": "11", "15": "12", "27": "12", "32": "12", "36": "12",
    "28": "13", "30": "14", "31": "15", "01": "16", "20": "16", "48": "16", "26": "17", "51": "18", "52": "19"}
points = {"00": capitals[(0, "00")]}
for (flag, province), n in capitals.items():
    if flag == 1:
        code = CODES[province]
        if code not in points or (n["habitantes"] or 0) > (points[code]["habitantes"] or 0):
            points[code] = n

def place(code):
    n = points[code]
    return {"latitude": n["latitud"], "longitude": n["longitud"]}

# The last year is the current one: the latest year with a quarter in both the appraised value and
# the wage cost, over the quarters both have published in it.
last = max(y for (y, q) in appraised["00"] if (y, q) in salary["00"])
years = range(2000, last + 1)

def quarters(year):
    if year < last:
        return [1, 2, 3, 4]
    return [q for q in (1, 2, 3, 4) if (year, q) in appraised["00"] and (year, q) in salary["00"]]

def mean(by, year, qs):
    v = [by[(year, q)] for q in qs if (year, q) in by]
    return round(statistics.fmean(v), 2) if v and len(v) == len(qs) else None

def measures(code, year):
    qs = quarters(year)
    cost = mean(salary.get(code, {}), year, qs)
    row = {"quarters": len(qs), "appraisedPerM2": mean(appraised.get(code, {}), year, qs),
           "salesIndex": mean(sales.get(code, {}), year, qs),
           "salary": round(12 * cost, 2) if cost is not None else None}
    if len(qs) == 4:
        row.update(wages.get(code, {}).get(year, {}))
    return {k: v for k, v in row.items() if v is not None}

regions = [{"code": c, "name": names[c], **place(c)} for c in sorted(names) if c != "00"]
region_years = [{"id": f"{r['code']}-{y}", "region": r["code"], "year": y, "name": f"{r['name']} {y}",
                 **place(r["code"]), **measures(r["code"], y)}
                for r in regions for y in years]
spain = []
for y in range(1987, last + 1):
    row = {"year": y, "name": f"{names['00']} {y}", **place("00"), **measures("00", y)}
    for key, by in bank.items():
        value = mean(by, y, quarters(y))
        if value is not None:
            row[key] = value
    months = 3 * len(quarters(y))
    for key, by in (("mortgageRate", rate), ("mortgageTerm", term)):
        if len(by.get(y, [])) >= months:
            row[key] = round(statistics.fmean(by[y][:months]), 2)
    if y in young and len(quarters(y)) == 4:
        row["wage25to29"] = round(young[y], 2)
    spain.append(row)

for file, rows in (("regions.json", regions), ("region-years.json", region_years), ("years.json", spain)):
    with open(f"{out}/{file}", "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=0)
        f.write("\n")
PY

for pin in "regions.json $regions_json" "region-years.json $region_years_json" "years.json $years_json"; do
  set -- $pin
  if [ "$(sha256 "$out/$1" | cut -d' ' -f1)" != "$2" ]; then
    echo "seed: $out/$1 is not the pinned derivation (sha256 $2)" >&2
    exit 1
  fi
  echo "$out/$1: OK"
done
echo "$stamp" > "$out/.sha256"
echo "seed: affordability tables ready in $out ($(du -sh "$out" | cut -f1)); \`make dev\` uploads it"
