import { spawn } from 'child_process'
import fs from 'fs'
import ffmpegStatic from 'ffmpeg-static'
import type { Settings } from '@shared/types'

export function ffmpegPath(): string | null {
  const p = (ffmpegStatic as unknown as string | null)?.replace('app.asar', 'app.asar.unpacked') ?? null
  return p && fs.existsSync(p) ? p : null
}

export function runFfmpeg(args: string[]): Promise<{ code: number; stderr: string }> {
  const bin = ffmpegPath()
  if (!bin) return Promise.resolve({ code: -1, stderr: 'ffmpeg not found' })
  return new Promise((resolve) => {
    const proc = spawn(bin, ['-hide_banner', ...args], { windowsHide: true })
    let stderr = ''
    proc.stderr.on('data', (d) => {
      stderr += d.toString()
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000)
    })
    proc.on('error', (e) => resolve({ code: -1, stderr: String(e) }))
    proc.on('close', (code) => resolve({ code: code ?? -1, stderr }))
  })
}

export type EncodeQuality = Settings['quality']

/** CRF / audio bitrate / max height for each quality preset. */
export function qualityParams(quality: EncodeQuality, captureHeight: number): { crf: number; audioKbps: number; outHeight: number } {
  if (quality === 'high') return { crf: 18, audioKbps: 192, outHeight: captureHeight }
  if (quality === 'small') return { crf: 28, audioKbps: 96, outHeight: Math.min(captureHeight, 720) }
  return { crf: 23, audioKbps: 160, outHeight: captureHeight }
}

/** MediaRecorder video bitrate targets (bits/sec) by capture height and quality. */
export function captureVideoBitrate(height: number, quality: EncodeQuality): number {
  const base = height >= 1440 ? 16_000_000 : height >= 1080 ? 9_000_000 : height >= 720 ? 5_000_000 : 2_500_000
  if (quality === 'high') return Math.round(base * 1.25)
  if (quality === 'small') return Math.round(base * 0.45)
  return base
}

export function captureAudioBitrate(quality: EncodeQuality): number {
  return qualityParams(quality, 1080).audioKbps * 1000
}

function videoFilters(outHeight: number, captureHeight: number): string[] {
  if (outHeight >= captureHeight) return []
  return ['-vf', `scale=-2:${outHeight}`]
}

/** Convert a MediaRecorder WebM/MKV file to MP4. Falls back to keeping the WebM. */
export async function toMp4(
  input: string,
  output: string,
  isH264: boolean,
  fps: number,
  quality: EncodeQuality = 'balanced',
  captureHeight = 1080
): Promise<string> {
  const { crf, audioKbps, outHeight } = qualityParams(quality, captureHeight)
  const scale = videoFilters(outHeight, captureHeight)
  const common = ['-y', '-fflags', '+genpts', '-i', input]
  const tail = ['-c:a', 'aac', '-b:a', `${audioKbps}k`, '-movflags', '+faststart', output]

  // Stream-copy only when we stay at capture size and quality is not "small" (small needs re-encode).
  if (isH264 && scale.length === 0 && quality !== 'small') {
    const r = await runFfmpeg([...common, '-c:v', 'copy', ...tail])
    if (r.code === 0) return output
  }

  // ultrafast: finish feels instant; CRF follows the quality preset.
  const r = await runFfmpeg([
    ...common,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', String(crf), '-pix_fmt', 'yuv420p',
    ...scale,
    '-threads', '0',
    '-r', String(fps),
    ...tail
  ])
  if (r.code === 0) return output
  // ffmpeg unavailable or failed: keep the original recording so nothing is lost.
  const webm = output.replace(/\.mp4$/i, '.webm')
  fs.copyFileSync(input, webm)
  return webm
}

/**
 * Save as WebM. High/balanced copy the recorder output; small re-encodes when possible
 * (VP9 or VP8) to shrink the file for the web.
 */
export async function toWebm(
  input: string,
  output: string,
  fps: number,
  quality: EncodeQuality = 'balanced',
  captureHeight = 1080
): Promise<string> {
  if (quality === 'high' || quality === 'balanced') {
    fs.copyFileSync(input, output)
    return output
  }

  const { crf, audioKbps, outHeight } = qualityParams(quality, captureHeight)
  const scale = videoFilters(outHeight, captureHeight)
  const common = ['-y', '-fflags', '+genpts', '-i', input]

  for (const codec of ['libvpx-vp9', 'libvpx'] as const) {
    const video =
      codec === 'libvpx-vp9'
        ? ['-c:v', 'libvpx-vp9', '-crf', String(Math.min(63, crf + 8)), '-b:v', '0', '-row-mt', '1']
        : ['-c:v', 'libvpx', '-crf', String(Math.min(63, crf + 5)), '-b:v', '1M']
    const r = await runFfmpeg([
      ...common,
      ...video,
      ...scale,
      '-c:a', 'libopus', '-b:a', `${audioKbps}k`,
      '-r', String(fps),
      output
    ])
    if (r.code === 0) return output
  }

  fs.copyFileSync(input, output)
  return output
}

export async function probeAndThumb(input: string, thumbOut: string): Promise<{ duration: number | null; ok: boolean }> {
  let r = await runFfmpeg(['-y', '-ss', '0.5', '-i', input, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', thumbOut])
  if (r.code !== 0 || !fs.existsSync(thumbOut)) {
    r = await runFfmpeg(['-y', '-i', input, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', thumbOut])
  }
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr)
  const duration = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
  return { duration, ok: fs.existsSync(thumbOut) }
}
