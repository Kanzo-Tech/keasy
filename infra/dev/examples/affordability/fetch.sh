#!/bin/sh
# Fetch the affordability example's data: what a home costs and what a job pays in Spain, by
# autonomous community and year. Seven INE tables through its JSON API and one CSV of the Ministry
# of Housing (MIVAU), CC BY 4.0; the OECD's house price indicators for Spain, reusable for any
# purpose citing it; the Banco de España's housing indicators, reusable citing it; and the
# Notariado's annual series of home sales and of the mortgage loans signed to buy one (data/NOTICE),
# derived into three JSON files under data/ (gitignored), which the compose `s3-init` service
# uploads. A second run is a no-op.
#
# Most publishers answer their latest release at these URLs, so every answer is pinned to its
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
# INE, Property Transfer Statistics: the share (%) of the homes sold each year by who sold them and
# who holds them after (a person or a company), Spain, 2007 on. Who buys, not how they pay.
buyers="78e0f1690f2c9db4f0ea96dcfb8babfbb9eca9d4c0b7e8e91173befe1ebd6b03"
# OECD, Analytical house price indicators, Spain, quarterly, 1971 on: the nominal house price over
# the nominal disposable income per head, over rents, and the house price over consumer prices, each
# an index (2015 = 100). The one series of what a home costs against an income that reaches back to
# the Transition; until 1986 its prices are those of the capital's area (Banco Hipotecario), from
# 1987 Spain's (the OECD's metadata).
oecd_url="https://sdmx.oecd.org/public/rest/data/OECD.ECO.MPD,DSD_AN_HOUSE_PRICES@DF_HOUSE_PRICES,1.0/ESP.Q..?dimensionAtObservation=AllDimensions&format=csvfilewithlabels"
oecd="f0c5c12751b7c7a020497c5b1da50d8da362ece1a113669eeff309de058c6590"
# Notariado (Centro de Información Estadística del Notariado), the annex of its December 2025 report:
# a year's home sales notarised and a year's mortgage loans notarised to buy a home, Spain and its
# communities, 2007 to 2025 (2025 provisional). The share of sales that took such a loan is the one
# figure of how many buy without one, and it is the notaries' own: both counts are their deeds.
notaries_url="https://www.notariado.org/liferay/c/document_library/get_file?uuid=0c5f46fe-5c57-4a02-8a18-6ed5b70ac0c3&groupId=2289837"
notaries="26d909cb7d5adac16d36674b4075c3b79a028b1e8b75f4a4272f526dc4655009"
# Banco de España, housing market indicators (its statistical table si_1_5), quarterly, Spain, 1987
# on: the years of the median household's gross income a free-market home of 93.75 m² costs, and the
# share of that household's income the first year's payments take on a standard loan of 80 % of its
# value. The bank's own measure, of a household and not a worker: the one that reaches before 2000.
indicators_url="https://www.bde.es/webbe/es/estadisticas/compartido/datos/csv/si_1_5.csv"
indicators="69e1177419208bf0f12b6105fb3f1dbc632d47194011f8231b1611527abf6c4f"
# What the derivation below writes from those: 19 regions, their years, Spain's years.
regions_json="74b3ac3ecd5d03e4cd78bcbdc44018af3e16fedc6c68eab5059052e7263e3651"
region_years_json="2e7c4d59db5fa5d0360a2196eed695aa02df8abf54bbc7ef60be571d6b670326"
years_json="9a99cb61242be8f81d4c0dc005c1774f19ab38507cca2894bfbd072580224106"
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
fetch "$api/50272?nult=30&tip=AM" "$buyers" "$cache/ine-50272.json"
fetch "$oecd_url" "$oecd" "$cache/oecd-house-prices-esp.csv"
fetch "$notaries_url" "$notaries" "$cache/notariado-anexo-2025-12.xlsx"

rm -f "$out/regions.json" "$out/region-years.json" "$out/years.json" "$out/.sha256"
# A region's year is a calendar year from 2000, the first the labour cost survey covers, to the
# current one. Spain's years start in 1977, the year of the first democratic elections, which the
# OECD's series reaches; each carries what is published for it: the OECD's three indices throughout, the Banco
# de España's indicators from 1987, the appraised value from 1995, the wage cost from 2000, the
# notaries' counts and who buys from 2007, the mortgages from 2009. Nothing is spliced or filled:
# a year without a measure lacks it.
#
# A year's value is the mean of its quarters (of its months, for the mortgages), and a full year has
# all four: a year that lacks one has none (Melilla's appraised value in 2013), since a mean of
# three is a different number. The exception is the last year, still running: it is the quarters
# both the appraised value and the wage cost have published (`quarters`, 2 in 2026: January to June),
# and its other measures are left out unless they cover the same quarters. A half year's wage cost
# is about 1 % under its year's (one of the two extra payments falls in June), which the page says.
# The annual series (the wage survey, the notaries', who buys) have no current year.
#
# A year's wage (`salary`) is the ETCL's wage cost per worker and month times twelve: gross pay,
# extra payments included, the mean of every worker in industry, construction and services. Its
# `yearsOfPay` is what a home of 90 m² at the appraised value costs in it, 90 × appraisedPerM2 /
# salary: the measure the story is told in, kept on the vertex because the graph places a year by
# it. The EES's annual earnings are a second, narrower measure from 2008 to its last survey: a mean
# and the percentiles around the median.
#
# A community is the INE's code, which the MIVAU's CSV shares; the notaries name it by an
# abbreviation, mapped below. Ceuta and Melilla have prices and neither wage survey nor a notaries'
# column, so those are absent, not zero. The MIVAU writes a missing quarter as 0 or nothing.
#
# - regions.json: code and name (the INE's).
# - region-years.json: region, year, a `name` that is the region's and the year (what a vertex is
#   labelled by), `next` (the same region's next year, while there is one), `quarters`,
#   `appraisedPerM2` (MIVAU, €/m²), `salesIndex` (INE, 2015 = 100, from 2007), `salary` (ETCL, €),
#   `yearsOfPay`, the EES's `wageMedian`, `wageMean`, `wageP10`, `wageP25`, `wageP75`, `wageP90`
#   (€) where it has that year, and the notaries' `sales` and `mortgagedSales` (homes sold, and
#   mortgage loans signed to buy one).
# - years.json: Spain's, named as the INE names Spain and the year, with `next`, the same measures,
#   the OECD's `oecdPriceToIncome`, `oecdPriceToRent` and `oecdRealPrice` (2015 = 100), the EES's
#   mean gross annual earnings of workers aged 25 to 29 (`wage25to29`), the mean interest rate (%)
#   and term (years) of the mortgages on homes constituted that year (`mortgageRate`,
#   `mortgageTerm`), the Banco de España's `priceToIncome` (years) and `householdEffort` (%), and
#   `companyBuyers`: the share (%) of the homes sold that a company holds after (INE).
python3 - "$cache" "$out" <<'PY'
import csv, json, re, statistics, sys, zipfile
import xml.etree.ElementTree as ET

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

# Who holds a home sold: the four (seller, holder) pairs, a person or a company each; a company
# buys in the two whose holder is one.
companies = {}
for s in ine(50272):
    m = meta(s)
    if m["Titular de la vivienda"]["Nombre"] == "Persona jurídica":
        for p in s["Data"]:
            companies[p["Anyo"]] = companies.get(p["Anyo"], 0) + p["Valor"]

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

# The OECD's CSV: a row per measure and quarter ("1977-Q1"), seasonally adjusted.
OECD = {"HPI_YDH": "oecdPriceToIncome", "HPI_RPI": "oecdPriceToRent", "RHP": "oecdRealPrice"}
oecd = {key: {} for key in OECD.values()}
for row in csv.DictReader(open(f"{cache}/oecd-house-prices-esp.csv", encoding="utf-8-sig")):
    if row["MEASURE"] in OECD and row["FREQ"] == "Q" and row["OBS_VALUE"]:
        year, quarter = row["TIME_PERIOD"].split("-Q")
        oecd[OECD[row["MEASURE"]]][(int(year), int(quarter))] = float(row["OBS_VALUE"])
if any(not by for by in oecd.values()):
    raise SystemExit("seed: the OECD's house price indicators no longer have all three measures")

# The notaries' annex is a workbook; its cells are read off the sheet's XML, by the standard
# library alone. A sheet holds three tables side by side, each titled in row 2 ("TABLA 1: …"), its
# areas named in row 4 and its years down the first column of the table, from row 8.
def sheet(path, name):
    with zipfile.ZipFile(path) as z:
        ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
              "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}
        shared = [("".join(t.text or "" for t in si.iter(f"{{{ns['m']}}}t")))
                  for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns)]
        book = ET.fromstring(z.read("xl/workbook.xml"))
        rid = next(s.get(f"{{{ns['r']}}}id") for s in book.find("m:sheets", ns) if s.get("name") == name)
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        target = next(r.get("Target") for r in rels if r.get("Id") == rid).lstrip("/")
        xml = ET.fromstring(z.read(target if target.startswith("xl/") else f"xl/{target}"))
    cells = {}
    for c in xml.iter(f"{{{ns['m']}}}c"):
        v = c.find("m:v", ns)
        if v is None:
            continue
        column, row = re.match(r"([A-Z]+)(\d+)", c.get("r")).groups()
        index = 0
        for ch in column:
            index = index * 26 + ord(ch) - 64
        cells[(int(row), index)] = shared[int(v.text)] if c.get("t") == "s" else float(v.text)
    return cells

def table(path, name, title):
    """{area: {year: value}} of the table whose title starts with `title`."""
    cells = sheet(path, name)
    start = next(col for (row, col), v in cells.items() if row == 2 and isinstance(v, str) and v.startswith(title))
    ends = sorted(col for (row, col), v in cells.items() if row == 2 and isinstance(v, str) and col > start)
    end = ends[0] if ends else max(col for _, col in cells) + 1
    areas = {col: cells[(4, col)] for col in range(start + 1, end) if isinstance(cells.get((4, col)), str)}
    by = {}
    for row in range(8, 40):
        year = cells.get((row, start))  # a number in one sheet, its text in another
        if not (isinstance(year, float) or (isinstance(year, str) and year.isdigit())):
            break
        for col, name in areas.items():
            if isinstance(cells.get((row, col)), float):
                by.setdefault(name, {})[int(year)] = cells[(row, col)]
    return by

NOTARIES = {"AND": "01", "ARA": "02", "AST": "03", "IB": "04", "IC": "05", "CAN": "06", "CyL": "07",
            "CLM": "08", "CAT": "09", "CV": "10", "EXT": "11", "GAL": "12", "MAD": "13", "MUR": "14",
            "NAV": "15", "PV": "16", "LR": "17", "TOTAL": "00"}
workbook = f"{cache}/notariado-anexo-2025-12.xlsx"
notaries = {}
for key, sheet_name, title in (("sales", "1_Vivienda_anual", "TABLA 1:"),
                               ("mortgagedSales", "3_Hipotecas_anual", "TABLA 3a")):
    by = table(workbook, sheet_name, title)
    if set(by) != set(NOTARIES):
        raise SystemExit(f"seed: the notaries' {sheet_name} names {sorted(by)}, not {sorted(NOTARIES)}")
    for abbreviation, years in by.items():
        for year, value in years.items():
            notaries.setdefault(NOTARIES[abbreviation], {}).setdefault(year, {})[key] = round(value)

# The last year is the current one: the latest year with a quarter in both the appraised value and
# the wage cost, over the quarters both have published in it.
last = max(y for (y, q) in appraised["00"] if (y, q) in salary["00"])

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
    if row["appraisedPerM2"] is not None and row["salary"] is not None:
        row["yearsOfPay"] = round(90 * row["appraisedPerM2"] / row["salary"], 2)
    if len(qs) == 4:
        row.update(wages.get(code, {}).get(year, {}))
        row.update(notaries.get(code, {}).get(year, {}))
    return {k: v for k, v in row.items() if v is not None}

regions = [{"code": c, "name": names[c]} for c in sorted(names) if c != "00"]
region_years = [{"id": f"{r['code']}-{y}", "region": r["code"], "year": y, "name": f"{r['name']} {y}",
                 **({"next": f"{r['code']}-{y + 1}"} if y < last else {}), **measures(r["code"], y)}
                for r in regions for y in range(2000, last + 1)]
spain = []
for y in range(1977, last + 1):
    row = {"year": y, "name": f"{names['00']} {y}", **({"next": y + 1} if y < last else {}), **measures("00", y)}
    for key, by in (*bank.items(), *oecd.items()):
        value = mean(by, y, quarters(y))
        if value is not None:
            row[key] = value
    months = 3 * len(quarters(y))
    for key, by in (("mortgageRate", rate), ("mortgageTerm", term)):
        if len(by.get(y, [])) >= months:
            row[key] = round(statistics.fmean(by[y][:months]), 2)
    if len(quarters(y)) == 4:
        if y in young:
            row["wage25to29"] = round(young[y], 2)
        if y in companies:
            row["companyBuyers"] = round(companies[y], 2)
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
