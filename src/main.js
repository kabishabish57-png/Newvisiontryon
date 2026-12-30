import { startFaceTracking, stopFaceTracking } from "./faceTracking.js";
import { createTryOn, updateFaceResult, setFrameColour, disposeTryOn } from "./threeScene.js";

const video = document.querySelector("#camera");
const stage = document.querySelector("#cameraStage");
const startButton = document.querySelector("#startCamera");
const switchButton = document.querySelector("#switchCamera");
const status = document.querySelector("#status");
const hint = document.querySelector("#cameraHint");
const loading = document.querySelector("#loading");

let stream = null;
let running = false;
let busy = false;
let facingMode = "user";

function setStatus(message) {
  status.textContent = message;
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera API unavailable. Open the HTTPS GitHub Pages URL in Chrome.");
  }
  if (stream) stream.getTracks().forEach(track => track.stop());

  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 }
    }
  });
  video.srcObject = stream;
  await video.play();
}

async function stopAll() {
  stopFaceTracking();
  disposeTryOn();
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  running = false;
  video.srcObject = null;
  hint.classList.remove("hidden");
  switchButton.disabled = true;
  startButton.textContent = "Start virtual try-on";
}

async function startAll() {
  if (busy) return;
  busy = true;
  startButton.disabled = true;
  loading.hidden = false;

  try {
    setStatus("Opening camera…");
    await openCamera();
    hint.classList.add("hidden");

    setStatus("Loading 3D glasses…");
    await createTryOn(stage, video);

    await startFaceTracking(
      video,
      result => updateFaceResult(result),
      message => setStatus(message)
    );

    running = true;
    switchButton.disabled = false;
    startButton.textContent = "Stop camera";
    setStatus("Ready. Look toward the camera.");
  } catch (error) {
    console.error(error);
    setStatus(`Could not start: ${error.message}`);
    await stopAll();
    startButton.textContent = "Try again";
  } finally {
    loading.hidden = true;
    startButton.disabled = false;
    busy = false;
  }
}

startButton.addEventListener("click", async () => {
  if (running) {
    await stopAll();
    setStatus("Camera stopped.");
  } else {
    await startAll();
  }
});

switchButton.addEventListener("click", async () => {
  if (!running || busy) return;
  busy = true;
  switchButton.disabled = true;
  try {
    facingMode = facingMode === "user" ? "environment" : "user";
    setStatus("Switching camera…");
    await openCamera();
    // Restart tracker so it binds to the new video stream.
    stopFaceTracking();
    await startFaceTracking(
      video,
      result => updateFaceResult(result),
      message => setStatus(message)
    );
  } catch (error) {
    console.error(error);
    setStatus(`Camera switch failed: ${error.message}`);
  } finally {
    switchButton.disabled = false;
    busy = false;
  }
});

document.querySelectorAll(".frame-option").forEach(button => {
  button.addEventListener("click", () => {
    setFrameColour(button.dataset.style);
    document.querySelectorAll(".frame-option").forEach(item => item.classList.remove("active"));
    button.classList.add("active");
  });
});

window.addEventListener("pagehide", () => {
  stopFaceTracking();
  disposeTryOn();
  if (stream) stream.getTracks().forEach(track => track.stop());
});
