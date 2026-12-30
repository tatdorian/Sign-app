// Application de Signature de Documents

// Configuration pdf.js : le worker doit correspondre exactement à la version du CDN
pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// ==============================================
// ETAT GLOBAL
// ==============================================
const state = {
    uploadedFile: null,
    uploadedFileType: null,
    signatureData: null,
    parapheData: null,
    isDrawing: false,
    isDrawingParaphe: false,
    pdfDoc: null,
    originalPdfBytes: null,
    signatureScale: 1,
    totalPages: 1,
    currentPage: 1,
    signaturePage: 1,
    paraphePosition: { x: 50, y: 50 },
    paraphePage: 1,
    signatureHistory: [],  // historique pour undo signature
    parapheHistory: [],    // historique pour undo paraphe
    previewVisible: false,
    // Outils par cible: 'pen' | 'highlighter' | 'eraser'
    signatureTool: 'pen',
    parapheTool: 'pen',
    // Texte extrait du PDF par page (pour l'édition inline du texte existant)
    pageTextRuns: {}
};

// ==============================================
// ELEMENTS DOM
// ==============================================
const fileInput = document.getElementById('file-input');
const fileInfo = document.getElementById('file-info');
const documentPreview = document.getElementById('document-preview');
const signatureSection = document.getElementById('signature-section');
const parapheSection = document.getElementById('paraphe-section');
const actionsSection = document.getElementById('actions-section');

const signatureCanvas = document.getElementById('signature-canvas');
const ctx = signatureCanvas.getContext('2d');
const clearBtn = document.getElementById('clear-signature');
const undoSignatureBtn = document.getElementById('undo-signature');
const colorInput = document.getElementById('signature-color');
const widthInput = document.getElementById('signature-width');

const parapheCanvas = document.getElementById('paraphe-canvas');
const ctxParaphe = parapheCanvas ? parapheCanvas.getContext('2d') : null;
const clearParapheBtn = document.getElementById('clear-paraphe');
const undoParapheBtn = document.getElementById('undo-paraphe');
const parapheColorInput = document.getElementById('paraphe-color');
const parapheWidthInput = document.getElementById('paraphe-width');

const downloadBtn = document.getElementById('download-btn');

// Configuration du canvas
ctx.lineJoin = 'round';
ctx.lineCap = 'round';

if (ctxParaphe) {
    ctxParaphe.lineJoin = 'round';
    ctxParaphe.lineCap = 'round';
}

// ==============================================
// DETECTION MOBILE
// ==============================================
function isMobile() {
    return window.innerWidth <= 768 || ('ontouchstart' in window);
}

function isPhone() {
    return window.innerWidth <= 480;
}

// ==============================================
// OUTILS DE DESSIN: stylo, surligneur, gomme
// ==============================================
function applyToolStyle(context, tool, color, width) {
    context.save();
    context.lineJoin = 'round';
    context.lineCap = 'round';
    if (tool === 'eraser') {
        context.globalCompositeOperation = 'destination-out';
        context.strokeStyle = 'rgba(0,0,0,1)';
        context.globalAlpha = 1;
        context.lineWidth = Math.max(width * 3, 8);
    } else if (tool === 'highlighter') {
        context.globalCompositeOperation = 'source-over';
        context.strokeStyle = color;
        context.globalAlpha = 0.35;
        context.lineWidth = Math.max(width * 4, 12);
        context.lineCap = 'square';
        context.lineJoin = 'miter';
    } else {
        context.globalCompositeOperation = 'source-over';
        context.strokeStyle = color;
        context.globalAlpha = 1;
        context.lineWidth = width;
    }
}

function resetToolStyle(context) {
    context.restore();
}

// Indicateur de curseur selon l'outil
function updateCanvasCursor(canvas, tool) {
    if (!canvas) return;
    if (tool === 'eraser') canvas.style.cursor = 'cell';
    else if (tool === 'highlighter') canvas.style.cursor = 'crosshair';
    else canvas.style.cursor = 'crosshair';
}

// ==============================================
// CANVAS RESPONSIVE
// ==============================================
let resizeTimeout;
function resizeCanvas() {
    const container = signatureCanvas.parentElement;
    if (!container) return;
    const containerWidth = container.clientWidth - (isPhone() ? 28 : 40);

    const dpr = canvasDensity();
    if (isMobile()) {
        signatureCanvas.width = Math.round(Math.max(200, containerWidth) * dpr);
        signatureCanvas.height = Math.round((isPhone() ? 220 : 240) * dpr);
        if (parapheCanvas) {
            parapheCanvas.width = Math.round(Math.max(200, containerWidth) * dpr);
            parapheCanvas.height = Math.round((isPhone() ? 160 : 180) * dpr);
        }
    } else {
        // Le canvas occupe toute la largeur (CSS) : le dessiner à sa taille
        // réelle affichée, au format 3:1 (signature) et 8:3 (paraphe)
        const sw = Math.max(300, signatureCanvas.getBoundingClientRect().width || 600);
        signatureCanvas.width = Math.round(sw * dpr);
        signatureCanvas.height = Math.round(sw / 3 * dpr);
        if (parapheCanvas) {
            const pw = Math.max(240, parapheCanvas.getBoundingClientRect().width || 400);
            parapheCanvas.width = Math.round(pw * dpr);
            parapheCanvas.height = Math.round(pw * 3 / 8 * dpr);
        }
    }

    // Reconfigurer apres resize
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (ctxParaphe) {
        ctxParaphe.lineJoin = 'round';
        ctxParaphe.lineCap = 'round';
    }

    // Redessiner la signature si elle existe
    if (state.signatureData) {
        const img = new Image();
        img.onload = () => {
            ctx.drawImage(img, 0, 0, signatureCanvas.width, signatureCanvas.height);
        };
        img.src = state.signatureData;
    }
    if (state.parapheData && ctxParaphe) {
        const img = new Image();
        img.onload = () => {
            ctxParaphe.drawImage(img, 0, 0, parapheCanvas.width, parapheCanvas.height);
        };
        img.src = state.parapheData;
    }

    // Adapter la taille par defaut de la signature sur mobile
    if (isPhone() && currentSignatureWidth > 120) {
        currentSignatureWidth = 100;
        if (signatureSizeSlider) signatureSizeSlider.value = currentSignatureWidth;
        if (sizeValueDisplay) sizeValueDisplay.textContent = `${currentSignatureWidth}px`;
    }
}

window.addEventListener('load', resizeCanvas);
// Section signature affichée après coup (largeur 0 au chargement) :
// redimensionner dès que le canvas prend sa vraie taille à l'écran
if (typeof ResizeObserver !== 'undefined') {
    let lastSigW = 0;
    new ResizeObserver(entries => {
        const w = Math.round(entries[0].contentRect.width);
        if (w > 0 && Math.abs(w - lastSigW) > 2) {
            lastSigW = w;
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(resizeCanvas, 60);
        }
    }).observe(signatureCanvas);
}
window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(resizeCanvas, 150);
});

// Gestion changement d'orientation
window.addEventListener('orientationchange', () => {
    setTimeout(resizeCanvas, 300);
});

// ==============================================
// UPLOAD DE FICHIER
// ==============================================
fileInput.addEventListener('change', handleFileUpload);

const dropZone = document.getElementById('drop-zone');

['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, preventDefaults, false);
    document.body.addEventListener(eventName, preventDefaults, false);
});

function preventDefaults(e) {
    e.preventDefault();
    e.stopPropagation();
}

['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.classList.add('dragover'), false);
});

['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.classList.remove('dragover'), false);
});

dropZone.addEventListener('drop', handleDrop, false);

function handleDrop(e) {
    const files = e.dataTransfer.files;
    if (files.length > 0) {
        const file = files[0];
        if (file.type === 'application/pdf' || file.type.startsWith('image/')) {
            handleFileUpload({ target: { files: [file] } });
        } else {
            alert('Veuillez deposer un fichier PDF ou une image (JPG, PNG)');
        }
    }
}

// "Parcourir" déclenche le sélecteur de fichier — le click du bouton
// remonte à dropZone, donc on gère tout ici (pas de double déclenchement).
dropZone.addEventListener('click', (e) => {
    // Ignorer les clics qui viennent d'éléments interactifs internes
    // autres que le bouton de navigation (swatches, sliders…)
    fileInput.click();
});
const browseBtn = document.getElementById('browse-btn');
if (browseBtn) {
    browseBtn.addEventListener('click', (e) => {
        e.stopPropagation(); // évite le double déclenchement via dropZone
        fileInput.click();
    });
}

async function handleFileUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    showLoader();

    try {
        state.uploadedFile = file;
        fileInfo.textContent = `Fichier: ${file.name}`;

        if (currentView === 'signature') {
            // Reset overlays position for new document (service Signature)
            const signatureOverlay = document.getElementById('signature-overlay');
            const parapheOverlay = document.getElementById('paraphe-overlay');
            const sigPreview = document.getElementById('signature-preview');
            const parPreview = document.getElementById('paraphe-preview');

            if (signatureOverlay) signatureOverlay.style.display = 'none';
            if (parapheOverlay) parapheOverlay.style.display = 'none';

            if (sigPreview) {
                sigPreview.style.left = '';
                sigPreview.style.top = '';
            }
            if (parPreview) {
                parPreview.style.left = '';
                parPreview.style.top = '';
            }

            removeParapheClones();
            removeSignatureClones();
        } else if (currentView === 'editor') {
            // Nouveau document dans l'éditeur : purger les éléments d'édition
            if (typeof resetEditor === 'function') resetEditor();
        }

        // Vider le contenu precedent (garder les overlays)
        const children = Array.from(documentPreview.children);
        children.forEach(child => {
            if (child.id !== 'signature-overlay' && child.id !== 'paraphe-overlay' && child.id !== 'editor-overlay') {
                child.remove();
            }
        });

        if (file.type === 'application/pdf') {
            state.uploadedFileType = 'pdf';
            await loadPDF(file);
        } else if (file.type.startsWith('image/')) {
            state.uploadedFileType = 'image';
            await loadImage(file);
        }

        // Document chargé : appliquer la visibilité selon le service actif
        documentLoaded = true;

        const sizeControl = document.getElementById('signature-size-control');
        if (sizeControl) sizeControl.style.display = 'block';

        const placementControl = document.getElementById('sig-placement-control');
        if (placementControl) placementControl.style.display = 'flex';

        // Afficher toolbar
        const toolbar = document.getElementById('doc-toolbar');
        if (toolbar) toolbar.style.display = 'flex';

        applyView();

        // Afficher page selector si multi-pages

        // Si une signature/paraphe cache existe, l'afficher
        setTimeout(() => {
            if (state.signatureData) showSignatureOnDocument();
            if (state.parapheData) showParapheOnDocument();
        }, 500);
    } catch (error) {
        console.error('Erreur chargement fichier:', error);
        alert('Erreur lors du chargement: ' + error.message);
    } finally {
        hideLoader();
    }
}

// ==============================================
// NOUVEAU DOCUMENT
// ==============================================
const newDocBtn = document.getElementById('new-doc-btn');
if (newDocBtn) {
    newDocBtn.addEventListener('click', () => {
        // Reset document state mais garder signature/paraphe
        state.uploadedFile = null;
        state.uploadedFileType = null;
        state.pdfDoc = null;
        state.originalPdfBytes = null;
        state.totalPages = 1;
        state.currentPage = 1;
        state.signaturePage = 1;

        // Reset des calques du service actif uniquement (documents séparés)
        if (currentView === 'signature') {
            const signatureOverlay = document.getElementById('signature-overlay');
            const parapheOverlay = document.getElementById('paraphe-overlay');
            const sigPreview = document.getElementById('signature-preview');
            const parPreview = document.getElementById('paraphe-preview');

            if (signatureOverlay) signatureOverlay.style.display = 'none';
            if (parapheOverlay) parapheOverlay.style.display = 'none';
            if (sigPreview) {
                sigPreview.style.left = '';
                sigPreview.style.top = '';
            }
            if (parPreview) {
                parPreview.style.left = '';
                parPreview.style.top = '';
            }

            removeParapheClones();
            removeSignatureClones();
        } else if (typeof resetEditor === 'function') {
            resetEditor();
        }

        // Vider le preview
        const children = Array.from(documentPreview.children);
        children.forEach(child => {
            if (child.id !== 'signature-overlay' && child.id !== 'paraphe-overlay' && child.id !== 'editor-overlay') {
                child.remove();
            }
        });

        // Masquer les controls
        const sizeControl = document.getElementById('signature-size-control');
        const toolbar = document.getElementById('doc-toolbar');
        const placementControl = document.getElementById('sig-placement-control');
        if (sizeControl) sizeControl.style.display = 'none';
        if (toolbar) toolbar.style.display = 'none';
        if (placementControl) placementControl.style.display = 'none';

        // Remettre la zone d'upload visible
        dropZone.style.display = '';
        fileInput.value = '';
        fileInfo.textContent = 'PDF ou Image (JPG, PNG)';

        documentLoaded = false;
        state.pageTextRuns = {};
        if (typeof applyView === 'function') applyView();

        // Garder les sections signature/paraphe/actions visibles si signature existe
        if (!state.signatureData) {
            signatureSection.style.display = 'none';
            parapheSection.style.display = 'none';
            actionsSection.style.display = 'none';
        }
    });
}

// ==============================================
// LOADER
// ==============================================
function showLoader() {
    const loader = document.getElementById('loading-overlay');
    if (loader) loader.style.display = 'flex';
}

function hideLoader() {
    const loader = document.getElementById('loading-overlay');
    if (loader) loader.style.display = 'none';
}

// ==============================================
// CHARGEMENT PDF - RESPONSIVE
// ==============================================
async function loadPDF(file) {
    const arrayBuffer = await file.arrayBuffer();
    const arrayBufferCopy = arrayBuffer.slice(0);
    state.originalPdfBytes = arrayBufferCopy;

    const loadingTask = pdfjsLib.getDocument(arrayBuffer);
    const pdf = await loadingTask.promise;

    // Vider contenu precedent
    const children = Array.from(documentPreview.children);
    children.forEach(child => {
        if (child.id !== 'signature-overlay' && child.id !== 'paraphe-overlay' && child.id !== 'editor-overlay') {
            child.remove();
        }
    });

    const pagesContainer = document.createElement('div');
    pagesContainer.className = 'pdf-pages-container';
    pagesContainer.id = 'pdf-pages-container';

    const numPages = pdf.numPages;

    // Calculer le scale adaptatif base sur la largeur du conteneur
    const containerWidth = documentPreview.clientWidth || 800;
    const firstPage = await pdf.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    // Scale pour que la page rentre dans le conteneur, avec un minimum de 1.5 pour la qualite
    const fitScale = containerWidth / baseViewport.width;
    // Rendu à la densité réelle de l'écran (net sur téléphone), plafonné
    const renderScale = Math.min(4, Math.max(1.5, fitScale * Math.min(2, window.devicePixelRatio || 1)));
    state.renderScale = renderScale;
    state.pageViewports = {};

    state.pageTextRuns = {};

    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: renderScale });

        const pageContainer = document.createElement('div');
        pageContainer.className = 'pdf-page-container';
        pageContainer.dataset.pageNumber = pageNum;

        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        canvas.className = 'pdf-page-canvas';

        await page.render({
            canvasContext: context,
            viewport: viewport
        }).promise;
        state.pageViewports[pageNum] = { transform: viewport.transform.slice(), width: viewport.width, height: viewport.height };

        // Extraire le texte existant (positions en pixels canvas) pour l'édition inline
        try {
            const textContent = await page.getTextContent();
            const runs = [];
            const Util = pdfjsLib.Util;
            for (const item of textContent.items) {
                if (!item.str || !item.str.trim()) continue;
                const tx = Util.transform(viewport.transform, item.transform);
                const fontHeight = Math.hypot(tx[2], tx[3]);
                const left = tx[4];
                const top = tx[5] - fontHeight;
                const width = (item.width || 0) * viewport.scale;
                if (width < 1 || fontHeight < 1) continue;
                runs.push({
                    str: item.str, cx: left, cy: top, cw: width, ch: fontHeight,
                    // Métriques natives PDF (points, origine bas-gauche) pour
                    // réécrire exactement au même endroit / même taille
                    pdfX: item.transform[4],
                    pdfBaseline: item.transform[5],
                    pdfSize: Math.hypot(item.transform[2], item.transform[3]),
                    pdfW: item.width || 0
                });
            }
            state.pageTextRuns[pageNum] = runs;
        } catch (err) {
            console.warn('Extraction texte page ' + pageNum + ':', err);
            state.pageTextRuns[pageNum] = [];
        }

        const pageLabel = document.createElement('div');
        pageLabel.className = 'page-label';
        pageLabel.textContent = `Page ${pageNum} / ${numPages}`;

        // Canvas d'annotation par-dessus la page PDF
        const annotCanvas = document.createElement('canvas');
        annotCanvas.width = canvas.width;
        annotCanvas.height = canvas.height;
        annotCanvas.className = 'annotation-canvas';
        annotCanvas.dataset.page = pageNum;

        pageContainer.appendChild(canvas);
        pageContainer.appendChild(annotCanvas);
        pageContainer.appendChild(pageLabel);
        pagesContainer.appendChild(pageContainer);
    }

    documentPreview.insertBefore(pagesContainer, documentPreview.firstChild);

    // Positionner les overlays - couvrir toute la hauteur du document
    const signatureOverlay = document.getElementById('signature-overlay');
    const parapheOverlay = document.getElementById('paraphe-overlay');

    // Attendre que le layout soit calcule avant de mesurer la hauteur
    requestAnimationFrame(() => {
        const totalHeight = pagesContainer.scrollHeight || pagesContainer.offsetHeight;

        if (signatureOverlay) {
            signatureOverlay.style.position = 'absolute';
            signatureOverlay.style.top = '0';
            signatureOverlay.style.left = '0';
            signatureOverlay.style.width = '100%';
            signatureOverlay.style.height = `${totalHeight}px`;
            signatureOverlay.style.pointerEvents = 'none';
        }

        if (parapheOverlay) {
            parapheOverlay.style.position = 'absolute';
            parapheOverlay.style.top = '0';
            parapheOverlay.style.left = '0';
            parapheOverlay.style.width = '100%';
            parapheOverlay.style.height = `${totalHeight}px`;
            parapheOverlay.style.pointerEvents = 'none';
        }

        if (typeof syncEditorOverlayHeight === 'function') syncEditorOverlayHeight();
    });

    state.totalPages = numPages;
    state.currentPage = 1;

    // Mettre a jour l'info des pages
    const pageInfoDisplay = document.getElementById('page-info-display');
    if (pageInfoDisplay) {
        pageInfoDisplay.textContent = `${numPages} page${numPages > 1 ? 's' : ''}`;
    }

    console.log(`PDF charge: ${numPages} page(s)`);
}

// ==============================================
// CHARGEMENT IMAGE
// ==============================================
async function loadImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = document.createElement('img');
            img.src = e.target.result;
            img.style.maxWidth = '100%';

            documentPreview.insertBefore(img, documentPreview.firstChild);

            const signatureOverlay = document.getElementById('signature-overlay');
            const parapheOverlay = document.getElementById('paraphe-overlay');

            if (signatureOverlay) {
                signatureOverlay.style.position = 'absolute';
                signatureOverlay.style.top = '0';
                signatureOverlay.style.left = '0';
                signatureOverlay.style.width = '100%';
                signatureOverlay.style.pointerEvents = 'none';
            }

            if (parapheOverlay) {
                parapheOverlay.style.position = 'absolute';
                parapheOverlay.style.top = '0';
                parapheOverlay.style.left = '0';
                parapheOverlay.style.width = '100%';
                parapheOverlay.style.pointerEvents = 'none';
            }

            state.totalPages = 1;

            const pageInfoDisplay = document.getElementById('page-info-display');
            if (pageInfoDisplay) pageInfoDisplay.textContent = 'Image';

            resolve();
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// ==============================================
// STYLO « ENCRE » : tracé manuscrit à épaisseur variable
// Comme un vrai stylo : le trait s'affine quand la main accélère et
// s'épaissit quand elle ralentit (ou appuie, avec un stylet), les courbes
// sont lissées et la levée de plume s'effile. Surligneur et gomme gardent
// un trait régulier.
// ==============================================
function attachInkCanvas(canvas, context, opts) {
    let pts = [];            // points du trait en cours (px canvas)
    let drawing = false;
    let lastVel = 0;
    let pointerId = null;

    const toCanvas = (e) => {
        const rect = canvas.getBoundingClientRect();
        return {
            x: (e.clientX - rect.left) * (canvas.width / rect.width),
            y: (e.clientY - rect.top) * (canvas.height / rect.height),
            sx: canvas.width / rect.width   // px canvas par px écran
        };
    };

    // Largeurs du stylo (px canvas) à partir du réglage d'épaisseur
    const widths = (sx) => {
        const base = Math.max(1, opts.getWidth());
        return { min: (base * 0.28 + 0.3) * sx, max: (base * 1.75 + 1) * sx };
    };

    // Épaisseur d'un nouveau point : vitesse lissée (et pression d'un
    // stylet), légère influence de la direction comme une plume, et départ
    // effilé sur les premiers points
    const widthFor = (p, prev, e, W) => {
        const dt = Math.max(1, p.t - prev.t);
        const dx = p.x - prev.x, dy = p.y - prev.y;
        const v = Math.hypot(dx, dy) / p.sx / dt;   // px écran / ms
        lastVel = 0.8 * v + 0.2 * lastVel;
        let w = Math.max(W.max / (lastVel * 1.9 + 1), W.min);
        if (e && e.pointerType === 'pen' && e.pressure > 0 && e.pressure !== 0.5) {
            w = W.min + (W.max - W.min) * Math.pow(e.pressure, 0.75);
        }
        w *= 0.8 + 0.2 * Math.abs(Math.sin(Math.atan2(dy, dx) - Math.PI / 4));
        const ramp = Math.min(1, pts.length / 5);   // attaque de la plume
        w = W.min + (w - W.min) * (0.45 + 0.55 * ramp);
        // Pas de saut brusque d'un point à l'autre
        return prev.w * 0.4 + w * 0.6;
    };

    // Segment d'encre : points pleins rapprochés le long d'une courbe de
    // Bézier quadratique, l'épaisseur passant de w1 à w2
    const stamp = (x0, y0, cx, cy, x1, y1, w1, w2) => {
        const len = Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy);
        const n = Math.max(1, Math.ceil(len * 1.6));
        context.beginPath();
        for (let i = 0; i <= n; i++) {
            const t = i / n, u = 1 - t;
            const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
            const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
            const r = Math.max(0.35, (w1 + (w2 - w1) * t) / 2);
            context.moveTo(x + r, y);
            context.arc(x, y, r, 0, Math.PI * 2);
        }
        context.fill();
    };

    const inkSegment = () => {
        const n = pts.length;
        context.save();
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1;
        context.fillStyle = opts.getColor();
        if (n === 2) {
            const [a, b] = pts;
            const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            stamp(a.x, a.y, (a.x + m.x) / 2, (a.y + m.y) / 2, m.x, m.y, a.w, (a.w + b.w) / 2);
        } else if (n > 2) {
            const a = pts[n - 3], b = pts[n - 2], c = pts[n - 1];
            stamp((a.x + b.x) / 2, (a.y + b.y) / 2, b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2,
                (a.w + b.w) / 2, (b.w + c.w) / 2);
        }
        context.restore();
    };

    // Surligneur / gomme : trait régulier (comportement d'origine)
    const flatSegment = (a, b) => {
        applyToolStyle(context, opts.getTool(), opts.getColor(), opts.getWidth() * a.sx);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
        resetToolStyle(context);
    };

    const addPoint = (e) => {
        const c = toCanvas(e);
        const p = { x: c.x, y: c.y, sx: c.sx, t: e.timeStamp || performance.now() };
        const prev = pts[pts.length - 1];
        if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.6 * c.sx) return;   // bruit
        if (opts.getTool() !== 'pen') {
            p.w = 0;
            if (prev) flatSegment(prev, p);
            pts.push(p);
            return;
        }
        const W = widths(c.sx);
        p.w = prev ? widthFor(p, prev, e, W) : W.min * 1.3;
        pts.push(p);
        inkSegment();
    };

    canvas.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button > 0) return;
        e.preventDefault();
        if (drawing) return;
        drawing = true;
        pointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignoré */ }
        opts.onStart();
        pts = [];
        lastVel = 0;
        addPoint(e);
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!drawing || e.pointerId !== pointerId) return;
        e.preventDefault();
        // Événements groupés : tous les points réellement captés par l'écran
        const list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
        if (list && list.length) list.forEach(addPoint);
        else addPoint(e);
    });

    const end = (e) => {
        if (!drawing || (e && e.pointerId !== pointerId)) return;
        drawing = false;
        if (opts.getTool() === 'pen') {
            context.save();
            context.fillStyle = opts.getColor();
            if (pts.length === 1) {
                // Simple appui : un point d'encre
                const p = pts[0];
                context.beginPath();
                context.arc(p.x, p.y, Math.max(0.6, p.w * 0.55), 0, Math.PI * 2);
                context.fill();
            } else if (pts.length > 1) {
                // Levée de plume : la fin du trait s'effile
                const a = pts[pts.length - 2], b = pts[pts.length - 1];
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                stamp(mx, my, (mx + b.x) / 2, (my + b.y) / 2, b.x, b.y, (a.w + b.w) / 2, b.w * 0.3);
            }
            context.restore();
        }
        pts = [];
        opts.onEnd();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
}

// Densité d'affichage : le canvas est dessiné à la résolution réelle de
// l'écran (2× ou 3× sur téléphone) pour un trait net, y compris dans le PDF
function canvasDensity() {
    return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
}

// ==============================================
// DESSIN DE LA SIGNATURE (avec undo)
// ==============================================
attachInkCanvas(signatureCanvas, ctx, {
    getTool: () => state.signatureTool,
    getColor: () => colorInput.value,
    getWidth: () => (isMobile() ? Math.max(parseInt(widthInput.value), 2) : parseInt(widthInput.value)),
    onStart: () => { state.signatureHistory.push(signatureCanvas.toDataURL()); state.isDrawing = true; },
    onEnd: () => {
        state.isDrawing = false;
        state.signatureData = signatureCanvas.toDataURL();
        showSignatureOnDocument();
    }
});

// Undo signature
if (undoSignatureBtn) {
    undoSignatureBtn.addEventListener('click', () => {
        if (state.signatureHistory.length > 0) {
            const lastState = state.signatureHistory.pop();
            const img = new Image();
            img.onload = () => {
                ctx.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
                ctx.drawImage(img, 0, 0);
                state.signatureData = signatureCanvas.toDataURL();
                // Verifier si le canvas est vide
                const pixels = ctx.getImageData(0, 0, signatureCanvas.width, signatureCanvas.height).data;
                const hasContent = pixels.some((val, i) => i % 4 === 3 && val > 0);
                if (!hasContent) {
                    state.signatureData = null;
                    const overlay = document.getElementById('signature-overlay');
                    if (overlay) overlay.style.display = 'none';
                } else {
                    showSignatureOnDocument();
                }
            };
            img.src = lastState;
        } else {
            ctx.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
            state.signatureData = null;
            const overlay = document.getElementById('signature-overlay');
            if (overlay) overlay.style.display = 'none';
        }
    });
}

// Effacer la signature
clearBtn.addEventListener('click', () => {
    ctx.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
    state.signatureData = null;
    state.signatureHistory = [];
    const signatureOverlay = document.getElementById('signature-overlay');
    if (signatureOverlay) signatureOverlay.style.display = 'none';
    removeSignatureClones();
});

// ==============================================
// AFFICHER LA SIGNATURE SUR LE DOCUMENT
// ==============================================
function showSignatureOnDocument() {
    const signaturePreview = document.getElementById('signature-preview');
    const signatureOverlay = document.getElementById('signature-overlay');

    if (state.signatureData && signaturePreview && signatureOverlay) {
        signaturePreview.src = state.signatureData;
        signaturePreview.onload = () => {
            const _sy = window.scrollY;
            signatureOverlay.style.display = 'block';
            updateSignaturePreviewPosition();
            extraSignatures.forEach(c => { c.src = state.signatureData; });
            if (window.scrollY !== _sy) document.documentElement.scrollTop = _sy;
        };
        if (signaturePreview.complete) {
            const _sy = window.scrollY;
            signatureOverlay.style.display = 'block';
            updateSignaturePreviewPosition();
            extraSignatures.forEach(c => { c.src = state.signatureData; });
            if (window.scrollY !== _sy) document.documentElement.scrollTop = _sy;
        }
    }
}

// ==============================================
// DESSIN DU PARAPHE (avec undo)
// ==============================================
if (parapheCanvas) {
    attachInkCanvas(parapheCanvas, ctxParaphe, {
        getTool: () => state.parapheTool,
        getColor: () => parapheColorInput.value,
        getWidth: () => (isMobile() ? Math.max(parseInt(parapheWidthInput.value), 2) : parseInt(parapheWidthInput.value)),
        onStart: () => { state.parapheHistory.push(parapheCanvas.toDataURL()); state.isDrawingParaphe = true; },
        onEnd: () => {
            state.isDrawingParaphe = false;
            state.parapheData = parapheCanvas.toDataURL();
            showParapheOnDocument();
        }
    });
}

// Undo paraphe
if (undoParapheBtn) {
    undoParapheBtn.addEventListener('click', () => {
        if (state.parapheHistory.length > 0) {
            const lastState = state.parapheHistory.pop();
            const img = new Image();
            img.onload = () => {
                ctxParaphe.clearRect(0, 0, parapheCanvas.width, parapheCanvas.height);
                ctxParaphe.drawImage(img, 0, 0);
                state.parapheData = parapheCanvas.toDataURL();
                const pixels = ctxParaphe.getImageData(0, 0, parapheCanvas.width, parapheCanvas.height).data;
                const hasContent = pixels.some((val, i) => i % 4 === 3 && val > 0);
                if (!hasContent) {
                    state.parapheData = null;
                    const overlay = document.getElementById('paraphe-overlay');
                    if (overlay) overlay.style.display = 'none';
                    removeParapheClones();
                } else {
                    showParapheOnDocument();
                }
            };
            img.src = lastState;
        } else {
            ctxParaphe.clearRect(0, 0, parapheCanvas.width, parapheCanvas.height);
            state.parapheData = null;
            const overlay = document.getElementById('paraphe-overlay');
            if (overlay) overlay.style.display = 'none';
            removeParapheClones();
        }
    });
}

// Effacer le paraphe
if (clearParapheBtn) {
    clearParapheBtn.addEventListener('click', () => {
        ctxParaphe.clearRect(0, 0, parapheCanvas.width, parapheCanvas.height);
        state.parapheData = null;
        state.parapheHistory = [];
        const parapheOverlay = document.getElementById('paraphe-overlay');
        if (parapheOverlay) parapheOverlay.style.display = 'none';
        removeParapheClones();
    });
}

// ==============================================
// TAILLE DU PARAPHE
// ==============================================
const parapheSizeSlider = document.getElementById('paraphe-size');
const parapheSizeValue = document.getElementById('paraphe-size-value');
let currentParapheSize = 80;

if (parapheSizeSlider && parapheSizeValue) {
    parapheSizeSlider.addEventListener('input', (e) => {
        currentParapheSize = parseInt(e.target.value);
        parapheSizeValue.textContent = `${currentParapheSize}px`;
        const paraphePreview = document.getElementById('paraphe-preview');
        const parapheOverlay = document.getElementById('paraphe-overlay');
        if (paraphePreview && parapheOverlay && parapheOverlay.style.display !== 'none') {
            paraphePreview.style.width = `${currentParapheSize}px`;
            constrainParaphePosition();
            createParapheClones();
        }
    });
}

// ==============================================
// AFFICHER LE PARAPHE SUR LE DOCUMENT
// ==============================================
function showParapheOnDocument() {
    const paraphePreview = document.getElementById('paraphe-preview');
    const parapheOverlay = document.getElementById('paraphe-overlay');

    if (state.parapheData && paraphePreview && parapheOverlay) {
        paraphePreview.src = state.parapheData;
        paraphePreview.onload = () => {
            const _sy = window.scrollY;
            parapheOverlay.style.display = 'block';
            updateParaphePreviewPosition();
            createParapheClones();
            if (window.scrollY !== _sy) document.documentElement.scrollTop = _sy;
        };
        if (paraphePreview.complete) {
            const _sy = window.scrollY;
            parapheOverlay.style.display = 'block';
            updateParaphePreviewPosition();
            createParapheClones();
        }
    }
}

// ==============================================
// CLONES DU PARAPHE SUR TOUTES LES PAGES
// ==============================================
function createParapheClones() {
    removeParapheClones();

    const paraphePreview = document.getElementById('paraphe-preview');
    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!paraphePreview || !pagesContainer || !state.parapheData) return;

    const pageContainers = pagesContainer.querySelectorAll('.pdf-page-container');
    const containerRect = documentPreview.getBoundingClientRect();
    const parapheOverlay = document.getElementById('paraphe-overlay');
    const mainLeft = parseFloat(paraphePreview.style.left) || 0;
    const mainTop = parseFloat(paraphePreview.style.top) || 0;
    const mainPageNum = detectParaphePage();

    pageContainers.forEach((pageContainer) => {
        const pageNum = parseInt(pageContainer.dataset.pageNumber);
        if (pageNum === mainPageNum) return;

        const clone = document.createElement('img');
        clone.src = state.parapheData;
        clone.className = 'paraphe-clone';
        clone.style.width = `${currentParapheSize}px`;
        clone.style.height = 'auto';
        clone.style.position = 'absolute';
        clone.style.pointerEvents = 'none';
        clone.style.opacity = '0.85';
        clone.style.border = '2px dashed var(--purple)';
        clone.style.borderRadius = '5px';
        clone.style.padding = '5px';
        clone.style.background = 'transparent';
        clone.style.boxShadow = 'none';

        const pageCanvas = pageContainer.querySelector('.pdf-page-canvas');
        if (pageCanvas) {
            const pageRect = pageCanvas.getBoundingClientRect();
            const mainPageContainer = pagesContainer.querySelector(`.pdf-page-container[data-page-number="${mainPageNum}"]`);
            const mainCanvas = mainPageContainer ? mainPageContainer.querySelector('.pdf-page-canvas') : null;

            if (mainCanvas) {
                const mainCanvasRect = mainCanvas.getBoundingClientRect();
                const relativeLeft = mainLeft - (mainCanvasRect.left - containerRect.left);
                const relativeTop = mainTop - (mainCanvasRect.top - containerRect.top);
                const cloneLeft = (pageRect.left - containerRect.left) + relativeLeft;
                const cloneTop = (pageRect.top - containerRect.top) + relativeTop;

                clone.style.left = `${cloneLeft}px`;
                clone.style.top = `${cloneTop}px`;
                clone.style.zIndex = '8';
            }
        }

        parapheOverlay.appendChild(clone);
    });
}

function removeParapheClones() {
    const parapheOverlay = document.getElementById('paraphe-overlay');
    if (!parapheOverlay) return;
    parapheOverlay.querySelectorAll('.paraphe-clone').forEach(clone => clone.remove());
}

// ==============================================
// POSITION DU PARAPHE
// ==============================================
function updateParaphePreviewPosition() {
    const paraphePreview = document.getElementById('paraphe-preview');
    const parapheOverlay = document.getElementById('paraphe-overlay');
    if (!paraphePreview || !parapheOverlay) return;

    paraphePreview.style.width = `${currentParapheSize}px`;
    paraphePreview.style.height = 'auto';

    // Position initiale: coin bas droit de la premiere page
    if (!paraphePreview.style.left || paraphePreview.style.left === '') {
        const pagesContainer = document.getElementById('pdf-pages-container');
        const firstPageContainer = pagesContainer ? pagesContainer.querySelector('.pdf-page-container') : null;
        const firstCanvas = firstPageContainer ? firstPageContainer.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas, img');

        if (firstCanvas) {
            const canvasRect = firstCanvas.getBoundingClientRect();
            const containerRect = documentPreview.getBoundingClientRect();
            const canvasRelativeTop = canvasRect.top - containerRect.top;
            const canvasRelativeLeft = canvasRect.left - containerRect.left;

            const posX = canvasRelativeLeft + canvasRect.width - currentParapheSize - 20;
            const posY = canvasRelativeTop + canvasRect.height - currentParapheSize - 20;

            paraphePreview.style.left = `${Math.max(10, posX)}px`;
            paraphePreview.style.top = `${Math.max(10, posY)}px`;
            state.paraphePosition = { x: posX, y: posY };
            state.paraphePage = 1;
        } else {
            paraphePreview.style.left = '50px';
            paraphePreview.style.top = '50px';
            state.paraphePosition = { x: 50, y: 50 };
        }
    }

    paraphePreview.style.position = 'absolute';
    paraphePreview.style.display = 'block';
    paraphePreview.style.zIndex = '9';
    paraphePreview.style.pointerEvents = 'auto';
}

// ==============================================
// DRAG & DROP - PARAPHE
// ==============================================
const paraphePreview = document.getElementById('paraphe-preview');
let isDraggingParaphe = false;
let dragStartXParaphe = 0;
let dragStartYParaphe = 0;

if (paraphePreview) {
    paraphePreview.addEventListener('mousedown', startDragParaphe);
    paraphePreview.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) {
            e.preventDefault();
            const touch = e.touches[0];
            startDragParaphe({ clientX: touch.clientX, clientY: touch.clientY });
            document.addEventListener('touchmove', _parTouchMove, { passive: false });
            document.addEventListener('touchend', _parTouchEnd);
        }
    }, { passive: false });
}

document.addEventListener('mousemove', dragParaphe);
document.addEventListener('mouseup', stopDragParaphe);

function _parTouchMove(e) {
    if (e.touches.length === 1) {
        e.preventDefault();
        dragParaphe({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
    }
}
function _parTouchEnd() {
    stopDragParaphe();
    document.removeEventListener('touchmove', _parTouchMove);
    document.removeEventListener('touchend', _parTouchEnd);
}

function constrainParaphePosition() {
    const paraphePreview = document.getElementById('paraphe-preview');
    if (!paraphePreview || !documentPreview) return;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!pagesContainer) {
        const docEl = documentPreview.querySelector('canvas, img');
        if (!docEl) return;
        const docRect = docEl.getBoundingClientRect();
        const parapheRect = paraphePreview.getBoundingClientRect();
        const containerRect = documentPreview.getBoundingClientRect();
        let currentLeft = parseFloat(paraphePreview.style.left) || 0;
        let currentTop = parseFloat(paraphePreview.style.top) || 0;
        const relativeMaxX = (docRect.left - containerRect.left) + docRect.width - parapheRect.width;
        const relativeMaxY = (docRect.top - containerRect.top) + docRect.height - parapheRect.height;
        paraphePreview.style.left = `${Math.max(0, Math.min(currentLeft, relativeMaxX))}px`;
        paraphePreview.style.top = `${Math.max(0, Math.min(currentTop, relativeMaxY))}px`;
        return;
    }

    const containerRect = documentPreview.getBoundingClientRect();
    const pagesRect = pagesContainer.getBoundingClientRect();
    const parapheRect = paraphePreview.getBoundingClientRect();
    let currentLeft = parseFloat(paraphePreview.style.left) || 0;
    let currentTop = parseFloat(paraphePreview.style.top) || 0;
    const relativeTop = pagesRect.top - containerRect.top;
    const relativeLeft = pagesRect.left - containerRect.left;
    const maxX = relativeLeft + pagesRect.width - parapheRect.width;
    const maxY = relativeTop + pagesRect.height - parapheRect.height;

    paraphePreview.style.left = `${Math.max(relativeLeft, Math.min(currentLeft, maxX))}px`;
    paraphePreview.style.top = `${Math.max(relativeTop, Math.min(currentTop, maxY))}px`;
}

function startDragParaphe(e) {
    const el = document.getElementById('paraphe-preview');
    if (!el) return;
    isDraggingParaphe = true;
    const rect = el.getBoundingClientRect();
    dragStartXParaphe = e.clientX - rect.left;
    dragStartYParaphe = e.clientY - rect.top;
    el.style.cursor = 'grabbing';
}

function dragParaphe(e) {
    if (!isDraggingParaphe) return;
    const el = document.getElementById('paraphe-preview');
    if (!el) return;

    const containerRect = documentPreview.getBoundingClientRect();
    let mouseX = e.clientX - containerRect.left - dragStartXParaphe;
    let mouseY = e.clientY - containerRect.top - dragStartYParaphe;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (pagesContainer) {
        const pagesRect = pagesContainer.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const relativeTop = pagesRect.top - containerRect.top;
        const relativeLeft = pagesRect.left - containerRect.left;
        const maxX = relativeLeft + pagesRect.width - elRect.width;
        const maxY = relativeTop + pagesRect.height - elRect.height;
        mouseX = Math.max(relativeLeft, Math.min(mouseX, maxX));
        mouseY = Math.max(relativeTop, Math.min(mouseY, maxY));
    }

    el.style.left = `${mouseX}px`;
    el.style.top = `${mouseY}px`;
    state.paraphePosition = { x: mouseX, y: mouseY };
}

function stopDragParaphe() {
    if (isDraggingParaphe) {
        const el = document.getElementById('paraphe-preview');
        if (el) {
            isDraggingParaphe = false;
            el.style.cursor = 'move';
            detectParaphePage();
            createParapheClones();
        }
    }
}

function detectParaphePage() {
    const el = document.getElementById('paraphe-preview');
    if (!el) return 1;
    const elRect = el.getBoundingClientRect();
    const centerY = elRect.top + elRect.height / 2;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!pagesContainer) return 1;

    const pages = pagesContainer.querySelectorAll('.pdf-page-container');
    for (const page of pages) {
        const pageRect = page.getBoundingClientRect();
        if (centerY >= pageRect.top && centerY <= pageRect.bottom) {
            state.paraphePage = parseInt(page.dataset.pageNumber);
            return state.paraphePage;
        }
    }
    return 1;
}

// ==============================================
// DRAG & DROP - SIGNATURE
// ==============================================
const signatureOverlay = document.getElementById('signature-overlay');
const signaturePreview = document.getElementById('signature-preview');

const signatureSizeSlider = document.getElementById('signature-size-slider');
const sizeValueDisplay = document.getElementById('size-value-display');

let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let currentSignatureWidth = 150;

if (signatureSizeSlider && sizeValueDisplay) {
    signatureSizeSlider.addEventListener('input', (e) => {
        currentSignatureWidth = parseInt(e.target.value);
        sizeValueDisplay.textContent = `${currentSignatureWidth}px`;
        if (signaturePreview && signatureOverlay.style.display !== 'none') {
            signaturePreview.style.width = `${currentSignatureWidth}px`;
            constrainSignaturePosition();
        }
        extraSignatures.forEach(c => { c.style.width = `${currentSignatureWidth}px`; });
    });
}

// Extra instances placed via multi-mode
let extraSignatures = [];

function removeSignatureClones() {
    if (signatureOverlay) signatureOverlay.querySelectorAll('.signature-clone').forEach(c => c.remove());
    extraSignatures = [];
}

function addSignatureClone(x, y) {
    if (!state.signatureData || !signatureOverlay) return;
    const clone = document.createElement('img');
    clone.src = state.signatureData;
    clone.className = 'signature-draggable signature-clone';
    clone.style.cssText = `width:${currentSignatureWidth}px;height:auto;position:absolute;left:${x}px;top:${y}px;z-index:10;pointer-events:auto;cursor:move;`;
    signatureOverlay.appendChild(clone);
    extraSignatures.push(clone);

    let _cdragging = false, _cdx = 0, _cdy = 0;
    function _cStart(e) {
        _cdragging = true;
        const r = clone.getBoundingClientRect();
        _cdx = e.clientX - r.left; _cdy = e.clientY - r.top;
        clone.style.cursor = 'grabbing';
    }
    function _cDrag(e) {
        if (!_cdragging) return;
        const cr = documentPreview.getBoundingClientRect();
        clone.style.left = `${e.clientX - cr.left - _cdx}px`;
        clone.style.top  = `${e.clientY - cr.top  - _cdy}px`;
    }
    function _cStop() { if (_cdragging) { _cdragging = false; clone.style.cursor = 'move'; } }
    clone.addEventListener('mousedown', _cStart);
    document.addEventListener('mousemove', _cDrag);
    document.addEventListener('mouseup', _cStop);

    function _cTouchMove(e) {
        if (e.touches.length === 1) { e.preventDefault(); _cDrag({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY }); }
    }
    function _cTouchEnd() {
        _cStop();
        document.removeEventListener('touchmove', _cTouchMove);
        document.removeEventListener('touchend', _cTouchEnd);
    }
    clone.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) {
            e.preventDefault();
            _cStart({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
            document.addEventListener('touchmove', _cTouchMove, { passive: false });
            document.addEventListener('touchend', _cTouchEnd);
        }
    }, { passive: false });
}

// Place la signature centrée sur un point (coordonnées clientX/Y)
function placeSignatureAt(clientX, clientY) {
    if (!signaturePreview || !signatureOverlay || !state.signatureData) return;
    const containerRect = documentPreview.getBoundingClientRect();
    const x = clientX - containerRect.left - signaturePreview.offsetWidth / 2;
    const y = clientY - containerRect.top  - signaturePreview.offsetHeight / 2;
    const sigMultiChk = document.getElementById('sig-multi-place');
    if (sigMultiChk && sigMultiChk.checked) {
        addSignatureClone(Math.max(0, x), Math.max(0, y));
    } else {
        signaturePreview.style.left = `${Math.max(0, x)}px`;
        signaturePreview.style.top  = `${Math.max(0, y)}px`;
        constrainSignaturePosition();
        detectSignaturePage();
    }
}

signaturePreview.addEventListener('mousedown', startDrag);
document.addEventListener('mousemove', drag);
document.addEventListener('mouseup', stopDrag);

// Drag touch — listeners ajoutés/retirés dynamiquement pour ne pas
// bloquer le scroll natif quand on ne fait que scroller
function _sigTouchMove(e) {
    if (e.touches.length === 1) {
        e.preventDefault();
        drag({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
    }
}
function _sigTouchEnd() {
    stopDrag();
    document.removeEventListener('touchmove', _sigTouchMove);
    document.removeEventListener('touchend', _sigTouchEnd);
}

signaturePreview.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
        e.preventDefault();
        startDrag({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
        document.addEventListener('touchmove', _sigTouchMove, { passive: false });
        document.addEventListener('touchend', _sigTouchEnd);
    }
}, { passive: false });

// Retire une instance de signature du document (sans effacer le dessin)
function removePlacedSignature(sigEl) {
    if (sigEl === signaturePreview) {
        signatureOverlay.style.display = 'none';
    } else if (sigEl.classList.contains('signature-clone')) {
        const idx = extraSignatures.indexOf(sigEl);
        if (idx !== -1) extraSignatures.splice(idx, 1);
        sigEl.remove();
    }
}

// Double-clic (bureau) → place ou retire la signature
documentPreview.addEventListener('dblclick', (e) => {
    const sigEl = e.target.closest('.signature-draggable');
    if (sigEl) { removePlacedSignature(sigEl); return; }
    if (!state.signatureData) return;
    if (e.target.closest('.paraphe-draggable, .annotation-canvas')) return;
    placeSignatureAt(e.clientX, e.clientY);
});

// Appui long (mobile) → place ou retire la signature
let _lpTimer = null;
let _lpStartX = 0, _lpStartY = 0;
documentPreview.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    _lpStartX = t.clientX; _lpStartY = t.clientY;

    const el = document.elementFromPoint(t.clientX, t.clientY);
    const sigEl = el?.closest?.('.signature-draggable');
    if (sigEl) {
        _lpTimer = setTimeout(() => { _lpTimer = null; removePlacedSignature(sigEl); }, 600);
        return;
    }

    if (e.target.closest('.paraphe-draggable')) return;
    if (!state.signatureData) return;
    _lpTimer = setTimeout(() => { _lpTimer = null; placeSignatureAt(t.clientX, t.clientY); }, 500);
}, { passive: true });
documentPreview.addEventListener('touchmove', (e) => {
    if (_lpTimer === null) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - _lpStartX) > 8 || Math.abs(t.clientY - _lpStartY) > 8) {
        clearTimeout(_lpTimer); _lpTimer = null;
    }
}, { passive: true });
let _lastTapSigEl = null;
let _lastTapTime = 0;
documentPreview.addEventListener('touchend', (e) => {
    if (_lpTimer !== null) { clearTimeout(_lpTimer); _lpTimer = null; }
    if (!e.changedTouches.length) return;
    const t = e.changedTouches[0];
    const el = document.elementFromPoint(t.clientX, t.clientY);
    const sigEl = el?.closest?.('.signature-draggable');
    const now = Date.now();
    if (sigEl && sigEl === _lastTapSigEl && now - _lastTapTime < 350) {
        removePlacedSignature(sigEl);
        _lastTapSigEl = null; _lastTapTime = 0;
    } else {
        _lastTapSigEl = sigEl || null;
        _lastTapTime = now;
    }
}, { passive: true });

function constrainSignaturePosition() {
    if (!signaturePreview || !documentPreview) return;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!pagesContainer) {
        const docEl = documentPreview.querySelector('canvas, img');
        if (!docEl) return;
        const docRect = docEl.getBoundingClientRect();
        const sigRect = signaturePreview.getBoundingClientRect();
        const containerRect = documentPreview.getBoundingClientRect();
        let currentLeft = parseFloat(signaturePreview.style.left) || 0;
        let currentTop = parseFloat(signaturePreview.style.top) || 0;
        const relativeMaxX = (docRect.left - containerRect.left) + docRect.width - sigRect.width;
        const relativeMaxY = (docRect.top - containerRect.top) + docRect.height - sigRect.height;
        signaturePreview.style.left = `${Math.max(0, Math.min(currentLeft, relativeMaxX))}px`;
        signaturePreview.style.top = `${Math.max(0, Math.min(currentTop, relativeMaxY))}px`;
        return;
    }

    const containerRect = documentPreview.getBoundingClientRect();
    const pagesRect = pagesContainer.getBoundingClientRect();
    const sigRect = signaturePreview.getBoundingClientRect();
    let currentLeft = parseFloat(signaturePreview.style.left) || 0;
    let currentTop = parseFloat(signaturePreview.style.top) || 0;
    const relativeTop = pagesRect.top - containerRect.top;
    const relativeLeft = pagesRect.left - containerRect.left;
    const maxX = relativeLeft + pagesRect.width - sigRect.width;
    const maxY = relativeTop + pagesRect.height - sigRect.height;

    signaturePreview.style.left = `${Math.max(relativeLeft, Math.min(currentLeft, maxX))}px`;
    signaturePreview.style.top = `${Math.max(relativeTop, Math.min(currentTop, maxY))}px`;
}

function startDrag(e) {
    isDragging = true;
    const rect = signaturePreview.getBoundingClientRect();
    dragStartX = e.clientX - rect.left;
    dragStartY = e.clientY - rect.top;
    signaturePreview.style.cursor = 'grabbing';
}

function drag(e) {
    if (!isDragging) return;

    const containerRect = documentPreview.getBoundingClientRect();
    let mouseX = e.clientX - containerRect.left - dragStartX;
    let mouseY = e.clientY - containerRect.top - dragStartY;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (pagesContainer) {
        const pagesRect = pagesContainer.getBoundingClientRect();
        const sigRect = signaturePreview.getBoundingClientRect();
        const relativeTop = pagesRect.top - containerRect.top;
        const relativeLeft = pagesRect.left - containerRect.left;
        const maxX = relativeLeft + pagesRect.width - sigRect.width;
        const maxY = relativeTop + pagesRect.height - sigRect.height;
        mouseX = Math.max(relativeLeft, Math.min(mouseX, maxX));
        mouseY = Math.max(relativeTop, Math.min(mouseY, maxY));
    }

    signaturePreview.style.left = `${mouseX}px`;
    signaturePreview.style.top = `${mouseY}px`;
}

function stopDrag() {
    if (isDragging) {
        isDragging = false;
        signaturePreview.style.cursor = 'move';
        detectSignaturePage();
    }
}

function updateSignaturePreviewPosition() {
    if (!signaturePreview || !signatureOverlay) return;

    signaturePreview.style.width = `${currentSignatureWidth}px`;
    signaturePreview.style.height = 'auto';

    // Position initiale au centre de la premiere page
    if (!signaturePreview.style.left || signaturePreview.style.left === '') {
        const pagesContainer = document.getElementById('pdf-pages-container');
        const firstPageContainer = pagesContainer ? pagesContainer.querySelector('.pdf-page-container') : null;
        const firstCanvas = firstPageContainer ? firstPageContainer.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas, img');

        if (firstCanvas) {
            const canvasRect = firstCanvas.getBoundingClientRect();
            const containerRect = documentPreview.getBoundingClientRect();
            const canvasRelativeTop = canvasRect.top - containerRect.top;
            const canvasRelativeLeft = canvasRect.left - containerRect.left;

            const centerX = canvasRelativeLeft + (canvasRect.width - currentSignatureWidth) / 2;
            const centerY = canvasRelativeTop + canvasRect.height / 2;

            signaturePreview.style.left = `${Math.max(10, centerX)}px`;
            signaturePreview.style.top = `${Math.max(10, centerY)}px`;
            state.signaturePage = 1;
        } else {
            signaturePreview.style.left = '50px';
            signaturePreview.style.top = '50px';
        }
    }

    signaturePreview.style.position = 'absolute';
    signaturePreview.style.display = 'block';
    signaturePreview.style.zIndex = '10';
    signaturePreview.style.pointerEvents = 'auto';
}

function detectSignaturePage() {
    if (!signaturePreview || !signatureOverlay) return 1;
    const sigRect = signaturePreview.getBoundingClientRect();
    const sigCenterY = sigRect.top + sigRect.height / 2;

    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!pagesContainer) return 1;

    const pages = pagesContainer.querySelectorAll('.pdf-page-container');
    for (const page of pages) {
        const pageRect = page.getBoundingClientRect();
        if (sigCenterY >= pageRect.top && sigCenterY <= pageRect.bottom) {
            state.signaturePage = parseInt(page.dataset.pageNumber);
            return state.signaturePage;
        }
    }
    return 1;
}

function getSignatureTargetPages() {
    return [state.signaturePage];
}


// ==============================================
// GENERATION DU PDF SIGNE
// ==============================================
downloadBtn.addEventListener('click', generateAndDownloadPDF);

async function generateAndDownloadPDF() {
    // Documents séparés : chaque service exige son propre contenu
    if (currentView === 'editor') {
        if (edLineEditor) commitLineEditor();
        const hasEditorContent = document.querySelectorAll('#editor-overlay .editor-el').length > 0 || edDirty;
        if (!hasEditorContent) {
            alert('Modifiez le document (texte, image, forme, pages…) avant de télécharger.');
            return;
        }
    } else if (!state.signatureData && !state.parapheData) {
        alert('Veuillez creer une signature d\'abord!');
        return;
    }

    const defaultName = currentView === 'editor' ? 'document_edite' : 'document_signe';
    const fileName = prompt('Nom du fichier PDF:', defaultName);
    if (fileName === null) return;

    const cleanFileName = fileName.trim() || defaultName;
    const finalFileName = cleanFileName.endsWith('.pdf') ? cleanFileName : `${cleanFileName}.pdf`;

    try {
        showLoader();
        const pdfBytes = await createSignedPDF();

        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = finalFileName;
        a.click();
        URL.revokeObjectURL(url);

        alert('PDF telecharge avec succes!');
    } catch (error) {
        console.error('Erreur generation PDF:', error);
        alert('Erreur lors de la generation du PDF: ' + error.message);
    } finally {
        hideLoader();
    }
}

async function createSignedPDF() {
    const { PDFDocument } = PDFLib;
    let pdfDoc;

    if (state.uploadedFileType === 'pdf') {
        pdfDoc = await PDFDocument.load(state.originalPdfBytes);
    } else {
        pdfDoc = await PDFDocument.create();

        if (state.uploadedFileType === 'image') {
            const imgData = await state.uploadedFile.arrayBuffer();
            let image;
            if (state.uploadedFile.type === 'image/png') {
                image = await pdfDoc.embedPng(imgData);
            } else {
                image = await pdfDoc.embedJpg(imgData);
            }
            // Conserver les proportions et dimensions d'origine de l'image
            const { width: iw, height: ih } = image;
            // Limiter à 1200 pts max (raisonnable pour PDF) tout en gardant le ratio
            const maxPts = 1200;
            const s = (iw > maxPts || ih > maxPts) ? Math.min(maxPts / iw, maxPts / ih) : 1;
            const pw = Math.round(iw * s);
            const ph = Math.round(ih * s);
            const page = pdfDoc.addPage([pw, ph]);
            page.drawImage(image, { x: 0, y: 0, width: pw, height: ph });
        }
    }

    const pages = pdfDoc.getPages();

    // Embed signature — uniquement dans le service Signature : les documents
    // sont séparés, l'éditeur exporte SON document sans signature
    if (state.signatureData && currentView === 'signature') {
    const signatureImageBytes = await fetch(state.signatureData).then(res => res.arrayBuffer());
    const signatureImage = await pdfDoc.embedPng(signatureImageBytes);

    // Calculer la position relative de la signature sur sa page de reference
    const refPageNum = detectSignaturePage();
    const pagesContainer = document.getElementById('pdf-pages-container');
    const refPageContainer = pagesContainer ? pagesContainer.querySelector(`.pdf-page-container[data-page-number="${refPageNum}"]`) : null;
    const refCanvas = refPageContainer ? refPageContainer.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas, img');

    const sigLeft = parseFloat(signaturePreview.style.left) || 50;
    const sigTop = parseFloat(signaturePreview.style.top) || 50;

    // Calculer les fractions relatives a la page de reference
    let fracX = 0.1, fracY = 0.5, fracW = 0.25;

    if (refCanvas) {
        const canvasRect = refCanvas.getBoundingClientRect();
        const containerRect = documentPreview.getBoundingClientRect();
        const sigRect = signaturePreview.getBoundingClientRect();

        const canvasRelLeft = canvasRect.left - containerRect.left;
        const canvasRelTop = canvasRect.top - containerRect.top;

        fracX = (sigLeft - canvasRelLeft) / canvasRect.width;
        fracY = (sigTop - canvasRelTop) / canvasRect.height;
        fracW = sigRect.width / canvasRect.width;
    }

    // Obtenir les pages cibles
    const targetPages = getSignatureTargetPages();

    // Appliquer la signature sur chaque page cible
    targetPages.forEach(pageNum => {
        if (pageNum < 1 || pageNum > pages.length) return;
        const page = pages[pageNum - 1];
        const { width: pw, height: ph } = page.getSize();

        const sigW = fracW * pw;
        const sigH = sigW * (signatureImage.height / signatureImage.width);
        const sigX = fracX * pw;
        // Convertir Y du repere top-left (HTML) vers bottom-left (PDF)
        const sigY = ph - (fracY * ph) - sigH;

        page.drawImage(signatureImage, {
            x: sigX,
            y: sigY,
            width: sigW,
            height: sigH
        });
    });

    // Signature clones (multi-placement)
    for (const clone of extraSignatures) {
        const cloneLeft = parseFloat(clone.style.left) || 50;
        const cloneTop  = parseFloat(clone.style.top)  || 50;
        const cloneRect = clone.getBoundingClientRect();
        const cloneCenterY = cloneRect.top + cloneRect.height / 2;

        let clonePageNum = state.signaturePage;
        if (pagesContainer) {
            for (const pageEl of pagesContainer.querySelectorAll('.pdf-page-container')) {
                const pr = pageEl.getBoundingClientRect();
                if (cloneCenterY >= pr.top && cloneCenterY <= pr.bottom) {
                    clonePageNum = parseInt(pageEl.dataset.pageNumber); break;
                }
            }
        }
        const clonePageCont = pagesContainer ? pagesContainer.querySelector(`.pdf-page-container[data-page-number="${clonePageNum}"]`) : null;
        const cloneRefCanvas = clonePageCont ? clonePageCont.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas, img');

        let cFracX = fracX, cFracY = fracY, cFracW = fracW;
        if (cloneRefCanvas) {
            const cr = cloneRefCanvas.getBoundingClientRect();
            const ctr = documentPreview.getBoundingClientRect();
            cFracX = (cloneLeft - (cr.left - ctr.left)) / cr.width;
            cFracY = (cloneTop  - (cr.top  - ctr.top )) / cr.height;
            cFracW = cloneRect.width / cr.width;
        }

        if (clonePageNum >= 1 && clonePageNum <= pages.length) {
            const page = pages[clonePageNum - 1];
            const { width: pw, height: ph } = page.getSize();
            const cW = cFracW * pw;
            const cH = cW * (signatureImage.height / signatureImage.width);
            page.drawImage(signatureImage, {
                x: cFracX * pw,
                y: ph - (cFracY * ph) - cH,
                width: cW, height: cH
            });
        }
    }
    } // fin if (state.signatureData)

    // Ajouter le paraphe sur toutes les pages (service Signature uniquement)
    if (state.parapheData && currentView === 'signature') {
        const parapheImageBytes = await fetch(state.parapheData).then(res => res.arrayBuffer());
        const parapheImage = await pdfDoc.embedPng(parapheImageBytes);

        const parapheEl = document.getElementById('paraphe-preview');
        const parapheLeft = parseFloat(parapheEl?.style.left || '50');
        const parapheTop = parseFloat(parapheEl?.style.top || '50');

        const paraphePageNum = detectParaphePage();
        const paraphePageContainer = pagesContainer ? pagesContainer.querySelector(`.pdf-page-container[data-page-number="${paraphePageNum}"]`) : null;
        const parapheCanvas = paraphePageContainer ? paraphePageContainer.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas, img');

        let pFracX = 0.7, pFracY = 0.9, pFracW = 0.15;

        if (parapheCanvas) {
            const canvasRect = parapheCanvas.getBoundingClientRect();
            const containerRect = documentPreview.getBoundingClientRect();
            const parapheRect = parapheEl.getBoundingClientRect();

            const canvasRelLeft = canvasRect.left - containerRect.left;
            const canvasRelTop = canvasRect.top - containerRect.top;

            pFracX = (parapheLeft - canvasRelLeft) / canvasRect.width;
            pFracY = (parapheTop - canvasRelTop) / canvasRect.height;
            pFracW = parapheRect.width / canvasRect.width;
        }

        // Appliquer le paraphe sur toutes les pages
        pages.forEach((page) => {
            const { width: pw, height: ph } = page.getSize();
            const parW = pFracW * pw;
            const parH = parW * (parapheImage.height / parapheImage.width);
            const parX = pFracX * pw;
            const parY = ph - (pFracY * ph) - parH;

            page.drawImage(parapheImage, {
                x: parX,
                y: parY,
                width: parW,
                height: parH
            });
        });
    }

    // Integrer les annotations (surligneur) sur chaque page
    const annotCanvases = document.querySelectorAll('.annotation-canvas');
    for (const annotCanvas of annotCanvases) {
        const pageNum = parseInt(annotCanvas.dataset.page);
        if (!pageNum || pageNum < 1 || pageNum > pages.length) continue;

        // Verifier si le canvas a des pixels non transparents
        const actx = annotCanvas.getContext('2d');
        const imgData = actx.getImageData(0, 0, annotCanvas.width, annotCanvas.height);
        const hasContent = imgData.data.some((v, i) => i % 4 === 3 && v > 0);
        if (!hasContent) continue;

        const annotPng = annotCanvas.toDataURL('image/png');
        const annotBytes = await fetch(annotPng).then(r => r.arrayBuffer());
        const annotImage = await pdfDoc.embedPng(annotBytes);

        const page = pages[pageNum - 1];
        const { width: pw, height: ph } = page.getSize();
        page.drawImage(annotImage, { x: 0, y: 0, width: pw, height: ph });
    }

    // Aplatir les éléments de l'éditeur (texte, images, formes, caches)
    await embedEditorElements(pdfDoc, pages);

    return await pdfDoc.save();
}

// ==============================================
// ANNOTATION SUR LE DOCUMENT (surligneur de pages)
// ==============================================
let annotationMode = false;
let annotationEraseMode = false;
let annotColor = '#FFD60A';
let annotSize = 22;
let annotOpacity = 0.42;
let isAnnotating = false;
let annotLastX = 0, annotLastY = 0;
let twoFingerLastY = null;

const annotToolbar = document.getElementById('annotation-toolbar');
const toggleAnnotBtn = document.getElementById('toggle-annotation-btn');
const annotHighlightBtn = document.getElementById('annot-highlight-btn');
const annotEraseBtn = document.getElementById('annot-erase-btn');
const annotSizeInput = document.getElementById('annot-size');
const annotClearBtn = document.getElementById('annot-clear-btn');

function setAnnotationMode(active) {
    annotationMode = active;
    if (active) {
        documentPreview.classList.add('annotation-mode');
        documentPreview.addEventListener('touchstart', _annotTouchStart, { passive: false });
        documentPreview.addEventListener('touchmove',  _annotTouchMove,  { passive: false });
        documentPreview.addEventListener('touchend',   _annotTouchEnd);
        if (annotToolbar) annotToolbar.style.display = 'flex';
        if (toggleAnnotBtn) {
            toggleAnnotBtn.style.background = 'rgba(255,214,10,.35)';
            toggleAnnotBtn.style.borderColor = '#FFD60A';
            toggleAnnotBtn.style.color = '#7a5f00';
        }
    } else {
        documentPreview.classList.remove('annotation-mode');
        documentPreview.classList.remove('erase-mode');
        documentPreview.removeEventListener('touchstart', _annotTouchStart);
        documentPreview.removeEventListener('touchmove',  _annotTouchMove);
        documentPreview.removeEventListener('touchend',   _annotTouchEnd);
        isAnnotating = false;
        currentAnnotCanvas = null;
        twoFingerLastY = null;
        if (annotToolbar) annotToolbar.style.display = 'none';
        if (toggleAnnotBtn) {
            toggleAnnotBtn.style.background = '';
            toggleAnnotBtn.style.borderColor = '';
            toggleAnnotBtn.style.color = '';
        }
    }
}

if (toggleAnnotBtn) {
    toggleAnnotBtn.addEventListener('click', () => setAnnotationMode(!annotationMode));
}

if (annotHighlightBtn) {
    annotHighlightBtn.addEventListener('click', () => {
        annotationEraseMode = false;
        documentPreview.classList.remove('erase-mode');
        annotHighlightBtn.classList.add('active');
        annotHighlightBtn.classList.remove('active-erase');
        if (annotEraseBtn) {
            annotEraseBtn.classList.remove('active');
            annotEraseBtn.classList.remove('active-erase');
        }
    });
}

if (annotEraseBtn) {
    annotEraseBtn.addEventListener('click', () => {
        annotationEraseMode = true;
        documentPreview.classList.add('erase-mode');
        annotEraseBtn.classList.add('active', 'active-erase');
        if (annotHighlightBtn) {
            annotHighlightBtn.classList.remove('active');
        }
    });
}

document.querySelectorAll('.annot-color-swatch').forEach(swatch => {
    swatch.addEventListener('click', () => {
        document.querySelectorAll('.annot-color-swatch').forEach(s => s.classList.remove('active'));
        swatch.classList.add('active');
        annotColor = swatch.dataset.annotColor;
    });
});

if (annotSizeInput) {
    annotSizeInput.addEventListener('input', () => { annotSize = parseInt(annotSizeInput.value); });
}

const annotOpacityInput = document.getElementById('annot-opacity');
const annotOpacityVal = document.getElementById('annot-opacity-val');
if (annotOpacityInput) {
    annotOpacityInput.addEventListener('input', () => {
        annotOpacity = parseInt(annotOpacityInput.value) / 100;
        if (annotOpacityVal) annotOpacityVal.textContent = annotOpacityInput.value + '%';
        document.querySelectorAll('.annotation-canvas').forEach(c => _recomposeAnnot(c));
    });
}

if (annotClearBtn) {
    annotClearBtn.addEventListener('click', () => {
        document.querySelectorAll('.annotation-canvas').forEach(c => {
            c.getContext('2d').clearRect(0, 0, c.width, c.height);
            const raw = _annotRawMap.get(c);
            if (raw) raw.getContext('2d').clearRect(0, 0, raw.width, raw.height);
        });
    });
}

// ==============================================
// SURLIGNEUR — opacité uniforme via canvas brut
// ==============================================
// Chaque canvas d'annotation possède un canvas "brut" (full-alpha).
// Le canvas visible = canvas brut composité à l'opacité choisie.
// Re-passer au même endroit ne change donc jamais l'opacité finale.
const _annotRawMap = new WeakMap();
let _annotRawBackup = null;   // sauvegarde du canvas brut en début de trait
let _annotStrokePts = [];     // points du trait en cours (coordonnées canvas)

function _getRawCanvas(annotCanvas) {
    if (!_annotRawMap.has(annotCanvas)) {
        const raw = document.createElement('canvas');
        raw.width  = annotCanvas.width;
        raw.height = annotCanvas.height;
        _annotRawMap.set(annotCanvas, raw);
    }
    return _annotRawMap.get(annotCanvas);
}

function _recomposeAnnot(annotCanvas) {
    const raw = _annotRawMap.get(annotCanvas);
    if (!raw) return;
    const actx = annotCanvas.getContext('2d');
    actx.clearRect(0, 0, annotCanvas.width, annotCanvas.height);
    actx.save();
    actx.globalAlpha = annotOpacity;
    actx.drawImage(raw, 0, 0);
    actx.restore();
}

function _annotStrokeStart(annotCanvas, x, y) {
    if (annotationEraseMode) {
        _annotStrokePts = [];
        return;
    }
    const raw = _getRawCanvas(annotCanvas);
    // Backup du raw en début de trait pour pouvoir redessiner proprement
    _annotRawBackup = document.createElement('canvas');
    _annotRawBackup.width  = raw.width;
    _annotRawBackup.height = raw.height;
    _annotRawBackup.getContext('2d').drawImage(raw, 0, 0);
    _annotStrokePts = [{ x, y }];
}

function _annotStrokeContinue(annotCanvas, x, y) {
    if (annotationEraseMode) {
        // Gomme: effacer du raw directement puis recomposer
        const raw = _getRawCanvas(annotCanvas);
        const rctx = raw.getContext('2d');
        rctx.save();
        rctx.globalCompositeOperation = 'destination-out';
        rctx.lineWidth = annotSize * 2;
        rctx.lineCap = 'round'; rctx.lineJoin = 'round';
        rctx.globalAlpha = 1;
        rctx.beginPath();
        rctx.moveTo(annotLastX, annotLastY);
        rctx.lineTo(x, y);
        rctx.stroke();
        rctx.restore();
        _recomposeAnnot(annotCanvas);
        return;
    }
    _annotStrokePts.push({ x, y });
    if (_annotStrokePts.length < 2) return;

    const raw = _getRawCanvas(annotCanvas);
    const rctx = raw.getContext('2d');
    // Restaurer le raw à son état pré-trait
    rctx.clearRect(0, 0, raw.width, raw.height);
    if (_annotRawBackup) rctx.drawImage(_annotRawBackup, 0, 0);
    // Redessiner tout le trait courant d'un seul trait (pas de jointures visibles)
    rctx.save();
    rctx.strokeStyle = annotColor;
    rctx.lineWidth = annotSize;
    rctx.lineCap = 'round';
    rctx.lineJoin = 'round';
    rctx.globalCompositeOperation = 'source-over';
    rctx.globalAlpha = 1;
    rctx.beginPath();
    rctx.moveTo(_annotStrokePts[0].x, _annotStrokePts[0].y);
    for (let i = 1; i < _annotStrokePts.length; i++) rctx.lineTo(_annotStrokePts[i].x, _annotStrokePts[i].y);
    rctx.stroke();
    rctx.restore();
    _recomposeAnnot(annotCanvas);
}

function _annotStrokeEnd() {
    _annotRawBackup = null;
    _annotStrokePts = [];
}

let currentAnnotCanvas = null;

documentPreview.addEventListener('mousedown', (e) => {
    if (!annotationMode) return;
    currentAnnotCanvas = e.target.closest('.pdf-page-container')?.querySelector('.annotation-canvas')
        || documentPreview.querySelector('.annotation-canvas');
    if (!currentAnnotCanvas) return;
    isAnnotating = true;
    const rect = currentAnnotCanvas.getBoundingClientRect();
    annotLastX = (e.clientX - rect.left) * (currentAnnotCanvas.width / rect.width);
    annotLastY = (e.clientY - rect.top)  * (currentAnnotCanvas.height / rect.height);
    _annotStrokeStart(currentAnnotCanvas, annotLastX, annotLastY);
    e.preventDefault();
});

documentPreview.addEventListener('mousemove', (e) => {
    if (!annotationMode || !isAnnotating || !currentAnnotCanvas) return;
    const rect = currentAnnotCanvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (currentAnnotCanvas.width / rect.width);
    const y = (e.clientY - rect.top)  * (currentAnnotCanvas.height / rect.height);
    _annotStrokeContinue(currentAnnotCanvas, x, y);
    annotLastX = x; annotLastY = y;
    e.preventDefault();
});

document.addEventListener('mouseup', () => {
    if (isAnnotating) _annotStrokeEnd();
    isAnnotating = false;
    currentAnnotCanvas = null;
});

// Touch handlers for annotation — added/removed dynamically so they NEVER
// block native scroll when annotation mode is off (passive listeners allow scroll).
function _annotTouchStart(e) {
    if (e.touches.length === 2) {
        if (isAnnotating) _annotStrokeEnd();
        isAnnotating = false;
        currentAnnotCanvas = null;
        twoFingerLastY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        e.preventDefault();
        return;
    }
    if (e.touches.length !== 1) return;
    twoFingerLastY = null;
    const touch = e.touches[0];
    const pageContainer = document.elementFromPoint(touch.clientX, touch.clientY)?.closest('.pdf-page-container');
    currentAnnotCanvas = pageContainer?.querySelector('.annotation-canvas')
        || documentPreview.querySelector('.annotation-canvas');
    if (!currentAnnotCanvas) return;
    isAnnotating = true;
    const rect = currentAnnotCanvas.getBoundingClientRect();
    annotLastX = (touch.clientX - rect.left) * (currentAnnotCanvas.width / rect.width);
    annotLastY = (touch.clientY - rect.top)  * (currentAnnotCanvas.height / rect.height);
    _annotStrokeStart(currentAnnotCanvas, annotLastX, annotLastY);
    e.preventDefault();
}

function _annotTouchMove(e) {
    if (e.touches.length === 2) {
        const centerY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (twoFingerLastY !== null) {
            const delta = twoFingerLastY - centerY;
            document.documentElement.scrollTop += delta;
            document.body.scrollTop += delta;
        }
        twoFingerLastY = centerY;
        e.preventDefault();
        return;
    }
    if (!isAnnotating || !currentAnnotCanvas || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const rect = currentAnnotCanvas.getBoundingClientRect();
    const x = (touch.clientX - rect.left) * (currentAnnotCanvas.width / rect.width);
    const y = (touch.clientY - rect.top)  * (currentAnnotCanvas.height / rect.height);
    _annotStrokeContinue(currentAnnotCanvas, x, y);
    annotLastX = x; annotLastY = y;
    e.preventDefault();
}

function _annotTouchEnd() {
    if (isAnnotating) _annotStrokeEnd();
    isAnnotating = false;
    currentAnnotCanvas = null;
    twoFingerLastY = null;
}

// ==============================================
// BARRE D'OUTILS (stylo / surligneur / gomme)
// ==============================================
document.querySelectorAll('.tools-bar').forEach(bar => {
    const target = bar.dataset.tools; // 'signature' | 'paraphe'
    bar.querySelectorAll('.tool-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            bar.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const tool = btn.dataset.tool;
            if (target === 'signature') {
                state.signatureTool = tool;
                updateCanvasCursor(signatureCanvas, tool);
            } else if (target === 'paraphe') {
                state.parapheTool = tool;
                updateCanvasCursor(parapheCanvas, tool);
            }
        });
    });
});

// ==============================================
// COLOR PRESETS (palettes rapides)
// ==============================================
document.querySelectorAll('.control-color').forEach(group => {
    const target = group.dataset.target;
    const picker = group.querySelector('.color-picker-custom');
    const swatches = group.querySelectorAll('.color-swatch');

    swatches.forEach(swatch => {
        swatch.addEventListener('click', (e) => {
            e.preventDefault();
            const color = swatch.dataset.color;
            swatches.forEach(s => s.classList.remove('active'));
            swatch.classList.add('active');
            if (picker) picker.value = color;
            // Trigger change
            if (target === 'signature' && colorInput) {
                colorInput.value = color;
                colorInput.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (target === 'paraphe' && parapheColorInput) {
                parapheColorInput.value = color;
                parapheColorInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
    });

    if (picker) {
        picker.addEventListener('input', () => {
            swatches.forEach(s => s.classList.remove('active'));
        });
    }
});

// ==============================================
// AFFICHAGE DE LA VALEUR D'EPAISSEUR
// ==============================================
const widthValueDisplay = document.getElementById('signature-width-value');
const parapheWidthValueDisplay = document.getElementById('paraphe-width-value');

if (widthInput && widthValueDisplay) {
    widthInput.addEventListener('input', () => {
        widthValueDisplay.textContent = widthInput.value;
    });
}
if (parapheWidthInput && parapheWidthValueDisplay) {
    parapheWidthInput.addEventListener('input', () => {
        parapheWidthValueDisplay.textContent = parapheWidthInput.value;
    });
}

// ==============================================
// THEME TOGGLE (clair / sombre)
// ==============================================
const themeToggle = document.getElementById('theme-toggle');
function applyTheme(theme) {
    if (theme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
    } else {
        document.documentElement.removeAttribute('data-theme');
    }
    try { localStorage.setItem('theme', theme); } catch (e) {}
}
function loadTheme() {
    let saved;
    try { saved = localStorage.getItem('theme'); } catch (e) {}
    if (saved) {
        applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        applyTheme('dark');
    }
}
if (themeToggle) {
    themeToggle.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        applyTheme(current === 'dark' ? 'light' : 'dark');
    });
}

// ==============================================
// INITIALISATION
// ==============================================
window.addEventListener('DOMContentLoaded', () => {
    loadTheme();
    updateCanvasCursor(signatureCanvas, state.signatureTool);
    if (parapheCanvas) updateCanvasCursor(parapheCanvas, state.parapheTool);
});

// ==============================================
// SERVICES : NAVBAR (Signature / Éditeur PDF)
// ==============================================
let currentView = 'signature';
let documentLoaded = false;

const navEl = document.querySelector('.app-nav');
const navTabs = document.querySelectorAll('.nav-tab');
const editorToolbar = document.getElementById('editor-toolbar');
const editorOverlay = document.getElementById('editor-overlay');
const downloadBtnLabel = document.getElementById('download-btn-label');

function applyView() {
    if (navEl) navEl.dataset.view = currentView;
    navTabs.forEach(t => {
        const on = t.dataset.view === currentView;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    const container = document.querySelector('.container');
    if (container) {
        container.classList.toggle('view-editor', currentView === 'editor');
        container.classList.toggle('view-signature', currentView === 'signature');
        container.classList.toggle('view-scanner', currentView === 'scanner');
    }

    const isEditor = currentView === 'editor';
    const isScanner = currentView === 'scanner';

    // Le service Scanner remplace la carte Document
    const uploadSection = document.getElementById('upload-section');
    const scannerSection = document.getElementById('scanner-section');
    if (uploadSection)  uploadSection.style.display  = isScanner ? 'none' : 'block';
    if (scannerSection) scannerSection.style.display = isScanner ? 'block' : 'none';

    // Sections propres au service Signature
    if (signatureSection) signatureSection.style.display = (!isEditor && !isScanner && documentLoaded) ? 'block' : 'none';
    if (parapheSection)   parapheSection.style.display   = (!isEditor && !isScanner && documentLoaded) ? 'block' : 'none';
    if (actionsSection)   actionsSection.style.display   = (!isScanner && documentLoaded) ? 'block' : 'none';

    const sizeControl = document.getElementById('signature-size-control');
    const placementControl = document.getElementById('sig-placement-control');
    if (sizeControl)      sizeControl.style.display      = (!isEditor && !isScanner && documentLoaded) ? 'block' : 'none';
    if (placementControl) placementControl.style.display = (!isEditor && !isScanner && documentLoaded) ? 'flex'  : 'none';

    // Barre d'outils du document (info pages / surligneur / nouveau)
    const docToolbar = document.getElementById('doc-toolbar');
    if (docToolbar) docToolbar.style.display = (documentLoaded && !isScanner) ? 'flex' : 'none';

    // Les documents étant séparés par service, chaque service ne montre
    // que SES calques : éléments d'édition dans l'éditeur, signature/paraphe
    // dans le service Signature
    if (editorOverlay) editorOverlay.style.display = (isEditor && documentLoaded) ? 'block' : 'none';
    const sigOverlay = document.getElementById('signature-overlay');
    const parOverlay = document.getElementById('paraphe-overlay');
    if (isEditor || isScanner) {
        if (sigOverlay) sigOverlay.style.display = 'none';
        if (parOverlay) parOverlay.style.display = 'none';
    } else if (documentLoaded) {
        if (state.signatureData) showSignatureOnDocument();
        if (state.parapheData) showParapheOnDocument();
    }

    if (isEditor) {
        if (typeof setAnnotationMode === 'function') setAnnotationMode(false);
        if (editorToolbar) editorToolbar.style.display = documentLoaded ? 'flex' : 'none';
        enableEditorMode(documentLoaded);
    } else {
        if (editorToolbar) editorToolbar.style.display = 'none';
        enableEditorMode(false);
    }

    if (downloadBtnLabel) {
        downloadBtnLabel.textContent = isEditor ? 'Télécharger le PDF' : 'Télécharger le document signé';
    }
}

// ==============================================
// DOCUMENTS SÉPARÉS PAR SERVICE
// Chaque service (Signature / Éditeur) conserve SON document : charger un
// PDF dans l'éditeur ne l'affiche plus dans le service Signature.
// ==============================================
function emptyDocContext() {
    return {
        nodes: null, loaded: false, file: null, fileType: null,
        pdfBytes: null, pageTextRuns: {}, totalPages: 1, signaturePage: 1,
        fileInfo: null, pageInfo: ''
    };
}
const docContexts = { signature: emptyDocContext(), editor: emptyDocContext() };

function stashDocContext(view) {
    if (view !== 'signature' && view !== 'editor') return;
    const ctx = docContexts[view];
    ctx.loaded = documentLoaded;
    ctx.file = state.uploadedFile;
    ctx.fileType = state.uploadedFileType;
    ctx.pdfBytes = state.originalPdfBytes;
    ctx.pageTextRuns = state.pageTextRuns;
    ctx.pageViewports = state.pageViewports;
    ctx.renderScale = state.renderScale;
    ctx.totalPages = state.totalPages;
    ctx.signaturePage = state.signaturePage;
    ctx.fileInfo = fileInfo ? fileInfo.textContent : null;
    const pageInfoDisplay = document.getElementById('page-info-display');
    ctx.pageInfo = pageInfoDisplay ? pageInfoDisplay.textContent : '';
    // Détacher les nœuds du document (pages/canvas/image), garder les overlays
    ctx.nodes = [];
    Array.from(documentPreview.children).forEach(ch => {
        if (ch.id !== 'signature-overlay' && ch.id !== 'paraphe-overlay' && ch.id !== 'editor-overlay') {
            ctx.nodes.push(ch);
            ch.remove();
        }
    });
}

function restoreDocContext(view) {
    if (view !== 'signature' && view !== 'editor') return;
    const ctx = docContexts[view];
    // Sécurité : purger tout nœud de document restant
    Array.from(documentPreview.children).forEach(ch => {
        if (ch.id !== 'signature-overlay' && ch.id !== 'paraphe-overlay' && ch.id !== 'editor-overlay') ch.remove();
    });
    if (ctx.nodes) {
        for (const n of ctx.nodes) documentPreview.insertBefore(n, documentPreview.firstChild);
        ctx.nodes = null;
    }
    state.uploadedFile = ctx.file;
    state.uploadedFileType = ctx.fileType;
    state.originalPdfBytes = ctx.pdfBytes;
    state.pageTextRuns = ctx.pageTextRuns || {};
    state.pageViewports = ctx.pageViewports || {};
    state.renderScale = ctx.renderScale;
    state.totalPages = ctx.totalPages;
    state.signaturePage = ctx.signaturePage;
    documentLoaded = ctx.loaded;
    if (fileInfo) fileInfo.textContent = (ctx.loaded && ctx.fileInfo) ? ctx.fileInfo : 'PDF, JPG, PNG';
    const pageInfoDisplay = document.getElementById('page-info-display');
    if (pageInfoDisplay) pageInfoDisplay.textContent = ctx.pageInfo || '';
}

function setView(view) {
    if (view !== 'signature' && view !== 'editor' && view !== 'scanner') return;
    if (view === currentView) return;
    if (view !== 'scanner' && typeof scanCloseCamera === 'function') scanCloseCamera();
    stashDocContext(currentView);
    currentView = view;
    restoreDocContext(view);
    applyView();
    // Repositionner l'overlay si on arrive sur l'éditeur
    if (view === 'editor') syncEditorOverlayHeight();
}

navTabs.forEach(tab => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
});

// ==============================================
// ÉDITEUR : état & outils
// ==============================================
let editorMode = false;
let editorTool = 'select';           // select | text | image | rect | whiteout
let editorColor = '#111111';
let editorFontSize = 18;
let editorBold = false;
let editorItalic = false;
let editorFont = 'Helvetica';           // Helvetica | Times | Courier
let editorSelected = null;

const edFormat = document.getElementById('editor-format');
const edColorsWrap = document.getElementById('ed-colors');
const edSizeWrap = document.getElementById('ed-size-wrap');
const edFontSizeInput = document.getElementById('ed-font-size');
const edBoldBtn = document.getElementById('ed-bold');
const edDeleteBtn = document.getElementById('ed-delete');
const edItalicBtn = document.getElementById('ed-italic');
const edFontSel = document.getElementById('ed-font-family');
const edImageInput = document.getElementById('editor-image-input');

function enableEditorMode(on) {
    editorMode = on;
    if (documentPreview) documentPreview.classList.toggle('editor-mode', on);
    if (!on) {
        if (documentPreview) documentPreview.classList.remove('editor-add-mode');
        removeEditTextTargets();
        deselectEditor();
    } else {
        syncEditorOverlayHeight();
        refreshFormatBar();
        renderPageTools();
        edUpdateUndoUI();
        if (editorTool === 'edit-text') showEditTextTargets();
    }
}

function syncEditorOverlayHeight() {
    if (!editorOverlay) return;
    const pc = document.getElementById('pdf-pages-container');
    let h = 0;
    if (pc) h = pc.scrollHeight || pc.offsetHeight;
    else {
        const el = documentPreview.querySelector('canvas, img');
        h = el ? el.getBoundingClientRect().height : documentPreview.scrollHeight;
    }
    editorOverlay.style.height = `${h}px`;
}

function setEditorTool(tool) {
    if (tool !== 'edit-text' && typeof closeLineEditor === 'function' && edLineEditor) commitLineEditor();
    editorTool = tool;
    document.querySelectorAll('.ed-tool').forEach(b => b.classList.toggle('active', b.dataset.edTool === tool));
    if (documentPreview) {
        documentPreview.classList.toggle('editor-add-mode', tool !== 'select' && tool !== 'edit-text');
        documentPreview.classList.toggle('editor-edittext-mode', tool === 'edit-text');
    }
    if (tool === 'edit-text') showEditTextTargets();
    else removeEditTextTargets();
    refreshFormatBar();
    if (tool === 'image') {
        if (edImageInput) edImageInput.click();
        // rester en 'select' après ouverture du sélecteur
        setEditorTool('select');
    }
}

document.querySelectorAll('.ed-tool').forEach(btn => {
    btn.addEventListener('click', () => setEditorTool(btn.dataset.edTool));
});

// ==============================================
// ÉDITEUR : couleurs helpers
// ==============================================
function parseColor(str) {
    if (!str) return { r: 0, g: 0, b: 0 };
    str = ('' + str).trim();
    if (str[0] === '#') {
        let h = str.slice(1);
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        const n = parseInt(h, 16);
        return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
    }
    const m = str.match(/rgba?\(([^)]+)\)/i);
    if (m) {
        const p = m[1].split(',').map(s => parseFloat(s));
        return { r: (p[0] || 0) / 255, g: (p[1] || 0) / 255, b: (p[2] || 0) / 255 };
    }
    return { r: 0, g: 0, b: 0 };
}
function hexToRgba(hex, a) {
    const c = parseColor(hex);
    return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
}
function sanitizeWinAnsi(s) {
    // pdf-lib StandardFonts n'encode que WinAnsi : retirer les caractères hors Latin-1
    return ('' + s).replace(/[^\x00-\xFF]/g, '');
}

// ==============================================
// ÉDITEUR : création / interaction des éléments
// ==============================================
function addEditorElement(type, x, y, opts) {
    opts = opts || {};
    if (!editorOverlay) return null;
    if (!opts.noHistory) edHistoryPush();

    const el = document.createElement('div');
    el.className = 'editor-el editor-el-' + type;
    el.dataset.type = type;

    let w = opts.w, h = opts.h;

    if (type === 'text') {
        el.classList.add('editor-el-text');
        el.style.color = editorColor === '#FFFFFF' ? '#111111' : editorColor;
        el.dataset.color = editorColor === '#FFFFFF' ? '#111111' : editorColor;
        el.style.fontSize = editorFontSize + 'px';
        el.style.fontWeight = editorBold ? '700' : '400';
        el.style.fontStyle = editorItalic ? 'italic' : 'normal';
        el.dataset.font = editorFont;
        el.style.fontFamily = ED_CSS_FONT[editorFont];
        const c = document.createElement('div');
        c.className = 'editor-text-content';
        c.setAttribute('contenteditable', 'true');
        c.textContent = opts.text || 'Votre texte';
        el.appendChild(c);
        w = w || 170;
    } else if (type === 'image') {
        el.classList.add('editor-el-image');
        const img = document.createElement('img');
        img.src = opts.src;
        img.alt = 'image';
        el.appendChild(img);
        const aspect = opts.aspect || 1.5;
        el.dataset.aspect = aspect;
        w = w || 200;
        h = h || Math.round(w / aspect);
    } else if (type === 'rect') {
        el.dataset.color = editorColor === '#FFFFFF' ? '#7C3AED' : editorColor;
        el.style.borderColor = el.dataset.color;
        el.style.background = hexToRgba(el.dataset.color, 0.18);
        w = w || 170; h = h || 90;
    } else if (type === 'whiteout') {
        el.dataset.color = '#FFFFFF';
        w = w || 170; h = h || 42;
    }

    const boxH = h || 34;
    el.style.left = Math.max(0, x - w / 2) + 'px';
    el.style.top = Math.max(0, y - boxH / 2) + 'px';
    el.style.width = w + 'px';
    if (type !== 'text' && h) el.style.height = h + 'px';

    // Poignées
    const remove = document.createElement('button');
    remove.className = 'ed-remove';
    remove.type = 'button';
    remove.innerHTML = '&#10005;';
    remove.addEventListener('pointerdown', ev => ev.stopPropagation());
    remove.addEventListener('click', ev => { ev.stopPropagation(); removeEditorEl(el); });

    const resize = document.createElement('span');
    resize.className = 'ed-resize';
    attachResize(resize, el);

    el.appendChild(remove);
    el.appendChild(resize);
    attachElementDrag(el);
    editorOverlay.appendChild(el);
    el._fresh = true;
    if (type === 'whiteout' && !opts.noHistory) edSmartWhiteout(el);
    selectEditor(el);
    return el;
}

// ==============================================
// ÉDITEUR : modification du PDF lui-même (moteur pdf-edit.js)
// Le texte existant est réécrit DANS le PDF (police d'origine, aucun cache) ;
// après chaque validation la page est ré-affichée depuis le PDF modifié :
// ce que l'on voit est exactement ce qui sera téléchargé.
// ==============================================
let edSession = null;        // { doc (pdf-lib), engine (PdfEdit), bytes }
let edPdfjs = null;          // document pdf.js des octets courants
let edDirty = false;         // le PDF lui-même a été modifié
let edBusy = false;
let edLineEditor = null;     // édition en cours d'une ligne existante

let edEncryptedWarned = false;
async function ensureEditSession() {
    if (!state.originalPdfBytes || state.uploadedFileType !== 'pdf' || typeof PdfEdit === 'undefined') return null;
    if (edSession && edSession.bytes === state.originalPdfBytes) return edSession;
    let doc;
    try {
        doc = await PDFLib.PDFDocument.load(state.originalPdfBytes.slice(0));
    } catch (e) {
        // PDF protégé : seules les superpositions (texte, cache…) restent possibles
        if (!edEncryptedWarned) {
            edEncryptedWarned = true;
            alert('Ce PDF est protégé : son texte ne peut pas être réécrit directement.\nUtilisez « Cache » et « Texte » pour le modifier.');
        }
        return null;
    }
    showLoader();
    try {
        const engine = await PdfEdit.create(doc);
        edSession = { doc, engine, bytes: state.originalPdfBytes };
    } finally { hideLoader(); }
    return edSession;
}

async function edPdfjsDoc() {
    if (edPdfjs && edPdfjs.bytes === state.originalPdfBytes) return edPdfjs.doc;
    if (edPdfjs) { try { edPdfjs.doc.destroy(); } catch (e) { /* ignoré */ } }
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(state.originalPdfBytes.slice(0)) }).promise;
    edPdfjs = { bytes: state.originalPdfBytes, doc };
    return doc;
}

// Ré-affiche une page depuis le PDF courant (rendu hors écran : pas de
// scintillement)
async function rerenderPdfPage(pageNum) {
    const cont = document.querySelector(`.pdf-page-container[data-page-number="${pageNum}"]`);
    const canvas = cont ? cont.querySelector('.pdf-page-canvas') : null;
    if (!canvas) return;
    const doc = await edPdfjsDoc();
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: state.renderScale || 1.5 });
    const off = document.createElement('canvas');
    off.width = Math.round(viewport.width); off.height = Math.round(viewport.height);
    await page.render({ canvasContext: off.getContext('2d'), viewport }).promise;
    canvas.width = off.width; canvas.height = off.height;
    canvas.getContext('2d').drawImage(off, 0, 0);
    if (!state.pageViewports) state.pageViewports = {};
    state.pageViewports[pageNum] = { transform: viewport.transform.slice(), width: viewport.width, height: viewport.height };
}

// Ré-affiche tout le document (après une opération sur les pages)
async function edReloadAll() {
    const file = new File([state.originalPdfBytes.slice(0)], (state.uploadedFile && state.uploadedFile.name) || 'document.pdf', { type: 'application/pdf' });
    const keep = state.originalPdfBytes;
    await loadPDF(file);
    state.originalPdfBytes = keep;
    if (edSession) edSession.bytes = keep;
    syncEditorOverlayHeight();
    renderPageTools();
}

// Enregistre le document modifié puis ré-affiche les pages touchées
async function edCommitDoc(pages) {
    const bytes = await edSession.doc.save();
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    state.originalPdfBytes = buf;
    edSession.bytes = buf;
    edDirty = true;
    if (pages === 'all') await edReloadAll();
    else for (const p of pages) await rerenderPdfPage(p);
    if (editorMode && editorTool === 'edit-text') showEditTextTargets();
}

// Coordonnées : espace PDF de la page <-> pixels du canvas <-> document affiché
function edPageGeom(pageNum) {
    const cont = document.querySelector(`.pdf-page-container[data-page-number="${pageNum}"]`);
    const canvas = cont ? cont.querySelector('.pdf-page-canvas') : null;
    const vp = state.pageViewports && state.pageViewports[pageNum];
    if (!canvas || !vp) return null;
    const dp = documentPreview.getBoundingClientRect();
    const r = canvas.getBoundingClientRect();
    const k = r.width / canvas.width;
    const t = vp.transform;
    return {
        canvas, k, t,
        toDoc: (x, y) => [r.left - dp.left + (t[0] * x + t[2] * y + t[4]) * k, r.top - dp.top + (t[1] * x + t[3] * y + t[5]) * k],
        // Vecteur écran (px document) -> vecteur PDF
        vecToPdf: (dx, dy) => {
            const a = t[0] * k, b = t[1] * k, c = t[2] * k, d = t[3] * k;
            const det = a * d - b * c || 1;
            return [(d * dx - c * dy) / det, (-b * dx + a * dy) / det];
        },
        toPdf: (dx, dy) => {
            const cx = (dx - (r.left - dp.left)) / k - t[4], cy = (dy - (r.top - dp.top)) / k - t[5];
            const det = t[0] * t[3] - t[1] * t[2] || 1;
            return [(t[3] * cx - t[2] * cy) / det, (-t[1] * cx + t[0] * cy) / det];
        }
    };
}

function edBoxToDoc(g, box) {
    const pts = [g.toDoc(box[0], box[1]), g.toDoc(box[2], box[1]), g.toDoc(box[2], box[3]), g.toDoc(box[0], box[3])];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

// Couleur de fond autour d'une zone (médiane de l'anneau extérieur) : sert au
// cache « couleur du fond » et à l'éditeur de ligne
function sampleBgColor(canvas, x, y, w, h) {
    try {
        const pad = 3;
        const x0 = Math.max(0, Math.floor(x - pad)), y0 = Math.max(0, Math.floor(y - pad));
        const x1 = Math.min(canvas.width, Math.ceil(x + w + pad)), y1 = Math.min(canvas.height, Math.ceil(y + h + pad));
        if (x1 - x0 < 2 || y1 - y0 < 2) return '#ffffff';
        const d = canvas.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data;
        const W = x1 - x0, H = y1 - y0;
        const rs = [], gs = [], bs = [];
        for (let yy = 0; yy < H; yy++) {
            for (let xx = 0; xx < W; xx++) {
                if (xx >= pad && xx < W - pad && yy >= pad && yy < H - pad) continue;   // anneau seulement
                const i = (yy * W + xx) * 4;
                rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]);
            }
        }
        const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1] || 255; };
        const hex = v => v.toString(16).padStart(2, '0');
        return '#' + hex(med(rs)) + hex(med(gs)) + hex(med(bs));
    } catch (e) { return '#ffffff'; }
}

// Couleur d'origine d'une ligne (opérateur de remplissage PDF) en CSS
function pdfFillToCss(fill) {
    if (!fill || !fill.args) return '#111111';
    const v = fill.args.filter(a => a !== '' && a[0] !== '/').map(Number);
    const c = (x) => Math.round(Math.max(0, Math.min(1, x)) * 255);
    if ((fill.op === 'g' || ((fill.op === 'sc' || fill.op === 'scn') && v.length === 1))) return `rgb(${c(v[0])},${c(v[0])},${c(v[0])})`;
    if (fill.op === 'rg' || ((fill.op === 'sc' || fill.op === 'scn') && v.length === 3)) return `rgb(${c(v[0])},${c(v[1])},${c(v[2])})`;
    if (fill.op === 'k' || v.length === 4) {
        const [C, M, Y, K] = v;
        return `rgb(${c((1 - C) * (1 - K))},${c((1 - M) * (1 - K))},${c((1 - Y) * (1 - K))})`;
    }
    return '#111111';
}

const ED_CSS_FONT = {
    Helvetica: "Helvetica, Arial, 'Liberation Sans', sans-serif",
    Times: "'Times New Roman', Times, 'Liberation Serif', serif",
    Courier: "'Courier New', Courier, 'Liberation Mono', monospace"
};
function edCssFamily(stdName) {
    const fam = /^Times/.test(stdName || '') ? 'Times' : /^Courier/.test(stdName || '') ? 'Courier' : 'Helvetica';
    return ED_CSS_FONT[fam];
}

// ---------- Cibles « Modifier texte » ----------
// Chaque ligne de texte du PDF devient une cible : clic = réécrire, glisser =
// déplacer la ligne (le texte reste celui du PDF, à la nouvelle place)
async function showEditTextTargets() {
    removeEditTextTargets();
    if (!editorOverlay || !documentLoaded) return;
    const pagesContainer = document.getElementById('pdf-pages-container');
    if (!pagesContainer) return;
    let sess = null;
    try { sess = await ensureEditSession(); } catch (e) { console.warn('Session d\'édition :', e); }
    if (!sess) return;
    if (editorTool !== 'edit-text') return;
    let total = 0;
    pagesContainer.querySelectorAll('.pdf-page-container').forEach(cont => {
        const pageNum = parseInt(cont.dataset.pageNumber);
        const g = edPageGeom(pageNum);
        if (!g) return;
        let lines = [];
        try { lines = sess.engine.lines(pageNum - 1); } catch (e) { lines = []; }
        for (const line of lines) {
            if (!line.text.trim()) continue;
            total++;
            const r = edBoxToDoc(g, line.box);
            if (r.width < 2 || r.height < 2) continue;
            const t = document.createElement('div');
            t.className = 'edit-text-target' + (line.editable ? '' : ' ed-target-fallback');
            t.style.left = (r.left - 2) + 'px';
            t.style.top = (r.top - 1) + 'px';
            t.style.width = (r.width + 4) + 'px';
            t.style.height = (r.height + 2) + 'px';
            t.title = line.editable ? 'Cliquer pour modifier · glisser pour déplacer' : 'Texte à police spéciale : réécriture par superposition';
            attachTargetPointer(t, pageNum, line, r);
            editorOverlay.appendChild(t);
        }
    });
    if (total === 0) {
        alert('Aucun texte détecté dans ce document.\nS\'il s\'agit d\'un scan (image), le texte n\'est pas modifiable directement : utilisez l\'outil « Cache » + « Texte » pour le recouvrir.');
    }
}

function removeEditTextTargets() {
    if (editorOverlay) editorOverlay.querySelectorAll('.edit-text-target').forEach(t => t.remove());
}

function attachTargetPointer(t, pageNum, line, r) {
    t.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (edBusy) return;
        const sx = e.clientX, sy = e.clientY;
        let ghost = null;
        const move = (ev) => {
            const dx = ev.clientX - sx, dy = ev.clientY - sy;
            if (!ghost && Math.hypot(dx, dy) > 6 && line.editable) {
                // Aperçu de la ligne qui suit le doigt (copie des pixels)
                ghost = document.createElement('canvas');
                ghost.className = 'ed-line-ghost';
                const g = edPageGeom(pageNum);
                const sc = 1 / g.k;
                ghost.width = Math.max(1, Math.round(r.width * sc)); ghost.height = Math.max(1, Math.round(r.height * sc));
                const cr = g.canvas.getBoundingClientRect(), dp = documentPreview.getBoundingClientRect();
                ghost.getContext('2d').drawImage(g.canvas, (r.left - (cr.left - dp.left)) * sc, (r.top - (cr.top - dp.top)) * sc,
                    ghost.width, ghost.height, 0, 0, ghost.width, ghost.height);
                ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px';
                ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px';
                editorOverlay.appendChild(ghost);
                t.classList.add('ed-target-moving');
            }
            if (ghost) ghost.style.transform = `translate(${dx}px, ${dy}px)`;
        };
        const up = async (ev) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            const dx = ev.clientX - sx, dy = ev.clientY - sy;
            if (ghost) {
                ghost.remove();
                t.classList.remove('ed-target-moving');
                const g = edPageGeom(pageNum);
                const [pdx, pdy] = g.vecToPdf(dx, dy);
                await edApplyLine(pageNum, line, line.text, { dx: pdx, dy: pdy });
                return;
            }
            openLineEditor(pageNum, line, r, { x: ev.clientX, y: ev.clientY });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    });
}

// ---------- Édition en place d'une ligne existante ----------
function openLineEditor(pageNum, line, r, caretPoint) {
    if (edLineEditor) commitLineEditor();
    const g = edPageGeom(pageNum);
    if (!g) return;
    const rotated = Math.abs(line.angle) > 2;
    const fontPx = Math.max(7, line.size * (state.renderScale || 1.5) * g.k);
    const cr = g.canvas.getBoundingClientRect(), dp = documentPreview.getBoundingClientRect();
    const bg = sampleBgColor(g.canvas, (r.left - (cr.left - dp.left)) / g.k, (r.top - (cr.top - dp.top)) / g.k, r.width / g.k, r.height / g.k);
    const box = document.createElement('div');
    box.className = 'ed-line-editor' + (rotated ? ' ed-line-pop' : '');
    const c = document.createElement('div');
    c.className = 'ed-line-content';
    c.setAttribute('contenteditable', 'true');
    c.setAttribute('spellcheck', 'false');
    c.textContent = line.text;
    c.style.fontSize = fontPx + 'px';
    c.style.fontFamily = edCssFamily(line.fallback);
    c.style.fontWeight = line.bold ? '700' : '400';
    c.style.fontStyle = line.italic ? 'italic' : 'normal';
    c.style.color = pdfFillToCss(line.color);
    if (!rotated) {
        box.style.left = (r.left - 1) + 'px';
        box.style.top = (r.top - 1) + 'px';
        box.style.minWidth = (r.width + 2) + 'px';
        c.style.minHeight = r.height + 'px';
        c.style.lineHeight = Math.max(r.height, fontPx * 1.1) + 'px';
        c.style.background = bg;
    } else {
        box.style.left = Math.max(4, r.left - 40) + 'px';
        box.style.top = Math.max(4, r.top - 44) + 'px';
        c.style.fontSize = Math.max(14, Math.min(22, fontPx)) + 'px';
    }
    // Barre d'actions : valider / supprimer la ligne / annuler
    const bar = document.createElement('div');
    bar.className = 'ed-line-bar';
    const mk = (cls, title, svg, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = cls; b.title = title; b.innerHTML = svg;
        b.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); });
        b.addEventListener('click', ev => { ev.stopPropagation(); fn(); });
        bar.appendChild(b);
    };
    mk('ed-lb-ok', 'Valider (Entrée)', '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>', () => commitLineEditor());
    mk('ed-lb-del', 'Supprimer cette ligne', '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>', () => { c.textContent = ''; commitLineEditor(); });
    mk('ed-lb-cancel', 'Annuler (Échap)', '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>', () => closeLineEditor());
    box.appendChild(bar);
    box.appendChild(c);
    editorOverlay.appendChild(box);
    edLineEditor = { box, c, pageNum, line, opts: {}, baseFontPx: fontPx };
    refreshFormatBar();
    // Curseur au point cliqué
    setTimeout(() => {
        c.focus();
        const sel = window.getSelection();
        sel.removeAllRanges();
        let placed = false;
        try {
            let rg = null;
            if (caretPoint && document.caretRangeFromPoint) rg = document.caretRangeFromPoint(caretPoint.x, caretPoint.y);
            else if (caretPoint && document.caretPositionFromPoint) {
                const pos = document.caretPositionFromPoint(caretPoint.x, caretPoint.y);
                if (pos) { rg = document.createRange(); rg.setStart(pos.offsetNode, pos.offset); }
            }
            if (rg && c.contains(rg.startContainer)) { rg.collapse(true); sel.addRange(rg); placed = true; }
        } catch (e) { /* repli */ }
        if (!placed) { const rg = document.createRange(); rg.selectNodeContents(c); rg.collapse(false); sel.addRange(rg); }
    }, 0);
    c.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); commitLineEditor(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); closeLineEditor(); }
    });
    c.addEventListener('blur', () => {
        // Laisser passer un clic sur la barre de format / d'actions
        setTimeout(() => {
            if (edLineEditor && edLineEditor.c === c && document.activeElement !== c &&
                !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#editor-format'))) {
                commitLineEditor();
            }
        }, 150);
    });
}

function closeLineEditor() {
    if (!edLineEditor) return;
    edLineEditor.box.remove();
    edLineEditor = null;
    refreshFormatBar();
}

function commitLineEditor() {
    if (!edLineEditor) return;
    const { c, pageNum, line, opts } = edLineEditor;
    const text = (c.innerText || '').replace(/\u00A0/g, ' ').replace(/\r/g, '').replace(/\n+$/, '');
    closeLineEditor();
    const changedStyle = opts.color || (opts.sizeScale && Math.abs(opts.sizeScale - 1) > 0.001);
    if (text === line.text && !changedStyle) return;
    edApplyLine(pageNum, line, text, opts);
}

// Applique une modification de ligne au PDF (ou, pour une police non gérée,
// une réécriture par superposition)
async function edApplyLine(pageNum, line, text, opts) {
    if (edBusy) return;
    edBusy = true;
    showLoader();
    try {
        const sess = await ensureEditSession();
        if (!sess) return;
        if (!line.editable) {
            edOverlayReplace(pageNum, line, text);
            return;
        }
        edHistoryPush();
        if (!text.trim()) sess.engine.deleteLine(pageNum - 1, line.id);
        else sess.engine.editLine(pageNum - 1, line.id, text, opts || {});
        await edCommitDoc([pageNum]);
    } catch (err) {
        console.error('Modification du texte :', err);
        alert('Modification impossible : ' + err.message);
    } finally {
        edBusy = false;
        hideLoader();
    }
}

// Repli (polices dessinées, CJK…) : cache couleur du fond + texte ajouté
function edOverlayReplace(pageNum, line, text) {
    const g = edPageGeom(pageNum);
    if (!g) return;
    const r = edBoxToDoc(g, line.box);
    edHistoryPush();
    const cover = addEditorElement('whiteout', r.left + r.width / 2, r.top + r.height / 2, { w: r.width + 4, h: r.height + 2, noHistory: true });
    edSmartWhiteout(cover);
    if (text.trim()) {
        const fontPx = Math.max(7, line.size * (state.renderScale || 1.5) * g.k * 0.95);
        const el = addEditorElement('text', 0, 0, { text, noHistory: true });
        el.style.left = r.left + 'px';
        el.style.top = (r.top - fontPx * 0.12) + 'px';
        el.style.width = 'auto';
        el.style.whiteSpace = 'pre';
        el.style.padding = '0';
        el.style.fontSize = fontPx + 'px';
        el.style.color = pdfFillToCss(line.color);
        el.dataset.color = el.style.color;
        el.dataset.font = /^Times/.test(line.fallback) ? 'Times' : /^Courier/.test(line.fallback) ? 'Courier' : 'Helvetica';
        el.style.fontFamily = ED_CSS_FONT[el.dataset.font];
        if (line.bold) el.style.fontWeight = '700';
    }
    deselectEditor();
}

// Cache : prend la couleur du fond sous lui (invisible sur fond coloré)
function edSmartWhiteout(el) {
    if (!el || el.dataset.type !== 'whiteout') return;
    const cr = el.getBoundingClientRect();
    const cont = Array.from(document.querySelectorAll('.pdf-page-container')).find(cn => {
        const pr = cn.getBoundingClientRect();
        return cr.top + cr.height / 2 >= pr.top && cr.top + cr.height / 2 <= pr.bottom;
    });
    const canvas = cont ? cont.querySelector('.pdf-page-canvas') : documentPreview.querySelector('canvas');
    if (!canvas || !canvas.getContext) return;
    const r = canvas.getBoundingClientRect();
    const k = canvas.width / r.width;
    const col = sampleBgColor(canvas, (cr.left - r.left) * k, (cr.top - r.top) * k, cr.width * k, cr.height * k);
    el.dataset.color = col;
    el.style.background = col;
}

// ---------- Gomme à texte : glisser un rectangle ----------
function edStartErase(e) {
    const dp = documentPreview.getBoundingClientRect();
    const x0 = e.clientX - dp.left, y0 = e.clientY - dp.top;
    const sel = document.createElement('div');
    sel.className = 'ed-erase-rect';
    sel.style.left = x0 + 'px'; sel.style.top = y0 + 'px';
    editorOverlay.appendChild(sel);
    const move = (ev) => {
        const x = ev.clientX - dp.left, y = ev.clientY - dp.top;
        sel.style.left = Math.min(x0, x) + 'px'; sel.style.top = Math.min(y0, y) + 'px';
        sel.style.width = Math.abs(x - x0) + 'px'; sel.style.height = Math.abs(y - y0) + 'px';
    };
    const up = async (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const x = ev.clientX - dp.left, y = ev.clientY - dp.top;
        sel.remove();
        const L = Math.min(x0, x), T = Math.min(y0, y), W = Math.abs(x - x0), H = Math.abs(y - y0);
        if (W < 4 || H < 4) return;
        await edEraseArea(L, T, W, H);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
}

async function edEraseArea(L, T, W, H) {
    if (edBusy) return;
    // Page sous le centre de la zone
    const dp = documentPreview.getBoundingClientRect();
    const cy = dp.top + T + H / 2;
    const cont = Array.from(document.querySelectorAll('.pdf-page-container')).find(cn => {
        const pr = cn.getBoundingClientRect();
        return cy >= pr.top && cy <= pr.bottom;
    });
    let erased = 0;
    if (cont && state.uploadedFileType === 'pdf') {
        const pageNum = parseInt(cont.dataset.pageNumber);
        edBusy = true;
        showLoader();
        try {
            const sess = await ensureEditSession();
            const g = edPageGeom(pageNum);
            if (sess && g) {
                const a = g.toPdf(L, T), b = g.toPdf(L + W, T + H);
                const rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
                edHistoryPush();
                erased = sess.engine.eraseRect(pageNum - 1, rect);
                if (erased) await edCommitDoc([pageNum]);
                else edHistory.undo.pop();
            }
        } catch (err) {
            console.warn('Gomme à texte :', err);
        } finally {
            edBusy = false;
            hideLoader();
        }
    }
    // Rien à retirer dans le PDF (image, forme, scan) : cache couleur du fond
    if (!erased) {
        const el = addEditorElement('whiteout', L + W / 2, T + H / 2, { w: W, h: H });
        edSmartWhiteout(el);
        deselectEditor();
    }
}

// ---------- Annuler / Rétablir ----------
const edHistory = { undo: [], redo: [] };

function serializeOverlay() {
    if (!editorOverlay) return [];
    return Array.from(editorOverlay.querySelectorAll('.editor-el')).map(el => {
        const content = el.querySelector('.editor-text-content');
        const img = el.querySelector('img');
        return {
            type: el.dataset.type,
            css: el.style.cssText,
            data: Object.assign({}, el.dataset),
            text: content ? content.innerText : null,
            src: img ? img.src : null
        };
    });
}

function restoreOverlay(list) {
    if (!editorOverlay) return;
    editorOverlay.querySelectorAll('.editor-el').forEach(e => e.remove());
    editorSelected = null;
    for (const it of list) {
        const el = addEditorElement(it.type, 0, 0, { text: it.text, src: it.src, aspect: parseFloat(it.data.aspect) || undefined, noHistory: true });
        if (!el) continue;
        el.style.cssText = it.css;
        Object.keys(it.data).forEach(k => { el.dataset[k] = it.data[k]; });
        el.classList.remove('selected', 'editing');
    }
    deselectEditor();
}

function edSnapshot() { return { bytes: state.originalPdfBytes, overlay: serializeOverlay(), dirty: edDirty }; }

function edHistoryPush() {
    edHistory.undo.push(edSnapshot());
    if (edHistory.undo.length > 40) edHistory.undo.shift();
    edHistory.redo = [];
    edUpdateUndoUI();
}

function edHistoryReset() {
    edHistory.undo = []; edHistory.redo = [];
    edDirty = false;
    edUpdateUndoUI();
}

async function edRestore(snap) {
    const bytesChanged = snap.bytes !== state.originalPdfBytes;
    if (bytesChanged) {
        state.originalPdfBytes = snap.bytes;
        edSession = null;
        await edReloadAll();
    }
    restoreOverlay(snap.overlay);
    edDirty = snap.dirty;
    if (editorMode && editorTool === 'edit-text') showEditTextTargets();
}

async function edUndo() {
    if (!edHistory.undo.length || edBusy) return;
    closeLineEditor();
    edBusy = true;
    try {
        edHistory.redo.push(edSnapshot());
        await edRestore(edHistory.undo.pop());
    } finally { edBusy = false; edUpdateUndoUI(); }
}

async function edRedo() {
    if (!edHistory.redo.length || edBusy) return;
    closeLineEditor();
    edBusy = true;
    try {
        edHistory.undo.push(edSnapshot());
        await edRestore(edHistory.redo.pop());
    } finally { edBusy = false; edUpdateUndoUI(); }
}

function edUpdateUndoUI() {
    const u = document.getElementById('ed-undo'), r = document.getElementById('ed-redo');
    if (u) u.disabled = !edHistory.undo.length;
    if (r) r.disabled = !edHistory.redo.length;
}

// ---------- Pages : pivoter, déplacer, supprimer, insérer, ajouter ----------
function renderPageTools() {
    document.querySelectorAll('.pdf-page-container').forEach(cont => {
        if (cont.querySelector('.ed-page-tools')) return;
        const pageNum = parseInt(cont.dataset.pageNumber);
        const bar = document.createElement('div');
        bar.className = 'ed-page-tools';
        const tools = [
            ['rotate', 'Pivoter la page', '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>'],
            ['up', 'Monter la page', '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>'],
            ['down', 'Descendre la page', '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>'],
            ['insert', 'Insérer une page blanche après', '<path d="M12 5v14M5 12h14"/>'],
            ['delete', 'Supprimer la page', '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>']
        ];
        tools.forEach(([kind, title, path]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ed-page-btn' + (kind === 'delete' ? ' ed-page-del' : '');
            b.title = title;
            b.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
            b.addEventListener('pointerdown', e => e.stopPropagation());
            b.addEventListener('click', (e) => { e.stopPropagation(); edPageOp(kind, pageNum); });
            bar.appendChild(b);
        });
        cont.appendChild(bar);
    });
}

// Position des éléments ajoutés, par page (pour les replacer après l'opération)
function captureOverlayPositions() {
    const conts = Array.from(document.querySelectorAll('.pdf-page-container'));
    return Array.from(editorOverlay ? editorOverlay.querySelectorAll('.editor-el') : []).map(el => {
        const er = el.getBoundingClientRect();
        const cy = er.top + er.height / 2;
        const cont = conts.find(c => { const r = c.getBoundingClientRect(); return cy >= r.top && cy <= r.bottom; }) || conts[0];
        const cr = cont.querySelector('.pdf-page-canvas').getBoundingClientRect();
        return { el, page: parseInt(cont.dataset.pageNumber) - 1, fx: (er.left - cr.left) / cr.width, fy: (er.top - cr.top) / cr.height };
    });
}

function restoreOverlayPositions(list, map) {
    const dp = documentPreview.getBoundingClientRect();
    list.forEach(({ el, page, fx, fy }) => {
        const np = map(page);
        if (np < 0) { el.remove(); return; }
        const cont = document.querySelector(`.pdf-page-container[data-page-number="${np + 1}"]`);
        if (!cont) { el.remove(); return; }
        const cr = cont.querySelector('.pdf-page-canvas').getBoundingClientRect();
        el.style.left = (cr.left - dp.left + fx * cr.width) + 'px';
        el.style.top = (cr.top - dp.top + fy * cr.height) + 'px';
    });
}

async function edPageOp(kind, pageNum) {
    if (edBusy) return;
    const sess = await ensureEditSession();
    if (!sess) return;
    const doc = sess.doc;
    const n = doc.getPageCount();
    const i = pageNum - 1;
    if (kind === 'delete' && n <= 1) { alert('Le document doit garder au moins une page.'); return; }
    if ((kind === 'up' && i === 0) || (kind === 'down' && i === n - 1)) return;
    if (kind === 'delete' && !confirm(`Supprimer la page ${pageNum} ?`)) return;
    edBusy = true;
    showLoader();
    try {
        closeLineEditor();
        edHistoryPush();
        const positions = captureOverlayPositions();
        let map = p => p;
        if (kind === 'rotate') {
            const pg = doc.getPage(i);
            pg.setRotation(PDFLib.degrees(((pg.getRotation().angle || 0) + 90) % 360));
        } else if (kind === 'delete') {
            doc.removePage(i);
            map = p => (p === i ? -1 : p > i ? p - 1 : p);
        } else if (kind === 'up' || kind === 'down') {
            const j = kind === 'up' ? i - 1 : i + 1;
            const pg = doc.getPage(i);
            doc.removePage(i);
            doc.insertPage(j, pg);
            map = p => (p === i ? j : p === j ? i : p);
        } else if (kind === 'insert') {
            const { width, height } = doc.getPage(i).getSize();
            doc.insertPage(i + 1, [width, height]);
            map = p => (p > i ? p + 1 : p);
        }
        sess.engine = await PdfEdit.create(doc);
        await edCommitDoc('all');
        restoreOverlayPositions(positions, map);
    } catch (err) {
        console.error('Opération sur la page :', err);
        alert('Opération impossible : ' + err.message);
    } finally {
        edBusy = false;
        hideLoader();
    }
}

// Ajouter des pages : PDF (toutes ses pages) ou images (une page chacune)
async function edAddPages(files) {
    if (!files || !files.length || edBusy) return;
    const sess = await ensureEditSession();
    if (!sess) return;
    edBusy = true;
    showLoader();
    try {
        edHistoryPush();
        const positions = captureOverlayPositions();
        const doc = sess.doc;
        for (const f of files) {
            const bytes = await f.arrayBuffer();
            if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
                const other = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
                const copied = await doc.copyPages(other, other.getPageIndices());
                copied.forEach(p => doc.addPage(p));
            } else if (f.type.startsWith('image/')) {
                // Image ramenée en PNG/JPEG puis posée sur une page A4
                const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(f));
                const cv = document.createElement('canvas');
                cv.width = bmp.width; cv.height = bmp.height;
                cv.getContext('2d').drawImage(bmp, 0, 0);
                const jpg = await fetch(cv.toDataURL('image/jpeg', 0.92)).then(r => r.arrayBuffer());
                const img = await doc.embedJpg(jpg);
                const W = 595.28, H = 841.89;
                const s = Math.min(W / img.width, H / img.height);
                const page = doc.addPage([W, H]);
                page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
            }
        }
        sess.engine = await PdfEdit.create(doc);
        await edCommitDoc('all');
        restoreOverlayPositions(positions, p => p);
    } catch (err) {
        console.error('Ajout de pages :', err);
        alert('Ajout impossible : ' + err.message);
    } finally {
        edBusy = false;
        hideLoader();
    }
}

function removeEditorEl(el, noHistory) {
    if (!el) return;
    if (!noHistory) edHistoryPush();
    if (editorSelected === el) editorSelected = null;
    el.remove();
    refreshFormatBar();
}

function selectEditor(el) {
    deselectEditor();
    editorSelected = el;
    el.classList.add('selected');
    refreshFormatBar();
}

function deselectEditor() {
    if (editorOverlay) editorOverlay.querySelectorAll('.editor-el.selected').forEach(e => e.classList.remove('selected'));
    editorSelected = null;
    refreshFormatBar();
}

// Barre de format toujours visible en mode éditeur (évite les sauts de mise en page).
// Sans sélection : règle les valeurs par défaut du prochain élément.
// Avec sélection : édite l'élément sélectionné.
function refreshFormatBar() {
    if (!edFormat) return;
    if (!editorMode) { edFormat.style.display = 'none'; return; }
    edFormat.style.display = 'flex';

    const el = editorSelected;
    const t = el ? el.dataset.type : null;
    // Ligne existante en cours d'édition : couleur et taille seulement
    if (edLineEditor) {
        if (edColorsWrap) edColorsWrap.style.display = 'flex';
        if (edSizeWrap) edSizeWrap.style.display = 'flex';
        if (edBoldBtn) edBoldBtn.style.display = 'none';
        if (edItalicBtn) edItalicBtn.style.display = 'none';
        if (edFontSel) edFontSel.style.display = 'none';
        if (edDeleteBtn) edDeleteBtn.style.display = 'none';
        if (edFontSizeInput) {
            // Curseur relatif à la taille d'origine de la ligne (×0,5 à ×3)
            const base = edLineEditor.baseFontPx;
            edFontSizeInput.min = (base * 0.5).toFixed(2);
            edFontSizeInput.max = (base * 3).toFixed(2);
            edFontSizeInput.step = '0.01';
            edFontSizeInput.value = parseFloat(edLineEditor.c.style.fontSize) || base;
        }
        return;
    }
    if (edFontSizeInput && edFontSizeInput.step !== '1') {
        edFontSizeInput.min = '10'; edFontSizeInput.max = '72'; edFontSizeInput.step = '1';
    }
    // Modifier texte / gomme / cache sans sélection : rien à régler
    if (!el && editorTool !== 'text' && editorTool !== 'rect') { edFormat.style.display = 'none'; return; }
    // Couleur / taille / gras : pertinents pour texte & formes (et comme réglages par défaut)
    const showColor = !el || t === 'text' || t === 'rect';
    const showSize  = !el || t === 'text';
    const showBold  = !el || t === 'text';
    if (edColorsWrap) edColorsWrap.style.display = showColor ? 'flex' : 'none';
    if (edSizeWrap)   edSizeWrap.style.display   = showSize ? 'flex' : 'none';
    if (edBoldBtn)    edBoldBtn.style.display     = showBold ? 'inline-flex' : 'none';
    if (edItalicBtn)  edItalicBtn.style.display   = showBold ? 'inline-flex' : 'none';
    if (edFontSel)    edFontSel.style.display     = showBold ? 'inline-block' : 'none';
    if (edDeleteBtn)  edDeleteBtn.style.display   = el ? 'inline-flex' : 'none';

    if (el && t === 'text') {
        if (edFontSizeInput) edFontSizeInput.value = parseInt(el.style.fontSize) || editorFontSize;
        if (edBoldBtn) edBoldBtn.classList.toggle('active', el.style.fontWeight === '700');
        if (edItalicBtn) edItalicBtn.classList.toggle('active', el.style.fontStyle === 'italic');
        if (edFontSel) edFontSel.value = el.dataset.font || 'Helvetica';
    } else {
        if (edFontSizeInput) edFontSizeInput.value = editorFontSize;
        if (edBoldBtn) edBoldBtn.classList.toggle('active', editorBold);
        if (edItalicBtn) edItalicBtn.classList.toggle('active', editorItalic);
        if (edFontSel) edFontSel.value = editorFont;
    }
    const cur = (el ? (el.dataset.color || '#111111') : editorColor).toLowerCase();
    document.querySelectorAll('.ed-color-swatch').forEach(s =>
        s.classList.toggle('active', (s.dataset.edColor || '').toLowerCase() === cur));
}

function attachElementDrag(el) {
    el.addEventListener('pointerdown', (e) => {
        if (!editorMode) return;
        if (e.target.closest('.ed-resize') || e.target.closest('.ed-remove')) return;
        if (el.classList.contains('editing')) return;      // édition texte en cours
        if (editorTool !== 'select') return;               // en mode ajout, ne pas déplacer
        e.preventDefault();
        selectEditor(el);
        const startX = e.clientX, startY = e.clientY;
        const origL = parseFloat(el.style.left) || 0;
        const origT = parseFloat(el.style.top) || 0;
        let movedOnce = false;
        function move(ev) {
            const dx = ev.clientX - startX, dy = ev.clientY - startY;
            if (!movedOnce && Math.hypot(dx, dy) > 2) { movedOnce = true; edHistoryPush(); }
            const maxL = (editorOverlay.clientWidth || 9999) - el.offsetWidth;
            const maxT = (editorOverlay.clientHeight || 99999) - el.offsetHeight;
            el.style.left = Math.max(0, Math.min(origL + dx, maxL)) + 'px';
            el.style.top = Math.max(0, Math.min(origT + dy, maxT)) + 'px';
        }
        function up() {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            if (movedOnce) edSmartWhiteout(el);
        }
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    });

    if (el.dataset.type === 'text') {
        el.addEventListener('dblclick', (e) => startEditingText(el, { x: e.clientX, y: e.clientY }));
    }
}

function attachResize(handle, el) {
    handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectEditor(el);
        edHistoryPush();
        const startX = e.clientX, startY = e.clientY;
        const startW = el.offsetWidth, startH = el.offsetHeight;
        const type = el.dataset.type;
        const aspect = parseFloat(el.dataset.aspect) || (startW / Math.max(1, startH));
        function move(ev) {
            let w = Math.max(28, startW + (ev.clientX - startX));
            if (type === 'image') {
                el.style.width = w + 'px';
                el.style.height = Math.max(20, Math.round(w / aspect)) + 'px';
            } else if (type === 'text') {
                el.style.width = w + 'px';  // hauteur auto selon le contenu
            } else {
                let h = Math.max(16, startH + (ev.clientY - startY));
                el.style.width = w + 'px';
                el.style.height = h + 'px';
            }
        }
        function up() {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            edSmartWhiteout(el);
        }
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    });
}

// caretPoint {x, y} facultatif : place le curseur au point cliqué
// (sinon : tout sélectionner — utile pour le placeholder d'un texte ajouté)
function startEditingText(el, caretPoint) {
    if (!el || el.dataset.type !== 'text') return;
    // Historique : un texte déjà présent est mémorisé avant d'être modifié
    if (!el._fresh) edHistoryPush();
    el._fresh = false;
    el.classList.add('editing');
    selectEditor(el);
    const c = el.querySelector('.editor-text-content');
    if (!c) return;

    // Bouton ✓ Valider, visible pendant l'édition (affordance claire,
    // surtout au tactile) — cliquer à côté valide aussi
    if (!el.querySelector('.ed-confirm')) {
        const ok = document.createElement('button');
        ok.className = 'ed-confirm';
        ok.type = 'button';
        ok.title = 'Valider le texte';
        ok.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
        ok.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); });
        ok.addEventListener('click', ev => { ev.stopPropagation(); c.blur(); });
        el.appendChild(ok);
    }

    setTimeout(() => {
        c.focus();
        const sel = window.getSelection();
        sel.removeAllRanges();
        let placed = false;
        if (caretPoint) {
            // Curseur à l'endroit exact du clic (pas de sélection globale)
            try {
                let r = null;
                if (document.caretRangeFromPoint) {
                    r = document.caretRangeFromPoint(caretPoint.x, caretPoint.y);
                } else if (document.caretPositionFromPoint) {
                    const pos = document.caretPositionFromPoint(caretPoint.x, caretPoint.y);
                    if (pos) { r = document.createRange(); r.setStart(pos.offsetNode, pos.offset); }
                }
                if (r && c.contains(r.startContainer)) {
                    r.collapse(true);
                    sel.addRange(r);
                    placed = true;
                }
            } catch (e) { /* fallback ci-dessous */ }
            if (!placed) {
                // Repli : curseur en fin de texte
                const r = document.createRange();
                r.selectNodeContents(c);
                r.collapse(false);
                sel.addRange(r);
                placed = true;
            }
        }
        if (!placed) {
            const r = document.createRange();
            r.selectNodeContents(c);
            sel.addRange(r);
        }
    }, 0);

    // Échap = valider (Entrée insère une nouvelle ligne)
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); c.blur(); } };
    c.addEventListener('keydown', onKey);

    const onBlur = () => {
        el.classList.remove('editing');
        const txt = (c.innerText || '').replace(/\r/g, '');
        if (!txt.trim()) {
            removeEditorEl(el, true);
        } else if (editorSelected === el) {
            // Désélectionner : la modification est validée. Sinon un Backspace
            // ultérieur supprimerait toute la boîte (perçu comme "annulation").
            deselectEditor();
        }
        c.removeEventListener('blur', onBlur);
        c.removeEventListener('keydown', onKey);
    };
    c.addEventListener('blur', onBlur);
}

// Clic sur le document en mode ajout / désélection
if (documentPreview) {
    documentPreview.addEventListener('pointerdown', (e) => {
        if (!editorMode) return;
        if (e.target.closest('.editor-el')) return;   // interaction avec un élément existant
        if (editorTool === 'select') { deselectEditor(); return; }

        // Modifier le texte existant : les cibles cliquables gèrent le clic
        if (editorTool === 'edit-text') { if (edLineEditor) commitLineEditor(); return; }
        // Gomme : glisser un rectangle (l'outil reste actif)
        if (editorTool === 'erase') { e.preventDefault(); edStartErase(e); return; }

        const rect = documentPreview.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        if (editorTool === 'text') {
            const el = addEditorElement('text', x, y);
            startEditingText(el);
        } else if (editorTool === 'rect') {
            addEditorElement('rect', x, y);
        } else if (editorTool === 'whiteout') {
            addEditorElement('whiteout', x, y);
        }
        setEditorTool('select');
    });
}

// Ajout d'image
if (edImageInput) {
    edImageInput.addEventListener('change', () => {
        const file = edImageInput.files && edImageInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const tmp = new Image();
            tmp.onload = () => {
                // Convertir en PNG pour un embed fiable dans le PDF
                const cv = document.createElement('canvas');
                cv.width = tmp.naturalWidth; cv.height = tmp.naturalHeight;
                cv.getContext('2d').drawImage(tmp, 0, 0);
                let pngSrc;
                try { pngSrc = cv.toDataURL('image/png'); } catch (err) { pngSrc = reader.result; }
                const aspect = tmp.naturalWidth / Math.max(1, tmp.naturalHeight);
                // Placer au centre visible du document
                const rect = documentPreview.getBoundingClientRect();
                const x = Math.max(60, (rect.width || 300) / 2);
                const y = Math.max(60, window.scrollY - rect.top + 160);
                addEditorElement('image', x, y, { src: pngSrc, aspect: aspect, w: 200 });
            };
            tmp.src = reader.result;
        };
        reader.readAsDataURL(file);
        edImageInput.value = '';
    });
}

// Barre de format (couleur / taille / gras / supprimer)
document.querySelectorAll('.ed-color-swatch').forEach(sw => {
    sw.addEventListener('click', () => {
        editorColor = sw.dataset.edColor;
        document.querySelectorAll('.ed-color-swatch').forEach(s => s.classList.remove('active'));
        sw.classList.add('active');
        if (edLineEditor) {
            // Couleur d'une ligne existante (appliquée à la validation)
            const c = parseColor(editorColor);
            edLineEditor.opts.color = [c.r, c.g, c.b];
            edLineEditor.c.style.color = editorColor;
            edLineEditor.c.focus();
            return;
        }
        if (editorSelected) {
            edHistoryPush();
            const t = editorSelected.dataset.type;
            if (t === 'text') {
                editorSelected.style.color = editorColor;
                editorSelected.dataset.color = editorColor;
            } else if (t === 'rect') {
                editorSelected.dataset.color = editorColor;
                editorSelected.style.borderColor = editorColor;
                editorSelected.style.background = hexToRgba(editorColor, 0.18);
            }
        }
    });
});

if (edFontSizeInput) {
    let sizeHist = false;
    edFontSizeInput.addEventListener('pointerdown', () => { sizeHist = false; });
    edFontSizeInput.addEventListener('input', () => {
        if (edLineEditor) {
            const px = parseFloat(edFontSizeInput.value) || edLineEditor.baseFontPx;
            edLineEditor.opts.sizeScale = px / edLineEditor.baseFontPx;
            edLineEditor.c.style.fontSize = px + 'px';
            return;
        }
        editorFontSize = parseInt(edFontSizeInput.value) || 18;
        if (editorSelected && editorSelected.dataset.type === 'text') {
            if (!sizeHist) { edHistoryPush(); sizeHist = true; }
            editorSelected.style.fontSize = editorFontSize + 'px';
        }
    });
}

if (edBoldBtn) {
    edBoldBtn.addEventListener('click', () => {
        if (editorSelected && editorSelected.dataset.type === 'text') {
            edHistoryPush();
            const bold = editorSelected.style.fontWeight === '700';
            editorSelected.style.fontWeight = bold ? '400' : '700';
            editorBold = !bold;
            edBoldBtn.classList.toggle('active', !bold);
        } else {
            editorBold = !editorBold;
            edBoldBtn.classList.toggle('active', editorBold);
        }
    });
}

if (edDeleteBtn) {
    edDeleteBtn.addEventListener('click', () => { if (editorSelected) removeEditorEl(editorSelected); });
}

if (edItalicBtn) {
    edItalicBtn.addEventListener('click', () => {
        if (editorSelected && editorSelected.dataset.type === 'text') {
            edHistoryPush();
            const it = editorSelected.style.fontStyle === 'italic';
            editorSelected.style.fontStyle = it ? 'normal' : 'italic';
            editorItalic = !it;
        } else editorItalic = !editorItalic;
        edItalicBtn.classList.toggle('active', editorItalic);
    });
}

if (edFontSel) {
    edFontSel.addEventListener('change', () => {
        editorFont = edFontSel.value;
        if (editorSelected && editorSelected.dataset.type === 'text') {
            edHistoryPush();
            editorSelected.dataset.font = editorFont;
            editorSelected.style.fontFamily = ED_CSS_FONT[editorFont];
        }
    });
}

// Annuler / Rétablir (boutons et Ctrl+Z / Ctrl+Maj+Z / Ctrl+Y)
const edUndoBtn = document.getElementById('ed-undo'), edRedoBtn = document.getElementById('ed-redo');
if (edUndoBtn) edUndoBtn.addEventListener('click', () => edUndo());
if (edRedoBtn) edRedoBtn.addEventListener('click', () => edRedo());
document.addEventListener('keydown', (e) => {
    if (!editorMode || !(e.ctrlKey || e.metaKey)) return;
    const tgt = e.target;
    if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); edUndo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); edRedo(); }
});

// Ajouter des pages (PDF ou images)
const edAddPagesBtn = document.getElementById('ed-add-pages');
const edAddPagesInput = document.getElementById('ed-add-pages-input');
if (edAddPagesBtn && edAddPagesInput) {
    edAddPagesBtn.addEventListener('click', () => edAddPagesInput.click());
    edAddPagesInput.addEventListener('change', async () => {
        const files = Array.from(edAddPagesInput.files || []);
        edAddPagesInput.value = '';
        await edAddPages(files);
    });
}

const editorClearBtn = document.getElementById('editor-clear');
if (editorClearBtn) {
    editorClearBtn.addEventListener('click', () => {
        if (!editorOverlay) return;
        if (!editorOverlay.querySelector('.editor-el')) return;
        if (confirm('Supprimer tous les éléments ajoutés ?')) {
            edHistoryPush();
            editorOverlay.querySelectorAll('.editor-el').forEach(e => e.remove());
            deselectEditor();
        }
    });
}

// Supprimer via clavier
document.addEventListener('keydown', (e) => {
    if (!editorMode || !editorSelected) return;
    if (editorSelected.classList.contains('editing')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeEditorEl(editorSelected);
    }
});

function resetEditor() {
    closeLineEditor();
    edEncryptedWarned = false;
    if (editorOverlay) editorOverlay.querySelectorAll('.editor-el').forEach(e => e.remove());
    removeEditTextTargets();
    edSession = null;
    edHistoryReset();
    deselectEditor();
    setEditorTool('select');
}

window.addEventListener('resize', () => {
    if (!documentLoaded) return;
    syncEditorOverlayHeight();
    if (editorMode && editorTool === 'edit-text') showEditTextTargets();
});

// ==============================================
// ÉDITEUR : aplatissement dans le PDF exporté
// ==============================================
async function embedDataUrlImage(pdfDoc, dataUrl) {
    const bytes = await fetch(dataUrl).then(r => r.arrayBuffer());
    if (/^data:image\/png/i.test(dataUrl)) return pdfDoc.embedPng(bytes);
    return pdfDoc.embedJpg(bytes);
}

async function embedEditorElements(pdfDoc, pages) {
    if (!editorOverlay) return;
    const els = Array.from(editorOverlay.querySelectorAll('.editor-el'));
    if (!els.length) return;

    const { rgb, StandardFonts } = PDFLib;
    const fontCache = {};

    const pagesContainer = document.getElementById('pdf-pages-container');
    const containers = pagesContainer ? Array.from(pagesContainer.querySelectorAll('.pdf-page-container')) : null;
    const singleEl = !containers ? documentPreview.querySelector('canvas, img') : null;

    for (const el of els) {
        const elRect = el.getBoundingClientRect();
        const centerY = elRect.top + elRect.height / 2;

        let pageNum = 1, canvas = null;
        if (containers && containers.length) {
            for (const c of containers) {
                const pr = c.getBoundingClientRect();
                if (centerY >= pr.top && centerY <= pr.bottom) {
                    pageNum = parseInt(c.dataset.pageNumber);
                    canvas = c.querySelector('.pdf-page-canvas');
                    break;
                }
            }
            if (!canvas) { canvas = containers[0].querySelector('.pdf-page-canvas'); pageNum = 1; }
        } else {
            canvas = singleEl; pageNum = 1;
        }
        if (!canvas || pageNum < 1 || pageNum > pages.length) continue;

        const cr = canvas.getBoundingClientRect();
        const page = pages[pageNum - 1];
        const { width: pw, height: ph } = page.getSize();
        const scaleX = pw / cr.width;

        const fracX = (elRect.left - cr.left) / cr.width;
        const fracY = (elRect.top - cr.top) / cr.height;
        const w = (elRect.width / cr.width) * pw;
        const h = (elRect.height / cr.height) * ph;
        const x = fracX * pw;
        const yTop = fracY * ph;
        const y = ph - yTop - h;
        const type = el.dataset.type;

        if (type === 'whiteout') {
            const bc = parseColor(el.dataset.color || '#FFFFFF');
            page.drawRectangle({ x, y, width: w, height: h, color: rgb(bc.r, bc.g, bc.b) });
        } else if (type === 'rect') {
            const c = parseColor(el.dataset.color || '#7C3AED');
            page.drawRectangle({
                x, y, width: w, height: h,
                color: rgb(c.r, c.g, c.b), opacity: 0.15,
                borderColor: rgb(c.r, c.g, c.b), borderWidth: Math.max(1, 1.5 * scaleX)
            });
        } else if (type === 'image') {
            const img = el.querySelector('img');
            if (img && img.src) {
                try {
                    const im = await embedDataUrlImage(pdfDoc, img.src);
                    page.drawImage(im, { x, y, width: w, height: h });
                } catch (err) { console.warn('Export image éditeur:', err); }
            }
        } else if (type === 'text') {
            const bold = el.style.fontWeight === '700';
            const italic = el.style.fontStyle === 'italic';
            const fam = el.dataset.font || 'Helvetica';
            const stdName = fam === 'Times'
                ? (bold && italic ? 'TimesRomanBoldItalic' : bold ? 'TimesRomanBold' : italic ? 'TimesRomanItalic' : 'TimesRoman')
                : fam === 'Courier'
                    ? (bold && italic ? 'CourierBoldOblique' : bold ? 'CourierBold' : italic ? 'CourierOblique' : 'Courier')
                    : (bold && italic ? 'HelveticaBoldOblique' : bold ? 'HelveticaBold' : italic ? 'HelveticaOblique' : 'Helvetica');
            if (!fontCache[stdName]) fontCache[stdName] = await pdfDoc.embedFont(StandardFonts[stdName]);
            const font = fontCache[stdName];
            const col = parseColor(el.style.color || '#111111');
            const content = el.querySelector('.editor-text-content');
            const text = (content ? content.innerText : '').replace(/\r/g, '');
            const lines = text.split('\n');

            // Texte AJOUTÉ : position dérivée de la boîte à l'écran
            const sizePt = (parseFloat(el.style.fontSize) || 18) * scaleX;
            const lineH = sizePt * 1.25;
            const cs = getComputedStyle(el), cc = content ? getComputedStyle(content) : null;
            const padL = ((parseFloat(cs.paddingLeft) || 0) + (cc ? parseFloat(cc.paddingLeft) || 0 : 0)) * scaleX;
            const padT = ((parseFloat(cs.paddingTop) || 0) + (cc ? parseFloat(cc.paddingTop) || 0 : 0)) * scaleX;
            const topBaseline = (ph - yTop) - padT - sizePt * 0.82;
            // Caractères de la police (WinAnsi : accents, €, guillemets…)
            const charset = new Set(font.getCharacterSet());
            for (let i = 0; i < lines.length; i++) {
                const ln = Array.from(lines[i]).filter(ch => charset.has(ch.codePointAt(0))).join('');
                if (!ln) continue;
                try {
                    page.drawText(ln, {
                        x: x + padL, y: topBaseline - i * lineH,
                        size: sizePt, font, color: rgb(col.r, col.g, col.b)
                    });
                } catch (err) { console.warn('Export texte éditeur:', err); }
            }
        }
    }
}

// Appliquer le service par défaut au démarrage
applyView();

// ==============================================
// SCANNER DE DOCUMENTS — pipeline 100 % client
// (détection de coins, homographie, filtres scanner)
// ==============================================
const scanState = {
    source: null,     // canvas source plein format (plafonné)
    quad: null,       // 4 coins normalisés [0..1] — ordre TL,TR,BR,BL
    warped: null,     // canvas redressé (avant filtres)
    mode: 'bw',
    pages: []         // pages déjà scannées (canvas) pour un PDF multi-pages
};

const scanSection     = document.getElementById('scanner-section');
const scanCaptureStep = document.getElementById('scan-capture');
const scanAdjustStep  = document.getElementById('scan-adjust');
const scanResultStep  = document.getElementById('scan-result');
const scanInput       = document.getElementById('scan-input');
const scanInputGal    = document.getElementById('scan-input-gallery');
const scanPreview     = document.getElementById('scan-preview');
const scanQuadSvg     = document.getElementById('scan-quad-svg');
const scanQuadPoly    = document.getElementById('scan-quad-poly');
const scanLoupe       = document.getElementById('scan-loupe');
const scanLoupeCanvas = document.getElementById('scan-loupe-canvas');
const scanResultCanvas = document.getElementById('scan-result-canvas');
const scanProcessing  = document.getElementById('scan-processing');

function scanShowStep(step) {
    if (scanCaptureStep) scanCaptureStep.style.display = step === 'capture' ? 'block' : 'none';
    if (scanAdjustStep)  scanAdjustStep.style.display  = step === 'adjust'  ? 'block' : 'none';
    if (scanResultStep)  scanResultStep.style.display  = step === 'result'  ? 'block' : 'none';
    // La taille écran des poignées dépend de la largeur affichée : recalculer
    // une fois l'étape visible (getBoundingClientRect vaut 0 quand masqué)
    if (step === 'adjust') requestAnimationFrame(() => updateQuadUI());
}

// ---------- Capture ----------
async function scanLoadFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    showLoader();
    try {
        let bmp = null;
        try {
            bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch (e1) {
            try { bmp = await createImageBitmap(file); } catch (e2) { bmp = null; }
        }
        if (!bmp) {
            bmp = await new Promise((res, rej) => {
                const url = URL.createObjectURL(file);
                const im = new Image();
                im.onload = () => { URL.revokeObjectURL(url); res(im); };
                im.onerror = rej;
                im.src = url;
            });
        }
        const bw = bmp.width || bmp.naturalWidth, bh = bmp.height || bmp.naturalHeight;
        // Plafonner la source (mémoire + perfs)
        const maxSide = 4000;
        const s = Math.min(1, maxSide / Math.max(bw, bh));
        const src = document.createElement('canvas');
        src.width = Math.round(bw * s); src.height = Math.round(bh * s);
        src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
        if (bmp.close) bmp.close();
        scanState.source = src;

        // Détection automatique des coins (sur version réduite), puis
        // raffinement haute résolution pour un cadrage au pixel près
        const detected = detectDocumentQuadEx(src, 420);
        scanState.quad = detected ? refineDocumentQuad(src, detected.quad) : defaultQuad();
        scanSetDetectInfo(detected);

        drawScanPreview();
        scanShowStep('adjust');
    } catch (err) {
        console.error('Scanner chargement image:', err);
        alert('Impossible de charger cette image: ' + err.message);
    } finally {
        hideLoader();
    }
}

// Fiabilité de la détection automatique, affichée à l'étape des coins
function scanSetDetectInfo(r) {
    const el = document.getElementById('scan-detect-info');
    if (!el) return;
    el.classList.remove('ok', 'warn');
    if (r && !r.relaxed && !r.partial && r.confidence >= SCAN_AUTO_CONF) {
        el.textContent = `Bords détectés automatiquement (fiabilité ${Math.round(r.confidence * 100)} %) — vérifiez d'un coup d'œil`;
        el.classList.add('ok');
    } else if (r) {
        el.textContent = `Détection incertaine (fiabilité ${Math.round(r.confidence * 100)} %) — ajustez les coins sur les bords`;
        el.classList.add('warn');
    } else {
        el.textContent = 'Document non détecté — placez les 4 coins sur les bords de la feuille';
        el.classList.add('warn');
    }
}

function defaultQuad() {
    const m = 0.08;
    return [{ x: m, y: m }, { x: 1 - m, y: m }, { x: 1 - m, y: 1 - m }, { x: m, y: 1 - m }];
}

const scanTakeBtn = document.getElementById('scan-take-btn');
const scanGalleryBtn = document.getElementById('scan-gallery-btn');
if (scanTakeBtn) scanTakeBtn.addEventListener('click', () => scanOpenCamera());
// Appareil photo du téléphone : ses propres réglages (flash, zoom…)
const scanNativeBtn = document.getElementById('scan-native-btn');
if (scanNativeBtn && scanInput) scanNativeBtn.addEventListener('click', () => scanInput.click());
if (scanGalleryBtn && scanInputGal) scanGalleryBtn.addEventListener('click', () => scanInputGal.click());
if (scanInput) scanInput.addEventListener('change', () => { scanLoadFile(scanInput.files[0]); scanInput.value = ''; });
if (scanInputGal) scanInputGal.addEventListener('change', () => { scanLoadFile(scanInputGal.files[0]); scanInputGal.value = ''; });

const scanDrop = document.getElementById('scan-drop');
if (scanDrop) {
    scanDrop.addEventListener('dragover', (e) => { e.preventDefault(); scanDrop.classList.add('dragover'); });
    scanDrop.addEventListener('dragleave', () => scanDrop.classList.remove('dragover'));
    scanDrop.addEventListener('drop', (e) => {
        e.preventDefault(); scanDrop.classList.remove('dragover');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) scanLoadFile(f);
    });
}

// ---------- Caméra en direct : cadre bleu + capture automatique ----------
// Comme le scanner d'Apple : le flux vidéo est analysé en continu (Web
// Worker), un cadre bleu suit le document, et la photo se prend toute seule
// dès que le cadrage est fiable ET immobile. Le cadrage final est recalculé
// sur la photo pleine résolution.
const SCAN_LIVE_SIDE = 300;    // résolution d'analyse du flux (px, grand côté)
const SCAN_SHOW_CONF = 0.55;   // preuve de bord minimale pour afficher le cadre
const SCAN_AUTO_CONF = 0.65;   // ... et pour déclencher la capture automatique
const SCAN_HOLD_MS   = 1100;   // durée d'immobilité avant la capture auto
const SCAN_LOST_MS   = 600;    // cadre masqué après cette durée sans détection

const scanCamEl       = document.getElementById('scan-camera');
const scanCamVideo    = document.getElementById('scan-cam-video');
const scanCamViewport = document.getElementById('scan-cam-viewport');
const scanCamStage    = document.getElementById('scan-cam-stage');
const scanCamOverlay  = document.getElementById('scan-cam-overlay');
const scanCamQuadEl   = document.getElementById('scan-cam-quad');
const scanCamStatus   = document.getElementById('scan-cam-status');
const scanCamProgress = document.getElementById('scan-cam-progress');
const scanCamFlashEl  = document.getElementById('scan-cam-flash');
const scanCamTorch    = document.getElementById('scan-cam-torch');
const scanCamPages    = document.getElementById('scan-cam-pages');
const scanCamMsg      = document.getElementById('scan-cam-msg');
const SCAN_RING_LEN   = 226.2;   // circonférence de l'anneau du déclencheur
const scanCamDiag     = document.getElementById('scan-cam-diag');
const scanCamNative   = document.getElementById('scan-cam-native');
// Version affichée (lue dans le pied de page, seule source) : visible en haut
// du Scanner et dans la caméra, pour vérifier d'un coup d'œil la mise à jour
const APP_VERSION = ((document.querySelector('.app-version') || {}).textContent || '').trim();
const scanVersionEl = document.getElementById('scan-version');
if (scanVersionEl) scanVersionEl.textContent = APP_VERSION;

const scanCam = {
    open: false, stream: null, track: null,
    torchOn: false,         // flash (lampe) allumé
    torchWanted: true,      // préférence mémorisée : flash allumé (par défaut)
    photoFlash: false,      // pas de lampe, mais éclair possible à la prise de vue
    photoCaps: null,        // capacités photo (ImageCapture) du flux courant
    probed: false,          // recherche de l'objectif avec flash déjà faite
    sharpHist: [],          // netteté mesurée récemment { t, s }
    dark: false,            // scène trop sombre
    torchSupported: null,   // null = inconnu, true/false une fois testé
    notice: null,           // message ponctuel { text, until } prioritaire
    auto: true,
    unavailable: false,     // getUserMedia refusé/absent -> appareil photo natif
    worker: null, workerFailed: false, reqId: 0,
    pending: new Map(),     // analyses en cours dans le Worker : id -> rappel
    frameCv: null, loopTimer: null, raf: 0, lastTs: 0,
    target: null,           // cadre suivi (lissé), coins normalisés TL,TR,BR,BL
    shown: null,            // cadre affiché (interpolé vers target à chaque image)
    candidate: null,        // nouvelle détection en attente de confirmation
    anchor: null, lastRaw: null,
    lastSeen: 0, stableSince: 0, hint: 'search',
    doubts: 0,              // vérifications de cadrage échouées sur ce document
    capturing: false, histPushed: false,
    nAnalyses: 0, diagAt: 0, lastConf: null,   // diagnostic affiché dans la caméra
    session: 0              // incrémenté à chaque ouverture (flux périmés)
};

try {
    scanCam.auto = localStorage.getItem('scanCamMode') !== 'manual';
    // Flash activé par défaut (seul un « non » explicite le désactive)
    scanCam.torchWanted = localStorage.getItem('scanCamTorch') !== 'off';
} catch (e) { /* stockage indisponible */ }

// Distance max entre coins homologues, en fraction de la diagonale
function scanQuadDist(a, b, vw, vh) {
    const diag = Math.hypot(vw, vh);
    let m = 0;
    for (let i = 0; i < 4; i++) {
        m = Math.max(m, Math.hypot((a[i].x - b[i].x) * vw, (a[i].y - b[i].y) * vh) / diag);
    }
    return m;
}

function scanLerpQuad(a, b, k) {
    return a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * k, y: p.y + (b[i].y - p.y) * k }));
}

// Point d'entrée : caméra en direct, ou appareil photo natif en repli
function scanStartCapture() {
    scanShowStep('capture');
    scanOpenCamera();
}

async function scanOpenCamera() {
    const live = scanCamEl && !scanCam.unavailable &&
        navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    if (!live) {
        if (scanInput) scanInput.click();
        return;
    }
    if (scanCam.open) return;
    scanCam.open = true;
    scanCam.session++;
    scanCamResetTracking();
    scanCamApplyMode();
    if (scanCamPages) {
        const n = scanState.pages.length;
        scanCamPages.textContent = n ? `${n} page${n > 1 ? 's' : ''}` : '';
    }
    scanCamEl.style.display = 'flex';
    document.body.classList.add('scan-cam-open');
    scanCamSetStatus('Ouverture de la caméra…', false);
    // Bouton « retour » (Android) : ferme la caméra au lieu de quitter l'app
    try { history.pushState({ scanCam: true }, ''); scanCam.histPushed = true; } catch (e) { /* ignoré */ }
    try {
        await scanCamStartStream();
    } catch (err) {
        console.warn('Caméra en direct:', err);
        scanCloseCamera();
        scanCamFallback(err);
    }
}

function scanCamFallback(err) {
    scanCam.unavailable = true;
    if (!scanCamMsg) return;
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    scanCamMsg.textContent = (denied
        ? "Accès à la caméra refusé. Autorisez-le dans les réglages du navigateur pour le cadrage automatique."
        : "Caméra en direct indisponible sur cet appareil.")
        + " En attendant, « Scanner avec la caméra » ouvre l'appareil photo du téléphone.";
    scanCamMsg.style.display = 'block';
}

const SCAN_HD = { width: { ideal: 2560 }, height: { ideal: 1920 } };

async function scanCamStartStream() {
    const session = scanCam.session;
    let preferred = null;
    try { preferred = localStorage.getItem('scanCamDevice'); } catch (e) { /* ignoré */ }
    // Objectif mémorisé (celui qui a le flash), sinon caméra arrière ;
    // haute définition 4:3 si possible
    const tries = [];
    if (preferred) tries.push(Object.assign({ deviceId: { exact: preferred } }, SCAN_HD));
    tries.push(Object.assign({ facingMode: { ideal: 'environment' } }, SCAN_HD));
    tries.push({ facingMode: { ideal: 'environment' } });
    let stream = null, lastErr = null;
    for (const video of tries) {
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
            break;
        } catch (err) {
            lastErr = err;
            if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) throw err;
            if (video.deviceId) { try { localStorage.removeItem('scanCamDevice'); } catch (e) { /* ignoré */ } }
        }
    }
    if (!stream) throw lastErr || new Error('Caméra indisponible');
    if (!(await scanCamAttachStream(stream, session))) return;
    scanCamSetupTorch(session);   // sans attendre : la vidéo est déjà visible
}

// Branche un flux sur la vue caméra (et relance l'analyse). Faux si le flux
// est périmé : caméra fermée, rouverte ou app passée en arrière-plan entre-temps
async function scanCamAttachStream(stream, session) {
    if (!scanCam.open || session !== scanCam.session || document.hidden) {
        stream.getTracks().forEach(t => t.stop());
        return false;
    }
    scanCamStopStream();
    scanCam.stream = stream;
    scanCam.track = stream.getVideoTracks()[0] || null;
    scanCam.torchOn = false;
    scanCam.photoCaps = null;
    scanCam.sharpHist = [];
    scanCamTorchUI();
    let caps = {};
    try { caps = (scanCam.track && scanCam.track.getCapabilities) ? scanCam.track.getCapabilities() : {}; } catch (e) { caps = {}; }
    if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) {
        scanCam.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    }
    scanCamVideo.muted = true;
    scanCamVideo.srcObject = stream;
    if (!scanCamVideo.videoWidth) {
        await new Promise(res => {
            const done = () => { scanCamVideo.removeEventListener('loadedmetadata', done); res(); };
            scanCamVideo.addEventListener('loadedmetadata', done);
            setTimeout(done, 3000);
        });
    }
    try { await scanCamVideo.play(); } catch (e) { /* autoplay muet : déjà lancé */ }
    scanCamLayout();
    scanCamStartLoops();
    return true;
}

function scanCamStopStream() {
    if (scanCam.stream) scanCam.stream.getTracks().forEach(t => t.stop());
    scanCam.stream = null;
    scanCam.track = null;
    if (scanCamVideo) scanCamVideo.srcObject = null;
}

function scanCloseCamera(fromHistory) {
    if (!scanCam.open) return;
    scanCam.open = false;
    clearTimeout(scanCam.loopTimer);
    cancelAnimationFrame(scanCam.raf);
    scanCamStopStream();
    scanCamEl.style.display = 'none';
    document.body.classList.remove('scan-cam-open');
    if (scanCam.histPushed) {
        scanCam.histPushed = false;
        if (!fromHistory && history.state && history.state.scanCam) history.back();
    }
}

function scanCamResetTracking() {
    scanCam.target = scanCam.shown = scanCam.candidate = null;
    scanCam.anchor = scanCam.lastRaw = null;
    scanCam.lastSeen = 0;
    scanCam.stableSince = performance.now();
    scanCam.hint = 'search';
    scanCam.doubts = 0;
    scanCam.nAnalyses = 0; scanCam.diagAt = 0; scanCam.lastConf = null;
    scanCam.notice = null;
    if (scanCamNative) scanCamNative.style.display = 'none';
    if (scanCamDiag) scanCamDiag.textContent = APP_VERSION;
    if (scanCamOverlay) scanCamOverlay.classList.remove('has-quad', 'locked');
    if (scanCamProgress) scanCamProgress.style.strokeDashoffset = SCAN_RING_LEN;
}

// La scène épouse exactement le format de la vidéo (cadre bleu aligné)
function scanCamLayout() {
    const vw = scanCamVideo.videoWidth, vh = scanCamVideo.videoHeight;
    if (!vw || !vh || !scanCamViewport) return;
    const box = scanCamViewport.getBoundingClientRect();
    const s = Math.min(box.width / vw, box.height / vh);
    scanCamStage.style.width = Math.round(vw * s) + 'px';
    scanCamStage.style.height = Math.round(vh * s) + 'px';
    scanCamOverlay.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
}

function scanCamStartLoops() {
    clearTimeout(scanCam.loopTimer);
    cancelAnimationFrame(scanCam.raf);
    scanCam.lastTs = 0;
    scanCam.raf = requestAnimationFrame(scanCamRender);
    scanCam.loopTimer = setTimeout(scanCamDetectTick, 150);
}

// ---------- Flash (lampe torche de la caméra) ----------
// Allumé par défaut. Trois cas selon l'appareil : lampe pilotable (allumée en
// continu : la détection voit mieux, la photo est éclairée), seulement un
// éclair à la prise de vue, ou rien (repli : appareil photo du téléphone).
function scanCamTorchUI() {
    if (!scanCamTorch) return;
    const on = scanCam.torchOn || (scanCam.photoFlash && scanCam.torchWanted);
    scanCamTorch.classList.toggle('on', on);
    scanCamTorch.classList.toggle('unsupported', scanCam.torchSupported === false && !scanCam.photoFlash);
    scanCamTorch.setAttribute('aria-pressed', on ? 'true' : 'false');
    scanCamTorch.title = scanCam.torchSupported === false && !scanCam.photoFlash ? 'Flash non disponible en direct'
        : on ? 'Éteindre le flash' : 'Allumer le flash';
}

// Allume/éteint le flash ; vrai si l'appareil l'a effectivement appliqué.
// (Contrainte « advanced » = au mieux : sans erreur même si non supportée,
// d'où la relecture de getSettings().)
async function scanCamApplyTorch(on) {
    const track = scanCam.track;
    if (!track) return false;
    try {
        await track.applyConstraints({ advanced: [{ torch: on }] });
    } catch (e) {
        return false;
    }
    let applied = on;
    try {
        const st = track.getSettings ? track.getSettings() : {};
        if ('torch' in st) applied = !!st.torch;
        else if (on && scanCam.torchSupported !== true) applied = false;
    } catch (e) { /* ignoré */ }
    if (track !== scanCam.track) return false;
    scanCam.torchOn = applied && on;
    if (applied && on) scanCam.torchSupported = true;
    scanCamTorchUI();
    return applied === on;
}

// La piste vidéo pilote-t-elle une lampe ? Chrome Android ne l'annonce
// souvent qu'une fois la vidéo lancée, et certains appareils seulement après
// création d'un ImageCapture : plusieurs essais espacés.
async function scanCamTrackHasTorch(track, isStale, waits) {
    try {
        if (typeof ImageCapture !== 'undefined') {
            await new ImageCapture(track).getPhotoCapabilities().catch(() => {});
        }
    } catch (e) { /* ImageCapture indisponible */ }
    for (const wait of waits) {
        if (wait) await new Promise(r => setTimeout(r, wait));
        if (isStale()) return false;
        try {
            const caps = track.getCapabilities ? track.getCapabilities() : {};
            if (caps.torch) return true;
        } catch (e) { /* ignoré */ }
    }
    return false;
}

async function scanCamSetupTorch(session) {
    const track = scanCam.track;
    if (!track) return;
    const stale = () => !scanCam.open || session !== scanCam.session || track !== scanCam.track;
    const supported = await scanCamTrackHasTorch(track, stale, [0, 400, 1200]);
    if (stale()) return;
    // Téléphone à plusieurs objectifs : le navigateur a pu ouvrir un objectif
    // sans flash. On cherche (une fois, puis mémorisé) celui qui en a un.
    if (!supported && !scanCam.probed) {
        scanCam.probed = true;
        if (await scanCamProbeTorchCamera(session, track)) return;   // nouveau flux : setup relancé
        if (stale()) return;
    }
    // Capacités photo : résolution maximale, éclair à la prise de vue
    try {
        if (typeof ImageCapture !== 'undefined') {
            scanCam.photoCaps = await new ImageCapture(track).getPhotoCapabilities();
        }
    } catch (e) { scanCam.photoCaps = null; }
    if (stale()) return;
    const fl = (scanCam.photoCaps && scanCam.photoCaps.fillLightMode) || [];
    scanCam.torchSupported = supported;
    scanCam.photoFlash = !supported && fl.indexOf('flash') >= 0;
    scanCamTorchUI();
    if (scanCam.torchWanted && supported) await scanCamApplyTorch(true);
}

// Essaie les autres objectifs arrière jusqu'à trouver celui qui a un flash ;
// le résultat est mémorisé (pas de nouvelle recherche aux ouvertures suivantes)
async function scanCamProbeTorchCamera(session, curTrack) {
    let devs = [];
    try { devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (e) { return false; }
    const sig = devs.map(d => d.deviceId).sort().join('|');
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('scanCamProbe') || 'null'); } catch (e) { cached = null; }
    if (cached && cached.sig === sig) return false;          // déjà cherché : aucun
    const remember = (found) => { try { localStorage.setItem('scanCamProbe', JSON.stringify({ sig, found })); } catch (e) { /* ignoré */ } };
    let curId = '';
    try { curId = curTrack.getSettings().deviceId || ''; } catch (e) { /* ignoré */ }
    const front = /front|avant|user|selfie|facetime/i;
    const cands = devs.filter(d => d.deviceId && d.deviceId !== curId && !front.test(d.label || ''));
    if (!cands.length) { remember(''); return false; }
    const stale = () => !scanCam.open || session !== scanCam.session;
    scanCam.notice = { text: 'Recherche du flash…', until: performance.now() + 8000 };
    scanCamUpdateStatus();
    for (const d of cands) {
        if (stale()) return true;
        scanCamStopStream();          // un seul objectif ouvert à la fois sur téléphone
        let st = null;
        try {
            st = await navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign({ deviceId: { exact: d.deviceId } }, SCAN_HD) });
        } catch (e) { continue; }
        const t = st.getVideoTracks()[0];
        let facing = '';
        try { facing = t.getSettings().facingMode || ''; } catch (e) { /* ignoré */ }
        const ok = facing !== 'user' && await scanCamTrackHasTorch(t, stale, [150, 400]);
        if (ok && !stale()) {
            try { localStorage.setItem('scanCamDevice', d.deviceId); } catch (e) { /* ignoré */ }
            remember(d.deviceId);
            scanCam.notice = null;
            if (await scanCamAttachStream(st, session)) scanCamSetupTorch(session);
            return true;
        }
        st.getTracks().forEach(x => x.stop());
    }
    remember('');
    scanCam.notice = null;
    if (stale()) return true;
    // Aucun objectif avec flash : retour à la caméra d'origine
    let back = null;
    try {
        back = await navigator.mediaDevices.getUserMedia({ audio: false,
            video: Object.assign(curId ? { deviceId: { exact: curId } } : { facingMode: { ideal: 'environment' } }, SCAN_HD) });
    } catch (e) {
        try { back = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } }); } catch (e2) { back = null; }
    }
    if (!back) { scanCloseCamera(); scanCamFallback(new Error('Caméra indisponible')); return true; }
    if (await scanCamAttachStream(back, session)) scanCamSetupTorch(session);
    return true;
}

// ---------- Netteté (anti-flou) ----------
// Variance du laplacien sur la zone du document, en résolution native : une
// image floue (bougé, mise au point en cours) a peu de détails fins.
let scanSharpCv = null;
function scanSharpness(source, sw, sh, quad) {
    let x0 = 0, y0 = 0, x1 = sw, y1 = sh;
    if (quad) {
        const xs = quad.map(p => p.x * sw), ys = quad.map(p => p.y * sh);
        const cx = xs.reduce((a, b) => a + b) / 4, cy = ys.reduce((a, b) => a + b) / 4;
        // Zone intérieure (75 % du document) : pas de fond, pas de bords
        x0 = cx + (Math.min(...xs) - cx) * 0.75; x1 = cx + (Math.max(...xs) - cx) * 0.75;
        y0 = cy + (Math.min(...ys) - cy) * 0.75; y1 = cy + (Math.max(...ys) - cy) * 0.75;
    }
    let w = Math.max(16, x1 - x0), h = Math.max(16, y1 - y0);
    // Fenêtre centrale d'au plus 480 px (pixels natifs : pas de réduction,
    // qui masquerait justement le flou)
    const n = 480;
    if (w > n) { x0 += (w - n) / 2; w = n; }
    if (h > n) { y0 += (h - n) / 2; h = n; }
    x0 = Math.max(0, Math.min(sw - w, x0)); y0 = Math.max(0, Math.min(sh - h, y0));
    const W = Math.round(w), H = Math.round(h);
    if (!scanSharpCv) scanSharpCv = document.createElement('canvas');
    if (scanSharpCv.width !== W || scanSharpCv.height !== H) { scanSharpCv.width = W; scanSharpCv.height = H; }
    const c = scanSharpCv.getContext('2d', { willReadFrequently: true });
    c.drawImage(source, Math.round(x0), Math.round(y0), W, H, 0, 0, W, H);
    const d = c.getImageData(0, 0, W, H).data;
    const g = new Float32Array(W * H);
    let lum = 0;
    for (let i = 0, j = 0; i < g.length; i++, j += 4) { g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; lum += g[i]; }
    let sum = 0, sum2 = 0, cnt = 0;
    for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
            const i = y * W + x;
            const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W];
            sum += l; sum2 += l * l; cnt++;
        }
    }
    const mean = sum / Math.max(1, cnt);
    return { s: sum2 / Math.max(1, cnt) - mean * mean, lum: lum / g.length };
}

// Image la plus nette parmi quelques images successives du flux
async function scanCamSharpestFrame(first, quad) {
    const v = scanCamVideo;
    const vw = v.videoWidth, vh = v.videoHeight;
    let best = first, bestS = scanSharpness(first, first.width, first.height, quad).s;
    for (let k = 0; k < 4; k++) {
        await new Promise(r => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => r()) : setTimeout(r, 70)));
        if (!vw || !vh || !scanCam.stream) break;
        const sv = scanSharpness(v, vw, vh, quad).s;
        if (sv > bestS * 1.03) {
            const c = document.createElement('canvas');
            c.width = first.width; c.height = first.height;
            c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
            best = c; bestS = sv;
        }
    }
    return best;
}

// Photo pleine résolution du capteur (ImageCapture) : traitement photo du
// téléphone (réduction du bruit, netteté, mise au point) et éclair si
// demandé. Le cadrage est vérifié sur la photo elle-même ; en cas de doute
// (champ différent du flux), on garde l'image du flux.
async function scanCamTakePhoto(tracked, vw, vh) {
    if (typeof ImageCapture === 'undefined' || !scanCam.track) return null;
    try {
        const ic = new ImageCapture(scanCam.track);
        const caps = scanCam.photoCaps || await ic.getPhotoCapabilities().catch(() => null);
        const settings = {};
        if (caps && caps.imageWidth && caps.imageWidth.max && caps.imageHeight && caps.imageHeight.max) {
            // Résolution maximale, plafonnée vers 4000 px (mémoire du téléphone)
            const k = Math.min(1, 4032 / Math.max(caps.imageWidth.max, caps.imageHeight.max));
            settings.imageWidth = Math.round(caps.imageWidth.max * k);
            settings.imageHeight = Math.round(caps.imageHeight.max * k);
        }
        const fl = (caps && caps.fillLightMode) || [];
        if (!scanCam.torchOn && scanCam.torchWanted && fl.indexOf('flash') >= 0) settings.fillLightMode = 'flash';
        const timeout = new Promise(r => setTimeout(() => r(null), 6000));
        const blob = await Promise.race([
            ic.takePhoto(settings).catch(() => ic.takePhoto().catch(() => null)),
            timeout
        ]);
        if (!blob) return null;
        const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(blob));
        const va = vw / vh, pa = bmp.width / bmp.height;
        let rots;
        if (Math.abs(pa - va) / va < 0.04) rots = [0];
        else if (Math.abs(1 / pa - va) / va < 0.04) rots = [90, 270];
        else { if (bmp.close) bmp.close(); return null; }
        let best = null;
        for (const rot of rots) {
            const swap = rot % 180 !== 0;
            const bw = swap ? bmp.height : bmp.width, bh = swap ? bmp.width : bmp.height;
            const k = Math.min(1, 4000 / Math.max(bw, bh));
            const c = document.createElement('canvas');
            c.width = Math.round(bw * k); c.height = Math.round(bh * k);
            const g = c.getContext('2d');
            g.imageSmoothingQuality = 'high';
            g.translate(c.width / 2, c.height / 2);
            g.rotate(rot * Math.PI / 180);
            const dw = (swap ? c.height : c.width), dh = (swap ? c.width : c.height);
            g.drawImage(bmp, -dw / 2, -dh / 2, dw, dh);
            const r = await scanCamAnalyzeSource(c, c.width, c.height, 420);
            const okQuad = r && !r.relaxed && (!tracked || scanQuadDist(r.quad, tracked, c.width, c.height) < 0.05);
            if (okQuad && (!best || r.confidence > best.detected.confidence)) best = { canvas: c, detected: r };
            if (okQuad && tracked) break;
        }
        if (bmp.close) bmp.close();
        return best;
    } catch (e) {
        console.warn('Photo pleine résolution indisponible :', e);
        return null;
    }
}

// Analyse d'une image RGBA réduite : dans le Worker si possible (interface
// fluide), sinon sur le fil principal. Résout avec le résultat ou null.
function scanCamAnalyze(img, w, h) {
    const wk = scanCamGetWorker();
    if (!wk) return Promise.resolve(detectQuadInRGBA(img.data, w, h));
    return new Promise(resolve => {
        const id = ++scanCam.reqId;
        // Garde-fou : un Worker muet ne doit pas figer l'analyse
        const timer = setTimeout(() => {
            if (scanCam.pending.delete(id)) resolve(null);
        }, 2500);
        scanCam.pending.set(id, (res) => { clearTimeout(timer); resolve(res); });
        wk.postMessage({ id, type: 'detect', w, h, buffer: img.data.buffer }, [img.data.buffer]);
    });
}

// Réduction filtrée d'une image (vidéo ou canvas) puis analyse
function scanCamAnalyzeSource(source, sw, sh, side, reuseCanvas) {
    const s = side / Math.max(sw, sh);
    const w = Math.max(2, Math.round(sw * s)), h = Math.max(2, Math.round(sh * s));
    const cv = reuseCanvas || document.createElement('canvas');
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const cctx = cv.getContext('2d', { willReadFrequently: true });
    cctx.imageSmoothingQuality = 'high';   // réduction filtrée : bords nets, sans crénelage
    cctx.drawImage(source, 0, 0, w, h);
    return scanCamAnalyze(cctx.getImageData(0, 0, w, h), w, h);
}

// Boucle d'analyse du flux
function scanCamDetectTick() {
    scanCam.loopTimer = null;
    if (!scanCam.open || !scanCam.stream || scanCam.capturing) return;
    const v = scanCamVideo;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (v.readyState < 2 || !vw || !vh) {
        scanCam.loopTimer = setTimeout(scanCamDetectTick, 100);
        return;
    }
    if (!scanCam.frameCv) scanCam.frameCv = document.createElement('canvas');
    const t0 = performance.now();
    const session = scanCam.session;
    scanCamAnalyzeSource(v, vw, vh, SCAN_LIVE_SIDE, scanCam.frameCv).then(res => {
        if (!scanCam.open || scanCam.capturing || session !== scanCam.session) return;
        scanCam.nAnalyses++;
        scanCam.lastConf = res ? res.confidence : null;
        scanCamOnDetection(res, vw, vh);
        if (!scanCam.open || scanCam.capturing) return;
        // ~12 analyses/s au plus : inutile d'aller plus vite que la main
        const wait = Math.max(0, 80 - (performance.now() - t0));
        scanCam.loopTimer = setTimeout(scanCamDetectTick, wait);
    });
}

function scanCamGetWorker() {
    if (scanCam.worker || scanCam.workerFailed) return scanCam.worker;
    if (typeof Worker === 'undefined') { scanCam.workerFailed = true; return null; }
    try {
        const wk = new Worker('scan-detect.js');
        wk.onmessage = (e) => {
            const m = e.data || {};
            const cb = scanCam.pending.get(m.id);
            if (cb) { scanCam.pending.delete(m.id); cb(m.result); }
        };
        wk.onerror = (e) => {
            // Repli : analyse sur le fil principal
            console.warn('Worker scanner indisponible:', e.message || 'chargement impossible');
            scanCam.workerFailed = true;
            wk.terminate();
            scanCam.worker = null;
            const cbs = Array.from(scanCam.pending.values());
            scanCam.pending.clear();
            cbs.forEach(cb => cb(null));
        };
        scanCam.worker = wk;
    } catch (err) {
        scanCam.workerFailed = true;
    }
    return scanCam.worker;
}

// Suivi temporel : lissage, confirmation des nouvelles détections,
// immobilité, conditions de cadrage, puis capture automatique
function scanCamOnDetection(res, vw, vh) {
    const now = performance.now();
    const valid = res && !res.relaxed && res.confidence >= SCAN_SHOW_CONF;
    if (valid) {
        const q = res.quad;
        if (scanCam.target && scanQuadDist(q, scanCam.target, vw, vh) < 0.06) {
            // Même document : lissage (réactif, sans tremblement)
            scanCam.target = scanLerpQuad(scanCam.target, q, 0.6);
            scanCam.candidate = null;
        } else if (scanCam.candidate && scanQuadDist(q, scanCam.candidate, vw, vh) < 0.06) {
            // Nouveau document confirmé par 2 analyses successives
            // (une détection isolée, possiblement fausse, n'est jamais affichée)
            if (!scanCamOverlay.classList.contains('has-quad')) scanCam.shown = q;
            scanCam.target = q;
            scanCam.candidate = null;
            scanCam.anchor = null;
            scanCam.doubts = 0;
        } else {
            // Saut brusque : à confirmer, et l'immobilité repart de zéro
            scanCam.candidate = q;
            scanCam.anchor = null;
            scanCam.stableSince = now;
        }
        if (scanCam.target && !scanCam.candidate) {
            // Immobile = proche de l'analyse précédente ET de la position de
            // départ (une dérive lente ne passe pas)
            const still = scanCam.anchor && scanCam.lastRaw &&
                scanQuadDist(q, scanCam.lastRaw, vw, vh) < 0.012 &&
                scanQuadDist(q, scanCam.anchor, vw, vh) < 0.02;
            if (!still) { scanCam.anchor = q; scanCam.stableSince = now; }
            scanCam.lastRaw = q;
            scanCam.lastSeen = now;
            // Cadrage exploitable ?
            const m = 0.01;
            const cut = res.partial || q.some(p => p.x < m || p.y < m || p.x > 1 - m || p.y > 1 - m);
            const area = polygonArea(q.map(p => [p.x, p.y]));
            scanCam.hint = cut ? 'far' : area < 0.15 ? 'near' : res.confidence < SCAN_AUTO_CONF ? 'weak' : '';
            // Netteté de la zone du document (pixels natifs du flux)
            const sh = scanSharpness(scanCamVideo, vw, vh, scanCam.target);
            scanCam.sharpHist.push({ t: now, s: sh.s });
            scanCam.sharpHist = scanCam.sharpHist.filter(e => now - e.t < 2500);
        }
    } else {
        scanCam.candidate = null;
        // Scène trop sombre (nuit, pièce éteinte) : le dire plutôt que chercher
        // en vain
        if (!scanCam.target && scanCamVideo.videoWidth) {
            scanCam.dark = scanSharpness(scanCamVideo, vw, vh, null).lum < 38;
        }
        // Une analyse manquée isolée est tolérée ; au-delà, on repart de zéro
        if (now - scanCam.lastSeen > 350) { scanCam.anchor = null; scanCam.stableSince = now; }
        if (now - scanCam.lastSeen > SCAN_LOST_MS) {
            scanCam.target = null;
            scanCam.lastRaw = null;
            scanCam.hint = 'search';
            scanCam.doubts = 0;
        }
    }
    scanCamUpdateStatus();
    // Capture automatique : uniquement sur une analyse valide et confirmée
    if (valid && !scanCam.candidate && scanCam.auto && scanCamReady(now) &&
        now - scanCam.stableSince >= SCAN_HOLD_MS && scanCamSharpOk()) {
        scanCamCapture(true);
    }
}

function scanCamReady(now) {
    return !!scanCam.target && !scanCam.hint && now - scanCam.lastSeen < 500;
}

// Image nette maintenant ? La netteté courante doit approcher le meilleur
// de ces 2,5 dernières secondes (mise au point terminée, pas de bougé)
function scanCamSharpOk() {
    const h = scanCam.sharpHist;
    if (h.length < 3) return false;
    const cur = h[h.length - 1].s;
    const best = Math.max(...h.map(e => e.s));
    return cur >= best * 0.82;
}

function scanCamSetStatus(text, ok) {
    if (!scanCamStatus) return;
    if (scanCamStatus.textContent !== text) scanCamStatus.textContent = text;
    scanCamStatus.classList.toggle('ok', !!ok);
}

function scanCamUpdateStatus() {
    if (scanCam.capturing) return;
    if (scanCam.notice) {
        if (performance.now() < scanCam.notice.until) { scanCamSetStatus(scanCam.notice.text, false); return; }
        scanCam.notice = null;
    }
    const msgs = {
        search: 'Recherche du document…',
        far: 'Reculez : le document doit être entier',
        near: 'Rapprochez-vous du document',
        weak: 'Placez le document sur un fond contrasté'
    };
    if (scanCam.hint && scanCam.target === null) {
        scanCamSetStatus(scanCam.dark && !scanCam.torchOn ? 'Trop sombre — allumez le flash' : msgs.search, false);
    }
    else if (scanCam.hint) scanCamSetStatus(msgs[scanCam.hint] || msgs.search, false);
    else if (scanCam.auto && scanCam.doubts >= 2) scanCamSetStatus('Cadrage incertain — appuyez sur le déclencheur', false);
    else if (scanCam.auto && scanCam.sharpHist.length >= 3 && !scanCamSharpOk()) scanCamSetStatus('Mise au point…', true);
    else if (scanCam.auto) scanCamSetStatus('Ne bougez plus…', true);
    else scanCamSetStatus('Document détecté — prêt', true);
}

// Rendu à chaque image : le cadre glisse en douceur vers la détection
function scanCamRender(ts) {
    if (!scanCam.open) return;
    scanCam.raf = requestAnimationFrame(scanCamRender);
    const dt = scanCam.lastTs ? Math.min(100, ts - scanCam.lastTs) : 16;
    scanCam.lastTs = ts;
    const vw = scanCamVideo.videoWidth, vh = scanCamVideo.videoHeight;
    const now = performance.now();
    const ready = scanCamReady(now);
    if (scanCam.target && vw && vh) {
        scanCam.shown = scanCam.shown
            ? scanLerpQuad(scanCam.shown, scanCam.target, 1 - Math.exp(-dt / 70))
            : scanCam.target;
        scanCamQuadEl.setAttribute('points',
            scanCam.shown.map(p => `${(p.x * vw).toFixed(1)},${(p.y * vh).toFixed(1)}`).join(' '));
        scanCamOverlay.classList.add('has-quad');
    } else {
        scanCamOverlay.classList.remove('has-quad');
    }
    scanCamOverlay.classList.toggle('locked', ready);
    // Diagnostic (2 fois/s) : version, résolution, cadence d'analyse, fiabilité
    if (scanCamDiag && now - scanCam.diagAt >= 500) {
        const rate = scanCam.diagAt ? scanCam.nAnalyses * 1000 / (now - scanCam.diagAt) : 0;
        const conf = scanCam.lastConf == null ? '—' : Math.round(scanCam.lastConf * 100) + ' %';
        scanCamDiag.textContent = `${APP_VERSION} · ${vw}×${vh} · ${rate.toFixed(1)} analyses/s · fiabilité ${conf}` +
            (scanCam.worker ? '' : ' · sans Worker');
        scanCam.nAnalyses = 0;
        scanCam.diagAt = now;
    }
    const progress = scanCam.auto && ready
        ? Math.min(1, (now - scanCam.stableSince) / SCAN_HOLD_MS) : 0;
    if (scanCamProgress) scanCamProgress.style.strokeDashoffset = (SCAN_RING_LEN * (1 - progress)).toFixed(1);
}

function scanCamApplyMode() {
    document.querySelectorAll('.scan-cam-mode-btn').forEach(b => {
        b.classList.toggle('active', (b.dataset.camMode === 'auto') === scanCam.auto);
    });
    scanCam.stableSince = performance.now();
    scanCamUpdateStatus();
}

// Prise de vue : image pleine résolution du flux, cadrage final recalculé
// dessus. Auto -> directement le scan redressé ; manuel -> vérification des
// coins. En auto, garde-fou « sans erreur » : l'image figée est ré-analysée à
// une autre résolution (420 px) ; si le contour ne concorde pas avec celui
// suivi en direct (300 px), pas de capture — le cadrage est ambigu.
async function scanCamCapture(auto) {
    if (scanCam.capturing || !scanCam.open) return;
    const v = scanCamVideo;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return;
    scanCam.capturing = true;
    clearTimeout(scanCam.loopTimer);
    const s = Math.min(1, 4000 / Math.max(vw, vh));
    const src = document.createElement('canvas');
    src.width = Math.round(vw * s); src.height = Math.round(vh * s);
    src.getContext('2d').drawImage(v, 0, 0, src.width, src.height);
    const tracked = scanCam.target && performance.now() - scanCam.lastSeen < 500
        ? scanCam.target.map(p => ({ x: p.x, y: p.y })) : null;

    let fresh;
    if (auto) {
        const session = scanCam.session;
        fresh = await scanCamAnalyzeSource(src, src.width, src.height, 420);
        const agree = fresh && tracked && !fresh.relaxed && !fresh.partial &&
            fresh.confidence >= SCAN_AUTO_CONF &&
            scanQuadDist(fresh.quad, tracked, src.width, src.height) < 0.02;
        if (!agree || !scanCam.open || session !== scanCam.session) {
            scanCam.capturing = false;
            if (!scanCam.open || session !== scanCam.session) return;
            scanCam.doubts++;
            scanCam.anchor = null;
            scanCam.stableSince = performance.now();
            scanCamUpdateStatus();
            scanCam.loopTimer = setTimeout(scanCamDetectTick, 0);
            return;
        }
    }

    // Image finale la plus nette possible : photo pleine résolution du
    // capteur (avec éclair si demandé), sinon la meilleure de plusieurs
    // images du flux
    scanCamSetStatus('Capture… ne bougez pas', true);
    let finalSrc = src, finalDet = fresh;
    const photo = await scanCamTakePhoto(tracked, vw, vh);
    if (photo) {
        finalSrc = photo.canvas;
        finalDet = photo.detected;
    } else if (scanCam.stream) {
        const best = await scanCamSharpestFrame(src, tracked);
        if (best !== src) { finalSrc = best; finalDet = undefined; }
    }
    if (scanCamFlashEl) {
        scanCamFlashEl.classList.remove('go');
        void scanCamFlashEl.offsetWidth;   // relancer l'animation
        scanCamFlashEl.classList.add('go');
    }
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) { /* ignoré */ }
    await new Promise(r => setTimeout(r, 200));
    scanCloseCamera();
    showLoader();
    await new Promise(r => setTimeout(r, 30));
    try {
        scanState.source = finalSrc;
        const quad = scanResolveQuad(finalSrc, tracked, finalDet);
        scanState.quad = quad || defaultQuad();
        drawScanPreview();
        if (auto && quad) await scanWarpToResult();
        else scanShowStep('adjust');
    } catch (err) {
        console.error('Scanner capture:', err);
        alert('Erreur lors de la capture: ' + err.message);
        scanShowStep('capture');
    } finally {
        hideLoader();
        scanCam.capturing = false;
    }
}

// Cadrage final : détection sur la photo capturée (plus fine que l'analyse
// du flux, ou déjà faite par la vérification), recoupée avec le cadre suivi en
// direct — en cas de désaccord, le cadre suivi (stable dans le temps)
// l'emporte — puis raffinement au pixel
function scanResolveQuad(src, tracked, detected) {
    const r = detected !== undefined ? detected : detectDocumentQuadEx(src, 420);
    scanSetDetectInfo(r);
    const fresh = r && !r.relaxed ? r.quad : null;
    let quad;
    if (tracked && fresh) {
        quad = scanQuadDist(fresh, tracked, src.width, src.height) < 0.04 ? fresh : tracked;
    } else {
        quad = fresh || tracked || (r ? r.quad : null);
    }
    return quad ? refineDocumentQuad(src, quad) : null;
}

if (scanCamEl) {
    document.getElementById('scan-cam-close').addEventListener('click', () => scanCloseCamera());
    document.getElementById('scan-cam-shutter').addEventListener('click', () => scanCamCapture(false));
    document.getElementById('scan-cam-gallery').addEventListener('click', () => {
        scanCloseCamera();
        if (scanInputGal) scanInputGal.click();
    });
    document.querySelectorAll('.scan-cam-mode-btn').forEach(b => {
        b.addEventListener('click', () => {
            scanCam.auto = b.dataset.camMode === 'auto';
            try { localStorage.setItem('scanCamMode', scanCam.auto ? 'auto' : 'manual'); } catch (e) { /* ignoré */ }
            scanCamApplyMode();
        });
    });
    if (scanCamTorch) {
        scanCamTorch.addEventListener('click', async () => {
            // Pas de lampe mais éclair à la prise de vue : simple préférence
            if (scanCam.photoFlash && !scanCam.torchSupported) {
                scanCam.torchWanted = !scanCam.torchWanted;
                try { localStorage.setItem('scanCamTorch', scanCam.torchWanted ? 'on' : 'off'); } catch (e) { /* ignoré */ }
                scanCam.notice = { text: scanCam.torchWanted ? 'Flash au moment de la photo' : 'Flash désactivé', until: performance.now() + 2500 };
                scanCamUpdateStatus();
                scanCamTorchUI();
                return;
            }
            const want = !scanCam.torchOn;
            scanCam.torchWanted = want;
            try { localStorage.setItem('scanCamTorch', want ? 'on' : 'off'); } catch (e) { /* ignoré */ }
            if (!scanCam.track) { scanCamTorchUI(); return; }
            const ok = await scanCamApplyTorch(want);
            if (want && !ok) {
                // Le navigateur ne pilote pas le flash de cet appareil : proposer
                // l'appareil photo du téléphone, qui a son propre flash
                scanCam.torchSupported = false;
                scanCam.notice = { text: 'Flash non disponible en direct sur cet appareil', until: performance.now() + 4000 };
                if (scanCamNative) scanCamNative.style.display = 'inline-flex';
                scanCamUpdateStatus();
            }
            scanCamTorchUI();
        });
    }
    if (scanCamNative) {
        scanCamNative.addEventListener('click', () => {
            scanCloseCamera();
            if (scanInput) scanInput.click();
        });
    }
    scanCamVideo.addEventListener('resize', scanCamLayout);
    window.addEventListener('resize', () => { if (scanCam.open) scanCamLayout(); });
    window.addEventListener('popstate', () => { if (scanCam.open) scanCloseCamera(true); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && scanCam.open) scanCloseCamera(); });
    // Application en arrière-plan : libérer la caméra, la reprendre au retour
    document.addEventListener('visibilitychange', () => {
        if (!scanCam.open) return;
        if (document.hidden) {
            clearTimeout(scanCam.loopTimer);
            scanCamStopStream();
        } else if (!scanCam.stream) {
            scanCamResetTracking();
            scanCamStartStream().catch(err => {
                console.warn('Caméra en direct:', err);
                scanCloseCamera();
                scanCamFallback(err);
            });
        }
    });
}

// ---------- Aperçu + poignées ----------
function drawScanPreview() {
    if (!scanState.source || !scanPreview) return;
    const src = scanState.source;
    const pw = Math.min(1000, src.width);
    const ph = Math.round(pw * src.height / src.width);
    scanPreview.width = pw; scanPreview.height = ph;
    scanPreview.getContext('2d').drawImage(src, 0, 0, pw, ph);
    if (scanQuadSvg) scanQuadSvg.setAttribute('viewBox', `0 0 ${pw} ${ph}`);
    updateQuadUI();
}

function updateQuadUI() {
    if (!scanState.quad || !scanQuadPoly) return;
    const pw = scanPreview.width, ph = scanPreview.height;
    const pts = scanState.quad.map(p => `${(p.x * pw).toFixed(1)},${(p.y * ph).toFixed(1)}`).join(' ');
    scanQuadPoly.setAttribute('points', pts);

    // Taille ÉCRAN constante des poignées : le viewBox fait jusqu'à 1000
    // unités affichées sur ~360 px de téléphone — sans conversion, le point
    // ferait ~5 px et serait insélectionnable au doigt
    const rect = scanQuadSvg.getBoundingClientRect();
    const unitsPerPx = rect.width > 4 ? pw / rect.width : 1;
    const rDot = 9 * unitsPerPx;    // point visible ≈ 9 px écran
    const rHit = 27 * unitsPerPx;   // zone tactile ≈ 27 px écran

    scanQuadSvg.querySelectorAll('.scan-handle-dot').forEach(h => {
        const i = parseInt(h.dataset.corner);
        h.setAttribute('cx', (scanState.quad[i].x * pw).toFixed(1));
        h.setAttribute('cy', (scanState.quad[i].y * ph).toFixed(1));
        h.setAttribute('r', rDot.toFixed(1));
    });
    scanQuadSvg.querySelectorAll('.scan-handle').forEach(h => {
        const i = parseInt(h.dataset.corner);
        h.setAttribute('cx', (scanState.quad[i].x * pw).toFixed(1));
        h.setAttribute('cy', (scanState.quad[i].y * ph).toFixed(1));
        h.setAttribute('r', rHit.toFixed(1));
    });
}

// Drag des poignées (pointer events + loupe)
if (scanQuadSvg) {
    scanQuadSvg.querySelectorAll('.scan-handle').forEach(handle => {
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const corner = parseInt(handle.dataset.corner);
            handle.setPointerCapture(e.pointerId);
            const move = (ev) => {
                const rect = scanQuadSvg.getBoundingClientRect();
                let nx = (ev.clientX - rect.left) / rect.width;
                let ny = (ev.clientY - rect.top) / rect.height;
                nx = Math.max(0, Math.min(1, nx));
                ny = Math.max(0, Math.min(1, ny));
                scanState.quad[corner] = { x: nx, y: ny };
                updateQuadUI();
                updateLoupe(nx, ny, ev.clientX - rect.left, ev.clientY - rect.top, rect);
            };
            const up = () => {
                handle.removeEventListener('pointermove', move);
                handle.removeEventListener('pointerup', up);
                handle.removeEventListener('pointercancel', up);
                if (scanLoupe) scanLoupe.style.display = 'none';
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', up);
            handle.addEventListener('pointercancel', up);
        });
    });
}

// Poignées à taille écran constante : recalcul au redimensionnement
window.addEventListener('resize', () => {
    if (scanAdjustStep && scanAdjustStep.style.display !== 'none') updateQuadUI();
});

function updateLoupe(nx, ny, dispX, dispY, rect) {
    if (!scanLoupe || !scanLoupeCanvas || !scanPreview) return;
    scanLoupe.style.display = 'block';
    // Position: au-dessus du doigt, rabattue si près des bords
    const L = 120;
    let lx = dispX - L / 2;
    let ly = dispY - L - 28;
    if (ly < 0) ly = dispY + 28;
    lx = Math.max(0, Math.min(lx, rect.width - L));
    scanLoupe.style.left = lx + 'px';
    scanLoupe.style.top = ly + 'px';
    // Zoom x2.5 autour du coin
    const ctx = scanLoupeCanvas.getContext('2d');
    const zoom = 2.5;
    const srcSize = L / zoom;
    const cx = nx * scanPreview.width, cy = ny * scanPreview.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, L, L);
    ctx.drawImage(scanPreview,
        cx - srcSize / 2, cy - srcSize / 2, srcSize, srcSize,
        0, 0, L, L);
}

// ---------- Étapes ----------
const scanRetakeBtn = document.getElementById('scan-retake-btn');
const scanValidateBtn = document.getElementById('scan-validate-btn');
const scanBackBtn = document.getElementById('scan-back-btn');
if (scanRetakeBtn) scanRetakeBtn.addEventListener('click', () => scanStartCapture());
if (scanBackBtn) scanBackBtn.addEventListener('click', () => scanShowStep('adjust'));

// Reprendre la photo depuis l'étape résultat (abandonne le scan courant,
// conserve les pages déjà ajoutées au document)
const scanRetake2Btn = document.getElementById('scan-retake2-btn');
if (scanRetake2Btn) scanRetake2Btn.addEventListener('click', () => scanStartCapture());

// Pivoter le scan APRÈS redressement (90° horaire), filtre re-appliqué
const scanRotateResultBtn = document.getElementById('scan-rotate-result-btn');
if (scanRotateResultBtn) {
    scanRotateResultBtn.addEventListener('click', async () => {
        if (!scanState.warped) return;
        const src = scanState.warped;
        const rot = document.createElement('canvas');
        rot.width = src.height; rot.height = src.width;
        const rctx = rot.getContext('2d');
        rctx.translate(rot.width / 2, rot.height / 2);
        rctx.rotate(Math.PI / 2);
        rctx.drawImage(src, -src.width / 2, -src.height / 2);
        scanState.warped = rot;
        await applyScanMode();
    });
}

// Pivoter la photo de 90° (sens horaire) — le cadre suit
const scanRotateBtn = document.getElementById('scan-rotate-btn');
if (scanRotateBtn) {
    scanRotateBtn.addEventListener('click', () => {
        if (!scanState.source) return;
        const src = scanState.source;
        const rot = document.createElement('canvas');
        rot.width = src.height; rot.height = src.width;
        const rctx = rot.getContext('2d');
        rctx.translate(rot.width / 2, rot.height / 2);
        rctx.rotate(Math.PI / 2);
        rctx.drawImage(src, -src.width / 2, -src.height / 2);
        scanState.source = rot;
        // Rotation des coins normalisés : (x, y) -> (1 - y, x)
        if (scanState.quad) {
            scanState.quad = orderQuad(scanState.quad.map(p => ({ x: 1 - p.y, y: p.x })));
        }
        drawScanPreview();
    });
}

// Redressement du cadrage courant -> étape résultat (filtre appliqué)
async function scanWarpToResult() {
    scanState.warped = warpDocument(scanState.source, orderQuad(scanState.quad));
    scanShowStep('result');
    await applyScanMode();
}

if (scanValidateBtn) {
    scanValidateBtn.addEventListener('click', async () => {
        if (!scanState.source || !scanState.quad) return;
        showLoader();
        // Laisser le loader s'afficher avant le calcul lourd
        await new Promise(r => setTimeout(r, 30));
        try {
            await scanWarpToResult();
        } catch (err) {
            console.error('Scanner warp:', err);
            alert('Erreur lors du redressement: ' + err.message);
        } finally {
            hideLoader();
        }
    });
}

// Modes de rendu
document.querySelectorAll('.scan-mode-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        document.querySelectorAll('.scan-mode-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        scanState.mode = btn.dataset.scanMode;
        await applyScanMode();
    });
});

async function applyScanMode() {
    if (!scanState.warped || !scanResultCanvas) return;
    if (scanProcessing) scanProcessing.style.display = 'flex';
    await new Promise(r => setTimeout(r, 20));
    try {
        const w = scanState.warped;
        scanResultCanvas.width = w.width;
        scanResultCanvas.height = w.height;
        const ctx = scanResultCanvas.getContext('2d');
        if (scanState.mode === 'original') {
            ctx.drawImage(w, 0, 0);
        } else if (scanState.mode === 'color') {
            ctx.putImageData(enhanceColor(w), 0, 0);
        } else {
            ctx.putImageData(enhanceBW(w), 0, 0);
        }
    } finally {
        if (scanProcessing) scanProcessing.style.display = 'none';
    }
}

// ---------- Détection automatique des coins ----------
// Le moteur (fonctions pures) est dans scan-detect.js, partagé avec le Web
// Worker qui analyse le flux de la caméra en direct.
function detectDocumentQuadEx(srcCanvas, maxSide) {
    try {
        const s = (maxSide || 420) / Math.max(srcCanvas.width, srcCanvas.height);
        const w = Math.max(2, Math.round(srcCanvas.width * s));
        const h = Math.max(2, Math.round(srcCanvas.height * s));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cctx = cv.getContext('2d');
        cctx.imageSmoothingQuality = 'high';   // réduction filtrée : bords nets, sans crénelage
        cctx.drawImage(srcCanvas, 0, 0, w, h);
        return detectQuadInRGBA(cctx.getImageData(0, 0, w, h).data, w, h);
    } catch (err) {
        console.warn('Détection coins:', err);
        return null;
    }
}

// Précision au pixel : ré-aimante les bords d'un quad sur une version
// ~1200 px de la photo (la détection, elle, travaille sur ~420 px)
function refineDocumentQuad(srcCanvas, quad) {
    try {
        const s = Math.min(1, 1200 / Math.max(srcCanvas.width, srcCanvas.height));
        const w = Math.max(2, Math.round(srcCanvas.width * s));
        const h = Math.max(2, Math.round(srcCanvas.height * s));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cctx = cv.getContext('2d');
        cctx.imageSmoothingQuality = 'high';   // réduction filtrée : bords nets, sans crénelage
        cctx.drawImage(srcCanvas, 0, 0, w, h);
        return refineQuadInRGBA(cctx.getImageData(0, 0, w, h).data, w, h, quad);
    } catch (err) {
        console.warn('Raffinement coins:', err);
        return quad;
    }
}

// ---------- Homographie + redressement ----------
// Résout H (dst -> src) à partir de 4 correspondances — système 8x8 (Gauss)
function computeHomography(srcPts, dstPts) {
    // On veut mapper chaque point de DESTINATION vers la SOURCE
    const A = [], B = [];
    for (let i = 0; i < 4; i++) {
        const { x: X, y: Y } = dstPts[i];   // destination (rectangle)
        const { x: u, y: v } = srcPts[i];   // source (quad photo)
        A.push([X, Y, 1, 0, 0, 0, -X * u, -Y * u]); B.push(u);
        A.push([0, 0, 0, X, Y, 1, -X * v, -Y * v]); B.push(v);
    }
    // Élimination de Gauss avec pivot partiel
    for (let c = 0; c < 8; c++) {
        let piv = c;
        for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
        if (Math.abs(A[piv][c]) < 1e-12) throw new Error('Quadrilatère dégénéré');
        [A[c], A[piv]] = [A[piv], A[c]];
        [B[c], B[piv]] = [B[piv], B[c]];
        for (let r = c + 1; r < 8; r++) {
            const f = A[r][c] / A[c][c];
            for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
            B[r] -= f * B[c];
        }
    }
    const hh = new Array(8);
    for (let r = 7; r >= 0; r--) {
        let s = B[r];
        for (let k = r + 1; k < 8; k++) s -= A[r][k] * hh[k];
        hh[r] = s / A[r][r];
    }
    return [hh[0], hh[1], hh[2], hh[3], hh[4], hh[5], hh[6], hh[7], 1];
}

function warpDocument(srcCanvas, quadNorm) {
    const sw = srcCanvas.width, sh = srcCanvas.height;
    let quad = quadNorm.map(p => ({ x: p.x * sw, y: p.y * sh }));
    // Rétrécir légèrement vers le centre pour ne pas inclure le bord/fond
    const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
    const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
    const shrink = 0.012;
    quad = quad.map(p => ({ x: p.x + (cx - p.x) * shrink, y: p.y + (cy - p.y) * shrink }));
    const [tl, tr, br, bl] = quad;

    // Dimensions réelles estimées (moyenne des côtés opposés)
    const topLen = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botLen = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftLen = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightLen = Math.hypot(br.x - tr.x, br.y - tr.y);
    let outW = Math.round((topLen + botLen) / 2);
    let outH = Math.round((leftLen + rightLen) / 2);

    // Snap sur le ratio A4 si proche (±8 %)
    const A4 = 297 / 210;
    const ratio = outH / outW;
    if (Math.abs(ratio - A4) / A4 < 0.08) outH = Math.round(outW * A4);
    else if (Math.abs(1 / ratio - A4) / A4 < 0.08) outW = Math.round(outH * A4);

    // Plafonner la sortie (~260 dpi pour un A4 : net, et supportable par la
    // mémoire d'un téléphone pendant les filtres)
    const cap = 3000;
    const cs = Math.min(1, cap / Math.max(outW, outH));
    outW = Math.max(8, Math.round(outW * cs));
    outH = Math.max(8, Math.round(outH * cs));

    const H = computeHomography(quad, [
        { x: 0, y: 0 }, { x: outW - 1, y: 0 },
        { x: outW - 1, y: outH - 1 }, { x: 0, y: outH - 1 }
    ]);

    const sctx = srcCanvas.getContext('2d');
    const sdata = sctx.getImageData(0, 0, sw, sh).data;
    const out = new ImageData(outW, outH);
    const odata = out.data;

    for (let y = 0; y < outH; y++) {
        const Hy1 = H[1] * y + H[2], Hy4 = H[4] * y + H[5], Hy7 = H[7] * y + 1;
        for (let x = 0; x < outW; x++) {
            const d = H[6] * x + Hy7;
            const u = (H[0] * x + Hy1) / d;
            const v = (H[3] * x + Hy4) / d;
            const oi = (y * outW + x) * 4;
            if (u < 0 || v < 0 || u > sw - 1 || v > sh - 1) {
                odata[oi] = odata[oi + 1] = odata[oi + 2] = 255; odata[oi + 3] = 255;
                continue;
            }
            // Interpolation bilinéaire
            const x0 = u | 0, y0 = v | 0;
            const x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
            const fx = u - x0, fy = v - y0;
            const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
            const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
            for (let c = 0; c < 3; c++) {
                const top = sdata[i00 + c] * (1 - fx) + sdata[i10 + c] * fx;
                const bot = sdata[i01 + c] * (1 - fx) + sdata[i11 + c] * fx;
                odata[oi + c] = top * (1 - fy) + bot * fy;
            }
            odata[oi + 3] = 255;
        }
    }

    const outCv = document.createElement('canvas');
    outCv.width = outW; outCv.height = outH;
    outCv.getContext('2d').putImageData(out, 0, 0);
    return outCv;
}

// ---------- Filtres "qualité scanner" ----------
// Estimation du fond (illumination) par FERMETURE MORPHOLOGIQUE :
// dilatation (max) puis érosion (min). Le max seul décale les bords d'ombre
// et crée un halo sombre le long des contours d'ombre ; le min qui suit
// restaure ces bords exactement, tout en laissant le texte effacé.
function estimateBackground(canvas) {
    const w = canvas.width, h = canvas.height;
    // Carte fine : suit précisément les bords d'ombre nets
    const smallW = Math.max(96, Math.min(400, Math.round(w / 6)));
    const smallH = Math.max(12, Math.round(smallW * h / w));
    const sm = document.createElement('canvas');
    sm.width = smallW; sm.height = smallH;
    const smctx = sm.getContext('2d');
    smctx.drawImage(canvas, 0, 0, smallW, smallH);
    const sd = smctx.getImageData(0, 0, smallW, smallH);

    // Le fond (papier) ne doit jamais être estimé depuis l'encre ou les
    // graphiques : les pixels saturés (tampons, logos) ou très sombres sont
    // masqués puis REMPLIS par propagation du niveau de papier des voisins
    // (inpainting). Les grands aplats colorés ne polluent plus l'estimation
    // — et gardent leur couleur après division — tandis que le niveau
    // d'ombre local est correctement préservé, même en zone dense en texte.
    {
        const px = sd.data;
        const mask = new Uint8Array(smallW * smallH);
        for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
            const r = px[j], g = px[j + 1], b = px[j + 2];
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (sat > 55 || lum < 95) mask[i] = 1;
        }
        for (let it = 0; it < 12; it++) {
            let changed = false;
            for (let y = 0; y < smallH; y++) {
                for (let x = 0; x < smallW; x++) {
                    const i = y * smallW + x;
                    if (!mask[i]) continue;
                    let mr = -1, mg = 0, mb = 0;
                    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                        const yy = y + dy, xx = x + dx;
                        if (yy < 0 || yy >= smallH || xx < 0 || xx >= smallW) continue;
                        const n = yy * smallW + xx;
                        if (mask[n]) continue;
                        const nj = n * 4;
                        if (px[nj] + px[nj + 1] + px[nj + 2] > mr + mg + mb) {
                            mr = px[nj]; mg = px[nj + 1]; mb = px[nj + 2];
                        }
                    }
                    if (mr >= 0) {
                        const j = i * 4;
                        px[j] = mr; px[j + 1] = mg; px[j + 2] = mb;
                        mask[i] = 2;   // rempli (utilisable au tour suivant)
                        changed = true;
                    }
                }
            }
            for (let i = 0; i < mask.length; i++) if (mask[i] === 2) mask[i] = 0;
            if (!changed) break;
        }
        // Blobs trop larges pour être remplis : pas de correction (blanc)
        for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
            if (mask[i]) { px[j] = px[j + 1] = px[j + 2] = 255; }
        }
    }

    const morph5 = (src, useMax) => {
        const out = new Uint8ClampedArray(src.length);
        for (let y = 0; y < smallH; y++) {
            for (let x = 0; x < smallW; x++) {
                let r = useMax ? 0 : 255, g = r, b = r;
                for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
                    const yy = Math.min(smallH - 1, Math.max(0, y + dy));
                    const xx = Math.min(smallW - 1, Math.max(0, x + dx));
                    const i = (yy * smallW + xx) * 4;
                    if (useMax) {
                        if (src[i] > r) r = src[i];
                        if (src[i + 1] > g) g = src[i + 1];
                        if (src[i + 2] > b) b = src[i + 2];
                    } else {
                        if (src[i] < r) r = src[i];
                        if (src[i + 1] < g) g = src[i + 1];
                        if (src[i + 2] < b) b = src[i + 2];
                    }
                }
                const o = (y * smallW + x) * 4;
                out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
            }
        }
        return out;
    };

    // Fermeture : 3 dilatations puis 3 érosions (efface le texte,
    // préserve les contours des ombres et reflets)
    let cur = sd.data;
    cur = morph5(cur, true);
    cur = morph5(cur, true);
    cur = morph5(cur, true);
    cur = morph5(cur, false);
    cur = morph5(cur, false);
    cur = morph5(cur, false);

    // Une passe de flou boîte 3x3 pour éviter les marches d'escalier
    const blurred = new Uint8ClampedArray(cur.length);
    for (let y = 0; y < smallH; y++) {
        for (let x = 0; x < smallW; x++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const yy = Math.min(smallH - 1, Math.max(0, y + dy));
                const xx = Math.min(smallW - 1, Math.max(0, x + dx));
                const i = (yy * smallW + xx) * 4;
                sr += cur[i]; sg += cur[i + 1]; sb += cur[i + 2]; cnt++;
            }
            const o = (y * smallW + x) * 4;
            blurred[o] = sr / cnt; blurred[o + 1] = sg / cnt; blurred[o + 2] = sb / cnt; blurred[o + 3] = 255;
        }
    }
    sd.data.set(blurred);
    smctx.putImageData(sd, 0, 0);

    // Remise à l'échelle avec lissage bilinéaire natif
    const bg = document.createElement('canvas');
    bg.width = w; bg.height = h;
    const bgctx = bg.getContext('2d');
    bgctx.imageSmoothingEnabled = true;
    bgctx.imageSmoothingQuality = 'high';
    bgctx.drawImage(sm, 0, 0, w, h);
    return bgctx.getImageData(0, 0, w, h).data;
}

// Division par le fond estimé (par canal : ombres/reflets éliminés,
// balance des blancs, teinte préservée)
function divideByBackground(d, bg, target) {
    for (let j = 0; j < d.length; j += 4) {
        for (let c = 0; c < 3; c++) {
            const v = d[j + c] / Math.max(1, bg[j + c]) * target;
            d[j + c] = v > 255 ? 255 : v;
        }
    }
}

// Mode COULEUR "qualité scanner" :
// 1. double passe d'aplanissement (la 2e efface les restes d'ombre que la
//    1re estimation a manqués près des bords)
// 2. courbe de niveaux sur la LUMINANCE seule + relance de saturation
//    (les couleurs — tampons, logos, surlignages — ne sont plus délavées)
// 3. accentuation légère
function enhanceColor(canvas) {
    const w = canvas.width, h = canvas.height;
    const img = canvas.getContext('2d').getImageData(0, 0, w, h);
    const d = img.data;
    const n = w * h;

    // Passe 1
    let bg = estimateBackground(canvas);
    divideByBackground(d, bg, 250);
    // Passe 2 : ré-estimer sur l'image déjà aplanie
    const tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    tmp.getContext('2d').putImageData(img, 0, 0);
    bg = estimateBackground(tmp);
    divideByBackground(d, bg, 252);

    // Niveaux appliqués à la luminance uniquement, chroma relancée (x1.18)
    for (let j = 0; j < d.length; j += 4) {
        const r = d[j], g = d[j + 1], b = d[j + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        let l2 = (l - 40) * (255 / 200);
        l2 = l2 < 0 ? 0 : l2 > 255 ? 255 : l2;
        const gain = l > 2 ? l2 / l : 1;
        for (let c = 0; c < 3; c++) {
            const v = d[j + c] * gain;
            const out = l2 + (v - l2) * 1.18;
            d[j + c] = out < 0 ? 0 : out > 255 ? 255 : out;
        }
    }

    // Accentuation légère (unsharp mask sur la luminance)
    const gray = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
        gray[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    }
    const blurred = gaussianBlur5(gray, w, h);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
        const boost = 0.4 * (gray[i] - blurred[i]);
        for (let c = 0; c < 3; c++) {
            const v = d[j + c] + boost;
            d[j + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
    }
    return img;
}

// Mode NOIR & BLANC "qualité scanner" en trois temps :
// 1. normalisation par le fond estimé -> ombres et reflets ÉLIMINÉS
// 2. accentuation du texte (unsharp mask)
// 3. binarisation adaptative de Sauvola (images intégrales) + despeckle
function enhanceBW(canvas) {
    const w = canvas.width, h = canvas.height;
    const img = canvas.getContext('2d').getImageData(0, 0, w, h);
    const d = img.data;
    const n = w * h;

    // 1. Gris normalisé par l'illumination : gray = 255 * pixel / fond.
    // Une ombre assombrit le pixel ET le fond estimé de la même façon,
    // le rapport reste ~1 => le papier ombré devient blanc uniforme.
    const bg = estimateBackground(canvas);
    let gray = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
        const lum = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
        const bgLum = Math.max(1, 0.299 * bg[j] + 0.587 * bg[j + 1] + 0.114 * bg[j + 2]);
        const v = 255 * lum / bgLum;
        gray[i] = v > 255 ? 255 : v;
    }

    // 2. Accentuation légère (une trop forte accentue les bords d'ombre)
    const blurred = gaussianBlur5(gray, w, h);
    for (let i = 0; i < n; i++) {
        const v = gray[i] + 0.45 * (gray[i] - blurred[i]);
        gray[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }

    // Images intégrales (somme et somme des carrés)
    const W = w + 1;
    // (somme en entiers 32 bits : ≤ 255 × 9 Mpx, tient ; carrés en double)
    const sat = new Uint32Array(W * (h + 1));
    const sat2 = new Float64Array(W * (h + 1));
    for (let y = 1; y <= h; y++) {
        let rowSum = 0, rowSum2 = 0;
        for (let x = 1; x <= w; x++) {
            const g = Math.round(gray[(y - 1) * w + (x - 1)]);
            rowSum += g; rowSum2 += g * g;
            sat[y * W + x] = sat[(y - 1) * W + x] + rowSum;
            sat2[y * W + x] = sat2[(y - 1) * W + x] + rowSum2;
        }
    }

    // Sauvola: T = m * (1 + k*((s/R) - 1))
    const win = Math.max(15, (Math.round(Math.max(w, h) / 55) | 1));
    const half = win >> 1;
    const k = 0.25, R = 128;
    const bin = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - half), y1 = Math.min(h - 1, y + half);
        for (let x = 0; x < w; x++) {
            const x0 = Math.max(0, x - half), x1 = Math.min(w - 1, x + half);
            const area = (x1 - x0 + 1) * (y1 - y0 + 1);
            const sum = sat[(y1 + 1) * W + (x1 + 1)] - sat[(y0) * W + (x1 + 1)]
                      - sat[(y1 + 1) * W + (x0)] + sat[(y0) * W + (x0)];
            const sum2 = sat2[(y1 + 1) * W + (x1 + 1)] - sat2[(y0) * W + (x1 + 1)]
                       - sat2[(y1 + 1) * W + (x0)] + sat2[(y0) * W + (x0)];
            const mean = sum / area;
            const variance = Math.max(0, sum2 / area - mean * mean);
            const T = mean * (1 + k * (Math.sqrt(variance) / R - 1));
            // Deux gardes complémentaires sur le gris NORMALISÉ (papier ≈ 250) :
            // - seuil local de Sauvola (texte, y compris pâli sous un reflet)
            // - seuil d'encre absolu : dans un aplat noir la variance locale est
            //   nulle et Sauvola blanchirait l'intérieur — tout pixel < 112
            //   est de l'encre, l'illumination étant déjà aplanie
            const g = gray[y * w + x];
            bin[y * w + x] = (g > T && g > 112) ? 1 : 0;
        }
    }

    // Despeckle : un pixel noir sans voisin noir = bruit (poussière, grain)
    for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            if (bin[i]) continue;
            const blackNeighbors =
                (1 - bin[i - 1]) + (1 - bin[i + 1]) + (1 - bin[i - w]) + (1 - bin[i + w]) +
                (1 - bin[i - w - 1]) + (1 - bin[i - w + 1]) + (1 - bin[i + w - 1]) + (1 - bin[i + w + 1]);
            if (blackNeighbors <= 1) bin[i] = 1;
        }
    }

    for (let i = 0, j = 0; i < n; i++, j += 4) {
        const v = bin[i] ? 255 : 0;
        d[j] = d[j + 1] = d[j + 2] = v;
        d[j + 3] = 255;
    }
    return img;
}

// ---------- Multi-pages ----------
function scanRefreshPagesStrip() {
    const strip = document.getElementById('scan-pages-strip');
    const thumbs = document.getElementById('scan-pages-thumbs');
    const count = document.getElementById('scan-pages-count');
    if (!strip || !thumbs) return;
    thumbs.innerHTML = '';
    if (!scanState.pages.length) { strip.style.display = 'none'; return; }
    strip.style.display = 'block';
    if (count) count.textContent = scanState.pages.length;
    scanState.pages.forEach((pg, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'scan-page-thumb';
        const img = document.createElement('img');
        img.src = pg.thumb;
        img.alt = 'Page ' + (idx + 1);
        const num = document.createElement('span');
        num.className = 'scan-page-num';
        num.textContent = idx + 1;
        const del = document.createElement('button');
        del.className = 'scan-page-del';
        del.type = 'button';
        del.innerHTML = '&#10005;';
        del.title = 'Supprimer cette page';
        del.addEventListener('click', () => {
            scanState.pages.splice(idx, 1);
            scanRefreshPagesStrip();
        });
        wrap.appendChild(img);
        wrap.appendChild(num);
        wrap.appendChild(del);
        thumbs.appendChild(wrap);
    });
}

function scanSnapshotCurrentPage() {
    const c = document.createElement('canvas');
    c.width = scanResultCanvas.width;
    c.height = scanResultCanvas.height;
    c.getContext('2d').drawImage(scanResultCanvas, 0, 0);
    // Vignette (économise la mémoire d'affichage)
    const t = document.createElement('canvas');
    const th = 120, tw = Math.round(th * c.width / c.height);
    t.width = tw; t.height = th;
    t.getContext('2d').drawImage(c, 0, 0, tw, th);
    return { canvas: c, mode: scanState.mode, thumb: t.toDataURL('image/jpeg', 0.7) };
}

const scanAddPageBtn = document.getElementById('scan-add-page-btn');
if (scanAddPageBtn) {
    scanAddPageBtn.addEventListener('click', () => {
        if (!scanResultCanvas || !scanResultCanvas.width) return;
        scanState.pages.push(scanSnapshotCurrentPage());
        scanRefreshPagesStrip();
        scanStartCapture();
    });
}

// Toutes les pages du document : pages validées + celle affichée le cas échéant
function scanCollectPages() {
    const all = scanState.pages.slice();
    const resultVisible = scanResultStep && scanResultStep.style.display !== 'none';
    if (resultVisible && scanResultCanvas && scanResultCanvas.width) {
        all.push(scanSnapshotCurrentPage());
    }
    return all;
}

async function scanBuildPdfBytes(pages) {
    const { PDFDocument } = PDFLib;
    const pdfDoc = await PDFDocument.create();
    const scalePt = 72 / 200; // ~200 DPI
    for (const pg of pages) {
        const c = pg.canvas;
        let image;
        if (pg.mode === 'bw') {
            const bytes = await fetch(c.toDataURL('image/png')).then(r => r.arrayBuffer());
            image = await pdfDoc.embedPng(bytes);
        } else {
            const bytes = await fetch(c.toDataURL('image/jpeg', 0.92)).then(r => r.arrayBuffer());
            image = await pdfDoc.embedJpg(bytes);
        }
        const pw = c.width * scalePt, ph = c.height * scalePt;
        const page = pdfDoc.addPage([pw, ph]);
        page.drawImage(image, { x: 0, y: 0, width: pw, height: ph });
    }
    return pdfDoc.save();
}

function scanResetAll() {
    scanState.pages = [];
    scanState.warped = null;
    scanRefreshPagesStrip();
    scanShowStep('capture');
}

// ---------- Sortie ----------
const scanUseBtn = document.getElementById('scan-use-btn');
if (scanUseBtn) {
    scanUseBtn.addEventListener('click', async () => {
        const pages = scanCollectPages();
        if (!pages.length) return;
        try {
            showLoader();
            let file;
            if (pages.length === 1) {
                const blob = await new Promise(res => pages[0].canvas.toBlob(res, 'image/png'));
                file = new File([blob], `scan_${Date.now()}.png`, { type: 'image/png' });
            } else {
                const bytes = await scanBuildPdfBytes(pages);
                file = new File([new Blob([bytes], { type: 'application/pdf' })], `scan_${Date.now()}.pdf`, { type: 'application/pdf' });
            }
            scanResetAll();
            setView('signature');
            await handleFileUpload({ target: { files: [file] } });
        } catch (err) {
            console.error('Scanner -> document:', err);
            alert('Erreur: ' + err.message);
        } finally {
            hideLoader();
        }
    });
}

const scanPdfBtn = document.getElementById('scan-pdf-btn');
if (scanPdfBtn) {
    scanPdfBtn.addEventListener('click', async () => {
        const pages = scanCollectPages();
        if (!pages.length) return;
        // Choix du nom du fichier avant l'enregistrement
        const name = prompt('Nom du fichier PDF:', 'document_scanne');
        if (name === null) return;
        const clean = (name.trim() || 'document_scanne');
        const fileName = clean.endsWith('.pdf') ? clean : clean + '.pdf';
        try {
            showLoader();
            const bytes = await scanBuildPdfBytes(pages);
            const blob = new Blob([bytes], { type: 'application/pdf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            a.click();
            URL.revokeObjectURL(url);
        } catch (err) {
            console.error('Scanner export PDF:', err);
            alert('Erreur lors de la génération du PDF: ' + err.message);
        } finally {
            hideLoader();
        }
    });
}
