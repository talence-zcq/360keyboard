const { keyboardMesh } = require('./mesh')

const VERTEX_SHADER = `
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec3 color;
  uniform mat4 view;
  uniform mat4 projection;
  varying vec3 material;

  void main() {
    vec3 light = normalize(vec3(-0.45, 0.95, 0.63));
    float diffuse = max(dot(normal, light), 0.0);
    float reflected = max(dot(normal, vec3(0.0, 0.0, -1.0)), 0.0);
    float brightness = 0.58 + 0.48 * diffuse + 0.09 * reflected;
    material = color * brightness;
    gl_Position = projection * view * vec4(position, 1.0);
  }
`

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec3 material;
  void main() {
    gl_FragColor = vec4(material, 1.0);
  }
`

function compile(gl, kind, source) {
  const shader = gl.createShader(kind)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  const message = gl.getShaderInfoLog(shader)
  gl.deleteShader(shader)
  throw new Error(message || 'Shader compilation failed')
}

function link(gl) {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
  let fragment
  let program
  try {
    fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    program = gl.createProgram()
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'Program linking failed')
    }
    return program
  } catch (error) {
    if (program) gl.deleteProgram(program)
    throw error
  } finally {
    gl.deleteShader(vertex)
    if (fragment) gl.deleteShader(fragment)
  }
}

function perspective(aspect) {
  const f = 1 / Math.tan(Math.PI / 12)
  const near = 0.2
  const far = 100
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0
  ])
}

function orbitView(yaw, elevation, distance) {
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  const se = Math.sin(elevation)
  const ce = Math.cos(elevation)
  return new Float32Array([
    cy, -sy * se, sy * ce, 0,
    0, ce, se, 0,
    -sy, -cy * se, cy * ce, 0,
    0, -0.2 * ce, -distance - 0.2 * se, 1
  ])
}

function createRenderer(gl) {
  const program = link(gl)
  const buffer = gl.createBuffer()
  const projection = gl.getUniformLocation(program, 'projection')
  const view = gl.getUniformLocation(program, 'view')
  const offsets = { position: 0, normal: 12, color: 24 }
  let count = 0

  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  Object.keys(offsets).forEach((name) => {
    const location = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 36, offsets[name])
  })
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0.075, 0.102, 0.114, 1)

  return {
    setAppearance(palette, showSwitches) {
      const vertices = keyboardMesh(palette, showSwitches)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
      count = vertices.length / 9
    },

    draw({ yaw, elevation, zoom }) {
      const width = gl.drawingBufferWidth
      const height = gl.drawingBufferHeight
      if (width < 1 || height < 1) return
      const aspect = width / height
      const distance = Math.max(18, 38 / aspect) / zoom
      gl.viewport(0, 0, width, height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniformMatrix4fv(projection, false, perspective(aspect))
      gl.uniformMatrix4fv(view, false, orbitView(yaw, elevation, distance))
      gl.drawArrays(gl.TRIANGLES, 0, count)
    },

    destroy() {
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }
}

module.exports = { createRenderer }
