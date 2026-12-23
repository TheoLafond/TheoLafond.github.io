"use strict";

const API_URL = "https://api.open-meteo.com/v1/dwd-icon";
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const LEVELS = [1000, 950, 900, 850, 800, 700, 600, 500];
const PROFILE_HEIGHTS = [120, 550, 1000, 1450, 1950, 3000, 4200, 5600];
const CHART_WIDTH = 1000;
const NS = "http://www.w3.org/2000/svg";

const els = {
  form: document.getElementById("search-form"),
  input: document.getElementById("location-input"),
  suggestions: document.getElementById("suggestions"),
  name: document.getElementById("place-name"),
  coordinates: document.getElementById("place-coordinates"),
  status: document.getElementById("status-banner"),
  statusMessage: document.getElementById("status-message"),
  refresh: document.getElementById("refresh-button"),
  conditions: document.getElementById("conditions"),
  selectedTime: document.getElementById("selected-time"),
  selectedTemperature: document.getElementById("selected-temperature"),
  selectedWind: document.getElementById("selected-wind"),
  selectedSolar: document.getElementById("selected-solar"),
  selectedCape: document.getElementById("selected-cape"),
  surface: document.getElementById("surface-chart"),
  stability: document.getElementById("stability-chart"),
  profile: document.getElementById("profile-chart"),
  wind: document.getElementById("wind-chart"),
  metrics: document.getElementById("daily-metrics"),
  profileReadout: document.getElementById("profile-readout"),
};

let place = {
  name: new URLSearchParams(location.search).get("place") || "Lumbin",
  latitude: numberParam("lat", 45.31),
  longitude: numberParam("lon", 5.92),
  elevation: null,
};
let forecast = null;
let selectedIndex = 0;
let requestId = 0;

function numberParam(key, fallback) {
  const value = new URLSearchParams(location.search).get(key);
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= -180 && parsed <= 180 ? parsed : fallback;
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function fmt(value, digits = 0) {
  return finite(value) ? value.toFixed(digits) : "—";
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function setStatus(message, state) {
  els.status.className = `status-banner ${state || ""}`;
  els.statusMessage.textContent = message;
}

function localDate(value) {
  return value.slice(0, 10);
}

function hourLabel(value) {
  return value.slice(11, 16);
}

function dayLabel(value, includeYear = false) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "short", day: "numeric", month: "short", ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

function xAt(index, count, left, right) {
  return count < 2 ? (left + right) / 2 : left + (index / (count - 1)) * (right - left);
}

function svgShell(height, title, description, body) {
  return `<svg viewBox="0 0 ${CHART_WIDTH} ${height}" role="img" aria-label="${esc(title)}">
    <title>${esc(title)}</title><desc>${esc(description)}</desc>${body}</svg>`;
}

function linePath(values, xFn, yFn) {
  let path = "";
  let open = false;
  values.forEach((value, i) => {
    if (!finite(value)) {
      open = false;
      return;
    }
    path += `${open ? "L" : "M"}${xFn(i).toFixed(1)},${yFn(value, i).toFixed(1)} `;
    open = true;
  });
  return path.trim();
}

function hourCoordinates(count, left, right, yTop, yBottom) {
  const parts = [];
  for (let i = 0; i < count; i += 1) {
    const time = forecast.hourly.time[i];
    if (hourLabel(time) === "00:00" || hourLabel(time) === "06:00" || hourLabel(time) === "12:00" || hourLabel(time) === "18:00") {
      const x = xAt(i, count, left, right);
      parts.push(`<line class="chart-grid" x1="${x}" y1="${yTop}" x2="${x}" y2="${yBottom}"/>`);
      parts.push(`<text class="chart-axis" x="${x}" y="${yBottom + 18}" text-anchor="middle">${hourLabel(time).slice(0, 2)}</text>`);
      if (hourLabel(time) === "00:00") {
        parts.push(`<text class="chart-axis chart-axis-strong" x="${x + 5}" y="${yBottom + 34}">${esc(dayLabel(localDate(time)))}</text>`);
      }
    }
  }
  return parts.join("");
}

function daylightBands(count, left, right, top, bottom) {
  const { daily } = forecast;
  if (!daily || !Array.isArray(daily.sunrise) || !Array.isArray(daily.sunset)) return "";
  const bands = [];
  daily.time.forEach((date, dayIndex) => {
    const startText = daily.sunrise[dayIndex];
    const endText = daily.sunset[dayIndex];
    if (!startText || !endText) return;
    const start = forecast.hourly.time.findIndex((time) => time >= startText);
    const end = forecast.hourly.time.findIndex((time) => time > endText);
    if (start < 0) return;
    const endIndex = end < 0 ? count - 1 : end;
    const x1 = xAt(start, count, left, right);
    const x2 = xAt(endIndex, count, left, right);
    bands.push(`<rect class="chart-daylight" x="${x1}" y="${top}" width="${Math.max(0, x2 - x1)}" height="${bottom - top}"/>`);
  });
  return bands.join("");
}

function renderSurface() {
  const h = forecast.hourly;
  const count = h.time.length;
  const left = 55;
  const right = 976;
  const top = 11;
  const mid = 104;
  const bottom = 190;
  const x = (i) => xAt(i, count, left, right);
  const maxWind = Math.max(25, ...h.wind_speed_80m.filter(finite));
  const maxTemp = Math.max(10, ...h.temperature_2m.filter(finite));
  const minTemp = Math.min(0, ...h.dew_point_2m.filter(finite));
  const windY = (value) => mid - Math.min(value, maxWind) / maxWind * (mid - top - 8);
  const tempY = (value) => bottom - (value - minTemp) / Math.max(8, maxTemp - minTemp) * (bottom - mid - 12);
  const bars = h.precipitation.map((value, i) => {
    if (!finite(value) || value <= 0) return "";
    const height = Math.min(27, value * 34);
    return `<rect x="${x(i) - 3.2}" y="${bottom - height}" width="6.4" height="${height}" rx="2" fill="#7898df" opacity=".8"/>`;
  }).join("");
  const grid = [0, .5, 1].map((fraction) => {
    const y1 = top + fraction * (mid - top);
    const y2 = mid + fraction * (bottom - mid);
    const windValue = Math.round(maxWind * (1 - fraction));
    const tempValue = Math.round(maxTemp - fraction * (maxTemp - minTemp));
    return `<line class="chart-grid" x1="${left}" y1="${y1}" x2="${right}" y2="${y1}"/>
      <text class="chart-axis" x="${left - 9}" y="${y1 + 3}" text-anchor="end">${windValue}</text>
      <line class="chart-grid" x1="${left}" y1="${y2}" x2="${right}" y2="${y2}"/>
      <text class="chart-axis" x="${left - 9}" y="${y2 + 3}" text-anchor="end">${tempValue}°</text>`;
  }).join("");
  const body = `
    <defs><clipPath id="surface-clip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>
    ${daylightBands(count, left, right, top, bottom)}
    ${grid}${hourCoordinates(count, left, right, top, bottom)}
    <text class="chart-label" x="8" y="51">VENT</text><text class="chart-axis" x="8" y="64">km/h</text>
    <text class="chart-label" x="8" y="176">T° / PLUIE</text><text class="chart-axis" x="8" y="189">°C · mm</text>
    <g clip-path="url(#surface-clip)">
      ${bars}
      <path class="chart-line" d="${linePath(h.wind_speed_80m, x, windY)}" stroke="#a3bf50" stroke-width="2.4"/>
      <path class="chart-line" d="${linePath(h.wind_speed_10m, x, windY)}" stroke="#44835d" stroke-width="2.1"/>
      <path class="chart-line" d="${linePath(h.temperature_2m, x, tempY)}" stroke="#ea795c" stroke-width="2.5"/>
      <path class="chart-line" d="${linePath(h.dew_point_2m, x, tempY)}" stroke="#9d7bb5" stroke-width="2"/>
      <line class="chart-cursor cursor-line" x1="${x(selectedIndex)}" y1="${top}" x2="${x(selectedIndex)}" y2="${bottom}"/>
      <circle class="chart-point cursor-temp" cx="${x(selectedIndex)}" cy="${tempY(h.temperature_2m[selectedIndex] || 0)}" r="4" fill="#ea795c"/>
      <rect class="chart-hit" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" data-chart="surface"/>
    </g>
    <text class="chart-axis" x="${right}" y="${top + 9}" text-anchor="end">80 m</text>
    <text class="chart-axis" x="${right}" y="${mid + 12}" text-anchor="end">10 m</text>`;
  els.surface.innerHTML = svgShell(238, "Vent, température et précipitations sur 48 heures", "Prévision horaire ICON-D2 à 10 et 80 mètres, température à deux mètres, point de rosée et précipitations.", body);
}

function renderStability() {
  const h = forecast.hourly;
  const count = h.time.length;
  const left = 55;
  const right = 976;
  const top = 10;
  const bottom = 125;
  const x = (i) => xAt(i, count, left, right);
  const maxSolar = Math.max(300, ...h.shortwave_radiation.filter(finite));
  const maxCape = Math.max(100, ...h.cape.filter(finite));
  const solarY = (value) => bottom - Math.max(0, value) / maxSolar * (bottom - top);
  const capeY = (value) => bottom - Math.min(Math.max(0, value), maxCape) / maxCape * (bottom - top);
  const bars = h.shortwave_radiation.map((value, i) => {
    if (!finite(value) || value < 10) return "";
    const barHeight = (value / maxSolar) * (bottom - top);
    return `<rect x="${x(i) - 4}" y="${bottom - barHeight}" width="8" height="${barHeight}" rx="2" fill="#dfbd5e" opacity=".34"/>`;
  }).join("");
  const grid = [0, .5, 1].map((fraction) => {
    const y = top + fraction * (bottom - top);
    return `<line class="chart-grid" x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>
      <text class="chart-axis" x="${left - 8}" y="${y + 3}" text-anchor="end">${Math.round(maxSolar * (1 - fraction))}</text>`;
  }).join("");
  const body = `
    <defs><clipPath id="stability-clip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>
    ${daylightBands(count, left, right, top, bottom)}${grid}${hourCoordinates(count, left, right, top, bottom)}
    <text class="chart-axis" x="7" y="59">W/m²</text>
    <g clip-path="url(#stability-clip)">${bars}
      <path class="chart-line" d="${linePath(h.cape, x, capeY)}" stroke="#ad80bf" stroke-width="2.5"/>
      <line class="chart-cursor cursor-line" x1="${x(selectedIndex)}" y1="${top}" x2="${x(selectedIndex)}" y2="${bottom}"/>
      <circle class="chart-point cursor-cape" cx="${x(selectedIndex)}" cy="${capeY(h.cape[selectedIndex] || 0)}" r="4" fill="#ad80bf"/>
      <rect class="chart-hit" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" data-chart="stability"/>
    </g>
    <text class="chart-axis" x="${right - 2}" y="${top + 10}" text-anchor="end">CAPE · J/kg (échelle relative)</text>`;
  els.stability.innerHTML = svgShell(166, "Rayonnement solaire et CAPE sur 48 heures", "Rayonnement solaire et énergie potentielle de convection prévue par ICON-D2.", body);
}

function profileColor(lapse) {
  if (!finite(lapse)) return "#eef1ee";
  if (lapse > 0.5) return "#ef4444";
  if (lapse > 0.2) return "#fb713e";
  if (lapse > 0) return "#f6d84e";
  if (lapse > -0.3) return "#dce969";
  if (lapse > -0.65) return "#67d980";
  if (lapse > -0.8) return "#55cbe5";
  if (lapse > -0.95) return "#448ee9";
  if (lapse > -1.05) return "#3549b4";
  return "#7655c8";
}

function humidityColor(humidity) {
  if (humidity >= 90) return "#d74764";
  if (humidity >= 75) return "#e99939";
  if (humidity >= 55) return "#58a86b";
  return "#638ad0";
}

function lclHeight(index) {
  const h = forecast.hourly;
  const t = h.temperature_2m[index];
  const dew = h.dew_point_2m[index];
  if (!finite(t) || !finite(dew)) return null;
  return Math.max(0, (place.elevation || forecast.elevation || 0) + 125 * (t - dew));
}

function renderProfile() {
  const h = forecast.hourly;
  const count = h.time.length;
  const left = 57;
  const right = 978;
  const top = 11;
  const bottom = 190;
  const x = (i) => xAt(i, count, left, right);
  const y = (height) => bottom - (height / PROFILE_HEIGHTS[PROFILE_HEIGHTS.length - 1]) * (bottom - top);
  const cellWidth = (right - left) / count + .5;
  const rectangles = [];
  for (let i = 0; i < count; i += 1) {
    for (let row = 0; row < LEVELS.length - 1; row += 1) {
      const low = h[`temperature_${LEVELS[row]}hPa`]?.[i];
      const high = h[`temperature_${LEVELS[row + 1]}hPa`]?.[i];
      const rh = h[`relative_humidity_${LEVELS[row]}hPa`]?.[i];
      const upperRh = h[`relative_humidity_${LEVELS[row + 1]}hPa`]?.[i];
      if (!finite(low) || !finite(high)) continue;
      const dz = PROFILE_HEIGHTS[row + 1] - PROFILE_HEIGHTS[row];
      const lapse = (high - low) / dz * 100;
      const y1 = y(PROFILE_HEIGHTS[row + 1]);
      const y2 = y(PROFILE_HEIGHTS[row]);
      const fill = profileColor(lapse);
      const cloud = Math.max(rh || 0, upperRh || 0) >= 88;
      const details = `${formatLapse(lapse)} K/100 m · ${LEVELS[row]}–${LEVELS[row + 1]} hPa · ${hourLabel(h.time[i])}`;
      rectangles.push(`<rect class="profile-cell" x="${x(i) - cellWidth / 2}" y="${y1}" width="${cellWidth + .4}" height="${y2 - y1 + .4}" fill="${fill}"><title>${details}</title></rect>`);
      if (cloud) {
        rectangles.push(`<rect x="${x(i) - cellWidth / 2}" y="${y1}" width="${cellWidth + .4}" height="${y2 - y1 + .4}" fill="url(#profile-hatch)" opacity=".42"/>`);
      }
    }
  }
  const grid = LEVELS.map((level, index) => {
    const yy = y(PROFILE_HEIGHTS[index]);
    return `<line class="chart-grid" x1="${left}" y1="${yy}" x2="${right}" y2="${yy}"/>
      <text class="chart-axis" x="${left - 8}" y="${yy + 3}" text-anchor="end">${level}</text>`;
  }).join("");
  const humidityPaths = LEVELS.map((level, levelIndex) => {
    const values = h[`relative_humidity_${level}hPa`];
    if (!values) return "";
    const baseY = y(PROFILE_HEIGHTS[levelIndex]);
    const coords = values.map((rh, i) => finite(rh) ? `${i ? "L" : "M"}${x(i).toFixed(1)},${(baseY - (rh - 50) * .12).toFixed(1)}` : "").filter(Boolean).join(" ");
    const pieces = [];
    for (let i = 0; i < count - 1; i += 1) {
      if (!finite(values[i]) || !finite(values[i + 1])) continue;
      pieces.push(`<path d="M${x(i)},${baseY - (values[i] - 50) * .12} L${x(i + 1)},${baseY - (values[i + 1] - 50) * .12}" fill="none" stroke="${humidityColor((values[i] + values[i + 1]) / 2)}" stroke-width="1.25" opacity=".9"/>`);
    }
    return coords ? pieces.join("") : "";
  }).join("");
  const lclPath = linePath(h.time.map((_, i) => lclHeight(i)), x, (value) => y(Math.min(value, PROFILE_HEIGHTS[PROFILE_HEIGHTS.length - 1])));
  const body = `
    <defs><pattern id="profile-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#445a51" stroke-width="1.2"/></pattern><clipPath id="profile-clip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>
    ${daylightBands(count, left, right, top, bottom)}
    ${LEVELS.map((_, i) => `<text class="chart-axis" x="7" y="${y(PROFILE_HEIGHTS[i]) + 3}">${Math.round(PROFILE_HEIGHTS[i] / 100) / 10} km</text>`).join("")}
    <g clip-path="url(#profile-clip)">${rectangles.join("")}${grid}${humidityPaths}
      <path d="${lclPath}" fill="none" stroke="#fff" stroke-width="3.5" opacity=".95"/>
      <path d="${lclPath}" fill="none" stroke="#54796b" stroke-width="1" stroke-dasharray="3 3" opacity=".9"/>
      <line class="chart-cursor cursor-line" x1="${x(selectedIndex)}" y1="${top}" x2="${x(selectedIndex)}" y2="${bottom}"/>
      <rect class="chart-hit" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" data-chart="profile"/>
    </g>${hourCoordinates(count, left, right, top, bottom)}
    <text class="chart-axis chart-axis-strong" x="${right}" y="${top + 10}" text-anchor="end">PRESSION · hPa</text>`;
  els.profile.innerHTML = svgShell(238, "Profil du taux de décroissance, humidité et niveau de condensation", "Taux de décroissance moyen entre niveaux de pression. Inversions positives, atmosphère standard vers −0,65 K/100 m, bleu pour des gradients plus instables et violet pour une instabilité très sèche. Hachures : humidité relative élevée.", body);
  els.profileReadout.textContent = "Survoler le profil pour lire le taux";
}

function formatLapse(value) {
  const formatted = Math.abs(value).toFixed(2).replace(".", ",");
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatted}`;
}

function profileLayerAt(event, hit) {
  const rect = hit.getBoundingClientRect();
  const relativeY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  const altitude = PROFILE_HEIGHTS[PROFILE_HEIGHTS.length - 1] * (1 - relativeY);
  for (let row = 0; row < PROFILE_HEIGHTS.length - 1; row += 1) {
    if (altitude <= PROFILE_HEIGHTS[row + 1]) return row;
  }
  return PROFILE_HEIGHTS.length - 2;
}

function showProfileLapse(index, row) {
  const h = forecast.hourly;
  const lower = LEVELS[row];
  const upper = LEVELS[row + 1];
  const lowTemp = h[`temperature_${lower}hPa`]?.[index];
  const highTemp = h[`temperature_${upper}hPa`]?.[index];
  const label = `${lower}–${upper} hPa · ${hourLabel(h.time[index])}`;
  if (!finite(lowTemp) || !finite(highTemp)) {
    els.profileReadout.textContent = `Taux indisponible · ${label}`;
    return;
  }
  const distance = PROFILE_HEIGHTS[row + 1] - PROFILE_HEIGHTS[row];
  const lapse = (highTemp - lowTemp) / distance * 100;
  els.profileReadout.textContent = `${formatLapse(lapse)} K/100 m · ${label}`;
}

function windColor(speed) {
  if (!finite(speed)) return "#edf0ed";
  if (speed < 10) return "#6879b6";
  if (speed < 20) return "#5f9ec0";
  if (speed < 35) return "#86b98e";
  if (speed < 50) return "#d0bd64";
  if (speed < 70) return "#d79355";
  return "#c66759";
}

function windVector(speed, direction) {
  if (!finite(speed) || !finite(direction)) return null;
  const radians = (direction + 180) * Math.PI / 180;
  return { u: Math.sin(radians) * speed, v: -Math.cos(radians) * speed };
}

function vectorShear(i, lowerLevel, upperLevel) {
  const h = forecast.hourly;
  const lowerSpeed = h[`wind_speed_${lowerLevel}hPa`]?.[i];
  const lowerDir = h[`wind_direction_${lowerLevel}hPa`]?.[i];
  const upperSpeed = h[`wind_speed_${upperLevel}hPa`]?.[i];
  const upperDir = h[`wind_direction_${upperLevel}hPa`]?.[i];
  const low = windVector(lowerSpeed, lowerDir);
  const high = windVector(upperSpeed, upperDir);
  if (!low || !high) return null;
  const distance = PROFILE_HEIGHTS[LEVELS.indexOf(upperLevel)] - PROFILE_HEIGHTS[LEVELS.indexOf(lowerLevel)];
  return Math.hypot(high.u - low.u, high.v - low.v) / distance * 100;
}

function renderWind() {
  const h = forecast.hourly;
  const count = h.time.length;
  const left = 57;
  const right = 978;
  const top = 11;
  const bottom = 190;
  const x = (i) => xAt(i, count, left, right);
  const y = (height) => bottom - (height / PROFILE_HEIGHTS[PROFILE_HEIGHTS.length - 1]) * (bottom - top);
  const cellWidth = (right - left) / count + .5;
  const rects = [];
  const arrows = [];
  for (let i = 0; i < count; i += 1) {
    for (let row = 0; row < LEVELS.length - 1; row += 1) {
      const level = LEVELS[row];
      const upper = LEVELS[row + 1];
      const speed = h[`wind_speed_${level}hPa`]?.[i];
      const y1 = y(PROFILE_HEIGHTS[row + 1]);
      const y2 = y(PROFILE_HEIGHTS[row]);
      rects.push(`<rect class="wind-cell" x="${x(i) - cellWidth / 2}" y="${y1}" width="${cellWidth + .4}" height="${y2 - y1 + .4}" fill="${windColor(speed)}"/>`);
      const shear = vectorShear(i, level, upper);
      if (finite(shear) && shear > 2) {
        rects.push(`<rect x="${x(i) - cellWidth / 2}" y="${y1}" width="${cellWidth + .4}" height="${y2 - y1 + .4}" fill="url(#wind-hatch)" opacity=".28"/>`);
      }
      if (i % 3 === 1 && row % 1 === 0) {
        const direction = h[`wind_direction_${level}hPa`]?.[i];
        if (finite(speed) && finite(direction)) {
          const vector = windVector(1, direction);
          const cx = x(i);
          const cy = (y1 + y2) / 2;
          const length = speed >= 50 ? 10 : 7;
          const dx = vector.u * length;
          const dy = vector.v * length;
          arrows.push(`<line x1="${cx - dx / 2}" y1="${cy - dy / 2}" x2="${cx + dx / 2}" y2="${cy + dy / 2}" stroke="#273d3a" stroke-width="1" marker-end="url(#wind-arrow)" opacity=".72"/>`);
        }
      }
    }
  }
  const grid = LEVELS.map((level, index) => {
    const yy = y(PROFILE_HEIGHTS[index]);
    return `<line class="chart-grid" x1="${left}" y1="${yy}" x2="${right}" y2="${yy}"/>
      <text class="chart-axis" x="${left - 8}" y="${yy + 3}" text-anchor="end">${level}</text>`;
  }).join("");
  const body = `
    <defs><pattern id="wind-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="#263b35" stroke-width="2"/></pattern><marker id="wind-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="3" markerHeight="3" orient="auto-start-reverse"><path d="M0,0 L6,3 L0,6 z" fill="#273d3a"/></marker><clipPath id="wind-clip"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>
    ${daylightBands(count, left, right, top, bottom)}
    ${LEVELS.map((_, i) => `<text class="chart-axis" x="7" y="${y(PROFILE_HEIGHTS[i]) + 3}">${Math.round(PROFILE_HEIGHTS[i] / 100) / 10} km</text>`).join("")}
    <g clip-path="url(#wind-clip)">${rects.join("")}${grid}${arrows.join("")}
      <line class="chart-cursor cursor-line" x1="${x(selectedIndex)}" y1="${top}" x2="${x(selectedIndex)}" y2="${bottom}"/>
      <rect class="chart-hit" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" data-chart="wind"/>
    </g>${hourCoordinates(count, left, right, top, bottom)}
    <text class="chart-axis chart-axis-strong" x="${right}" y="${top + 10}" text-anchor="end">PRESSION · hPa</text>`;
  els.wind.innerHTML = svgShell(238, "Vent horizontal et cisaillement vertical", "Vitesse du vent en couleurs, flèches indiquant la direction vers laquelle souffle le vent. Les hachures signalent un cisaillement vectoriel au-dessus de deux kilomètres par heure pour cent mètres.", body);
}

function renderMetrics() {
  const h = forecast.hourly;
  const byDay = new Map();
  h.time.forEach((time, index) => {
    const key = localDate(time);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(index);
  });
  els.metrics.innerHTML = [...byDay.entries()].map(([date, indices]) => {
    let bestIndex = null;
    let maxSolar = 0;
    let maxCape = 0;
    let minLcl = Infinity;
    let maxLcl = 0;
    let maxShear = 0;
    indices.forEach((i) => {
      const solar = h.shortwave_radiation[i];
      const cape = h.cape[i];
      const lcl = lclHeight(i);
      if (finite(solar) && solar > maxSolar) {
        maxSolar = solar;
        bestIndex = i;
      }
      if (finite(cape)) maxCape = Math.max(maxCape, cape);
      if (finite(lcl) && solar > 80) {
        minLcl = Math.min(minLcl, lcl);
        maxLcl = Math.max(maxLcl, lcl);
      }
      const lowWind = windVector(h.wind_speed_10m[i], h.wind_direction_10m[i]);
      const highWind = windVector(h.wind_speed_80m[i], h.wind_direction_80m[i]);
      if (lowWind && highWind) {
        const shear = Math.hypot(highWind.u - lowWind.u, highWind.v - lowWind.v) / 70 * 100;
        if (finite(shear)) maxShear = Math.max(maxShear, shear);
      }
    });
    const dateName = dayLabel(date);
    const solarTime = bestIndex === null ? "—" : hourLabel(h.time[bestIndex]);
    const lclText = minLcl === Infinity ? "—" : `${Math.round(minLcl / 100) * 100}–${Math.round(maxLcl / 100) * 100} m`;
    return `<article class="metric-card"><div><span class="metric-date">${esc(dateName)}</span><span class="metric-label">Rayonnement max · ${solarTime}</span></div>
      <div class="metric-values"><div><span>CAPE max</span><strong>${Math.round(maxCape)} J/kg</strong></div><div><span>LCL approx.</span><strong>${lclText}</strong></div><div><span>Cisail. km/h/100 m</span><strong>${fmt(maxShear, 1)}</strong></div></div></article>`;
  }).join("");
}

function updateSelection(index, redraw = false) {
  if (!forecast) return;
  selectedIndex = Math.max(0, Math.min(forecast.hourly.time.length - 1, index));
  const h = forecast.hourly;
  const time = h.time[selectedIndex];
  els.selectedTime.textContent = `${dayLabel(localDate(time))} · ${hourLabel(time)}`;
  els.selectedTemperature.textContent = `${fmt(h.temperature_2m[selectedIndex], 1)} °C`;
  els.selectedWind.textContent = `${fmt(h.wind_speed_10m[selectedIndex], 1)} km/h`;
  els.selectedSolar.textContent = `${fmt(h.shortwave_radiation[selectedIndex])} W/m²`;
  els.selectedCape.textContent = `${fmt(h.cape[selectedIndex])} J/kg`;
  if (redraw) {
    renderSurface();
    renderStability();
    renderProfile();
    renderWind();
    attachChartInteraction();
  } else {
    document.querySelectorAll(".cursor-line").forEach((line) => {
      const svg = line.closest("svg");
      const hit = svg?.querySelector(".chart-hit");
      if (!hit) return;
      const count = forecast.hourly.time.length;
      const left = Number(hit.getAttribute("x"));
      const right = left + Number(hit.getAttribute("width"));
      const cx = xAt(selectedIndex, count, left, right);
      line.setAttribute("x1", String(cx));
      line.setAttribute("x2", String(cx));
      svg.querySelectorAll(".cursor-temp, .cursor-cape").forEach((point) => point.setAttribute("cx", String(cx)));
      const isSurface = hit.dataset.chart === "surface";
      if (isSurface) {
        const temp = h.temperature_2m[selectedIndex];
        const maxTemp = Math.max(10, ...h.temperature_2m.filter(finite));
        const minTemp = Math.min(0, ...h.dew_point_2m.filter(finite));
        const yTemp = 190 - (temp - minTemp) / Math.max(8, maxTemp - minTemp) * (190 - 104 - 12);
        svg.querySelector(".cursor-temp")?.setAttribute("cy", String(yTemp));
      }
      if (hit.dataset.chart === "stability") {
        const value = h.cape[selectedIndex] || 0;
        const max = Math.max(100, ...h.cape.filter(finite));
        const cy = 125 - Math.min(Math.max(0, value), max) / max * (125 - 10);
        svg.querySelector(".cursor-cape")?.setAttribute("cy", String(cy));
      }
    });
  }
}

function attachChartInteraction() {
  document.querySelectorAll(".chart-hit").forEach((hit) => {
    hit.addEventListener("pointermove", (event) => {
      const rect = hit.getBoundingClientRect();
      const relativeX = (event.clientX - rect.left) / rect.width;
      const index = Math.round(relativeX * (forecast.hourly.time.length - 1));
      updateSelection(index);
      if (hit.dataset.chart === "profile") showProfileLapse(index, profileLayerAt(event, hit));
    });
    hit.addEventListener("click", (event) => {
      const rect = hit.getBoundingClientRect();
      const relativeX = (event.clientX - rect.left) / rect.width;
      const index = Math.round(relativeX * (forecast.hourly.time.length - 1));
      updateSelection(index);
      if (hit.dataset.chart === "profile") showProfileLapse(index, profileLayerAt(event, hit));
    });
    if (hit.dataset.chart === "profile") {
      hit.addEventListener("pointerleave", () => {
        els.profileReadout.textContent = "Survoler le profil pour lire le taux";
      });
    }
  });
}

function renderAll() {
  renderSurface();
  renderStability();
  renderProfile();
  renderWind();
  renderMetrics();
  els.conditions.hidden = false;
  updateSelection(selectedIndex);
  attachChartInteraction();
}

async function loadForecast() {
  const id = ++requestId;
  els.refresh.classList.add("spinning");
  setStatus("Récupération des prévisions ICON-D2…", "loading");
  els.conditions.hidden = true;
  const hourlyVariables = [
    "temperature_2m", "dew_point_2m", "relative_humidity_2m", "precipitation",
    "wind_speed_10m", "wind_direction_10m", "wind_speed_80m", "wind_direction_80m",
    "shortwave_radiation", "cape", "cloud_cover",
    ...LEVELS.flatMap((level) => [
      `temperature_${level}hPa`, `relative_humidity_${level}hPa`,
      `wind_speed_${level}hPa`, `wind_direction_${level}hPa`,
    ]),
  ];
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    hourly: hourlyVariables.join(","),
    daily: "sunrise,sunset",
    forecast_days: "2",
    timezone: "Europe/Paris",
    wind_speed_unit: "kmh",
    models: "dwd_icon_d2",
  });
  try {
    const response = await fetch(`${API_URL}?${params}`);
    if (!response.ok) {
      const errorBody = await response.json();
      const reason = errorBody.reason || "";
      throw new Error(reason || `L’API météo a répondu ${response.status}.`);
    }
    const data = await response.json();
    if (id !== requestId) return;
    if (!data.hourly?.time?.length || !data.hourly.temperature_2m?.some(finite)) {
      throw new Error("Aucune prévision ICON-D2 n’est disponible pour ce point. Vérifiez qu’il se trouve dans la zone de couverture du modèle.");
    }
    const now = new Date();
    const nowLocal = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(now).replace(" ", "T");
    const indices = data.hourly.time.map((time, index) => ({ time, index })).filter(({ time, index }) =>
      time >= nowLocal.slice(0, 13) && finite(data.hourly.temperature_2m[index]),
    );
    if (!indices.length) throw new Error("Le modèle n’a pas encore publié de nouvelle échéance pour ce lieu.");
    const hourly = {};
    for (const [key, values] of Object.entries(data.hourly)) {
      hourly[key] = indices.map(({ index }) => Array.isArray(values) ? values[index] : null);
    }
    const firstDate = localDate(indices[0].time);
    const lastDate = localDate(indices[indices.length - 1].time);
    const daily = data.daily ? {
      time: data.daily.time.filter((date) => date >= firstDate && date <= lastDate),
      sunrise: [], sunset: [],
    } : null;
    if (daily) {
      const selectedDates = new Set(daily.time);
      daily.sunrise = data.daily.sunrise.filter((_, i) => selectedDates.has(data.daily.time[i]));
      daily.sunset = data.daily.sunset.filter((_, i) => selectedDates.has(data.daily.time[i]));
    }
    forecast = { hourly, daily, elevation: data.elevation, units: data.hourly_units };
    place.elevation = data.elevation;
    els.name.textContent = place.name;
    els.coordinates.innerHTML = `${Math.abs(data.latitude).toFixed(2)}° ${data.latitude >= 0 ? "N" : "S"}, ${Math.abs(data.longitude).toFixed(2)}° ${data.longitude >= 0 ? "E" : "O"} <span>·</span> ${Math.round(place.elevation)} m`;
    selectedIndex = Math.max(0, hourly.time.findIndex((time) => time.slice(0, 13) >= nowLocal.slice(0, 13)));
    if (selectedIndex < 0) selectedIndex = 0;
    renderAll();
    const updated = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date());
    setStatus(`Données DWD ICON-D2 · ${hourly.time.length} heures disponibles · dernière consultation ${updated}`, "success");
    const paramsInUrl = new URLSearchParams({ place: place.name, lat: place.latitude.toFixed(4), lon: place.longitude.toFixed(4) });
    history.replaceState(null, "", `${location.pathname}?${paramsInUrl}`);
  } catch (error) {
    if (id !== requestId) return;
    setStatus(error instanceof Error ? error.message : "Impossible de charger les prévisions.", "error");
  } finally {
    if (id === requestId) els.refresh.classList.remove("spinning");
  }
}

async function searchPlaces(query) {
  const params = new URLSearchParams({ name: query, count: "5", language: "fr", format: "json" });
  const response = await fetch(`${GEOCODING_URL}?${params}`);
  if (!response.ok) throw new Error(`La recherche de lieu a répondu ${response.status}.`);
  const data = await response.json();
  return data.results || [];
}

function choosePlace(result) {
  place = {
    name: [result.name, result.admin1].filter((value, index, list) => value && list.indexOf(value) === index).join(", "),
    latitude: result.latitude,
    longitude: result.longitude,
    elevation: result.elevation || null,
  };
  els.input.value = result.name;
  els.suggestions.hidden = true;
  loadForecast();
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = els.input.value.trim();
  if (!query) {
    setStatus("Saisissez un lieu à rechercher.", "error");
    return;
  }
  els.suggestions.hidden = true;
  setStatus(`Recherche de « ${query} »…`, "loading");
  try {
    const results = await searchPlaces(query);
    if (!results.length) {
      setStatus(`Aucun lieu trouvé pour « ${query} ». Essayez une autre orthographe.`, "error");
      return;
    }
    if (results.length === 1) {
      choosePlace(results[0]);
      return;
    }
    els.suggestions.innerHTML = results.map((result, index) => {
      const region = [result.admin1, result.country].filter(Boolean).join(", ");
      return `<button class="suggestion" type="button" role="option" data-place-index="${index}"><strong>${esc(result.name)}</strong><small>${esc(region)} · ${result.latitude.toFixed(2)}°, ${result.longitude.toFixed(2)}°</small></button>`;
    }).join("");
    els.suggestions.hidden = false;
    els.suggestions.querySelectorAll(".suggestion").forEach((button) => {
      button.addEventListener("click", () => choosePlace(results[Number(button.dataset.placeIndex)]));
    });
    setStatus(`${results.length} lieux trouvés. Choisissez le bon emplacement.`, "");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "La recherche de lieu a échoué.", "error");
  }
});

els.refresh.addEventListener("click", loadForecast);
document.addEventListener("click", (event) => {
  if (!els.form.contains(event.target)) els.suggestions.hidden = true;
});

loadForecast();
