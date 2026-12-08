// Ilustrasi SVG inline untuk antarmuka PharmaTrace (tanpa aset eksternal).

export function logoMark(size = 36) {
  return `<svg class="logo-mark" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M24 3 42 13.5v21L24 45 6 34.5v-21z" fill="#0d6276"/>
    <rect x="20.5" y="13" width="7" height="22" rx="2" fill="#fff"/>
    <rect x="13" y="20.5" width="22" height="7" rx="2" fill="#fff"/>
    <circle class="logo-core" cx="24" cy="24" r="2.6" fill="#8fdccf"/>
  </svg>`;
}

// Ikon garis sederhana (24x24, dipusatkan di 0,0) untuk tiap stasiun.
const STATION_ICONS = {
  manufacturer: "M-9 9V-2l5 3v-3l5 3v-7h3v7l5 3V9z M-5 5h2 M1 5h2",
  distributor: "M-10 4V-5h11v9 M1-2h5l3 4v2H1 M-10 4h20 M-6 7a2 2 0 1 0 0.01 0 M6 7a2 2 0 1 0 0.01 0",
  warehouse: "M-10 9V-2l10-7 10 7V9 M-5 9V1h10v8 M-5 4h10",
  pharmacy: "M-9 9V-8h18V9 M-2-4h4v3h3v4h-3v3h-4V3h-3v-4h3z",
};

const STATIONS = [
  { x: 50, label: "Produsen", role: "manufacturer" },
  { x: 170, label: "Distributor", role: "distributor" },
  { x: 290, label: "Gudang", role: "warehouse" },
  { x: 410, label: "Apotek / RS", role: "pharmacy" },
];

/** Ilustrasi alur distribusi: paket berpindah antarstasiun, tiap serah terima tercatat. */
export function supplyChainArt() {
  const stations = STATIONS.map(
    (station, index) => `
      <g class="station st-${index + 1} role-${station.role}" transform="translate(${station.x} 92)">
        <circle class="st-halo" r="34"/>
        <circle class="st-bg" r="26"/>
        <path class="st-icon" d="${STATION_ICONS[station.role]}"/>
        <text class="st-label" y="52" text-anchor="middle">${station.label}</text>
        <g class="st-chip" transform="translate(0 74)">
          <rect x="-38" y="-11" width="76" height="22" rx="11"/>
          <path d="M-28 0l3 3 6-6"/>
          <text x="-14" y="4">Tercatat</text>
        </g>
      </g>`,
  ).join("");

  return `<svg class="chain-art" viewBox="0 0 460 190" role="img" aria-label="Ilustrasi paket obat berpindah dari produsen, distributor, gudang, sampai apotek atau rumah sakit; setiap serah terima tercatat">
    <line class="track-base" x1="50" y1="92" x2="410" y2="92"/>
    <rect class="track-fill" x="50" y="90" width="360" height="4" rx="2"/>
    ${stations}
    <g class="parcel">
      <g transform="translate(50 46)">
        <ellipse class="parcel-shadow" cx="0" cy="17" rx="11" ry="2.5"/>
        <rect class="parcel-box" x="-12" y="-11" width="24" height="22" rx="4"/>
        <path class="parcel-tape" d="M0-11V11 M-12-3H12"/>
      </g>
    </g>
  </svg>`;
}

export function emptyBoxArt() {
  return `<svg class="empty-art" width="120" height="96" viewBox="0 0 120 96" aria-hidden="true">
    <ellipse cx="60" cy="86" rx="40" ry="5" fill="#e3e8ed"/>
    <path d="M24 34 60 20l36 14v36L60 84 24 70z" fill="#fff" stroke="#b8c4cf" stroke-width="2" stroke-linejoin="round"/>
    <path d="M24 34l36 14 36-14M60 48v36" fill="none" stroke="#b8c4cf" stroke-width="2" stroke-linejoin="round"/>
    <path class="empty-lid" d="M24 34 12 22l36-14 12 12" fill="#eef3f7" stroke="#b8c4cf" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
}

export function resultIcon(matched) {
  return matched
    ? `<svg class="result-icon is-ok" width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"/><path d="M13 22.5l6 6 12-13"/></svg>`
    : `<svg class="result-icon is-bad" width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"/><path d="M15 15l14 14M29 15 15 29"/></svg>`;
}
