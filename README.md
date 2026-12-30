# 🖊️ Application de signature

Une application web moderne et intuitive pour **signer** et **éditer** vos
documents (PDF ou images), 100 % côté navigateur et fonctionnelle hors ligne (PWA).

L'application propose deux services, accessibles depuis la barre de navigation
en haut de l'écran :

## ✍️ Service « Signature »

- **Upload de documents** : PDF et images (JPG, PNG…)
- **Signature électronique** : dessinez votre signature au doigt ou à la souris,
  avec un trait d'encre de stylo (épaisseur selon la vitesse et la pression,
  attaque et fin de trait effilées)
- **Paraphe** : ajoutez un paraphe (optionnel) sur les pages
- **Surligneur** : annotez / surlignez le document
- **Personnalisation** : couleur, épaisseur, taille et position
- **Fond transparent** : la signature et le paraphe sont intégrés sans fond blanc
- **Téléchargement PDF** : exportez le document signé

## 📝 Service « Éditeur PDF »

Un éditeur qui modifie **le PDF lui-même** (moteur `pdf-edit.js`, 100 % dans
le navigateur) : après chaque modification la page est ré-affichée depuis le
PDF modifié — ce que l'on voit est exactement ce qui sera téléchargé.

- **Modifier texte** : cliquez sur n'importe quelle ligne du PDF pour la
  réécrire sur place (curseur à l'endroit cliqué, Entrée pour valider). Le
  texte est réécrit **dans le flux du PDF, avec sa police d'origine**, sa
  taille, sa couleur et son espacement — aucun rectangle blanc, invisible même
  sur fond coloré, et le texte reste sélectionnable / recherchable. Un
  caractère absent de la police d'origine (police sous-ensemble) est dessiné
  dans la police standard la plus proche, à chasse ajustée. Changement de
  couleur ou de taille possible, suppression de la ligne en un clic.
- **Déplacer une ligne** : glissez-la (souris ou doigt) ; elle est redessinée
  au premier plan à sa nouvelle place.
- **Gomme** : glissez sur une zone pour retirer le texte du PDF qui s'y trouve
  (sur une image ou un scan : cache à la couleur du fond).
- **Pages** : pivoter, monter / descendre, insérer une page blanche, supprimer
  (outils en haut de chaque page) ; **ajouter des pages** d'un autre PDF ou
  d'images.
- **Texte ajouté** : police Sans / Serif / Mono, gras, italique, couleur,
  taille ; **Image**, **Forme**, **Cache** (prend automatiquement la couleur
  du fond sous lui).
- **Annuler / Rétablir** (boutons ou Ctrl+Z / Ctrl+Maj+Z) pour toutes les
  modifications, y compris celles du texte et des pages.

> Polices prises en charge pour la réécriture : TrueType / Type 1 / CFF
> intégrées (simples ou CID Identity-H, avec ToUnicode ou encodage standard)
> et les 14 polices standard. Les polices dessinées (Type 3) ou symboles sans
> correspondance Unicode sont remplacées par superposition (cache couleur du
> fond + texte). Les PDF protégés par mot de passe ne sont modifiables que
> par superposition ; les documents scannés (images) n'ont pas de texte
> modifiable (OCR non géré).

## 📷 Service « Scanner »

Transformez une photo de document en scan « qualité imprimante », 100 % dans
le navigateur (aucune image n'est envoyée sur un serveur) :

- **Caméra en direct avec capture automatique** (comme le scanner
  d'Apple) : un cadre bleu suit le document en temps réel ; dès que le
  cadrage est fiable et que l'appareil ne bouge plus (~1 s, anneau de
  progression sur le déclencheur), la photo se prend toute seule et le scan
  redressé s'affiche. **Netteté garantie** : la capture attend que l'image
  soit au point (mesure de netteté laplacienne), garde la plus nette d'une
  rafale et utilise la photo pleine résolution du capteur quand le
  navigateur le permet. **Flash allumé par défaut** (choix mémorisé) ; si la
  caméra ouverte n'a pas de torche, l'application cherche celle qui en a une,
  sinon déclenche le flash au moment de la photo. Mode *Manuel*
  (déclencheur → vérification des coins), consignes à l'écran (« Rapprochez-vous »,
  « Reculez : le document doit être entier »…). Analyse du flux dans un
  Web Worker (interface fluide) ; repli sur l'appareil photo natif si la
  caméra en direct est refusée ou indisponible
- **Import** : image existante (galerie, glisser-déposer) ou photo prise avec
  l'appareil photo du téléphone (ses propres réglages : flash, zoom…)
- **Détection automatique des coins** (`scan-detect.js`, trois générateurs
  de candidats) : droites de Hough *orientées* (chaque pixel vote selon sa
  propre direction de gradient) combinées en quadrilatères, contours de
  Canny multi-seuils, segmentation d'Otsu (gris + canal « papier » clair et
  peu saturé). Sélection par **preuve de bord** : le long de chaque côté, un
  vrai bord de feuille est présent, orienté comme le côté, et l'intérieur
  (papier) y est plus clair que l'extérieur — écarte lignes de texte, cadres
  de tableaux imprimés, limites d'ombre et bord de l'image. Les documents
  coupés sont reconnus (bords qui se prolongent au-delà d'un coin) : jamais
  de capture automatique sur un cadrage incomplet
- **Raffinement au pixel** : aimantation des bords sur les crêtes de gradient
  de bonne polarité, moindres carrés robustes, puis second passage sur la
  photo en ~1200 px — repli sur un cadre ajustable si besoin
- **Ajustement manuel** : 4 poignées draggables avec loupe de précision
- **Redressement** : homographie (transformation projective) calculée à partir
  des 4 coins, interpolation bilinéaire, ratio A4 auto-détecté
- **Filtres « scanner » anti-ombre / anti-reflet** :
  - *Noir & blanc* : accentuation + binarisation adaptative de Sauvola
    (images intégrales) + despeckle — élimine ombres et reflets localement,
    fond blanc pur, encre noire profonde
  - *Couleur* : normalisation d'illumination (division par le fond estimé,
    double filtre max) + contraste + accentuation — supprime ombres et
    reflets en conservant les couleurs
  - *Photo* : redressement seul, sans filtre
- **Multi-pages** : ajoutez plusieurs photos au même document (vignettes,
  suppression page par page) — export en un seul PDF
- **Sortie** : utiliser le scan directement dans Signature/Éditeur, ou
  télécharger en PDF (nom de fichier au choix)

## ✨ Autres caractéristiques

- **PWA installable** (desktop, iOS, Android) avec une icône violette unifiée
- **Fonctionne hors ligne** (service worker)
- **Thème clair / sombre**
- **Responsive** et **tactile**

## 🚀 Installation

### Prérequis

- Node.js (version 18 ou supérieure)
- npm

### Étapes

1. **Cloner le dépôt**
   ```bash
   git clone <votre-repo>
   cd Sign-app
   ```

2. **Installer les dépendances**
   ```bash
   npm install
   ```

3. **Démarrer le serveur**
   ```bash
   npm start
   ```
   L'application est disponible sur http://localhost:3000

> L'application est entièrement statique : `server.js` ne fait que servir les
> fichiers. Elle peut aussi être déployée sur n'importe quel hébergeur statique
> (Vercel, Netlify…) ou via Docker (voir `DOCKER.md`).

## 🛠️ Technologies

- HTML / CSS / JavaScript (aucun framework)
- [pdf.js](https://mozilla.github.io/pdf.js/) — rendu des PDF
- [pdf-lib](https://pdf-lib.js.org/) — génération / modification des PDF
- Express — serveur statique

## 📄 Licence

MIT
