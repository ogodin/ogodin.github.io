// Install before the PDF libraries load: Chrome can navigate on the very first drop.
(() => {
  function showError(text) {
    const status = document.getElementById("status");
    if (status) {
      status.classList.add("error");
      status.textContent = text;
    }
  }

  const ready = new Promise(resolve => {
    document.addEventListener("DOMContentLoaded", resolve, {once: true});
  }).then(() => import("./app.mjs")).catch(() => {
    showError(location.protocol === "file:"
      ? "Ouvrez CopySplitter2000 depuis son adresse web ou son serveur local pour charger les PDF."
      : "Le chargement de CopySplitter2000 a échoué. Rechargez la page.");
    return null;
  });

  async function open(file) {
    const app = await ready;
    if (app && file) await app.openFile(file);
  }
  document.addEventListener("change", event => {
    if (event.target.id === "file") open(event.target.files[0]);
  });

  function highlight(on) {
    document.getElementById("preview")?.classList.toggle("over", on);
  }
  function handleDrag(event) {
    const transfer = event.dataTransfer;
    const fileDrag = transfer.types.includes("Files") || transfer.files.length > 0;
    if (!fileDrag && !transfer.types.includes("text/uri-list")) return;

    event.preventDefault();
    if (event.type !== "drop") {
      transfer.dropEffect = "copy";
      highlight(fileDrag);
      return;
    }
    highlight(false);
    if (transfer.files.length === 1) {
      // Read the file during drop, while Chrome grants access to the drag data.
      open(transfer.files[0]);
    } else if (transfer.files.length > 1) {
      showError("Déposez un seul fichier PDF à la fois.");
    } else {
      showError("Pour ouvrir ce document, déposez le fichier PDF depuis votre ordinateur.");
    }
  }
  for (const type of ["dragenter", "dragover", "drop"]) {
    window.addEventListener(type, handleDrag, {capture: true, passive: false});
  }
  window.addEventListener("dragleave", event => {
    if (!event.relatedTarget) highlight(false);
  }, true);
})();
