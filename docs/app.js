const STORAGE = "imunapp-data-v1";
const SETTINGS = "imunapp-settings-v1";
const ACCOUNT = "imunapp-account-v1";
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
let settings = load(SETTINGS, defaults.settings);

let supabase = null;
let cloudUser = null;
let cloudDisplayName = "";
const cloudConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);

applySettings();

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
  if (!cloudConfigured || !cloudUser) {
    nav.hidden = true;
    main.innerHTML = `
      <section class="card">
        <h1>Sign in required</h1>
        <p>${cloudConfigured ? "Sign in to access your ImunApp data." : "ImunApp needs Supabase configuration before accounts can sign in."}</p>
        <button class="primary" id="signed-out-sign-in">Sign in</button>
      </section>`;
    document.querySelector("#signed-out-sign-in")?.addEventListener("click", openSignInDialog);
    return;
  }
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

function today() {
  const date = todayKey();
  const item = record(date);
  main.innerHTML = `
    <section class="page-title"><div><h1>Today</h1><p>${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p></div></section>
    <section class="grid" aria-label="Today's totals">
      <div class="metric"><strong>${Number(item.water || 0)} L</strong><span>Water · goal ${state.goals.water} L</span></div>
      <div class="metric"><strong>${Number(item.steps || 0).toLocaleString()}</strong><span>Steps · goal ${Number(state.goals.steps).toLocaleString()}</span></div>
      <div class="metric"><strong>${Number(item.distance || 0)} ${escapeHtml(item.distanceUnit || "km")}</strong><span>Distance</span></div>
      <div class="metric"><strong>${trainingMinutes(item)} min</strong><span>Training</span></div>
    </section>
    <form class="card" id="daily-form">
      <h2>Daily activity</h2>
      <div class="grid">
        <div class="field"><label for="water">Water (liters)</label><input id="water" name="water" type="number" min="0" step="0.1" value="${item.water || ""}"></div>
        <div class="field"><label for="steps">Steps</label><input id="steps" name="steps" type="number" min="0" step="1" value="${item.steps || ""}"></div>
        <div class="field"><label for="distance">Distance</label><input id="distance" name="distance" type="number" min="0" step="0.1" value="${item.distance || ""}"></div>
        <div class="field"><label for="distanceUnit">Distance unit</label><select id="distanceUnit" name="distanceUnit"><option ${item.distanceUnit === "km" ? "selected" : ""}>km</option><option ${item.distanceUnit === "mi" ? "selected" : ""}>mi</option></select></div>
      </div>
      <div class="field"><button class="primary full" type="submit">Save daily activity</button></div>
      <p id="daily-status" class="hint" role="status"></p>
    </form>
    <form class="card" id="training-form">
      <h2>Add training</h2>
      <div class="row">
        <div><label for="trainingType">Type</label><select id="trainingType" name="type"><option>Yoga</option><option>Power</option><option>Aerobic</option><option>Running</option><option>Walking</option></select></div>
        <div><label for="duration">Minutes</label><input id="duration" name="duration" type="number" min="1" required></div>
      </div>
      <div class="field"><button class="primary full" type="submit">Add training</button></div>
    </form>
    <section class="card">
      <h2>Trainings</h2>
      <div class="training-list">${item.trainings.length ? item.trainings.map((training, index) => `<div class="training-item"><strong>${escapeHtml(training.type)}</strong><span>${training.duration} min</span><button data-remove-training="${index}" aria-label="Remove ${escapeHtml(training.type)}">Remove</button></div>`).join("") : '<p class="hint">No training entries yet.</p>'}</div>
    </section>`;

  document.querySelector("#daily-form").addEventListener("submit", event => {
    event.preventEvent?.();
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    item.water = Number(data.get("water") || 0);
    item.steps = Number(data.get("steps") || 0);
    item.distance = Number(data.get("distance") || 0);
    item.distanceUnit = data.get("distanceUnit");
    state.distanceUnit = item.distanceUnit;
    persist();
    document.querySelector("#daily-status").textContent = "Saved.";
    route();
  });
  document.querySelector("#training-form").addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    item.trainings.push({ id: crypto.randomUUID?.() || String(Date.now()), type: data.get("type"), duration: Number(data.get("duration")) });
    persist(); route();
  });
  document.querySelectorAll("[data-remove-training]").forEach(button => button.addEventListener("click", () => {
    item.trainings.splice(Number(button.dataset.removeTraining), 1); persist(); route();
  }));
}

function trainingMinutes(item) { return (item.trainings || []).reduce((sum, training) => sum + Number(training.duration || 0), 0); }

let historyPeriod = "week";
function history() {
  main.innerHTML = `
    <section class="page-title"><div><h1>History</h1><p>Daily, weekly, and monthly trends</p></div></section>
    <section class="card">
      <div class="segments" aria-label="Report period"><button data-period="day" class="${historyPeriod === "day" ? "active" : ""}">Day</button><button data-period="week" class="${historyPeriod === "week" ? "active" : ""}">Week</button><button data-period="month" class="${historyPeriod === "month" ? "active" : ""}">Month</button></div>
      <div id="history-content"></div>
    </section>`;
  document.querySelectorAll("[data-period]").forEach(button => button.addEventListener("click", () => { historyPeriod = button.dataset.period; history(); }));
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
  const values = dates.map(date => Number(record(date).water || 0));
  const max = Math.max(1, ...values);
  const waterTotal = values.reduce((a, b) => a + b, 0);
  const stepsTotal = dates.reduce((sum, date) => sum + Number(record(date).steps || 0), 0);
  document.querySelector("#history-content").innerHTML = `
    <div class="grid" style="margin-top:14px"><div class="metric"><strong>${waterTotal.toFixed(1)} L</strong><span>Water</span></div><div class="metric"><strong>${stepsTotal.toLocaleString()}</strong><span>Steps</span></div></div>
    <h3>Water trend</h3><div class="chart">${values.map((value, i) => `<div class="bar" style="height:${Math.max(3, value / max * 100)}%"><span>${historyPeriod === "month" && i % 5 ? "" : i + 1}</span></div>`).join("")}</div>`;
}

function goals() {
  main.innerHTML = `
    <section class="page-title"><div><h1>Goals</h1><p>Daily targets</p></div></section>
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

function settingsPage() {
  main.innerHTML = `
    <section class="page-title"><div><h1>Settings</h1><p>Personalize ImunApp</p></div></section>
    <form class="card" id="settings-form">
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
    save(SETTINGS, settings); applySettings(); route();
  });
}
function colorField(key, label) { return `<div class="field setting-color"><input id="${key}" name="${key}" type="color" value="${settings[key] || defaults.settings[key]}"><label for="${key}" style="margin:0">${label}</label></div>`; }

function account() {
  const localAccount = load(ACCOUNT, null);
  main.innerHTML = `
    <section class="page-title"><div><h1>Account</h1><p>${cloudConfigured ? "Cloud account" : "Local MVP account"}</p></div></section>
    ${cloudUser ? `
      <section class="card"><h2>Signed in</h2><p>${escapeHtml(cloudUser.email)}</p><button id="sign-out" class="secondary">Sign out</button></section>` : `
      <form class="card" id="account-form">
        <h2>${cloudConfigured ? "Sign in" : "Local profile"}</h2>
        ${cloudConfigured ? '<div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" minlength="6" required></div>' : '<div class="field"><label for="name">Name</label><input id="name" name="name" required value="' + escapeHtml(localAccount?.name || "") + '"></div>'}
        <div class="field"><button class="primary full">${cloudConfigured ? "Sign in" : "Save local profile"}</button></div>
        ${cloudConfigured ? '<p class="hint">If no account exists, use Supabase account creation or configure an account outside this MVP.</p>' : '<p class="hint">Cloud sync is off. Data is stored in this browser.</p>'}
        <p id="account-status" role="status"></p>
      </form>`}`;
  document.querySelector("#sign-out")?.addEventListener("click", async () => {
    await supabase.auth.signOut(); cloudUser = null; cloudDisplayName = ""; location.hash = "today"; route();
  });
  document.querySelector("#account-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!cloudConfigured) { save(ACCOUNT, { name: data.get("name") }); document.querySelector("#account-status").textContent = "Local profile saved."; return; }
    const { error } = await supabase.auth.signInWithPassword({ email: data.get("email"), password: data.get("password") });
    const status = document.querySelector("#account-status");
    if (error) { status.className = "error"; status.textContent = error.message; return; }
    const session = await supabase.auth.getSession(); cloudUser = session.data.session?.user || null;
    if (cloudUser) await loadCloudData(); route();
  });
}

function updateHeader() {
  const signInButton = document.querySelector("#sign-in-button");
  const aboutButton = document.querySelector("#about-button");
  const settingsButton = document.querySelector("#settings-button");
  if (cloudUser) {
    signInButton.textContent = `Hello ${cloudDisplayName || "User"}`;
    signInButton.onclick = () => { location.hash = "account"; };
  } else {
    signInButton.textContent = "Sign in";
    signInButton.onclick = openSignInDialog;
  }
  aboutButton.hidden = !cloudUser;
  settingsButton.hidden = !cloudUser;
  document.querySelector(".bottom-nav").hidden = !cloudUser;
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
document.querySelector("#sign-in-button").addEventListener("click", () => cloudUser ? (location.hash = "account") : openSignInDialog());
document.querySelector("#brand-button").addEventListener("click", () => { if (cloudUser) location.hash = "today"; });
document.querySelector("#cancel-sign-in").addEventListener("click", () => document.querySelector("#sign-in-dialog").close());
document.querySelector("#sign-in-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!cloudConfigured) return;
  const status = document.querySelector("#sign-in-status");
  status.textContent = "";
  const data = new FormData(event.currentTarget);
  const { error } = await supabase.auth.signInWithPassword({ email: data.get("email"), password: data.get("password") });
  if (error) {
    status.textContent = error.message;
    return;
  }
  const session = await supabase.auth.getSession();
  cloudUser = session.data.session?.user || null;
  if (cloudUser) {
    await loadCloudProfile();
    await loadCloudData();
  }
  document.querySelector("#sign-in-dialog").close();
  route();
});
window.addEventListener("hashchange", route);
initSupabase().finally(route);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(console.warn));
}
