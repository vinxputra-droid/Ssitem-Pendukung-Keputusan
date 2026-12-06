import {
  DEFAULT_CRITERIA,
  DEFAULT_ALTERNATIVES,
  DEFAULT_AHP_MATRIX,
  SAATY_SCALE_DESCRIPTIONS,
} from './data.js';
import {
  calculateSAW,
  calculateAHP,
  generateComparison,
  sanitizePairwiseMatrix,
  updatePairwiseCell,
  updateAlternativePairwiseCell,
} from './engines.js';
import {
  initAccess,
  isEditorMode,
  switchRoleWithPin,
  switchToViewer,
  changePin,
  getViewerShareUrl,
  getEditorShareUrl,
} from './access.js';
import { iconSvg, hydrateStaticIcons } from './icons.js';
import { fireConfetti } from './confetti.js';

const STORAGE_KEYS = {
  CRITERIA: 'spk_ulos_criteria_v2',
  ALTERNATIVES: 'spk_ulos_alternatives_v2',
  AHP_MATRIX: 'spk_ulos_ahp_matrix_v2',
  ALT_MATRICES: 'spk_ulos_alt_matrices_v2',
  DARK_MODE: 'spk_dark_mode',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore corrupted storage
  }
  return structuredClone(fallback);
}

function loadDarkMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.DARK_MODE);
    if (saved !== null) return saved === 'true';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

const state = {
  activeTab: 'komparasi',
  isDarkMode: loadDarkMode(),
  criteria: loadJson(STORAGE_KEYS.CRITERIA, DEFAULT_CRITERIA),
  alternatives: loadJson(STORAGE_KEYS.ALTERNATIVES, DEFAULT_ALTERNATIVES),
  ahpMatrix: (() => {
    const raw = loadJson(STORAGE_KEYS.AHP_MATRIX, DEFAULT_AHP_MATRIX);
    return sanitizePairwiseMatrix(Array.isArray(raw) ? raw : DEFAULT_AHP_MATRIX, DEFAULT_CRITERIA.length);
  })(),
  altPairwiseMatrices: loadJson(STORAGE_KEYS.ALT_MATRICES, {}),
  expandedSawAltId: null,
  selectedAhpAltCritId: null,
  activeModal: null, // 'addCrit' | 'addAlt' | 'share' | 'export' | null
  shareShowChangePin: false,
  sharePinError: '',
  shareChangePinMsg: null,
  shareCopiedType: null,
  komparasiCopied: false,
  lockedCritIds: [],
  lastEditedCritId: null,
};

const STORE_ORDER_MIGRATION_KEY = 'spk_ulos_store_order_v3';
const TARGET_STORE_ORDER = [
  'toko bintang',
  'toko sianturi',
  'tona ulos',
  'siboro ulos',
  'ud. upa simarmata',
  'sinaga ulos',
];

function migrateStoreOrderIfNeeded() {
  try {
    if (localStorage.getItem(STORE_ORDER_MIGRATION_KEY) === 'true') return;
    if (Array.isArray(state.alternatives) && state.alternatives.length > 0) {
      const indexed = state.alternatives.map((alt, oldIdx) => ({ alt, oldIdx }));
      indexed.sort((a, b) => {
        const nameA = String(a.alt.name || '').trim().toLowerCase();
        const nameB = String(b.alt.name || '').trim().toLowerCase();
        const posA = TARGET_STORE_ORDER.indexOf(nameA);
        const posB = TARGET_STORE_ORDER.indexOf(nameB);
        if (posA !== -1 && posB !== -1) return posA - posB;
        if (posA !== -1) return -1;
        if (posB !== -1) return 1;
        return a.oldIdx - b.oldIdx;
      });

      const perm = indexed.map((entry) => entry.oldIdx);
      const changed = perm.some((oldIdx, newIdx) => oldIdx !== newIdx);

      if (changed) {
        state.alternatives = indexed.map((entry, idx) => ({
          ...entry.alt,
          code: `A${idx + 1}`,
        }));

        if (state.altPairwiseMatrices && typeof state.altPairwiseMatrices === 'object') {
          const nextAltMats = {};
          const m = state.alternatives.length;
          Object.keys(state.altPairwiseMatrices).forEach((critId) => {
            const oldMat = state.altPairwiseMatrices[critId];
            if (Array.isArray(oldMat) && oldMat.length === m) {
              nextAltMats[critId] = perm.map((r) => perm.map((c) => oldMat[r]?.[c] ?? 1));
            }
          });
          state.altPairwiseMatrices = nextAltMats;
        }
        persistAllData();
      }
    }
    localStorage.setItem(STORE_ORDER_MIGRATION_KEY, 'true');
  } catch {
    // ignore migration errors
  }
}

function persistAllData() {
  localStorage.setItem(STORAGE_KEYS.CRITERIA, JSON.stringify(state.criteria));
  localStorage.setItem(STORAGE_KEYS.ALTERNATIVES, JSON.stringify(state.alternatives));
  localStorage.setItem(STORAGE_KEYS.AHP_MATRIX, JSON.stringify(state.ahpMatrix));
  localStorage.setItem(STORAGE_KEYS.ALT_MATRICES, JSON.stringify(state.altPairwiseMatrices));
}

function syncAhpMatrixDimensions() {
  const n = state.criteria.length;
  if (state.ahpMatrix.length !== n) {
    state.ahpMatrix = sanitizePairwiseMatrix(state.ahpMatrix, n);
  }
}

function getComputed() {
  syncAhpMatrixDimensions();
  const sawResult = calculateSAW(state.alternatives, state.criteria);
  const ahpResult = calculateAHP(
    state.ahpMatrix,
    state.criteria,
    state.alternatives,
    state.altPairwiseMatrices
  );
  const comparison = generateComparison(state.alternatives, sawResult, ahpResult, state.criteria);
  return { sawResult, ahpResult, comparison };
}

function applyDarkMode() {
  if (state.isDarkMode) {
    document.documentElement.classList.add('dark');
    localStorage.setItem(STORAGE_KEYS.DARK_MODE, 'true');
  } else {
    document.documentElement.classList.remove('dark');
    localStorage.setItem(STORAGE_KEYS.DARK_MODE, 'false');
  }
}

function getTabTitle(tab) {
  switch (tab) {
    case 'data':
      return 'Simple Additive Weighting';
    case 'saw':
      return 'Analisis Metode SAW';
    case 'ahp':
      return 'Analisis Metode AHP';
    case 'komparasi':
      return 'Komparasi SAW vs AHP';
    default:
      return 'SPK Pemilihan Toko Ulos';
  }
}

function renderSidebarAndHeader(consistency) {
  const isEditor = isEditorMode();

  const navItems = [
    { id: 'data', label: 'Simple Additive Weighting', sub: 'Kelola Toko & Bobot', icon: 'database' },
    { id: 'saw', label: 'Metode SAW', sub: 'Simple Additive Weighting', icon: 'calculator' },
    {
      id: 'ahp',
      label: 'Metode AHP',
      sub: 'Analytic Hierarchy Process',
      icon: 'git-fork',
      badge: consistency.isConsistent ? 'CR OK' : 'CR > 0.1',
      badgeClass: consistency.isConsistent ? 'nav-badge-ok' : 'nav-badge-bad',
    },
    { id: 'komparasi', label: 'Komparasi & Analisis', sub: 'Hasil & Rekomendasi Akhir', icon: 'bar-chart-3' },
  ];

  const renderNavHtml = (isMobile) =>
    navItems
      .map((item) => {
        const active = state.activeTab === item.id;
        return `
          <button type="button" class="nav-item-btn ${active ? 'active' : ''}" data-nav-tab="${item.id}" ${!isMobile ? `title="${item.label}"` : ''}>
            <div class="nav-item-inner">
              <div class="nav-icon-wrap">${iconSvg(item.icon, 20)}</div>
              <div class="nav-item-text">
                <div class="nav-item-label">${item.label}</div>
                <div class="nav-item-sub">${item.sub}</div>
              </div>
              ${item.badge ? `<span class="nav-badge font-mono ${item.badgeClass}">${item.badge}</span>` : ''}
            </div>
          </button>
        `;
      })
      .join('');

  const desktopNav = document.getElementById('desktop-nav-list');
  const mobileNav = document.getElementById('mobile-nav-list');
  if (desktopNav) desktopNav.innerHTML = renderNavHtml(false);
  if (mobileNav) mobileNav.innerHTML = renderNavHtml(true);

  // AHP Status in Sidebars
  const desktopStatus = document.getElementById('desktop-ahp-status');
  if (desktopStatus) {
    desktopStatus.innerHTML = `
      <div class="ahp-status-expanded">
        <div class="ahp-status-row">
          <span class="nav-section-label font-mono" style="padding:0;">Status AHP</span>
          <span class="${consistency.isConsistent ? 'icon-emerald' : 'icon-rose'}">
            ${iconSvg(consistency.isConsistent ? 'check-circle-2' : 'alert-circle', 14)}
          </span>
        </div>
        <div class="ahp-status-row-bottom">
          <div style="font-size:12px;font-weight:600;color:var(--text-header);">
            CR = <span class="font-mono">${consistency.cr.toFixed(4)}</span>
          </div>
          <span class="ahp-status-pill ${consistency.isConsistent ? 'nav-badge-ok' : 'nav-badge-bad'}">
            ${consistency.isConsistent ? 'Konsisten' : 'Inkonsisten'}
          </span>
        </div>
      </div>
      <div class="ahp-status-collapsed ${consistency.isConsistent ? 'nav-badge-ok' : 'nav-badge-bad'}"
           title="AHP CR: ${consistency.cr.toFixed(4)} (${consistency.isConsistent ? 'Konsisten' : 'Tidak Konsisten'})">
        ${iconSvg(consistency.isConsistent ? 'check-circle-2' : 'alert-circle', 16)}
      </div>
    `;
  }

  const mobileStatus = document.getElementById('mobile-ahp-status');
  if (mobileStatus) {
    mobileStatus.innerHTML = `
      <div class="ahp-status-row" style="margin-bottom:0;">
        <span class="nav-section-label font-mono" style="padding:0;">Status AHP CR</span>
        <span class="${consistency.isConsistent ? 'icon-emerald' : 'icon-rose'}">
          ${iconSvg(consistency.isConsistent ? 'check-circle-2' : 'alert-circle', 16)}
        </span>
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text-header);">
        CR = <span class="font-mono">${consistency.cr.toFixed(4)}</span>
      </div>
      <div style="font-size:10px;color:var(--text-sidebar);">
        ${consistency.isConsistent ? 'Konsisten (CR ≤ 0.10)' : 'Tidak Konsisten (CR > 0.10)'}
      </div>
    `;
  }

  // Editor-only Reset Footers
  document.getElementById('desktop-sidebar-footer')?.classList.toggle('hidden', !isEditor);
  document.getElementById('mobile-drawer-footer')?.classList.toggle('hidden', !isEditor);

  // Header Title
  const headerTitle = document.getElementById('header-title');
  if (headerTitle) headerTitle.textContent = getTabTitle(state.activeTab);

  // Header CR Badge (no border, no background)
  const crBadge = document.getElementById('header-cr-badge');
  if (crBadge) {
    crBadge.className = `header-cr ${consistency.isConsistent ? 'ok' : 'bad'}`;
    crBadge.title = consistency.statusMessage;
    crBadge.innerHTML = `
      ${iconSvg(consistency.isConsistent ? 'check-circle-2' : 'alert-triangle', 14)}
      <span class="font-mono">CR: ${consistency.cr.toFixed(4)}</span>
    `;
  }

  // Header Role Icon Button (icon only)
  const roleBtn = document.getElementById('btn-role-status');
  if (roleBtn) {
    roleBtn.title = isEditor
      ? 'Akses Editor Aktif. Klik untuk Pengaturan Hak Akses'
      : 'Akses Viewer (Hanya Lihat). Klik untuk Pengaturan Hak Akses';
    roleBtn.setAttribute('aria-label', isEditor ? 'Mode Editor' : 'Mode Viewer');
    roleBtn.innerHTML = isEditor
      ? iconSvg('edit-3', 16, 'icon-emerald')
      : iconSvg('lock', 16, 'icon-amber');
  }

  // Header Dark Mode Button
  const darkBtn = document.getElementById('btn-toggle-dark');
  if (darkBtn) {
    darkBtn.title = state.isDarkMode
      ? 'Beralih ke Mode Terang (Light Mode)'
      : 'Beralih ke Mode Gelap (Dark Mode)';
    darkBtn.innerHTML = state.isDarkMode
      ? iconSvg('sun', 16, 'icon-sun')
      : iconSvg('moon', 16);
  }
}

// ==========================================
// TAB 1: SIMPLE ADDITIVE WEIGHTING (Data Mentah)
// ==========================================
function isThousandsCriterion(crit) {
  return crit?.id === 'c1' || crit?.code?.toUpperCase() === 'C1';
}

function formatScoreDisplay(val, crit) {
  const num = Number(val);
  if (Number.isNaN(num)) return '0';
  if (isThousandsCriterion(crit) || Math.abs(num) >= 1000) {
    return num.toLocaleString('id-ID', { maximumFractionDigits: 4 });
  }
  return String(num);
}

function parseScoreInput(rawValue, crit) {
  const str = String(rawValue ?? '').trim();
  if (!str) return 0;
  if (isThousandsCriterion(crit)) {
    const cleaned = str.replace(/\./g, '').replace(/,/g, '.').replace(/[^0-9.-]/g, '');
    const parsed = parseFloat(cleaned);
    return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
  }
  const parsed = parseFloat(str);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

function formatWeightInputValue(val) {
  const num = Number(val);
  if (Number.isNaN(num) || num < 0) return '0.00';
  const rounded2 = Math.round(num * 100) / 100;
  if (Math.abs(num - rounded2) < 1e-6) {
    return rounded2.toFixed(2);
  }
  return String(num);
}

function parseWeightInput(rawValue) {
  const str = String(rawValue ?? '').trim().replace(/,/g, '.').replace(/[^0-9.]/g, '');
  if (!str) return 0;
  const parsed = parseFloat(str);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : Math.min(100, parsed);
}

function formatPercentDisplay(pct) {
  const num = Number(pct) || 0;
  const roundedInt = Math.round(num);
  if (Math.abs(num - roundedInt) < 0.05) {
    return `${roundedInt}%`;
  }
  return `${num.toFixed(1)}%`;
}

function getWeightDisplayInfo(crit, allCriteria) {
  const totalWeight = allCriteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  const w = Number(crit.weight) || 0;
  const effectivePct = totalWeight > 0 ? (w / totalWeight) * 100 : 0;
  const isTotalOne = Math.abs(totalWeight - 1) <= 0.001;
  const isDecimalScale = allCriteria.length > 0 && allCriteria.every((c) => (Number(c.weight) || 0) <= 1);
  const directPct = w * 100;
  const primaryPct = isTotalOne || !isDecimalScale ? effectivePct : directPct;
  const showEffectiveHint = !isTotalOne && isDecimalScale && totalWeight > 0 && Math.abs(effectivePct - directPct) >= 0.05;
  return {
    totalWeight,
    isTotalOne,
    isDecimalScale,
    primaryPct,
    effectivePct,
    showEffectiveHint,
  };
}

function getTotalWeightStatusHtml(totalWeight) {
  const diff = totalWeight - 1;
  if (Math.abs(diff) <= 0.001) {
    return '<span style="color:#059669;font-weight:600;">Pas 1.00 (100%)</span>';
  }
  const diffLabel = diff > 0 ? `Kelebihan +${diff.toFixed(2)}` : `Kurang ${Math.abs(diff).toFixed(2)}`;
  return `<span style="color:#d97706;font-weight:600;">${diffLabel} (harus 1.00)</span>`;
}

function normalizeCriteriaWeightsExact(criteria, pinnedIds = []) {
  if (!criteria.length) return criteria;
  const pinnedSet = new Set(pinnedIds.filter((id) => criteria.some((c) => c.id === id)));
  const allDecimal = criteria.every((c) => (Number(c.weight) || 0) <= 1);
  const usePinned = pinnedSet.size > 0 && pinnedSet.size < criteria.length && allDecimal;

  let lockedCentsMap = new Map();
  let remainingCents = 100;

  if (usePinned) {
    let pinnedCents = 0;
    criteria.forEach((c) => {
      if (pinnedSet.has(c.id)) {
        const cents = Math.max(0, Math.round((Number(c.weight) || 0) * 100));
        lockedCentsMap.set(c.id, cents);
        pinnedCents += cents;
      }
    });
    if (pinnedCents <= 100) {
      remainingCents = 100 - pinnedCents;
    } else {
      lockedCentsMap = new Map();
      remainingCents = 100;
    }
  }

  const unlocked = criteria.filter((c) => !lockedCentsMap.has(c.id));
  const unlockedRawSum = unlocked.reduce((sum, c) => sum + Math.max(0, Number(c.weight) || 0), 0);

  const alloc = unlocked.map((c, idx) => {
    const raw = Math.max(0, Number(c.weight) || 0);
    const exact = unlockedRawSum > 0 ? (raw / unlockedRawSum) * remainingCents : remainingCents / unlocked.length;
    const floorVal = Math.floor(exact);
    return {
      id: c.id,
      idx,
      floorVal,
      remainder: exact - floorVal,
    };
  });

  const floorSum = alloc.reduce((s, a) => s + a.floorVal, 0);
  let extra = remainingCents - floorSum;
  const byRem = [...alloc].sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);
  for (let i = 0; i < byRem.length && extra > 0; i++) {
    byRem[i].floorVal += 1;
    extra--;
  }

  const unlockedCentsMap = new Map(alloc.map((a) => [a.id, a.floorVal]));

  return criteria.map((c) => {
    const cents = lockedCentsMap.has(c.id) ? lockedCentsMap.get(c.id) : (unlockedCentsMap.get(c.id) ?? 0);
    return {
      ...c,
      weight: Number((cents / 100).toFixed(2)),
    };
  });
}

function renderDataTab() {
  const isEditor = isEditorMode();
  const totalWeight = state.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  const isTotalOne = Math.abs(totalWeight - 1) <= 0.001;
  const canBalanceRemaining =
    !isTotalOne &&
    state.criteria.every((c) => (Number(c.weight) || 0) <= 1) &&
    (state.lockedCritIds.length > 0 || Boolean(state.lastEditedCritId));

  return `
    <div class="tab-container">
      <div class="card card-padded">
        <div class="hero-flex">
          <div class="stack-xs">
            <h3 class="section-title">Matriks Penilaian Tempat Penjualan Ulos</h3>
            <p class="desc-text">
              Menentukan bobot preferensi kriteria serta nilai evaluasi setiap alternatif toko ulos di Kota Pematangsiantar sebagai dasar pemeringkatan metode SAW dan AHP.
            </p>
          </div>
          <div class="metric-box">
            <div class="metric-label">Total Bobot SAW</div>
            <div id="total-saw-weight" class="metric-value">${totalWeight.toFixed(2)}</div>
            <div id="total-saw-weight-status" style="font-size:10px;margin-top:2px;">${getTotalWeightStatusHtml(totalWeight)}</div>
          </div>
        </div>
      </div>

      <!-- Criteria Table -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h3 class="card-title">1. Daftar Kriteria Penilaian</h3>
          </div>
          ${
            isEditor
              ? `
            <div class="row-wrap">
              <button
                type="button"
                id="btn-balance-remaining-weights"
                class="btn btn-outline"
                style="${canBalanceRemaining ? '' : 'display:none;'}"
                title="Pertahankan bobot yang baru diubah/dikunci dan sesuaikan bobot lain agar total pas 1.00"
              >
                Sesuaikan Sisa ke 1.00
              </button>
              <button type="button" id="btn-normalize-weights" class="btn btn-outline" title="Bulatkan &amp; normalkan bobot agar total berjumlah tepat 1.00 (100%)">
                Normalkan Bobot (1.00)
              </button>
              <button type="button" id="btn-open-add-crit" class="btn btn-primary">
                ${iconSvg('plus', 14)}
                <span>Tambah Kriteria</span>
              </button>
            </div>
          `
              : ''
          }
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:64px;">Kode</th>
                <th style="min-width:180px;">Nama Kriteria</th>
                <th style="width:128px;">Tipe</th>
                <th style="width:136px;">Bobot SAW (W)</th>
                <th style="width:144px;">Proporsi</th>
                ${isEditor ? '<th class="cell-right" style="width:72px;">Aksi</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${state.criteria
                .map((crit) => {
                  const info = getWeightDisplayInfo(crit, state.criteria);
                  const isLocked = state.lockedCritIds.includes(crit.id);
                  const typeClass = crit.type === 'benefit' ? 'tag-emerald' : 'tag-amber';
                  return `
                  <tr>
                    <td class="font-mono" style="font-weight:600;">${escapeHtml(crit.code)}</td>
                    <td>
                      ${
                        isEditor
                          ? `<input type="text" class="inline-text-input" data-crit-name="${escapeHtml(crit.id)}" value="${escapeHtml(crit.name)}" />`
                          : `<span style="font-weight:500;">${escapeHtml(crit.name)}</span>`
                      }
                    </td>
                    <td>
                      ${
                        isEditor
                          ? `<select class="type-select" data-crit-type="${escapeHtml(crit.id)}">
                              <option value="benefit" ${crit.type === 'benefit' ? 'selected' : ''}>Benefit (Max)</option>
                              <option value="cost" ${crit.type === 'cost' ? 'selected' : ''}>Cost (Min)</option>
                            </select>`
                          : `<span class="tag-chip ${typeClass}" style="text-transform:capitalize;font-family:var(--font-sans);">${escapeHtml(crit.type)}</span>`
                      }
                    </td>
                    <td>
                      ${
                        isEditor
                          ? `<div style="display:flex;align-items:center;gap:4px;">
                              <input type="text" inputmode="decimal" class="num-input" data-crit-weight="${escapeHtml(crit.id)}" value="${escapeHtml(formatWeightInputValue(crit.weight))}" />
                              <button
                                type="button"
                                class="btn btn-ghost"
                                data-toggle-crit-lock="${escapeHtml(crit.id)}"
                                style="padding:4px 6px;${isLocked ? 'color:#b45309;border-color:#f4b400;' : 'opacity:0.55;'}"
                                title="${isLocked ? 'Bobot dikunci (klik untuk buka)' : 'Kunci bobot ini agar tidak berubah saat dinormalkan'}"
                              >
                                ${iconSvg(isLocked ? 'lock' : 'unlock', 13)}
                              </button>
                            </div>`
                          : `<span class="font-mono" style="font-weight:600;">${escapeHtml(formatWeightInputValue(crit.weight))}</span>`
                      }
                    </td>
                    <td class="font-mono">
                      <div class="prop-wrap" style="flex-wrap:wrap;row-gap:2px;">
                        <span class="prop-pct" data-prop-pct="${escapeHtml(crit.id)}">${formatPercentDisplay(info.primaryPct)}</span>
                        <div class="bar-track bar-track-sm">
                          <div class="bar-fill" data-prop-bar="${escapeHtml(crit.id)}" style="width:${Math.min(100, info.primaryPct)}%;"></div>
                        </div>
                        <div data-prop-eff="${escapeHtml(crit.id)}" style="width:100%;font-size:10px;color:var(--text-muted);${info.showEffectiveHint ? '' : 'display:none;'}">
                          Efektif: ${formatPercentDisplay(info.effectivePct)}
                        </div>
                      </div>
                    </td>
                    ${
                      isEditor
                        ? `<td class="cell-right">
                            ${
                              state.criteria.length > 2
                                ? `<button type="button" class="btn-danger-icon" data-del-crit="${escapeHtml(crit.id)}" title="Hapus kriteria ini">
                                    ${iconSvg('trash-2', 14)}
                                  </button>`
                                : ''
                            }
                          </td>`
                        : ''
                    }
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Alternatives Table -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h3 class="card-title">2. Data Alternatif Toko Ulos &amp; Nilai Kriteria</h3>
          </div>
          ${
            isEditor
              ? `
            <button type="button" id="btn-open-add-alt" class="btn btn-primary">
              ${iconSvg('plus', 14)}
              <span>Tambah Toko Ulos</span>
            </button>
          `
              : ''
          }
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:56px;">Kode</th>
                <th style="min-width:220px;">Nama Toko Ulos</th>
                ${state.criteria
                  .map(
                    (c) => `
                  <th class="cell-center" style="min-width:${isThousandsCriterion(c) ? '116px' : '100px'};" title="${escapeHtml(c.name)}">
                    <div data-crit-col-name="${escapeHtml(c.id)}" style="font-size:10px;font-weight:600;font-family:var(--font-sans);text-transform:none;margin-bottom:2px;">
                      ${escapeHtml(c.name)}
                    </div>
                    <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                    <div data-crit-col-type="${escapeHtml(c.id)}" style="font-size:10px;text-transform:lowercase;font-family:var(--font-sans);font-weight:400;">
                      ${escapeHtml(c.type)}
                    </div>
                  </th>
                `
                  )
                  .join('')}
                ${isEditor ? '<th class="cell-right" style="width:64px;">Aksi</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${state.alternatives
                .map(
                  (alt) => `
                <tr>
                  <td class="font-mono" style="font-weight:600;">${escapeHtml(alt.code)}</td>
                  <td>
                    ${
                      isEditor
                        ? `<input type="text" class="inline-text-input" data-alt-name="${escapeHtml(alt.id)}" value="${escapeHtml(alt.name)}" />`
                        : `<span style="font-weight:500;">${escapeHtml(alt.name)}</span>`
                    }
                  </td>
                  ${state.criteria
                    .map((c) => {
                      const score = alt.scores[c.id] ?? 0;
                      const formattedScore = formatScoreDisplay(score, c);
                      const isC1 = isThousandsCriterion(c);
                      return `
                      <td class="cell-center font-mono">
                        ${
                          isEditor
                            ? isC1
                              ? `<input type="text" inputmode="numeric" class="num-input" style="width:92px;" data-alt-score="${escapeHtml(alt.id)}|${escapeHtml(c.id)}" value="${escapeHtml(formattedScore)}" />`
                              : `<input type="number" min="0" max="100" step="any" class="num-input" style="width:64px;" data-alt-score="${escapeHtml(alt.id)}|${escapeHtml(c.id)}" value="${score}" />`
                            : `<span style="font-weight:600;">${escapeHtml(formattedScore)}</span>`
                        }
                      </td>
                    `;
                    })
                    .join('')}
                  ${
                    isEditor
                      ? `<td class="cell-right">
                          ${
                            state.alternatives.length > 2
                              ? `<button type="button" class="btn-danger-icon" data-del-alt="${escapeHtml(alt.id)}" title="Hapus toko ini">
                                  ${iconSvg('trash-2', 14)}
                                </button>`
                              : ''
                          }
                        </td>`
                      : ''
                  }
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// ==========================================
// TAB 2: METODE SAW
// ==========================================
function renderSawTab(sawResult) {
  const top1 = sawResult.evaluations.find((e) => e.rank === 1) || sawResult.evaluations[0];
  const sawEvalMap = new Map(sawResult.evaluations.map((e) => [e.alternativeId, e]));
  const orderedSawEvaluations = state.alternatives
    .map((alt) => sawEvalMap.get(alt.id))
    .filter(Boolean);

  return `
    <div class="tab-container">
      <!-- Header Banner -->
      <div class="card card-padded">
        <div class="hero-flex">
          <div class="stack-xs">
            <h3 class="section-title">Proses Perhitungan Matematis Normalisasi &amp; Perankingan</h3>
            <p class="desc-text">
              Metode SAW mencari penjumlahan terbobot dari rating kinerja pada setiap alternatif di semua kriteria. Nilai kriteria benefit dinormalisasi berbanding nilai maksimum, sedangkan kriteria cost berbanding terbalik terhadap nilai minimum.
            </p>
          </div>
          ${
            top1
              ? `
            <div class="metric-box" style="display:flex;align-items:center;gap:12px;text-align:left;background-color:var(--badge-amber-bg);border-color:var(--badge-amber-border);">
              <div class="rank-circle rank-circle-1" style="width:36px;height:36px;font-size:14px;">#1</div>
              <div>
                <div class="metric-label">Peringkat 1 SAW</div>
                <div style="font-size:12px;font-weight:600;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(top1.name)}</div>
                <div class="font-mono" style="font-size:11px;font-weight:600;">Skor V: ${top1.finalScore.toFixed(4)}</div>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>

      <!-- Formulas -->
      <div class="grid-2">
        <div class="formula-card benefit">
          <div class="row-wrap" style="font-size:12px;font-weight:600;">
            <span class="tag-chip tag-emerald">Kriteria Benefit</span>
            <span>Semakin besar nilai, semakin baik</span>
          </div>
          <div class="formula-box"><strong>r_ij</strong> = x_ij / max(x_j)</div>
          <p class="desc-text" style="font-size:11px;">
            Digunakan untuk: <strong>${escapeHtml(
              state.criteria
                .filter((c) => c.type === 'benefit')
                .map((c) => `${c.code} (${c.name})`)
                .join(', ') || '-'
            )}</strong>. Setiap nilai dibagi dengan nilai tertinggi pada kriteria tersebut.
          </p>
        </div>

        <div class="formula-card cost">
          <div class="row-wrap" style="font-size:12px;font-weight:600;">
            <span class="tag-chip tag-amber">Kriteria Cost</span>
            <span>Semakin kecil nilai, semakin baik</span>
          </div>
          <div class="formula-box"><strong>r_ij</strong> = min(x_j) / x_ij</div>
          <p class="desc-text" style="font-size:11px;">
            Digunakan untuk: <strong>${escapeHtml(
              state.criteria
                .filter((c) => c.type === 'cost')
                .map((c) => `${c.code} (${c.name})`)
                .join(', ') || '-'
            )}</strong>. Nilai terendah (minimum) dibagi dengan nilai toko yang bersangkutan, sehingga nilai yang lebih kecil memperoleh skor normalisasi lebih tinggi.
          </p>
        </div>
      </div>

      <!-- Tahap 1: Matriks Keputusan (X) -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tahap 1: Matriks Keputusan (X) &amp; Nilai Ekstrem</h4>
          </div>
          <span class="tag-chip font-mono">Matriks X (${state.alternatives.length} × ${state.criteria.length})</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:64px;">Kode</th>
                <th style="min-width:200px;">Alternatif Toko Ulos</th>
                ${state.criteria
                  .map(
                    (c) => `
                  <th class="cell-center" style="min-width:96px;" title="${escapeHtml(c.name)}">
                    <div style="font-size:10px;font-weight:600;font-family:var(--font-sans);text-transform:none;margin-bottom:2px;">${escapeHtml(c.name)}</div>
                    <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                    <span class="tag-chip ${c.type === 'benefit' ? 'tag-emerald' : 'tag-amber'}" style="font-size:9px;padding:1px 4px;">${escapeHtml(c.type)}</span>
                  </th>
                `
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${state.alternatives
                .map(
                  (alt) => `
                <tr>
                  <td class="font-mono" style="font-weight:600;">${escapeHtml(alt.code)}</td>
                  <td style="font-weight:500;">${escapeHtml(alt.name)}</td>
                  ${state.criteria
                    .map((c) => `<td class="cell-center font-mono">${escapeHtml(formatScoreDisplay(alt.scores[c.id] ?? 0, c))}</td>`)
                    .join('')}
                </tr>
              `
                )
                .join('')}
              <tr class="summary-row-top">
                <td class="font-mono" style="font-size:11px;">MAX</td>
                <td style="font-size:11px;">Nilai Tertinggi Kriteria (Max x_j)</td>
                ${state.criteria
                  .map((c) => {
                    const maxVal = sawResult.minMaxPerCriterion[c.id]?.max;
                    return `<td class="cell-center font-mono">${maxVal !== undefined ? escapeHtml(formatScoreDisplay(maxVal, c)) : '-'}</td>`;
                  })
                  .join('')}
              </tr>
              <tr class="summary-row-min">
                <td class="font-mono" style="font-size:11px;">MIN</td>
                <td style="font-size:11px;">Nilai Terendah Kriteria (Min x_j)</td>
                ${state.criteria
                  .map((c) => {
                    const minVal = sawResult.minMaxPerCriterion[c.id]?.min;
                    return `<td class="cell-center font-mono">${minVal !== undefined ? escapeHtml(formatScoreDisplay(minVal, c)) : '-'}</td>`;
                  })
                  .join('')}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Tahap 2: Matriks Ternormalisasi (R) -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tahap 2: Matriks Ternormalisasi (R)</h4>
            ${(() => {
              const rawTotal = state.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
              return Math.abs(rawTotal - 1) > 0.001
                ? `<p class="sub-desc">Catatan: Total bobot input (${rawTotal.toFixed(2)}) belum 1.00 sehingga bobot SAW dinormalisasi proporsional agar total tetap 1.00.</p>`
                : '';
            })()}
          </div>
          <span class="tag-chip font-mono">Matriks R (r_ij)</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:64px;">Kode</th>
                <th style="min-width:200px;">Alternatif Toko Ulos</th>
                ${state.criteria
                  .map(
                    (c) => `
                  <th class="cell-center" style="min-width:96px;" title="${escapeHtml(c.name)}">
                    <div style="font-size:10px;font-weight:600;font-family:var(--font-sans);text-transform:none;margin-bottom:2px;">${escapeHtml(c.name)}</div>
                    <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                    <div style="font-size:10px;font-weight:400;">W: ${(sawResult.normalizedWeights[c.id] ?? 0).toFixed(2)} (${formatPercentDisplay((sawResult.normalizedWeights[c.id] ?? 0) * 100)})</div>
                  </th>
                `
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${orderedSawEvaluations
                .map(
                  (item) => `
                <tr>
                  <td class="font-mono" style="font-weight:600;">${escapeHtml(item.code)}</td>
                  <td style="font-weight:500;">${escapeHtml(item.name)}</td>
                  ${state.criteria
                    .map((c) => {
                      const rVal = item.normalizedScores[c.id] ?? 0;
                      return `<td class="cell-center font-mono ${rVal === 1 ? 'cell-highlight' : ''}">${rVal.toFixed(4)}</td>`;
                    })
                    .join('')}
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Tahap 3: Nilai Preferensi Akhir -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tahap 3: Nilai Preferensi Akhir (V_i) &amp; Peringkat Rekomendasi</h4>
          </div>
          <span class="tag-chip tag-blue">Formula: Sumproduct(W, R_i)</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="cell-center" style="width:72px;">Rank</th>
                <th style="width:64px;">Kode</th>
                <th style="min-width:220px;">Tempat Penjualan Ulos</th>
                <th class="cell-center" style="width:140px;">Skor Akhir (V)</th>
                <th style="min-width:180px;">Visualisasi Skor</th>
                <th class="cell-right" style="width:96px;">Rincian</th>
              </tr>
            </thead>
            <tbody>
              ${orderedSawEvaluations
                .map((item) => {
                  const isExpanded = state.expandedSawAltId === item.alternativeId;
                  const rankBadge =
                    item.rank <= 3
                      ? `<span class="rank-circle rank-circle-${item.rank}">${item.rank}</span>`
                      : `<span class="font-mono" style="font-weight:600;">${item.rank}</span>`;
                  const formulaParts = state.criteria
                    .map((c) => {
                      const w = sawResult.normalizedWeights[c.id] ?? 0;
                      const r = item.normalizedScores[c.id] ?? 0;
                      return `(${w.toFixed(2)} × ${r.toFixed(4)})`;
                    })
                    .join(' + ');

                  return `
                  <tr class="${item.rank === 1 ? 'row-top1' : ''}">
                    <td class="cell-center">${rankBadge}</td>
                    <td class="font-mono" style="font-weight:700;">${escapeHtml(item.code)}</td>
                    <td style="font-weight:600;">${escapeHtml(item.name)}</td>
                    <td class="cell-center font-mono" style="font-weight:700;font-size:14px;">${item.finalScore.toFixed(4)}</td>
                    <td>
                      <div class="bar-track bar-track-md">
                        <div class="bar-fill" style="width:${Math.min(100, item.finalScore * 100)}%;"></div>
                      </div>
                    </td>
                    <td class="cell-right">
                      <button type="button" class="btn btn-ghost" style="padding:4px 8px;font-size:11px;" data-saw-expand="${escapeHtml(item.alternativeId)}">
                        <span>${isExpanded ? 'Tutup' : 'Bedah'}</span>
                        ${iconSvg(isExpanded ? 'chevron-up' : 'chevron-down', 12)}
                      </button>
                    </td>
                  </tr>
                  ${
                    isExpanded
                      ? `
                    <tr class="accordion-row">
                      <td colspan="6">
                        <div class="stack-sm">
                          <div style="font-size:12px;font-weight:600;">Rincian Perkalian V(${escapeHtml(item.code)}) = ∑ (w_j × r_ij):</div>
                          <div class="breakdown-formula">
                            V(${escapeHtml(item.code)}) = ${formulaParts} = <strong style="font-size:14px;">${item.finalScore.toFixed(4)}</strong>
                          </div>
                        </div>
                      </td>
                    </tr>
                  `
                      : ''
                  }
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// ==========================================
// TAB 3: METODE AHP
// ==========================================
function renderAhpConsistencyCardHtml(consistency) {
  const cls = consistency.isConsistent ? 'tag-emerald' : 'tag-rose';
  return `
    <div class="hero-flex">
      <div style="display:flex;align-items:flex-start;gap:12px;">
        <div class="tag-chip ${cls}" style="padding:8px;border-radius:8px;margin-top:2px;">
          ${iconSvg(consistency.isConsistent ? 'check-circle-2' : 'alert-triangle', 22)}
        </div>
        <div class="stack-xs">
          <div class="row-wrap">
            <span class="tag-chip ${cls}" style="font-weight:700;">
              ${consistency.isConsistent ? 'KONSISTEN (VALID)' : 'TIDAK KONSISTEN'}
            </span>
            <span style="font-size:12px;font-weight:600;">Ambang Batas: CR ≤ 0.10 (10%)</span>
          </div>
          <p class="desc-text">${escapeHtml(consistency.statusMessage)}</p>
        </div>
      </div>

      <div class="grid-4-metrics">
        <div>
          <div class="metric-label">Lambda Max</div>
          <div class="font-mono" style="font-weight:700;">${consistency.lambdaMax.toFixed(4)}</div>
        </div>
        <div>
          <div class="metric-label">CI (Indeks)</div>
          <div class="font-mono" style="font-weight:700;">${consistency.ci.toFixed(4)}</div>
        </div>
        <div>
          <div class="metric-label">RI (Random)</div>
          <div class="font-mono" style="font-weight:700;">${consistency.ri.toFixed(2)}</div>
        </div>
        <div>
          <div class="metric-label">CR (Rasio)</div>
          <div class="font-mono" style="font-weight:700;">${consistency.cr.toFixed(4)}</div>
        </div>
      </div>
    </div>
  `;
}

function renderAhpNormCriteriaRows(ahpResult) {
  return state.criteria
    .map((crit, i) => {
      const w = ahpResult.weights[crit.id] ?? 0;
      return `
      <tr>
        <td class="font-mono" style="font-weight:700;">${escapeHtml(crit.code)}</td>
        <td style="font-weight:500;">${escapeHtml(crit.name)}</td>
        ${state.criteria
          .map((_, j) => `<td class="cell-center font-mono">${(ahpResult.normalizedMatrix[i]?.[j] ?? 0).toFixed(4)}</td>`)
          .join('')}
        <td class="cell-center font-mono cell-upper" style="font-weight:700;">${w.toFixed(4)}</td>
      </tr>
    `;
    })
    .join('');
}

function renderAhpAltNormRows(ahpResult, critId) {
  const normMat = ahpResult.alternativeNormalizedMatrices[critId] || [];
  const eig = ahpResult.alternativeLocalPriorities[critId] || [];
  return state.alternatives
    .map(
      (rowAlt, i) => `
    <tr>
      <td class="font-mono" style="font-weight:700;">${escapeHtml(rowAlt.code)}</td>
      <td style="font-weight:500;">${escapeHtml(rowAlt.name)}</td>
      ${state.alternatives
        .map((_, j) => `<td class="cell-center font-mono">${(normMat[i]?.[j] ?? 0).toFixed(4)}</td>`)
        .join('')}
      <td class="cell-center font-mono cell-upper" style="font-weight:700;">${(eig[i] ?? 0).toFixed(4)}</td>
    </tr>
  `
    )
    .join('');
}

function renderAhpAltConsistencyHtml(ahpResult, crit) {
  const cons = ahpResult.alternativeConsistency?.[crit.id];
  if (!cons) return '';
  return `
    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
      <div class="row-wrap">
        <span class="tag-chip ${cons.isConsistent ? 'tag-emerald' : 'tag-rose'}" style="font-weight:700;">
          ${cons.isConsistent ? 'KONSISTEN' : 'TIDAK KONSISTEN'}
        </span>
        <span style="font-weight:500;">
          Konsistensi Pairwise Alternatif (${escapeHtml(crit.code)} - ${escapeHtml(crit.name)}): CR = <strong class="font-mono">${cons.cr.toFixed(4)}</strong>
        </span>
      </div>
      <div class="row-wrap font-mono" style="font-size:11px;">
        <span>λmax = ${cons.lambdaMax.toFixed(4)}</span>
        <span>CI = ${cons.ci.toFixed(4)}</span>
        <span>RI = ${cons.ri.toFixed(2)}</span>
        <strong>CR = ${cons.cr.toFixed(4)}</strong>
      </div>
    </div>
  `;
}

function renderAhpStage3Html(ahpResult) {
  const topScore = Math.max(...ahpResult.evaluations.map((e) => e.finalScore), 0.0001);
  return `
    <!-- Tahap 3: Combined Matrix A -->
    <div class="card">
      <div class="card-header card-header-row">
        <div>
          <h4 class="card-title">Tahap 3: Matriks Prioritas Lokal Alternatif Gabungan (Matrix A) [${state.alternatives.length} x ${state.criteria.length}]</h4>
        </div>
        <span class="tag-chip tag-blue font-mono">Matrix A [${state.alternatives.length} x ${state.criteria.length}]</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th style="min-width:160px;">Alternatif</th>
              ${state.criteria
                .map(
                  (c) => `
                <th class="cell-center">
                  <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                  <div style="font-size:10px;font-weight:400;font-family:var(--font-sans);text-transform:none;">${escapeHtml(c.name)}</div>
                </th>
              `
                )
                .join('')}
            </tr>
          </thead>
          <tbody>
            ${state.alternatives
              .map(
                (alt, i) => `
              <tr>
                <td style="font-weight:600;">
                  <span class="font-mono" style="margin-right:8px;">${escapeHtml(alt.code)}</span>${escapeHtml(alt.name)}
                </td>
                ${state.criteria
                  .map((_, j) => `<td class="cell-center font-mono" style="font-weight:700;">${(ahpResult.combinedAlternativeMatrix[i]?.[j] ?? 0).toFixed(4)}</td>`)
                  .join('')}
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Composite Score Results -->
    <div class="card" style="margin-top:32px;">
      <div class="card-header card-header-row">
        <div>
          <h4 class="card-title">Hasil Rekapitulasi Akhir AHP Composite Score (Dot Product: A × W^T)</h4>
        </div>
        <span class="tag-chip tag-emerald font-mono" style="font-weight:700;">AHP Composite Score</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th class="cell-center" style="width:64px;">Rank</th>
              <th style="width:64px;">Kode</th>
              <th style="min-width:200px;">Tempat Penjualan Ulos</th>
              <th class="cell-center" style="min-width:220px;">Formula Perkalian (A × W)</th>
              <th class="cell-center cell-upper" style="width:140px;font-weight:700;">Skor Akhir AHP</th>
              <th style="min-width:180px;">Visualisasi Nilai</th>
            </tr>
          </thead>
          <tbody>
            ${ahpResult.evaluations
              .map(
                (item) => `
              <tr class="${item.rank === 1 ? 'row-top1' : ''}">
                <td class="cell-center">
                  <span class="${item.rank <= 2 ? `rank-circle rank-circle-${item.rank}` : ''}" style="font-weight:700;">${item.rank}</span>
                </td>
                <td class="font-mono" style="font-weight:700;">${escapeHtml(item.code)}</td>
                <td style="font-weight:600;">${escapeHtml(item.name)}</td>
                <td class="cell-center font-mono" style="font-size:11px;">∑ (Matriks Alternatif × W)</td>
                <td class="cell-center font-mono cell-upper" style="font-weight:700;font-size:14px;">${item.finalScore.toFixed(4)}</td>
                <td>
                  <div class="bar-track bar-track-md" style="height:10px;">
                    <div class="bar-fill" style="width:${Math.min(100, (item.finalScore / topScore) * 100)}%;"></div>
                  </div>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderAhpTab(ahpResult) {
  const isEditor = isEditorMode();
  if (!state.selectedAhpAltCritId || !state.criteria.some((c) => c.id === state.selectedAhpAltCritId)) {
    state.selectedAhpAltCritId = state.criteria[0]?.id || 'c1';
  }

  const activeCrit = state.criteria.find((c) => c.id === state.selectedAhpAltCritId) || state.criteria[0];
  const activeAltMatrix = ahpResult.alternativeMatrices[activeCrit.id] || [];
  const activeAltColSums = ahpResult.alternativeColumnSums[activeCrit.id] || [];
  const activeAltEig = ahpResult.alternativeLocalPriorities[activeCrit.id] || [];

  return `
    <div class="tab-container">
      <!-- Banner -->
      <div class="card card-padded">
        <div class="hero-flex">
          <div class="stack-xs">
            <h3 class="section-title">Kalkulasi Hierarki Lengkap: Matriks Berpasangan Kriteria &amp; Alternatif</h3>
            <p class="desc-text">
              Perhitungan AHP disusun dalam 3 Tahap Baku: (1) Matriks Berpasangan Kriteria &amp; Vektor Bobot W, (2) Matriks Berpasangan Alternatif per Kriteria &amp; Vektor Prioritas Lokal A, dan (3) Rekapitulasi Composite Score via Dot Product (A × W^T).
            </p>
          </div>
          ${
            isEditor
              ? `
            <button type="button" id="btn-reset-ahp" class="btn btn-outline">
              ${iconSvg('rotate-ccw', 14)}
              <span>Reset Matriks Baku Excel</span>
            </button>
          `
              : ''
          }
        </div>
      </div>

      <!-- Saaty Scale Guide -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <div class="row-wrap">
              <span class="tag-chip tag-blue">Panduan Ilmiah</span>
              <h4 class="card-title">Panduan Teori Skala Penilaian Saaty (AHP)</h4>
            </div>
            <p class="sub-desc">Tabel intensitas kepentingan 1 sampai 9 yang dirumuskan oleh Prof. Thomas L. Saaty sebagai acuan input perbandingan berpasangan.</p>
          </div>
          <span class="tag-chip font-mono">Fundamental Saaty Scale (1 - 9)</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="cell-center" style="width:96px;">Nilai Skala</th>
                <th style="min-width:220px;">Definisi Kepentingan</th>
                <th style="min-width:320px;">Penjelasan Kualitatif</th>
                <th class="cell-center" style="width:112px;">Nilai Resiprokal</th>
              </tr>
            </thead>
            <tbody>
              ${SAATY_SCALE_DESCRIPTIONS.map(
                (item) => `
                <tr>
                  <td class="cell-center font-mono cell-upper" style="font-weight:700;">${item.value}</td>
                  <td style="font-weight:600;">${escapeHtml(item.label)}</td>
                  <td>${escapeHtml(item.meaning)}</td>
                  <td class="cell-center font-mono">${item.value === 1 ? '1' : `1/${item.value}`}</td>
                </tr>
              `
              ).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Consistency Card -->
      <div id="ahp-consistency-card" class="card card-padded ${ahpResult.consistency.isConsistent ? 'formula-card benefit' : 'formula-card cost'}">
        ${renderAhpConsistencyCardHtml(ahpResult.consistency)}
      </div>

      <!-- Tahap 1: Criteria Pairwise Matrix -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tahap 1: Matriks Perbandingan Berpasangan Kriteria &amp; Vektor Bobot (W)</h4>
          </div>
          <span class="tag-chip font-mono">Kriteria Matrix [${state.criteria.length} x ${state.criteria.length}]</span>
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:64px;">Kriteria</th>
                ${state.criteria
                  .map(
                    (c) => `
                  <th class="cell-center" style="min-width:100px;" title="${escapeHtml(c.name)}">
                    <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                    <div style="font-size:10px;font-weight:400;font-family:var(--font-sans);text-transform:none;">${escapeHtml(c.name)}</div>
                  </th>
                `
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${state.criteria
                .map(
                  (rowC, i) => `
                <tr>
                  <td class="font-mono" style="font-weight:600;white-space:nowrap;">
                    ${escapeHtml(rowC.code)} <span style="font-size:10px;font-family:var(--font-sans);font-weight:400;">(${escapeHtml(rowC.name)})</span>
                  </td>
                  ${state.criteria
                    .map((_, j) => {
                      const val = ahpResult.matrix[i]?.[j] ?? 1;
                      if (i === j) return '<td class="cell-center font-mono cell-diag">1.0000</td>';
                      if (i < j) {
                        return `
                          <td class="cell-center font-mono cell-upper">
                            ${
                              isEditor
                                ? `<input type="number" step="0.0001" min="0.0001" max="9" class="num-input" style="width:80px;" data-ahp-cell="${i}|${j}" value="${val}" />`
                                : `<span style="font-weight:600;">${val.toFixed(4)}</span>`
                            }
                          </td>
                        `;
                      }
                      return `<td class="cell-center font-mono" data-ahp-recip="${i}-${j}">${val.toFixed(4)}</td>`;
                    })
                    .join('')}
                </tr>
              `
                )
                .join('')}
              <tr class="summary-row-neutral">
                <td class="font-mono" style="font-size:11px;">JUMLAH KOLOM (S_j)</td>
                ${state.criteria
                  .map((_, j) => `<td class="cell-center font-mono" data-ahp-colsum="${j}">${(ahpResult.columnSums[j] ?? 0).toFixed(4)}</td>`)
                  .join('')}
              </tr>
            </tbody>
          </table>
        </div>

        <div style="padding:16px;border-top:1px solid var(--border-color);background-color:var(--bg-surface);">
          <h5 class="font-mono" style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;">
            Normalisasi Matriks Kriteria &amp; Vektor Prioritas / Bobot (W) [1 x ${state.criteria.length}]
          </h5>
          <div class="table-scroll table-elevated">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:64px;">Kode</th>
                  <th style="min-width:120px;">Kriteria</th>
                  ${state.criteria
                    .map(
                      (c) => `
                    <th class="cell-center" style="min-width:96px;" title="${escapeHtml(c.name)}">
                      <div style="font-size:10px;font-weight:600;font-family:var(--font-sans);text-transform:none;margin-bottom:2px;">${escapeHtml(c.name)}</div>
                      <div style="font-weight:700;">${escapeHtml(c.code)}</div>
                    </th>
                  `
                    )
                    .join('')}
                  <th class="cell-center cell-upper" style="font-weight:700;">Bobot Kriteria (W)</th>
                </tr>
              </thead>
              <tbody id="ahp-norm-table-body">
                ${renderAhpNormCriteriaRows(ahpResult)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tahap 2: Alternative Pairwise per Criterion -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tahap 2: Matriks Perbandingan Berpasangan Alternatif per Kriteria (${state.criteria.length} Matriks)</h4>
          </div>
          <span class="tag-chip tag-blue font-mono">Matriks Alternatif [${state.alternatives.length} x ${state.alternatives.length}]</span>
        </div>

        <div class="crit-tabs-bar">
          ${state.criteria
            .map(
              (c) => `
            <button type="button" class="crit-tab-btn ${c.id === activeCrit.id ? 'active' : ''}" data-ahp-crit-tab="${escapeHtml(c.id)}">
              <span class="font-mono" style="font-weight:700;">${escapeHtml(c.code)}</span>
              <span>${escapeHtml(c.name)}</span>
            </button>
          `
            )
            .join('')}
        </div>

        <div style="padding:16px;" class="stack-lg">
          <div class="row-wrap" style="justify-content:space-between;font-size:12px;">
            <span style="font-weight:600;">Matriks Perbandingan Berpasangan Alternatif untuk <strong>${escapeHtml(activeCrit.code)} - ${escapeHtml(activeCrit.name)}</strong></span>
            <span class="font-mono">Ukuran: ${state.alternatives.length} Alternatif × ${state.alternatives.length} Alternatif</span>
          </div>

          <div class="table-scroll table-elevated">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="min-width:140px;">Alternatif</th>
                  ${state.alternatives
                    .map(
                      (alt) => `
                    <th class="cell-center" style="min-width:90px;" title="${escapeHtml(alt.name)}">
                      <div style="font-weight:700;">${escapeHtml(alt.code)}</div>
                      <div style="font-size:9px;font-weight:400;font-family:var(--font-sans);text-transform:none;">${escapeHtml(alt.name)}</div>
                    </th>
                  `
                    )
                    .join('')}
                  <th class="cell-center cell-upper" style="width:128px;font-weight:700;">Vektor Prioritas Lokal (Eigenvector)</th>
                </tr>
              </thead>
              <tbody>
                ${state.alternatives
                  .map(
                    (rowAlt, i) => `
                  <tr>
                    <td style="font-weight:600;white-space:nowrap;">
                      <span class="font-mono" style="margin-right:6px;">${escapeHtml(rowAlt.code)}</span>${escapeHtml(rowAlt.name)}
                    </td>
                    ${state.alternatives
                      .map((_, j) => {
                        const val = activeAltMatrix[i]?.[j] ?? 1;
                        if (i === j) return '<td class="cell-center font-mono cell-diag">1.0000</td>';
                        if (i < j) {
                          return `
                            <td class="cell-center font-mono cell-upper">
                              ${
                                isEditor
                                  ? `<input type="number" step="0.0001" min="0.0001" class="num-input" style="width:64px;" data-alt-cell="${escapeHtml(activeCrit.id)}|${i}|${j}" value="${val}" />`
                                  : `<span style="font-weight:600;">${val.toFixed(4)}</span>`
                              }
                            </td>
                          `;
                        }
                        return `<td class="cell-center font-mono" data-alt-recip="${i}-${j}">${val.toFixed(4)}</td>`;
                      })
                      .join('')}
                    <td class="cell-center font-mono cell-upper" data-alt-eig="${i}" style="font-weight:700;">${(activeAltEig[i] ?? 0).toFixed(4)}</td>
                  </tr>
                `
                  )
                  .join('')}
                <tr class="summary-row-neutral">
                  <td style="font-size:11px;">JUMLAH KOLOM</td>
                  ${state.alternatives
                    .map((_, j) => `<td class="cell-center font-mono" data-alt-colsum="${j}">${(activeAltColSums[j] ?? 0).toFixed(4)}</td>`)
                    .join('')}
                  <td class="cell-center font-mono" style="font-weight:700;">1.0000</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div style="padding-top:16px;border-top:1px solid var(--border-color);" class="stack-md">
            <div class="row-wrap" style="justify-content:space-between;">
              <h5 class="font-mono" style="margin:0;font-size:12px;font-weight:700;text-transform:uppercase;">
                Normalisasi Matriks Alternatif &amp; Vektor Prioritas Lokal — ${escapeHtml(activeCrit.code)} (${escapeHtml(activeCrit.name)})
              </h5>
              <span class="font-mono" style="font-size:11px;">b_ij = a_ij / JumlahKolom_j</span>
            </div>
            <div class="table-scroll table-elevated">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:64px;">Kode</th>
                    <th style="min-width:140px;">Alternatif</th>
                    ${state.alternatives.map((alt) => `<th class="cell-center">${escapeHtml(alt.code)}</th>`).join('')}
                    <th class="cell-center cell-upper" style="min-width:130px;font-weight:700;">Vektor Prioritas (Eigenvector)</th>
                  </tr>
                </thead>
                <tbody id="ahp-alt-norm-body">
                  ${renderAhpAltNormRows(ahpResult, activeCrit.id)}
                </tbody>
              </table>
            </div>

            <div id="ahp-alt-consistency" class="metric-box" style="text-align:left;padding:12px;">
              ${renderAhpAltConsistencyHtml(ahpResult, activeCrit)}
            </div>
          </div>
        </div>
      </div>

      <div id="ahp-stage3-section">
        ${renderAhpStage3Html(ahpResult)}
      </div>
    </div>
  `;
}

// ==========================================
// TAB 4: KOMPARASI & ANALISIS
// ==========================================
function renderKomparasiTab(comparison) {
  const { items, insight } = comparison;
  const best = insight.bestAlternative;

  return `
    <div class="tab-container">
      <!-- Executive Hero -->
      <div class="card card-padded">
        <div class="hero-flex-lg">
          <div class="stack-md" style="max-width:48rem;">
            <div class="row-wrap">
              <span class="tag-pill">Konsensus Keputusan Multi-Kriteria</span>
            </div>

            <div>
              <div class="font-mono" style="font-size:12px;text-transform:uppercase;">
                Rekomendasi Utama Toko Ulos Terbaik:
              </div>
              <h2 class="hero-winner-title">
                <span>${escapeHtml(best.name)}</span>
                <button type="button" id="btn-confetti" class="trophy-btn" title="Rayakan Pilihan Terbaik">
                  ${iconSvg('trophy', 18)}
                </button>
              </h2>
              <div class="font-mono" style="font-size:12px;font-weight:600;margin-top:4px;">
                ${best.agreement ? 'Peringkat #1 di SAW & AHP' : 'Peringkat #1 AHP'}
              </div>
            </div>

            <p class="recommendation-box">${escapeHtml(insight.executiveRecommendation)}</p>
          </div>

          <div class="stack-sm" style="flex-shrink:0;">
            <button type="button" id="btn-copy-rec" class="btn btn-dark">
              ${iconSvg(state.komparasiCopied ? 'check' : 'copy', 14)}
              <span>${state.komparasiCopied ? 'Tersalin ke Clipboard' : 'Salin Teks Keputusan'}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Dual Bar Chart -->
      <div class="card card-padded">
        <div class="hero-flex" style="padding-bottom:16px;border-bottom:1px solid var(--border-color);">
          <div>
            <h4 class="card-title">Visualisasi Perbandingan Skor: SAW vs AHP</h4>
            <p class="sub-desc">Grafik batang menyandingkan preferensi SAW dan AHP untuk seluruh toko ulos.</p>
          </div>
          <div class="chart-legend">
            <div class="row-gap"><span class="legend-swatch"></span><span>Skor SAW</span></div>
            <div class="row-gap"><span class="legend-swatch legend-swatch-gray"></span><span>Skor AHP</span></div>
          </div>
        </div>

        <div class="stack-lg" style="padding-top:20px;">
          ${items
            .map(
              (item) => `
            <div class="chart-item">
              <div class="chart-item-head">
                <div class="row-wrap">
                  <span class="font-mono" style="font-size:12px;font-weight:700;">${escapeHtml(item.code)}</span>
                  <span style="font-size:12px;font-weight:600;">${escapeHtml(item.name)}</span>
                  <span style="font-size:11px;">(${escapeHtml(item.location)})</span>
                </div>
                <div class="row-wrap font-mono" style="font-size:12px;font-weight:600;">
                  <span>SAW: ${item.sawScore.toFixed(4)} (#${item.sawRank})</span>
                  <span>•</span>
                  <span>AHP: ${item.ahpScore.toFixed(4)} (#${item.ahpRank})</span>
                </div>
              </div>
              <div class="stack-xs">
                <div class="chart-bar-row">
                  <span class="chart-bar-label">SAW</span>
                  <div class="bar-track bar-track-lg">
                    <div class="bar-fill" style="width:${Math.min(100, item.sawScore * 100)}%;"></div>
                  </div>
                </div>
                <div class="chart-bar-row">
                  <span class="chart-bar-label">AHP</span>
                  <div class="bar-track bar-track-lg">
                    <div class="bar-fill bar-fill-gray" style="width:${Math.min(100, item.ahpScore * 100)}%;"></div>
                  </div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <!-- Side-by-Side Comparison Table -->
      <div class="card">
        <div class="card-header card-header-row">
          <div>
            <h4 class="card-title">Tabel Matriks Komparasi Peringkat SAW vs AHP</h4>
            <p class="sub-desc">Evaluasi penyandingan urutan peringkat dan selisih (Δ Rank) antara kedua metode.</p>
          </div>
          <span class="font-mono" style="font-size:12px;">Δ Rank: Naik di AHP / Turun di AHP</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:56px;">Kode</th>
                <th style="min-width:200px;">Tempat Penjualan Ulos</th>
                <th class="cell-center cell-upper">Skor SAW</th>
                <th class="cell-center cell-upper" style="font-weight:700;">Rank SAW</th>
                <th class="cell-center cell-upper">Skor AHP</th>
                <th class="cell-center cell-upper" style="font-weight:700;">Rank AHP</th>
                <th class="cell-center" style="width:112px;">Pergeseran (Δ)</th>
                <th style="min-width:180px;">Status Keselarasan</th>
              </tr>
            </thead>
            <tbody>
              ${items
                .map((item) => {
                  const isConsensus = item.sawRank === item.ahpRank;
                  const isAhpHigher = item.rankDiff > 0;
                  const deltaBadge = isConsensus
                    ? `<span class="tag-chip font-mono" style="display:inline-flex;align-items:center;gap:4px;">${iconSvg('equal', 12)}<span>Tetap</span></span>`
                    : isAhpHigher
                    ? `<span class="tag-chip tag-emerald font-mono" style="display:inline-flex;align-items:center;gap:4px;">${iconSvg('arrow-up-right', 12)}<span>+${item.rankDiff} (Naik)</span></span>`
                    : `<span class="tag-chip tag-rose font-mono" style="display:inline-flex;align-items:center;gap:4px;">${iconSvg('arrow-down-right', 12)}<span>${item.rankDiff} (Turun)</span></span>`;

                  return `
                  <tr class="${item.isBestInBoth ? 'row-top1' : ''}">
                    <td class="font-mono" style="font-weight:700;">${escapeHtml(item.code)}</td>
                    <td>
                      <div style="font-weight:600;">${escapeHtml(item.name)}</div>
                      ${item.isBestInBoth ? '<span class="tag-chip tag-amber" style="margin-top:2px;font-family:var(--font-sans);text-transform:none;">Juara Mutlak Kedua Metode</span>' : ''}
                    </td>
                    <td class="cell-center font-mono" style="font-weight:600;">${item.sawScore.toFixed(4)}</td>
                    <td class="cell-center font-mono cell-upper" style="font-weight:700;">#${item.sawRank}</td>
                    <td class="cell-center font-mono" style="font-weight:600;">${item.ahpScore.toFixed(4)}</td>
                    <td class="cell-center font-mono cell-upper" style="font-weight:700;">#${item.ahpRank}</td>
                    <td class="cell-center">${deltaBadge}</td>
                    <td>
                      ${
                        isConsensus
                          ? `<span class="row-gap" style="font-weight:500;">${iconSvg('check-circle-2', 14)}<span>Peringkat Identik</span></span>`
                          : '<span style="font-size:11px;">Dipengaruhi pergeseran bobot kriteria</span>'
                      }
                    </td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Weight Comparison & Rank Movers -->
      <div class="grid-2-lg">
        <div class="card card-padded stack-lg">
          <div>
            <h4 class="card-title">Perbandingan Bobot Kriteria (SAW vs AHP)</h4>
            <p class="sub-desc">Melihat bagaimana matriks Saaty merealokasi bobot kriteria dibandingkan input awal SAW.</p>
          </div>
          <div class="stack-md">
            ${insight.weightComparison
              .map(
                (w) => `
              <div class="stack-xs">
                <div class="row-wrap" style="justify-content:space-between;font-size:12px;">
                  <span style="font-weight:500;">${escapeHtml(w.criterionCode)} - ${escapeHtml(w.criterionName)}</span>
                  <span class="font-mono">
                    SAW: <strong>${w.sawWeight.toFixed(2)}</strong> | AHP: <strong>${w.ahpWeight.toFixed(2)}</strong>
                  </span>
                </div>
                <div class="weight-dual-track">
                  <div class="bar-fill" style="width:${Math.min(100, w.sawWeight * 100)}%;" title="Bobot SAW: ${(w.sawWeight * 100).toFixed(1)}%"></div>
                  <div class="bar-fill bar-fill-gray" style="width:${Math.min(100, w.ahpWeight * 100)}%;" title="Bobot AHP: ${(w.ahpWeight * 100).toFixed(1)}%"></div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="card card-padded stack-lg">
          <div>
            <h4 class="card-title">Analisis Dinamika Pergeseran Peringkat</h4>
            <p class="sub-desc">Penjelasan mengapa toko tertentu naik atau turun saat diuji dengan matriks hierarki AHP.</p>
          </div>
          <div class="stack-md">
            ${
              insight.rankMovers.length === 0
                ? `<div class="formula-card benefit" style="flex-direction:row;align-items:center;gap:10px;font-size:12px;">
                    ${iconSvg('check-circle-2', 16)}
                    <span>Tidak ada pergeseran peringkat! Seluruh alternatif memiliki urutan yang persis sama antara metode SAW dan AHP.</span>
                  </div>`
                : insight.rankMovers
                    .map(
                      (m) => `
                  <div class="metric-box" style="text-align:left;padding:12px;" >
                    <div class="row-wrap" style="justify-content:space-between;font-size:12px;margin-bottom:6px;">
                      <span style="font-weight:600;">${escapeHtml(m.code)} - ${escapeHtml(m.alternativeName)}</span>
                      <span class="tag-chip ${m.direction === 'up' ? 'tag-emerald' : 'tag-rose'} font-mono">
                        ${m.direction === 'up' ? `Rank ${m.fromSaw} → Rank ${m.toAhp} (Naik)` : `Rank ${m.fromSaw} → Rank ${m.toAhp} (Turun)`}
                      </span>
                    </div>
                    <p class="desc-text" style="font-size:11px;">${escapeHtml(m.explanation)}</p>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

// ==========================================
// MODALS
// ==========================================
function renderModal(computed) {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;
  const isEditor = isEditorMode();

  if (!state.activeModal) {
    modalRoot.innerHTML = '';
    return;
  }

  if (state.activeModal === 'addCrit' && isEditor) {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop="true">
        <div class="modal-card">
          <div class="modal-header">
            <h4 class="section-title">Tambah Kriteria Baru</h4>
            <button type="button" class="icon-btn-plain" data-close-modal="true">✕</button>
          </div>
          <form id="form-add-crit" class="modal-body">
            <div class="form-field">
              <label class="form-label">Nama Kriteria</label>
              <input id="input-new-crit-name" type="text" required placeholder="Contoh: Ketersediaan Benang Sutra Emas" class="form-control" />
            </div>
            <div class="grid-2">
              <div class="form-field">
                <label class="form-label">Tipe Kriteria</label>
                <select id="input-new-crit-type" class="form-control">
                  <option value="benefit">Benefit (Max)</option>
                  <option value="cost">Cost (Min)</option>
                </select>
              </div>
              <div class="form-field">
                <label class="form-label">Bobot Relatif</label>
                <input id="input-new-crit-weight" type="number" step="0.05" min="0.01" max="1" value="0.15" class="form-control font-mono" />
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border-color);">
              <button type="button" class="btn btn-ghost" data-close-modal="true">Batal</button>
              <button type="submit" class="btn btn-primary">Simpan Kriteria</button>
            </div>
          </form>
        </div>
      </div>
    `;
    return;
  }

  if (state.activeModal === 'addAlt' && isEditor) {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop="true">
        <div class="modal-card">
          <div class="modal-header">
            <h4 class="section-title">Tambah Tempat Penjualan Ulos</h4>
            <button type="button" class="icon-btn-plain" data-close-modal="true">✕</button>
          </div>
          <form id="form-add-alt" class="modal-body">
            <div class="form-field">
              <label class="form-label">Nama Toko Ulos</label>
              <input id="input-new-alt-name" type="text" required placeholder="Contoh: Kios Ulos Marsada" class="form-control" />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border-color);">
              <button type="button" class="btn btn-ghost" data-close-modal="true">Batal</button>
              <button type="submit" class="btn btn-primary">Simpan Toko</button>
            </div>
          </form>
        </div>
      </div>
    `;
    return;
  }

  if (state.activeModal === 'share') {
    const viewerUrl = getViewerShareUrl();
    const editorUrl = getEditorShareUrl();
    modalRoot.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop="true">
        <div class="modal-card modal-card-lg">
          <div class="modal-header">
            <div class="row-gap">
              <div class="tag-chip tag-blue" style="padding:8px;border-radius:10px;">
                ${iconSvg('share-2', 18)}
              </div>
              <div>
                <h3 class="section-title">Pengelolaan Hak Akses &amp; Berbagi</h3>
                <p class="sub-desc">Atur izin akses Viewer &amp; Editor serta bagikan tautan web</p>
              </div>
            </div>
            <button type="button" class="icon-btn-plain" data-close-modal="true">${iconSvg('x', 18)}</button>
          </div>

          <div class="modal-body" style="max-height:76vh;">
            <div class="share-role-banner ${isEditor ? 'editor' : 'viewer'}">
              <div class="row-gap">
                <div class="pulse-dot ${isEditor ? 'editor' : 'viewer'}"></div>
                <div>
                  <span class="metric-label" style="display:block;">Status Sesi Anda</span>
                  <span style="font-size:13px;font-weight:700;display:flex;align-items:center;gap:6px;">
                    ${isEditor ? `${iconSvg('edit-3', 15, 'icon-emerald')} Editor (Akses Penuh Edit Data)` : `${iconSvg('lock', 15, 'icon-amber')} Viewer (Hanya Lihat / Terkunci)`}
                  </span>
                </div>
              </div>
              ${
                isEditor
                  ? '<button type="button" id="btn-switch-viewer" class="btn btn-outline">Keluar ke Mode Viewer</button>'
                  : ''
              }
            </div>

            <div class="stack-md">
              <h4 class="metric-label" style="font-weight:700;">Bagikan Tautan Web</h4>
              <div class="form-field">
                <label class="form-label" style="display:flex;justify-content:space-between;">
                  <span>Link Viewer (Hanya Melihat Data)</span>
                  <span class="icon-emerald" style="font-size:10px;font-weight:400;">Aman dibagikan ke umum</span>
                </label>
                <div class="row-gap">
                  <input type="text" readonly value="${escapeHtml(viewerUrl)}" class="form-control font-mono" style="flex:1;" />
                  <button type="button" class="btn btn-dark" style="padding:8px 12px;" data-copy-url="viewer">
                    ${iconSvg(state.shareCopiedType === 'viewer' ? 'check' : 'copy', 14)}
                    <span>${state.shareCopiedType === 'viewer' ? 'Tersalin!' : 'Salin Link'}</span>
                  </button>
                </div>
                <p class="sub-desc" style="font-size:11px;">Pengunjung yang membuka link ini tidak memiliki akses untuk menambah, merubah, atau menghapus data.</p>
              </div>

              ${
                isEditor
                  ? `
                <div class="form-field" style="padding-top:8px;border-top:1px solid var(--border-color);">
                  <label class="form-label" style="display:flex;justify-content:space-between;">
                    <span>Link Editor (Akses Pengeditan)</span>
                    <span class="icon-amber" style="font-size:10px;font-weight:600;">Link Rahasia Editor</span>
                  </label>
                  <div class="row-gap">
                    <input type="text" readonly value="${escapeHtml(editorUrl)}" class="form-control font-mono" style="flex:1;" />
                    <button type="button" class="btn btn-primary" style="padding:8px 12px;background:#d97706;" data-copy-url="editor">
                      ${iconSvg(state.shareCopiedType === 'editor' ? 'check' : 'copy', 14)}
                      <span>${state.shareCopiedType === 'editor' ? 'Tersalin!' : 'Salin Link Editor'}</span>
                    </button>
                  </div>
                  <p class="sub-desc" style="font-size:11px;">Pengunjung yang membuka tautan ini langsung otomatis menjadi Editor dengan hak pengeditan penuh.</p>
                </div>
              `
                  : ''
              }
            </div>

            ${
              !isEditor
                ? `
              <form id="form-unlock-editor" class="stack-sm" style="padding-top:12px;border-top:1px solid var(--border-color);">
                <h4 class="metric-label" style="font-weight:700;">Masuk ke Mode Editor</h4>
                <div class="form-field">
                  <label class="form-label">Masukkan PIN Editor</label>
                  <div class="row-gap">
                    <input id="input-unlock-pin" type="password" placeholder="Masukkan PIN (Default: 123456)" class="form-control" style="flex:1;" />
                    <button type="submit" class="btn btn-primary">Buka Akses Edit</button>
                  </div>
                  ${state.sharePinError ? `<p style="color:#e11d48;font-size:12px;margin:4px 0 0;">${escapeHtml(state.sharePinError)}</p>` : ''}
                  <p class="sub-desc" style="font-size:11px;">PIN Bawaan Pabrik: <code class="font-mono">123456</code></p>
                </div>
              </form>
            `
                : `
              <div class="stack-sm" style="padding-top:12px;border-top:1px solid var(--border-color);">
                <div style="display:flex;align-items:center;justify-content:space-between;">
                  <h4 class="metric-label" style="font-weight:700;">Keamanan Editor</h4>
                  <button type="button" id="btn-toggle-change-pin" class="btn btn-ghost" style="color:#b45309;padding:4px 8px;">
                    ${state.shareShowChangePin ? 'Batal Ubah PIN' : 'Ubah PIN Editor'}
                  </button>
                </div>
                ${
                  state.shareShowChangePin
                    ? `
                  <form id="form-change-pin" class="metric-box stack-sm" style="text-align:left;padding:14px;">
                    <div class="form-field">
                      <label class="form-label">PIN Lama</label>
                      <input id="input-old-pin" type="password" placeholder="PIN Lama (misal: 123456)" class="form-control" />
                    </div>
                    <div class="form-field">
                      <label class="form-label">PIN Baru</label>
                      <input id="input-new-pin" type="password" placeholder="PIN Baru minimal 4 karakter" class="form-control" />
                    </div>
                    <div class="form-field">
                      <label class="form-label">Konfirmasi PIN Baru</label>
                      <input id="input-confirm-pin" type="password" placeholder="Ketik ulang PIN Baru" class="form-control" />
                    </div>
                    ${
                      state.shareChangePinMsg
                        ? `<p style="font-size:12px;margin:0;color:${state.shareChangePinMsg.type === 'success' ? '#059669' : '#e11d48'};">${escapeHtml(state.shareChangePinMsg.text)}</p>`
                        : ''
                    }
                    <button type="submit" class="btn btn-dark" style="width:100%;">Simpan PIN Baru</button>
                  </form>
                `
                    : ''
                }
              </div>
            `
            }
          </div>

          <div class="modal-footer" style="justify-content:flex-end;">
            <button type="button" class="btn btn-outline" data-close-modal="true">Tutup</button>
          </div>
        </div>
      </div>
    `;
    return;
  }

  if (state.activeModal === 'export') {
    const { sawResult, ahpResult, comparison } = computed;
    modalRoot.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop="true">
        <div class="modal-card modal-card-xl">
          <div class="modal-header">
            <div class="row-gap" style="min-width:0;">
              ${iconSvg('file-text', 16)}
              <h3 class="card-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                Laporan Pengambilan Keputusan Pemilihan Tempat Penjualan Ulos
              </h3>
            </div>
            <button type="button" class="icon-btn-plain" data-close-modal="true">${iconSvg('x', 16)}</button>
          </div>

          <div class="modal-body">
            <div style="text-align:center;border-bottom:1px solid var(--border-color);padding-bottom:16px;" class="stack-xs">
              <h2 style="margin:0;font-size:15px;font-weight:700;text-transform:uppercase;">
                Laporan Analisis Perbandingan SAW dan AHP Tempat Penjualan Ulos di Pematangsiantar
              </h2>
              <p class="sub-desc">Integrasi Metode Simple Additive Weighting (SAW) &amp; Analytic Hierarchy Process (AHP)</p>
              <div class="font-mono" style="font-size:10px;">
                Tanggal Cetak: ${new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })}
              </div>
            </div>

            <div class="metric-box stack-sm" style="text-align:left;padding:14px;">
              <div class="font-mono" style="font-size:12px;font-weight:700;text-transform:uppercase;">Ringkasan Rekomendasi Utama:</div>
              <p class="desc-text">${escapeHtml(comparison.insight.executiveRecommendation)}</p>
              <div class="row-wrap font-mono" style="font-size:11px;">
                <span>Konsistensi AHP (CR): ${ahpResult.consistency.cr.toFixed(4)} (${ahpResult.consistency.isConsistent ? 'VALID' : 'TIDAK VALID'})</span>
                <span>•</span>
                <span>Tingkat Keselarasan: ${comparison.insight.consensusRate}%</span>
              </div>
            </div>

            <div class="stack-sm">
              <h4 class="card-title">Tabel Peringkat Lengkap Alternatif</h4>
              <div class="table-scroll table-elevated">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th style="width:56px;">Kode</th>
                      <th>Toko Ulos</th>
                      <th class="cell-center">Skor SAW</th>
                      <th class="cell-center">Rank SAW</th>
                      <th class="cell-center">Skor AHP</th>
                      <th class="cell-center" style="font-weight:700;">Rank AHP</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${comparison.items
                      .map(
                        (item) => `
                      <tr>
                        <td class="font-mono" style="font-weight:700;">${escapeHtml(item.code)}</td>
                        <td style="font-weight:500;">${escapeHtml(item.name)}</td>
                        <td class="cell-center font-mono">${item.sawScore.toFixed(4)}</td>
                        <td class="cell-center font-mono">#${item.sawRank}</td>
                        <td class="cell-center font-mono">${item.ahpScore.toFixed(4)}</td>
                        <td class="cell-center font-mono" style="font-weight:700;">#${item.ahpRank}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="stack-xs" style="font-size:11px;">
              <span style="font-weight:600;">Kriteria Evaluasi Terpakai:</span>
              <ul style="margin:0;padding-left:18px;line-height:1.6;">
                ${state.criteria
                  .map(
                    (c) => `
                  <li>
                    <strong>${escapeHtml(c.code)} (${escapeHtml(c.name)})</strong>: Sifat ${escapeHtml(c.type.toUpperCase())},
                    Bobot SAW ${((sawResult.normalizedWeights[c.id] ?? 0) * 100).toFixed(1)}%,
                    Bobot AHP ${((ahpResult.weights[c.id] ?? 0) * 100).toFixed(1)}%.
                  </li>
                `
                  )
                  .join('')}
              </ul>
            </div>
          </div>

          <div class="modal-footer">
            <div class="sub-desc">Format CSV Excel atau cetak langsung ke PDF.</div>
            <div class="row-gap">
              <button type="button" id="btn-download-csv" class="btn btn-outline">
                ${iconSvg('download', 14)}
                <span>CSV</span>
              </button>
              <button type="button" id="btn-print-pdf" class="btn btn-primary">
                ${iconSvg('printer', 14)}
                <span>Cetak / PDF</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}

// ==========================================
// TARGETED LIVE UPDATES (NO FOCUS LOSS)
// ==========================================
function updateDataTabMetricsInPlace() {
  const totalWeight = state.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  const totalEl = document.getElementById('total-saw-weight');
  if (totalEl) totalEl.textContent = totalWeight.toFixed(2);

  const statusEl = document.getElementById('total-saw-weight-status');
  if (statusEl) statusEl.innerHTML = getTotalWeightStatusHtml(totalWeight);

  const balanceBtn = document.getElementById('btn-balance-remaining-weights');
  if (balanceBtn) {
    const canBalance =
      Math.abs(totalWeight - 1) > 0.001 &&
      state.criteria.every((c) => (Number(c.weight) || 0) <= 1) &&
      (state.lockedCritIds.length > 0 || Boolean(state.lastEditedCritId));
    balanceBtn.style.display = canBalance ? '' : 'none';
  }

  state.criteria.forEach((c) => {
    const info = getWeightDisplayInfo(c, state.criteria);
    const pctEl = document.querySelector(`[data-prop-pct="${CSS.escape(c.id)}"]`);
    const barEl = document.querySelector(`[data-prop-bar="${CSS.escape(c.id)}"]`);
    const effEl = document.querySelector(`[data-prop-eff="${CSS.escape(c.id)}"]`);
    if (pctEl) pctEl.textContent = formatPercentDisplay(info.primaryPct);
    if (barEl) barEl.style.width = `${Math.min(100, info.primaryPct)}%`;
    if (effEl) {
      if (info.showEffectiveHint) {
        effEl.textContent = `Efektif: ${formatPercentDisplay(info.effectivePct)}`;
        effEl.style.display = '';
      } else {
        effEl.style.display = 'none';
      }
    }
  });
}

function updateAhpLiveResultsInPlace(ahpResult) {
  renderSidebarAndHeader(ahpResult.consistency);

  const consCard = document.getElementById('ahp-consistency-card');
  if (consCard) {
    consCard.className = `card card-padded ${ahpResult.consistency.isConsistent ? 'formula-card benefit' : 'formula-card cost'}`;
    consCard.innerHTML = renderAhpConsistencyCardHtml(ahpResult.consistency);
  }

  for (let i = 0; i < state.criteria.length; i++) {
    for (let j = 0; j < state.criteria.length; j++) {
      if (i > j) {
        const el = document.querySelector(`[data-ahp-recip="${i}-${j}"]`);
        if (el) el.textContent = (ahpResult.matrix[i]?.[j] ?? 1).toFixed(4);
      }
    }
    const colSumEl = document.querySelector(`[data-ahp-colsum="${i}"]`);
    if (colSumEl) colSumEl.textContent = (ahpResult.columnSums[i] ?? 0).toFixed(4);
  }

  const normBody = document.getElementById('ahp-norm-table-body');
  if (normBody) normBody.innerHTML = renderAhpNormCriteriaRows(ahpResult);

  const activeCrit = state.criteria.find((c) => c.id === state.selectedAhpAltCritId) || state.criteria[0];
  if (activeCrit) {
    const altMat = ahpResult.alternativeMatrices[activeCrit.id] || [];
    const altColSums = ahpResult.alternativeColumnSums[activeCrit.id] || [];
    const altEig = ahpResult.alternativeLocalPriorities[activeCrit.id] || [];

    for (let i = 0; i < state.alternatives.length; i++) {
      for (let j = 0; j < state.alternatives.length; j++) {
        if (i > j) {
          const el = document.querySelector(`[data-alt-recip="${i}-${j}"]`);
          if (el) el.textContent = (altMat[i]?.[j] ?? 1).toFixed(4);
        }
      }
      const eigEl = document.querySelector(`[data-alt-eig="${i}"]`);
      if (eigEl) eigEl.textContent = (altEig[i] ?? 0).toFixed(4);

      const colEl = document.querySelector(`[data-alt-colsum="${i}"]`);
      if (colEl) colEl.textContent = (altColSums[i] ?? 0).toFixed(4);
    }

    const altNormBody = document.getElementById('ahp-alt-norm-body');
    if (altNormBody) altNormBody.innerHTML = renderAhpAltNormRows(ahpResult, activeCrit.id);

    const altCons = document.getElementById('ahp-alt-consistency');
    if (altCons) altCons.innerHTML = renderAhpAltConsistencyHtml(ahpResult, activeCrit);
  }

  const stage3 = document.getElementById('ahp-stage3-section');
  if (stage3) stage3.innerHTML = renderAhpStage3Html(ahpResult);
}

// ==========================================
// MAIN RENDER & EVENT DELEGATION
// ==========================================
function renderApp() {
  const computed = getComputed();
  renderSidebarAndHeader(computed.ahpResult.consistency);

  const main = document.getElementById('main-content');
  if (main) {
    if (state.activeTab === 'data') {
      main.innerHTML = renderDataTab();
    } else if (state.activeTab === 'saw') {
      main.innerHTML = renderSawTab(computed.sawResult);
    } else if (state.activeTab === 'ahp') {
      main.innerHTML = renderAhpTab(computed.ahpResult);
    } else {
      main.innerHTML = renderKomparasiTab(computed.comparison);
    }
  }

  renderModal(computed);
}

function downloadCsv(computed) {
  const { comparison } = computed;
  const headers = [
    'Kode',
    'Nama Toko Ulos',
    ...state.criteria.map((c) => `${c.code}_${c.name.replace(/,/g, '')}`),
    'Skor_SAW',
    'Rank_SAW',
    'Skor_AHP',
    'Rank_AHP',
    'Delta_Rank',
  ];

  const rows = comparison.items.map((item) => {
    const alt = state.alternatives.find((a) => a.id === item.alternativeId);
    const critScores = state.criteria.map((c) => alt?.scores[c.id] ?? 0);
    return [
      item.code,
      `"${item.name}"`,
      ...critScores,
      item.sawScore.toFixed(4),
      item.sawRank,
      item.ahpScore.toFixed(4),
      item.ahpRank,
      item.rankDiff,
    ].join(',');
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const link = document.createElement('a');
  link.setAttribute('href', encodeURI(csvContent));
  link.setAttribute('download', `SPK_Pemilihan_Toko_Ulos_Pematangsiantar_${Date.now()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => {
      fallbackCopy(text);
    });
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  document.body.removeChild(area);
}

function setMobileDrawer(open) {
  const drawer = document.getElementById('mobile-drawer');
  if (!drawer) return;
  drawer.classList.toggle('hidden', !open);
  drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function handleResetAllData() {
  if (!isEditorMode()) return;
  if (window.confirm('Kembalikan seluruh data alternatif dan kriteria ke preset asli Sumatera Utara?')) {
    state.criteria = structuredClone(DEFAULT_CRITERIA);
    state.alternatives = structuredClone(DEFAULT_ALTERNATIVES);
    state.ahpMatrix = sanitizePairwiseMatrix(DEFAULT_AHP_MATRIX, DEFAULT_CRITERIA.length);
    state.altPairwiseMatrices = {};
    localStorage.removeItem(STORAGE_KEYS.CRITERIA);
    localStorage.removeItem(STORAGE_KEYS.ALTERNATIVES);
    localStorage.removeItem(STORAGE_KEYS.AHP_MATRIX);
    localStorage.removeItem(STORAGE_KEYS.ALT_MATRICES);
    renderApp();
  }
}

function bindEvents() {
  // Static header & sidebar controls
  document.getElementById('btn-open-mobile-menu')?.addEventListener('click', () => setMobileDrawer(true));
  document.getElementById('btn-close-mobile-menu')?.addEventListener('click', () => setMobileDrawer(false));
  document.getElementById('mobile-drawer-backdrop')?.addEventListener('click', () => setMobileDrawer(false));

  document.getElementById('btn-reset-desktop')?.addEventListener('click', handleResetAllData);
  document.getElementById('btn-reset-mobile')?.addEventListener('click', () => {
    setMobileDrawer(false);
    handleResetAllData();
  });

  document.getElementById('btn-role-status')?.addEventListener('click', () => {
    state.sharePinError = '';
    state.shareChangePinMsg = null;
    state.activeModal = 'share';
    renderModal(getComputed());
  });

  document.getElementById('btn-open-share')?.addEventListener('click', () => {
    state.sharePinError = '';
    state.shareChangePinMsg = null;
    state.activeModal = 'share';
    renderModal(getComputed());
  });

  document.getElementById('btn-open-export')?.addEventListener('click', () => {
    state.activeModal = 'export';
    renderModal(getComputed());
  });

  document.getElementById('btn-toggle-dark')?.addEventListener('click', () => {
    state.isDarkMode = !state.isDarkMode;
    applyDarkMode();
    renderSidebarAndHeader(getComputed().ahpResult.consistency);
  });

  // Global Click Delegation
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Navigation buttons
    const navBtn = target.closest('[data-nav-tab]');
    if (navBtn) {
      state.activeTab = navBtn.getAttribute('data-nav-tab');
      setMobileDrawer(false);
      renderApp();
      return;
    }

    // Close modal
    if (target.closest('[data-close-modal]') || target.matches('[data-modal-backdrop="true"]')) {
      state.activeModal = null;
      renderModal(getComputed());
      return;
    }

    // Data tab actions
    const toggleLockBtn = target.closest('[data-toggle-crit-lock]');
    if (toggleLockBtn && isEditorMode()) {
      const id = toggleLockBtn.getAttribute('data-toggle-crit-lock');
      if (id) {
        if (state.lockedCritIds.includes(id)) {
          state.lockedCritIds = state.lockedCritIds.filter((x) => x !== id);
        } else {
          state.lockedCritIds = [...state.lockedCritIds, id];
        }
        renderApp();
      }
      return;
    }

    if (target.closest('#btn-balance-remaining-weights') && isEditorMode()) {
      const pinnedIds = [...state.lockedCritIds];
      if (state.lastEditedCritId && !pinnedIds.includes(state.lastEditedCritId)) {
        pinnedIds.push(state.lastEditedCritId);
      }
      state.criteria = normalizeCriteriaWeightsExact(state.criteria, pinnedIds);
      persistAllData();
      renderApp();
      return;
    }

    if (target.closest('#btn-normalize-weights') && isEditorMode()) {
      const total = state.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
      if (total > 0) {
        state.criteria = normalizeCriteriaWeightsExact(state.criteria, state.lockedCritIds);
        persistAllData();
        renderApp();
      }
      return;
    }

    if (target.closest('#btn-open-add-crit') && isEditorMode()) {
      state.activeModal = 'addCrit';
      renderModal(getComputed());
      return;
    }

    if (target.closest('#btn-open-add-alt') && isEditorMode()) {
      state.activeModal = 'addAlt';
      renderModal(getComputed());
      return;
    }

    const delCritBtn = target.closest('[data-del-crit]');
    if (delCritBtn && isEditorMode() && state.criteria.length > 2) {
      const id = delCritBtn.getAttribute('data-del-crit');
      const idx = state.criteria.findIndex((c) => c.id === id);
      if (idx !== -1) {
        state.criteria = state.criteria.filter((c) => c.id !== id);
        state.ahpMatrix = state.ahpMatrix
          .filter((_, i) => i !== idx)
          .map((row) => row.filter((_, j) => j !== idx));
        persistAllData();
        renderApp();
      }
      return;
    }

    const delAltBtn = target.closest('[data-del-alt]');
    if (delAltBtn && isEditorMode() && state.alternatives.length > 2) {
      const id = delAltBtn.getAttribute('data-del-alt');
      state.alternatives = state.alternatives.filter((a) => a.id !== id);
      persistAllData();
      renderApp();
      return;
    }

    // SAW expand/collapse
    const sawExpandBtn = target.closest('[data-saw-expand]');
    if (sawExpandBtn) {
      const id = sawExpandBtn.getAttribute('data-saw-expand');
      state.expandedSawAltId = state.expandedSawAltId === id ? null : id;
      renderApp();
      return;
    }

    // AHP actions
    if (target.closest('#btn-reset-ahp') && isEditorMode()) {
      state.ahpMatrix = sanitizePairwiseMatrix(DEFAULT_AHP_MATRIX, state.criteria.length);
      state.altPairwiseMatrices = {};
      localStorage.removeItem(STORAGE_KEYS.ALT_MATRICES);
      persistAllData();
      renderApp();
      return;
    }

    const ahpTabBtn = target.closest('[data-ahp-crit-tab]');
    if (ahpTabBtn) {
      state.selectedAhpAltCritId = ahpTabBtn.getAttribute('data-ahp-crit-tab');
      renderApp();
      return;
    }

    // Komparasi actions
    if (target.closest('#btn-confetti')) {
      fireConfetti();
      return;
    }

    if (target.closest('#btn-copy-rec')) {
      const { comparison } = getComputed();
      copyText(comparison.insight.executiveRecommendation).then(() => {
        state.komparasiCopied = true;
        renderApp();
        setTimeout(() => {
          state.komparasiCopied = false;
          if (state.activeTab === 'komparasi') renderApp();
        }, 2000);
      });
      return;
    }

    // Share modal actions
    const copyUrlBtn = target.closest('[data-copy-url]');
    if (copyUrlBtn) {
      const type = copyUrlBtn.getAttribute('data-copy-url');
      const url = type === 'viewer' ? getViewerShareUrl() : getEditorShareUrl();
      copyText(url).then(() => {
        state.shareCopiedType = type;
        renderModal(getComputed());
        setTimeout(() => {
          state.shareCopiedType = null;
          if (state.activeModal === 'share') renderModal(getComputed());
        }, 2500);
      });
      return;
    }

    if (target.closest('#btn-switch-viewer')) {
      switchToViewer();
      renderApp();
      return;
    }

    if (target.closest('#btn-toggle-change-pin')) {
      state.shareShowChangePin = !state.shareShowChangePin;
      state.shareChangePinMsg = null;
      renderModal(getComputed());
      return;
    }

    // Export modal actions
    if (target.closest('#btn-download-csv')) {
      downloadCsv(getComputed());
      return;
    }

    if (target.closest('#btn-print-pdf')) {
      window.print();
    }
  });

  // Input Delegation (preserves focus during typing)
  document.addEventListener('input', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!isEditorMode()) return;

    const critNameId = target.getAttribute('data-crit-name');
    if (critNameId) {
      state.criteria = state.criteria.map((c) => (c.id === critNameId ? { ...c, name: target.value } : c));
      persistAllData();
      const colNameEl = document.querySelector(`[data-crit-col-name="${CSS.escape(critNameId)}"]`);
      if (colNameEl) colNameEl.textContent = target.value;
      return;
    }

    const critWeightId = target.getAttribute('data-crit-weight');
    if (critWeightId) {
      const val = parseWeightInput(target.value);
      state.lastEditedCritId = critWeightId;
      state.criteria = state.criteria.map((c) =>
        c.id === critWeightId ? { ...c, weight: val } : c
      );
      persistAllData();
      updateDataTabMetricsInPlace();
      return;
    }

    const altNameId = target.getAttribute('data-alt-name');
    if (altNameId) {
      state.alternatives = state.alternatives.map((a) => (a.id === altNameId ? { ...a, name: target.value } : a));
      persistAllData();
      return;
    }

    const altScoreKey = target.getAttribute('data-alt-score');
    if (altScoreKey) {
      const [altId, critId] = altScoreKey.split('|');
      const crit = state.criteria.find((c) => c.id === critId);
      const val = parseScoreInput(target.value, crit);
      state.alternatives = state.alternatives.map((a) =>
        a.id === altId ? { ...a, scores: { ...a.scores, [critId]: val } } : a
      );
      persistAllData();
      return;
    }

    const ahpCellKey = target.getAttribute('data-ahp-cell');
    if (ahpCellKey) {
      const [iStr, jStr] = ahpCellKey.split('|');
      const val = parseFloat(target.value);
      state.ahpMatrix = updatePairwiseCell(state.ahpMatrix, Number(iStr), Number(jStr), Number.isNaN(val) || val <= 0 ? 1 : val);
      persistAllData();
      updateAhpLiveResultsInPlace(getComputed().ahpResult);
      return;
    }

    const altCellKey = target.getAttribute('data-alt-cell');
    if (altCellKey) {
      const [critId, iStr, jStr] = altCellKey.split('|');
      const val = parseFloat(target.value);
      state.altPairwiseMatrices = updateAlternativePairwiseCell(
        state.altPairwiseMatrices,
        critId,
        Number(iStr),
        Number(jStr),
        Number.isNaN(val) || val <= 0 ? 1 : val
      );
      persistAllData();
      updateAhpLiveResultsInPlace(getComputed().ahpResult);
    }
  });

  // Format C1 thousands & SAW weight display on blur
  document.addEventListener('focusout', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!isEditorMode()) return;

    const critWeightId = target.getAttribute('data-crit-weight');
    if (critWeightId) {
      const val = parseWeightInput(target.value);
      target.value = formatWeightInputValue(val);
      return;
    }

    const altScoreKey = target.getAttribute('data-alt-score');
    if (altScoreKey) {
      const [, critId] = altScoreKey.split('|');
      const crit = state.criteria.find((c) => c.id === critId);
      if (isThousandsCriterion(crit)) {
        const val = parseScoreInput(target.value, crit);
        target.value = formatScoreDisplay(val, crit);
      }
    }
  });

  // Select change delegation
  document.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (!isEditorMode()) return;

    const critTypeId = target.getAttribute('data-crit-type');
    if (critTypeId) {
      state.criteria = state.criteria.map((c) => (c.id === critTypeId ? { ...c, type: target.value } : c));
      persistAllData();
      const colTypeEl = document.querySelector(`[data-crit-col-type="${CSS.escape(critTypeId)}"]`);
      if (colTypeEl) colTypeEl.textContent = target.value;
    }
  });

  // Form submissions inside modals
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;

    if (form.id === 'form-add-crit') {
      e.preventDefault();
      if (!isEditorMode()) return;
      const name = document.getElementById('input-new-crit-name')?.value.trim();
      const type = document.getElementById('input-new-crit-type')?.value || 'benefit';
      const weightVal = parseFloat(document.getElementById('input-new-crit-weight')?.value || '0.1');
      if (!name) return;

      const newCrit = {
        id: `c_${Date.now()}`,
        code: `C${state.criteria.length + 1}`,
        name,
        type,
        weight: Number.isNaN(weightVal) ? 0.1 : weightVal,
        description: '',
        unit: '',
      };

      state.criteria.push(newCrit);
      const prevLen = state.ahpMatrix.length;
      const nextLen = prevLen + 1;
      const nextMat = [];
      for (let i = 0; i < nextLen; i++) {
        nextMat[i] = [];
        for (let j = 0; j < nextLen; j++) {
          nextMat[i][j] = i === j ? 1 : i < prevLen && j < prevLen ? state.ahpMatrix[i][j] : 1;
        }
      }
      state.ahpMatrix = nextMat;
      state.activeModal = null;
      persistAllData();
      renderApp();
      return;
    }

    if (form.id === 'form-add-alt') {
      e.preventDefault();
      if (!isEditorMode()) return;
      const name = document.getElementById('input-new-alt-name')?.value.trim();
      if (!name) return;

      const initialScores = {};
      state.criteria.forEach((c) => {
        initialScores[c.id] = 75;
      });

      state.alternatives.push({
        id: `a_${Date.now()}`,
        code: `A${state.alternatives.length + 1}`,
        name,
        location: 'Kota Pematangsiantar',
        description: '',
        scores: initialScores,
      });

      state.activeModal = null;
      persistAllData();
      renderApp();
      return;
    }

    if (form.id === 'form-unlock-editor') {
      e.preventDefault();
      const inputPin = document.getElementById('input-unlock-pin')?.value || '';
      if (switchRoleWithPin(inputPin)) {
        state.sharePinError = '';
        renderApp();
      } else {
        state.sharePinError = 'PIN salah! Silakan coba lagi (PIN default: 123456).';
        renderModal(getComputed());
      }
      return;
    }

    if (form.id === 'form-change-pin') {
      e.preventDefault();
      const oldPin = document.getElementById('input-old-pin')?.value || '';
      const newPin = document.getElementById('input-new-pin')?.value || '';
      const confirmPin = document.getElementById('input-confirm-pin')?.value || '';

      if (newPin !== confirmPin) {
        state.shareChangePinMsg = { type: 'error', text: 'Konfirmasi PIN baru tidak cocok!' };
        renderModal(getComputed());
        return;
      }

      const res = changePin(oldPin, newPin);
      state.shareChangePinMsg = { type: res.success ? 'success' : 'error', text: res.message };
      renderModal(getComputed());
      if (res.success) {
        setTimeout(() => {
          state.shareShowChangePin = false;
          state.shareChangePinMsg = null;
          if (state.activeModal === 'share') renderModal(getComputed());
        }, 2000);
      }
    }
  });
}

// Initialize application
migrateStoreOrderIfNeeded();
initAccess();
applyDarkMode();
hydrateStaticIcons();
bindEvents();
renderApp();
