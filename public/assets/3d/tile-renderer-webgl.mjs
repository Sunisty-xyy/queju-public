const FACE_ATLAS_URL = './assets/3d/tiles/face-atlas.png?v=20261124-3d';
const FACE_ATLAS_INDEX_URL = './assets/3d/tiles/face-atlas.json?v=20261124-3d';
const TILE_MODEL_URL = './assets/3d/tiles/mahjong-tile.glb?v=20261124-3d';
const INSTANCE_STRIDE = 12;
const INSTANCE_BYTES = INSTANCE_STRIDE * Float32Array.BYTES_PER_ELEMENT;

const VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec2 a_center;
layout(location = 2) in vec2 a_size;
layout(location = 3) in vec3 a_motion;
layout(location = 4) in vec4 a_uv_rect;
layout(location = 5) in float a_flags;
layout(location = 6) in vec3 a_normal;

uniform vec2 u_resolution;

out vec3 v_local;
out vec3 v_normal;
out vec4 v_uv_rect;
out float v_flags;
out float v_side;
out float v_standing;

void main() {
  float angle = a_motion.x;
  float depth = a_motion.y;
  float side = a_motion.z;
  float standing = mod(floor(a_flags / 8.0), 2.0);
  vec3 local = vec3(a_position.xy, a_position.z * side);
  vec3 localNormal = vec3(a_normal.xy, a_normal.z * side);

  // Flat pieces live on the tabletop x/y plane. Standing hands use x as the seat tangent, z as tabletop thickness, and y as vertical height.
  vec3 world = standing > 0.5
    ? vec3(local.x * a_size.x, local.z * depth, local.y * a_size.y)
    : vec3(local.x * a_size.x, local.y * a_size.y, local.z * depth);
  vec2 tabletop = vec2(
    world.x * cos(angle) - world.y * sin(angle),
    world.x * sin(angle) + world.y * cos(angle)
  );
  tabletop += world.z * vec2(0.42, -0.25);
  vec2 screen = a_center + tabletop;
  vec2 clip = vec2(
    screen.x / u_resolution.x * 2.0 - 1.0,
    1.0 - screen.y / u_resolution.y * 2.0
  );
  float layer = standing > 0.5 ? world.y : world.z;
  gl_Position = vec4(clip, clamp(layer * 0.08, -0.08, 0.08), 1.0);
  v_local = local;
  v_normal = normalize(standing > 0.5
    ? vec3(
        localNormal.x * cos(angle) - localNormal.y * sin(angle),
        localNormal.x * sin(angle) + localNormal.y * cos(angle),
        localNormal.z
      )
    : vec3(
        localNormal.x * cos(angle) - localNormal.y * sin(angle),
        localNormal.x * sin(angle) + localNormal.y * cos(angle),
        localNormal.z
      ));
  v_uv_rect = a_uv_rect;
  v_flags = a_flags;
  v_side = side;
  v_standing = standing;
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_face_atlas;
uniform sampler2D u_back_texture;

in vec3 v_local;
in vec3 v_normal;
in vec4 v_uv_rect;
in float v_flags;
in float v_side;
out vec4 out_color;

float flag_bit(float mask) {
  return mod(floor(v_flags / mask), 2.0);
}

void main() {
  vec3 normal = normalize(v_normal);
  float faceAmount = abs(normal.z);
  vec2 planarUv = clamp(v_local.xy + 0.5, 0.0, 1.0);
  vec3 color;

  if (faceAmount > 0.34) {
    if (v_side > 0.0) {
      vec2 atlasUv = vec2(
        mix(v_uv_rect.x, v_uv_rect.z, planarUv.x),
        mix(v_uv_rect.y, v_uv_rect.w, planarUv.y)
      );
      color = texture(u_face_atlas, atlasUv).rgb;
    } else {
      vec2 backUv = vec2(1.0 - planarUv.x, planarUv.y);
      color = texture(u_back_texture, backUv).rgb;
    }
  } else {
    float sideLight = clamp(normal.y * 0.22 + normal.x * 0.2 + 0.76, 0.62, 1.04);
    color = vec3(0.97, 0.935, 0.85) * sideLight;
  }

  float edge = smoothstep(0.405, 0.5, max(abs(v_local.x), abs(v_local.y)));
  vec3 glow = vec3(0.0);
  float glowAmount = 0.0;
  if (flag_bit(1.0) > 0.5) {
    glow = vec3(0.28, 1.0, 0.58);
    glowAmount = 0.62;
  } else if (flag_bit(2.0) > 0.5) {
    glow = vec3(1.0, 0.78, 0.25);
    glowAmount = 0.54;
  } else if (flag_bit(4.0) > 0.5) {
    glow = vec3(0.34, 0.82, 1.0);
    glowAmount = 0.45;
  }
  color = mix(color, glow, edge * glowAmount);
  out_color = vec4(color, 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`3D tile shader failed: ${message}`);
  }
  return shader;
}

function createProgram(gl) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`3D tile program failed: ${message}`);
  }
  return program;
}

function readGlbJson(data) {
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('3D tile model is not a GLB file');
  let offset = 12;
  let json = null;
  let binary = null;
  while (offset < data.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const chunk = data.slice(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    if (type === 0x004e4942) binary = chunk;
    offset += 8 + length;
  }
  if (!json || !binary) throw new Error('3D tile model is missing geometry data');
  return { json, binary };
}

function readAccessor(json, binary, accessorIndex) {
  const accessor = json.accessors?.[accessorIndex];
  const view = json.bufferViews?.[accessor?.bufferView];
  if (!accessor || !view) throw new Error('3D tile model has an invalid accessor');
  const componentTypes = {
    5121: Uint8Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array,
  };
  const componentCounts = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
  };
  const ArrayType = componentTypes[accessor.componentType];
  const components = componentCounts[accessor.type];
  if (!ArrayType || !components) throw new Error('3D tile model uses an unsupported accessor');
  const itemBytes = ArrayType.BYTES_PER_ELEMENT * components;
  const stride = Number(view.byteStride) || itemBytes;
  const start = Number(view.byteOffset || 0) + Number(accessor.byteOffset || 0);
  if (stride === itemBytes) {
    return new ArrayType(binary, start, accessor.count * components).slice();
  }
  const output = new ArrayType(accessor.count * components);
  for (let index = 0; index < accessor.count; index += 1) {
    const source = new ArrayType(binary, start + index * stride, components);
    output.set(source, index * components);
  }
  return output;
}

async function loadGeometry(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`3D tile model request failed: ${response.status}`);
  const { json, binary } = readGlbJson(await response.arrayBuffer());
  const primitive = json.meshes?.[json.nodes?.[0]?.mesh || 0]?.primitives?.[0];
  if (!primitive || primitive.attributes?.POSITION === undefined || primitive.indices === undefined) {
    throw new Error('3D tile model has no drawable tile primitive');
  }
  const sourcePositions = readAccessor(json, binary, primitive.attributes.POSITION);
  const sourceNormals = primitive.attributes.NORMAL === undefined
    ? new Float32Array(sourcePositions.length)
    : readAccessor(json, binary, primitive.attributes.NORMAL);
  const sourceIndices = readAccessor(json, binary, primitive.indices);
  const bounds = {
    minX: Infinity,
    minY: Infinity,
    minZ: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
    maxZ: -Infinity,
  };
  for (let index = 0; index < sourcePositions.length; index += 3) {
    const x = sourcePositions[index];
    const y = sourcePositions[index + 1];
    const z = sourcePositions[index + 2];
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.minZ = Math.min(bounds.minZ, z);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
    bounds.maxZ = Math.max(bounds.maxZ, z);
  }
  const center = {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    z: (bounds.minZ + bounds.maxZ) / 2,
  };
  const width = Math.max(bounds.maxX - bounds.minX, 1e-6);
  const height = Math.max(bounds.maxY - bounds.minY, 1e-6);
  const depth = Math.max(bounds.maxZ - bounds.minZ, 1e-6);
  const positions = new Float32Array(sourcePositions.length);
  for (let index = 0; index < sourcePositions.length; index += 3) {
    positions[index] = (sourcePositions[index] - center.x) / width;
    positions[index + 1] = (sourcePositions[index + 1] - center.y) / height;
    positions[index + 2] = (sourcePositions[index + 2] - center.z) / depth;
  }
  return {
    positions,
    normals: sourceNormals,
    indices: sourceIndices,
    indexType: sourceIndices instanceof Uint32Array
      ? WebGL2RenderingContext.UNSIGNED_INT
      : WebGL2RenderingContext.UNSIGNED_SHORT,
  };
}

function loadImageTexture(gl, url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      resolve(texture);
    };
    image.onerror = () => reject(new Error(`3D tile texture failed: ${url}`));
    image.src = url;
  });
}

function rigAngle(element) {
  const rig = element.closest('.pt-rig');
  if (rig?.classList.contains('pt-rig-left')) return 90;
  if (rig?.classList.contains('pt-rig-right')) return -90;
  if (rig?.classList.contains('pt-rig-top')) return 180;
  return 0;
}

function flatAngle(element) {
  const river = element.closest('.pt-river');
  let angle = 0;
  if (river?.classList.contains('pt-river-left')) angle = 90;
  else if (river?.classList.contains('pt-river-right')) angle = -90;
  else if (river?.classList.contains('pt-river-top')) angle = 180;
  else {
    const flight = element.closest('.pt-river-flight');
    if (flight?.classList.contains('pt-river-flight-left')) angle = 90;
    else if (flight?.classList.contains('pt-river-flight-right')) angle = -90;
    else if (flight?.classList.contains('pt-river-flight-top')) angle = 180;
  }
  if (element.closest('.pt-river-tile.is-riichi-declaration')) angle += 90;
  return angle;
}

function markerFlags(element) {
  let flags = 0;
  if (element.closest('.pt-hand-button.is-selected, .pt-hand-button.is-tenpai-discard, .pt-hand-button.is-riichi-candidate')) {
    flags |= 1;
  }
  if (element.closest('.is-dora, .meld-tile-watch, .is-watched')) flags |= 2;
  if (element.closest('.is-recommended, .is-drawn, .pt-river-tile.is-latest')) flags |= 4;
  if (element.closest('.pt-hand-zone, .pt-opponent-hand')) flags |= 8;
  return flags;
}

function isRotatedTable(host) {
  return !host?.matches?.('[data-physical-table]')
    && document.documentElement.dataset.tableRotation === 'auto'
    && host?.closest('.physical-table-page')
    && matchMedia('(orientation: portrait)').matches;
}

function localPoint(host, clientX, clientY) {
  const rect = host.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const scaleX = host.clientWidth / rect.width;
  const scaleY = host.clientHeight / rect.height;
  if (isRotatedTable(host)) {
    return {
      x: host.clientWidth / 2 + (clientY - rect.top - rect.height / 2),
      y: host.clientHeight / 2 - (clientX - rect.left - rect.width / 2),
    };
  }
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

// The HTML tile nodes are deliberately transformed for the old hit layer
// (standing tiles use rotateX). Their client rectangles are therefore
// perspective bounds, not tabletop positions. Walk the untransformed offset
// chain to recover the tile's real coordinate in the 1000px table world.
function tableLocalTile(source, host) {
  const box = source.closest('.pt-box') || source;
  let x = 0;
  let y = 0;
  let node = box;
  while (node && node !== host) {
    const parent = node.parentElement;
    const parentStyle = parent ? getComputedStyle(parent) : null;
    const isFlex = parentStyle?.display === 'flex' || parentStyle?.display === 'inline-flex';
    if (isFlex) {
      // Flex mounts use width:0 with flex-basis:var(--tile-w), so offsetLeft is zero.
      const gap = Number.parseFloat(parentStyle.columnGap) || 0;
      let delta = 0;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        const siblingStyle = getComputedStyle(sibling);
        const basis = Number(sibling.offsetWidth)
          || Number.parseFloat(siblingStyle.flexBasis)
          || Number.parseFloat(siblingStyle.width)
          || 0;
        const marginRight = Number.parseFloat(siblingStyle.marginRight) || 0;
        delta += basis + marginRight + gap;
      }
      x += delta;
    } else {
      x += Number(node.offsetLeft) || 0;
      y += Number(node.offsetTop) || 0;
    }
    node = node.offsetParent;
  }
  if (node !== host) return null;
  const width = Number(box.offsetWidth || source.offsetWidth || source.clientWidth);
  const height = Number(box.offsetHeight || source.offsetHeight || source.clientHeight);
  if (!(width > 0) || !(height > 0)) return null;
  const flatAnchor = box.classList.contains('pt-flat-box');
  return {
    x: flatAnchor ? x : x + width / 2,
    y: flatAnchor ? y : y + height / 2,
    width,
    height,
  };
}

function explicitTableTile(source) {
  // Motion wrappers own their transform. Keep using the offset-chain fallback
  // inside them so a moving discard or draw is not pinned to its destination.
  if (source.closest('.pt-river-flight, .pt-draw-flight, .pt-call-take-hand, .pt-win-take-hand')) {
    return null;
  }
  const anchor = source.closest('[data-table-x][data-table-y]');
  if (!anchor) return null;
  const x = Number(anchor.dataset.tableX);
  const y = Number(anchor.dataset.tableY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const box = source.closest('.pt-box') || source;
  const width = Number(box.offsetWidth || source.offsetWidth || source.clientWidth);
  const height = Number(box.offsetHeight || source.offsetHeight || source.clientHeight);
  if (!(width > 0) || !(height > 0)) return null;
  const yaw = Number(anchor.dataset.tableYaw) || 0;
  const depth = Number(anchor.dataset.tableDepth);
  return {
    x,
    y,
    width,
    height,
    yaw,
    angle: yaw * Math.PI / 180,
    pose: anchor.dataset.tablePose === 'stand' ? 'stand' : 'flat',
    depth: Number.isFinite(depth) && depth > 0 ? depth : width * 16 / 19,
    explicit: true,
  };
}

function ancestorIsHidden(element, stop) {
  for (let node = element.parentElement; node && node !== stop.parentElement; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (Number.parseFloat(style.opacity) <= 0.001) return true;
  }
  return false;
}

export function createTile3DRenderer(options) {
  const canvas = document.createElement('canvas');
  canvas.id = 'tile-3d-canvas';
  canvas.className = 'tile-3d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.display = 'none';

  const markers = document.createElement('div');
  markers.id = 'tile-3d-markers';
  markers.className = 'tile-3d-markers';
  markers.setAttribute('aria-hidden', 'true');
  markers.style.display = 'none';

  let host = null;
  let gl = null;
  let program = null;
  let vao = null;
  let instanceBuffer = null;
  let instanceData = new Float32Array(0);
  let indexCount = 0;
  let indexType = 0;
  let atlasTexture = null;
  let backTexture = null;
  let backTextureUrl = '';
  let backTexturePromise = null;
  let backTextureRequestId = 0;
  let backAssetOverride = '';
  let faceRects = new Map();
  let ready = false;
  let hidden = true;
  let frameHandle = 0;
  let started = false;

  const attach = (nextHost) => {
    if (!nextHost) return false;
    if (host !== nextHost || canvas.parentElement !== nextHost) {
      host = nextHost;
      host.append(canvas, markers);
    }
    return true;
  };

  const hide = () => {
    if (frameHandle) {
      cancelAnimationFrame(frameHandle);
      frameHandle = 0;
    }
    if (hidden) return;
    hidden = true;
    canvas.style.display = 'none';
    markers.style.display = 'none';
    document.body.classList.remove('tile-3d-ready');
  };

  const show = () => {
    if (!hidden) return;
    hidden = false;
    canvas.style.display = 'block';
    markers.style.display = 'block';
    document.body.classList.add('tile-3d-ready');
  };

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(host.clientWidth * dpr));
    const height = Math.max(1, Math.round(host.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
  };

  const currentBackUrl = () => new URL(
    backAssetOverride || options.getBackAsset(),
    location.href,
  ).href;

  const updateBackTexture = () => {
    const url = currentBackUrl();
    if (url === backTextureUrl && backTexture) return Promise.resolve();
    const requestId = ++backTextureRequestId;
    backTexturePromise = loadImageTexture(gl, url)
      .then((texture) => {
        if (requestId !== backTextureRequestId) {
          gl.deleteTexture(texture);
          return;
        }
        if (backTexture) gl.deleteTexture(backTexture);
        backTexture = texture;
        backTextureUrl = url;
      })
      .catch((error) => {
        throw error;
      })
      .finally(() => {
        if (requestId === backTextureRequestId) backTexturePromise = null;
      });
    return backTexturePromise;
  };

  const syncMarkers = (sources) => {
    const active = sources
      .map((source) => ({
        source,
        marker: source.closest('.pt-hand-button, .pt-river-tile, .pt-meld-tile')
          ?.querySelector('.tile-marker-stack'),
      }))
      .filter((entry) => entry.marker
        && !ancestorIsHidden(entry.marker, host)
        && entry.marker.getClientRects().length);

    while (markers.children.length < active.length) {
      const item = document.createElement('div');
      item.className = 'tile-marker-stack tile-3d-marker-stack';
      markers.appendChild(item);
    }
    [...markers.children].forEach((item, index) => {
      const entry = active[index];
      if (!entry) {
        item.style.display = 'none';
        return;
      }
      const tile = explicitTableTile(entry.source) || tableLocalTile(entry.source, host);
      if (!tile) {
        item.style.display = 'none';
        return;
      }
      const angle = tile.explicit
        ? tile.angle
        : (rigAngle(entry.source) + flatAngle(entry.source)) * Math.PI / 180;
      item.style.display = 'grid';
      item.style.left = `${tile.x}px`;
      item.style.top = `${tile.y}px`;
      item.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
      item.innerHTML = entry.marker.innerHTML;
    });
    markers.dataset.count = String(active.length);
  };

  const sync = () => {
    const root = document.querySelector('[data-physical-table]');
    const nextHost = root;
    if (!root || !attach(nextHost) || !backTexture) {
      hide();
      return 0;
    }
    const sources = [...root.querySelectorAll('[data-tile-render]')];
    if (!sources.length) {
      hide();
      return 0;
    }
    show();
    resize();
    const instances = new Float32Array(sources.length * INSTANCE_STRIDE);
    let count = 0;
    for (const source of sources) {
      if (ancestorIsHidden(source, root)) continue;
      const tile = explicitTableTile(source) || tableLocalTile(source, host);
      if (!tile) continue;
      const point = tile;
      const width = tile.width;
      const height = tile.height;
      const isBack = source.dataset.tileRender === 'back';
      const angle = tile.explicit
        ? tile.angle
        : (rigAngle(source) + flatAngle(source)) * Math.PI / 180;
      const flat = tile.explicit
        ? tile.pose === 'flat'
        : Boolean(source.closest('.pt-river, .pt-meld, .pt-river-flight'))
          || Boolean(source.closest('[data-physical-pose="flat"]'));
      const depth = Math.max(
        2,
        Number(tile.depth) || (flat ? height * 16 / 19 : width * 16 / 19),
      );
      const faceAsset = isBack ? '' : options.getFaceAsset(Number(source.dataset.tileValue));
      const uvRect = faceRects.get(faceAsset) || (isBack ? [0, 0, 1, 1] : [0, 0, 0, 0]);
      const offset = count * INSTANCE_STRIDE;
      instances[offset] = point.x;
      instances[offset + 1] = point.y;
      instances[offset + 2] = width;
      instances[offset + 3] = height;
      instances[offset + 4] = angle;
      instances[offset + 5] = depth;
      instances[offset + 6] = isBack ? -1 : 1;
      instances[offset + 7] = uvRect[0];
      instances[offset + 8] = uvRect[1];
      instances[offset + 9] = uvRect[2];
      instances[offset + 10] = uvRect[3];
      instances[offset + 11] = markerFlags(source);
      count += 1;
    }
    if (instances.length !== instanceData.length) {
      instanceData = new Float32Array(sources.length * INSTANCE_STRIDE);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, instanceData.byteLength, gl.DYNAMIC_DRAW);
    }
    instanceData.fill(0);
    instanceData.set(instances.subarray(0, count * INSTANCE_STRIDE));
    if (count) {
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, instanceData.subarray(0, count * INSTANCE_STRIDE));
    }
    syncMarkers(sources);
    canvas.dataset.instanceCount = String(count);
    return count;
  };

  const draw = (count) => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!count || !backTexture) return;
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), host.clientWidth, host.clientHeight);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
    gl.uniform1i(gl.getUniformLocation(program, 'u_face_atlas'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, backTexture);
    gl.uniform1i(gl.getUniformLocation(program, 'u_back_texture'), 1);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, indexCount, indexType, 0, count);
  };

  const frame = () => {
    frameHandle = 0;
    if (!ready) return;
    try {
      const count = sync();
      draw(count);
      if (!count) {
        hide();
        return;
      }
      frameHandle = requestAnimationFrame(frame);
    } catch (error) {
      console.warn('[riichi] 3D tile rendering paused', error);
      hide();
    }
  };

  const wake = () => {
    if (!ready || frameHandle) return;
    frameHandle = requestAnimationFrame(frame);
  };

  const start = () => {
    if (started) return Promise.resolve();
    started = true;
    return initialize().catch((error) => {
      globalThis.__riichiTile3DError = {
        message: String(error?.message || error),
        stack: String(error?.stack || ''),
      };
      console.error('[riichi] 3D tile resources unavailable', error);
      hide();
    });
  };

  const initialize = async () => {
    globalThis.__riichiTile3DProgress = 'webgl-context';
    gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      depth: true,
      premultipliedAlpha: true,
    });
    if (!gl) throw new Error('WebGL 2 is unavailable');
    globalThis.__riichiTile3DProgress = 'load-resources';
    const [indexResponse, geometry] = await Promise.all([
      fetch(FACE_ATLAS_INDEX_URL),
      loadGeometry(TILE_MODEL_URL),
    ]);
    if (!indexResponse.ok) throw new Error(`Tile atlas index request failed: ${indexResponse.status}`);
    const atlasIndex = await indexResponse.json();
    faceRects = new Map(Object.entries(atlasIndex.faces || {}));
    globalThis.__riichiTile3DProgress = 'load-atlas';
    atlasTexture = await loadImageTexture(gl, FACE_ATLAS_URL);
    globalThis.__riichiTile3DProgress = 'load-back';
    await updateBackTexture();

    globalThis.__riichiTile3DProgress = 'create-program';
    program = createProgram(gl);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const normalBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 0, 0);

    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    indexCount = geometry.indices.length;
    indexType = geometry.indexType;

    instanceBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    const attributeLayout = [
      [1, 2, 0],
      [2, 2, 2],
      [3, 3, 4],
      [4, 4, 7],
      [5, 1, 11],
    ];
    for (const [location, size, offset] of attributeLayout) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, INSTANCE_BYTES, offset * 4);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    ready = true;
    globalThis.__riichiTile3DProgress = 'ready';
    canvas.dataset.renderer = 'webgl2-glb';
    const count = sync();
    if (count) draw(count);
    wake();
    options.onReady?.();
    window.dispatchEvent(new CustomEvent('riichi:tile-3d-ready'));
  };

  window.addEventListener('resize', wake, { passive: true });
  window.visualViewport?.addEventListener('resize', wake, { passive: true });

  // Appearance changes only replace the back texture. The parsed GLB, shader,
  // face atlas and every live tile instance remain allocated and reusable.
  const setBackAsset = async (nextAsset) => {
    backAssetOverride = String(nextAsset || '').trim();
    if (!gl || !ready) {
      wake();
      return currentBackUrl();
    }
    await updateBackTexture();
    wake();
    window.dispatchEvent(new CustomEvent('riichi:tile-back-changed', {
      detail: { asset: currentBackUrl() },
    }));
    options.onBackAssetChanged?.();
    return currentBackUrl();
  };

  return {
    wake,
    hide,
    start,
    canvas,
    setBackAsset,
    getBackAssetUrl: currentBackUrl,
  };
}
