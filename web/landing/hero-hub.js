/**
 * Full-viewport hero: crossfading backdrop, listening wave hub, spoke labels.
 */

import { createWave, createFollower, sampleWave, DEFAULT_SEED } from "./field.js"
import { HERO_FRAMES } from "./wave-mask.js"

const CROSSFADE_MS = 10_000
const PAPER = "#f4f3f0"
const INK_SOFT = "rgba(26, 25, 23, 0.88)"

/**
 * @param {HTMLElement} root
 */
export function mountHeroBackdrop(root) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  root.innerHTML = ""

  /** @type {HTMLDivElement[]} */
  const layers = HERO_FRAMES.map((frame, i) => {
    const layer = document.createElement("div")
    layer.className = "hero-backdrop__layer"
    if (i === 0) layer.classList.add("is-active")
    root.appendChild(layer)
    return layer
  })

  let frameIndex = 0
  let timer = 0

  const activate = (next) => {
    layers[frameIndex]?.classList.remove("is-active")
    frameIndex = next
    layers[frameIndex]?.classList.add("is-active")
  }

  HERO_FRAMES.forEach((frame, i) => {
    const probe = new Image()
    probe.decoding = "async"
    probe.src = frame.src
    probe.addEventListener("load", () => {
      const layer = layers[i]
      if (layer) {
        layer.classList.add("has-image")
        layer.style.backgroundImage = `url("${frame.src}")`
      }
    })
    probe.addEventListener("error", () => {
      layers[i]?.classList.add("is-fallback")
    })
  })

  if (!reduced) {
    timer = window.setInterval(() => {
      const next = (frameIndex + 1) % layers.length
      activate(next)
    }, CROSSFADE_MS)
  }

  return () => {
    if (timer) window.clearInterval(timer)
  }
}

/**
 * @param {HTMLCanvasElement} canvas
 */
export function mountListeningWave(canvas) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const ctx = canvas.getContext("2d", { alpha: true })
  if (!ctx) return () => {}

  const wave = createWave(DEFAULT_SEED ^ 0x4a7e)
  const follower = createFollower(wave)
  const barCount = 28
  let width = 0
  let height = 0
  let dpr = 1
  let raf = 0
  let running = false

  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    width = Math.max(1, Math.floor(rect.width))
    height = Math.max(1, Math.floor(rect.height))
    dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    draw(reduced ? 0 : performance.now() / 1000)
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  resize()

  function subsampleAmps(t) {
    const { amps } = sampleWave(wave, t, null, follower)
    const n = amps.length
    const out = new Array(barCount)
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

  function draw(t) {
    if (!width || !height) return
    ctx.clearRect(0, 0, width, height)
    const amps = subsampleAmps(t)
    const gap = 3
    const barW = (width - gap * (barCount - 1)) / barCount
    const cy = height / 2
    const maxHalf = height * 0.38
    const breathe = reduced ? 0 : 0.06 * Math.sin(t * 1.4)

    for (let i = 0; i < barCount; i++) {
      const x = i * (barW + gap)
      const centerPull = 1 - Math.abs(i / (barCount - 1) - 0.5) * 0.35
      const amp = Math.min(1, (amps[i] ?? 0) * centerPull + breathe)
      const half = Math.max(3, amp * maxHalf)
      const y0 = cy - half
      const barH = half * 2
      const alpha = 0.35 + amp * 0.55
      ctx.fillStyle = `rgba(26, 25, 23, ${alpha.toFixed(3)})`
      roundRect(ctx, x, y0, barW, barH, Math.min(barW / 2, 3))
      ctx.fill()
    }
  }

  function loop(now) {
    if (!running) return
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
export function mountHeroHub(root) {
  const waveCanvas = root.querySelector("[data-hero-wave]")
  const cleanups = []

  if (waveCanvas instanceof HTMLCanvasElement) {
    cleanups.push(mountListeningWave(waveCanvas))
  }

  const svg = root.querySelector(".hero-hub__spokes")
  if (svg instanceof SVGSVGElement) {
    layoutSpokes(root, svg)
    const ro = new ResizeObserver(() => layoutSpokes(root, svg))
    ro.observe(root)
    cleanups.push(() => ro.disconnect())
  }

  return () => cleanups.forEach((fn) => fn())
}

/**
 * @param {HTMLElement} root
 * @param {SVGSVGElement} svg
 */
function layoutSpokes(root, svg) {
  const hub = root.querySelector(".hero-hub__card")
  const pills = [...root.querySelectorAll(".hero-hub__pill")]
  if (!(hub instanceof HTMLElement) || pills.length === 0) return

  const hubRect = hub.getBoundingClientRect()
  const rootRect = root.getBoundingClientRect()
  const hubCx = hubRect.left + hubRect.width / 2 - rootRect.left
  const hubCy = hubRect.top + hubRect.height / 2 - rootRect.top
  const hubW = hubRect.width
  const hubH = hubRect.height

  const narrow = rootRect.width < 720
  svg.setAttribute("viewBox", `0 0 ${Math.max(1, rootRect.width)} ${Math.max(1, rootRect.height)}`)
  svg.setAttribute("width", String(rootRect.width))
  svg.setAttribute("height", String(rootRect.height))

  if (narrow) {
    svg.innerHTML = ""
    svg.setAttribute("aria-hidden", "true")
    return
  }

  const paths = pills
    .map((pill) => {
      if (!(pill instanceof HTMLElement)) return ""
      const pr = pill.getBoundingClientRect()
      const side = pill.dataset.side
      const px = side === "left" ? pr.right - rootRect.left : pr.left - rootRect.left
      const py = pr.top + pr.height / 2 - rootRect.top
      const startX = side === "left" ? hubCx - hubW * 0.42 : hubCx + hubW * 0.42
      const startY = hubCy + (py - hubCy) * 0.12
      const midX = (startX + px) / 2
      const d = `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${py}, ${px} ${py}`
      return `<path class="hero-hub__pipe" d="${d}" />`
    })
    .join("")

  svg.innerHTML = paths
}

export { HERO_FRAMES, INK_SOFT, PAPER }