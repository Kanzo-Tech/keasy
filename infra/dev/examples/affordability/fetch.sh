#!/bin/sh
# Fetch the affordability example's data: what a home costs and what a job pays in Spain, by
# autonomous community and year. Five INE tables through its JSON API and one CSV of the Ministry of
# Housing (MIVAU), all CC BY 4.0 (data/NOTICE), derived into three JSON files under data/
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
# INE, Annual Wage Structure Survey: gross annual earnings per worker, mean and percentiles, by sex
# and community, 2008 on.
wages="e4c86f9d77db1a07ecbe14cd467024cad3877d7b1a9695c8bd4a1ac2b43d2911"
# INE, Annual Wage Structure Survey: mean gross annual earnings by sex and age, Spain, 2008 on.
wages_age="b7300ce4f9716912af3c3e6e67fd2648368011a7ff296e00f2417348021e147a"
# INE, Mortgage statistics: mean interest rate and mean term at the start of the mortgages
# constituted, monthly, Spain, 2009 on.
rate="bcfda59a5b1fb6356997459e90651c2fa0dc0f65b9e50ecf6e8a941a5d5cb272"
term="262b0ace55329f0b259fa233725cc62f6e5afb775f8d45600db570e1f952c95c"
# What the derivation below writes from those six: 19 regions, their years, Spain's years.
regions_json="74b3ac3ecd5d03e4cd78bcbdc44018af3e16fedc6c68eab5059052e7263e3651"
region_years_json="d684aae44730de2c7cd8102dc15d5a61e7b05a49027ff7e84806d82a5e439eb4"
years_json="547207acb3d6145add0658422ba99e8063374e37965c210ef6c3e2df1c678c21"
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
fetch "$api/28191?nult=30&tip=AM" "$wages" "$cache/ine-28191.json"
fetch "$api/28189?nult=30&tip=AM" "$wages_age" "$cache/ine-28189.json"
fetch "$api/24457?nult=400&tip=AM" "$rate" "$cache/ine-24457.json"
fetch "$api/24458?nult=400&tip=AM" "$term" "$cache/ine-24458.json"

rm -f "$out/regions.json" "$out/region-years.json" "$out/years.json" "$out/.sha256"
# A year is a calendar year from 2008, the first the wage survey covers, to the last whose four
# quarters both price series publish. A yearly price is the mean of its four quarters, and a year
# that lacks one has none (Melilla's appraised value in 2013): a mean of three is a different
# number. A community is the INE's code, which the MIVAU's CSV shares; Ceuta and Melilla have prices
# and no wage survey, so their wages are absent, not zero. The MIVAU writes a missing quarter as 0
# or nothing.
#
# - regions.json: code, name (the INE's).
# - region-years.json: region, year, a `name` that is the region's and the year (what a vertex is
#   labelled by), `appraisedPerM2` (MIVAU, €/m²), `salesIndex` (INE, 2015 = 100),
#   and the gross annual earnings per worker `wageMedian`, `wageMean`, `wageP10`, `wageP25`,
#   `wageP75`, `wageP90` (€), where the survey has reached that year.
# - years.json: Spain's, named as the INE names Spain and the year, the same measures, the mean gross annual earnings of workers aged 25 to 29
#   (`wage25to29`), and the mean interest rate (%) and term (years) of the mortgages on homes
#   constituted that year (`mortgageRate`, `mortgageTerm`: the mean of its months; none before 2009).
python3 - "$cache" "$out" <<'PY'
import csv, json, statistics, sys

cache, out = sys.argv[1:]

def ine(table):
    return json.load(open(f"{cache}/ine-{table}.json", encoding="utf-8"))

def meta(series):
    return {m["T3_Variable"]: m for m in series["MetaData"]}

def area(m):
    a = m.get("Comunidades y Ciudades Autónomas") or m["Total Nacional"]
    return a["Codigo"], a["Nombre"]

def yearly(points):
    by = {}
    for p in points:
        if p["Valor"] is not None:
            by.setdefault(p["Anyo"], []).append(p["Valor"])
    return by

appraised = {}
for row in csv.DictReader(open(f"{cache}/mivau-VDP006_01.csv", encoding="utf-8-sig"), delimiter=";"):
    value = row["VALOR_TASADO_EUR_M2"].replace(",", ".")
    if row["NIVEL_TERRITORIAL"] == "CCAA" and value not in ("", "0"):
        appraised.setdefault(row["COD_CCAA"], {}).setdefault(int(row["ANIO"]), []).append(float(value))

sales, names = {}, {}
for s in ine(25171):
    m = meta(s)
    if m["Índices y Tasas"]["Nombre"] == "Índice" and m["General, vivienda nueva y de segunda mano"]["Nombre"] == "General":
        code, name = area(m)
        names[code] = name
        sales[code] = yearly(s["Data"])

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
            return {y: statistics.fmean(v) for y, v in yearly(s["Data"]).items() if len(v) == 12}
    raise SystemExit(f"seed: table {table} has no {measure} for homes")

rate, term = homes(24457, "rate"), homes(24458, "term")

def full(by, year):
    v = by.get(year, [])
    return round(statistics.fmean(v), 2) if len(v) == 4 else None

last = max(y for y in sales["00"] if len(sales["00"][y]) == 4 and len(appraised["00"].get(y, [])) == 4)
years = range(2008, last + 1)

def measures(code, year):
    row = {"appraisedPerM2": full(appraised.get(code, {}), year), "salesIndex": full(sales[code], year),
           **wages.get(code, {}).get(year, {})}
    return {k: v for k, v in row.items() if v is not None}

regions = [{"code": c, "name": names[c]} for c in sorted(names) if c != "00"]
region_years = [{"id": f"{r['code']}-{y}", "region": r["code"], "year": y, "name": f"{r['name']} {y}",
                 **measures(r["code"], y)}
                for r in regions for y in years]
spain = []
for y in years:
    row = {"year": y, "name": f"{names['00']} {y}", **measures("00", y)}
    for key, by in (("wage25to29", young), ("mortgageRate", rate), ("mortgageTerm", term)):
        if y in by:
            row[key] = round(by[y], 2)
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
