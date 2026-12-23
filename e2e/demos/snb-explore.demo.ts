import { expect } from "@playwright/test";

import { DiscoverPage, picked, saveDashboard } from "../support/app";
import { seedGraph } from "../support/seeds";
import { demo } from "./record";

/**
 * People by gender and by birthday. Saved rather than automatic: the automatic dashboard charts the
 * first three categories in the columns' order — browserUsed, email, firstName — and gender is not
 * among them.
 */
const DASHBOARD = {
  filters: [],
  tiles: [
    {
      id: "gender",
      kind: "chart",
      span: 1,
      type: "bar",
      x: "person.gender",
      y: { op: "count" },
    },
    {
      id: "birthday",
      kind: "chart",
      span: 2,
      type: "line",
      x: "person.birthday",
      y: { op: "count" },
    },
  ],
};

/**
 * Analytics over LDBC SNB's Dashboard view — a root type picked, a bar clicked, a range brushed, and
 * the filters that land in the bar. A new demo is a file like this one beside it, transcribed from
 * its table in STORYBOARD.md: a subtitle, an action and a check per step.
 */
demo(
  "snb-explore",
  "Dashboard over LDBC SNB: pick a type, click a bar, brush a range",
  {
    async arrange({ page, env }) {
      const id = await seedGraph(page, "snb", {
        name: "Demo · LDBC Social Network",
      });
      await saveDashboard(page, id, picked("Person"), DASHBOARD);
      // Opened on the dashboard: the Graph view would lay out 327K nodes first.
      const discover = await DiscoverPage.open(page, env, id, {
        view: "dashboard",
      });
      const dashboard = await discover.dashboard();
      // Every tile drawn before the take starts, so none arrives on camera.
      await dashboard.settled();
      return { discover, dashboard, bar: await discover.filters() };
    },

    steps: ({ discover, dashboard, bar }, { page }) => [
      {
        subtitle: "Pick what to explore",
        action: () => discover.relation("Person"),
        async check() {
          await dashboard.tile("Count by person.gender");
          // 1,528 people, and no filter yet: the readout counts the whole relation.
          await expect
            .poll(async () => (await discover.filters()).readout())
            .toBe("1,528 rows");
        },
      },
      {
        subtitle: "Click a bar to filter",
        action: async () =>
          (await (await dashboard.tile("Count by person.gender")).chart()).pick(
            { y: "female" },
          ),
        async check() {
          await expect.poll(() => discover.kept()).toBe("778");
          expect(
            (await bar.chips()).some((chip) => /\bgender\b/.test(chip)),
          ).toBe(true);
        },
      },
      {
        subtitle: "Drag across time to narrow it further",
        action: async () =>
          (
            await (await dashboard.tile("Count by person.birthday")).chart()
          ).brush({ x: [new Date("1985-01-01"), new Date("1990-01-01")] }),
        // Women born 1985–1989. A histogram may snap the brush to its bins: if it reads otherwise, the
        // bins are what it counted — pin the figure from the first take.
        check: () => expect.poll(() => discover.kept()).toBe("391"),
        poster: true,
      },
      {
        subtitle: "Every filter lands in the bar",
        // A hover, which no harness has: the one raw call of the demo, on the chip by its role.
        action: () =>
          page
            .getByRole("region", { name: "Filters" })
            .getByRole("button", { name: /\bgender\b/ })
            .first()
            .hover(),
        async check() {
          const chips = await bar.chips();
          expect(
            chips.filter((chip) => /\b(gender|birthday)\b/.test(chip)),
          ).toHaveLength(2);
        },
      },
    ],
  },
);
