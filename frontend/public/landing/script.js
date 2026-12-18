(() => {
  const canvas = document.querySelector("[data-canvas]");
  const context = canvas.getContext("2d", { alpha: false });
  const journey = document.querySelector(".journey");
  const header = document.querySelector("[data-header]");
  const loadStatus = document.querySelector("[data-load-status]");
  const currentReadout = document.querySelector("[data-frame-current]");
  const totalReadout = document.querySelector("[data-frame-total]");
  const scrollProgress = document.querySelector("[data-scroll-progress]");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const frameCount = 97;

  let viewportWidth = window.innerWidth;
  let viewportHeight = window.innerHeight;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  let currentFrame = 0;

  totalReadout.textContent = String(frameCount).padStart(2, "0");
  loadStatus.textContent = "97 frames · scroll to explore";

  function routePoint(progress, start, control, end) {
    const inverse = 1 - progress;
    return {
      x: inverse * inverse * start.x + 2 * inverse * progress * control.x + progress * progress * end.x,
      y: inverse * inverse * start.y + 2 * inverse * progress * control.y + progress * progress * end.y,
    };
  }

  function drawPackage(x, y, size, accent) {
    context.save();
    context.translate(x, y);
    context.fillStyle = accent ? "#e4432d" : "#171817";
    context.fillRect(-size / 2, -size / 2, size, size);
    context.strokeStyle = "#ffffff";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(-size / 2, -size / 6);
    context.lineTo(0, size / 8);
    context.lineTo(size / 2, -size / 6);
    context.moveTo(0, size / 8);
    context.lineTo(0, size / 2);
    context.stroke();
    context.restore();
  }

  function drawFrame(index) {
    const progress = index / (frameCount - 1);
    const width = viewportWidth;
    const height = viewportHeight;
    const narrow = width < 700;
    const gutter = Math.max(24, width * 0.052);
    const mapTop = narrow ? 180 : 175;
    const mapBottom = height - 100;
    const mapHeight = Math.max(260, mapBottom - mapTop);
    const titleSize = Math.min(width * (narrow ? 0.14 : 0.09), 116);

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.strokeStyle = "#e6e7e3";
    context.lineWidth = 1;

    for (let x = gutter; x < width; x += Math.max(50, width / 12)) {
      context.beginPath();
      context.moveTo(x, mapTop);
      context.lineTo(x, mapBottom);
      context.stroke();
    }
    for (let y = mapTop; y < mapBottom; y += 60) {
      context.beginPath();
      context.moveTo(gutter, y);
      context.lineTo(width - gutter, y);
      context.stroke();
    }

    context.fillStyle = "#171817";
    context.font = `500 ${titleSize}px Arial, Helvetica, sans-serif`;
    context.textBaseline = "top";
    context.fillText(narrow ? "Clarity" : "Clarity in motion.", gutter, narrow ? 110 : 96);

    const start = { x: gutter + 25, y: mapBottom - 55 };
    const control = { x: width * 0.43, y: mapTop - 25 };
    const end = { x: width - gutter - 35, y: mapTop + mapHeight * 0.55 };
    const point = routePoint(progress, start, control, end);

    context.strokeStyle = "#c7c9c3";
    context.lineWidth = 1.5;
    context.setLineDash([5, 8]);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.quadraticCurveTo(control.x, control.y, end.x, end.y);
    context.stroke();

    context.strokeStyle = "#e4432d";
    context.lineWidth = 3;
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(start.x, start.y);
    for (let step = 0; step <= Math.max(1, progress * 80); step += 1) {
      const route = routePoint((step / 80), start, control, end);
      context.lineTo(route.x, route.y);
    }
    context.stroke();

    drawPackage(start.x, start.y, 25, false);
    drawPackage(end.x, end.y, 25, false);

    context.fillStyle = "#171817";
    context.font = "11px Arial, Helvetica, sans-serif";
    context.textBaseline = "alphabetic";
    context.fillText("ORIGIN", start.x - 20, start.y + 42);
    context.fillText("DELIVERED", end.x - 30, end.y + 42);

    context.save();
    context.translate(point.x, point.y);
    context.rotate(-0.1 + progress * 0.2);
    context.fillStyle = "#ffffff";
    context.strokeStyle = "#171817";
    context.lineWidth = 2;
    context.fillRect(-24, -15, 48, 30);
    context.strokeRect(-24, -15, 48, 30);
    context.fillStyle = "#e4432d";
    context.fillRect(-24, -15, 7, 30);
    context.restore();

    const labelX = Math.min(width - 185, point.x + 24);
    const labelY = Math.max(mapTop + 15, point.y - 48);
    context.fillStyle = "#171817";
    context.font = "bold 12px Arial, Helvetica, sans-serif";
    context.fillText(progress > 0.9 ? "Promise kept" : "In motion", labelX, labelY);
    context.fillStyle = "#777a76";
    context.font = "11px Arial, Helvetica, sans-serif";
    context.fillText("Every handoff, visible", labelX, labelY + 20);

    currentReadout.textContent = String(index + 1).padStart(2, "0");
  }

  function resizeCanvas() {
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewportWidth * pixelRatio);
    canvas.height = Math.round(viewportHeight * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawFrame(currentFrame);
  }

  function updateOnScroll() {
    const bounds = journey.getBoundingClientRect();
    const scrollableDistance = journey.offsetHeight - viewportHeight;
    const progress = scrollableDistance > 0
      ? Math.max(0, Math.min(1, -bounds.top / scrollableDistance))
      : 0;

    currentFrame = Math.round(progress * (frameCount - 1));
    scrollProgress.style.width = `${progress * 100}%`;
    header.classList.toggle("is-scrolled", window.scrollY > 12);
    drawFrame(currentFrame);
  }

  resizeCanvas();
  updateOnScroll();
  window.addEventListener("resize", resizeCanvas, { passive: true });
  if (!reducedMotion.matches) {
    window.addEventListener("scroll", updateOnScroll, { passive: true });
  } else {
    currentFrame = 36;
    drawFrame(currentFrame);
  }
})();
