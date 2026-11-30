import { getDocument, GlobalWorkerOptions } from "./vendor/pdf.min.mjs";

GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;
const $ = id => document.getElementById(id);
let lot = null;
let busy = false;
let current = 0; // Zero-based page in the original document.
let sequence = 0;
let renderTask = null;

const copyIndex = () => Math.floor(current / lot.size);
const copyCount = () => Math.ceil(lot.total / lot.size);
const startOf = index => index * lot.size;
const endOf = index => Math.min(startOf(index + 1), lot.total); // Exclusive.

function message(text = "", error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}
function lock(value) {
  busy = value;
  for (const id of ["file", "per-copy", "rotate", "copy", "name", "roster"]) $(id).disabled = value;
  refreshButtons();
}
function refreshButtons() {
  for (const id of ["single", "zip"]) $(id).disabled = busy || !lot || !$("per-copy").validity.valid;
  $("prev").disabled = busy || !lot || current === 0;
  $("next").disabled = busy || !lot || current >= lot.total - 1;
}
function copyLabel(i) {
  const first = startOf(i) + 1, last = endOf(i);
  const range = first === last ? 'p. ' + first : 'p. ' + first + '–' + last;
  return (lot.names[i]?.trim() || 'Copie ' + (i + 1)) + ' · ' + range;
}
function populateCopies() {
  const options = document.createDocumentFragment();
  for (let i = 0; i < copyCount(); i++) options.append(new Option(copyLabel(i), i));
  $("copy").replaceChildren(options);
  const n = copyCount();
  const remainder = lot.total % lot.size;
  $("summary").textContent = n + (n === 1 ? ' copie à télécharger.' : ' copies à télécharger.')
    + (remainder ? ' La dernière contient ' + remainder + (remainder === 1 ? ' page.' : ' pages.') : '');
  $("count").textContent = lot.total + (lot.total === 1 ? ' page' : ' pages') + ' · ' + n + (n === 1 ? ' copie' : ' copies');
}
function navigate(index) {
  current = index;
  const i = copyIndex();
  $("copy").value = String(i);
  $("name").value = lot.names[i] || "";
  $("page-number").textContent = 'Page ' + (current - startOf(i) + 1) + ' sur ' + (endOf(i) - startOf(i)) + ' · Original ' + (current + 1) + '/' + lot.total;
  refreshButtons();
  previewPage();
}
async function previewPage() {
  const id = ++sequence;
  if (renderTask) renderTask.cancel();
  renderTask = null;
  $("page").hidden = true;
  $("render-error").hidden = true;
  try {
    const page = await lot.view.getPage(current + 1);
    if (id !== sequence) return;
    const rotation = (page.rotate + ($("rotate").checked ? 180 : 0)) % 360;
    const base = page.getViewport({scale: 1, rotation});
    const viewport = page.getViewport({scale: Math.min(2, 1800 / Math.max(base.width, base.height)), rotation});
    // Render to a new canvas so a cancelled render cannot overwrite the next page.
    const canvas = document.createElement('canvas');
    canvas.id = 'page';
    canvas.setAttribute('aria-label', 'Aperçu de la page ' + (current + 1));
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    renderTask = page.render({canvasContext: canvas.getContext('2d'), viewport});
    await renderTask.promise;
    if (id !== sequence) return;
    $("page").replaceWith(canvas);
    page.cleanup();
  } catch {
    if (id !== sequence) return;
    $("render-error").textContent = "Impossible d’afficher cette page du PDF.";
    $("render-error").hidden = false;
  } finally {
    if (id === sequence) renderTask = null;
  }
}
export async function openFile(file) {
  if (!file || busy) return;
  lock(true);
  message("Ouverture du PDF…");
  let loading;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const source = await PDFLib.PDFDocument.load(bytes, {updateMetadata: false});
    loading = getDocument({data: bytes.slice(), isEvalSupported: false,
      cMapUrl: new URL("./vendor/cmaps/", import.meta.url).href, cMapPacked: true,
      standardFontDataUrl: new URL("./vendor/standard_fonts/", import.meta.url).href});
    const view = await loading.promise;
    if (!view.numPages || view.numPages !== source.getPageCount()) throw new Error("pages");
    ++sequence;
    renderTask?.cancel();
    renderTask = null;
    const previous = lot;
    const size = $("per-copy").validity.valid ? $("per-copy").valueAsNumber : 1;
    $("per-copy").value = size;
    lot = {source, view, total: view.numPages, size, names: [], filename: file.name};
    loading = null;
    if (previous) await previous.view.destroy();
    $("filename").textContent = file.name;
    $("pick-label").textContent = "Changer de PDF…";
    $("empty").hidden = true;
    $("loaded").hidden = false;
    populateCopies();
    navigate(0);
    message();
  } catch (err) {
    if (loading) await loading.destroy().catch(() => {});
    const encrypted = /password|encrypt/i.test(String(err));
    message(encrypted ? "Ce PDF est protégé. Ouvrez une version déverrouillée." : "Impossible d’ouvrir ce document. Choisissez un PDF valide.", true);
  } finally {
    $("file").value = "";
    lock(false);
  }
}
function regroup() {
  refreshButtons();
  if (!$("per-copy").validity.valid) {
    message("Indiquez un nombre entier de pages compris entre 1 et 999999.", true);
    return;
  }
  if (!lot || busy) return;
  if ($("per-copy").valueAsNumber === lot.size) { message(); return; }
  const hasNames = lot.names.some(name => name?.trim());
  if (hasNames && !window.confirm("Modifier le découpage effacera les noms associés aux copies. Continuer ?")) {
    $("per-copy").value = lot.size;
    refreshButtons();
    return;
  }
  lot.size = $("per-copy").valueAsNumber;
  lot.names = [];
  populateCopies();
  navigate(current);
  message();
}
function filenames() {
  const used = new Set();
  return Array.from({length: copyCount()}, (_, i) => {
    let name = (lot.names[i] || '').normalize('NFC').trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/gu, '_')
      .replace(/^[. ]+|[. ]+$/gu, '');
    // Leave room for a suffix and extension even for multibyte filenames.
    name = Array.from(name).slice(0, 60).join('') || 'Copie ' + (i + 1);
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) name = '_' + name;
    let stem = name, suffix = 2;
    while (used.has(stem.toLowerCase())) stem = name + ' (' + suffix++ + ')';
    used.add(stem.toLowerCase());
    return stem + '.pdf';
  });
}
async function makeCopy(index) {
  const out = await PDFLib.PDFDocument.create();
  const pages = Array.from({length: endOf(index) - startOf(index)}, (_, j) => startOf(index) + j);
  for (const page of await out.copyPages(lot.source, pages)) {
    if ($("rotate").checked) page.setRotation(PDFLib.degrees((page.getRotation().angle + 180) % 360));
    out.addPage(page);
  }
  return out.save();
}
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], {type}));
  const link = Object.assign(document.createElement("a"), {href: url, download: name});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function exportCopies(all) {
  if (busy || !lot || !$("per-copy").validity.valid) return;
  lock(true);
  try {
    const names = filenames();
    if (all) {
      const files = Object.create(null);
      for (let i = 0; i < names.length; i++) {
        message('Préparation de la copie ' + (i + 1) + ' sur ' + names.length + '…');
        await new Promise(resolve => setTimeout(resolve, 0));
        files[names[i]] = await makeCopy(i);
      }
      download(fflate.zipSync(files, {level: 0}), 'copies-individuelles.zip', 'application/zip');
    } else {
      const i = copyIndex();
      download(await makeCopy(i), names[i], 'application/pdf');
    }
    message("Téléchargement lancé.");
  } catch {
    message("Le téléchargement a échoué. Essayez de télécharger une copie à la fois.", true);
  } finally { lock(false); }
}
$("per-copy").addEventListener("input", refreshButtons);
$("per-copy").addEventListener("change", regroup);
$("rotate").addEventListener("change", () => { if (lot) previewPage(); });
$("prev").addEventListener("click", () => navigate(current - 1));
$("next").addEventListener("click", () => navigate(current + 1));
$("copy").addEventListener("change", () => navigate(startOf(Number($("copy").value))));
$("name").addEventListener("input", () => {
  const i = copyIndex();
  lot.names[i] = $("name").value;
  $("copy").options[i].text = copyLabel(i);
});
$("roster").addEventListener("input", () => {
  const names = new Set($("roster").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  $("names").replaceChildren(...Array.from(names, name => new Option(name, name)));
});
$("single").addEventListener("click", () => exportCopies(false));
$("zip").addEventListener("click", () => exportCopies(true));
