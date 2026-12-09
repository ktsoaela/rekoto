import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { captureVideoBitrate, qualityParams } from './ffmpeg.ts'

describe('qualityParams', () => {
  it('keeps capture height for high and balanced', () => {
    assert.equal(qualityParams('high', 1080).outHeight, 1080)
    assert.equal(qualityParams('balanced', 1440).outHeight, 1440)
  })

  it('caps small at 720p', () => {
    assert.equal(qualityParams('small', 1080).outHeight, 720)
    assert.equal(qualityParams('small', 480).outHeight, 480)
  })

  it('uses tighter compression for small', () => {
    assert.ok(qualityParams('small', 1080).crf > qualityParams('balanced', 1080).crf)
    assert.ok(qualityParams('balanced', 1080).crf > qualityParams('high', 1080).crf)
  })
})

describe('captureVideoBitrate', () => {
  it('scales bitrate with quality', () => {
    const mid = captureVideoBitrate(1080, 'balanced')
    assert.ok(captureVideoBitrate(1080, 'high') > mid)
    assert.ok(captureVideoBitrate(1080, 'small') < mid)
  })
})
