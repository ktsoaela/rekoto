import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mapSecretMasks } from './secret-masks.ts'

describe('mapSecretMasks', () => {
  it('maps a password field into screen-normalized space', () => {
    const masks = mapSecretMasks(
      {
        screenX: 100,
        screenY: 50,
        outerWidth: 1200,
        outerHeight: 800,
        innerWidth: 1180,
        innerHeight: 700,
        zoom: 1,
        secrets: [{ x: 400, y: 300, w: 280, h: 40 }]
      },
      'screen',
      { x: 0, y: 0, width: 1920, height: 1080 }
    )
    assert.ok(masks && masks.length === 1)
    const m = masks![0]
    // Field sits inside the browser content area on the display.
    assert.ok(m.x > 0.2 && m.x < 0.5)
    assert.ok(m.y > 0.2 && m.y < 0.5)
    assert.ok(m.w > 0.05 && m.w < 0.3)
    assert.ok(m.h > 0.01 && m.h < 0.1)
  })

  it('returns null without secrets', () => {
    assert.equal(
      mapSecretMasks(
        { screenX: 0, screenY: 0, outerWidth: 800, outerHeight: 600, innerWidth: 800, innerHeight: 600, zoom: 1 },
        'window'
      ),
      null
    )
  })
})
