import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import {
  TABLE_GEOMETRY,
} from '../../lib/table-geometry.mjs';

const ARM_MODEL_URL = './assets/3d/players/riichi-female-arm-rigged.glb?v=20261125-2';
const ANIMATION_MS = 500;
const PLACE_AT = .54;
const TABLE_TOP_Y = .0175;
const TABLE_LAYOUT = Object.freeze({
  screenLeft: TABLE_GEOMETRY.screenLeft,
  screenUp: TABLE_GEOMETRY.screenUp,
  cameraDistance: TABLE_GEOMETRY.cameraDistance,
  cameraPitchDegrees: TABLE_GEOMETRY.pitchDegrees,
});
const START_POSITIONS = Object.freeze([
  new THREE.Vector3(0, 1.05, 4.8),
  new THREE.Vector3(4.8, 1.05, 0),
  new THREE.Vector3(0, 1.05, -4.8),
  new THREE.Vector3(-4.8, 1.05, 0),
]);
const SEAT_INDEX = Object.freeze({
  bottom: 0,
  right: 1,
  top: 2,
  left: 3,
});
const SEAT_YAW = Object.freeze([0, Math.PI / 2, Math.PI, -Math.PI / 2]);

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function motionProgress(raw) {
  const progress = clamp(raw, 0, 1);
  if (progress <= .42) {
    return {
      move: 1 - (1 - progress / .42) ** 3,
      travel: 1 - progress / .42,
    };
  }
  if (progress < .58) return { move: 1, travel: 0 };
  return {
    move: (1 - (progress - .58) / .42) ** 3,
    travel: (progress - .58) / .42,
  };
}

function orbitDegrees(element) {
  const orbit = element?.closest?.('.physical-orbit');
  const value = Number.parseFloat(
    orbit?.style.getPropertyValue('--physical-orbit-yaw') || '0',
  );
  return Number.isFinite(value) ? value : 0;
}

function rotateAroundCenter(vector, degrees) {
  const angle = THREE.MathUtils.degToRad(degrees);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return new THREE.Vector3(
    vector.x * cos - vector.z * sin,
    vector.y,
    vector.x * sin + vector.z * cos,
  );
}

function targetWorldPoint(element) {
  const x = Number(element.dataset.tableX);
  const y = Number(element.dataset.tableY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const world = new THREE.Vector3(
    (x / TABLE_GEOMETRY.worldSize - .5) * TABLE_GEOMETRY.physicalTableSize,
    TABLE_TOP_Y + TABLE_GEOMETRY.tileDepth / TABLE_GEOMETRY.worldSize
      * TABLE_GEOMETRY.physicalTableSize / 2,
    (y / TABLE_GEOMETRY.worldSize - .5) * TABLE_GEOMETRY.physicalTableSize,
  );
  return rotateAroundCenter(world, orbitDegrees(element));
}

export function createDiscardArmRenderer(options = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'discard-arm-canvas';
  canvas.setAttribute('aria-hidden', 'true');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    TABLE_GEOMETRY.verticalFovDegrees,
    1,
    .03,
    30,
  );
  const target = new THREE.Vector3(
    TABLE_LAYOUT.screenLeft,
    TABLE_GEOMETRY.cameraTargetHeight - TABLE_LAYOUT.screenUp,
    0,
  );
  const horizontal = Math.cos(THREE.MathUtils.degToRad(TABLE_LAYOUT.cameraPitchDegrees))
    * TABLE_LAYOUT.cameraDistance;
  camera.position.set(
    0,
    Math.sin(THREE.MathUtils.degToRad(TABLE_LAYOUT.cameraPitchDegrees))
      * TABLE_LAYOUT.cameraDistance + TABLE_GEOMETRY.cameraHeightBias,
    horizontal,
  );
  camera.lookAt(target);
  scene.add(new THREE.HemisphereLight('#fff1e8', '#16130f', 2.2));
  const key = new THREE.DirectionalLight('#ffe2c9', 3.6);
  key.position.set(-3.4, 6.4, 4.6);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffd4c4', 1.45);
  rim.position.set(4.2, 2.8, -3.8);
  scene.add(rim);

  const armRoot = new THREE.Group();
  const carriedRoot = new THREE.Group();
  scene.add(armRoot, carriedRoot);
  armRoot.visible = false;
  carriedRoot.visible = false;

  let ready = false;
  let started = false;
  let host = null;
  let model = null;
  let tileSocket = null;
  let forearmBone = null;
  let forearmBaseQuaternion = null;
  let armBaseQuaternion = new THREE.Quaternion();
  let socketOffset = new THREE.Vector3();
  let entryQuaternion = new THREE.Quaternion();
  let active = null;
  let frameHandle = 0;
  const handTarget = new THREE.Object3D();
  const elbowAxis = new THREE.Vector3(-.228, .323, .919).normalize();
  const holdOffsetY = TABLE_GEOMETRY.tileDepth / TABLE_GEOMETRY.worldSize
    * TABLE_GEOMETRY.physicalTableSize * .58;

  const attachHost = () => {
    const nextHost = document.querySelector('.physical-table-page .physical-stage');
    if (!nextHost) return false;
    if (host !== nextHost || canvas.parentElement !== nextHost) {
      host = nextHost;
      host.append(canvas);
    }
    return true;
  };

  const resize = () => {
    if (!host) return;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  const hide = () => {
    armRoot.visible = false;
    carriedRoot.visible = false;
    canvas.classList.remove('is-active');
    active = null;
  };

  const renderFrame = (now) => {
    frameHandle = 0;
    if (!active || !ready) {
      hide();
      return;
    }
    if (!attachHost()) {
      hide();
      return;
    }
    resize();
    const elapsed = Math.max(0, now - active.startedAt);
    const raw = elapsed / ANIMATION_MS;
    const phase = motionProgress(raw);
    const start = START_POSITIONS[active.seat];
    const finalPosition = new THREE.Vector3();

    armRoot.quaternion.copy(armBaseQuaternion);
    armRoot.position.set(0, 0, 0);
    armRoot.updateMatrixWorld(true);
    const baseSocket = new THREE.Vector3();
    tileSocket.getWorldPosition(baseSocket);
    const baseOffset = baseSocket.sub(armRoot.position);
    const baseHeading = Math.atan2(-baseOffset.z, baseOffset.x);
    const desiredHeading = Math.atan2(
      -(active.target.z - start.z),
      active.target.x - start.x,
    );
    entryQuaternion.setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      desiredHeading - baseHeading,
    );
    socketOffset.copy(baseOffset).applyQuaternion(entryQuaternion);

    handTarget.position.copy(active.target);
    handTarget.position.y += holdOffsetY;
    finalPosition.copy(handTarget.position).sub(socketOffset);
    armRoot.position.lerpVectors(start, finalPosition, phase.move);
    armRoot.quaternion.copy(entryQuaternion).multiply(armBaseQuaternion);
    if (forearmBone && forearmBaseQuaternion) {
      forearmBone.quaternion
        .copy(forearmBaseQuaternion)
        .multiply(new THREE.Quaternion().setFromAxisAngle(
          elbowAxis,
          phase.travel * THREE.MathUtils.degToRad(7),
        ));
    }

    armRoot.visible = raw > 0 && raw < 1;
    carriedRoot.visible = false;
    canvas.classList.toggle('is-active', armRoot.visible);
    renderer.render(scene, camera);
    if (raw < 1) {
      frameHandle = requestAnimationFrame(renderFrame);
    } else {
      hide();
    }
  };

  const play = (element) => {
    if (!ready) return false;
    if (!attachHost()) return false;
    const seat = SEAT_INDEX[element?.dataset?.discardFlightSeat] ?? 0;
    const nextTarget = targetWorldPoint(element);
    if (!nextTarget) return false;
    resize();
    active = {
      seat,
      target: nextTarget,
      startedAt: performance.now(),
    };
    if (frameHandle) cancelAnimationFrame(frameHandle);
    frameHandle = requestAnimationFrame(renderFrame);
    return true;
  };

  const handleMutations = (records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const flights = node.matches?.('[data-discard-flight]')
          ? [node]
          : [...node.querySelectorAll?.('[data-discard-flight]') || []];
        for (const flight of flights) {
          if (flight.dataset.armHandled === 'true') continue;
          flight.dataset.armHandled = 'true';
          play(flight);
        }
      }
    }
  };
  const observer = new MutationObserver(handleMutations);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  const start = async () => {
    if (started) return ready;
    started = true;
    try {
      const gltf = await new GLTFLoader().loadAsync(ARM_MODEL_URL);
      model = gltf.scene;
      armRoot.add(model);
      model.traverse((node) => {
        if (node.isBone && node.name === 'forearm') {
          forearmBone = node;
          forearmBaseQuaternion = node.quaternion.clone();
        }
        if (node.name === 'TileSocket') tileSocket = node;
        if (node.isMesh) {
          const previous = Array.isArray(node.material)
            ? node.material[0]
            : node.material;
          if (previous?.map) previous.map.colorSpace = THREE.SRGBColorSpace;
          node.material = new THREE.MeshPhysicalMaterial({
            color: '#e7b89d',
            roughness: .5,
            metalness: 0,
            clearcoat: .09,
            clearcoatRoughness: .55,
            sheen: .1,
            sheenColor: new THREE.Color('#ffd7c8'),
            side: THREE.DoubleSide,
          });
          node.frustumCulled = false;
        }
      });
      if (!tileSocket) throw new Error('动作手模型缺少 TileSocket');

      const sourceBasis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(.648880967, -.653167131, .390289879).normalize(),
        new THREE.Vector3(.725969521, .685061591, -.060488607).normalize(),
        new THREE.Vector3(-.227863436, .322588461, .918702857).normalize(),
      );
      const desiredBasis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(-1, 0, 0),
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(0, -1, 0),
      );
      const orientationMatrix = desiredBasis.multiply(sourceBasis.clone().transpose());
      armBaseQuaternion.setFromRotationMatrix(orientationMatrix);
      armRoot.quaternion.copy(armBaseQuaternion);
      armRoot.updateMatrixWorld(true);

      const bounds = new THREE.Box3().setFromObject(armRoot);
      const size = bounds.getSize(new THREE.Vector3());
      const armScale = clamp(
        2.15 / Math.max(Math.max(size.x, size.z), .01),
        .75,
        1.55,
      );
      armRoot.scale.setScalar(armScale * 1.3);
      armRoot.scale.x *= -1;
      armRoot.updateMatrixWorld(true);
      ready = true;
      canvas.dataset.renderer = 'webgl2-arm-glb';
      canvas.dataset.ready = 'true';
      window.dispatchEvent(new CustomEvent('riichi:discard-arm-ready'));
      return true;
    } catch (error) {
      canvas.dataset.error = String(error?.message || error);
      console.error('[riichi] 动作手资源不可用', error);
      return false;
    }
  };

  window.addEventListener('resize', () => {
    if (active) {
      resize();
      if (!frameHandle) frameHandle = requestAnimationFrame(renderFrame);
    }
  }, { passive: true });
  window.visualViewport?.addEventListener('resize', () => {
    if (active) resize();
  }, { passive: true });

  return {
    start,
    play,
    canvas,
    get ready() {
      return ready;
    },
    get active() {
      return Boolean(active);
    },
  };
}
