/* Icons & Icon Buttons demo behaviour: gallery selection, the 4x inspector,
   toolbar toggles, glyph button readouts, the large bevel and Control Strip
   tiles. All artwork is static files; this script only switches state. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- gallery selection helpers ---------- */
  function select(group, tile) {
    group.forEach(t => {
      const on = t === tile;
      t.classList.toggle("sel", on);
      t.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function relPath(src) {
    if (src.startsWith("../../")) return src.slice(6);
    return "demo/platinum-ui/" + src;
  }

  /* ---------- 32px gallery -> inspector ---------- */
  const appTiles = $$("#ic-gallery32 .ic-tile");
  const zoomImg = $("#ic-zoom-img"), at32 = $("#ic-at32"), at16 = $("#ic-at16");
  const nameEl = $("#ic-name"), sizeEl = $("#ic-size"), pathEl = $("#ic-path");
  function inspect(tile) {
    const src = tile.dataset.src;
    const size = Number(tile.dataset.size) || 32;
    const zoom = size === 32 ? 128 : 64;
    zoomImg.src = src;
    zoomImg.width = zoom;
    zoomImg.height = zoom;
    zoomImg.alt = tile.dataset.name + " at 4×";
    at32.src = src;
    at16.src = src;
    nameEl.textContent = tile.dataset.name;
    sizeEl.textContent = size + " × " + size + " pixels";
    pathEl.textContent = relPath(src);
  }
  appTiles.forEach(t => t.addEventListener("click", () => {
    select(appTiles, t);
    inspect(t);
  }));
  if (appTiles.length) {
    select(appTiles, appTiles[0]);
    inspect(appTiles[0]);
  }

  /* ---------- 16px gallery -> readout ---------- */
  const miniTiles = $$("#ic-gallery16 .ic-tile");
  const miniOut = $("#ic-mini-readout");
  function showMini(tile) {
    const name = document.createElement("b");
    name.textContent = tile.dataset.name;
    miniOut.replaceChildren(
      document.createTextNode("Selected: "),
      name,
      document.createTextNode(" — " + tile.dataset.size + " × " + tile.dataset.size + " · " + tile.dataset.note)
    );
  }
  miniTiles.forEach(t => t.addEventListener("click", () => {
    select(miniTiles, t);
    showMini(t);
  }));
  if (miniTiles.length) {
    select(miniTiles, miniTiles[0]);
    showMini(miniTiles[0]);
  }

  /* ---------- toolbar: plain actions and aria-pressed toggles ---------- */
  const tbOut = $("#ic-toolbar-readout");
  function bold(text) {
    const b = document.createElement("b");
    b.textContent = text;
    return b;
  }
  $$(".ic-toolbar .ic-tool").forEach(b => {
    if (b.disabled) return;
    b.addEventListener("click", () => {
      if (b.hasAttribute("data-toggle")) {
        const on = b.getAttribute("aria-pressed") === "true";
        b.setAttribute("aria-pressed", on ? "false" : "true");
        tbOut.replaceChildren(
          document.createTextNode("Toggled "),
          bold(b.dataset.toggle),
          document.createTextNode(on ? " off." : " on.")
        );
      } else if (b.dataset.act) {
        tbOut.replaceChildren(document.createTextNode("Picked: "), bold(b.dataset.act));
      }
    });
  });

  /* ---------- icon push buttons and compact glyph buttons ---------- */
  const btnOut = $("#ic-btn-readout");
  $$("#ic-btn-row [data-act]").forEach(b => {
    b.addEventListener("click", () => {
      btnOut.replaceChildren(document.createTextNode("Picked: "), bold(b.dataset.act));
    });
  });

  /* ---------- 30px glyph buttons ---------- */
  const glyphOut = $("#ic-glyph-readout");
  $$("#ic-glyph-row [data-act]").forEach(b => {
    b.addEventListener("click", () => {
      glyphOut.replaceChildren(document.createTextNode("Picked: "), bold(b.dataset.act));
    });
  });

  /* ---------- large bevel button ---------- */
  const big = $("#ic-big"), bigOut = $("#ic-big-readout");
  let bigTimer = 0;
  big.addEventListener("click", () => {
    big.classList.add("open");
    bigOut.replaceChildren(
      document.createTextNode("Restarting… "),
      bold("Restart Now"),
      document.createTextNode(" (demo only — nothing restarts).")
    );
    clearTimeout(bigTimer);
    bigTimer = setTimeout(() => big.classList.remove("open"), 900);
  });

  /* ---------- Control Strip tiles ---------- */
  const csOut = $("#ic-cs-readout");
  $$(".ic-cstrip .cs-mod").forEach(b => {
    b.addEventListener("click", () => {
      csOut.replaceChildren(
        document.createTextNode("Module: "),
        bold(b.dataset.act),
        document.createTextNode(" — its menu would hang from the tile's separator.")
      );
    });
  });
})();
