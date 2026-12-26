/**
 * Light-theme hero floor: DAW-style spectrum with brand overlay on paper.
 */

import { createWave, createFollower, sampleWave, DEFAULT_SEED } from "./field.js"

const PAPER = "#f4f3f0"
const INK_SOFT = "rgba(26, 25, 23, 0.88)"

/**
 * @param {number} widthPx
 */
function barCountForWidth(widthPx) {
  return Math.max(56, Math.min(112, Math.round(widthPx / 7)))
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLCanvasElement | null} particleCanvas
 */
export function mountHeroSpectrum(canvas, particleCanvas = null) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const ctx = canvas.getContext("2d", { alpha: true })
  const pctx = particleCanvas?.getContext("2d", { alpha: true }) ?? null
  if (!ctx) return () => {}

  const wave = createWave(DEFAULT_SEED ^ 0x6d2b)
  const follower = createFollower(wave)
  let width = 0
  let height = 0
  let dpr = 1
  let barCount = 72
  let raf = 0
  let running = false

  /** @type {{ x: number, y: number, vy: number, life: number, size: number }[]} */
  let particles = []

  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    width = Math.max(1, Math.floor(rect.width))
    height = Math.max(1, Math.floor(rect.height))
    dpr = Math.min(2, window.devicePixelRatio || 1)
    barCount = barCountForWidth(width)

    for (const c of [canvas, particleCanvas]) {
      if (!c) continue
      c.width = Math.floor(width * dpr)
      c.height = Math.floor(height * dpr)
      c.style.width = `${width}px`
      c.style.height = `${height}px`
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    pctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
    draw(reduced ? 0 : performance.now() / 1000)
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  resize()

  function subsampleAmps(t) {
    const { amps } = sampleWave(wave, t, null, follower)
    const n = amps.length
    const out = new Float32Array(barCount)
    for (let i = 0; i < barCount; i++) {
      const u = i / (barCount - 1)
      const idx = u * (n - 1)
      const i0 = Math.floor(idx)
      const i1 = Math.min(n - 1, i0 + 1)
      const f = idx - i0
      out[i] = amps[i0] * (1 - f) + amps[i1] * f
    }
    return out
  }

  function spawnPeakParticles(amps, gap, barW, baseline, maxH) {
    if (!pctx || reduced) return
    for (let i = 0; i < barCount; i++) {
      const amp = amps[i] ?? 0
      if (amp < 0.72 || Math.random() > 0.08) continue
      const x = i * (barW + gap) + barW / 2
      const barH = Math.max(4, amp * maxH)
      const y = baseline - barH
      particles.push({
        x: x + (Math.random() - 0.5) * barW * 0.6,
        y: y + (Math.random() - 0.5) * 6,
        vy: -0.35 - Math.random() * 0.9,
        life: 0.55 + Math.random() * 0.45,
        size: 1 + amp * 1.8,
      })
    }
    if (particles.length > 140) particles = particles.slice(-140)
  }

  function drawParticles(dt) {
    if (!pctx) return
    pctx.clearRect(0, 0, width, height)
    const next = []
    for (const p of particles) {
      p.life -= dt * 0.95
      if (p.life <= 0) continue
      p.y += p.vy
      const a = Math.min(1, p.life) * 0.55
      pctx.fillStyle = `rgba(26, 25, 23, ${a.toFixed(3)})`
      pctx.beginPath()
      pctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      pctx.fill()
      next.push(p)
    }
    particles = next
  }

  /**
   * @param {number} t
   */
  function draw(t) {
    if (!width || !height) return
    ctx.clearRect(0, 0, width, height)
    const amps = subsampleAmps(t)
    const gap = width < 420 ? 2 : 3
    const barW = (width - gap * (barCount - 1)) / barCount
    const baseline = height - 1
    const maxH = height * 0.92
    const breathe = reduced ? 0 : 0.04 * Math.sin(t * 1.1)

    for (let i = 0; i < barCount; i++) {
      const x = i * (barW + gap)
      const edgeFade = 0.55 + 0.45 * Math.sin((i / (barCount - 1)) * Math.PI)
      const amp = Math.min(1, (amps[i] ?? 0) * edgeFade + breathe)
      const barH = Math.max(3, amp * maxH)
      const y0 = baseline - barH
      const alpha = 0.18 + amp * 0.52
      const grad = ctx.createLinearGradient(x, y0, x, baseline)
      grad.addColorStop(0, `rgba(26, 25, 23, ${(alpha * 0.35).toFixed(3)})`)
      grad.addColorStop(0.4, `rgba(26, 25, 23, ${alpha.toFixed(3)})`)
      grad.addColorStop(1, `rgba(92, 88, 82, ${(alpha * 0.45).toFixed(3)})`)
      ctx.fillStyle = grad
      roundRect(ctx, x, y0, barW, barH, Math.min(barW / 2, 4))
      ctx.fill()
      if (amp > 0.55) {
        ctx.fillStyle = `rgba(244, 243, 240, ${(0.25 + amp * 0.35).toFixed(3)})`
        roundRect(ctx, x + 1, y0, Math.max(1, barW - 2), Math.min(barH * 0.35, 8), 2)
        ctx.fill()
      }
    }

    spawnPeakParticles(amps, gap, barW, baseline, maxH)
    drawParticles(reduced ? 0 : 1 / 60)
  }

  let last = performance.now()
  function loop(now) {
    if (!running) return
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    draw(now / 1000)
    raf = requestAnimationFrame(loop)
  }

  if (!reduced) {
    running = true
    raf = requestAnimationFrame(loop)
  }

  return () => {
    running = false
    cancelAnimationFrame(raf)
    ro.disconnect()
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 */
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/**
 * @param {HTMLElement} root
 */
export function mountHeroStage(root) {
  const barCanvas = root.querySelector("[data-hero-spectrum]")
  const particleCanvas = root.querySelector("[data-hero-particles]")
  const cleanups = []

  if (barCanvas instanceof HTMLCanvasElement) {
    const particleEl = particleCanvas instanceof HTMLCanvasElement ? particleCanvas : null
    cleanups.push(mountHeroSpectrum(barCanvas, particleEl))
  }

  return () => cleanups.forEach((fn) => fn())
}

/** @deprecated Use mountHeroStage */
export function mountHeroHub(root) {
  return mountHeroStage(root)
}

export { INK_SOFT, PAPER }