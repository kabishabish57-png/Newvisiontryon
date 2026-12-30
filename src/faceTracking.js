import {
  FaceLandmarker,
  FilesetResolver
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

let landmarker = null;
let rafId = 0;
let running = false;
let lastVideoTime = -1;

export async function startFaceTracking(video, onResult, onStatus) {
  stopFaceTracking();

  onStatus?.("Loading face tracking model…");
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );

  const base = {
    modelAssetPath:
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    delegate: "GPU"
  };

  try {
    landmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: base,
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: true
    });
  } catch (gpuError) {
    console.warn("MediaPipe GPU unavailable; using CPU.", gpuError);
    landmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: { ...base, delegate: "CPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: true
    });
  }

  running = true;
  lastVideoTime = -1;
  onStatus?.("Face tracker ready. Looking for your face…");

  const detect = () => {
    if (!running || !landmarker) return;

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      try {
        const result = landmarker.detectForVideo(video, performance.now());
        const found = result.faceLandmarks?.length > 0;
        onResult(found ? result : null);
        if (found) {
          onStatus?.(`Face detected · ${result.faceLandmarks[0].length} landmarks`);
        } else {
          onStatus?.("Face not detected. Look toward the camera.");
        }
      } catch (error) {
        console.error("Face detection error:", error);
        onStatus?.("Face detection error. Please restart the camera.");
      }
    }
    rafId = requestAnimationFrame(detect);
  };
  detect();
}

export function stopFaceTracking() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  if (landmarker) {
    landmarker.close();
    landmarker = null;
  }
}
