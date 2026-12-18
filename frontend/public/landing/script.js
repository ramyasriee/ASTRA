(() => {
  const frameCount = 97;
  const framePath = (index) => `frames/frame_${String(index + 1).padStart(4, "0")}.jpg`;
  const background = "#ffffff";
  const canvas = document.querySelector("[data-canvas]");
  const context = canvas.getContext("2d", { alpha: false });
  const journey = document.querySelector(".journey");
  const header = document.querySelector("[data-header]");
  const loadStatus = document.querySelector("[data-load-status]");
  const currentReadout = document.querySelector("[data-frame-current]");
  const totalReadout = document.querySelector("[data-frame-total]");
  const scrollProgress = document.querySelector("[data-scroll-progress]");

  const frames = Array.from({ length: frameCount }, () => new Image());
  let loadedFrames = 0;
  let targetFrame = 0;
  let currentFrame = 0;
  let animationRequested = false;
  let viewportWidth = window.innerWidth;
  let viewportHeight = window.innerHeight;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  totalReadout.textContent = String(frameCount).padStart(2, "0");

  function resizeCanvas() {
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewportWidth * pixelRatio);
    canvas.height = Math.round(viewportHeight * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawFrame(Math.round(currentFrame));
  }

  function drawFrame(index) {
    const image = frames[index];
    if (!image.complete || image.naturalWidth === 0) return;

    context.fillStyle = background;
    context.fillRect(0, 0, viewportWidth, viewportHeight);

    const scale = Math.min(viewportWidth / image.naturalWidth, viewportHeight / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (viewportWidth - width) / 2, (viewportHeight - height) / 2, width, height);
    currentReadout.textContent = String(index + 1).padStart(2, "0");
  }

  function animate() {
    animationRequested = false;
    const difference = targetFrame - currentFrame;

    if (Math.abs(difference) < 0.08) {
      currentFrame = targetFrame;
    } else {
      currentFrame += difference * 0.12;
    }

    drawFrame(Math.round(currentFrame));

    if (Math.abs(targetFrame - currentFrame) >= 0.08) {
      requestAnimationFrame(animate);
      animationRequested = true;
    }
  }

  function requestAnimation() {
    if (!animationRequested) {
      animationRequested = true;
      requestAnimationFrame(animate);
    }
  }

  function updateOnScroll() {
    const bounds = journey.getBoundingClientRect();
    const scrollableDistance = journey.offsetHeight - viewportHeight;
    const progress = scrollableDistance > 0
      ? Math.max(0, Math.min(1, -bounds.top / scrollableDistance))
      : 0;

    targetFrame = progress * (frameCount - 1);
    scrollProgress.style.width = `${progress * 100}%`;
    header.classList.toggle("is-scrolled", window.scrollY > 12);
    requestAnimation();
  }

  frames.forEach((image, index) => {
    image.onload = () => {
      loadedFrames += 1;
      loadStatus.textContent = `Loading sequence ${loadedFrames} / ${frameCount}`;
      if (index === 0 || Math.round(currentFrame) === index) drawFrame(index);
      if (loadedFrames === frameCount) loadStatus.textContent = "97 frames · scroll to explore";
    };
    image.onerror = () => {
      loadStatus.textContent = `Frame ${String(index + 1).padStart(4, "0")} could not be loaded`;
      console.error(`Unable to load image sequence frame: ${framePath(index)}`);
    };
    image.src = framePath(index);
  });

  resizeCanvas();
  updateOnScroll();
  window.addEventListener("resize", resizeCanvas, { passive: true });
  window.addEventListener("scroll", updateOnScroll, { passive: true });
})();
