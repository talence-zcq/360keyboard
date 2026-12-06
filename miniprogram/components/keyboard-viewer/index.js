const { createRenderer } = require('./renderer')
const { palettes } = require('./mesh')

const DEFAULT_CAMERA = { yaw: 0.29, elevation: 0.68, zoom: 1 }

function point(touch) {
  return { x: touch.clientX ?? touch.pageX ?? touch.x, y: touch.clientY ?? touch.pageY ?? touch.y }
}

function measure(touches) {
  const first = point(touches[0])
  if (touches.length === 1) return { ...first, count: 1 }
  const second = point(touches[1])
  return { count: 2, span: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)) }
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

Component({
  data: {
    activePalette: 0,
    palettes,
    showSwitches: false,
    viewerError: false
  },

  lifetimes: {
    ready() {
      this.camera = { ...DEFAULT_CAMERA }
      this.resizeCanvas()
    },

    detached() {
      this.detached = true
      if (this.renderer) this.renderer.destroy()
      this.renderer = null
    }
  },

  pageLifetimes: {
    resize() {
      this.resizeCanvas()
    }
  },

  methods: {
    resizeCanvas() {
      this.createSelectorQuery().select('#keyboardCanvas').fields({ node: true, size: true })
        .exec(([result]) => {
          if (this.detached) return
          if (!result?.node || !result.width || !result.height) {
            this.setData({ viewerError: true })
            return
          }
          try {
            const canvas = result.node
            const pixelRatio = Math.min(2, wx.getWindowInfo().pixelRatio || 1)
            canvas.width = Math.round(result.width * pixelRatio)
            canvas.height = Math.round(result.height * pixelRatio)
            if (!this.renderer) {
              const gl = canvas.getContext('webgl', { antialias: true, alpha: false })
              if (!gl) throw new Error('WebGL unavailable')
              this.renderer = createRenderer(gl)
            }
            this.setData({ viewerError: false })
            this.updateAppearance()
          } catch (error) {
            console.warn('Keyboard viewer could not start', error)
            this.setData({ viewerError: true })
          }
        })
    },

    updateAppearance() {
      if (!this.renderer) return
      this.renderer.setAppearance(palettes[this.data.activePalette], this.data.showSwitches)
      this.renderer.draw(this.camera)
    },

    selectPalette(event) {
      this.setData({ activePalette: Number(event.currentTarget.dataset.index) }, () => this.updateAppearance())
    },

    selectPart(event) {
      this.setData({ showSwitches: event.currentTarget.dataset.part === 'switches' }, () => this.updateAppearance())
    },

    beginOrbit(event) {
      if (event.touches.length) this.gesture = measure(event.touches)
    },

    moveOrbit(event) {
      if (!this.renderer || !event.touches.length) return
      const next = measure(event.touches)
      const previous = this.gesture
      this.gesture = next
      if (!previous || next.count !== previous.count) return
      if (next.count === 2) {
        this.camera.zoom = clamp(this.camera.zoom * next.span / previous.span, 0.66, 1.85)
      } else {
        this.camera.yaw = (this.camera.yaw - (next.x - previous.x) * 0.013) % (2 * Math.PI)
        this.camera.elevation = clamp(this.camera.elevation + (next.y - previous.y) * 0.011, -1.45, 1.45)
      }
      this.renderer.draw(this.camera)
    },

    endOrbit(event) {
      this.gesture = event.touches.length ? measure(event.touches) : null
    },

    resetOrbit() {
      this.camera = { ...DEFAULT_CAMERA }
      this.renderer?.draw(this.camera)
    }
  }
})
