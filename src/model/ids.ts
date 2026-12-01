let counter = 0;

/** Short unique id. Random part avoids collisions across sessions and files;
 *  the counter keeps ids unique within a tick. */
export function uid(prefix = "n"): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
