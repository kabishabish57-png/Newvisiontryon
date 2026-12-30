import * as THREE from
  "https://esm.sh/three@0.180.0";

import { GLTFLoader } from
  "https://esm.sh/three@0.180.0/examples/jsm/loaders/GLTFLoader?deps=three@0.180.0";

import { triangulateFace } from "./faceTopology.js";

let renderer;
let scene;
let camera;
let glassesRoot;
let model;
let faceMesh;
let faceGeometry;
let faceMaterial;

let active = false;
let rafId = 0;
let latestResult = null;
let videoElement = null;
let host = null;
let resizeObserver = null;

let smoothPosition = new THREE.Vector3();
let smoothQuaternion = new THREE.Quaternion();
let smoothScale = 1;
let firstPose = true;

let faceTriangles = [];
let modelWidth = 0.14;

// Calibration settings
const SETTINGS = {
  frameWidth: 1.12,
  verticalOffset: 0,
  depthOffset: 34,

  modelRotationX: 0,
  modelRotationY: 0,
  modelRotationZ: 0,

  smoothing: 0.32
};

export async function createTryOn(hostElement, video) {
  disposeTryOn();

  host = hostElement;
  videoElement = video;

  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);

  scene = new THREE.Scene();

  camera = new THREE.OrthographicCamera(
    -width / 2,
    width / 2,
    height / 2,
    -height / 2,
    0.1,
    3000
  );

  camera.position.z = 1000;
  camera.lookAt(0, 0, 0);

  renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "high-performance"
  });

  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio || 1, 2)
  );

  renderer.setSize(width, height);
  renderer.setClearColor(0x000000, 0);

  renderer.outputColorSpace = THREE.SRGBColorSpace;

  renderer.domElement.id = "three-layer";
  host.appendChild(renderer.domElement);

  scene.add(
    new THREE.HemisphereLight(
      0xffffff,
      0x777788,
      2
    )
  );

  const light = new THREE.DirectionalLight(
    0xffffff,
    1.7
  );

  light.position.set(0.2, 0.8, 1);
  scene.add(light);

  glassesRoot = new THREE.Group();
  glassesRoot.visible = false;

  scene.add(glassesRoot);

  // Load actual GLB glasses
  const gltf = await new Promise((resolve, reject) => {
    new GLTFLoader().load(
      new URL("../glasses.glb", import.meta.url).href,
      resolve,
      undefined,
      reject
    );
  });

  model = gltf.scene;
  model.updateMatrixWorld(true);

  // Automatically calculate GLB size and center
  const bounds = new THREE.Box3().setFromObject(model);

  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());

  if (size.x > 0) {
    modelWidth = size.x;
  }

  model.position.sub(center);

  glassesRoot.add(model);

  model.traverse(object => {
    if (!object.isMesh) return;

    object.frustumCulled = false;

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    const cloned = materials.map(material => {
      const copy = material.clone();

      copy.side = THREE.DoubleSide;
      copy.depthTest = true;
      copy.depthWrite = true;

      return copy;
    });

    object.material = Array.isArray(object.material)
      ? cloned
      : cloned[0];
  });

  // Invisible face depth mesh
  faceGeometry = new THREE.BufferGeometry();

  faceGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array(478 * 3),
      3
    )
  );

  faceMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide
  });

  faceMesh = new THREE.Mesh(
    faceGeometry,
    faceMaterial
  );

  faceMesh.frustumCulled = false;
  faceMesh.renderOrder = 0;

  scene.add(faceMesh);

  glassesRoot.renderOrder = 1;

  active = true;
  firstPose = true;

  resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);

  animate();

  return true;
}

function resize() {
  if (!renderer || !camera || !host) return;

  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);

  camera.left = -width / 2;
  camera.right = width / 2;
  camera.top = height / 2;
  camera.bottom = -height / 2;

  camera.updateProjectionMatrix();

  renderer.setSize(width, height);
}

export function updateFaceResult(result) {
  latestResult = result;
}

// Convert camera landmarks to the displayed video position.
// Assumes the front-camera preview is mirrored.
function getStagePoint(point, width, height) {
  const videoWidth = videoElement.videoWidth || width;
  const videoHeight = videoElement.videoHeight || height;

  const cover = Math.max(
    width / videoWidth,
    height / videoHeight
  );

  const renderWidth = videoWidth * cover;
  const renderHeight = videoHeight * cover;

  const cropX = (renderWidth - width) / 2;
  const cropY = (renderHeight - height) / 2;

  return {
    x: width - (point.x * renderWidth - cropX),
    y: point.y * renderHeight - cropY
  };
}

// Update invisible face surface for approximate occlusion
function updateFaceDepth(points, width, height, eyeDistance) {
  if (!faceTriangles.length) {
    faceTriangles = triangulateFace(points);
    faceGeometry.setIndex(faceTriangles);
  }

  const position =
    faceGeometry.attributes.position;

  const depthScale = eyeDistance * 1.8;

  for (let i = 0; i < points.length; i++) {
    const point = points[i];

    const screen = getStagePoint(
      point,
      width,
      height
    );

    position.setXYZ(
      i,
      screen.x - width / 2,
      height / 2 - screen.y,
      SETTINGS.depthOffset - point.z * depthScale
    );
  }

  position.needsUpdate = true;

  faceGeometry.computeVertexNormals();
  faceGeometry.computeBoundingSphere();
}

// Read 3D head rotation from MediaPipe matrix
function getFaceRotation(result, pointA, pointB) {
  const roll = Math.atan2(
    pointB.y - pointA.y,
    pointB.x - pointA.x
  );

  const fallback = new THREE.Quaternion()
    .setFromEuler(
      new THREE.Euler(0, 0, roll)
    );

  const data =
    result.facialTransformationMatrixes?.[0]?.data;

  if (!data || data.length !== 16) {
    return fallback;
  }

  const matrix = new THREE.Matrix4().fromArray(data);

  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  matrix.decompose(
    position,
    quaternion,
    scale
  );

  if (
    ![
      quaternion.x,
      quaternion.y,
      quaternion.z,
      quaternion.w
    ].every(Number.isFinite)
  ) {
    return fallback;
  }

  return quaternion;
}

function animate() {
  if (!active) return;

  rafId = requestAnimationFrame(animate);

  if (
    latestResult?.faceLandmarks?.length &&
    glassesRoot &&
    videoElement
  ) {
    const points = latestResult.faceLandmarks[0];

    const width = host.clientWidth;
    const height = host.clientHeight;

    // Eye landmarks
    const leftEye = getStagePoint(
      points[33],
      width,
      height
    );

    const rightEye = getStagePoint(
      points[263],
      width,
      height
    );

    const eyeDistance = Math.hypot(
      rightEye.x - leftEye.x,
      rightEye.y - leftEye.y
    );

    const middleX =
      (leftEye.x + rightEye.x) / 2;

    const middleY =
      (leftEye.y + rightEye.y) / 2;

    // Position
    const targetPosition = new THREE.Vector3(
      middleX - width / 2,
      height / 2 - middleY +
        SETTINGS.verticalOffset,
      SETTINGS.depthOffset
    );

    // Scale from actual GLB width
    const targetScale = Math.max(
      0.001,
      eyeDistance * SETTINGS.frameWidth / modelWidth
    );

    // 3D rotation
    const targetQuaternion = getFaceRotation(
      latestResult,
      points[33],
      points[263]
    );

    const correction =
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          SETTINGS.modelRotationX,
          SETTINGS.modelRotationY,
          SETTINGS.modelRotationZ
        )
      );

    targetQuaternion.multiply(correction);

    // Smooth movement
    if (firstPose) {
      smoothPosition.copy(targetPosition);
      smoothQuaternion.copy(targetQuaternion);
      smoothScale = targetScale;

      firstPose = false;
    } else {
      smoothPosition.lerp(
        targetPosition,
        SETTINGS.smoothing
      );

      smoothQuaternion.slerp(
        targetQuaternion,
        SETTINGS.smoothing
      );

      smoothScale = THREE.MathUtils.lerp(
        smoothScale,
        targetScale,
        SETTINGS.smoothing
      );
    }

    glassesRoot.position.copy(smoothPosition);
    glassesRoot.quaternion.copy(smoothQuaternion);
    glassesRoot.scale.setScalar(smoothScale);

    glassesRoot.visible = true;

    // Face occlusion
    updateFaceDepth(
      points,
      width,
      height,
      eyeDistance
    );

    faceMesh.visible = true;

  } else {
    if (glassesRoot) {
      glassesRoot.visible = false;
    }

    if (faceMesh) {
      faceMesh.visible = false;
    }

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

  model.traverse(object => {
    if (!object.isMesh) return;

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    materials.forEach(material => {
      if (material.color) {
        material.color.setHex(colour);
        material.needsUpdate = true;
      }
    });
  });
}

export function disposeTryOn() {
  active = false;
  latestResult = null;

  if (rafId) {
    cancelAnimationFrame(rafId);
  }

  rafId = 0;

  if (resizeObserver) {
    resizeObserver.disconnect();
  }

  resizeObserver = null;

  if (model) {
    model.traverse(object => {
      if (!object.isMesh) return;

      object.geometry?.dispose();

      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];

      materials.forEach(material => {
        material?.dispose();
      });
    });
  }

  faceGeometry?.dispose();
  faceMaterial?.dispose();

  if (renderer) {
    renderer.dispose();
    renderer.domElement.remove();
  }

  renderer = null;
  scene = null;
  camera = null;
  glassesRoot = null;
  model = null;
  faceMesh = null;
  faceGeometry = null;
  faceMaterial = null;

  faceTriangles = [];

  videoElement = null;
  host = null;

  firstPose = true;
}
