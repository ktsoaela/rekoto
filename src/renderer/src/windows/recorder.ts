import type { Layout, RecorderConfig, Settings } from '@shared/types'
import { Compositor } from '../studio/Compositor'
import { renderBackground } from '../studio/background'
import { FrameSource } from '../studio/frames'

function videoBitrate(height: number, quality: Settings['quality']): number {
  const base = height >= 1440 ? 16_000_000 : height >= 1080 ? 9_000_000 : height >= 720 ? 5_000_000 : 2_500_000
  if (quality === 'high') return Math.round(base * 1.25)
  if (quality === 'small') return Math.round(base * 0.45)
  return base
}

function audioBitrate(quality: Settings['quality']): number {
  if (quality === 'high') return 192_000
  if (quality === 'small') return 96_000
  return 160_000
}

const api = window.api
const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

function pickMime(format?: 'mp4' | 'webm'): string {
  // WebM output is kept as recorded, so use a WebM-native codec (VP9) that plays everywhere.
  if (format === 'webm') {
    const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    const hit = webm.find((m) => MediaRecorder.isTypeSupported(m))
    if (hit) return hit
  }
  const candidates = [
    'video/webm;codecs=h264,opus',
    'video/x-matroska;codecs=avc1,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ]
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

function isSoftDeviceError(e: unknown): boolean {
  const name = (e as DOMException)?.name
  return name === 'NotReadableError' || name === 'AbortError' || name === 'NotFoundError' || name === 'OverconstrainedError'
}

function softDeviceWarning(kind: 'microphone' | 'camera', e: unknown): string {
  const name = (e as DOMException)?.name
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return kind === 'microphone' ? 'Microphone not available — recording without it.' : 'Camera not available — recording without it.'
  }
  return kind === 'microphone'
    ? 'Microphone in use by another app — recording without it.'
    : 'Camera in use by another app — recording without it.'
}

/** Open a device; if an exact id fails or the device is busy, retry without exact once. */
async function openUserMedia(
  kind: 'audio' | 'video',
  deviceId: string | undefined,
  extra?: MediaTrackConstraints
): Promise<MediaStream> {
  const keyed =
    kind === 'audio'
      ? { audio: { ...(extra ?? {}), deviceId: deviceId ? { exact: deviceId } : undefined }, video: false }
      : { video: { ...(extra ?? {}), deviceId: deviceId ? { exact: deviceId } : undefined }, audio: false }
  try {
    return await navigator.mediaDevices.getUserMedia(keyed)
  } catch (e) {
    const name = (e as DOMException)?.name
    // Only relax an exact deviceId when the pin itself failed — busy/permission still bubble up.
    if (!deviceId || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw e
    const loose =
      kind === 'audio'
        ? { audio: { ...(extra ?? {}) }, video: false }
        : { video: { ...(extra ?? {}) }, audio: false }
    return await navigator.mediaDevices.getUserMedia(loose)
  }
}

export async function runRecorder(): Promise<void> {
  const streams: MediaStream[] = []
  const sources: FrameSource[] = []
  try {
    const cfg = await api.invoke<RecorderConfig>('recorder:config')
    const { options, settings } = cfg
    let layout: Layout = cfg.layout
    const warnings: string[] = []

    let screenStream: MediaStream | null = null
    if (options.mode !== 'camera') {
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: settings.fps },
          audio: options.systemAudio
        })
      } catch (e) {
        if (!options.systemAudio) throw e
        // System audio can fail on some drivers; retry with video only.
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: settings.fps }, audio: false })
      }
      streams.push(screenStream)
    }

    let camStream: MediaStream | null = null
    if (options.camera) {
      try {
        camStream = await openUserMedia('video', settings.cameraDeviceId || undefined, {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 }
        })
        streams.push(camStream)
      } catch (e) {
        if (options.mode === 'camera') throw e
        if (isSoftDeviceError(e)) {
          console.warn('[recorder] camera unavailable, continuing without it:', (e as Error)?.name, (e as Error)?.message)
          warnings.push(softDeviceWarning('camera', e))
          await api.invoke('recorder:camera-unavailable')
        } else {
          throw e
        }
      }
    }

    let micStream: MediaStream | null = null
    if (options.mic) {
      try {
        micStream = await openUserMedia('audio', settings.micDeviceId || undefined, {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        })
        streams.push(micStream)
      } catch (e) {
        if (isSoftDeviceError(e)) {
          console.warn('[recorder] mic unavailable, continuing without it:', (e as Error)?.name, (e as Error)?.message)
          warnings.push(softDeviceWarning('microphone', e))
        } else {
          throw e
        }
      }
    }

    if (warnings.length) await api.invoke('recorder:warn', warnings.join(' '))

    const screenSrc = screenStream ? new FrameSource(screenStream.getVideoTracks()[0]) : null
    const camSrc = camStream ? new FrameSource(camStream.getVideoTracks()[0]) : null
    for (const s of [screenSrc, camSrc]) if (s) sources.push(s)
    await Promise.all(sources.map((s) => s.start()))

    const H = settings.resolution
    let W = even((H * 16) / 9)
    if (screenSrc && !options.studio) {
      const c = layout.crop
      const aspect = (screenSrc.width * (c?.w ?? 1)) / (screenSrc.height * (c?.h ?? 1))
      W = even(Math.min(3840, H * aspect))
    }

    const background = await renderBackground(settings.background, W, H)
    const comp = new Compositor({
      width: W,
      height: H,
      fps: settings.fps,
      mode: options.mode,
      studio: options.studio,
      padding: settings.studioPadding,
      radius: settings.cornerRadius,
      background,
      screen: screenSrc,
      camera: camSrc,
      layout,
      onFrame: () => videoTrack.requestFrame()
    })
    api.on('recorder:layout', (l) => {
      layout = l as Layout
      comp.layout = layout
    })
    // Output frames are pushed explicitly after each composite, so the cadence follows the compositor.
    document.body.appendChild(comp.canvas)
    const out = comp.canvas.captureStream(0)
    const videoTrack = out.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    comp.hold = true
    comp.start()

    const audioStreams = [screenStream, micStream].filter((s): s is MediaStream => !!s && s.getAudioTracks().length > 0)
    let audioCtx: AudioContext | null = null
    if (audioStreams.length) {
      audioCtx = new AudioContext({ sampleRate: 48000 })
      await audioCtx.resume()
      const dest = audioCtx.createMediaStreamDestination()
      for (const s of audioStreams) audioCtx.createMediaStreamSource(s).connect(dest)
      for (const t of dest.stream.getAudioTracks()) out.addTrack(t)
    }

    const mimeType = pickMime(options.format)
    const quality = settings.quality ?? 'balanced'
    const rec = new MediaRecorder(out, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: videoBitrate(H, quality),
      audioBitsPerSecond: audioBitrate(quality)
    })

    let chain = Promise.resolve()
    rec.ondataavailable = (e) => {
      if (!e.data.size) return
      const blob = e.data
      chain = chain.then(async () => {
        await api.invoke('recorder:chunk', await blob.arrayBuffer())
      })
    }
    const cleanup = (): void => {
      comp.stop()
      for (const s of sources) s.stop()
      for (const s of streams) s.getTracks().forEach((t) => t.stop())
      void audioCtx?.close()
    }
    rec.onstop = async () => {
      await chain
      cleanup()
      await api.invoke('recorder:finished')
    }
    // Warm-up: the encoder starts during the countdown on a held brand frame, then pauses.
    // "begin" only flips the hold and resumes, so recording starts the instant the countdown ends.
    let begun = false
    let encoderUp = false
    rec.onstart = () => {
      encoderUp = true
      if (begun) comp.hold = false
      else if (rec.state === 'recording') rec.pause()
      void api.invoke('recorder:started')
    }
    rec.onerror = (e) => void api.invoke('recorder:error', `MediaRecorder error: ${String((e as unknown as { error?: Error }).error ?? e)}`)

    // If the captured window closes or the user ends sharing, stop gracefully.
    screenStream?.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (rec.state !== 'inactive') void api.invoke('controls:action', 'stop')
    })

    api.on('recorder:command', (cmd) => {
      if (cmd === 'begin') {
        begun = true
        if (rec.state === 'inactive') rec.start(1000)
        if (encoderUp) {
          comp.hold = false
          if (rec.state === 'paused') rec.resume()
        }
      }
      else if (cmd === 'pause' && rec.state === 'recording') rec.pause()
      else if (cmd === 'resume' && rec.state === 'paused') rec.resume()
      else if (cmd === 'stop' || cmd === 'cancel') {
        if (rec.state !== 'inactive') rec.stop()
        else {
          cleanup()
          void api.invoke('recorder:finished')
        }
      }
    })

    rec.start(1000)
    await api.invoke('recorder:ready', rec.mimeType || mimeType)
  } catch (e) {
    console.error('[recorder] start failed:', (e as Error)?.name, (e as Error)?.message)
    for (const s of sources) s.stop()
    for (const s of streams) s.getTracks().forEach((t) => t.stop())
    const err = e as Error
    const msg =
      err.name === 'NotAllowedError'
        ? 'Permission denied for screen, camera or microphone.'
        : err.name === 'NotFoundError' || err.name === 'OverconstrainedError'
          ? 'The selected camera or microphone was not found. Pick another device in Settings.'
          : err.name === 'NotReadableError'
            ? 'The camera or microphone is in use by another app. Close the other app or turn that device off in Rekoto.'
            : err.message === 'No video frames from capture source'
              ? 'No video frames from the display. Another app may be sharing the screen — stop that share and try again.'
              : err.message || String(e)
    await api.invoke('recorder:error', msg)
  }
}
