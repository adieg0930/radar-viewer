// WebGL2 drawing: radar data sampled per pixel in polar coordinates, plus map lines.
import { mercX, mercY, invX, RE43, R_EARTH } from './geo.js';
import { azimuthLookup } from '../products/field.js';
import { LUT_SIZE } from '../color/pal.js';

const QUAD_VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.0-1.0,0,1); }`;

const POSITION = `uniform float uBreaks[32];
uniform int uBreakCount, uBlocks;
// where a value falls along the colour lookup; tables with even steps look up their step
float position(float v){
  if (uBlocks == 0) return (v - uMin)/(uMax-uMin);
  v += abs(v)*1e-6;
  if (v < uBreaks[0]) return -1.0;
  int k = 0;
  while (k + 1 < uBlocks && uBreaks[k+1] <= v) k++;
  float f = k + 1 < uBreakCount ? (v - uBreaks[k])/(uBreaks[k+1] - uBreaks[k]) : 0.5;
  float edge = float(uBlocks)/${LUT_SIZE}.0;   // stay inside the step
  return (float(k) + clamp(f, edge, 1.0 - edge))/float(uBlocks);
}
`;

const RADAR_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uData, uAz, uLut;
uniform vec2 uOrigin, uSize, uOffset;
uniform float uScale, uLat, uFirst, uGate, uElev, uFactor, uShift, uMin, uMax;
uniform int uGates, uRays, uSmooth;
uniform vec4 uRf;
out vec4 color;
${POSITION}const float PI = 3.14159265358979;
float sample_(int g, int r){ return texelFetch(uData, ivec2(g, r), 0).r; }
void main(){
  vec2 px = gl_FragCoord.xy - uOrigin - uSize*0.5;
  vec2 d = uOffset + vec2(px.x, -px.y)/uScale;          // mercator offset from the radar
  float dLon = d.x*2.0*PI;
  float u = -d.y*2.0*PI, c = cos(uLat), s = sin(uLat);  // series inverse of mercator
  float dLat = u*c - u*u*0.5*s*c + u*u*u/6.0*c*(s*s-c*c);
  float lat = uLat + dLat;
  float sLat = sin(dLat*0.5), sLon = sin(dLon*0.5);
  float a = sLat*sLat + c*cos(lat)*sLon*sLon;
  float ground = 2.0*${R_EARTH.toFixed(1)}*asin(min(1.0, sqrt(a)));
  float az = atan(sin(dLon)*cos(lat), sin(dLat) + 2.0*s*cos(lat)*sLon*sLon);
  float deg = mod(degrees(az)+360.0, 360.0);
  float th = ground/${RE43.toFixed(1)};
  float range = ${RE43.toFixed(1)}*sin(th)/cos(uElev+th);
  float gf = (range-uFirst)/uGate;
  int g = int(floor(gf+0.5));
  if (g < 0 || g >= uGates) discard;
  int k = min(int(deg*10.0), 3599);
  int r = int(texelFetch(uAz, ivec2(k % 360, k / 360), 0).r);
  if (r < 0) discard;
  float v = sample_(g, r);
  if (v < -9000.0) discard;
  if (v < -8000.0) { color = uRf; return; }
  if (uSmooth == 1) {
    float azc = texelFetch(uAz, ivec2(360, r), 0).r;    // ray centre azimuths live past column 360
    float diff = mod(deg - azc + 540.0, 360.0) - 180.0;
    int r2 = (r + (diff >= 0.0 ? 1 : uRays-1)) % uRays;
    int g2 = clamp(g + (gf >= float(g) ? 1 : -1), 0, uGates-1);
    float fg = abs(gf - float(g));
    float fr = clamp(abs(diff)*float(uRays)/360.0, 0.0, 1.0);
    float sum = v*(1.0-fg)*(1.0-fr), w = (1.0-fg)*(1.0-fr), t;
    t = sample_(g2, r);  if (t > -8000.0) { sum += t*fg*(1.0-fr); w += fg*(1.0-fr); }
    t = sample_(g, r2);  if (t > -8000.0) { sum += t*(1.0-fg)*fr; w += (1.0-fg)*fr; }
    t = sample_(g2, r2); if (t > -8000.0) { sum += t*fg*fr; w += fg*fr; }
    if (w > 0.0) v = sum/w;
  }
  float x = position(v*uFactor + uShift);
  if (x < 0.0) discard;
  color = texelFetch(uLut, ivec2(min(int(x*${LUT_SIZE}.0), ${LUT_SIZE - 1}), 0), 0);
  if (color.a == 0.0) discard;
}`;

// A lat/lon grid (MRMS): whole numbers in a texture, with max-pooled mip levels so
// small peaks stay visible when zoomed far out.
const GRID_FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform usampler2D uData; uniform sampler2D uLut;
uniform vec2 uOrigin, uSize, uCell, uDeg;
uniform float uScale, uCy, uR, uE, uD, uFloor, uFactor, uShift, uMin, uMax;
uniform int uLod, uSmooth;
out vec4 color;
${POSITION}const float PI = 3.14159265358979;
float value(ivec2 c){
  ivec2 n = textureSize(uData, uLod);
  return (uR + float(texelFetch(uData, clamp(c >> uLod, ivec2(0), n-1), uLod).r)*uE)*uD;
}
void main(){
  vec2 px = gl_FragCoord.xy - uOrigin - uSize*0.5;
  float y = uCy - px.y/uScale;                       // mercator, 0 at the top
  float lat = degrees(atan(sinh(PI*(1.0-2.0*y))));
  // uCell: where the middle of the panel falls, in cells; uDeg: degrees of longitude and latitude per cell
  vec2 g = vec2(uCell.x + px.x*(360.0/uScale)/uDeg.x, (uCell.y - lat)/uDeg.y);
  ivec2 n0 = textureSize(uData, 0);
  if (g.x < -0.5 || g.y < -0.5 || g.x >= float(n0.x)-0.5 || g.y >= float(n0.y)-0.5) discard;
  ivec2 c = ivec2(floor(g + 0.5));
  float v = value(c);
  if (v <= uFloor) discard;
  if (uSmooth == 1 && uLod == 0) {
    ivec2 b = ivec2(floor(g)); vec2 f = g - vec2(b);
    float sum = 0.0, w = 0.0;
    for (int k = 0; k < 4; k++) {
      ivec2 o = ivec2(k & 1, k >> 1);
      float t = value(b + o), q = (o.x == 1 ? f.x : 1.0-f.x) * (o.y == 1 ? f.y : 1.0-f.y);
      if (t > uFloor) { sum += t*q; w += q; }
    }
    if (w > 0.0) v = sum/w;
  }
  float x = position(v*uFactor + uShift);
  if (x < 0.0) discard;
  color = texelFetch(uLut, ivec2(min(int(x*${LUT_SIZE}.0), ${LUT_SIZE - 1}), 0), 0);
  if (color.a == 0.0) discard;
}`;

const LINE_VS = `#version 300 es
in vec2 aPos; uniform vec2 uCenter, uSize, uNudge; uniform float uScale;
void main(){ vec2 p = (aPos-uCenter)*uScale + uNudge; gl_Position = vec4(p.x*2.0/uSize.x, -p.y*2.0/uSize.y, 0, 1); }`;
const LINE_FS = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 color; void main(){ color = uColor; }`;
// WebGL lines are always one pixel wide, so a line with a chosen thickness is drawn as one
// rectangle per segment, lengthened by half the width at each end to close the joins.
const WIDE_VS = `#version 300 es
in vec4 aSeg; uniform vec2 uCenter, uSize; uniform float uScale, uWidth;
void main(){
  vec2 a = (aSeg.xy-uCenter)*uScale, b = (aSeg.zw-uCenter)*uScale, d = b - a;
  float len = length(d), h = len > 0.0 ? uWidth*0.5 : 0.0;
  vec2 dir = len > 0.0 ? d/len : vec2(1.0, 0.0);
  vec2 end = (gl_VertexID & 2) == 0 ? a - dir*h : b + dir*h;
  vec2 p = end + vec2(-dir.y, dir.x) * ((gl_VertexID & 1) == 0 ? h : -h);
  gl_Position = vec4(p.x*2.0/uSize.x, -p.y*2.0/uSize.y, 0, 1);
}`;

// line vertices are stored relative to this point to keep float32 precision
const BASE_X = mercX(-97), BASE_Y = mercY(38);

export class GLMap {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('This viewer needs a browser with WebGL2');
    this.gl = gl;
    this.radar = this.program(QUAD_VS, RADAR_FS);
    this.line = this.program(LINE_VS, LINE_FS);
    this.wide = this.program(WIDE_VS, LINE_FS);
    this.grid = this.program(QUAD_VS, GRID_FS);
    this.layers = {};
    this.textures = new Map(); // field -> textures
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(p, i).name;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  /** lines: array of polylines [[lon,lat],...] */
  addLayer(name, lines, color, thick = false) {
    const gl = this.gl;
    let n = 0;
    for (const l of lines) n += (l.length - 1) * 4;
    const v = new Float32Array(n);
    let k = 0;
    for (const l of lines) {
      for (let i = 1; i < l.length; i++) {
        v[k++] = mercX(l[i - 1][0]) - BASE_X; v[k++] = mercY(l[i - 1][1]) - BASE_Y;
        v[k++] = mercX(l[i][0]) - BASE_X; v[k++] = mercY(l[i][1]) - BASE_Y;
      }
    }
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // the same buffer read a segment at a time, for drawing at a chosen width
    const segments = gl.createVertexArray(), at = gl.getAttribLocation(this.wide.p, 'aSeg');
    gl.bindVertexArray(segments);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(at, 1);
    gl.bindVertexArray(null);
    // width (device pixels) stays 0 for layers drawn as plain lines
    this.layers[name] = { vao, segments, buf, count: n / 2, color, thick, width: 0, visible: true };
  }

  removeLayer(name) {
    const gl = this.gl, layer = this.layers[name];
    if (!layer) return;
    gl.deleteVertexArray(layer.vao);
    gl.deleteVertexArray(layer.segments);
    gl.deleteBuffer(layer.buf);
    delete this.layers[name];
  }

  /** Free the textures of a field that will not be drawn again. */
  forget(field) {
    const t = this.textures.get(field);
    if (!t) return;
    this.gl.deleteTexture(t.data);
    if (t.az) this.gl.deleteTexture(t.az);
    this.textures.delete(field);
  }

  texture(unit, internal, width, height, format, type, data) {
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    return t;
  }

  fieldTextures(field) {
    let t = this.textures.get(field);
    if (t) return t;
    const gl = this.gl;
    const data = this.texture(0, gl.R32F, field.ngates, field.nrays, gl.RED, gl.FLOAT, field.data);
    // columns 0..359: azimuth lookup (10 rows of 360); column 360: ray centre azimuths
    const lut = azimuthLookup(field), rows = Math.max(10, field.nrays);
    const az = new Float32Array(361 * rows).fill(-1);
    for (let k = 0; k < 3600; k++) az[Math.floor(k / 360) * 361 + (k % 360)] = lut[k];
    for (let r = 0; r < field.nrays; r++) az[r * 361 + 360] = field.az[r];
    t = { data, az: this.texture(1, gl.R32F, 361, rows, gl.RED, gl.FLOAT, az) };
    this.textures.set(field, t);
    while (this.textures.size > 48) {
      const [old, v] = this.textures.entries().next().value;
      gl.deleteTexture(v.data); gl.deleteTexture(v.az);
      this.textures.delete(old);
    }
    return t;
  }

  /** The texture of a lat/lon grid. Grids are large, so only a few stay on the card. */
  gridTexture(field) {
    let t = this.textures.get(field);
    if (t) { this.textures.delete(field); this.textures.set(field, t); return t; }
    const gl = this.gl, wide = field.levels[0].data.BYTES_PER_ELEMENT === 4;
    const data = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, data);
    field.levels.forEach((l, i) => gl.texImage2D(gl.TEXTURE_2D, i, wide ? gl.R32UI : gl.R16UI, l.nx, l.ny, 0,
      gl.RED_INTEGER, wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, l.data));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, field.levels.length - 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    t = { data, grid: true };
    this.textures.set(field, t);
    const grids = [...this.textures].filter(([, x]) => x.grid);
    for (const [old] of grids.slice(0, -6)) this.forget(old);
    return t;
  }

  /** The part of a colour table the shader needs to place a value. */
  scaleUniforms(u, colors) {
    const gl = this.gl;
    gl.uniform1f(u.uMin, colors.min);
    gl.uniform1f(u.uMax, colors.max);
    gl.uniform1i(u.uBlocks, colors.blocks ?? 0);
    gl.uniform1i(u.uBreakCount, colors.breaks?.length ?? 0);
    if (colors.breaks) gl.uniform1fv(u['uBreaks[0]'], colors.breaks);
  }

  colorTexture(entry) {
    if (!entry.tex) entry.tex = this.texture(2, this.gl.RGBA8, LUT_SIZE, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, entry.lut);
    return entry.tex;
  }

  clear() {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  drawGrid(rect, y, view, field, colors, smooth) {
    const gl = this.gl, { p, u } = this.grid;
    const t = this.gridTexture(field), ct = this.colorTexture(colors);
    gl.useProgram(p);
    gl.bindVertexArray(null);
    [t.data, ct].forEach((tex, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); });
    gl.uniform1i(u.uData, 0); gl.uniform1i(u.uLut, 1);
    gl.uniform2f(u.uOrigin, rect.x, y);
    gl.uniform2f(u.uSize, rect.w, rect.h);
    const across = ((invX(view.cx) - field.lon0 + 540) % 360) - 180;
    gl.uniform2f(u.uCell, across / field.dx, field.lat0);
    gl.uniform2f(u.uDeg, field.dx, field.dy);
    gl.uniform1f(u.uScale, view.scale);
    gl.uniform1f(u.uCy, view.cy);
    // how many cells one screen pixel spans picks the mip level
    const cells = 360 / view.scale / field.dx;
    gl.uniform1i(u.uLod, Math.max(0, Math.min(field.levels.length - 1, Math.floor(Math.log2(Math.max(1, cells))))));
    gl.uniform1i(u.uSmooth, smooth && !['MFLAG', 'MID'].includes(colors.kind) ? 1 : 0);
    gl.uniform1f(u.uR, field.r);
    gl.uniform1f(u.uE, field.e);
    gl.uniform1f(u.uD, field.d);
    gl.uniform1f(u.uFloor, field.floor);
    gl.uniform1f(u.uFactor, colors.factor);
    gl.uniform1f(u.uShift, colors.offset);
    this.scaleUniforms(u, colors);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** rect: {x,y,w,h} in device pixels from the top left. view: {cx,cy,scale(device px per world)} */
  drawPanel(rect, view, field, colors, smooth) {
    const gl = this.gl;
    const y = gl.canvas.height - rect.y - rect.h;
    gl.enable(gl.SCISSOR_TEST);
    gl.viewport(rect.x, y, rect.w, rect.h);
    gl.scissor(rect.x, y, rect.w, rect.h);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (field?.grid && colors) this.drawGrid(rect, y, view, field, colors, smooth);
    else if (field && colors) {
      const t = this.fieldTextures(field);
      const { p, u } = this.radar;
      gl.useProgram(p);
      gl.bindVertexArray(null);
      const ct = this.colorTexture(colors);
      [t.data, t.az, ct].forEach((tex, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); });
      gl.uniform1i(u.uData, 0); gl.uniform1i(u.uAz, 1); gl.uniform1i(u.uLut, 2);
      gl.uniform2f(u.uOrigin, rect.x, y);
      gl.uniform2f(u.uSize, rect.w, rect.h);
      // computed in doubles here so the shader only ever sees small offsets
      gl.uniform2f(u.uOffset, view.cx - mercX(field.lon), view.cy - mercY(field.lat));
      gl.uniform1f(u.uScale, view.scale);
      gl.uniform1f(u.uLat, (field.lat * Math.PI) / 180);
      gl.uniform1f(u.uFirst, field.firstGate);
      gl.uniform1f(u.uGate, field.gateSize);
      gl.uniform1f(u.uElev, (field.elev * Math.PI) / 180);
      gl.uniform1f(u.uFactor, colors.factor);
      gl.uniform1f(u.uShift, colors.offset);
      this.scaleUniforms(u, colors);
      gl.uniform1i(u.uGates, field.ngates);
      gl.uniform1i(u.uRays, field.nrays);
      gl.uniform1i(u.uSmooth, smooth && colors.kind !== 'HC' ? 1 : 0);
      gl.uniform4fv(u.uRf, colors.rf.map((c) => c / 255));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (const { p, u } of [this.line, this.wide]) {
      gl.useProgram(p);
      gl.uniform2f(u.uCenter, view.cx - BASE_X, view.cy - BASE_Y);
      gl.uniform2f(u.uSize, rect.w, rect.h);
      gl.uniform1f(u.uScale, view.scale);
    }
    for (const layer of Object.values(this.layers)) {
      if (!layer.visible) continue;
      const { p, u } = layer.width ? this.wide : this.line;
      gl.useProgram(p);
      gl.uniform4fv(u.uColor, layer.color);
      if (layer.width) {
        gl.bindVertexArray(layer.segments);
        gl.uniform1f(u.uWidth, layer.width);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layer.count / 2);
        continue;
      }
      gl.bindVertexArray(layer.vao);
      for (const [dx, dy] of layer.thick ? [[0, 0], [1, 0], [0, 1]] : [[0, 0]]) {
        gl.uniform2f(u.uNudge, dx, dy);
        gl.drawArrays(gl.LINES, 0, layer.count);
      }
    }
    gl.bindVertexArray(null);
  }
}
