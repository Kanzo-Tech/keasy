/**
 * **The narrowest a dock may be**, Ask's and the Assistant's alike: 20rem, in the splitter's own
 * units (`@zag-js/splitter` reads `rem` against the root font size, so density scales it). The most
 * demanding content is the composer: a model's name beside Send, with the field's inset. At about
 * 200px the picker slid under Send and the panel's text was cut (Ángel, 2026-12-30: "yo pondria un
 * ancho minimo para el dock, teniendo en cuenta que todos los docks necesitan un ancho minimo"); at
 * 320px everything holds, measured in Ask and the Assistant. A dock's width is a percentage held in
 * the page's state, so a window too narrow for it takes the minimum, never less. *What would reverse
 * it:* a dock whose content needs more (a table), which takes its own larger minimum beside it.
 */
export const DOCK_MIN = "20rem";
