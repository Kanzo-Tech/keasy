#!/bin/sh
# Fetch the housing example's data: the INE's tables and the IGN's population nuclei (both CC BY
# 4.0; data/NOTICE) through their JSON APIs, joined by the municipality code into two files under
# data/ (gitignored), which the compose `s3-init` service uploads. A second run is a no-op.
#
# The INE answers its latest release at these URLs, so the three answers are pinned to their
# digests: a new release is a failure here, read and re-pinned on purpose, not a different dev
# graph. keasy.github.io's housing story reads the same three answers (data/stories/housing there).
#
# The IGN's answer is not pinned as bytes: it stamps every answer with the time it was served. The
# derivation below is pinned instead, so a change in the IGN's points fails here all the same.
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
# Census 2021 (reference 1 January 2021): dwellings by electricity use, Spain to municipality.
census="257e77982c106b7e12ca8c643c708d726bd25fc433e1df4f3183e8eac3ab6168"
# Rental Housing Price Index, municipalities of over 10,000 inhabitants, 2013-2024, 2015 = 100.
rent="2229fe811e7e39c02f39f25aef9102ca3ea9bc95b64b10cdb524871e38aa22a1"
# Tourist dwellings in Spain (experimental), May 2026.
tourist="4586120b83d329c1fb527b68e5fd34cbcc47544d3f03861bfeefef8fbd881bb5"
# Census 2021: households by tenure (owned, rented, other), in provincial capitals and towns of over
# 50,000 inhabitants only.
tenure="754a83a63de976f1f69b3ac761206a9bf73c01bf21b0c7c3bb04f34b6bd27a62"
# Household Income Distribution Atlas, 2024: one table per province, pinned in income.sha256. They
# are large (some 200 MB together) because each carries every census section; only the municipal
# rows are kept.
# IGN, population nuclei (OGC API Features, collection `nuc`), without their outlines: a point per
# nucleus, its INE code and whether it is the capital of its municipality or province.
nuclei="https://api-features.ign.es/collections/nuc/items?f=json&skipGeometry=true&limit=10000"
# What the derivation below writes from those four: 52 provinces, 3,139 municipalities.
provinces_json="86356a7819f75c252fdbf9f40a6308545e02e326874dcbb4013ae1ed7f46ae8e"
municipalities_json="dec39f186615c78512a8942e07df122a2eda63d9aa6517b7cf67d280548b10e2"
out="$here/data"
stamp="$provinces_json $municipalities_json"

if [ -f "$out/.sha256" ] && [ "$(cat "$out/.sha256")" = "$stamp" ]; then
  echo "seed: housing tables already in $out"
  exit 0
fi
needs curl python3
mkdir -p "$cache"
fetch "$api/59531?nult=1&tip=AM" "$census" "$cache/ine-59531.json"
fetch "$api/59060?nult=12&tip=AM" "$rent" "$cache/ine-59060.json"
fetch "$api/39363?nult=1&tip=AM" "$tourist" "$cache/ine-39363.json"
fetch "$api/59529?nult=1&tip=AM" "$tenure" "$cache/ine-59529.json"
grep -v '^#' "$here/income.sha256" | while read -r table digest; do
  fetch "$api/$table?nult=1&tip=AM" "$digest" "$cache/ine-adrh-$table.json"
done
# The nuclei come in pages of 10,000; the last one is short.
offset=0
while :; do
  page="$cache/ign-nuc-$offset.json"
  curl -fsSL --retry 5 --retry-all-errors -o "$page" "$nuclei&offset=$offset"
  [ "$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["features"]))' "$page")" = 10000 ] || break
  offset=$((offset + 10000))
done

rm -f "$out/provinces.json" "$out/municipalities.json" "$out/.sha256"
# Each INE answer is a list of series: the area and the measure are in its MetaData, the value in
# its one Data point. The census publishes municipalities of over 1,000 inhabitants only (its press
# release of 30 June 2023), so the municipalities do not add up to their province; the provinces add
# up to Spain.
#
# Where a place is, is the IGN's point for its capital: a municipality's is the nucleus the IGN marks
# as capital of the municipality, a province's the one it marks as capital of the province, and
# Ceuta's and Melilla's, each one municipality, their own. Where the IGN marks two, the more populous
# stands (Galdakao, Erandio); where it marks none (26 of the published towns), the town has no
# latitude or longitude, and a map leaves it out rather than guess.
#
# - provinces.json: code, name, dwellings, vacant, occasional, latitude, longitude.
# - municipalities.json: the same, its province's code, the rent index in 2024 where the INE
#   computes one (none in the Basque Country and Navarre), the tourist dwellings of May 2026, the
#   mean net income per household in 2024 (`householdIncome`), and, in the 151 towns the census
#   publishes it for, its households and the rented ones (`households`, `rentedHouseholds`).
#   `name` keeps the INE's spelling without the code, and `ineAsterisk` says whether the INE wrote
#   an asterisk after it, which nobody here has explained yet.
python3 - "$cache/ine-59531.json" "$cache/ine-59060.json" "$cache/ine-39363.json" "$cache/ine-59529.json" "$out" "$cache" <<'PY'
import glob, json, re, sys

census, rent, tourist, tenure, out, cache = sys.argv[1:]
nuclei = sorted(glob.glob(f"{cache}/ign-nuc-*.json"))

def meta(series, variable):
    return next((m for m in series["MetaData"] if m["T3_Variable"] == variable), None)

areas = {}
for s in json.load(open(census, encoding="utf-8")):
    measure = meta(s, "Consumo eléctrico")["Codigo"]
    area = next(m for m in s["MetaData"] if m["T3_Variable"] != "Consumo eléctrico")
    if area["T3_Variable"] not in ("Provincias", "Municipios") or not s["Data"]:
        continue
    row = areas.setdefault((area["T3_Variable"], area["Codigo"]), {"label": area["Nombre"]})
    row[measure] = int(s["Data"][0]["Valor"])

index = {}
for s in json.load(open(rent, encoding="utf-8")):
    town, kind, size = meta(s, "Municipios"), meta(s, "Tipo de dato"), meta(s, "Tamaño de la vivienda")
    if town and kind["Nombre"] == "Índice" and size["Nombre"] == "Total":
        for d in s["Data"]:
            if d["Anyo"] == 2024:
                index[town["Codigo"]] = d["Valor"]

# Households by tenure, where the census publishes it: all of them and the rented ones.
households = {}
for s in json.load(open(tenure, encoding="utf-8")):
    town, kind = meta(s, "Municipios"), meta(s, "Régimen de tenencia de la vivienda")
    if town and s["Data"] and kind["Nombre"] in ("Total (régimen de tenencia)", "En alquiler"):
        key = "households" if kind["Nombre"].startswith("Total") else "rentedHouseholds"
        households.setdefault(town["Codigo"], {})[key] = int(s["Data"][0]["Valor"])

# Mean net income per household, 2024, by municipality: the atlas's tables also carry districts and
# census sections, whose series name those too, so a municipal row is one that names nothing finer.
income = {}
for page in sorted(glob.glob(f"{cache}/ine-adrh-*.json")):
    for s in json.load(open(page, encoding="utf-8")):
        variables = {m["T3_Variable"] for m in s["MetaData"]}
        if "Distritos" in variables or "Secciones" in variables or "Renta neta media por hogar" not in s["Nombre"]:
            continue
        town = meta(s, "Municipios")
        if town and s["Data"] and s["Data"][0]["Valor"] is not None:
            income[town["Codigo"]] = s["Data"][0]["Valor"]

flats = {}
for s in json.load(open(tourist, encoding="utf-8")):
    town = meta(s, "Municipios")
    if town and meta(s, "Concepto turístico")["Nombre"] == "Viviendas turísticas" and s["Data"]:
        flats[town["Codigo"]] = int(s["Data"][0]["Valor"])

# `capital` is six flags; the fourth marks the capital of a municipality, the third of a province.
capitals = {"municipality": {}, "province": {}}
for page in nuclei:
    for feature in json.load(open(page, encoding="utf-8"))["features"]:
        n = feature["properties"]
        for flag, level, code in ((3, "municipality", n["codine"][:5]), (2, "province", n["codine"][:2])):
            if n["capital"][flag] == "1":
                best = capitals[level].get(code)
                if best is None or (n["habitantes"] or 0) > (best["habitantes"] or 0):
                    capitals[level][code] = n
for city in ("51", "52"):
    capitals["province"][city] = capitals["municipality"][city + "001"]

def place(level, code):
    n = capitals[level].get(code)
    return {"latitude": n["latitud"], "longitude": n["longitud"]} if n else {}

def name(label):
    return re.sub(r"\s*\*$", "", re.sub(r"^\d+\s+", "", label)).strip()

def stock(row):
    return {"dwellings": row["viviendastotales"], "vacant": row["viviendasvacias"], "occasional": row["viviendasdeusoesporadico"]}

provinces = [{"code": code, "name": name(r["label"]), **stock(r), **place("province", code)}
             for (level, code), r in sorted(areas.items()) if level == "Provincias"]
municipalities = []
for (level, code), r in sorted(areas.items()):
    if level != "Municipios":
        continue
    m = {"code": code, "name": name(r["label"]), "ineAsterisk": r["label"].endswith("*"),
         "province": code[:2], **stock(r), "touristDwellings": flats.get(code, 0),
         **place("municipality", code), **households.get(code, {})}
    if code in income:
        m["householdIncome"] = income[code]
    if code in index:
        m["rentIndex"] = index[code]
    municipalities.append(m)

for file, rows in (("provinces.json", provinces), ("municipalities.json", municipalities)):
    with open(f"{out}/{file}", "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=0)
        f.write("\n")
PY

for pin in "provinces.json $provinces_json" "municipalities.json $municipalities_json"; do
  set -- $pin
  if [ "$(sha256 "$out/$1" | cut -d' ' -f1)" != "$2" ]; then
    echo "seed: $out/$1 is not the pinned derivation (sha256 $2)" >&2
    exit 1
  fi
  echo "$out/$1: OK"
done
echo "$stamp" > "$out/.sha256"
echo "seed: housing tables ready in $out ($(du -sh "$out" | cut -f1)); \`make dev\` uploads it"
