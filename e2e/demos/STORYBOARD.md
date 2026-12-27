# The product demos — storyboard

The videos on keasy.github.io's hero, written as stories before they are written as code, so that
each `*.demo.ts` is a transcription of its table here. Review the stories first; the code follows them.

**The rules every demo keeps** (`demo-video-style`): subtitles only, no title cards; recorded at
native 1600×900; each step's subtitle **leads** it (the `chapter()` call comes before the action it
describes); short waits, and every wait is on a state (a harness method), never on a time; map demos
hide edges and labels and use legible marks; a demo starts from a configured state, set off camera in
`arrange`, unless the configuration is the point. Every demo ends on its result held still: after the last
step the subtitle goes and the page is held for `TAIL` (3 s, `record/pace.ts`) before the cut.

**How to read a step**

| Subtitle (≤ 60 chars) | Action | Check |
| --- | --- | --- |
| what `chapter()` shows, before the action | the exact harness / page-object call; brushes and lassos in data | what must be true after, asserted with `expect.poll` over a harness method |

`env` is `await playwright(page)`, made **before** the first `page.goto` (the hook registers charts
and canvases as they mount). `bar` is `await env.getHarness(FilterBarHarness)`. `discover`, `settings`,
`search`, `rules`, `ask` are keasy's page objects (`e2e/support/app/`). What the filters keep is the page's one
count, the filter bar's readout, read in full by `discover.kept()`: `"2,393"` of the Dashboard view's
relation as of the Graph view's nodes, the stations either way.

Every hero demo is New York's bike share (`bikeshare`), one graph read every way the product reads
one. Every number below was computed from its CSVs with DuckDB, in `infra/dev/examples/bikeshare/data`
after `make seed`; the query is under each demo's **Numbers**. Two hero tabs are still to write: **Ask**,
once its rework lands, and **Rules**, once their refactor does.

---

## 1. Where and when — `bikes-map-time`

- **Hero tab:** `map` · label **Map**, first
- **Stat line:** *A graph placed by its columns: where, and when*
- **Example / seed:** `bikeshare` · `seedGraph(page, "bikeshare", { name: "Demo · New York by bike" })`

**Arrange (off camera)**

1. `env`; seed; `DiscoverPage.open(page, env, id)`; `graph.ready()`; `graph.pause()`.
2. `settings.pointSize("Tiny")`, `edges("None")`, `labels("None")`, `timeline("yearOpened")`; `panel("Info")`.
3. `timeline = env.getHarness(TimelineHarness.with({ title: /^Timeline: / }))`.

**Steps**

| # | Subtitle | Action | Check |
| --- | --- | --- | --- |
| 1 | 2,393 stations and the rides between them | `graph.run()` — the cloud moving | `timeline.range()` → `null`; `graph.counts()` → 2,393 nodes |
| 2 | Put it on a map: longitude across, latitude up | `panel("Settings")`; `settings.placement("Map", { x: "long", y: "lat" })`; `panel("Info")` | 2,393 of 2,393 placed; the layout's button reads Run or Resume · **poster** |
| 3 | 2013–2016: the 548 stations it started with | `timeline.brush([2013, 2017])` (a bar is its year, `[2016, 2017)`) | `timeline.range()` → `"2013 – 2016"`; `discover.kept()` → `"548"` |
| 4 | Play: the city fills in, year by year | `bar.remove("yearOpened")`; `timeline.brush([2013, 2026])`; `timeline.play()`; poll the end to 2025; `pause()` | `timeline.range()` → `"2013 – 2025"`; `discover.kept()` → `"2,183"` |

**Numbers** (`stations.csv`)

| Figure | Value | Query |
| --- | --- | --- |
| Stations | 2,393 | `select count(*) from 'stations.csv'` |
| Rides (ordered pairs ridden ≥ 20 times) | 40,089 | `select count(*) from 'rides.csv'` |
| Opened 2013–2016 | 548 | `select count(*) from 'stations.csv' where year_opened between 2013 and 2016` |
| By year | 2013 283 · 2014 5 · 2015 128 · 2016 132 · 2017 150 · 2018 23 · 2019 134 · 2020 280 · 2021 316 · 2022 200 · 2023 416 · 2024 45 · 2025 71 · 2026 210 | `… group by year_opened order by 1` |

**Risks**

- Play needs a window, and a window over every bar is cleared: the take plays every bar but 2026's,
  so it ends at 2025 with 2,183, not 2,393. Playing the whole axis with no window is a kanzo-ui question.

---

## 2. The assistant — `bikes-assistant`

- **Hero tab:** `assistant` · label **Assistant**
- **Stat line:** *From two CSV files to a graph, with the Assistant beside you*
- **Example / seed:** none seeded: the example's button on the Assistant's start (`ExampleStarts`) adds
  its `data/` and `shapes/` from the dev stack's *NYC bike share* connection
- **The model is a double** (`support/model.ts`), and nothing on camera asks it: the program is written
  from fossil's profile, so its names are the columns' (`year_opened`, `lon`, `end_station`), not the
  shape's: what the product writes without a model. No subtitle names a field.

**Arrange (off camera)**

1. `page.goto("/graphs")`; the model double at a model's pace.
2. `page.goto("/graphs/new")`; the *New York by bike* button is on the start.

**Steps**

| # | Subtitle | Action | Check |
| --- | --- | --- | --- |
| 1 | Start from New York's bike share | the *New York by bike* button | the first `[data-reply]` holds the example's prompt |
| 2 | The program is written in the editor, beside the conversation | — | `[data-plan]` visible · **poster** |
| 3 | What it assumed is said, and can be changed | — | an `[data-assumption]` visible |
| 4 | Name it and build: 2,393 stations and their rides | the header's name set to *New York by bike, HH:MM:SS* (a graph already writes where the unnamed one would); the plan's **Build** | the page goes on to Discover by itself |

**Risks**

- Written from the components without a browser: the selectors are read, not observed. What step 3
  shows depends on what the double leaves assumed; the subtitle names no assumption.

---

## 3. Crossfilter — `bikes-crossfilter`

- **Hero tab:** `crossfilter` · label **Crossfilter**
- **Stat line:** *Brush one chart and every other chart, and the graph, follows*
- **Example / seed:** `bikeshare`, as demo 1

**Arrange (off camera)**

1. `env`; seed; `saveDashboard(page, id, picked("Station"), …)` — *Count by station.yearOpened* (bar),
   *Count by station.electric* and *Count by station.members* (histograms).
2. `DiscoverPage.open`; `discover.onMap()`; `settings.pointSize("Tiny")`; `panel("Info")`.
3. `discover.view("Dashboard")`; `dashboard.settled()`.

**Steps**

| # | Subtitle | Action | Check |
| --- | --- | --- | --- |
| 1 | Three charts over the same 2,393 stations | — | `discover.kept()` → `"2,393"` |
| 2 | Brush the stations where 4 in 5 rides are electric | *Count by station.electric* `brush({ x: [80, 100] })` (inverted to 99.9: the 6 at 100 % stay out; past 100 the chip reads a share over 100) | kept 675–823 (733 at 80 exactly) · **poster** |
| 3 | Click 2020: both filters at once | *Count by station.yearOpened* `pick({ y: "2020" })` (the bars are categories, the year their text) | kept under 280 (212 at 80 exactly) |
| 4 | The same stations, on the map | `discover.view("Graph")`; `graph.ready()` | the same count; chips for `electric` and `yearOpened` |

The story the charts tell together: the nearly all-electric stations are the new ones. Brushed, the
year chart moves from 2013 and 2023 to 2020–2023.

**Numbers** (`stations.csv`)

| Figure | Value | Query |
| --- | --- | --- |
| Electric share | 11.9 – 100 % | `select min(electric), max(electric) from 'stations.csv'` |
| ≥ 80 % electric | 739; 733 below 100 %, the brush's (≥ 79: 829 · ≥ 81: 681) | `select count(*) from 'stations.csv' where electric >= 80` |
| …by year | 2013 18 · 2015 9 · 2016 22 · 2017 20 · 2018 3 · 2019 21 · 2020 213 · 2021 140 · 2022 54 · 2023 151 · 2024 13 · 2025 6 · 2026 69 | `… and group by year_opened` |

**Risks**

- The share runs in tenths and many stations sit near 80: a drag a pixel off moves the count by tens,
  so the checks hold a range and the subtitles name no count.
- `yearOpened` is an `xsd:gYear`, a number to the page; if the bar chart draws it as anything but a
  category, `pick({ y: "2020" })` finds no bar.

---

## 4. How the housing story was built — `housing-build`

- **Not a hero tab:** it plays on keasy.github.io's housing data story, `/stories/housing`, under
  *How it was built*.
- **Example / seed:** `housing` · `createGraph(page, { draft: true, name: "Demo · Spanish housing", script: mapping("housing") })`:
  a draft, so the editor and the build are on camera.
- **The story:** the three INE tables the story reads, mapped by one fossil program, run in the
  browser, and opened as the graph the story's page attaches.

**Arrange (off camera)**

1. Create the draft; `page.goto(/graphs/new?draft=<id>)`, its *Build graph* enabled.

**Steps**

| # | Subtitle | Action | Check |
| --- | --- | --- | --- |
| 1 | Three INE tables, mapped by one fossil program | — (the editor is read: the program, its imports of the three files) | *Build graph* is enabled: the program has no finding |
| 2 | Build it — the graph is written in your browser | click *Build graph* | the summary, `/graphs/<id>`; `GET /v1/graphs/{id}` → `completed`; click *Explore*; the URL is `/graphs/<id>/discover` |
| 3 | 52 provinces and 3,139 towns, each in its province | `discover.graph()`: `ready()`, then `frame()` so the poster is the graph | `discover.counts()` → `/^3\.2K nodes · 3\.1K edges/` · **poster** |
| 4 | Find Ourense, the province with most homes empty | open *Find anything in the graph*, type `name:Ourense`, and leave the palette open on its answer | the palette's footer reads `2 matches`: the province and its capital (see Risks) |

**Numbers** (the GraphAr the run writes; keasy.github.io's `data/stories/housing/checks.sql` runs the same over the copy the site serves)

| Figure | Value | Query |
| --- | --- | --- |
| Vertices | 52 Province · 3,139 Municipality — 3,191, "3.2K" | `select count(*) from read_parquet('vertex/<Type>/properties/chunk0')` |
| Edges | 3,139 `containedInPlace`, one per town — "3.1K" | `select count(*) from read_parquet('edge/Municipality_containedInPlace_Province/ordered_by_source/adj_list/part0/chunk0')` |
| Names with Ourense in them | the province and the town, 2 | `… where name ilike '%ourense%'` over both types |
| Ourense, empty | 43.7 % of its homes, the highest of the 52 | `select name, 100.0 * vacant / dwellings from read_parquet('vertex/Province/properties/chunk0') order by 2 desc limit 1` |

**Risks**

- Step 1 holds on the editor for the subtitle's reading time only; a viewer reads the program's
  shape, not every line.
- Step 2 waits on the build, about 20 s on a laptop: the take holds the page while it runs.
- A vertex's free text is its title, and Discover titles a vertex by its IRI
  (`https://housing.example/province/32`), so a bare `Ourense` finds nothing and the canvas labels
  read as IRIs: step 4 searches `name:Ourense`. With `name` as the title, step 4 could search the
  bare word.
- In the first takes, closing the palette after `name:Ourense` left no filter on the page (the count
  stayed 3,191), where a search for a field's value elsewhere keeps one. Until that is understood, step 4
  ends on the open palette, its answer held through the tail.

