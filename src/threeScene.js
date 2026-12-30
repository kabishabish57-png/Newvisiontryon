import * as THREE from "https://esm.sh/three@0.180.0";
import { GLTFLoader } from "https://esm.sh/three@0.180.0/examples/jsm/loaders/GLTFLoader?deps=three@0.180.0";

let renderer, scene, camera, glassesRoot, model, frameMeshes = [];
let rafId = 0, active = false, latestResult = null, videoElement = null, host = null;
let smoothPosition = new THREE.Vector3();
let smoothQuaternion = new THREE.Quaternion();
let smoothScale = 1;
let firstPose = true;
let resizeObserver = null;

const SETTINGS = {
  // Model-specific fit values. Adjust after testing on the actual phone.
  frameWidthMultiplier: 1.38,
  verticalOffset: 0.00,
  depthOffset: 0.00,
  rotationX: 0.00,
  rotationY: 0.00,
  rotationZ: 0.00
};

export async function createTryOn(hostElement, video) {
  disposeTryOn();
  host = hostElement;
  videoElement = video;

  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera(-host.clientWidth / 2, host.clientWidth / 2,
    host.clientHeight / 2, -host.clientHeight / 2, 0.1, 3000);
  camera.position.z = 1000;

  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.id = "three-layer";
  host.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 2.0));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(0.2, 0.8, 1);
  scene.add(key);

  glassesRoot = new THREE.Group();
  glassesRoot.visible = false;
  scene.add(glassesRoot);

  const gltf = await new Promise((resolve, reject) => {
    new GLTFLoader().load(
      new URL("../glasses.glb", import.meta.url).href,
      resolve,
      undefined,
      reject
    );
  });

  model = gltf.scene;

  // This uploaded GLB has its frame front around y=0.026 m, z=-0.010 m.
  // Put the bridge/frame plane close to the tracking anchor instead of
  // centering the complete long temple arms.
  model.position.set(0, -0.026, 0.0106);
  glassesRoot.add(model);

  frameMeshes = [];
  model.traverse((object) => {
    if (!object.isMesh) return;
    object.frustumCulled = false;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      const clone = material.clone();
      clone.side = THREE.DoubleSide;
      clone.needsUpdate = true;
      frameMeshes.push(clone);
    });
    object.material = Array.isArray(object.material)
      ? materials.map((material) => {
          const copy = material.clone();
          copy.side = THREE.DoubleSide;
          return copy;
        })
      : materials[0].clone();
  });

  active = true;
  firstPose = true;
  resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  animate();
  return true;
}

function resize() {
  if (!renderer || !camera || !host) return;
  const w = Math.max(1, host.clientWidth);
  const h = Math.max(1, host.clientHeight);
  camera.left = -w / 2;
  camera.right = w / 2;
  camera.top = h / 2;
  camera.bottom = -h / 2;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

export function updateFaceResult(result) {
  latestResult = result;
}

function animate() {
  if (!active) return;
  rafId = requestAnimationFrame(animate);

  if (latestResult?.faceLandmarks?.length && glassesRoot && videoElement) {
    const points = latestResult.faceLandmarks[0];
    const eyeA = points[33];
    const eyeB = points[263];
    const w = host.clientWidth;
    const h = host.clientHeight;
    const vw = videoElement.videoWidth || w;
    const vh = videoElement.videoHeight || h;

    // Convert normalized camera points to the visible object-fit:cover viewport.
    const cover = Math.max(w / vw, h / vh);
    const rw = vw * cover;
    const rh = vh * cover;
    const cropX = (rw - w) / 2;
    const cropY = (rh - h) / 2;

    const ax = eyeA.x * rw - cropX;
    const bx = eyeB.x * rw - cropX;
    const ay = eyeA.y * rh - cropY;
    const by = eyeB.y * rh - cropY;

    const midX = (ax + bx) / 2;
    const midY = (ay + by) / 2;
    const eyeDistance = Math.hypot(bx - ax, by - ay);

    // The camera video and overlay canvas are both mirrored in CSS.
    // Coordinates here remain in the unmirrored video coordinate system.
    const target = new THREE.Vector3(
      midX - w / 2,
      h / 2 - midY + SETTINGS.verticalOffset,
      SETTINGS.depthOffset
    );

    const modelWidthMeters = 0.142144;
    const targetScale = Math.max(0.01,
      (eyeDistance * SETTINGS.frameWidthMultiplier) / modelWidthMeters);

    // Use MediaPipe's 4x4 facial transformation for 3D head orientation.
    const faceMatrices = latestResult.facialTransformationMatrixes;
    let targetQuaternion = new THREE.Quaternion();

    if (faceMatrices?.length && faceMatrices[0].data?.length === 16) {
      const faceMatrix = new THREE.Matrix4().fromArray(faceMatrices[0].data);
      const position = new THREE.Vector3();
      const matrixScale = new THREE.Vector3();
      faceMatrix.decompose(position, targetQuaternion, matrixScale);
    } else {
      const roll = Math.atan2(by - ay, bx - ax);
      targetQuaternion.setFromEuler(new THREE.Euler(0, 0, roll));
    }

    const correction = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(SETTINGS.rotationX, SETTINGS.rotationY, SETTINGS.rotationZ)
    );
    targetQuaternion.multiply(correction);

    if (firstPose) {
      smoothPosition.copy(target);
      smoothQuaternion.copy(targetQuaternion);
      smoothScale = targetScale;
      firstPose = false;
    } else {
      smoothPosition.lerp(target, 0.35);
      smoothQuaternion.slerp(targetQuaternion, 0.28);
      smoothScale = THREE.MathUtils.lerp(smoothScale, targetScale, 0.25);
    }

    glassesRoot.position.copy(smoothPosition);
    glassesRoot.quaternion.copy(smoothQuaternion);
    glassesRoot.scale.setScalar(smoothScale);
    glassesRoot.visible = true;
  } else if (glassesRoot) {
    glassesRoot.visible = false;
    firstPose = true;
  }

  renderer.render(scene, camera);
}

export function setFrameColour(name) {
  const palette = {
    black: 0x171717,
    silver: 0xb8c0c8,
    gold: 0xb58a32
  };
  const colour = palette[name] ?? palette.black;
  if (!model) return;
  model.traverse((object) => {
    if (!object.isMesh) return;
    const mats = Array.isArray(object.material) ? object.material : [object.material];
    mats.forEach((mat) => {
      if (mat.color) {
        mat.color.setHex(colour);
        mat.needsUpdate = true;
      }
    });
  });
}

export function disposeTryOn() {
  active = false;
  latestResult = null;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  if (resizeObserver) resizeObserver.disconnect();
  resizeObserver = null;

  if (model) {
    model.traverse((object) => {
      if (object.isMesh) {
        object.geometry?.dispose();
        const mats = Array.isArray(object.material) ? object.material : [object.material];
        mats.forEach((mat) => mat?.dispose());
      }
    });
  }
  if (renderer) {
    renderer.dispose();
    renderer.domElement.remove();
  }
  renderer = scene = camera = glassesRoot = model = null;
  frameMeshes = [];
  videoElement = host = null;
  firstPose = true;
}
