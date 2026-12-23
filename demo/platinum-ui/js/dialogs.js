(function () {
  "use strict";
  const $ = s => document.querySelector(s);

  /* movable alert: default ring on Delete, first click arms the red face */
  const delBtn = $("#alert-delete"), cancelBtn = $("#alert-cancel");
  const alertOut = $("#alert-readout"), alertBody = $("#alert-body");
  let alertState = "idle", alertTimer = 0;
  function resetAlert(msg) {
    clearTimeout(alertTimer);
    alertState = "idle";
    delBtn.classList.remove("armed");
    delBtn.classList.add("default");
    delBtn.textContent = "Delete";
    alertBody.textContent = "Its disk and snapshots will be removed. This cannot be undone.";
    alertOut.textContent = msg || "Delete asks twice: the first click arms the red face, the second deletes.";
  }
  delBtn.addEventListener("click", () => {
    if (alertState === "idle") {
      alertState = "armed";
      delBtn.classList.remove("default");
      delBtn.classList.add("armed");
      delBtn.textContent = "Click Again";
      alertBody.textContent = "Click Delete again to confirm. The VM and its disk will be removed.";
      alertOut.textContent = "Armed: click again within 4 seconds.";
      alertTimer = setTimeout(() => resetAlert(), 4000);
    } else {
      resetAlert("VM “demo” deleted (demo only — nothing was removed).");
    }
  });
  cancelBtn.addEventListener("click", () => resetAlert("Cancelled: nothing was deleted."));

  /* modal dialog on a veil; dialog.js keeps Tab inside, this keeps Return and Escape */
  const veil = $("#rename-veil"), openBtn = $("#open-rename"), input = $("#rename-input");
  const status = $("#rename-status"), ok = $("#rename-ok"), cancel = $("#rename-cancel");
  const renameOut = $("#rename-readout");
  let currentName = "demo";

  function openDialog() {
    input.value = currentName;
    status.textContent = "The name is used for SSH login.";
    status.classList.remove("err");
    veil.classList.add("on");
    veil.setAttribute("aria-hidden", "false");
    input.focus();
    input.select();
  }
  function closeDialog() {
    veil.classList.remove("on");
    veil.setAttribute("aria-hidden", "true");
    openBtn.focus();
  }
  function submit() {
    const v = input.value.trim();
    if (!v) {
      status.textContent = "A VM needs a name.";
      status.classList.add("err");
      input.focus();
      return;
    }
    if (!/^[a-z0-9-]+$/i.test(v)) {
      status.textContent = "Use letters, digits and dashes only.";
      status.classList.add("err");
      input.focus();
      return;
    }
    currentName = v;
    const b = document.createElement("b");
    b.textContent = v;
    renameOut.replaceChildren("VM name: ", b, " (renamed in this demo only)");
    closeDialog();
  }
  openBtn.addEventListener("click", openDialog);
  cancel.addEventListener("click", closeDialog);
  ok.addEventListener("click", submit);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); submit(); }
  });
  veil.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(); }
  });

  /* OS 9 notices: close removes one, collapse folds it to its strip */
  document.querySelectorAll("#notices .notice").forEach(n => {
    n.querySelector("[data-close]").addEventListener("click", () => n.remove());
    const shade = n.querySelector("[data-shade]");
    shade.addEventListener("click", () => {
      const folded = n.classList.toggle("collapsed");
      shade.setAttribute("aria-expanded", folded ? "false" : "true");
      shade.setAttribute("aria-label", folded ? "Expand notice" : "Collapse notice");
    });
  });

  /* Stickies: close removes the note, collapse folds the text away */
  document.querySelectorAll(".sticky-window").forEach(n => {
    n.querySelector(".sbox.close").addEventListener("click", () => n.remove());
    n.querySelector(".sbox.collapse").addEventListener("click", () => n.classList.toggle("collapsed"));
  });
})();
