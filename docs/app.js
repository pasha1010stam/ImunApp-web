const STORAGE = "imunapp-data-v1";
const SETTINGS = "imunapp-settings-v1";
const ACCOUNT = "imunapp-account-v1";
const MVP_USER_NAME = "Polina";
const main = document.querySelector("#main");
const config = window.ImunAppConfig || {};

const defaults = {
  goals: { water: 2, steps: 8000, distance: 5, training: 30 },
  settings: { purple: "#6d28d9", background: "#f7f7fb", frame: "#ffffff", button: "#6d28d9" },
  distanceUnit: "km"
};

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
function todayKey(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
}
let state = load(STORAGE, { records: {}, ...defaults });
state.goals = { ...defaults.goals, ...(state.goals || {}) };
state.preferences = state.preferences || { glassSize: 0.25, preferredUnits: "liters", darkMode: false, customTrainingTypes: [] };
state.reminders = state.reminders || { enabled: false, time: "20:00" };
let settings = load(SETTINGS, defaults.settings);

let supabase = null;
let cloudUser = null;
let cloudDisplayName = "";
const cloudConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);

applySettings();
applyDarkMode();

async function initSupabase() {
  if (!cloudConfigured) return;
  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
    const { data } = await supabase.auth.getSession();
    cloudUser = data.session?.user || null;
    if (cloudUser) {
      await loadCloudProfile();
      await loadCloudData();
    }
  } catch (error) {
    console.warn("Supabase unavailable", error);
  }
}

async function loadCloudProfile() {
  if (!cloudUser || !supabase) return;
  const { data, error } = await supabase.from("profiles").select("display_name").eq("id", cloudUser.id).maybeSingle();
  if (!error && data?.display_name) {
    cloudDisplayName = data.display_name;
  } else {
    cloudDisplayName = cloudUser.user_metadata?.display_name || cloudUser.user_metadata?.full_name || cloudUser.email?.split("@")[0] || "User";
  }
}

function applySettings() {
  const root = document.documentElement;
  root.style.setProperty("--purple", settings.purple || defaults.settings.purple);
  root.style.setProperty("--background", settings.background || defaults.settings.background);
  root.style.setProperty("--frame", settings.frame || defaults.settings.frame);
  root.style.setProperty("--button-text", readableText(settings.button || defaults.settings.button));
  root.style.setProperty("--purple-soft", `${settings.purple || defaults.settings.purple}20`);
  root.style.setProperty("--purple", settings.purple || defaults.settings.purple);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", settings.purple || defaults.settings.purple);
}

function readableText(hex) {
  const c = hex.replace("#", "");
  if (c.length !== 6) return "#ffffff";
  const luminance = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  return luminance > 180 ? "#201a2b" : "#ffffff";
}

function applyDarkMode() {
  document.documentElement.classList.toggle("dark", Boolean(state.preferences?.darkMode));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
}

function record(date = todayKey()) {
  if (!state.records[date]) state.records[date] = { water: 0, steps: 0, distance: 0, distanceUnit: state.distanceUnit || "km", trainings: [] };
  state.records[date].trainings ||= [];
  return state.records[date];
}

function persist() {
  save(STORAGE, state);
  if (cloudUser && supabase) syncCloudData().catch(error => console.warn("Cloud sync failed", error));
}

async function loadCloudData() {
  const { data: daily, error: dailyError } = await supabase.from("daily_records").select("*").eq("user_id", cloudUser.id);
  if (dailyError) throw dailyError;
  const { data: trainings, error: trainingError } = await supabase.from("training_entries").select("*").eq("user_id", cloudUser.id);
  if (trainingError) throw trainingError;
  const records = {};
  for (const item of daily || []) {
    records[item.record_date] = {
      water: Number(item.water_liters || 0),
      steps: Number(item.steps || 0),
      distance: Number(item.running_distance_km || item.walking_distance_km || 0),
      distanceUnit: "km",
      trainings: []
    };
  }
  for (const item of trainings || []) {
    records[item.record_date] ||= { water: 0, steps: 0, distance: 0, distanceUnit: "km", trainings: [] };
    records[item.record_date].trainings.push({ id: item.id, type: item.training_type, duration: Number(item.duration_minutes) });
  }
  state.records = records;
  save(STORAGE, state);
}

async function syncCloudData() {
  const rows = Object.entries(state.records).map(([record_date, item]) => ({
    user_id: cloudUser.id,
    record_date,
    water_liters: Number(item.water || 0),
    steps: Number(item.steps || 0),
    walking_distance_km: item.distanceUnit === "km" ? Number(item.distance || 0) : null,
    running_distance_km: item.distanceUnit === "km" ? null : null,
    updated_at: new Date().toISOString()
  }));
  if (rows.length) {
    const { error } = await supabase.from("daily_records").upsert(rows, { onConflict: "user_id,record_date" });
    if (error) throw error;
  }
  for (const [date, item] of Object.entries(state.records)) {
    await supabase.from("training_entries").delete().eq("user_id", cloudUser.id).eq("record_date", date);
    if (item.trainings?.length) {
      const { error } = await supabase.from("training_entries").insert(item.trainings.map(training => ({
        user_id: cloudUser.id, record_date: date, training_type: training.type, duration_minutes: Number(training.duration)
      })));
      if (error) throw error;
    }
  }
}

function navActive(route) {
  document.querySelectorAll(".bottom-nav button").forEach(button => button.classList.toggle("active", button.dataset.route === route));
}

function route() {
  const hash = location.hash.replace("#", "") || "today";
  updateHeader();
  const nav = document.querySelector(".bottom-nav");
  nav.hidden = false;
  navActive(hash === "settings" ? "" : hash);
  if (hash === "today") return today();
  if (hash === "history") return history();
  if (hash === "goals") return goals();
  if (hash === "account") return account();
  if (hash === "settings") return settingsPage();
  if (hash === "about") return aboutPage();
  today();
}

async function aboutPage() {
  main.innerHTML = `
    <section class="page-title"><div><h1>About</h1><p>ImunApp application information</p></div></section>
    <section class="card">
      <h2>Version</h2>
      <p id="app-version" class="hint">Loading...</p>
    </section>`;
  try {
    const response = await fetch("./VERSION", { cache: "no-store" });
    if (!response.ok) throw new Error("Version unavailable");
    document.querySelector("#app-version").textContent = (await response.text()).trim() || "Unknown";
  } catch {
    document.querySelector("#app-version").textContent = "0.1.0";
  }
}

let selectedDate = todayKey();

function shiftDate(days) {
  const date = new Date(`${selectedDate}T12:00:00`);
  date.setDate(date.getDate() + days);
  selectedDate = todayKey(date);
  today();
}

function today() {
  const date = selectedDate;
  const item = record(date);
  const dateObject = new Date(`${date}T12:00:00`);
  const waterPercent = state.goals.water ? Math.min(100, Math.round(Number(item.water || 0) / state.goals.water * 100)) : 0;
  main.innerHTML = `
    <section class="day-header">
      <button class="date-arrow" id="previous-day" aria-label="Previous day">‹</button>
      <div><h1>${date === todayKey() ? "Today" : dateObject.toLocaleDateString(undefined, { weekday: "long" })}</h1><p>${dateObject.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</p></div>
      <button class="date-arrow" id="next-day" aria-label="Next day" ${date >= todayKey() ? "disabled" : ""}>›</button>
    </section>
    <section class="quick-summary">
      <div><strong>${waterPercent}%</strong><span>Water goal</span></div>
      <div><strong>${getStreak()}</strong><span>day streak</span></div>
      <button class="secondary" id="copy-yesterday">Copy yesterday</button>
    </section>
    <section class="checkin">
      <article class="checkin-card">
        <div class="checkin-title"><div><h2>Water</h2><p>${Number(item.water || 0)} L of ${state.goals.water} L</p></div><strong>${waterPercent}%</strong></div>
        <div class="progress"><span style="width:${waterPercent}%"></span></div>
        <div class="quick-actions">
          <button data-water="${state.preferences.glassSize}" class="secondary">+${state.preferences.glassSize} L</button>
          <button data-water="0.25" class="secondary">+0.25 L</button>
          <button data-water="0.5" class="secondary">+0.5 L</button>
        </div>
        <form class="inline-form" id="water-form"><label for="water">Custom liters</label><div class="row"><input id="water" name="water" type="number" min="0" step="0.1" value="${item.water || ""}"><button class="primary">Save</button></div></form>
      </article>
      <article class="checkin-card">
        <div class="checkin-title"><div><h2>Activity</h2><p>Steps and distance</p></div></div>
        <form id="activity-form" class="grid">
          <div class="field"><label for="steps">Steps</label><input id="steps" name="steps" type="number" min="0" value="${item.steps || ""}"></div>
          <div class="field"><label for="distance">Distance</label><input id="distance" name="distance" type="number" min="0" step="0.1" value="${item.distance || ""}"></div>
          <div class="field"><label for="distanceUnit">Unit</label><select id="distanceUnit" name="distanceUnit"><option ${item.distanceUnit === "km" ? "selected" : ""}>km</option><option ${item.distanceUnit !== "km" ? "selected" : ""}>mi</option></select></div>
          <button class="primary activity-save">Save</button>
        </form>
      </article>
      <article class="checkin-card">
        <div class="checkin-title"><div><h2>Training</h2><p>${trainingMinutes(item)} minutes today</p></div></div>
        <form id="training-form" class="training-form">
          <div class="field"><label for="trainingType">Type</label><select id="trainingType" name="type">${["Yoga","Power","Aerobic","Running","Walking","Other", ...(state.preferences.customTrainingTypes || [])].map(type => `<option>${escapeHtml(type)}</option>`).join("")}</select></div>
          <div class="field"><label for="duration">Minutes</label><input id="duration" name="duration" type="number" min="1" required></div>
          <button class="primary">Add</button>
        </form>
        <div class="training-list">${item.trainings.length ? item.trainings.map((training, index) => `<div class="training-item"><strong>${escapeHtml(training.type)}</strong><span>${training.duration} min</span><button data-remove-training="${index}" aria-label="Remove ${escapeHtml(training.type)}">Remove</button></div>`).join("") : '<p class="hint">No training entries yet.</p>'}</div>
      </article>
      <article class="checkin-card">
        <label for="day-note"><strong>Daily note</strong></label>
        <textarea id="day-note" rows="3" placeholder="Optional note">${escapeHtml(item.note || "")}</textarea>
        <button class="primary" id="save-note">Save note</button>
      </article>
    </section>
    <p id="save-status" class="save-status" role="status"></p>`;

  document.querySelector("#previous-day").addEventListener("click", () => shiftDate(-1));
  document.querySelector("#next-day").addEventListener("click", () => shiftDate(1));
  document.querySelectorAll("[data-water]").forEach(button => button.addEventListener("click", () => { item.water = Number(item.water || 0) + Number(button.dataset.water); persist(); today(); }));
  document.querySelector("#water-form").addEventListener("submit", event => { event.preventDefault(); const data = new FormData(event.currentTarget); item.water = Number(data.get("water") || 0); persist(); today(); });
  document.querySelector("#activity-form").addEventListener("submit", event => { event.preventDefault(); const data = new FormData(event.currentTarget); item.steps = Number(data.get("steps") || 0); item.distance = Number(data.get("distance") || 0); item.distanceUnit = data.get("distanceUnit"); state.distanceUnit = item.distanceUnit; persist(); today(); });
  document.querySelector("#training-form").addEventListener("submit", event => { event.preventEvent?.(); event.preventDefault(); const data = new FormData(event.currentTarget); item.trainings.push({ id: crypto.randomUUID?.() || String(Date.now()), type: data.get("type"), duration: Number(data.get("duration")) }); persist(); today(); });
  document.querySelectorAll("[data-remove-training]").forEach(button => button.addEventListener("click", () => { item.trainings.splice(Number(button.dataset.removeTraining), 1); persist(); today(); }));
  document.querySelector("#save-note").addEventListener("click", () => { item.note = document.querySelector("#day-note").value; persist(); today(); });
  document.querySelector("#copy-yesterday").addEventListener("click", () => copyYesterday(date));
}

function copyYesterday(date) {
  const source = new Date(`${date}T12:00:00`);
  source.setDate(source.getDate() - 1);
  const sourceItem = state.records[todayKey(source)];
  if (!sourceItem) return;
  const target = record(date);
  target.water = sourceItem.water || 0;
  target.steps = sourceItem.steps || 0;
  target.distance = sourceItem.distance || 0;
  target.distanceUnit = sourceItem.distanceUnit || "km";
  persist(); today();
}

function getStreak() {
  let streak = 0;
  const cursor = new Date(`${todayKey()}T12:00:00`);
  while (true) {
    const item = state.records[todayKey(cursor)];
    if (!item || (!item.water && !item.steps && !item.distance && !item.trainings?.length)) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function trainingMinutes(item) { return (item.trainings || []).reduce((sum, training) => sum + Number(training.duration || 0), 0); }

let historyPeriod = "week";
let historyMetric = "water";
function history() {
  main.innerHTML = `
    <section class="page-title"><div><h1>History</h1><p>Totals and trends</p></div></section>
    <section class="card">
      <div class="segments" aria-label="Report period"><button data-period="day" class="${historyPeriod === "day" ? "active" : ""}">Day</button><button data-period="week" class="${historyPeriod === "week" ? "active" : ""}">Week</button><button data-period="month" class="${historyPeriod === "month" ? "active" : ""}">Month</button></div>
      <div class="metric-tabs" aria-label="History metric">
        <button data-metric="water" class="${historyMetric === "water" ? "active" : ""}">Water</button>
        <button data-metric="steps" class="${historyMetric === "steps" ? "active" : ""}">Steps</button>
        <button data-metric="distance" class="${historyMetric === "distance" ? "active" : ""}">Distance</button>
        <button data-metric="training" class="${historyMetric === "training" ? "active" : ""}">Training</button>
      </div>
      <div id="history-content"></div>
    </section>`;
  document.querySelectorAll("[data-period]").forEach(button => button.addEventListener("click", () => { historyPeriod = button.dataset.period; history(); }));
  document.querySelectorAll("[data-metric]").forEach(button => button.addEventListener("click", () => { historyMetric = button.dataset.metric; history(); }));
  renderHistory();
}

function historyDates(period) {
  const count = period === "day" ? 1 : period === "week" ? 7 : 30;
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(); date.setDate(date.getDate() - (count - i - 1)); return todayKey(date);
  });
}

function renderHistory() {
  const dates = historyDates(historyPeriod);
  const values = dates.map(date => {
    const item = record(date);
    if (historyMetric === "steps") return Number(item.steps || 0);
    if (historyMetric === "distance") return Number(item.distance || 0);
    if (historyMetric === "training") return trainingMinutes(item);
    return Number(item.water || 0);
  });
  const max = Math.max(1, ...values);
  const total = values.reduce((sum, value) => sum + value, 0);
  const average = total / Math.max(1, values.length);
  const labels = { water: "Liters", steps: "Steps", distance: "Distance", training: "Training minutes" };
  document.querySelector("#history-content").innerHTML = `
    <div class="history-summary">
      <div><strong>${historyMetric === "water" ? total.toFixed(1) : Math.round(total).toLocaleString()}</strong><span>${labels[historyMetric]} total</span></div>
      <div><strong>${historyMetric === "water" ? average.toFixed(1) : Math.round(average).toLocaleString()}</strong><span>Daily average</span></div>
    </div>
    <h3>${labels[historyMetric]} trend</h3>
    <div class="chart">${values.map((value, i) => `<div class="bar" style="height:${value ? Math.max(4, value / max * 100) : 2}%"><span>${historyPeriod === "month" && i % 5 ? "" : i + 1}</span></div>`).join("")}</div>
    <div class="calendar-strip">${dates.map(date => `<button data-open-date="${date}" title="${date}">${Number(date.slice(-2))}</button>`).join("")}</div>`;
  document.querySelectorAll("[data-open-date]").forEach(button => button.addEventListener("click", () => { selectedDate = button.dataset.openDate; location.hash = "today"; }));
}

function goals() {
  main.innerHTML = `
    <section class="page-title"><div><h1>Goals</h1><p>Daily targets</p></div></section>
    ${goalProgressCards()}
    <form class="card" id="goals-form">
      ${goalField("water", "Water (liters)", "0.1")}
      ${goalField("steps", "Steps", "1")}
      ${goalField("distance", "Distance", "0.1")}
      ${goalField("training", "Training (minutes)", "1")}
      <div class="field"><button class="primary full">Save goals</button></div><p id="goals-status" role="status"></p>
    </form>`;
  document.querySelector("#goals-form").addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    Object.keys(state.goals).forEach(key => state.goals[key] = Number(data.get(key)));
    persist(); document.querySelector("#goals-status").textContent = "Goals saved.";
  });
}
function goalField(key, label, step) { return `<div class="field"><label for="${key}-goal">${label}</label><input id="${key}-goal" name="${key}" type="number" min="0" step="${step}" value="${state.goals[key]}" required></div>`; }

function goalProgressCards() {
  const item = record(todayKey());
  const goals = [["Water", item.water || 0, state.goals.water, "L"], ["Steps", item.steps || 0, state.goals.steps, ""], ["Distance", item.distance || 0, state.goals.distance, "km"], ["Training", trainingMinutes(item), state.goals.training, "min"]];
  return `<section class="goal-progress">${goals.map(([name, value, goal, unit]) => {
    const percent = goal ? Math.min(100, Math.round(value / goal * 100)) : 0;
    return `<div class="goal-progress-item"><div><strong>${name}</strong><span>${value} / ${goal} ${unit}</span></div><div class="progress"><span style="width:${percent}%"></span></div></div>`;
  }).join("")}</section>`;
}

function settingsPage() {
  main.innerHTML = `
    <section class="page-title"><div><h1>Settings</h1><p>Personalize ImunApp</p></div></section>
    <form class="card" id="settings-form">
      <div class="field"><label><input id="dark-mode" type="checkbox" ${state.preferences.darkMode ? "checked" : ""}> Dark mode</label></div>
      <div class="field"><label for="glass-size">Default glass size (liters)</label><input id="glass-size" type="number" min="0.05" step="0.05" value="${state.preferences.glassSize}"></div>
      <div class="field"><label for="preferred-units">Water display</label><select id="preferred-units"><option ${state.preferences.preferredUnits === "liters" ? "selected" : ""} value="liters">Liters / glasses</option><option ${state.preferences.preferredUnits === "glasses" ? "selected" : ""} value="glasses">Glasses</option></select></div>
      <div class="field"><label for="custom-training-types">Custom training types (comma separated)</label><input id="custom-training-types" value="${(state.preferences.customTrainingTypes || []).join(", ")}"></div>
      <div class="field"><label for="reminder-enabled"><input id="reminder-enabled" type="checkbox" ${state.reminders.enabled ? "checked" : ""}> In-app reminder</label></div>
      <div class="field"><label for="reminder-time">Reminder time</label><input id="reminder-time" type="time" value="${state.reminders.time}"></div>
      <div class="settings-grid">
        ${colorField("purple", "Main/button")}
        ${colorField("background", "Background")}
        ${colorField("frame", "Cards")}
      </div>
      <div class="field"><button class="primary full">Apply theme</button></div>
    </form>`;
  document.querySelector("#settings-form").addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    settings = { purple: data.get("purple"), background: data.get("background"), frame: data.get("frame"), button: data.get("purple") };
    state.preferences.darkMode = document.querySelector("#dark-mode").checked;
    state.preferences.glassSize = Number(document.querySelector("#glass-size").value || 0.25);
    state.preferences.preferredUnits = document.querySelector("#preferred-units").value;
    state.preferences.customTrainingTypes = document.querySelector("#custom-training-types").value.split(",").map(type => type.trim()).filter(Boolean);
    state.reminders.enabled = document.querySelector("#reminder-enabled").checked;
    state.reminders.time = document.querySelector("#reminder-time").value;
    save(SETTINGS, settings); persist(); applySettings(); applyDarkMode(); route();
  });
}
function colorField(key, label) { return `<div class="field setting-color"><input id="${key}" name="${key}" type="color" value="${settings[key] || defaults.settings[key]}"><label for="${key}" style="margin:0">${label}</label></div>`; }

function account() {
  const localAccount = load(ACCOUNT, null);
  main.innerHTML = `
    <section class="page-title"><div><h1>Data & profile</h1><p>Polina · stored on this device</p></div></section>
    <section class="card">
      <h2>Local profile</h2>
      <form id="local-profile-form"><div class="field"><label for="name">Name</label><input id="name" name="name" value="${escapeHtml(localAccount?.name || MVP_USER_NAME)}"></div><button class="primary full">Save profile</button><p id="profile-status" class="hint" role="status"></p></form>
    </section>
    <section class="card">
      <h2>Backup and restore</h2>
      <p class="hint">ImunApp stores data in this browser. Clearing website data may remove it.</p>
      <div class="backup-actions">
        <button class="secondary" id="export-json">Export JSON</button>
        <button class="secondary" id="export-csv">Export CSV</button>
        <label class="secondary file-button" for="import-json">Import JSON</label>
        <input id="import-json" type="file" accept=".json,application/json" hidden>
      </div>
      <p id="backup-status" class="hint" role="status"></p>
    </section>`;
  document.querySelector("#local-profile-form").addEventListener("submit", event => {
    event.preventDefault();
    save(ACCOUNT, { name: new FormData(event.currentTarget).get("name") || MVP_USER_NAME });
    document.querySelector("#profile-status").textContent = "Profile saved.";
  });
  document.querySelector("#export-json").addEventListener("click", exportJson);
  document.querySelector("#export-csv").addEventListener("click", exportCsv);
  document.querySelector("#import-json").addEventListener("change", importJson);
}

function downloadFile(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function exportJson() {
  downloadFile(`imunapp-${todayKey()}.json`, JSON.stringify({ profile: load(ACCOUNT, null), state, settings }, null, 2), "application/json");
  document.querySelector("#backup-status").textContent = "JSON backup downloaded.";
}

function exportCsv() {
  const rows = [["date","water_liters","steps","distance","distance_unit","training_minutes","note"]];
  Object.entries(state.records).sort(([a], [b]) => a.localeCompare(b)).forEach(([date, item]) => rows.push([date, item.water || 0, item.steps || 0, item.distance || 0, item.distanceUnit || "km", trainingMinutes(item), item.note || ""]));
  const csv = rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\n");
  downloadFile(`imunapp-${todayKey()}.csv`, csv, "text/csv");
  document.querySelector("#backup-status").textContent = "CSV downloaded.";
}

async function importJson(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (!backup.state?.records) throw new Error("Invalid ImunApp backup");
    state = backup.state;
    state.goals = { ...defaults.goals, ...(state.goals || {}) };
    state.preferences = { glassSize: 0.25, preferredUnits: "liters", darkMode: false, ...(state.preferences || {}) };
    state.reminders = { enabled: false, time: "20:00", ...(state.reminders || {}) };
    persist();
    if (backup.settings) { settings = backup.settings; save(SETTINGS, settings); applySettings(); applyDarkMode(); }
    if (backup.profile) save(ACCOUNT, backup.profile);
    document.querySelector("#backup-status").textContent = "Backup restored.";
  } catch (error) {
    document.querySelector("#backup-status").textContent = error.message || "Could not restore backup.";
  }
}

function updateHeader() {
  const helloUser = document.querySelector("#hello-user");
  const aboutButton = document.querySelector("#about-button");
  const settingsButton = document.querySelector("#settings-button");
  helloUser.textContent = `Hello ${MVP_USER_NAME}`;
  aboutButton.hidden = false;
  settingsButton.hidden = false;
  document.querySelector(".bottom-nav").hidden = false;
}

function openSignInDialog() {
  const dialog = document.querySelector("#sign-in-dialog");
  document.querySelector("#sign-in-status").textContent = "";
  if (!cloudConfigured) {
    document.querySelector("#sign-in-status").textContent = "Supabase configuration is required.";
  }
  dialog.showModal();
}

document.querySelectorAll("[data-route]").forEach(button => button.addEventListener("click", () => { location.hash = button.dataset.route; }));
document.querySelector("#settings-button").addEventListener("click", () => { location.hash = "settings"; });
document.querySelector("#about-button").addEventListener("click", () => { location.hash = "about"; });
document.querySelector("#brand-button").addEventListener("click", () => { location.hash = "today"; });
window.addEventListener("hashchange", route);
initSupabase().finally(route);

function checkReminder() {
  if (!state.reminders?.enabled) return;
  const now = new Date();
  const [hour, minute] = state.reminders.time.split(":").map(Number);
  if (now.getHours() === hour && now.getMinutes() === minute) {
    const key = `imunapp-reminder-${todayKey()}`;
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, "shown");
      if (main.firstElementChild) main.insertAdjacentHTML("afterbegin", '<section class="reminder-banner" role="status">ImunApp reminder · time for your daily check-in</section>');
    }
  }
}
setInterval(checkReminder, 30000);
checkReminder();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(console.warn));
}
