#!/bin/sh
# Fetch the housing example's data: three INE tables (CC BY 4.0; data/NOTICE) through its JSON
# API, joined by the municipality code into two files under data/ (gitignored), which the compose
# `s3-init` service uploads. A second run is a no-op.
#
# The INE answers its latest release at these URLs, so the three answers are pinned to their
# digests: a new release is a failure here, read and re-pinned on purpose, not a different dev
# graph. keasy.github.io's housing story reads the same three answers (data/stories/housing there).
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
# What the derivation below writes from those three: 52 provinces, 3,139 municipalities.
provinces_json="51f845f38d5b681dad0ff0367d73183186df4f38f427406c6b4c359f062eec59"
municipalities_json="dee4d76e2f80be19ed05401a8baf026b5e3adf98e69458952769897a053239b2"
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

rm -f "$out/provinces.json" "$out/municipalities.json" "$out/.sha256"
# Each INE answer is a list of series: the area and the measure are in its MetaData, the value in
# its one Data point. The census publishes municipalities of 375 dwellings or more only, so the
# municipalities do not add up to their province; the provinces add up to Spain.
#
# - provinces.json: code, name, dwellings, vacant, occasional.
# - municipalities.json: the same, its province's code, the rent index in 2024 where the INE
#   computes one (none in the Basque Country and Navarre), and the tourist dwellings of May 2026.
#   `name` keeps the INE's spelling without the code, and `ineAsterisk` says whether the INE wrote
#   an asterisk after it, which nobody here has explained yet.
python3 - "$cache/ine-59531.json" "$cache/ine-59060.json" "$cache/ine-39363.json" "$out" <<'PY'
import json, re, sys

census, rent, tourist, out = sys.argv[1:]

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

flats = {}
for s in json.load(open(tourist, encoding="utf-8")):
    town = meta(s, "Municipios")
    if town and meta(s, "Concepto turístico")["Nombre"] == "Viviendas turísticas" and s["Data"]:
        flats[town["Codigo"]] = int(s["Data"][0]["Valor"])

def name(label):
    return re.sub(r"\s*\*$", "", re.sub(r"^\d+\s+", "", label)).strip()

def stock(row):
    return {"dwellings": row["viviendastotales"], "vacant": row["viviendasvacias"], "occasional": row["viviendasdeusoesporadico"]}

provinces = [{"code": code, "name": name(r["label"]), **stock(r)}
             for (level, code), r in sorted(areas.items()) if level == "Provincias"]
municipalities = []
for (level, code), r in sorted(areas.items()):
    if level != "Municipios":
        continue
    m = {"code": code, "name": name(r["label"]), "ineAsterisk": r["label"].endswith("*"),
         "province": code[:2], **stock(r), "touristDwellings": flats.get(code, 0)}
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
