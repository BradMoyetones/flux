// The maths of the hero's dial, with no DOM so node --test can run it. The dial is one day: 00:00 at the top (the far
// side once tilted), clockwise. A hand sweeps it in PERIOD_S seconds and each scheduled workflow fires as the hand
// reaches it: all in CSS, so the hand and every workflow share these numbers as animation delays.

/** Seconds the hand takes to sweep the whole day */
export const PERIOD_S = 24;
/** Where the hand starts, in hours: the first workflow fires soon after the entrance */
export const START_H = 6;
/** The entrance: the dial lies down and draws itself, then the hand starts */
export const INTRO_S = 1.4;

/** Seconds after the page loads at which the hand first reaches hour `h` */
export const reachAt = (h: number) => INTRO_S + ((((h - START_H) % 24) + 24) % 24) / 24 * PERIOD_S;

/** Angle of hour `h`, in degrees clockwise from the top */
export const angleOf = (h: number) => (h / 24) * 360;

/** Point of hour `h` at radius `r` (dial units, centre at 0, 0, y down) */
export function onDial(h: number, r: number): [number, number] {
  const a = (angleOf(h) * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)];
}

/** The tick marks between radius `r` and the rim: one every quarter of an hour, longer on the hour */
export function ticks(r: number, minor: number, major: number): string {
  const d: string[] = [];
  for (let q = 0; q < 96; q++) {
    const h = q / 4;
    const [x0, y0] = onDial(h, r);
    const [x1, y1] = onDial(h, r + (q % 4 ? minor : major));
    d.push(`M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`);
  }
  return d.join("");
}
