(() => {
  const main = document.getElementById("site-main");
  const sectionFiles = [
    ["listing", "sections/listing/listing.html"],
    ["featured", "sections/featured/featured.html"],
    ["collection", "sections/collection/collection.html"],
    ["product", "sections/product/product.html"],
    ["checkout", "sections/checkout/checkout.html"],
    ["confirmation", "sections/confirmation/confirmation.html"],
    ["loadError", "sections/shared/load-error.html"]
  ];

  async function fetchSection([name, path]) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status}).`);
    return [name, await response.text()];
  }

  function createFragment(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup.trim();
    return template.content;
  }

  function loadScript(path) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = path;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Could not load ${path}.`));
      document.body.append(script);
    });
  }

  async function loadSections() {
    const fragments = Object.fromEntries(await Promise.all(sectionFiles.map(fetchSection)));
    main.replaceChildren(createFragment(fragments.listing));

    ["featured", "collection"].forEach((name) => {
      const slot = main.querySelector(`[data-section-slot="${name}"]`);
      if (!slot) throw new Error(`The listing layout is missing the ${name} section slot.`);
      slot.replaceWith(createFragment(fragments[name]));
    });

    ["product", "checkout", "confirmation", "loadError"].forEach((name) => {
      main.append(createFragment(fragments[name]));
    });

    await loadScript("sections/featured/featured.js");
    await loadScript("scripts/app.js");
    main.setAttribute("aria-busy", "false");
  }

  loadSections().catch((error) => {
    console.error("Could not load the website sections.", error);
    const message = document.createElement("p");
    message.textContent = "The website sections could not be loaded. Start the site with server.ps1 and refresh.";
    const errorSection = document.createElement("section");
    errorSection.className = "load-error";
    errorSection.setAttribute("role", "alert");
    errorSection.append(message);
    main.replaceChildren(errorSection);
    main.setAttribute("aria-busy", "false");
  });
})();
