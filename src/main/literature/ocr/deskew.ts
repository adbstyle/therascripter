/**
 * The skew of a page whose line boxes stand upright although the scan does not.
 * An upright box around a tilted line is taller and its corners say nothing
 * about the angle, but the lines of a column still begin and end on one slanted
 * straight line: the angle at which most margins meet is the skew.
 */

/** An upright line box in pixels, y downwards, relative to the page centre. */
export interface UprightBox {
  x: number
  y: number
  width: number
  height: number
}

const MAX_SKEW = 6
const COARSE_STEP = 0.25
const FINE_STEP = 0.05
/** Smaller angles do not disturb the order and are left alone. */
const MIN_SKEW = 0.3
const MIN_LINES = 8
/** Distance, as share of the page width, at which two margins count as one. */
const MARGIN_TOLERANCE = 0.005
/** The angle must align this many times as many margins as no angle. */
const MIN_GAIN = 1.5
/** Long lines must be about as tall as short ones once the angle is taken out. */
const MIN_HEIGHT_RATIO = 0.7

const radians = (degrees: number): number => (degrees * Math.PI) / 180

/** Width and height of the tilted line inside an upright box. */
export function tiltedSize(box: UprightBox, angle: number): { width: number; height: number } {
  const cos = Math.cos(angle)
  const sin = Math.abs(Math.sin(angle))
  const scale = cos * cos - sin * sin
  return {
    width: Math.max(0, (box.width * cos - box.height * sin) / scale),
    height: Math.max(0, (box.height * cos - box.width * sin) / scale)
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[sorted.length >> 1] ?? 0
}

/** Pairs of values closer than `tolerance`. */
function closePairs(values: number[], tolerance: number): number {
  values.sort((a, b) => a - b)
  let pairs = 0
  let from = 0
  for (let i = 0; i < values.length; i++) {
    while (values[i] - values[from] > tolerance) from++
    pairs += i - from
  }
  return pairs
}

function alignment(boxes: readonly UprightBox[], angle: number, tolerance: number): number {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const starts: number[] = []
  const ends: number[] = []
  for (const box of boxes) {
    const centre = box.x * cos + box.y * sin
    const half = tiltedSize(box, angle).width / 2
    starts.push(centre - half)
    ends.push(centre + half)
  }
  return closePairs(starts, tolerance) + closePairs(ends, tolerance)
}

/** Whether boxes of this shape can come from lines tilted by `angle`. */
function fitsHeights(boxes: readonly UprightBox[], angle: number): boolean {
  const sizes = boxes.map((box) => tiltedSize(box, angle)).sort((a, b) => a.width - b.width)
  const third = Math.ceil(sizes.length / 3)
  const short = median(sizes.slice(0, third).map((size) => size.height))
  const long = median(sizes.slice(-third).map((size) => size.height))
  return long >= MIN_HEIGHT_RATIO * short && long > 0
}

/** Angle in radians by which the lines are tilted, 0 when there is no clear one. */
export function estimateSkew(boxes: readonly UprightBox[], pageWidth: number): number {
  if (boxes.length < MIN_LINES) return 0
  const tolerance = MARGIN_TOLERANCE * pageWidth
  let best = { degrees: 0, score: alignment(boxes, 0, tolerance) }
  const straight = best.score
  const consider = (degrees: number): void => {
    const score = alignment(boxes, radians(degrees), tolerance)
    const better =
      score > best.score || (score === best.score && Math.abs(degrees) < Math.abs(best.degrees))
    if (better && fitsHeights(boxes, radians(degrees))) best = { degrees, score }
  }
  for (let i = -MAX_SKEW / COARSE_STEP; i <= MAX_SKEW / COARSE_STEP; i++) consider(i * COARSE_STEP)
  const coarse = best.degrees
  for (let i = -COARSE_STEP / FINE_STEP; i <= COARSE_STEP / FINE_STEP; i++) {
    consider(coarse + i * FINE_STEP)
  }

  const clear = best.score >= MIN_GAIN * straight && best.score >= boxes.length
  return clear && Math.abs(best.degrees) >= MIN_SKEW ? radians(best.degrees) : 0
}
