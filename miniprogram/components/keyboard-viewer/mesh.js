const layouts = [
  ['ESC', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', ['⌫', 2], 'DEL'],
  [['TAB', 1.5], ...'QWERTYUIOP', '[', ']', ['\\', 1.5], 'PGU'],
  [['CAPS', 1.75], ...'ASDFGHJKL', ';', "'", ['ENT', 2.25], 'PGD'],
  [['SHIFT', 2.25], ...'ZXCVBNM', ',', '.', '/', ['SHIFT', 1.75], '↑', 'END'],
  [['CTRL', 1.25], ['WIN', 1.25], ['ALT', 1.25], [' ', 6.25], 'ALT', 'FN', 'CTRL', '←', '↓', '→']
]

// Each character is a 3×5 grid encoded one row at a time.
const glyphs = {
  A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644',
  G: '34553', H: '55755', I: '72227', J: '11152', K: '55655', L: '44447',
  M: '57555', N: '57555', O: '25552', P: '65644', Q: '75571', R: '65655',
  S: '34616', T: '72222', U: '55557', V: '55552', W: '55575', X: '55255',
  Y: '55222', Z: '71247', 0: '25752', 1: '26227', 2: '61247', 3: '71216',
  4: '55711', 5: '74616', 6: '34653', 7: '71122', 8: '35356', 9: '35316',
  '-': '00700', '=': '07070', '[': '64446', ']': '31113', '\\': '44211',
  ';': '02024', "'": '22000', ',': '00024', '.': '00002', '/': '11244',
  '⌫': '02572', '↑': '27522', '←': '24742', '↓': '22572', '→': '21712',
  ' ': '00000'
}

const palettes = [
  { name: '雾蓝', case: '#3f545f', primary: '#e7e6de', mods: '#9fadb3', accent: '#df946e', ink: '#273b45' },
  { name: '岩灰', case: '#30323d', primary: '#a3a6af', mods: '#666b7a', accent: '#c0bbef', ink: '#252a35' },
  { name: '苔绿', case: '#384c3f', primary: '#e0ddc7', mods: '#a6b195', accent: '#deb778', ink: '#34473a' }
]

const accentKeys = new Set(['ESC', 'ENT', '←', '↑', '↓', '→'])

function rgb(hex) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
}

function rim(width, depth, bevel, y, x, z) {
  const left = x - width / 2
  const right = x + width / 2
  const back = z - depth / 2
  const front = z + depth / 2
  return [
    [left + bevel, y, back], [right - bevel, y, back],
    [right, y, back + bevel], [right, y, front - bevel],
    [right - bevel, y, front], [left + bevel, y, front],
    [left, y, front - bevel], [left, y, back + bevel]
  ]
}

function triangle(vertices, a, b, c, color) {
  const u = b.map((coordinate, axis) => coordinate - a[axis])
  const v = c.map((coordinate, axis) => coordinate - a[axis])
  const normal = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0]
  ]
  const length = Math.hypot(...normal)
  if (length === 0) return
  for (const point of [a, b, c]) {
    vertices.push(...point, ...normal.map((component) => component / length), ...color)
  }
}

function body(vertices, x, z, levels, hex) {
  const color = rgb(hex)
  const rings = levels.map(([width, depth, bevel, y]) => rim(width, depth, bevel, y, x, z))
  const bottom = rings[0]
  const top = rings[rings.length - 1]
  for (let i = 1; i < bottom.length - 1; i += 1) {
    triangle(vertices, bottom[0], bottom[i], bottom[i + 1], color)
    triangle(vertices, top[0], top[i + 1], top[i], color)
  }
  for (let ring = 1; ring < rings.length; ring += 1) {
    const lower = rings[ring - 1]
    const upper = rings[ring]
    for (let i = 0; i < lower.length; i += 1) {
      const next = (i + 1) % lower.length
      triangle(vertices, lower[i], upper[i], upper[next], color)
      triangle(vertices, lower[i], upper[next], lower[next], color)
    }
  }
}

function box(vertices, x, z, width, depth, bottom, top, hex) {
  const bevel = Math.min(width, depth, 0.5) * 0.15
  body(vertices, x, z, [[width, depth, bevel, bottom], [width, depth, bevel, top]], hex)
}

function legend(vertices, label, x, y, z, hex) {
  const color = rgb(hex)
  const pixel = 0.031
  const dot = pixel * 0.92
  Array.from(label).forEach((character, index) => {
    const pattern = glyphs[character]
    if (!pattern) return
    for (let row = 0; row < 5; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        if (!(Number(pattern[row]) & (4 >> column))) continue
        const left = x + (index * 4 + column) * pixel
        const back = z + row * pixel
        const a = [left, y, back]
        const b = [left, y, back + dot]
        const c = [left + dot, y, back + dot]
        const d = [left + dot, y, back]
        triangle(vertices, a, b, c, color)
        triangle(vertices, a, c, d, color)
      }
    }
  })
}

function keyboardMesh(palette, showSwitches) {
  const vertices = []
  body(vertices, 0, 0, [
    [16.48, 5.48, 0.24, -0.35],
    [16.85, 5.85, 0.40, -0.18],
    [16.85, 5.85, 0.40, 0.32],
    [16.59, 5.59, 0.27, 0.49]
  ], palette.case)
  box(vertices, 0, 0, 16.05, 5.07, 0.48, 0.51, '#25272a')

  // Rubber feet and a rear port make the underside and rear views readable.
  for (const x of [-6.35, 6.35]) {
    for (const z of [-1.86, 1.86]) {
      box(vertices, x, z, 2.2, 0.36, -0.46, -0.34, '#1d2224')
    }
  }
  box(vertices, -5.9, -2.92, 0.63, 0.035, 0.01, 0.22, '#1a1e22')
  box(vertices, -5.9, -2.94, 0.39, 0.022, 0.09, 0.13, '#8b9296')

  layouts.forEach((row, rowIndex) => {
    let cursor = -8
    const z = rowIndex - 2
    row.forEach((entry) => {
      const [label, width] = Array.isArray(entry) ? entry : [entry, 1]
      const x = cursor + width / 2
      cursor += width
      if (showSwitches) {
        box(vertices, x, z, 0.71, 0.71, 0.51, 0.61, '#3d4248')
        box(vertices, x, z, 0.60, 0.60, 0.61, 0.78, '#c9c5b9')
        box(vertices, x, z, 0.12, 0.34, 0.78, 0.92, palette.accent)
        box(vertices, x, z, 0.34, 0.12, 0.78, 0.915, palette.accent)
        if (width >= 2) {
          for (const side of [-1, 1]) {
            box(vertices, x + side * (width / 2 - 0.37), z, 0.27, 0.5, 0.51, 0.72, '#565a60')
          }
        }
        return
      }

      const color = accentKeys.has(label) ? palette.accent : label.length > 1 ? palette.mods : palette.primary
      body(vertices, x, z, [
        [width - 0.09, 0.91, 0.11, 0.57],
        [width - 0.10, 0.90, 0.10, 0.65],
        [width - 0.30, 0.70, 0.085, 0.96],
        [width - 0.39, 0.61, 0.070, 1.01]
      ], color)
      legend(vertices, label, x - width / 2 + 0.28, 1.012, z - 0.22, palette.ink)
    })
  })
  return new Float32Array(vertices)
}

module.exports = { keyboardMesh, palettes }
