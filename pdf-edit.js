// ==============================================
// ÉDITION DE PDF « INVISIBLE » — moteur sur le flux de contenu
// Le texte existant est modifié comme dans un vrai éditeur PDF : les glyphes
// d'origine sont retirés du flux (remplacés par un déplacement équivalent, la
// suite de la page reste au point près) et le nouveau texte est écrit avec la
// POLICE D'ORIGINE du document dès qu'elle contient les caractères voulus
// (sinon la police standard la plus proche, à la même chasse). Rien n'est
// peint par-dessus : aucun cache blanc, invisible sur n'importe quel fond.
// Fonctionne dans la page (PDFLib global) et sous Node (tests).
// ==============================================
(function (root) {
    'use strict';
    const lib = () => root.PDFLib || (typeof require === 'function' ? require('pdf-lib') : null);

    // ---------- Matrices [a b c d e f] ----------
    const mul = (m, n) => [
        m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]
    ];
    const inv = (m) => {
        const det = m[0] * m[3] - m[1] * m[2];
        if (Math.abs(det) < 1e-12) return null;
        return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
            (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
    };
    const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const ID = [1, 0, 0, 1, 0, 0];
    // Matrice texte exprimée dans un autre espace utilisateur (autre CTM)
    const toSpace = (tm, ctmFrom, ctmTo) => {
        const it = inv(ctmTo);
        return it ? mul(mul(tm, ctmFrom), it) : tm;
    };
    const fmt = (v) => {
        if (!isFinite(v)) return '0';
        const r = Math.round(v * 10000) / 10000;
        return (Math.abs(r) < 1e-9 ? 0 : r).toString();
    };

    // ---------- Octets <-> chaînes « latin1 » (1 caractère = 1 octet) ----------
    const bytesToBin = (u8) => {
        let s = '';
        for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
        return s;
    };
    const binToBytes = (s) => {
        const u8 = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 255;
        return u8;
    };
    const hexOf = (bin) => {
        let h = '';
        for (let i = 0; i < bin.length; i++) h += bin.charCodeAt(i).toString(16).padStart(2, '0');
        return h.toUpperCase();
    };

    // ---------- Lecture du flux de contenu ----------
    const WS = new Uint8Array(256); [0, 9, 10, 12, 13, 32].forEach(c => { WS[c] = 1; });
    const DELIM = new Uint8Array(256); '()<>[]{}/%'.split('').forEach(c => { DELIM[c.charCodeAt(0)] = 1; });

    function tokenize(s) {
        const ops = [];
        let i = 0;
        const n = s.length;
        let operands = [];
        const stack = [];       // tableaux en cours
        let opStart = -1;
        const push = (tok) => {
            if (stack.length) stack[stack.length - 1].items.push(tok);
            else { if (opStart < 0) opStart = tok.start; operands.push(tok); }
        };
        while (i < n) {
            const c = s.charCodeAt(i);
            if (WS[c]) { i++; continue; }
            if (c === 37) { while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) i++; continue; }   // %
            const start = i;
            if (c === 40) {             // ( chaîne littérale
                let depth = 1; i++;
                let out = '';
                while (i < n && depth > 0) {
                    let ch = s[i];
                    if (ch === '\\') {
                        i++;
                        const e = s[i];
                        if (e === 'n') out += '\n'; else if (e === 'r') out += '\r'; else if (e === 't') out += '\t';
                        else if (e === 'b') out += '\b'; else if (e === 'f') out += '\f';
                        else if (e === '\r') { if (s[i + 1] === '\n') i++; }
                        else if (e === '\n') { /* continuation */ }
                        else if (e >= '0' && e <= '7') {
                            let oct = e;
                            if (s[i + 1] >= '0' && s[i + 1] <= '7') { oct += s[++i]; if (s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i]; }
                            out += String.fromCharCode(parseInt(oct, 8) & 255);
                        } else out += e;
                        i++;
                        continue;
                    }
                    if (ch === '(') depth++;
                    else if (ch === ')') { depth--; if (depth === 0) { i++; break; } }
                    out += ch; i++;
                }
                push({ t: 'str', v: out, start, end: i });
                continue;
            }
            if (c === 60) {             // <
                if (s.charCodeAt(i + 1) === 60) {   // << dictionnaire (gardé brut)
                    let depth = 0;
                    while (i < n) {
                        if (s[i] === '<' && s[i + 1] === '<') { depth++; i += 2; continue; }
                        if (s[i] === '>' && s[i + 1] === '>') { depth--; i += 2; if (depth === 0) break; continue; }
                        if (s[i] === '(') {   // chaîne dans le dictionnaire
                            let d2 = 1; i++;
                            while (i < n && d2 > 0) { if (s[i] === '\\') i++; else if (s[i] === '(') d2++; else if (s[i] === ')') d2--; i++; }
                            continue;
                        }
                        i++;
                    }
                    push({ t: 'dict', start, end: i });
                    continue;
                }
                i++;
                let hex = '';
                while (i < n && s[i] !== '>') { if (!WS[s.charCodeAt(i)]) hex += s[i]; i++; }
                i++;
                if (hex.length % 2) hex += '0';
                let out = '';
                for (let k = 0; k < hex.length; k += 2) out += String.fromCharCode(parseInt(hex.substr(k, 2), 16) || 0);
                push({ t: 'str', v: out, hex: true, start, end: i });
                continue;
            }
            if (c === 91) { stack.push({ t: 'arr', items: [], start }); i++; continue; }       // [
            if (c === 93) {                                                                    // ]
                i++;
                const arr = stack.pop();
                if (arr) { arr.end = i; push(arr); }
                continue;
            }
            if (c === 47) {             // /nom
                i++;
                while (i < n && !WS[s.charCodeAt(i)] && !DELIM[s.charCodeAt(i)]) i++;
                const raw = s.slice(start + 1, i).replace(/#([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
                push({ t: 'name', v: raw, start, end: i });
                continue;
            }
            if (c === 123 || c === 125) { i++; continue; }   // { } (fonctions PostScript, ignorées)
            // nombre ou opérateur
            while (i < n && !WS[s.charCodeAt(i)] && !DELIM[s.charCodeAt(i)]) i++;
            if (i === start) { i++; continue; }
            const word = s.slice(start, i);
            if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { push({ t: 'num', v: parseFloat(word), start, end: i }); continue; }
            if (word === 'true' || word === 'false' || word === 'null') { push({ t: 'kw', v: word, start, end: i }); continue; }
            if (stack.length) { stack[stack.length - 1].items.push({ t: 'kw', v: word, start, end: i }); continue; }
            // Opérateur
            if (word === 'BI') {
                // Image en ligne : données binaires jusqu'à « EI » isolé
                let j = i;
                while (true) {
                    j = s.indexOf('ID', j);
                    if (j < 0) break;
                    const b0 = s.charCodeAt(j - 1), a0 = s.charCodeAt(j + 2);
                    if ((WS[b0] || DELIM[b0]) && WS[a0]) break;
                    j += 2;
                }
                if (j < 0) break;
                j += 3;
                let k = j;
                while (k < n) {
                    k = s.indexOf('EI', k);
                    if (k < 0) { k = n; break; }
                    const before = s.charCodeAt(k - 1), after = k + 2 < n ? s.charCodeAt(k + 2) : 32;
                    if (WS[before] && (WS[after] || DELIM[after])) break;
                    k += 2;
                }
                i = Math.min(n, k + 2);
                ops.push({ op: 'BI', args: [], start: opStart >= 0 ? opStart : start, end: i });
                operands = []; opStart = -1;
                continue;
            }
            ops.push({ op: word, args: operands, start: opStart >= 0 ? opStart : start, end: i });
            operands = []; opStart = -1;
        }
        return ops;
    }

    // ---------- Encodages des polices simples ----------
    const AGL = (() => {
        const m = {};
        const ascii = 'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at'.split(' ');
        ascii.forEach((nm, k) => { m[nm] = String.fromCharCode(32 + k); });
        for (let k = 0; k < 26; k++) { m[String.fromCharCode(65 + k)] = String.fromCharCode(65 + k); m[String.fromCharCode(97 + k)] = String.fromCharCode(97 + k); }
        Object.assign(m, {
            bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`',
            braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', quoteright: '\u2019', quoteleft: '\u2018',
            exclamdown: '¡', cent: '¢', sterling: '£', currency: '¤', yen: '¥', brokenbar: '¦', section: '§', dieresis: '¨',
            copyright: '©', ordfeminine: 'ª', guillemotleft: '«', logicalnot: '¬', registered: '®', macron: '¯', degree: '°',
            plusminus: '±', twosuperior: '²', threesuperior: '³', acute: '´', mu: 'µ', paragraph: '¶', periodcentered: '·',
            cedilla: '¸', onesuperior: '¹', ordmasculine: 'º', guillemotright: '»', onequarter: '¼', onehalf: '½',
            threequarters: '¾', questiondown: '¿', multiply: '×', divide: '÷', germandbls: 'ß', AE: 'Æ', ae: 'æ',
            Eth: 'Ð', eth: 'ð', Thorn: 'Þ', thorn: 'þ', Oslash: 'Ø', oslash: 'ø', OE: 'Œ', oe: 'œ', Scaron: 'Š', scaron: 'š',
            Ydieresis: 'Ÿ', Zcaron: 'Ž', zcaron: 'ž', florin: 'ƒ', circumflex: 'ˆ', tilde: '˜', endash: '–', emdash: '—',
            quotesinglbase: '‚', quotedblleft: '“', quotedblright: '”', quotedblbase: '„', dagger: '†', daggerdbl: '‡',
            bullet: '•', ellipsis: '…', perthousand: '‰', guilsinglleft: '‹', guilsinglright: '›', Euro: '€', trademark: '™',
            fi: 'ﬁ', fl: 'ﬂ', ff: 'ﬀ', ffi: 'ﬃ', ffl: 'ﬄ', dotlessi: 'ı', minus: '−', fraction: '⁄', nbspace: '\u00A0',
            hyphenminus: '-', sfthyphen: '\u00AD', Lslash: 'Ł', lslash: 'ł', dotaccent: '˙', ring: '˚', ogonek: '˛',
            caron: 'ˇ', breve: '˘', hungarumlaut: '˝', Omega: 'Ω', mu1: 'µ', pi: 'π', summation: '∑', product: '∏',
            radical: '√', infinity: '∞', integral: '∫', approxequal: '≈', notequal: '≠', lessequal: '≤', greaterequal: '≥',
            partialdiff: '∂', Delta: 'Δ', lozenge: '◊', checkmark: '✓', arrowright: '→', arrowleft: '←'
        });
        const acc = { grave: '\u0300', acute: '\u0301', circumflex: '\u0302', tilde: '\u0303', dieresis: '\u0308', ring: '\u030A', cedilla: '\u0327', caron: '\u030C' };
        'AEIOUYaeiouyCcNnSsZz'.split('').forEach(L => {
            Object.keys(acc).forEach(a => {
                const comp = (L + acc[a]).normalize('NFC');
                if (comp.length === 1) m[L + a] = comp;
            });
        });
        return m;
    })();
    const WINANSI_HI = {
        128: '€', 130: '‚', 131: 'ƒ', 132: '„', 133: '…', 134: '†', 135: '‡', 136: 'ˆ', 137: '‰', 138: 'Š', 139: '‹', 140: 'Œ',
        142: 'Ž', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 152: '˜', 153: '™', 154: 'š', 155: '›',
        156: 'œ', 158: 'ž', 159: 'Ÿ'
    };
    const winAnsi = (code) => {
        if (code >= 32 && code < 127) return String.fromCharCode(code);
        if (code >= 160 && code <= 255) return String.fromCharCode(code);
        return WINANSI_HI[code] || '';
    };
    const standardEnc = (code) => {
        if (code === 39) return '\u2019';
        if (code === 96) return '\u2018';
        if (code >= 32 && code < 127) return String.fromCharCode(code);
        const hi = { 161: '¡', 162: '¢', 163: '£', 164: '⁄', 165: '¥', 166: 'ƒ', 167: '§', 168: '¤', 169: "'", 170: '“', 171: '«', 172: '‹', 173: '›', 174: 'ﬁ', 175: 'ﬂ', 177: '–', 178: '†', 179: '‡', 180: '·', 182: '¶', 183: '•', 184: '‚', 185: '„', 186: '”', 187: '»', 188: '…', 189: '‰', 191: '¿', 193: '`', 194: '´', 195: 'ˆ', 196: '˜', 197: '¯', 198: '˘', 199: '˙', 200: '¨', 202: '˚', 203: '¸', 205: '˝', 206: '˛', 207: 'ˇ', 208: '—', 225: 'Æ', 227: 'ª', 232: 'Ł', 233: 'Ø', 234: 'Œ', 235: 'º', 241: 'æ', 245: 'ı', 248: 'ł', 249: 'ø', 250: 'œ', 251: 'ß' };
        return hi[code] || '';
    };
    const glyphToUni = (name) => {
        if (!name) return '';
        if (AGL[name] !== undefined) return AGL[name];
        let m = /^uni([0-9A-Fa-f]{4,})$/.exec(name);
        if (m) { let out = ''; for (let k = 0; k + 4 <= m[1].length; k += 4) out += String.fromCharCode(parseInt(m[1].substr(k, 4), 16)); return out; }
        m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
        if (m) return String.fromCodePoint(parseInt(m[1], 16));
        const base = name.split(/[._]/)[0];
        if (base !== name && AGL[base] !== undefined) return AGL[base];
        return '';
    };

    // ---------- CMap (ToUnicode, encodages CID embarqués) ----------
    const utf16 = (bin) => {
        let out = '';
        for (let k = 0; k + 1 < bin.length; k += 2) out += String.fromCharCode((bin.charCodeAt(k) << 8) | bin.charCodeAt(k + 1));
        if (bin.length % 2) out += String.fromCharCode(bin.charCodeAt(bin.length - 1));
        return out;
    };
    const binToInt = (bin) => { let v = 0; for (let k = 0; k < bin.length; k++) v = v * 256 + bin.charCodeAt(k); return v; };
    function parseCMap(text) {
        const ops = tokenize(text);
        const res = { ranges: [], uni: new Map(), cid: new Map() };
        // Les opérateurs begin*/end* délimitent des listes d'opérandes
        let mode = null, buf = [];
        for (const o of ops) {
            if (/^begin(codespacerange|bfchar|bfrange|cidchar|cidrange)$/.test(o.op)) { mode = o.op.slice(5); buf = []; continue; }
            if (/^end(codespacerange|bfchar|bfrange|cidchar|cidrange)$/.test(o.op)) {
                const a = buf.concat(o.args);     // les données précèdent le mot-clé de fin
                if (mode === 'codespacerange') {
                    for (let k = 0; k + 1 < a.length; k += 2) res.ranges.push({ len: a[k].v.length, lo: binToInt(a[k].v), hi: binToInt(a[k + 1].v) });
                } else if (mode === 'bfchar') {
                    for (let k = 0; k + 1 < a.length; k += 2) if (a[k].t === 'str' && a[k + 1].t === 'str') res.uni.set(binToInt(a[k].v), utf16(a[k + 1].v));
                } else if (mode === 'bfrange') {
                    for (let k = 0; k + 2 < a.length; k += 3) {
                        const lo = binToInt(a[k].v), hi = binToInt(a[k + 1].v), dst = a[k + 2];
                        if (hi - lo > 65535) continue;
                        if (dst.t === 'arr') {
                            dst.items.forEach((it, j) => { if (it.t === 'str') res.uni.set(lo + j, utf16(it.v)); });
                        } else if (dst.t === 'str') {
                            const base = utf16(dst.v);
                            const last = base.charCodeAt(base.length - 1);
                            for (let c = lo; c <= hi; c++) res.uni.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
                        }
                    }
                } else if (mode === 'cidchar') {
                    for (let k = 0; k + 1 < a.length; k += 2) res.cid.set(binToInt(a[k].v), a[k + 1].v);
                } else if (mode === 'cidrange') {
                    for (let k = 0; k + 2 < a.length; k += 3) {
                        const lo = binToInt(a[k].v), hi = binToInt(a[k + 1].v);
                        if (hi - lo > 65535) continue;
                        for (let c = lo; c <= hi; c++) res.cid.set(c, a[k + 2].v + (c - lo));
                    }
                }
                mode = null; buf = [];
                continue;
            }
            if (mode) buf.push(...o.args);
        }
        // Opérandes restés en fin de liste (avant end…) : déjà inclus via args
        return res;
    }

    // ---------- Polices ----------
    const STD14 = {
        helvetica: 'Helvetica', arial: 'Helvetica', arialmt: 'Helvetica', 'helvetica-bold': 'Helvetica-Bold', 'arial-bold': 'Helvetica-Bold',
        'arial-boldmt': 'Helvetica-Bold', 'helvetica-oblique': 'Helvetica-Oblique', 'helvetica-boldoblique': 'Helvetica-BoldOblique',
        'times-roman': 'Times-Roman', timesnewroman: 'Times-Roman', timesnewromanpsmt: 'Times-Roman', 'times-bold': 'Times-Bold',
        'times-italic': 'Times-Italic', 'times-bolditalic': 'Times-BoldItalic', courier: 'Courier', couriernew: 'Courier',
        'courier-bold': 'Courier-Bold', 'courier-oblique': 'Courier-Oblique', 'courier-boldoblique': 'Courier-BoldOblique',
        symbol: 'Symbol', zapfdingbats: 'ZapfDingbats'
    };

    // Police standard la plus proche (repli) d'après le nom et les attributs
    function fallbackFor(info) {
        const n = (info.baseFont || '').replace(/^[A-Z]{6}\+/, '').toLowerCase();
        const fl = info.flags || 0;
        const mono = /mono|courier|consol|menlo|code|typewriter/.test(n) || (fl & 1);
        const serif = !mono && (/times|serif|georgia|garamond|cambria|book|minion|palatino|roman|nimbusrom|cmr|caslon|baskerville|didot|bodoni/.test(n) || (fl & 2)) && !/sans/.test(n);
        const bold = /bold|black|heavy|semibold|demi|medi(?!um)|-bd/.test(n) || (info.weight || 0) >= 600;
        const italic = /italic|oblique|-it\b|ital/.test(n) || (fl & 64) || Math.abs(info.italicAngle || 0) > 2;
        const fam = mono ? 'Courier' : serif ? 'Times' : 'Helvetica';
        if (fam === 'Times') return bold && italic ? 'Times-BoldItalic' : bold ? 'Times-Bold' : italic ? 'Times-Italic' : 'Times-Roman';
        const suf = bold && italic ? '-BoldOblique' : bold ? '-Bold' : italic ? '-Oblique' : '';
        return fam + suf;
    }

    class FontInfo {
        constructor(key, dict, ctx, stdMetrics) {
            const L = lib();
            const { PDFName, PDFArray, PDFDict, PDFNumber, PDFStream, PDFRef } = L;
            this.key = key;
            this.ok = true;            // modifiable (largeurs et encodage compris)
            const look = (d, k) => d ? d.lookup(PDFName.of(k)) : undefined;
            const nameOf = (o) => (o && o.asString) ? o.asString().replace(/^\//, '') : (o && o.decodeText ? o.decodeText() : null);
            const num = (o, def) => (o && o.asNumber) ? o.asNumber() : def;
            this.subtype = nameOf(look(dict, 'Subtype')) || 'Type1';
            this.baseFont = nameOf(look(dict, 'BaseFont')) || '';
            let desc = look(dict, 'FontDescriptor');
            this.type0 = this.subtype === 'Type0';
            this.codeLen = 1;
            this.widths = new Map();
            this.defaultWidth = 0;
            this.toUni = new Map();
            this.ranges = null;
            this.cidMap = null;
            if (this.type0) {
                const enc = look(dict, 'Encoding');
                const dfa = look(dict, 'DescendantFonts');
                const cidFont = dfa instanceof PDFArray ? ctx.lookup(dfa.get(0)) : null;
                if (cidFont) {
                    desc = look(cidFont, 'FontDescriptor');
                    this.defaultWidth = num(look(cidFont, 'DW'), 1000);
                    const W = look(cidFont, 'W');
                    if (W instanceof PDFArray) {
                        const arr = W.asArray().map(x => ctx.lookup(x) || x);
                        for (let k = 0; k < arr.length;) {
                            const first = num(arr[k], 0);
                            const nxt = arr[k + 1];
                            if (nxt instanceof PDFArray) {
                                nxt.asArray().forEach((wv, j) => this.widths.set(first + j, num(ctx.lookup(wv) || wv, this.defaultWidth)));
                                k += 2;
                            } else {
                                const last = num(nxt, first), wv = num(arr[k + 2], this.defaultWidth);
                                for (let c = first; c <= last && c - first < 65536; c++) this.widths.set(c, wv);
                                k += 3;
                            }
                        }
                    }
                }
                const encName = nameOf(enc);
                if (encName === 'Identity-H' || encName === 'Identity-V') {
                    this.codeLen = 2;
                    if (encName === 'Identity-V') this.ok = false;     // écriture verticale : non gérée
                } else if (enc instanceof PDFStream) {
                    try {
                        const cm = parseCMap(bytesToBin(L.decodePDFRawStream(enc).decode()));
                        this.ranges = cm.ranges.length ? cm.ranges : null;
                        this.cidMap = cm.cid.size ? cm.cid : null;
                        if (!this.ranges) this.codeLen = 2;
                    } catch (e) { this.ok = false; this.codeLen = 2; }
                } else {
                    this.codeLen = 2;
                    this.ok = false;           // CMap prédéfinie (CJK…) : non gérée
                }
            } else {
                const first = num(look(dict, 'FirstChar'), 0);
                const W = look(dict, 'Widths');
                if (W instanceof PDFArray) W.asArray().forEach((wv, j) => this.widths.set(first + j, num(ctx.lookup(wv) || wv, 0)));
                this.defaultWidth = num(look(desc, 'MissingWidth'), 0);
                if (this.subtype === 'Type3') {
                    const fm = look(dict, 'FontMatrix');
                    const a = fm instanceof PDFArray ? num(fm.get(0) && (ctx.lookup(fm.get(0)) || fm.get(0)), 0.001) : 0.001;
                    this.widths.forEach((wv, c) => this.widths.set(c, wv * a * 1000));
                    this.ok = false;           // police dessinée (Type3) : retrait possible, écriture non
                }
                // Encodage : base + Differences
                const enc = look(dict, 'Encoding');
                let base = null, diffs = null;
                if (enc instanceof PDFDict) {
                    base = nameOf(look(enc, 'BaseEncoding'));
                    const d = look(enc, 'Differences');
                    if (d instanceof PDFArray) {
                        diffs = new Map();
                        let c = 0;
                        d.asArray().forEach(it => {
                            const v = ctx.lookup(it) || it;
                            if (v.asNumber) c = v.asNumber();
                            else { diffs.set(c, nameOf(v)); c++; }
                        });
                    }
                } else base = nameOf(enc);
                this.encBase = base;
                this.encDiffs = diffs;
            }
            // Attributs de style (pour la police de repli)
            this.flags = num(look(desc, 'Flags'), 0);
            this.ascent = num(look(desc, 'Ascent'), 0) || 800;
            this.descent = num(look(desc, 'Descent'), 0) || -200;
            if (this.ascent > 2000 || this.ascent < 300) this.ascent = 800;
            if (this.descent < -1000 || this.descent > 0) this.descent = -200;
            this.italicAngle = num(look(desc, 'ItalicAngle'), 0);
            this.weight = num(look(desc, 'FontWeight'), 0);
            this.embedded = !!(desc && (look(desc, 'FontFile') || look(desc, 'FontFile2') || look(desc, 'FontFile3')));
            // ToUnicode
            const tu = look(dict, 'ToUnicode');
            if (tu instanceof PDFStream) {
                try {
                    const cm = parseCMap(bytesToBin(L.decodePDFRawStream(tu).decode()));
                    this.toUni = cm.uni;
                    if (this.type0 && !this.ranges && cm.ranges.length) {
                        const lens = new Set(cm.ranges.map(r => r.len));
                        if (lens.size === 1) this.codeLen = [...lens][0];
                    }
                } catch (e) { /* ToUnicode illisible : repli sur l'encodage */ }
            }
            // Police standard non incluse sans largeurs : métriques intégrées
            this.std = STD14[this.baseFont.replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[ ,]/g, '')] || null;
            if (!this.type0 && this.widths.size === 0 && this.std && stdMetrics) this.stdMetrics = stdMetrics(this.std);
            this.fallback = fallbackFor(this);
            this.usedCodes = new Set();      // codes réellement utilisés dans le document
        }

        // Découpe une chaîne en codes
        codes(bin) {
            const out = [];
            if (this.ranges) {
                for (let i = 0; i < bin.length;) {
                    let done = false;
                    for (let len = 1; len <= 4 && i + len <= bin.length; len++) {
                        const v = binToInt(bin.substr(i, len));
                        if (this.ranges.some(r => r.len === len && v >= r.lo && v <= r.hi)) { out.push({ code: v, len }); i += len; done = true; break; }
                    }
                    if (!done) { out.push({ code: bin.charCodeAt(i), len: 1 }); i++; }
                }
                return out;
            }
            const L = this.codeLen;
            for (let i = 0; i + L <= bin.length; i += L) out.push({ code: binToInt(bin.substr(i, L)), len: L });
            return out;
        }

        // Largeur d'un code (millièmes d'em)
        width(code) {
            if (this.stdMetrics) return this.stdMetrics(this.unicode(code) || ' ');
            let key = code;
            if (this.cidMap && this.cidMap.has(code)) key = this.cidMap.get(code);
            const w = this.widths.get(key);
            return w !== undefined ? w : this.defaultWidth;
        }

        unicode(code) {
            const u = this.toUni.get(code);
            if (u !== undefined) return u;
            if (this.type0) return '';
            if (this.encDiffs && this.encDiffs.has(code)) return glyphToUni(this.encDiffs.get(code));
            const b = this.encBase;
            if (b === 'WinAnsiEncoding' || (!b && this.subtype === 'TrueType')) return winAnsi(code);
            if (b === 'MacRomanEncoding') return code < 128 ? winAnsi(code) : '';
            return standardEnc(code);
        }

        // Code pour écrire un caractère avec CETTE police : seulement parmi les
        // codes déjà utilisés (glyphe garanti présent dans le sous-ensemble)
        codeFor(ch) {
            if (!this.ok) return null;
            if (!this._inverse) {
                this._inverse = new Map();
                this.usedCodes.forEach(c => {
                    const u = this.unicode(c);
                    if (u && !this._inverse.has(u)) this._inverse.set(u, c);
                });
            }
            const c = this._inverse.get(ch);
            return c === undefined ? null : c;
        }

        encode(code) {
            const len = this.ranges ? (this.ranges.find(r => code >= r.lo && code <= r.hi) || { len: this.codeLen }).len : this.codeLen;
            let bin = '';
            for (let k = len - 1; k >= 0; k--) bin += String.fromCharCode((code >> (8 * k)) & 255);
            return bin;
        }
    }

    // ---------- Interprétation du contenu d'une page ----------
    function cloneColor(c) { return { op: c.op, args: c.args.slice(), space: c.space || null }; }

    function interpret(ops, fonts) {
        const glyphs = [];
        const opState = new Array(ops.length);
        const st = {
            ctm: ID.slice(), fill: { op: 'g', args: ['0'] }, fillSpace: null, stroke: { op: 'G', args: ['0'] }, lw: 1,
            Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, Tfs: 0, Tr: 0, Ts: 0
        };
        const stack = [];
        let Tm = ID.slice(), Tlm = ID.slice(), inBT = false, btIndex = -1;
        const num = (t) => (t && t.t === 'num') ? t.v : 0;
        const show = (oi, bin, argPath, out) => {
            const f = fonts[st.font];
            if (!f) return;
            const codes = f.codes(bin);
            let off = 0;
            codes.forEach((cd, ci) => {
                const w0 = f.width(cd.code) / 1000;
                const isSpace = cd.len === 1 && cd.code === 32;
                const trm = mul(mul([st.Tfs * st.Th, 0, 0, st.Tfs, 0, st.Ts], Tm), st.ctm);
                const tmBefore = Tm;
                const tx = (w0 * st.Tfs + st.Tc + (isSpace ? st.Tw : 0)) * st.Th;
                Tm = mul([1, 0, 0, 1, tx, 0], Tm);
                // Boîte du glyphe (espace page)
                const asc = f.ascent / 1000, dsc = f.descent / 1000;
                const pts = [apply(trm, 0, dsc), apply(trm, w0, dsc), apply(trm, w0, asc), apply(trm, 0, asc)];
                const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
                f.usedCodes.add(cd.code);
                out.push({
                    oi, argPath, ci, off, len: cd.len, code: cd.code, uni: f.unicode(cd.code), font: st.font,
                    origin: apply(trm, 0, 0), end: apply(trm, w0, 0),
                    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
                    dir: [trm[0], trm[1]], up: [trm[2], trm[3]],
                    size: Math.hypot(trm[2], trm[3]), w0, isSpace,
                    tmBefore, tmAfter: Tm, Tfs: st.Tfs, Th: st.Th, Tc: st.Tc, Tw: st.Tw, Ts: st.Ts, Tr: st.Tr,
                    ctm: st.ctm, bt: btIndex
                });
                off += cd.len;
            });
        };
        for (let oi = 0; oi < ops.length; oi++) {
            const o = ops[oi], a = o.args;
            switch (o.op) {
                case 'q': stack.push(JSON.parse(JSON.stringify(st))); break;
                case 'Q': if (stack.length) Object.assign(st, stack.pop()); break;
                case 'cm': if (a.length >= 6) st.ctm = mul(a.slice(0, 6).map(num), st.ctm); break;
                case 'w': st.lw = num(a[0]); break;
                case 'g': case 'rg': case 'k': case 'sc': case 'scn': case 'cs':
                    if (o.op === 'cs') st.fillSpace = '/' + (a[0] && a[0].v);
                    else if (o.op === 'g' || o.op === 'rg' || o.op === 'k') st.fillSpace = null;
                    st.fill = { op: o.op, args: a.map(t => t.t === 'num' ? fmt(t.v) : t.t === 'name' ? '/' + t.v : ''), space: st.fillSpace };
                    break;
                case 'G': case 'RG': case 'K': case 'SC': case 'SCN': case 'CS':
                    st.stroke = { op: o.op, args: a.map(t => t.t === 'num' ? fmt(t.v) : t.t === 'name' ? '/' + t.v : '') };
                    break;
                case 'BT': inBT = true; btIndex = oi; Tm = ID.slice(); Tlm = ID.slice(); break;
                case 'ET': inBT = false; break;
                case 'Tc': st.Tc = num(a[0]); break;
                case 'Tw': st.Tw = num(a[0]); break;
                case 'Tz': st.Th = num(a[0]) / 100; break;
                case 'TL': st.TL = num(a[0]); break;
                case 'Tf': st.font = a[0] && a[0].v; st.Tfs = num(a[1]); break;
                case 'Tr': st.Tr = num(a[0]); break;
                case 'Ts': st.Ts = num(a[0]); break;
                case 'Td': Tlm = mul([1, 0, 0, 1, num(a[0]), num(a[1])], Tlm); Tm = Tlm; break;
                case 'TD': st.TL = -num(a[1]); Tlm = mul([1, 0, 0, 1, num(a[0]), num(a[1])], Tlm); Tm = Tlm; break;
                case 'Tm': if (a.length >= 6) { Tlm = a.slice(0, 6).map(num); Tm = Tlm; } break;
                case 'T*': Tlm = mul([1, 0, 0, 1, 0, -st.TL], Tlm); Tm = Tlm; break;
                case 'Tj': if (a[0] && a[0].t === 'str') show(oi, a[0].v, -1, glyphs); break;
                case "'":
                    Tlm = mul([1, 0, 0, 1, 0, -st.TL], Tlm); Tm = Tlm;
                    if (a[0] && a[0].t === 'str') show(oi, a[0].v, -1, glyphs);
                    break;
                case '"':
                    st.Tw = num(a[0]); st.Tc = num(a[1]);
                    Tlm = mul([1, 0, 0, 1, 0, -st.TL], Tlm); Tm = Tlm;
                    if (a[2] && a[2].t === 'str') show(oi, a[2].v, -1, glyphs);
                    break;
                case 'TJ':
                    if (a[0] && a[0].t === 'arr') {
                        a[0].items.forEach((it, k) => {
                            if (it.t === 'str') show(oi, it.v, k, glyphs);
                            else if (it.t === 'num') Tm = mul([1, 0, 0, 1, -it.v / 1000 * st.Tfs * st.Th, 0], Tm);
                        });
                    }
                    break;
                default: break;
            }
            if (o.op === 'Tj' || o.op === 'TJ' || o.op === "'" || o.op === '"') {
                opState[oi] = {
                    Tm, Tlm, font: st.font, Tfs: st.Tfs, Th: st.Th, Tc: st.Tc, Tw: st.Tw, Ts: st.Ts, Tr: st.Tr, TL: st.TL,
                    fill: cloneColor(st.fill), stroke: cloneColor(st.stroke), lw: st.lw, ctm: st.ctm, inBT
                };
            }
        }
        return { glyphs, opState };
    }

    // ---------- Regroupement en lignes ----------
    function buildLines(glyphs) {
        const groups = new Map();
        const visible = glyphs.filter(g => g.Tr !== 3 && g.Tr !== 7 && g.size > 0.5);
        for (const g of visible) {
            const len = Math.hypot(g.dir[0], g.dir[1]) || 1;
            const ux = g.dir[0] / len, uy = g.dir[1] / len;
            const ang = Math.round(Math.atan2(uy, ux) * 180 / Math.PI / 2) * 2;      // direction à 2° près
            const perp = -uy * g.origin[0] + ux * g.origin[1];                         // position de la ligne de base
            g._u = [ux, uy];
            g._along = ux * g.origin[0] + uy * g.origin[1];
            g._perp = perp;
            const tol = Math.max(1, g.size * 0.35);
            let key = null;
            for (const [k, arr] of groups) {
                if (k.ang === ang && Math.abs(k.perp - perp) < tol) { key = k; break; }
            }
            if (!key) { key = { ang, perp }; groups.set(key, []); }
            groups.get(key).push(g);
        }
        const lines = [];
        for (const [k, arr] of groups) {
            arr.sort((p, q) => p._along - q._along);
            let cur = null;
            for (const g of arr) {
                const prevEnd = cur ? cur.lastEnd : null;
                const gap = cur ? g._along - prevEnd : 0;
                if (!cur || gap > Math.max(g.size, cur.size) * 2.2 || gap < -Math.max(g.size, cur.size) * 0.6) {
                    cur = { glyphs: [], size: g.size, lastEnd: g._along };
                    lines.push(cur);
                }
                cur.glyphs.push(g);
                cur.size = Math.max(cur.size, g.size);
                cur.lastEnd = Math.max(cur.lastEnd, g._u[0] * g.end[0] + g._u[1] * g.end[1]);
            }
        }
        // Texte de chaque ligne + correspondance texte -> glyphe
        lines.forEach((L, idx) => {
            let text = '';
            const map = [];
            let prev = null;
            L.glyphs.forEach((g, gi) => {
                if (prev) {
                    const prevEnd = prev._u[0] * prev.end[0] + prev._u[1] * prev.end[1];
                    const gap = g._along - prevEnd;
                    if (gap > L.size * 0.18 && !prev.isSpace && !g.isSpace && !/\s$/.test(text) && !/^\s/.test(g.uni || '')) { text += ' '; map.push(-1); }
                }
                const u = g.uni || '\uFFFD';
                g._ti = text.length;
                for (let k = 0; k < u.length; k++) map.push(gi);
                text += u;
                prev = g;
            });
            L.text = text;
            L.map = map;
            const xs = [], ys = [];
            L.glyphs.forEach(g => { xs.push(g.box[0], g.box[2]); ys.push(g.box[1], g.box[3]); });
            L.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            L.id = idx;
            L.unknown = L.glyphs.some(g => !g.uni);
        });
        lines.sort((a, b) => (b.box[3] - a.box[3]) || (a.box[0] - b.box[0]));
        lines.forEach((L, i) => { L.id = i; });
        return lines;
    }

    // ---------- Session d'édition sur un document pdf-lib ----------
    class Session {
        constructor(pdfDoc) {
            this.doc = pdfDoc;
            this.pages = [];
            this.fontCache = new Map();
            this.fallbackFonts = new Map();
        }

        static async create(pdfDoc) {
            const L = lib();
            const s = new Session(pdfDoc);
            // Métriques des 14 polices standard (polices non incluses sans largeurs)
            const scratch = await L.PDFDocument.create();
            const stdCache = {};
            s._stdMetrics = (name) => {
                if (!stdCache[name]) {
                    const key = Object.keys(L.StandardFonts).find(k => L.StandardFonts[k] === name);
                    const pf = key ? scratch.embedStandardFont(L.StandardFonts[key]) : null;
                    stdCache[name] = (ch) => { try { return pf ? pf.widthOfTextAtSize(ch, 1000) : 500; } catch (e) { return 500; } };
                }
                return stdCache[name];
            };
            // Analyse de toutes les pages : codes utilisés par chaque police
            const n = pdfDoc.getPageCount();
            for (let i = 0; i < n; i++) s.analyze(i);
            return s;
        }

        pageFonts(page) {
            const L = lib();
            const { PDFName, PDFDict } = L;
            const res = page.node.Resources();
            const fonts = {};
            const fd = res ? res.lookup(PDFName.of('Font')) : null;
            if (fd instanceof PDFDict) {
                for (const [k, v] of fd.entries()) {
                    const key = k.asString().replace(/^\//, '');
                    const id = v.toString();
                    let info = this.fontCache.get(id);
                    if (!info) {
                        try { info = new FontInfo(key, this.doc.context.lookup(v), this.doc.context, this._stdMetrics); } catch (e) { info = null; }
                        if (info) this.fontCache.set(id, info);
                    }
                    if (info) fonts[key] = info;
                }
            }
            return fonts;
        }

        contentBin(page) {
            const L = lib();
            const { PDFArray, PDFName } = L;
            const ctx = this.doc.context;
            let c = page.node.get(PDFName.of('Contents'));
            if (!c) return '';
            c = ctx.lookup(c);
            const list = c instanceof PDFArray ? c.asArray().map(r => ctx.lookup(r)) : [c];
            return list.map(st => {
                try { return bytesToBin(L.decodePDFRawStream(st).decode()); } catch (e) { return ''; }
            }).join('\n');
        }

        analyze(i) {
            const page = this.doc.getPage(i);
            const fonts = this.pageFonts(page);
            const bin = this.contentBin(page);
            const ops = tokenize(bin);
            const { glyphs, opState } = interpret(ops, fonts);
            const lines = buildLines(glyphs);
            const model = { ops, bin, glyphs, opState, lines, fonts };
            this.pages[i] = model;
            return model;
        }

        // Lignes de texte modifiables d'une page (espace PDF de la page)
        lines(i) {
            const m = this.pages[i] || this.analyze(i);
            return m.lines.map(L => ({
                id: L.id, text: L.text, box: L.box.slice(), size: L.size,
                editable: !L.unknown && L.glyphs.every(g => {
                    const f = m.fonts[g.font];
                    return f && f.subtype !== 'Type3' && (f.ok || !f.type0) && m.opState[g.oi] && m.opState[g.oi].inBT;
                }),
                font: m.fonts[L.glyphs[0].font] ? m.fonts[L.glyphs[0].font].baseFont : '',
                fallback: m.fonts[L.glyphs[0].font] ? m.fonts[L.glyphs[0].font].fallback : 'Helvetica',
                angle: Math.atan2(L.glyphs[0]._u[1], L.glyphs[0]._u[0]) * 180 / Math.PI,
                color: L.glyphs[0] && m.opState[L.glyphs[0].oi] ? m.opState[L.glyphs[0].oi].fill : null,
                origin: L.glyphs[0].origin.slice(),
                bold: m.fonts[L.glyphs[0].font] ? /Bold/.test(m.fonts[L.glyphs[0].font].fallback) : false,
                italic: m.fonts[L.glyphs[0].font] ? /Italic|Oblique/.test(m.fonts[L.glyphs[0].font].fallback) : false
            }));
        }

        // Police standard de repli, ajoutée aux ressources de la page
        fallbackKey(page, name) {
            const L = lib();
            let pf = this.fallbackFonts.get(name);
            if (!pf) {
                const key = Object.keys(L.StandardFonts).find(k => L.StandardFonts[k] === name) || 'Helvetica';
                pf = this.doc.embedStandardFont(L.StandardFonts[key]);
                // Dictionnaire écrit tout de suite (sinon seulement à save()) :
                // la réanalyse de la page connaît ainsi ses largeurs
                try { pf.embedder.embedIntoContext(this.doc.context, pf.ref); } catch (e) { /* écrit à save() */ }
                this.fallbackFonts.set(name, pf);
            }
            if (!page._fxKeys) page._fxKeys = {};
            if (!page._fxKeys[name]) page._fxKeys[name] = page.node.newFontDictionary('FxEd', pf.ref).asString().replace(/^\//, '');
            return { key: page._fxKeys[name], pf };
        }

        // Remplace le texte d'une ligne. opts : { dx, dy } déplacement (points
        // page), sizeScale, color [r,g,b] (0..1). Le début inchangé de la ligne
        // reste intact ; tout ce qui suit le premier caractère modifié est
        // retiré puis réécrit, comme dans un traitement de texte.
        editLine(i, lineId, newText, opts) {
            opts = opts || {};
            const m = this.pages[i] || this.analyze(i);
            const L = m.lines.find(x => x.id === lineId);
            if (!L) throw new Error('Ligne introuvable');
            const moved = Math.abs(opts.dx || 0) > 0.01 || Math.abs(opts.dy || 0) > 0.01 ||
                Math.abs((opts.sizeScale || 1) - 1) > 0.001 || !!opts.color;
            const old = L.text;
            if (!moved && newText === old) return false;
            // Préfixe commun conservé (sauf déplacement / changement de style)
            let p = 0;
            if (!moved) while (p < newText.length && p < old.length && newText[p] === old[p]) p++;
            // Dernier glyphe réel conservé
            let lastKept = -1;
            for (let t = 0; t < p; t++) if (L.map[t] >= 0) lastKept = Math.max(lastKept, L.map[t]);
            const keepTextEnd = lastKept >= 0 ? L.glyphs[lastKept]._ti + (L.glyphs[lastKept].uni || ' ').length : 0;
            const drawText = newText.slice(keepTextEnd);
            const hide = L.glyphs.slice(lastKept + 1);
            // Point de départ : fin du dernier glyphe conservé, sinon début de ligne
            const ref = lastKept >= 0 ? L.glyphs[lastKept] : L.glyphs[0];
            let Tm = lastKept >= 0 ? ref.tmAfter : ref.tmBefore;
            const ctm = ref.ctm;
            if (opts.dx || opts.dy) {
                // Déplacement en espace page -> espace texte
                const ic = inv(ctm);
                if (ic) Tm = mul(mul(mul(Tm, ctm), [1, 0, 0, 1, opts.dx || 0, opts.dy || 0]), ic);
            }
            // Opération après laquelle on insère : celle du premier glyphe retiré
            // (même état graphique : couleur, découpe, transformation)
            const anchor = hide.length ? hide[0] : L.glyphs[L.glyphs.length - 1];
            const insertAt = anchor.oi;
            const st = m.opState[insertAt];
            if (!st || !st.inBT || !(st.Tfs * st.Th)) throw new Error('Texte non modifiable ici');
            const page = this.doc.getPage(i);
            const f0 = m.fonts[ref.font];
            const size = ref.Tfs * (opts.sizeScale || 1);

            // 1) Retrait des glyphes : remplacés par un déplacement équivalent
            const hideByOp = new Map();
            hide.forEach(g => {
                if (!hideByOp.has(g.oi)) hideByOp.set(g.oi, new Set());
                hideByOp.get(g.oi).add(g);
            });
            const newOps = new Map();     // oi -> texte de remplacement
            for (const [oi, set] of hideByOp) newOps.set(oi, this._rewriteShow(m, oi, set));

            // Début de ligne (lignes supplémentaires si le texte en contient)
            const first = L.glyphs[0];
            let lineStart = toSpace(first.tmBefore, first.ctm, ctm);
            if (opts.dx || opts.dy) lineStart = Tm;
            // 2) Nouveau texte (police d'origine, repli si un caractère manque)
            let code = '';
            if (drawText.length) {
                code += this._drawRuns(page, m, f0, ref, drawText, Tm, lineStart, size, opts, L);
            }
            if (opts.dx || opts.dy) {
                // Déplacée : redessinée au premier plan, en fin de flux, pour ne
                // pas passer sous un fond ou une image de la page
                const c = ctm;
                let top = `q ${c.map(fmt).join(' ')} cm\n`;
                if (!opts.color && st.fill) {
                    if (st.fill.space && (st.fill.op === 'sc' || st.fill.op === 'scn')) top += `${st.fill.space} cs\n`;
                    top += `${st.fill.args.join(' ')} ${st.fill.op}\n`;
                }
                top += `BT\n${code}ET\nQ`;
                this._commit(i, page, m, newOps, top);
                return true;
            }
            // 3) Restauration de l'état texte attendu par la suite du flux
            code += this._restore(st, !!opts.color);
            newOps.set(insertAt, (newOps.get(insertAt) || this._raw(m, insertAt)) + '\n' + code);
            this._commit(i, page, m, newOps);
            return true;
        }

        // Le flux se termine-t-il dans l'état graphique initial ? (pile q/Q
        // vide, aucune transformation, découpe ou état étendu laissé actif)
        _cleanEnd(m) {
            let depth = 0, dirty = false;
            for (const o of m.ops) {
                if (o.op === 'q') depth++;
                else if (o.op === 'Q') depth = Math.max(0, depth - 1);
                else if (depth === 0 && (o.op === 'cm' || o.op === 'W' || o.op === 'W*' || o.op === 'gs')) dirty = true;
            }
            return depth === 0 && !dirty;
        }

        // Retire les glyphes d'une zone (gomme à texte) ; renvoie leur nombre
        eraseRect(i, rect) {
            const m = this.pages[i] || this.analyze(i);
            const [x0, y0, x1, y1] = rect;
            const hide = m.glyphs.filter(g => {
                const cx = (g.box[0] + g.box[2]) / 2, cy = (g.box[1] + g.box[3]) / 2;
                return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 && g.Tr !== 3;
            });
            if (!hide.length) return 0;
            const byOp = new Map();
            hide.forEach(g => { if (!byOp.has(g.oi)) byOp.set(g.oi, new Set()); byOp.get(g.oi).add(g); });
            const newOps = new Map();
            for (const [oi, set] of byOp) newOps.set(oi, this._rewriteShow(m, oi, set));
            this._commit(i, this.doc.getPage(i), m, newOps);
            return hide.length;
        }

        // Supprime une ligne entière
        deleteLine(i, lineId) {
            const m = this.pages[i] || this.analyze(i);
            const L = m.lines.find(x => x.id === lineId);
            if (!L) return false;
            const byOp = new Map();
            L.glyphs.forEach(g => { if (!byOp.has(g.oi)) byOp.set(g.oi, new Set()); byOp.get(g.oi).add(g); });
            const newOps = new Map();
            for (const [oi, set] of byOp) newOps.set(oi, this._rewriteShow(m, oi, set));
            this._commit(i, this.doc.getPage(i), m, newOps);
            return true;
        }

        _raw(m, oi) { const o = m.ops[oi]; return m.bin.slice(o.start, o.end); }

        // Réécrit une opération d'affichage en retirant certains glyphes : chaque
        // glyphe retiré devient un déplacement TJ de même chasse
        _rewriteShow(m, oi, hidden) {
            const o = m.ops[oi];
            const gl = m.glyphs.filter(g => g.oi === oi);
            const parts = [];
            const pushNum = (n) => {
                if (parts.length && typeof parts[parts.length - 1] === 'number') parts[parts.length - 1] += n;
                else parts.push(n);
            };
            const pushStr = (bin) => {
                if (parts.length && typeof parts[parts.length - 1] === 'string') parts[parts.length - 1] += bin;
                else parts.push(bin);
            };
            const emitString = (bin, argPath) => {
                const mine = gl.filter(g => g.argPath === argPath);
                let pos = 0;
                for (const g of mine) {
                    if (g.off > pos) pushStr(bin.slice(pos, g.off));
                    const piece = bin.substr(g.off, g.len);
                    if (hidden.has(g)) {
                        const n = -(g.w0 * 1000 + (g.Tc + (g.isSpace ? g.Tw : 0)) * 1000 / (g.Tfs || 1));
                        pushNum(n);
                    } else pushStr(piece);
                    pos = g.off + g.len;
                }
                if (pos < bin.length) pushStr(bin.slice(pos));
            };
            let prefix = '';
            if (o.op === 'TJ') {
                o.args[0].items.forEach((it, k) => {
                    if (it.t === 'str') emitString(it.v, k);
                    else if (it.t === 'num') pushNum(it.v);
                });
            } else {
                const strTok = o.op === '"' ? o.args[2] : o.args[0];
                if (o.op === "'") prefix = 'T*\n';
                if (o.op === '"') prefix = `${fmt(o.args[0].v)} Tw ${fmt(o.args[1].v)} Tc T*\n`;
                emitString(strTok.v, -1);
            }
            const body = parts.map(p => typeof p === 'number' ? fmt(p) : '<' + hexOf(p) + '>').join(' ');
            return `${prefix}[${body}] TJ`;
        }

        // Texte par séquences : police d'origine pour chaque caractère qu'elle
        // contient, sinon police standard la plus proche, à chasse équivalente
        _drawRuns(page, m, f0, ref, text, Tm, lineStart, size, opts, L) {
            const lines = text.split('\n');
            let out = '';
            const Th = ref.Th, Tc = ref.Tc, Tw = ref.Tw, Ts = ref.Ts;
            const origOk = !!(f0 && f0.ok && f0.subtype !== 'Type3');
            // Largeur d'une espace : glyphe espace de la police, sinon écart
            // médian entre mots de la ligne, sinon 0,26 em
            const spCode = origOk ? f0.codeFor(' ') : null;
            let spaceW = spCode !== null ? f0.width(spCode) / 1000 : null;
            if (spaceW === null || spaceW <= 0) {
                const gaps = [];
                for (let k = 1; k < L.glyphs.length; k++) {
                    const a = L.glyphs[k - 1], b = L.glyphs[k];
                    const gap = (b._along - (a._u[0] * a.end[0] + a._u[1] * a.end[1])) / (ref.size || 1);
                    if (gap > 0.15 && gap < 0.8) gaps.push(gap);
                }
                gaps.sort((x, y) => x - y);
                spaceW = gaps.length ? gaps[gaps.length >> 1] : 0.26;
            }
            // Repli : chasse ajustée sur la police d'origine
            const fbName = f0 ? f0.fallback : 'Helvetica';
            let fb = null, fbScale = 100;
            const getFb = () => {
                if (fb) return fb;
                fb = this.fallbackKey(page, fbName);
                let wo = 0, wf = 0;
                L.glyphs.forEach(g => {
                    if (!g.uni || g.isSpace || g.uni.length !== 1) return;
                    try { const w = fb.pf.widthOfTextAtSize(g.uni, 1000); if (w > 0) { wo += g.w0 * 1000; wf += w; } } catch (e) { /* hors WinAnsi */ }
                });
                if (wo > 0 && wf > 0) fbScale = Math.max(80, Math.min(120, 100 * wo / wf));
                return fb;
            };
            if (opts.color) out += `${fmt(opts.color[0])} ${fmt(opts.color[1])} ${fmt(opts.color[2])} rg\n`;
            out += `${fmt(Tc)} Tc ${fmt(Tw)} Tw ${fmt(Ts)} Ts 0 Tr\n`;
            const lead = size * 1.2;
            lines.forEach((ln, li) => {
                const lineTm = li === 0 ? Tm : mul([1, 0, 0, 1, 0, -lead * li], lineStart);
                out += `${lineTm.map(fmt).join(' ')} Tm\n`;
                let curFont = null, buf = [];
                const flush = () => { if (buf.length) out += `[${buf.join(' ')}] TJ\n`; buf = []; };
                const useOrig = () => { if (curFont !== 'orig') { flush(); out += `/${ref.font} ${fmt(size)} Tf ${fmt(Th * 100)} Tz\n`; curFont = 'orig'; } };
                const useFb = () => { const F = getFb(); if (curFont !== 'fb') { flush(); out += `/${F.key} ${fmt(size)} Tf ${fmt(Th * fbScale)} Tz\n`; curFont = 'fb'; } return F; };
                for (const ch of Array.from(ln)) {
                    if (ch === ' ' || ch === '\u00A0' || ch === '\t') {
                        if (!curFont) { if (origOk) useOrig(); else useFb(); }
                        if (spCode !== null && curFont === 'orig') { buf.push('<' + hexOf(f0.encode(spCode)) + '>'); continue; }
                        // Espace par déplacement (police sans glyphe espace)
                        const n = -(spaceW * 1000 + (Tc + Tw) * 1000 / (size || 1)) * (ch === '\t' ? 4 : 1);
                        buf.push(fmt(curFont === 'fb' ? n * 100 / fbScale : n));
                        continue;
                    }
                    const c = origOk ? f0.codeFor(ch) : null;
                    if (c !== null) {
                        useOrig();
                        buf.push('<' + hexOf(f0.encode(c)) + '>');
                    } else {
                        let enc = null;
                        const F = getFb();
                        try { enc = F.pf.encodeText(ch).toString(); } catch (e) { enc = null; }
                        if (!enc) continue;   // caractère absent aussi de la police de repli
                        useFb();
                        buf.push(enc);
                    }
                }
                flush();
            });
            return out;
        }

        // Rétablit l'état texte (police, espacements, matrices) tel qu'il était
        // après l'opération d'origine : la suite du flux est inchangée
        _restore(st, color) {
            let out = '';
            if (color && st.fill) {
                if (st.fill.space && (st.fill.op === 'sc' || st.fill.op === 'scn')) out += `${st.fill.space} cs\n`;
                out += `${st.fill.args.join(' ')} ${st.fill.op}\n`;
            }
            if (st.font) out += `/${st.font} ${fmt(st.Tfs)} Tf\n`;
            out += `${fmt(st.Tc)} Tc ${fmt(st.Tw)} Tw ${fmt(st.Th * 100)} Tz ${fmt(st.Ts)} Ts ${fmt(st.Tr)} Tr ${fmt(st.TL)} TL\n`;
            out += `${st.Tlm.map(fmt).join(' ')} Tm\n`;
            // Avance déjà faite sur la ligne (Tm = translation x de Tlm)
            const il = inv(st.Tlm);
            if (il) {
                const d = mul(st.Tm, il);
                const dx = d[4];
                if (Math.abs(dx) > 1e-6 && st.Tfs * st.Th) out += `[${fmt(-dx * 1000 / (st.Tfs * st.Th))}] TJ\n`;
            }
            return out;
        }

        // Écrit le nouveau flux de la page puis réanalyse
        _commit(i, page, m, newOps, append) {
            const L = lib();
            const parts = [];
            for (let oi = 0; oi < m.ops.length; oi++) {
                parts.push(newOps.has(oi) ? newOps.get(oi) : this._raw(m, oi));
            }
            let bin = parts.join('\n');
            if (append) {
                // Contenu ajouté au premier plan : flux d'origine isolé dans
                // q … Q seulement s'il laisse un état graphique modifié
                bin = this._cleanEnd(m) ? bin + '\n' + append + '\n' : 'q\n' + bin + '\nQ\n' + append + '\n';
            }
            const ctx = this.doc.context;
            const oldC = page.node.get(L.PDFName.of('Contents'));
            const stream = ctx.flateStream(binToBytes(bin));
            page.node.set(L.PDFName.of('Contents'), ctx.register(stream));
            // Anciens flux devenus inutiles (sauf partagés avec une autre page)
            try {
                const refs = [];
                if (oldC instanceof L.PDFRef) {
                    const o = ctx.lookup(oldC);
                    refs.push(oldC);
                    if (o instanceof L.PDFArray) o.asArray().forEach(r => { if (r instanceof L.PDFRef) refs.push(r); });
                } else if (oldC instanceof L.PDFArray) oldC.asArray().forEach(r => { if (r instanceof L.PDFRef) refs.push(r); });
                const shared = new Set();
                this.doc.getPages().forEach(pg => {
                    if (pg === page) return;
                    const c = pg.node.get(L.PDFName.of('Contents'));
                    if (c instanceof L.PDFRef) shared.add(c.toString());
                    const co = c ? ctx.lookup(c) : null;
                    if (co instanceof L.PDFArray) co.asArray().forEach(r => shared.add(r.toString()));
                });
                refs.forEach(r => { if (!shared.has(r.toString())) ctx.delete(r); });
            } catch (e) { /* nettoyage facultatif */ }
            this.analyze(i);
        }
    }

    root.PdfEdit = {
        Session, tokenize, parseCMap, buildLines, interpret,
        create: (pdfDoc) => Session.create(pdfDoc),
        _util: { mul, inv, apply, bytesToBin, binToBytes, hexOf, glyphToUni }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.PdfEdit;
})(typeof window !== 'undefined' ? window : globalThis);
