import type { Rect, ViewportInfo } from '@shared/types'

function clampRect(r: Rect, min = 0.05): Rect | null {
  const x = Math.max(0, Math.min(1, r.x))
  const y = Math.max(0, Math.min(1, r.y))
  const w = Math.min(1 - x, r.w - (x - r.x))
  const h = Math.min(1 - y, r.h - (y - r.y))
  return w > min && h > min ? { x, y, w, h } : null
}

/**
 * Map secret field client rects into normalized capture space
 * (same convention as browser-chrome crop).
 */
export function mapSecretMasks(
  v: ViewportInfo,
  mode: 'screen' | 'window' | 'camera',
  display?: { x: number; y: number; width: number; height: number }
): Rect[] | null {
  const secrets = v.secrets
  if (!secrets?.length || v.outerWidth <= 0 || v.outerHeight <= 0) return null
  if (mode === 'camera') return null
  const z = v.zoom || 1
  const innerW = v.innerWidth * z
  const innerH = v.innerHeight * z
  const border = Math.max(0, (v.outerWidth - innerW) / 2)
  const topUi = Math.max(0, v.outerHeight - innerH - border)
  const pad = 4 * z
  const out: Rect[] = []
  for (const sec of secrets) {
    if (sec.w < 2 || sec.h < 2) continue
    const left = border + sec.x * z - pad
    const top = topUi + sec.y * z - pad
    const width = sec.w * z + pad * 2
    const height = sec.h * z + pad * 2
    let rect: Rect | null = null
    if (mode === 'window') {
      rect = clampRect({ x: left / v.outerWidth, y: top / v.outerHeight, w: width / v.outerWidth, h: height / v.outerHeight }, 0.0005)
    } else if (mode === 'screen' && display) {
      rect = clampRect(
        {
          x: (v.screenX + left - display.x) / display.width,
          y: (v.screenY + top - display.y) / display.height,
          w: width / display.width,
          h: height / display.height
        },
        0.0005
      )
    }
    if (rect) out.push(rect)
  }
  return out.length ? out : null
}
