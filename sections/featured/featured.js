window.ChildWearFeatured = (() => {
  let canvasContext = null;
  let animationFrame = 0;
  let offerTimer = 0;
  let stage = null;
  let listingPage = null;
  let reducedMotion = false;
  let dresses = null;
  let dots = null;
  let indexNumber = null;
  let catalog = null;
  let imageUrl = null;
  let productCopy = null;
  let translate = null;
  let formatNumber = null;
  let navigate = null;
  let currentLanguage = "en";
  let items = [];
  let carouselBase = 0;
  let lastFrame = 0;
  let carouselFrame = 0;
  let drag = null;
  let fling = 0;
  let autoWeight = 1;
  let front = 0;
  let hovered = -1;
  let suppressClick = false;
  const step = Math.PI * 2 / 10;
  const omega = step / 6;

  function start() {
    if (!carouselFrame && items.length) {
      carouselFrame = window.requestAnimationFrame(render);
    }
  }

  function radius() {
    return stage.clientWidth <= 680
      ? stage.clientWidth * .7
      : Math.min(stage.clientWidth * .35, 520);
  }

  function updateIndex(index) {
    const indexLabel = formatNumber(index + 1);
    indexNumber.textContent = currentLanguage === "bn" ? indexLabel.padStart(2, "০") : indexLabel.padStart(2, "0");
    dots.querySelectorAll(".featured-dot").forEach((dot, dotIndex) => {
      dot.classList.toggle("active", dotIndex === index);
    });
  }

  function setLanguage(language) {
    currentLanguage = language;
    updateIndex(front);
    items.forEach(({ button }) => {
      const product = catalog.products.find((item) => item.id === button.dataset.productId);
      const copy = productCopy(product);
      button.setAttribute("aria-label", `${copy.title}, ${copy.color}. ${translate("openProduct")}`);
    });
  }

  function openProductWithTransition(button, productId) {
    if (reducedMotion || typeof button.animate !== "function") {
      navigate({ product: productId });
      return;
    }

    const sourceImage = button.querySelector("img");
    if (!sourceImage) {
      navigate({ product: productId });
      return;
    }

    const sourceRect = sourceImage.getBoundingClientRect();
    const clone = sourceImage.cloneNode(true);
    clone.removeAttribute("alt");
    clone.setAttribute("aria-hidden", "true");
    clone.style.cssText = [
      "position:fixed",
      `left:${sourceRect.left}px`,
      `top:${sourceRect.top}px`,
      `width:${sourceRect.width}px`,
      `height:${sourceRect.height}px`,
      "z-index:10030",
      "margin:0",
      "object-fit:contain",
      "pointer-events:none",
      "transform-origin:center",
      "will-change:left,top,width,height,transform,opacity"
    ].join(";");
    document.body.append(clone);

    navigate({ product: productId });

    window.requestAnimationFrame(() => {
      const destinationImage = document.querySelector("#product-page .detail-image img");
      const destinationContainer = destinationImage?.closest(".detail-image");
      if (!destinationImage || !destinationContainer) {
        clone.remove();
        return;
      }

      const destinationRect = destinationImage.getBoundingClientRect();
      destinationContainer.classList.add("product-transition-target");

      const animation = clone.animate([
        {
          left: `${sourceRect.left}px`,
          top: `${sourceRect.top}px`,
          width: `${sourceRect.width}px`,
          height: `${sourceRect.height}px`,
          transform: "rotate(0deg) scale(1)",
          opacity: 1
        },
        {
          left: `${destinationRect.left}px`,
          top: `${destinationRect.top}px`,
          width: `${destinationRect.width}px`,
          height: `${destinationRect.height}px`,
          transform: "rotate(0deg) scale(1)",
          opacity: 1,
          offset: .82
        },
        {
          left: `${destinationRect.left}px`,
          top: `${destinationRect.top}px`,
          width: `${destinationRect.width}px`,
          height: `${destinationRect.height}px`,
          transform: "rotate(0deg) scale(1)",
          opacity: 1
        }
      ], {
        duration: 760,
        easing: "cubic-bezier(.22,.75,.18,1)",
        fill: "both"
      });

      const finish = () => {
        destinationContainer.classList.remove("product-transition-target");
        clone.remove();
      };
      animation.addEventListener("finish", finish, { once: true });
      animation.addEventListener("cancel", finish, { once: true });
    });
  }

  function createCarousel() {
    catalog.products.forEach((product, index) => {
      const copy = productCopy(product);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "featured-dress";
      button.setAttribute("aria-label", `${copy.title}, ${copy.color}. ${translate("openProduct")}`);
      button.dataset.productId = product.id;
      const image = document.createElement("img");
      image.src = imageUrl(product);
      image.alt = "";
      image.draggable = false;
      button.append(image);
      button.addEventListener("focus", () => {
        hovered = index;
        updateIndex(index);
      });
      button.addEventListener("blur", () => {
        hovered = -1;
        updateIndex(front);
      });
      button.addEventListener("click", (event) => {
        if (suppressClick) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick = false;
          return;
        }
        openProductWithTransition(button, product.id);
      });
      dresses.append(button);
      items.push({ button, index });

      const dot = document.createElement("span");
      dot.className = `featured-dot${index === 0 ? " active" : ""}`;
      dots.append(dot);
    });

    stage.addEventListener("pointerdown", beginDrag);
    stage.addEventListener("click", (event) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    }, true);
    window.addEventListener("pointermove", moveDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
  }

  function render(now) {
    carouselFrame = 0;
    if (listingPage.hidden || !items.length) return;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) {
      start();
      return;
    }
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .05) : 0;
    lastFrame = now;
    if (!drag) {
      if (Math.abs(fling) > .0005) {
        carouselBase += fling * Math.min(dt * 60, 3);
        fling *= Math.pow(.92, dt * 60);
        autoWeight = Math.max(0, autoWeight - dt * 1.25);
      } else {
        fling = 0;
        autoWeight = Math.min(1, autoWeight + dt * .8);
      }
      if (!reducedMotion) carouselBase += omega * dt * autoWeight;
    }

    let nextFront = 0;
    let frontDepth = -Infinity;
    items.forEach((item, index) => {
      const angle = carouselBase + index * step;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const depth = (1 + cosine) / 2;
      const x = radius() * sine;
      const y = height * .48 + (1 - depth) * height * .12 - height / 2;
      const scale = .69 + .31 * depth + .1 * Math.pow(depth, 6);
      const rotation = 9 * sine;
      const zIndex = Math.round(depth * 100) + 1;
      item.button.style.zIndex = String(zIndex);
      item.button.style.opacity = String(.58 + .42 * depth);
      item.button.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${scale}) rotate(${rotation}deg)`;
      if (cosine > frontDepth) {
        nextFront = index;
        frontDepth = cosine;
      }
    });
    if (nextFront !== front) {
      front = nextFront;
      if (hovered < 0) updateIndex(nextFront);
    }
    carouselFrame = window.requestAnimationFrame(render);
  }

  function beginDrag(event) {
    if (event.button !== 0 || event.target.closest("button:not(.featured-dress)")) return;
    drag = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocity: 0,
      moved: 0
    };
  }

  function moveDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const deltaX = event.clientX - drag.lastX;
    const now = performance.now();
    const deltaAngle = deltaX / Math.max(1, radius());
    carouselBase += deltaAngle;
    const frameDelta = Math.max((now - drag.lastTime) / 16.7, .35);
    drag.velocity = .6 * drag.velocity + .4 * (deltaAngle / frameDelta);
    drag.moved += Math.abs(deltaX);
    drag.lastX = event.clientX;
    drag.lastTime = now;
    if (drag.moved > 6 && !stage.classList.contains("dragging")) {
      stage.classList.add("dragging");
      stage.setPointerCapture(event.pointerId);
      suppressClick = true;
    }
  }

  function endDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.moved > 6) {
      fling = Math.max(-.12, Math.min(.12, drag.velocity));
      autoWeight = 0;
      window.setTimeout(() => { suppressClick = false; }, 120);
    }
    drag = null;
    stage.classList.remove("dragging");
  }

  function showRandomOffer() {
    if (reducedMotion || listingPage.hidden || !items.length) return;
    const offersContainer = document.getElementById("featured-offers");
    const offerKeys = ["winterOffer", "winterDiscount", "winterSeasonOffer"];
    const offerKey = offerKeys[Math.floor(Math.random() * offerKeys.length)];
    const target = items[Math.floor(Math.random() * items.length)].button;
    const stageBounds = stage.getBoundingClientRect();
    const targetBounds = target.getBoundingClientRect();
    const gap = 12;
    const label = document.createElement("span");
    label.className = "featured-offer";
    label.textContent = translate(offerKey);
    offersContainer.replaceChildren();
    offersContainer.append(label);

    const labelWidth = label.offsetWidth;
    const labelHeight = label.offsetHeight;
    const leftSpace = targetBounds.left - stageBounds.left;
    const rightSpace = stageBounds.right - targetBounds.right;
    let side = Math.random() < .5 ? "left" : "right";
    if (side === "left" && leftSpace < labelWidth + gap && rightSpace >= labelWidth + gap) side = "right";
    if (side === "right" && rightSpace < labelWidth + gap && leftSpace >= labelWidth + gap) side = "left";

    const maxLeft = Math.max(12, stage.clientWidth - labelWidth - 12);
    const proposedLeft = side === "right"
      ? targetBounds.right - stageBounds.left + gap
      : targetBounds.left - stageBounds.left - labelWidth - gap;
    const topLimit = Math.max(52, stage.clientHeight - labelHeight - 76);
    const proposedTop = targetBounds.top - stageBounds.top + targetBounds.height * .42 - labelHeight / 2;
    label.style.left = `${Math.max(12, Math.min(maxLeft, proposedLeft))}px`;
    label.style.top = `${Math.max(52, Math.min(topLimit, proposedTop))}px`;
    label.dataset.offerKey = offerKey;
  }

  function stopOfferPopups() {
    if (offerTimer) window.clearInterval(offerTimer);
    offerTimer = 0;
    const offersContainer = document.getElementById("featured-offers");
    if (offersContainer) offersContainer.replaceChildren();
  }

  function startOfferPopups() {
    stopOfferPopups();
    showRandomOffer();
    offerTimer = window.setInterval(showRandomOffer, 3000);
  }

  function play() {
    if (reducedMotion || listingPage.hidden || !canvasContext) {
      stopOfferPopups();
      return;
    }
    if (animationFrame) window.cancelAnimationFrame(animationFrame);

    const canvas = canvasContext.canvas;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvasContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    const bursts = [
      { at: 0, x: .24, y: .32, color: "#f0d199" },
      { at: 480, x: .73, y: .28, color: "#f49bb5" },
      { at: 960, x: .5, y: .42, color: "#a9d8e8" }
    ];
    const particles = [];
    const startedAt = performance.now();
    let nextBurst = 0;
    startOfferPopups();

    function animate(now) {
      const elapsed = now - startedAt;
      canvasContext.clearRect(0, 0, width, height);

      while (nextBurst < bursts.length && elapsed >= bursts[nextBurst].at) {
        const burst = bursts[nextBurst++];
        const x = width * burst.x;
        const y = height * burst.y;
        for (let index = 0; index < 56; index += 1) {
          const angle = Math.PI * 2 * index / 56;
          const speed = 56 + Math.random() * 78;
          particles.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: burst.color,
            bornAt: burst.at,
            lifetime: 1050 + Math.random() * 550,
            size: 1.8 + Math.random() * 2
          });
        }
      }

      const activeParticles = [];
      particles.forEach((particle) => {
        const age = elapsed - particle.bornAt;
        if (age >= particle.lifetime) return;
        activeParticles.push(particle);
        const seconds = age / 1000;
        const x = particle.x + particle.vx * seconds;
        const y = particle.y + particle.vy * seconds + 24 * seconds * seconds;
        canvasContext.globalAlpha = 1 - age / particle.lifetime;
        canvasContext.fillStyle = particle.color;
        canvasContext.beginPath();
        canvasContext.arc(x, y, particle.size, 0, Math.PI * 2);
        canvasContext.fill();
      });
      particles.length = 0;
      particles.push(...activeParticles);
      canvasContext.globalAlpha = 1;

      if (elapsed < bursts[bursts.length - 1].at + 1650 || particles.length) {
        animationFrame = window.requestAnimationFrame(animate);
      } else {
        canvasContext.clearRect(0, 0, width, height);
        animationFrame = 0;
      }
    }

    canvasContext.clearRect(0, 0, width, height);
    animationFrame = window.requestAnimationFrame(animate);
  }

  function initialize(options) {
    stage = options.stage;
    listingPage = options.listingPage;
    reducedMotion = options.reducedMotion;
    dresses = document.getElementById("featured-dresses");
    dots = document.getElementById("featured-dots");
    indexNumber = document.getElementById("featured-index-number");
    catalog = options.catalog;
    imageUrl = options.imageUrl;
    productCopy = options.productCopy;
    translate = options.translate;
    formatNumber = options.formatNumber;
    navigate = options.navigate;
    currentLanguage = options.language;
    createCarousel();

    const canvas = document.createElement("canvas");
    canvas.className = "featured-fireworks";
    canvas.setAttribute("aria-hidden", "true");
    stage.append(canvas);
    canvasContext = canvas.getContext("2d");
    if (!canvasContext) {
      console.error("Could not create the featured fireworks canvas context.");
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !listingPage.hidden) {
        play();
      } else {
        stopOfferPopups();
      }
    }, { threshold: .2 });
    observer.observe(stage);
  }

  return { initialize, setLanguage, start };
})();
