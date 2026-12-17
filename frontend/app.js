/**
 * 焙单助手 BakeDesk Atelier 前端交互逻辑
 * - 顾客端：小程序左专栏6分区导航 + 常规双层/韩式加高三层动态长高 + 16款自由夹心 + 5款奶油口味与甜度
 *          + 手机端屏幕中央聚光制作弹层（选料即刻居中演出并轻盈自动收拢） + 切面透视 + 严格隐私隔离查单
 * - 商家端：排单推进 + 药丸百分比水位胶囊墙与一键补货 + 成品拍立得拍照打卡 + 每日简报
 */

const state = {
  role: "customer",
  custTab: "order",
  merchTab: "orders",
  diySection: "presets", // presets | base | fillings | cream | notes | checkout
  catalog: null,
  calendar: [],
  summary: null,
  inventoryReport: null,
  showAllPills: false,
  fillingCategory: "all",
  activeFillingSlot: 0, // 0=第1层(下), 1=第2层(中), 2=第3层(加高上层)
  autoPopupEnabled: true,
  spotlightPinned: false,
  form: {
    delivery_date: "",
    delivery_slot: "下午 14:00-17:00",
    delivery_type: "pickup",
    size_inch: 6,
    cake_height: "standard", // standard (2层) | tall (韩式加高3层)
    sponge_code: "original",
    fillings: ["", ""], // 动态长度：2 或 3
    cream_flavor: "classic_milk",
    sweetness: "less_50",
    preset_code: "",
    frosting_color: "ivory",
    addons: [],
    card_text: "",
    allergies: "",
    hasCoated: false,
  },
  isCutaway: false,
  latestQuote: null,
  merchDateFilter: "upcoming",
  lastCreatedOrderId: "",
  trackMode: "order_id",
  activeTrackParams: null,
  restockTarget: null,
  photoUploadOrder: null,
  photoDraftDataUrl: "",
};

const MY_ORDERS_STORAGE_KEY = "bakedesk_my_order_ids_v1";
let animTimer1 = null;
let animTimer2 = null;
let animTimer3 = null;
let replayTimers = [];
let spotlightAutoCloseTimer = null;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg, type = "info") {
  const wrap = $("toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-6px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `请求失败（${res.status}）`);
  }
  return data;
}

function formatDateOffset(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getWeekdayLabel(isoDate) {
  if (isoDate === formatDateOffset(0)) return "今天";
  if (isoDate === formatDateOffset(1)) return "明天";
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return names[new Date(`${isoDate}T00:00:00`).getDay()];
}

function getMyLocalOrderIds() {
  try {
    const list = JSON.parse(localStorage.getItem(MY_ORDERS_STORAGE_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveMyLocalOrderId(orderId) {
  const list = getMyLocalOrderIds().filter((id) => id !== orderId);
  list.unshift(orderId);
  try {
    localStorage.setItem(MY_ORDERS_STORAGE_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    // 忽略
  }
}

function clearMyLocalOrderIds() {
  try {
    localStorage.removeItem(MY_ORDERS_STORAGE_KEY);
  } catch {
    // 忽略
  }
}

function getMaxLayers() {
  return state.form.cake_height === "tall" ? 3 : 2;
}

function getSelectedFillingsList() {
  return state.form.fillings.slice(0, getMaxLayers()).filter(Boolean);
}

function isMobileViewport() {
  return window.innerWidth <= 920;
}

// ---------------- 手机端屏幕中央聚光制作弹层控制 ----------------
function openMobileSpotlight(durationMs = 2100, pinned = false) {
  if (!isMobileViewport()) return;
  if (!pinned && !state.autoPopupEnabled) return;

  const col = $("diyStageColumn");
  const bar = $("spotlightTimerBar");
  const pinBtn = $("btnPinSpotlight");

  clearTimeout(spotlightAutoCloseTimer);
  state.spotlightPinned = pinned;
  col.classList.add("spotlight-open");

  bar.classList.remove("running");
  bar.style.width = pinned ? "0%" : "100%";

  if (pinned) {
    pinBtn.textContent = "📌 已停留欣赏";
    pinBtn.classList.add("active-chip");
  } else {
    pinBtn.textContent = "📌 留着欣赏";
    pinBtn.classList.remove("active-chip");
    bar.style.setProperty("--spotlight-ms", `${durationMs}ms`);
    void bar.offsetWidth;
    bar.classList.add("running");
    spotlightAutoCloseTimer = setTimeout(() => {
      if (!state.spotlightPinned) closeMobileSpotlight();
    }, durationMs);
  }
}

function pinMobileSpotlight() {
  clearTimeout(spotlightAutoCloseTimer);
  state.spotlightPinned = true;
  const bar = $("spotlightTimerBar");
  bar.classList.remove("running");
  bar.style.width = "0%";
  const pinBtn = $("btnPinSpotlight");
  pinBtn.textContent = "📌 已停留欣赏";
  pinBtn.classList.add("active-chip");
}

function closeMobileSpotlight() {
  clearTimeout(spotlightAutoCloseTimer);
  state.spotlightPinned = false;
  $("diyStageColumn").classList.remove("spotlight-open");
  $("spotlightTimerBar").classList.remove("running");
}

// ---------------- 左侧 6 分区专栏切换与徽章同步 ----------------
function switchDiySection(secName) {
  state.diySection = secName;
  document.querySelectorAll("#diySidebarNav [data-diy-sec]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.diySec === secName);
  });
  document.querySelectorAll(".diy-section-panels [data-sec-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.secPanel === secName);
  });
}

function updateSidebarNavBadges() {
  const maxL = getMaxLayers();
  const filledCount = getSelectedFillingsList().length;
  $("navMetaBase").textContent = `${state.form.size_inch}寸·${maxL}层`;
  $("navMetaFillings").textContent = `${filledCount}/${maxL}层`;

  const cfObj = state.catalog?.cream_flavors.find((c) => c.code === state.form.cream_flavor);
  const shortCf = (cfObj?.name || "原味").replace(/动物奶油|茶奶油|奶油|（含坚果）/g, "").slice(0, 4);
  $("navMetaCream").textContent = state.form.addons.length ? `${shortCf}+${state.form.addons.length}` : shortCf;

  const hasCard = Boolean(state.form.card_text.trim());
  const hasAllergy = Boolean(state.form.allergies.trim());
  $("navMetaNotes").textContent = hasAllergy ? "有忌口" : hasCard ? "已写字" : "可选";

  const custName = $("inputCustomerName")?.value.trim();
  $("navMetaCheckout").textContent = state.form.delivery_date
    ? custName
      ? "可提交"
      : state.form.delivery_date.slice(5)
    : "待填";
}

// ---------------- 灵气粒子与 3胚2夹心 ↔ 4胚3夹心韩式加高 SVG 动画 ----------------
function spawnCakeSparkles(count = 10, palette = ["✦", "✧", "✨", "·"]) {
  const layer = $("sparkleLayer");
  if (!layer) return;
  const colors = ["#d89b48", "#e57a65", "#f3c969", "#c95736", "#d68ba0"];
  for (let i = 0; i < count; i++) {
    const el = document.createElement("span");
    el.className = "sparkle-particle";
    el.textContent = palette[i % palette.length];
    el.style.left = `${20 + Math.random() * 60}%`;
    el.style.top = `${20 + Math.random() * 50}%`;
    el.style.color = colors[i % colors.length];
    el.style.animationDelay = `${Math.round(Math.random() * 180)}ms`;
    el.style.setProperty("--dx-mid", `${Math.round((Math.random() - 0.5) * 32)}px`);
    el.style.setProperty("--dx-end", `${Math.round((Math.random() - 0.5) * 62)}px`);
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }
}

function triggerFrostingSwirl() {
  const svg = $("diyCakeSvg");
  svg.classList.remove("frosting-swirl");
  void svg.offsetWidth;
  svg.classList.add("frosting-swirl");
  spawnCakeSparkles(8, ["✦", "✧", "✨"]);
}

function updateHeightVisuals() {
  const isTall = state.form.cake_height === "tall";
  const svg = $("diyCakeSvg");
  svg.classList.toggle("tall-mode", isTall);
  $("cakeTallExtraGroup").classList.toggle("hidden", !isTall);
}

function updateSpongeVisuals() {
  const sp = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code) || {
    hex_top: "#FBE3B6",
    hex_side_a: "#F8DB9F",
    hex_side_b: "#E4B265",
    stroke: "#D69E4E",
    speckle: "#C98F3E",
  };
  $("spongeStopA").setAttribute("stop-color", sp.hex_side_a);
  $("spongeStopB").setAttribute("stop-color", sp.hex_side_b);
  document.querySelectorAll(".sponge-side").forEach((el) => el.setAttribute("stroke", sp.stroke));
  document.querySelectorAll(".sponge-top").forEach((el) => {
    el.setAttribute("fill", sp.hex_top);
    el.setAttribute("stroke", sp.stroke);
  });
  document.querySelectorAll(".sponge-speckle").forEach((el) => el.setAttribute("fill", sp.speckle));
  if (!state.form.hasCoated) {
    $("cakeTopSurface").setAttribute("fill", sp.hex_top);
    $("cakeTopSurface").setAttribute("stroke", sp.stroke);
  }
}

function getFillingSvgAtY(fillingCode, baseY) {
  if (!fillingCode) return "";
  const fl = state.catalog?.fillings.find((f) => f.code === fillingCode);
  const col = fl?.color || "#E63946";

  if (fillingCode === "strawberry") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9" fill="#FFF7F4" stroke="#F4D3D3" stroke-width="1"/>
      <path class="filling-piece" style="animation-delay:60ms" d="M 97 ${baseY} Q 105 ${baseY - 11} 113 ${baseY} Q 105 ${baseY + 7} 97 ${baseY} Z" fill="#E63946"/>
      <path class="filling-piece" style="animation-delay:110ms" d="M 131 ${baseY + 2} Q 140 ${baseY - 10} 149 ${baseY + 2} Q 140 ${baseY + 9} 131 ${baseY + 2} Z" fill="#EF476F"/>
      <path class="filling-piece" style="animation-delay:150ms" d="M 169 ${baseY + 2} Q 178 ${baseY - 10} 187 ${baseY + 2} Q 178 ${baseY + 9} 169 ${baseY + 2} Z" fill="#E63946"/>
      <path class="filling-piece" style="animation-delay:190ms" d="M 204 ${baseY - 1} Q 212 ${baseY - 11} 220 ${baseY - 1} Q 212 ${baseY + 7} 204 ${baseY - 1} Z" fill="#EF476F"/>
    `;
  }
  if (fillingCode === "mango" || fillingCode === "white_peach") {
    const c1 = fillingCode === "mango" ? "#FFB703" : "#FFB5C5";
    const c2 = fillingCode === "mango" ? "#FB8500" : "#F28BA8";
    const bg = fillingCode === "mango" ? "#FFF2C2" : "#FFF0F4";
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9" fill="${bg}"/>
      <rect class="filling-piece" style="animation-delay:55ms" x="98" y="${baseY - 6}" width="16" height="10" rx="3.5" fill="${c1}"/>
      <rect class="filling-piece" style="animation-delay:100ms" x="128" y="${baseY - 4}" width="17" height="10" rx="3.5" fill="${c2}"/>
      <rect class="filling-piece" style="animation-delay:145ms" x="160" y="${baseY - 5}" width="17" height="10" rx="3.5" fill="${c1}"/>
      <rect class="filling-piece" style="animation-delay:185ms" x="195" y="${baseY - 6}" width="16" height="10" rx="3.5" fill="${c2}"/>
    `;
  }
  if (fillingCode === "green_grape") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9" fill="#F1FAEC"/>
      <ellipse class="filling-piece" style="animation-delay:60ms" cx="108" cy="${baseY}" rx="9" ry="6" fill="#90BE6D" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:105ms" cx="138" cy="${baseY + 2}" rx="10" ry="6.2" fill="#A7D184" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:150ms" cx="172" cy="${baseY + 2}" rx="10" ry="6.2" fill="#90BE6D" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:190ms" cx="204" cy="${baseY}" rx="9" ry="6" fill="#A7D184" stroke="#6E9E4C" stroke-width="1"/>
    `;
  }
  if (fillingCode === "blueberry_jam" || fillingCode === "grape_boba") {
    const dotCol = fillingCode === "blueberry_jam" ? "#3F3D85" : "#A348A6";
    const bgCol = fillingCode === "blueberry_jam" ? "#CFCFF0" : "#F3D9F4";
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9" fill="${bgCol}"/>
      <circle class="filling-piece" style="animation-delay:55ms" cx="104" cy="${baseY}" r="5.5" fill="${dotCol}"/>
      <circle class="filling-piece" style="animation-delay:85ms" cx="125" cy="${baseY + 2}" r="5" fill="${dotCol}" opacity="0.88"/>
      <circle class="filling-piece" style="animation-delay:115ms" cx="148" cy="${baseY + 1}" r="5.8" fill="${dotCol}"/>
      <circle class="filling-piece" style="animation-delay:145ms" cx="172" cy="${baseY + 2}" r="5.2" fill="${dotCol}" opacity="0.9"/>
      <circle class="filling-piece" style="animation-delay:175ms" cx="195" cy="${baseY + 1}" r="5.5" fill="${dotCol}"/>
      <circle class="filling-piece" style="animation-delay:200ms" cx="214" cy="${baseY - 1}" r="4.8" fill="${dotCol}" opacity="0.85"/>
    `;
  }
  if (fillingCode === "pull_mochi") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9.5" fill="#FFFDFB" stroke="#E5D6C8" stroke-width="1.2"/>
      <ellipse class="filling-piece" style="animation-delay:70ms" cx="118" cy="${baseY + 1}" rx="18" ry="5.5" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:130ms" cx="162" cy="${baseY + 2}" rx="20" ry="6" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:180ms" cx="202" cy="${baseY + 1}" rx="16" ry="5.5" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
    `;
  }
  if (fillingCode === "oreo_valrhona" || fillingCode === "hazelnut_crunch" || fillingCode === "salted_yolk_floss") {
    const cMain = col;
    const cSub = fillingCode === "oreo_valrhona" ? "#1E1816" : fillingCode === "hazelnut_crunch" ? "#543018" : "#F3B63F";
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="71" ry="9" fill="${cMain}" opacity="0.28"/>
      <circle class="filling-piece" style="animation-delay:55ms" cx="105" cy="${baseY}" r="5.5" fill="${cMain}"/>
      <rect class="filling-piece" style="animation-delay:90ms" x="122" y="${baseY - 4}" width="11" height="8" rx="3" fill="${cSub}"/>
      <circle class="filling-piece" style="animation-delay:125ms" cx="152" cy="${baseY + 2}" r="6" fill="${cMain}"/>
      <rect class="filling-piece" style="animation-delay:160ms" x="172" y="${baseY - 4}" width="12" height="8" rx="3" fill="${cSub}"/>
      <circle class="filling-piece" style="animation-delay:195ms" cx="204" cy="${baseY}" r="5.8" fill="${cMain}"/>
    `;
  }

  return `
    <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="${baseY}" rx="72" ry="9.5" fill="${col}" stroke="rgba(0,0,0,0.12)" stroke-width="1"/>
    <path class="filling-piece" style="animation-delay:90ms" d="M 94 ${baseY} Q 116 ${baseY + 8} 138 ${baseY} Q 160 ${baseY + 8} 182 ${baseY} Q 204 ${baseY + 8} 226 ${baseY}" fill="none" stroke="rgba(255,255,255,0.52)" stroke-width="3.2" stroke-linecap="round"/>
  `;
}

function updateFrostingVisuals() {
  const coat = $("cakeFrostingCoat");
  const topSurf = $("cakeTopSurface");
  const piping = $("cakeCreamPiping");
  const colors = state.catalog?.frosting_colors || [];
  const chosen = colors.find((c) => c.code === state.form.frosting_color) || {
    hex_top: "#FFFDF9",
    hex_side: "#F8EFE4",
    stroke: "#EAD9C7",
  };

  if (!state.form.hasCoated) {
    coat.classList.add("uncoated");
    piping.classList.add("uncoated");
    updateSpongeVisuals();
    return;
  }

  coat.classList.remove("uncoated");
  piping.classList.remove("uncoated");
  coat.setAttribute("fill", chosen.hex_side);
  coat.setAttribute("stroke", chosen.stroke);
  topSurf.setAttribute("fill", chosen.hex_top);
  topSurf.setAttribute("stroke", chosen.stroke);
  piping.setAttribute("fill", chosen.hex_top);
  piping.setAttribute("stroke", chosen.stroke);
}

function playSlotFillingAnimation(slotIdx, fillingCode, fillingName, autoCoat = true, triggerSpotlight = true) {
  const svg = $("diyCakeSvg");
  const caption = $("cakeActionCaption");
  const maxL = getMaxLayers();

  state.isCutaway = false;
  svg.classList.remove("cutaway-mode");
  $("btnPeekFilling").classList.remove("peeking");
  $("btnPeekFilling").textContent = "🔪 切面";

  if (triggerSpotlight) openMobileSpotlight(2150, false);

  const allFilled = getSelectedFillingsList().length >= maxL;

  if (slotIdx === 0) {
    clearTimeout(animTimer1);
    svg.classList.remove("mid-bounce");
    svg.classList.add("mid-open");
    caption.textContent = `🥣 掀开底层毛坯，塞入第 1 层「${fillingName}」...`;
    setTimeout(() => {
      $("cakeFillingLayer1").innerHTML = getFillingSvgAtY(fillingCode, 204);
      spawnCakeSparkles(9, ["✦", "✧", "✨"]);
    }, 180);
    animTimer1 = setTimeout(() => {
      svg.classList.remove("mid-open");
      svg.classList.add("mid-bounce");
      if (autoCoat && allFilled) {
        state.form.hasCoated = true;
        updateFrostingVisuals();
      }
      caption.textContent = allFilled
        ? `✨ 第 1 层已塞满「${fillingName}」！点「🔪 切面」赏断面`
        : `✨ 第 1 层「${fillingName}」已就位，继续挑选下一层夹心吧`;
    }, 760);
  } else if (slotIdx === 1) {
    clearTimeout(animTimer2);
    svg.classList.remove("upper-open");
    svg.classList.add("upper-open");
    caption.textContent = `🥣 掀开中上层，塞入第 2 层「${fillingName}」...`;
    setTimeout(() => {
      $("cakeFillingLayer2").innerHTML = getFillingSvgAtY(fillingCode, 171);
      spawnCakeSparkles(10, ["✦", "✧", "✨"]);
    }, 180);
    animTimer2 = setTimeout(() => {
      svg.classList.remove("upper-open");
      if (autoCoat && allFilled) {
        state.form.hasCoated = true;
        updateFrostingVisuals();
        spawnCakeSparkles(8, ["✨", "✧"]);
      }
      caption.textContent = allFilled
        ? `✨ ${maxL}层夹心全满并抹好奶油外衣！`
        : `✨ 第 2 层「${fillingName}」已塞好，再挑第 3 层加高夹心！`;
    }, 760);
  } else {
    // 韩式加高第 3 层夹心！
    clearTimeout(animTimer3);
    svg.classList.add("lid-open");
    caption.textContent = `🥣 掀开顶层戚风，塞入加高第 3 层「${fillingName}」...`;
    setTimeout(() => {
      $("cakeFillingLayer3").innerHTML = getFillingSvgAtY(fillingCode, 139);
      spawnCakeSparkles(12, ["✦", "✧", "✨"]);
    }, 180);
    animTimer3 = setTimeout(() => {
      svg.classList.remove("lid-open");
      if (autoCoat) {
        state.form.hasCoated = true;
        updateFrostingVisuals();
        spawnCakeSparkles(10, ["✨", "✧"]);
      }
      caption.textContent = `✨ 韩式加高 3 层夹心大满贯完成！`;
    }, 760);
  }
}

function replayCeremonyCraft(keepSpotlightPinned = false) {
  replayTimers.forEach((t) => clearTimeout(t));
  replayTimers = [];

  if (!getSelectedFillingsList().length) {
    const topPreset = state.catalog?.presets?.[0];
    if (topPreset) applyPresetCombo(topPreset, false);
  }
  const maxL = getMaxLayers();
  const fList = state.form.fillings.slice(0, maxL);
  const savedAddons = [...state.form.addons];

  openMobileSpotlight(maxL === 3 ? 3750 : 2850, keepSpotlightPinned);

  state.form.hasCoated = false;
  $("cakeFillingLayer1").innerHTML = "";
  $("cakeFillingLayer2").innerHTML = "";
  $("cakeFillingLayer3").innerHTML = "";
  ["addonFruitLayer", "addonMacaronLayer", "addonCrownLayer", "addonCandleLayer", "addonRibbonLayer"].forEach(
    (id) => ($(id).innerHTML = "")
  );
  updateHeightVisuals();
  updateSpongeVisuals();
  updateFrostingVisuals();
  $("cakeActionCaption").textContent =
    maxL === 3 ? "🎬 仪式感重播：韩式加高 4 层现烤毛坯胚就位..." : "🎬 仪式感重播：3 层现烤毛坯戚风胚就位...";

  let tOffset = 320;
  fList.forEach((code, idx) => {
    if (!code) return;
    const fObj = state.catalog?.fillings.find((f) => f.code === code);
    const isLast = idx === fList.length - 1;
    replayTimers.push(
      setTimeout(() => {
        playSlotFillingAnimation(idx, code, fObj?.name || `第${idx + 1}层`, isLast, false);
      }, tOffset)
    );
    tOffset += 920;
  });

  replayTimers.push(
    setTimeout(() => {
      state.form.hasCoated = true;
      updateFrostingVisuals();
      triggerFrostingSwirl();
      state.form.addons = savedAddons;
      renderCakeAddonsSvg();
      spawnCakeSparkles(15, ["✨", "✦", "✧", "★"]);
      updateCakePlaqueAndHeader();
      $("cakeActionCaption").textContent = "✨ 专属定制蛋糕出炉！点「🔪 切面」赏饱满断面";
    }, tOffset + 120)
  );
}

function renderCakeAddonsSvg() {
  const addons = new Set(state.form.addons);

  $("addonFruitLayer").innerHTML = addons.has("extra_fruit")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <path d="M 118 132 Q 126 116 134 132 Q 126 139 118 132 Z" fill="#E63946"/>
        <path d="M 123 121 L 126 125 L 129 121 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:70ms">
        <path d="M 148 129 Q 158 112 168 129 Q 158 137 148 129 Z" fill="#D62828"/>
        <path d="M 155 117 L 158 122 L 161 117 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <path d="M 184 132 Q 192 116 200 132 Q 192 139 184 132 Z" fill="#E63946"/>
        <path d="M 189 121 L 192 125 L 195 121 Z" fill="#2A9D8F"/>
      </g>
      <circle class="addon-pop" style="animation-delay:180ms" cx="140" cy="134" r="5" fill="#3D405B"/>
      <circle class="addon-pop" style="animation-delay:210ms" cx="176" cy="134" r="5" fill="#3D405B"/>
    `
    : "";

  $("addonMacaronLayer").innerHTML = addons.has("macaron_ring")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <ellipse cx="102" cy="139" rx="9" ry="5.5" fill="#FFB5C2" stroke="#E891A1" stroke-width="1"/>
        <line x1="94" y1="139" x2="110" y2="139" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:80ms">
        <ellipse cx="218" cy="139" rx="9" ry="5.5" fill="#FDE49B" stroke="#E4C16B" stroke-width="1"/>
        <line x1="210" y1="139" x2="226" y2="139" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <ellipse cx="160" cy="147" rx="9" ry="5" fill="#BCE3C5" stroke="#8FBF9B" stroke-width="1"/>
        <line x1="152" y1="147" x2="168" y2="147" stroke="#FFF" stroke-width="1.6"/>
      </g>
    `
    : "";

  $("addonCrownLayer").innerHTML = addons.has("crown_topper")
    ? `
      <g class="addon-pop">
        <path d="M 138 124 L 143 100 L 154 114 L 160 95 L 166 114 L 177 100 L 182 124 Z"
              fill="#F3C969" stroke="#C89226" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="143" cy="99" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="160" cy="94" r="3.6" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="177" cy="99" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <rect x="137" y="122" width="46" height="5" rx="2.5" fill="#E3B146" stroke="#C89226" stroke-width="1"/>
      </g>
    `
    : "";

  const candleX = addons.has("crown_topper") ? 198 : 160;
  $("addonCandleLayer").innerHTML = addons.has("number_candle")
    ? `
      <g class="addon-pop">
        <rect x="${candleX - 3.5}" y="94" width="7" height="35" rx="3" fill="#F8D277" stroke="#C99228" stroke-width="1.2"/>
        <line x1="${candleX - 3}" y1="102" x2="${candleX + 3}" y2="106" stroke="#FFF4D1" stroke-width="1.4"/>
        <line x1="${candleX - 3}" y1="112" x2="${candleX + 3}" y2="116" stroke="#FFF4D1" stroke-width="1.4"/>
        <path class="candle-flame" d="M ${candleX} 79 Q ${candleX + 6} 88 ${candleX} 93 Q ${candleX - 6} 88 ${candleX} 79 Z" fill="#FF9F1C"/>
        <path class="candle-flame" d="M ${candleX} 84 Q ${candleX + 3} 89 ${candleX} 92 Q ${candleX - 3} 89 ${candleX} 84 Z" fill="#FFF3B0"/>
      </g>
    `
    : "";

  $("addonRibbonLayer").innerHTML = addons.has("ribbon_bow")
    ? `
      <g class="addon-pop">
        <path d="M 86 223 Q 160 237 234 223" fill="none" stroke="#9B2226" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M 160 229 Q 142 219 138 232 Q 144 241 160 231 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 160 229 Q 178 219 182 232 Q 176 241 160 231 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 157 232 L 146 250 L 154 248 L 160 234 Z" fill="#9B2226"/>
        <path d="M 163 232 L 174 250 L 166 248 L 160 234 Z" fill="#9B2226"/>
        <circle cx="160" cy="230" r="4" fill="#D43D42" stroke="#7A181B" stroke-width="1.2"/>
      </g>
    `
    : "";
}

function updateCakePlaqueAndHeader() {
  const cardText = state.form.card_text.trim();
  const plaque = $("cakeCardPlaque");
  if (cardText) {
    plaque.classList.remove("hidden");
    $("cakeCardTextSvg").textContent = cardText.length > 12 ? `${cardText.slice(0, 11)}…` : cardText;
  } else {
    plaque.classList.add("hidden");
  }

  const htTag = state.form.cake_height === "tall" ? "韩式加高3层" : "常规双层";
  const spObj = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code);
  const fList = getSelectedFillingsList().map(
    (code) => state.catalog?.fillings.find((f) => f.code === code)?.name || code
  );
  if (fList.length) {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸${htTag} · ${spObj?.name || ""}`;
    $("diyEyebrowText").textContent = `夹心：${fList.join(" + ")}`;
  } else {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸${htTag} · ${spObj?.name || "毛坯戚风胚"}`;
    $("diyEyebrowText").textContent = "互动 DIY 蛋糕台 · 100% 动物淡奶油";
  }

  const svg = $("diyCakeSvg");
  svg.classList.remove("size-4", "size-6", "size-8");
  svg.classList.add(`size-${state.form.size_inch}`);
  updateSidebarNavBadges();
}

// ---------------- 顾客端 6 分区选项渲染 ----------------
function setCakeHeightMode(heightCode, animate = true) {
  state.form.cake_height = heightCode === "tall" ? "tall" : "standard";
  const maxL = getMaxLayers();
  if (maxL === 3 && state.form.fillings.length < 3) {
    state.form.fillings.push("");
  } else if (maxL === 2 && state.form.fillings.length > 2) {
    state.form.fillings = state.form.fillings.slice(0, 2);
    $("cakeFillingLayer3").innerHTML = "";
  }
  if (state.activeFillingSlot >= maxL) {
    state.activeFillingSlot = maxL - 1;
  }
  updateHeightVisuals();
  renderCatalogOptions();
  renderCalendar();
  updateCakePlaqueAndHeader();
  refreshQuoteAndGuard();
  if (animate) {
    openMobileSpotlight(1900, false);
    spawnCakeSparkles(10, ["✨", "✦"]);
    $("cakeActionCaption").textContent =
      maxL === 3
        ? "🗼 蛋糕长高变身「韩式加高 4 胚 3 层夹心」Tall Cake！"
        : "🎂 已切换为「常规经典 3 胚 2 层夹心」黄金比例";
  }
}

function applyPresetCombo(preset, animate = true) {
  state.form.preset_code = preset.code;
  state.form.cake_height = preset.cake_height || "standard";
  const maxL = getMaxLayers();
  state.form.sponge_code = preset.sponge_code;
  state.form.fillings = Array.from({ length: maxL }, (_, i) => preset.fillings[i] || "");
  state.form.cream_flavor = preset.cream_flavor || "classic_milk";
  state.form.sweetness = preset.sweetness || "less_50";
  state.form.frosting_color = preset.frosting_color || "ivory";
  state.activeFillingSlot = maxL - 1;
  updateHeightVisuals();
  updateSpongeVisuals();
  renderCatalogOptions();
  renderCalendar();
  updateCakePlaqueAndHeader();
  refreshQuoteAndGuard();
  if (animate) {
    replayCeremonyCraft(false);
  }
}

function renderFillingSlotsBar() {
  const maxL = getMaxLayers();
  const bar = $("fillingSlotsBar");
  $("fillingRuleHint").textContent = maxL === 3 ? "韩式加高 · 任选 3 层夹心" : "常规经典 · 任选 2 层夹心";

  const layerLabels = ["第 1 层（下层）", "第 2 层（中层）", "第 3 层（加高上层）"];
  bar.innerHTML = Array.from({ length: maxL }, (_, idx) => {
    const code = state.form.fillings[idx];
    const obj = state.catalog?.fillings.find((f) => f.code === code);
    const activeCls = state.activeFillingSlot === idx ? "active" : "";
    const filledCls = obj ? "filled" : "";
    const extra = obj ? Number(obj.extra_by_size?.[state.form.size_inch] || 0) : 0;
    return `
      <button type="button" class="slot-box ${activeCls} ${filledCls}" data-slot-idx="${idx}">
        <span class="slot-tag">${layerLabels[idx]}</span>
        <strong>
          ${
            obj
              ? `<span class="filling-dot" style="background:${obj.color}"></span>${escapeHtml(obj.name)}${extra > 0 ? ` (+¥${extra})` : ""}`
              : "点下方选料塞入"
          }
        </strong>
      </button>`;
  }).join("");

  bar.querySelectorAll("[data-slot-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeFillingSlot = Number(btn.dataset.slotIdx);
      renderFillingSlotsBar();
    });
  });
}

function renderCalendar() {
  const grid = $("calendarGrid");
  if (!state.calendar.length) {
    grid.innerHTML = `<div class="empty-state">暂无可预约档期</div>`;
    return;
  }
  const szCap = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch)?.capacity_cost ?? 1.0;
  const htExtra = state.catalog?.heights.find((h) => h.code === state.form.cake_height)?.capacity_extra ?? 0.0;
  const needed = Number((szCap + htExtra).toFixed(2));

  if (!state.form.delivery_date) {
    const firstOk = state.calendar.find((d) => d.remaining_points + 1e-9 >= needed);
    if (firstOk) state.form.delivery_date = firstOk.date;
  }

  grid.innerHTML = state.calendar
    .map((day) => {
      const canFit = day.remaining_points + 1e-9 >= needed;
      const isFull = !canFit;
      const cls = ["cal-day-btn", isFull ? "full" : day.load_level, state.form.delivery_date === day.date ? "selected" : ""]
        .filter(Boolean)
        .join(" ");
      const capText = isFull
        ? day.remaining_points <= 0
          ? "已满载"
          : `仅剩${day.remaining_points}点`
        : `剩 ${day.remaining_points} 点`;
      return `
        <button type="button" class="${cls}" data-pick-date="${day.date}" ${isFull ? "disabled" : ""}>
          <span class="cal-weekday">${getWeekdayLabel(day.date)}</span>
          <span class="cal-md">${day.date.slice(5)}</span>
          <span class="cal-cap ${isFull ? "full" : day.load_level}">${capText}</span>
        </button>`;
    })
    .join("");

  grid.querySelectorAll("[data-pick-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_date = btn.dataset.pickDate;
      renderCalendar();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
    });
  });
  updateSidebarNavBadges();
}

function renderCatalogOptions() {
  const cat = state.catalog;
  if (!cat) return;

  // 1. 纠结党 6 款热门零踩雷特调
  $("presetGrid").innerHTML = cat.presets
    .map(
      (p) => `
      <button type="button" class="preset-card ${state.form.preset_code === p.code ? "selected" : ""}" data-preset="${p.code}">
        <div class="preset-title-row">
          <span class="preset-name">${escapeHtml(p.name)}</span>
          <span class="opt-tag ${p.badge.includes("坚果") ? "nut" : ""}">${escapeHtml(p.badge)}</span>
        </div>
        <span class="opt-desc">${escapeHtml(p.desc)}</span>
      </button>`
    )
    .join("");
  $("presetGrid").querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = cat.presets.find((x) => x.code === btn.dataset.preset);
      if (p) applyPresetCombo(p, true);
    });
  });

  // 2. 尺寸选择
  $("sizeGrid").innerHTML = cat.sizes
    .map(
      (sz) => `
      <button type="button" class="opt-card ${state.form.size_inch === sz.size_inch ? "selected" : ""}" data-size="${sz.size_inch}">
        <div class="opt-title-row">
          <span class="opt-title">${sz.size_inch}寸</span>
          <span class="opt-price">¥${sz.base_price}</span>
        </div>
        <span class="opt-desc">${escapeHtml(sz.label.replace(/^\d寸/, ""))}</span>
      </button>`
    )
    .join("");
  $("sizeGrid").querySelectorAll("[data-size]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.size_inch = Number(btn.dataset.size);
      updateCakePlaqueAndHeader();
      renderCatalogOptions();
      renderCalendar();
      refreshQuoteAndGuard();
      openMobileSpotlight(1650, false);
      $("cakeActionCaption").textContent = `📏 已切换为 ${state.form.size_inch} 寸现烤戚风胚`;
    });
  });

  // 3. 层高选择（常规 2 层 vs 韩式加高 3 层 Tall Cake）
  $("heightGrid").innerHTML = cat.heights
    .map(
      (h) => `
      <button type="button" class="opt-card ${state.form.cake_height === h.code ? "selected" : ""}" data-height="${h.code}">
        <div class="opt-title-row">
          <span class="opt-title">${escapeHtml(h.short_name)}</span>
          <span class="opt-price">${h.extra_price > 0 ? `+¥${h.extra_price}` : "默认"}</span>
        </div>
        <span class="opt-desc">${escapeHtml(h.desc)}</span>
      </button>`
    )
    .join("");
  $("heightGrid").querySelectorAll("[data-height]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.preset_code = "";
      setCakeHeightMode(btn.dataset.height, true);
    });
  });

  // 4. 4 款现烤风味胚
  $("spongeGrid").innerHTML = cat.sponges
    .map(
      (sp) => `
      <button type="button" class="opt-card ${state.form.sponge_code === sp.code ? "selected" : ""}" data-sponge="${sp.code}">
        <div class="opt-title-row">
          <span class="opt-title" style="display:inline-flex;align-items:center;gap:6px;">
            <span class="filling-dot" style="background:${sp.hex_side_a}"></span>
            ${escapeHtml(sp.name)}
          </span>
          <span class="opt-price">${sp.extra_price > 0 ? `+¥${sp.extra_price}` : "默认"}</span>
        </div>
        <span class="opt-desc">${escapeHtml(sp.desc)}</span>
      </button>`
    )
    .join("");
  $("spongeGrid").querySelectorAll("[data-sponge]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.sponge_code = btn.dataset.sponge;
      state.form.preset_code = "";
      updateSpongeVisuals();
      openMobileSpotlight(1750, false);
      spawnCakeSparkles(8, ["✦", "✧"]);
      renderCatalogOptions();
      updateCakePlaqueAndHeader();
      refreshQuoteAndGuard();
      const spObj = cat.sponges.find((s) => s.code === state.form.sponge_code);
      $("cakeActionCaption").textContent = `🍞 现烤毛坯胚已切换为「${spObj?.name || ""}」`;
    });
  });

  // 5. 16 款自由夹心（动态适配 2 层或 3 层槽位）
  renderFillingSlotsBar();
  const maxL = getMaxLayers();
  const activeFillings = state.form.fillings.slice(0, maxL);
  const visibleFillings =
    state.fillingCategory === "all"
      ? cat.fillings
      : cat.fillings.filter((f) => f.category === state.fillingCategory);

  $("fillingGrid").innerHTML = visibleFillings
    .map((fl) => {
      const extra = Number(fl.extra_by_size?.[state.form.size_inch] || 0);
      const hitLayers = activeFillings
        .map((code, i) => (code === fl.code ? `第${i + 1}层` : ""))
        .filter(Boolean);
      const selected = hitLayers.length > 0;
      return `
        <button type="button" class="opt-card ${selected ? "selected" : ""}" data-filling="${fl.code}">
          <div class="opt-title-row">
            <span class="opt-title" style="display:inline-flex;align-items:center;gap:5px;">
              <span class="filling-dot" style="background:${fl.color}"></span>
              ${escapeHtml(fl.name)}
            </span>
            <span class="opt-price">${extra > 0 ? `+¥${extra}` : "免费选"}</span>
          </div>
          <span class="opt-desc">${escapeHtml(fl.desc)}</span>
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px;">
            ${hitLayers.length ? `<span class="opt-tag">${hitLayers.join("+")}</span>` : ""}
            ${fl.contains_nuts ? `<span class="opt-tag nut">🥜 含坚果</span>` : ""}
          </div>
        </button>`;
    })
    .join("");

  $("fillingGrid").querySelectorAll("[data-filling]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.filling;
      const flObj = cat.fillings.find((f) => f.code === code);
      const targetSlot = state.activeFillingSlot;
      state.form.fillings[targetSlot] = code;
      state.form.preset_code = "";
      // 自动跳至下一个空槽位
      const nextEmpty = state.form.fillings.slice(0, maxL).findIndex((x) => !x);
      if (nextEmpty >= 0) {
        state.activeFillingSlot = nextEmpty;
      } else {
        state.activeFillingSlot = (targetSlot + 1) % maxL;
      }
      renderCatalogOptions();
      updateCakePlaqueAndHeader();
      playSlotFillingAnimation(targetSlot, code, flObj?.name || "", true, true);
      refreshQuoteAndGuard();
    });
  });

  // 6. 5 款奶油基底口味
  $("creamFlavorGrid").innerHTML = cat.cream_flavors
    .map(
      (cf) => `
      <button type="button" class="opt-card ${state.form.cream_flavor === cf.code ? "selected" : ""}" data-cream-flavor="${cf.code}">
        <div class="opt-title-row">
          <span class="opt-title">${escapeHtml(cf.name)}</span>
          <span class="opt-price">${cf.extra_price > 0 ? `+¥${cf.extra_price}` : "默认"}</span>
        </div>
        <span class="opt-desc">${escapeHtml(cf.desc)}</span>
        ${cf.contains_nuts ? `<span class="opt-tag nut">🥜 含坚果</span>` : ""}
      </button>`
    )
    .join("");
  $("creamFlavorGrid").querySelectorAll("[data-cream-flavor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.cream_flavor = btn.dataset.creamFlavor;
      state.form.hasCoated = true;
      updateFrostingVisuals();
      openMobileSpotlight(1700, false);
      triggerFrostingSwirl();
      renderCatalogOptions();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
      const cfObj = cat.cream_flavors.find((c) => c.code === state.form.cream_flavor);
      $("cakeActionCaption").textContent = `🍦 奶油基底已切换为「${cfObj?.name || ""}」`;
    });
  });

  // 7. 3 档减糖甜度
  $("sweetnessPills").innerHTML = cat.sweetness_options
    .map(
      (sw) => `
      <button type="button" class="pill-btn ${state.form.sweetness === sw.code ? "selected" : ""}" data-sweetness="${sw.code}">
        ${escapeHtml(sw.name)}
      </button>`
    )
    .join("");
  $("sweetnessPills").querySelectorAll("[data-sweetness]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.sweetness = btn.dataset.sweetness;
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 8. 韩系 ins 奶油抹面色系
  $("frostingColorRow").innerHTML = cat.frosting_colors
    .map(
      (c) => `
      <button type="button" class="swatch-btn ${state.form.frosting_color === c.code ? "selected" : ""}" data-frosting="${c.code}">
        <span class="swatch-dot" style="background:${c.hex_side}"></span>
        <span>${escapeHtml(c.name)}</span>
      </button>`
    )
    .join("");
  $("frostingColorRow").querySelectorAll("[data-frosting]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.frosting_color = btn.dataset.frosting;
      state.form.hasCoated = true;
      updateFrostingVisuals();
      openMobileSpotlight(1700, false);
      triggerFrostingSwirl();
      renderCatalogOptions();
      const cObj = cat.frosting_colors.find((c) => c.code === state.form.frosting_color);
      $("cakeActionCaption").textContent = `🎨 奶油外衣已调色为「${cObj?.name || ""}」`;
    });
  });

  // 9. DIY 配件
  $("addonGrid").innerHTML = cat.addons
    .map((ad) => {
      const picked = state.form.addons.includes(ad.code);
      return `
        <button type="button" class="opt-card ${picked ? "selected" : ""}" data-addon="${ad.code}">
          <div class="opt-title-row">
            <span class="opt-title">${picked ? "✓ " : "+ "}${escapeHtml(ad.name)}</span>
            <span class="opt-price">+¥${ad.price}</span>
          </div>
        </button>`;
    })
    .join("");
  $("addonGrid").querySelectorAll("[data-addon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.addon;
      const idx = state.form.addons.indexOf(code);
      const adding = idx < 0;
      if (adding) {
        state.form.addons.push(code);
        state.form.hasCoated = true;
        updateFrostingVisuals();
        openMobileSpotlight(1750, false);
        spawnCakeSparkles(9, ["✨", "✦", "✧"]);
      } else {
        state.form.addons.splice(idx, 1);
      }
      renderCatalogOptions();
      renderCakeAddonsSvg();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
    });
  });

  // 10. 交付时段 & 方式
  $("slotPills").innerHTML = cat.delivery_slots
    .map(
      (slot) => `
      <button type="button" class="pill-btn ${state.form.delivery_slot === slot ? "selected" : ""}" data-slot="${escapeHtml(slot)}">
        ${escapeHtml(slot)}
      </button>`
    )
    .join("");
  $("slotPills").querySelectorAll("[data-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_slot = btn.dataset.slot;
      renderCatalogOptions();
    });
  });

  $("deliveryTypePills").innerHTML = cat.delivery_types
    .map(
      (dt) => `
      <button type="button" class="pill-btn ${state.form.delivery_type === dt.code ? "selected" : ""}" data-dtype="${dt.code}">
        ${escapeHtml(dt.name)}${dt.fee > 0 ? ` (+¥${dt.fee})` : " (免费)"}
      </button>`
    )
    .join("");
  $("deliveryTypePills").querySelectorAll("[data-dtype]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_type = btn.dataset.dtype;
      $("addressFieldWrap").classList.toggle("hidden", state.form.delivery_type !== "campus_delivery");
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  updateSidebarNavBadges();
}

async function refreshQuoteAndGuard() {
  const guardEl = $("formGuardAlert");
  const ribbonEl = $("diyAllergyRibbon");
  const stageCard = $("diyStageCard");
  const submitBtn = $("btnSubmitOrder");

  const allergyText = state.form.allergies.trim();
  if (allergyText) {
    ribbonEl.classList.remove("hidden", "conflict");
    ribbonEl.textContent = `🛡️ 忌口已锁定（商家端自动标红）：${allergyText}`;
  } else {
    ribbonEl.classList.add("hidden");
  }

  const chosenFillings = getSelectedFillingsList();
  if (!chosenFillings.length) {
    const baseSize = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch);
    const spObj = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code);
    const htObj = state.catalog?.heights.find((h) => h.code === state.form.cake_height);
    const startPrice = (baseSize?.base_price || 158) + (spObj?.extra_price || 0) + (htObj?.extra_price || 0);
    $("quoteTotalPrice").textContent = `${startPrice}起`;
    $("quoteDepositTag").textContent = "请选夹心";
    $("quoteBreakdownText").textContent = "点左侧「热门特调」一键抄作业，或进「自选夹心」自由搭配";
    guardEl.classList.add("hidden");
    stageCard.classList.remove("danger-flash");
    submitBtn.disabled = false;
    return;
  }

  try {
    const quote = await apiFetch("/api/quote", {
      method: "POST",
      body: JSON.stringify({
        size_inch: state.form.size_inch,
        cake_height: state.form.cake_height,
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
        cream_flavor: state.form.cream_flavor,
        sweetness: state.form.sweetness,
        addons: state.form.addons,
        delivery_type: state.form.delivery_type,
        allergies: allergyText,
      }),
    });
    state.latestQuote = quote;
    $("quoteTotalPrice").textContent = quote.total_price.toFixed(0);
    $("quoteDepositTag").textContent = `定金 ¥${quote.deposit_required.toFixed(0)}`;
    const bd = quote.breakdown;
    const parts = [`${quote.size_inch}寸 ¥${bd.base_price}`];
    if (bd.height_extra > 0) parts.push(`加高 +¥${bd.height_extra}`);
    if (bd.sponge_extra > 0) parts.push(`风味胚 +¥${bd.sponge_extra}`);
    if (bd.fillings_extra > 0) parts.push(`特选夹心 +¥${bd.fillings_extra}`);
    if (bd.cream_extra > 0) parts.push(`特调奶油 +¥${bd.cream_extra}`);
    if (bd.addons_total > 0) parts.push(`配件 +¥${bd.addons_total}`);
    if (bd.delivery_fee > 0) parts.push(`配送 +¥${bd.delivery_fee}`);
    $("quoteBreakdownText").textContent = parts.join(" · ");

    const pickedDay = state.calendar.find((d) => d.date === state.form.delivery_date);
    let blockMsg = quote.allergy_conflict_warning || "";
    if (!blockMsg && pickedDay && pickedDay.remaining_points + 1e-9 < quote.capacity_cost) {
      blockMsg = `防爆单提醒：${pickedDay.date} 仅剩 ${pickedDay.remaining_points} 产能点，无法承接此单（需 ${quote.capacity_cost} 点），请改选其他日期。`;
    }

    if (blockMsg) {
      guardEl.textContent = `🚨 ${blockMsg}`;
      guardEl.classList.remove("hidden");
      stageCard.classList.add("danger-flash");
      if (quote.allergy_conflict_warning) {
        ribbonEl.classList.remove("hidden");
        ribbonEl.classList.add("conflict");
        ribbonEl.textContent = `⚠️ ${quote.allergy_conflict_warning}`;
        showToast(quote.allergy_conflict_warning, "error");
      }
      submitBtn.disabled = true;
    } else {
      guardEl.classList.add("hidden");
      stageCard.classList.remove("danger-flash");
      submitBtn.disabled = false;
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleCustomerSubmit(e) {
  e.preventDefault();
  const chosenFillings = getSelectedFillingsList();
  if (!chosenFillings.length) {
    showToast("请至少选择 1 层夹心，或点「热门特调」一键抄作业 🍓", "warn");
    switchDiySection("fillings");
    return;
  }
  if (!state.form.delivery_date) {
    showToast("请选择一个有余量的取货/配送日期", "warn");
    switchDiySection("checkout");
    return;
  }
  const customerName = $("inputCustomerName").value.trim();
  if (!customerName) {
    showToast("请先填写你的称呼或昵称再提交定制单哦", "warn");
    switchDiySection("checkout");
    setTimeout(() => $("inputCustomerName").focus(), 100);
    return;
  }
  const deliveryAddress = $("inputAddress").value.trim();
  if (state.form.delivery_type === "campus_delivery" && !deliveryAddress) {
    showToast("选择校门口配送时请填写配送地点", "warn");
    switchDiySection("checkout");
    setTimeout(() => $("inputAddress").focus(), 100);
    return;
  }

  const btn = $("btnSubmitOrder");
  btn.disabled = true;
  btn.textContent = "提交中...";
  try {
    const created = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        customer_name: customerName,
        customer_phone_tail: $("inputPhoneTail").value.trim() || "0000",
        delivery_date: state.form.delivery_date,
        delivery_slot: state.form.delivery_slot,
        delivery_type: state.form.delivery_type,
        delivery_address: deliveryAddress,
        size_inch: state.form.size_inch,
        cake_height: state.form.cake_height,
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
        cream_flavor: state.form.cream_flavor,
        sweetness: state.form.sweetness,
        preset_code: state.form.preset_code || null,
        frosting_color: state.form.frosting_color,
        addons: state.form.addons,
        card_text: $("inputCardText").value.trim(),
        allergies: $("inputAllergies").value.trim(),
        notes: $("inputNotes").value.trim(),
        source: "web_customer",
      }),
    });

    closeMobileSpotlight();
    state.lastCreatedOrderId = created.id;
    saveMyLocalOrderId(created.id);
    $("modalOrderId").textContent = created.id;
    $("modalOrderSummary").innerHTML = `
      <div><strong>定制配方：</strong>${created.size_inch}寸 ${escapeHtml(created.flavor_name)}</div>
      <div><strong>奶油甜度：</strong>${escapeHtml(created.cream_flavor_name)} · ${escapeHtml(created.frosting_color_name)} · ${escapeHtml(created.sweetness_name)}</div>
      <div><strong>交付时间：</strong>${created.delivery_date} ${escapeHtml(created.delivery_slot)}</div>
      <div><strong>金额确认：</strong>总价 ¥${created.total_price}（定金 ¥${created.deposit_paid}）</div>
      ${created.allergies ? `<div class="text-danger"><strong>已红标忌口：</strong>${escapeHtml(created.allergies)}</div>` : ""}
    `;
    $("orderSuccessModal").classList.remove("hidden");
    showToast(`下单成功！专属订单号 ${created.id}`, "success");
    await syncAllData(true);
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "立即提交定制单";
  }
}

// ---------------- 顾客端：严格隐私隔离的本人制作进度查询 ----------------
function renderMyLocalOrdersBar() {
  const ids = getMyLocalOrderIds();
  const wrap = $("myLocalOrdersWrap");
  const btns = $("myLocalOrderButtons");
  if (!ids.length) {
    wrap.classList.add("hidden");
    btns.innerHTML = "";
    return;
  }
  wrap.classList.remove("hidden");
  btns.innerHTML = ids
    .map((id) => `<button type="button" class="chip-btn" data-my-order-id="${escapeHtml(id)}">🎂 ${escapeHtml(id)}</button>`)
    .join("");
  btns.querySelectorAll("[data-my-order-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTrackMode("order_id");
      $("inputTrackOrderId").value = btn.dataset.myOrderId;
      trackCustomerOrder({ order_id: btn.dataset.myOrderId });
    });
  });
}

function switchTrackMode(mode) {
  state.trackMode = mode;
  $("btnTrackModeId").classList.toggle("active", mode === "order_id");
  $("btnTrackModeVerify").classList.toggle("active", mode === "verify");
  $("trackModeIdBox").classList.toggle("hidden", mode !== "order_id");
  $("trackModeVerifyBox").classList.toggle("hidden", mode !== "verify");
}

async function trackCustomerOrder(paramsObj) {
  const container = $("trackResultContainer");
  const urlParams = new URLSearchParams();

  if (paramsObj?.order_id) {
    urlParams.set("order_id", paramsObj.order_id.trim().toUpperCase());
  } else if (paramsObj?.customer_name || paramsObj?.phone_tail) {
    const nm = (paramsObj.customer_name || "").trim();
    const tail = (paramsObj.phone_tail || "").replace(/\D/g, "");
    if (!nm || tail.length !== 4) {
      showToast("请同时填写下单称呼与 4 位手机尾号进行身份核验", "warn");
      return;
    }
    urlParams.set("customer_name", nm);
    urlParams.set("phone_tail", tail);
  } else {
    showToast("请输入完整订单号，或切换为「称呼 + 4位尾号」查询", "warn");
    return;
  }

  state.activeTrackParams = paramsObj;
  container.innerHTML = `<div class="skeleton-row">正在核验凭证并加载你的制作进度...</div>`;
  try {
    const orders = await apiFetch(`/api/customer/track?${urlParams.toString()}`);
    if (!orders.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">🔒</div>
          <p>未匹配到你的定制订单。请确认输入了<strong>完整专属订单号</strong>，或称呼与 4 位手机尾号完全一致。</p>
        </div>`;
      return;
    }

    const flow = state.catalog?.status_flow || [];
    container.innerHTML = orders
      .map((o) => {
        const currentIdx = flow.findIndex((s) => s.code === o.status);
        const stepperHtml =
          o.status === "cancelled"
            ? `<div class="allergy-banner" style="margin:12px 0;">该订单已取消，释放当日档期</div>`
            : `<div class="stepper-track">
                ${flow
                  .map((step, idx) => {
                    const cls = idx < currentIdx ? "done" : idx === currentIdx ? "current" : "";
                    return `
                      <div class="stepper-node ${cls}">
                        <div class="step-circle">${idx < currentIdx ? "✓" : idx + 1}</div>
                        <div class="step-label">${escapeHtml(step.label)}</div>
                      </div>`;
                  })
                  .join("")}
               </div>`;

        const eventsDesc = [...(o.events || [])].reverse();
        const timelineHtml = eventsDesc
          .map((ev) => {
            const isMcp = String(ev.operator || "").includes("MCP");
            return `
              <div class="timeline-item">
                <div class="tl-head">
                  <strong>${escapeHtml(ev.title)}</strong>
                  <span class="op-badge ${isMcp ? "mcp" : ""}">${isMcp ? "🤖 " : ""}${escapeHtml(ev.operator)}</span>
                  <span class="tl-time">${escapeHtml(ev.created_at)}</span>
                </div>
                <div class="tl-detail">${escapeHtml(ev.detail)}</div>
              </div>`;
          })
          .join("");

        const polaroidHtml = o.finished_photo_url
          ? `
            <div class="polaroid-wrap">
              <div class="polaroid-card" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.card_text || o.flavor_name)} · ${escapeHtml(o.delivery_date)}">
                <div class="polaroid-tape"></div>
                <img class="polaroid-img" src="${escapeHtml(o.finished_photo_url)}" alt="新鲜出炉成品实拍" />
                <div class="polaroid-caption">📸 出炉实拍 · ${escapeHtml(o.card_text || o.flavor_name)}</div>
                <div class="polaroid-sub">BakeDesk Atelier · 点击查看大图</div>
              </div>
            </div>`
          : "";

        return `
          <div class="track-card">
            <div class="track-header">
              <div class="track-mini-cake">
                <div class="mini-cake-swatch" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}">🎂</div>
                <div>
                  <div class="track-id">${escapeHtml(o.id)} · ${escapeHtml(o.customer_name)}</div>
                  <div class="track-spec">
                    ${o.size_inch}寸 ${escapeHtml(o.flavor_name)} · ${escapeHtml(o.cream_flavor_name || "")} · ${escapeHtml(o.sweetness_name || "")}
                  </div>
                  <div class="track-spec">
                    交付：${o.delivery_date} ${escapeHtml(o.delivery_slot)}（${escapeHtml(o.delivery_type_name)}${o.delivery_address ? `：${escapeHtml(o.delivery_address)}` : ""}）
                  </div>
                </div>
              </div>
              <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
            </div>
            ${o.card_text ? `<div class="card-text-box" style="margin-top:10px;">✍️ 贺卡写字：「${escapeHtml(o.card_text)}」</div>` : ""}
            ${o.allergies ? `<div class="allergy-banner" style="margin-top:8px;">🚨 忌口备注（已通知后厨）：${escapeHtml(o.allergies)}</div>` : ""}
            ${polaroidHtml}
            ${stepperHtml}
            <div class="timeline-list">${timelineHtml}</div>
          </div>`;
      })
      .join("");

    container.querySelectorAll("[data-open-lightbox]").forEach((card) => {
      card.addEventListener("click", () => openLightbox(card.dataset.openLightbox, card.dataset.caption));
    });
  } catch (err) {
    container.innerHTML = `<div class="empty-state">查询失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 商家端：经营总览、排单推进、💊药丸水位胶囊补货与简报 ----------------
function computeStockPercent(ing) {
  const fullRef = Math.max(ing.needed_qty + ing.safety_threshold, ing.safety_threshold * 2.2, 1);
  const pct = Math.round((ing.stock_qty / fullRef) * 100);
  return Math.max(4, Math.min(100, pct));
}

function renderMerchantSummary() {
  const s = state.summary;
  if (!s) return;

  const tc = s.today_capacity;
  $("kpiTodayCap").textContent = `${tc.used_points} / ${tc.max_points} 点`;
  $("kpiTodayCapBar").style.width = `${Math.min(100, Math.round(tc.usage_ratio * 100))}%`;
  $("kpiTodayCapBar").className = `progress-fill ${tc.load_level === "full" ? "danger" : tc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTodayOrders").textContent = `今日有效 ${s.today_orders} 单 · 近30天营收 ¥${s.recent_30d_revenue}`;

  const mc = s.tomorrow_capacity;
  $("kpiTomorrowCap").textContent = `${mc.used_points} / ${mc.max_points} 点`;
  $("kpiTomorrowCapBar").style.width = `${Math.min(100, Math.round(mc.usage_ratio * 100))}%`;
  $("kpiTomorrowCapBar").className = `progress-fill ${mc.load_level === "full" ? "danger" : mc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTomorrowStatus").textContent = `${mc.load_label}（${mc.order_count} 单待制作）`;

  $("kpiAllergyCount").textContent = String(s.pending_allergy_alerts);
  $("kpiShortageCount").textContent = String(s.critical_shortages);
  $("kpiRestockCost").textContent =
    s.critical_shortages > 0
      ? `预计采购 ¥${s.estimated_purchase_cost} · 点击看红药丸补货`
      : s.low_stock_items > 0
      ? `${s.low_stock_items} 项库存偏低，点击查看`
      : "所有原料药丸均为绿色充足 ✓";

  const badge = $("merchantAlertBadge");
  const invBadge = $("invTabBadge");
  if (s.critical_shortages > 0) {
    badge.textContent = String(s.critical_shortages);
    badge.classList.remove("hidden");
    invBadge.textContent = String(s.critical_shortages);
    invBadge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
    invBadge.classList.add("hidden");
  }
}

const NEXT_STATUS_ACTION = {
  accepted: { next: "prepping", label: "▶ 开始备料（自动扣库存）" },
  prepping: { next: "making", label: "▶ 进入裱花制作" },
  making: { next: "ready", label: "▶ 冷藏打包待交付" },
  ready: { next: "completed", label: "✓ 确认送达完成" },
};

async function loadMerchantOrders() {
  const listEl = $("merchOrderList");
  const params = new URLSearchParams();
  const statusVal = $("selectMerchStatus").value;
  const searchVal = $("inputMerchSearch").value.trim();
  const allergyOnly = $("chkAllergyOnly").checked;

  if (state.merchDateFilter === "today") params.set("delivery_date", formatDateOffset(0));
  else if (state.merchDateFilter === "tomorrow") params.set("delivery_date", formatDateOffset(1));
  else if (state.merchDateFilter === "day2") params.set("delivery_date", formatDateOffset(2));
  if (statusVal && statusVal !== "all") params.set("status", statusVal);
  if (searchVal) params.set("q", searchVal);
  if (allergyOnly) params.set("allergy_only", "true");

  try {
    let orders = await apiFetch(`/api/orders?${params.toString()}`);
    if (state.merchDateFilter === "upcoming") {
      const todayStr = formatDateOffset(0);
      orders = orders.filter((o) => o.delivery_date >= todayStr);
      orders.sort((a, b) => (a.delivery_date + a.delivery_slot).localeCompare(b.delivery_date + b.delivery_slot));
    }

    if (!orders.length) {
      listEl.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><div class="empty-emoji">📋</div><p>当前筛选条件下没有订单</p></div>`;
      return;
    }

    listEl.innerHTML = orders
      .map((o) => {
        const isMcp = o.source === "mcp_dm";
        const nextAction = NEXT_STATUS_ACTION[o.status];
        return `
          <article class="order-card ${o.has_allergy_alert ? "has-allergy" : ""}">
            <div class="order-card-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="order-id-tag">${escapeHtml(o.id)}</span>
                <span class="source-badge ${isMcp ? "mcp" : ""}">${isMcp ? "🤖 MCP私信录单" : "📱 小程序下单"}</span>
              </div>
              <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
            </div>

            <div class="order-cake-line">
              <span class="color-dot-sm" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}" title="外衣：${escapeHtml(o.frosting_color_name)}"></span>
              <span>${o.size_inch}寸 ${escapeHtml(o.flavor_name)}</span>
            </div>

            <div class="order-meta-grid">
              <div>📅 <strong>${o.delivery_date}</strong>（${getWeekdayLabel(o.delivery_date)}）${escapeHtml(o.delivery_slot)}</div>
              <div>👤 ${escapeHtml(o.customer_name)}（尾号 ${escapeHtml(o.customer_phone_tail)}）· ${escapeHtml(o.delivery_type_name)}${o.delivery_address ? ` · ${escapeHtml(o.delivery_address)}` : ""}</div>
              <div>🍦 ${escapeHtml(o.cream_flavor_name || "原味动物奶油")} · ${escapeHtml(o.frosting_color_name)} · ${escapeHtml(o.sweetness_name || "5分减糖")}${o.addon_names?.length ? ` · 配件：${escapeHtml(o.addon_names.join("、"))}` : ""}</div>
              ${o.notes ? `<div>💬 备注：${escapeHtml(o.notes)}</div>` : ""}
            </div>

            ${o.card_text ? `<div class="card-text-box">✍️ 写字：「${escapeHtml(o.card_text)}」</div>` : ""}
            ${o.allergies ? `<div class="allergy-banner">🚨 高危忌口：${escapeHtml(o.allergies)}</div>` : ""}
            ${
              o.finished_photo_url
                ? `<div class="merchant-photo-strip">
                     <img src="${escapeHtml(o.finished_photo_url)}" alt="成品图" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.id)} 成品出炉打卡" />
                     <span>📸 已上传成品拍照打卡（顾客进度页可见）</span>
                   </div>`
                : ""
            }

            <div class="order-card-foot">
              <div class="order-price-info">¥${o.total_price} <span class="muted-text">(定金¥${o.deposit_paid})</span></div>
              <div class="order-actions">
                ${
                  o.status !== "cancelled"
                    ? `<button type="button" class="photo-mini-btn" data-upload-photo-id="${o.id}">${o.finished_photo_url ? "📷 换成品照" : "📸 传成品照"}</button>`
                    : ""
                }
                ${
                  nextAction
                    ? `<button type="button" class="advance-btn" data-advance-id="${o.id}" data-next-status="${nextAction.next}">${nextAction.label}</button>`
                    : ""
                }
                ${
                  o.status !== "completed" && o.status !== "cancelled"
                    ? `<button type="button" class="cancel-mini-btn" data-cancel-id="${o.id}">取消</button>`
                    : ""
                }
              </div>
            </div>
          </article>`;
      })
      .join("");

    listEl.querySelectorAll("[data-advance-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.advanceId;
        const nextSt = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          const updated = await apiFetch(`/api/orders/${oid}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: nextSt, operator: "店主手动" }),
          });
          let msg = `订单 ${oid} 已推进至「${updated.status_label}」，顾客进度条已同步！`;
          if (updated.deducted_ingredients?.length) {
            msg += `（已自动扣减 ${updated.deducted_ingredients.length} 项原料库存）`;
          }
          showToast(msg, "success");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    });

    listEl.querySelectorAll("[data-upload-photo-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = orders.find((x) => x.id === btn.dataset.uploadPhotoId);
        if (found) openPhotoUploadModal(found);
      });
    });

    listEl.querySelectorAll("[data-open-lightbox]").forEach((img) => {
      img.addEventListener("click", () => openLightbox(img.dataset.openLightbox, img.dataset.caption));
    });

    listEl.querySelectorAll("[data-cancel-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.cancelId;
        if (!confirm(`确认取消订单 ${oid} 并释放当日产能吗？`)) return;
        try {
          await apiFetch(`/api/orders/${oid}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: "cancelled", operator: "店主手动", note: "与顾客协商取消，释放产能" }),
          });
          showToast(`订单 ${oid} 已取消`, "warn");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">加载订单失败：${escapeHtml(err.message)}</div>`;
  }
}

async function loadMerchantInventory() {
  try {
    const report = await apiFetch(`/api/inventory?target_date=${formatDateOffset(0)}&days_ahead=2`);
    state.inventoryReport = report;
    $("restockWindowDesc").textContent =
      `统计窗口 ${report.window_start} ~ ${report.window_end}（${report.pending_orders_count} 笔待备料单）· 红色药丸急需补货（${report.critical_count} 项），预计采买合计 ¥${report.estimated_purchase_cost}`;

    const hero = $("restockHeroBox");
    hero.classList.toggle("all-ok", report.critical_count === 0 && report.low_count === 0);

    const pillItems = state.showAllPills
      ? report.ingredients
      : report.ingredients.filter((i) => i.status !== "ok" || i.needed_qty > 0).slice(0, 12);
    const displayPills = pillItems.length ? pillItems : report.ingredients.slice(0, 8);

    $("btnToggleAllPills").textContent = state.showAllPills
      ? "只看重点与预警原料"
      : `展开全部原料 (${report.ingredients.length})`;

    const pillGrid = $("pillGaugeGrid");
    pillGrid.innerHTML = displayPills
      .map((ing) => {
        const pct = computeStockPercent(ing);
        const level = ing.status === "critical" ? "critical" : ing.status === "low" || pct < 45 ? "low" : "ok";
        const statusShort =
          ing.status === "critical"
            ? `🚨 缺 ${ing.shortage_qty}${ing.unit} · 快补货`
            : ing.status === "low"
            ? `⚠️ 偏低建议补`
            : `✓ 充足`;
        const quickQty = ing.recommended_buy_qty > 0 ? ing.recommended_buy_qty : ing.unit === "g" ? 300 : 3;
        return `
          <div class="pill-gauge-card ${level}">
            <div class="pill-gauge-top">
              <span class="pill-gauge-name">${escapeHtml(ing.name)}</span>
              <span class="muted-text" style="font-size:11.5px;">现 ${ing.stock_qty}${escapeHtml(ing.unit)} / 需 ${ing.needed_qty}${escapeHtml(ing.unit)}</span>
            </div>
            <div class="pill-capsule ${level}" title="剩余水位 ${pct}%">
              <div class="pill-fill ${level}" style="width:${pct}%"></div>
              <span class="pill-capsule-pct">剩 ${pct}%</span>
              <span class="pill-capsule-status ${level}">${statusShort}</span>
            </div>
            <div class="pill-gauge-foot">
              <span class="muted-text">
                ${
                  ing.recommended_buy_qty > 0
                    ? `建议补 <strong style="color:var(--primary)">+${ing.recommended_buy_qty}${escapeHtml(ing.unit)}</strong> (≈¥${ing.estimated_cost})`
                    : `安全线 ${ing.safety_threshold}${escapeHtml(ing.unit)} · 状态健康`
                }
              </span>
              <button type="button" class="${level === "critical" ? "advance-btn" : "ghost-btn"}" style="padding:5px 10px;font-size:11.5px;"
                data-quick-restock="${ing.code}" data-qty="${quickQty}" data-name="${escapeHtml(ing.name)}" data-unit="${escapeHtml(ing.unit)}">
                ${level === "critical" ? "+ 一键补满" : "+ 补货"}
              </button>
            </div>
          </div>`;
      })
      .join("");

    pillGrid.querySelectorAll("[data-quick-restock]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = btn.dataset.quickRestock;
        const qty = Number(btn.dataset.qty);
        const name = btn.dataset.name;
        const unit = btn.dataset.unit;
        btn.disabled = true;
        try {
          await apiFetch("/api/inventory/restock", {
            method: "POST",
            body: JSON.stringify({ ingredient_code: code, add_qty: qty, reason: "药丸预警一键采购入库" }),
          });
          showToast(`💊 ${name} 已补货 +${qty}${unit}，水位已回升变绿！`, "success");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    });

    $("inventoryTableBody").innerHTML = report.ingredients
      .map((ing) => {
        const pct = computeStockPercent(ing);
        const lvl = ing.status === "critical" ? "critical" : ing.status === "low" || pct < 45 ? "low" : "ok";
        return `
          <tr>
            <td><strong>${escapeHtml(ing.name)}</strong></td>
            <td>
              <span class="mini-pill-bar">
                <span class="mini-pill-track"><span class="mini-pill-fill ${lvl}" style="width:${pct}%"></span></span>
                <strong style="font-size:12px;">${pct}%</strong>
              </span>
            </td>
            <td>${ing.stock_qty} ${escapeHtml(ing.unit)}</td>
            <td>${ing.needed_qty} ${escapeHtml(ing.unit)}</td>
            <td><span class="inv-pill ${ing.status}">${escapeHtml(ing.status_label)}</span></td>
            <td>
              <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:12px;"
                data-open-restock="${ing.code}" data-name="${escapeHtml(ing.name)}"
                data-unit="${escapeHtml(ing.unit)}" data-suggest="${ing.recommended_buy_qty || (ing.unit === "g" ? 250 : 3)}">
                + 调整
              </button>
            </td>
          </tr>`;
      })
      .join("");

    $("inventoryTableBody").querySelectorAll("[data-open-restock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.restockTarget = { code: btn.dataset.openRestock, name: btn.dataset.name, unit: btn.dataset.unit };
        $("restockModalTitle").textContent = `采购入库 · ${btn.dataset.name}`;
        $("restockModalSub").textContent = `单位：${btn.dataset.unit}（输入正数入库，负数盘亏调整）`;
        $("inputRestockQty").value = btn.dataset.suggest;
        $("restockModal").classList.remove("hidden");
      });
    });

    $("inventoryLogsList").innerHTML = report.recent_logs.length
      ? report.recent_logs
          .map(
            (l) => `
            <div class="log-row">
              <span><strong>${escapeHtml(l.ingredient_name)}</strong> · ${escapeHtml(l.reason)}</span>
              <span>
                <span class="${l.change_qty >= 0 ? "qty-plus" : "qty-minus"}">${l.change_qty >= 0 ? "+" : ""}${l.change_qty}${escapeHtml(l.unit)}</span>
                <span class="muted-text" style="margin-left:8px;">${escapeHtml(l.created_at)}</span>
              </span>
            </div>`
          )
          .join("")
      : `<div class="muted-text">暂无库存变动流水</div>`;
  } catch (err) {
    showToast(`加载库存失败：${err.message}`, "error");
  }
}

async function loadMerchantBrief() {
  const dateInput = $("inputBriefDate");
  if (!dateInput.value) dateInput.value = formatDateOffset(1);
  const target = dateInput.value;
  const box = $("briefContentBox");
  box.innerHTML = `<div class="skeleton-row">正在汇总 ${target} 的排程与备料简报...</div>`;
  try {
    const b = await apiFetch(`/api/brief?target_date=${target}&days_ahead=1`);
    const slotsHtml = Object.entries(b.schedule_by_slot)
      .map(
        ([slot, list]) => `
        <div class="slot-group-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>⏰ ${escapeHtml(slot)}</strong>
            <span class="hint-pill">${list.length} 单</span>
          </div>
          ${
            list.length
              ? list
                  .map(
                    (o) => `
                    <div class="slot-order-row">
                      <div style="display:flex;justify-content:space-between;">
                        <strong>${escapeHtml(o.customer_name)} · ${escapeHtml(o.cake)}</strong>
                        <span>${escapeHtml(o.status)}</span>
                      </div>
                      <div class="muted-text">${escapeHtml(o.delivery_type)}${o.delivery_address ? `（${escapeHtml(o.delivery_address)}）` : ""}${o.card_text ? ` · 写字「${escapeHtml(o.card_text)}」` : ""}</div>
                      ${o.allergies ? `<div class="text-danger" style="font-size:12px;font-weight:700;margin-top:2px;">⚠️ 忌口：${escapeHtml(o.allergies)}</div>` : ""}
                    </div>`
                  )
                  .join("")
              : `<div class="muted-text" style="margin-top:6px;">该时段暂无排单</div>`
          }
        </div>`
      )
      .join("");

    const restockHtml = b.restock_summary.purchase_list.length
      ? b.restock_summary.purchase_list
          .map(
            (p) => `
            <div class="log-row">
              <span><strong>${escapeHtml(p.name)}</strong>（现${p.current_stock}${p.unit} / 需${p.needed_qty}${p.unit}）</span>
              <span class="text-danger" style="font-weight:800;">建议买 ${p.recommended_buy_qty}${p.unit}</span>
            </div>`
          )
          .join("")
      : `<div class="muted-text">当日待做订单原料全部充足 ✓</div>`;

    box.innerHTML = `
      <div class="brief-grid">
        <div>
          <div class="form-card">
            <h3>🗓️ ${b.target_date} 分时段制作排程（共 ${b.total_orders} 单 · 预计营收 ¥${b.total_revenue_expected}）</h3>
            <p class="muted-text" style="margin:4px 0 10px;">产能占用：${b.capacity.used_points} / ${b.capacity.max_points} 点（${escapeHtml(b.capacity.load_label)}）</p>
            ${slotsHtml}
          </div>
        </div>
        <div>
          <div class="form-card">
            <h3>🚨 当日高危忌口红名单（${b.allergy_alerts_count} 单）</h3>
            <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;">
              ${
                b.allergy_alerts.length
                  ? b.allergy_alerts
                      .map(
                        (a) => `
                        <div class="allergy-banner">
                          ${escapeHtml(a.order_id)} · ${escapeHtml(a.customer_name)}（${escapeHtml(a.cake)}）<br/>
                          忌口：${escapeHtml(a.allergies)}
                        </div>`
                      )
                      .join("")
                  : `<div class="muted-text">当日暂无特殊过敏/忌口备注</div>`
              }
            </div>
          </div>
          <div class="form-card">
            <h3>🛒 当日 BOM 备料补货清单（约 ¥${b.restock_summary.estimated_purchase_cost}）</h3>
            <div class="logs-list" style="margin-top:10px;">${restockHtml}</div>
          </div>
        </div>
      </div>`;
  } catch (err) {
    box.innerHTML = `<div class="empty-state">加载简报失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 成品拍照打卡弹窗 & 灯箱 ----------------
function openLightbox(src, caption) {
  $("lightboxImg").src = src;
  $("lightboxCaption").textContent = caption || "新鲜出炉成品实拍";
  $("photoLightbox").classList.remove("hidden");
}

function openPhotoUploadModal(order) {
  state.photoUploadOrder = order;
  state.photoDraftDataUrl = "";
  $("photoModalTitle").textContent = `📸 成品拍照打卡 · ${order.id}`;
  $("photoModalSub").textContent = `${order.customer_name} 的 ${order.size_inch}寸 ${order.flavor_name}（${order.frosting_color_name}）`;
  $("photoPreviewFrame").innerHTML = order.finished_photo_url
    ? `<img src="${escapeHtml(order.finished_photo_url)}" alt="当前已上传成品图" />`
    : `<span class="muted-text">尚未选择照片，可上传相册实拍或一键生成本单拍立得演示图</span>`;
  $("btnConfirmPhoto").disabled = true;
  $("inputPhotoFile").value = "";
  $("photoUploadModal").classList.remove("hidden");
}

function compressImageFileToDataUrl(file, maxEdge = 900, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          const ratio = Math.min(maxEdge / width, maxEdge / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("图片读取失败"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

function generateAtelierDemoPhoto(order) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");

  const bg = ctx.createRadialGradient(360, 220, 40, 360, 270, 440);
  bg.addColorStop(0, "#FFFDF9");
  bg.addColorStop(0.65, "#F9EFE4");
  bg.addColorStop(1, "#ECD8C4");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 540);
  ctx.strokeStyle = "rgba(189, 148, 106, 0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, 680, 500);

  ctx.fillStyle = "#A9784B";
  ctx.font = "italic 600 18px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText("BAKEDESK ATELIER · FRESHLY HANDCRAFTED", 360, 62);

  ctx.fillStyle = "rgba(122, 75, 42, 0.14)";
  ctx.beginPath();
  ctx.ellipse(360, 415, 195, 34, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#E1C8B0";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(360, 402, 188, 32, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const isTall = order.cake_height === "tall";
  const topY = isTall ? 196 : 232;
  ctx.fillStyle = order.frosting_hex || "#F8EFE4";
  ctx.strokeStyle = "#DCC2AB";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(222, topY);
  ctx.lineTo(222, 378);
  ctx.quadraticCurveTo(360, 416, 498, 378);
  ctx.lineTo(498, topY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.ellipse(360, topY, 138, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 11; i++) {
    const angle = (Math.PI * i) / 10;
    const px = 360 - Math.cos(angle) * 124;
    const py = topY - Math.sin(angle) * 20;
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#FFF9F2";
    ctx.fill();
    ctx.strokeStyle = "#E8D5C3";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  [
    [300, topY - 10, "#E63946"],
    [340, topY - 18, "#D62828"],
    [382, topY - 16, "#E63946"],
    [420, topY - 8, "#EF476F"],
  ].forEach(([bx, by, col]) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, by, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2A9D8F";
    ctx.beginPath();
    ctx.arc(bx, by - 13, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.strokeStyle = "#9B2226";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(222, 344);
  ctx.quadraticCurveTo(360, 376, 498, 344);
  ctx.stroke();

  const plaqueText = order.card_text || `${order.customer_name} 定制快乐`;
  ctx.fillStyle = "#5A3320";
  ctx.strokeStyle = "#F4D39E";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(245, 290, 230, 44, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#FFF4DE";
  ctx.font = "bold 20px 'Microsoft YaHei', sans-serif";
  ctx.fillText(plaqueText.slice(0, 14), 360, 319);

  ctx.fillStyle = "#5A3B28";
  ctx.font = "bold 19px 'Songti SC', 'Microsoft YaHei', serif";
  ctx.fillText(`${order.size_inch}寸 ${order.flavor_name}`.slice(0, 28), 360, 468);
  ctx.fillStyle = "#9B7B62";
  ctx.font = "15px Georgia, sans-serif";
  ctx.fillText(`Order ${order.id}  |  ${order.delivery_date} Freshly Baked`, 360, 496);

  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------------- 视角切换与全局数据同步 ----------------
function switchRole(role) {
  state.role = role;
  $("btnRoleCustomer").classList.toggle("active", role === "customer");
  $("btnRoleMerchant").classList.toggle("active", role === "merchant");
  $("viewCustomer").classList.toggle("active", role === "customer");
  $("viewMerchant").classList.toggle("active", role === "merchant");
  if (role === "merchant") {
    closeMobileSpotlight();
    loadMerchantOrders();
    loadMerchantInventory();
    if (state.merchTab === "brief") loadMerchantBrief();
  }
}

function switchCustTab(tab) {
  state.custTab = tab;
  $("tabCustOrder").classList.toggle("active", tab === "order");
  $("tabCustTrack").classList.toggle("active", tab === "track");
  $("custPanelOrder").classList.toggle("active", tab === "order");
  $("custPanelTrack").classList.toggle("active", tab === "track");
  if (tab === "track") {
    closeMobileSpotlight();
    renderMyLocalOrdersBar();
    const myIds = getMyLocalOrderIds();
    if (!state.activeTrackParams && myIds.length > 0) {
      $("inputTrackOrderId").value = myIds[0];
      trackCustomerOrder({ order_id: myIds[0] });
    }
  }
}

function switchMerchTab(tab) {
  state.merchTab = tab;
  $("tabMerchOrders").classList.toggle("active", tab === "orders");
  $("tabMerchInventory").classList.toggle("active", tab === "inventory");
  $("tabMerchBrief").classList.toggle("active", tab === "brief");
  $("merchPanelOrders").classList.toggle("active", tab === "orders");
  $("merchPanelInventory").classList.toggle("active", tab === "inventory");
  $("merchPanelBrief").classList.toggle("active", tab === "brief");
  if (tab === "orders") loadMerchantOrders();
  if (tab === "inventory") loadMerchantInventory();
  if (tab === "brief") loadMerchantBrief();
}

async function syncAllData(silent = false) {
  const syncBtn = $("btnGlobalSync");
  syncBtn.classList.add("spinning");
  try {
    const [calendar, summary] = await Promise.all([
      apiFetch("/api/capacity/calendar?days=7"),
      apiFetch("/api/summary"),
    ]);
    state.calendar = calendar;
    state.summary = summary;
    renderCalendar();
    renderMerchantSummary();
    await refreshQuoteAndGuard();

    if (state.role === "merchant") {
      if (state.merchTab === "orders") await loadMerchantOrders();
      if (state.merchTab === "inventory") await loadMerchantInventory();
      if (state.merchTab === "brief") await loadMerchantBrief();
    } else if (state.custTab === "track") {
      renderMyLocalOrdersBar();
      if (state.activeTrackParams) await trackCustomerOrder(state.activeTrackParams);
    }
    if (!silent) showToast("已同步最新数据库状态（含 MCP 变更）", "success");
  } catch (err) {
    if (!silent) showToast(`同步失败：${err.message}`, "error");
  } finally {
    syncBtn.classList.remove("spinning");
  }
}

// ---------------- 初始化与事件绑定 ----------------
async function bootstrap() {
  // 支持 ?mode=customer 纯净顾客链接
  const urlMode = new URLSearchParams(window.location.search).get("mode");
  if (urlMode === "customer") {
    const roleSwitchEl = document.querySelector(".role-switch");
    if (roleSwitchEl) roleSwitchEl.classList.add("hidden");
  }

  $("btnRoleCustomer").addEventListener("click", () => switchRole("customer"));
  $("btnRoleMerchant").addEventListener("click", () => switchRole("merchant"));
  $("btnGlobalSync").addEventListener("click", () => syncAllData(false));

  $("tabCustOrder").addEventListener("click", () => switchCustTab("order"));
  $("tabCustTrack").addEventListener("click", () => switchCustTab("track"));

  // 手机端中央聚光弹层快捷控制
  $("btnOpenMobileStage").addEventListener("click", () => {
    switchCustTab("order");
    openMobileSpotlight(0, true);
  });
  $("btnToggleAutoPopup").addEventListener("click", () => {
    state.autoPopupEnabled = !state.autoPopupEnabled;
    $("btnToggleAutoPopup").classList.toggle("active", state.autoPopupEnabled);
    $("btnToggleAutoPopup").textContent = state.autoPopupEnabled ? "🎬 动效:开" : "🎬 动效:关";
    showToast(
      state.autoPopupEnabled ? "已开启：每次选配料时将在屏幕中央展示制作动画 ✨" : "已关闭自动弹窗，点顶部「🎂 看蛋糕」可随时查看",
      "info"
    );
  });
  $("spotlightBackdrop").addEventListener("click", closeMobileSpotlight);
  $("btnCloseSpotlight").addEventListener("click", closeMobileSpotlight);
  $("btnPinSpotlight").addEventListener("click", pinMobileSpotlight);

  // 左侧 6 分区专栏 & 面板「下一步」按钮
  document.querySelectorAll("#diySidebarNav [data-diy-sec]").forEach((btn) => {
    btn.addEventListener("click", () => switchDiySection(btn.dataset.diySec));
  });
  document.querySelectorAll("[data-goto-sec]").forEach((btn) => {
    btn.addEventListener("click", () => switchDiySection(btn.dataset.gotoSec));
  });

  $("btnReplayCraft").addEventListener("click", () => replayCeremonyCraft(true));

  // 切面透视秀（点切面时若在手机弹层里自动常驻停留供欣赏）
  $("btnPeekFilling").addEventListener("click", () => {
    const svg = $("diyCakeSvg");
    state.isCutaway = !state.isCutaway;
    svg.classList.toggle("cutaway-mode", state.isCutaway);
    $("btnPeekFilling").classList.toggle("peeking", state.isCutaway);
    $("btnPeekFilling").textContent = state.isCutaway ? "🎂 还原外观" : "🔪 切面";
    if (isMobileViewport() && state.isCutaway) pinMobileSpotlight();
    $("cakeActionCaption").textContent = state.isCutaway
      ? getSelectedFillingsList().length
        ? `🔪 切面透视：${getMaxLayers() + 1}层风味戚风胚 + ${getMaxLayers()}层饱满夹心断面！`
        : "🔪 还是纯毛坯戚风胚，快去选夹心塞进去吧！"
      : "✨ 已还原柔和奶油完整外观";
  });

  // 16 款夹心分类筛选
  $("fillingCatTabs").querySelectorAll("[data-fcat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.fillingCategory = btn.dataset.fcat;
      $("fillingCatTabs").querySelectorAll("[data-fcat]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderCatalogOptions();
    });
  });

  document.querySelectorAll("[data-fill-address]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("inputAddress").value = btn.dataset.fillAddress;
    });
  });

  function syncAllergyChipStyles() {
    const curVal = $("inputAllergies").value.trim();
    document.querySelectorAll("[data-add-allergy]").forEach((chip) => {
      chip.classList.toggle("active-chip", curVal.includes(chip.dataset.addAllergy));
    });
  }

  function resetCustomerFormToBlank() {
    clearTimeout(animTimer1);
    clearTimeout(animTimer2);
    clearTimeout(animTimer3);
    replayTimers.forEach((t) => clearTimeout(t));
    replayTimers = [];
    closeMobileSpotlight();
    state.form = {
      delivery_date: "",
      delivery_slot: "下午 14:00-17:00",
      delivery_type: "pickup",
      size_inch: 6,
      cake_height: "standard",
      sponge_code: "original",
      fillings: ["", ""],
      cream_flavor: "classic_milk",
      sweetness: "less_50",
      preset_code: "",
      frosting_color: "ivory",
      addons: [],
      card_text: "",
      allergies: "",
      hasCoated: false,
    };
    state.activeFillingSlot = 0;
    state.isCutaway = false;
    state.lastCreatedOrderId = "";
    state.activeTrackParams = null;
    clearMyLocalOrderIds();
    renderMyLocalOrdersBar();
    $("trackResultContainer").innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">🎂</div>
        <p>提交定制单后将自动显示你的专属制作进度；或使用上方凭证查询你的私信定制单</p>
      </div>`;
    $("diyCakeSvg").classList.remove("lid-open", "mid-open", "mid-bounce", "upper-open", "cutaway-mode", "tall-mode");
    $("cakeTallExtraGroup").classList.add("hidden");
    $("cakeFillingLayer1").innerHTML = "";
    $("cakeFillingLayer2").innerHTML = "";
    $("cakeFillingLayer3").innerHTML = "";
    ["addonFruitLayer", "addonMacaronLayer", "addonCrownLayer", "addonCandleLayer", "addonRibbonLayer"].forEach(
      (id) => ($(id).innerHTML = "")
    );
    $("inputAddress").value = "";
    $("addressFieldWrap").classList.add("hidden");
    $("inputCardText").value = "";
    $("inputAllergies").value = "";
    $("inputCustomerName").value = "";
    $("inputPhoneTail").value = "";
    $("inputNotes").value = "";
    $("btnPeekFilling").classList.remove("peeking");
    $("btnPeekFilling").textContent = "🔪 切面";
    $("cakeActionCaption").textContent = "松软现烤毛坯胚就位，选夹心亲手塞进去吧 ✨";
    syncAllergyChipStyles();
    updateHeightVisuals();
    updateSpongeVisuals();
    updateFrostingVisuals();
    updateCakePlaqueAndHeader();
    renderCatalogOptions();
    switchDiySection("presets");
  }

  document.querySelectorAll("[data-add-allergy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.addAllergy;
      const parts = $("inputAllergies")
        .value.split(/[，,、]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const idx = parts.indexOf(tag);
      if (idx >= 0) parts.splice(idx, 1);
      else parts.push(tag);
      $("inputAllergies").value = parts.join("，");
      state.form.allergies = $("inputAllergies").value;
      syncAllergyChipStyles();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
    });
  });

  $("inputCardText").addEventListener("input", (e) => {
    state.form.card_text = e.target.value;
    updateCakePlaqueAndHeader();
  });

  $("inputAllergies").addEventListener("input", (e) => {
    state.form.allergies = e.target.value;
    syncAllergyChipStyles();
    updateSidebarNavBadges();
    refreshQuoteAndGuard();
  });

  $("inputCustomerName").addEventListener("input", updateSidebarNavBadges);
  $("customerOrderForm").addEventListener("submit", handleCustomerSubmit);

  $("btnModalClose").addEventListener("click", () => $("orderSuccessModal").classList.add("hidden"));
  $("btnModalTrackNow").addEventListener("click", () => {
    $("orderSuccessModal").classList.add("hidden");
    switchCustTab("track");
    switchTrackMode("order_id");
    $("inputTrackOrderId").value = state.lastCreatedOrderId;
    trackCustomerOrder({ order_id: state.lastCreatedOrderId });
  });

  $("btnTrackModeId").addEventListener("click", () => switchTrackMode("order_id"));
  $("btnTrackModeVerify").addEventListener("click", () => switchTrackMode("verify"));
  $("btnTrackSearchId").addEventListener("click", () => trackCustomerOrder({ order_id: $("inputTrackOrderId").value }));
  $("inputTrackOrderId").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({ order_id: $("inputTrackOrderId").value });
    }
  });
  $("btnTrackSearchVerify").addEventListener("click", () =>
    trackCustomerOrder({ customer_name: $("inputTrackName").value, phone_tail: $("inputTrackTail").value })
  );
  $("inputTrackTail").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({ customer_name: $("inputTrackName").value, phone_tail: $("inputTrackTail").value });
    }
  });

  $("kpiAllergyCard").addEventListener("click", () => {
    switchMerchTab("orders");
    $("chkAllergyOnly").checked = true;
    state.merchDateFilter = "upcoming";
    document.querySelectorAll("#merchDateFilters .filter-chip").forEach((c) => c.classList.toggle("active", c.dataset.dateFilter === "upcoming"));
    loadMerchantOrders();
  });
  $("kpiShortageCard").addEventListener("click", () => switchMerchTab("inventory"));
  $("tabMerchOrders").addEventListener("click", () => switchMerchTab("orders"));
  $("tabMerchInventory").addEventListener("click", () => switchMerchTab("inventory"));
  $("tabMerchBrief").addEventListener("click", () => switchMerchTab("brief"));

  document.querySelectorAll("#merchDateFilters .filter-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.merchDateFilter = btn.dataset.dateFilter;
      document.querySelectorAll("#merchDateFilters .filter-chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      loadMerchantOrders();
    });
  });

  $("selectMerchStatus").addEventListener("change", loadMerchantOrders);
  $("chkAllergyOnly").addEventListener("change", loadMerchantOrders);
  $("inputMerchSearch").addEventListener("input", loadMerchantOrders);

  $("btnToggleAllPills").addEventListener("click", () => {
    state.showAllPills = !state.showAllPills;
    loadMerchantInventory();
  });

  $("btnCopyPurchaseList").addEventListener("click", async () => {
    const list = state.inventoryReport?.purchase_list || [];
    if (!list.length) {
      showToast("当前原料全部充足，无需采购", "info");
      return;
    }
    const text =
      `【焙单助手 · 采购补货清单】\n` +
      list.map((i, idx) => `${idx + 1}. ${i.name}：建议买 ${i.recommended_buy_qty}${i.unit}（现有${i.current_stock}，待做需${i.needed_qty}，约¥${i.estimated_cost}）`).join("\n") +
      `\n预计合计：¥${state.inventoryReport.estimated_purchase_cost}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast("采购清单已复制到剪贴板！", "success");
    } catch {
      showToast("复制失败，请手动复制", "warn");
    }
  });

  $("btnCancelRestock").addEventListener("click", () => $("restockModal").classList.add("hidden"));
  $("btnConfirmRestock").addEventListener("click", async () => {
    if (!state.restockTarget) return;
    const qty = Number($("inputRestockQty").value);
    if (!qty || Number.isNaN(qty)) {
      showToast("请输入有效的非零数量", "warn");
      return;
    }
    try {
      await apiFetch("/api/inventory/restock", {
        method: "POST",
        body: JSON.stringify({
          ingredient_code: state.restockTarget.code,
          add_qty: qty,
          reason: $("inputRestockReason").value.trim() || "采购补货入库",
        }),
      });
      $("restockModal").classList.add("hidden");
      showToast(`已更新「${state.restockTarget.name}」库存`, "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("btnPickLocalPhoto").addEventListener("click", () => $("inputPhotoFile").click());
  $("inputPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      state.photoDraftDataUrl = dataUrl;
      $("photoPreviewFrame").innerHTML = `<img src="${dataUrl}" alt="待上传成品预览" />`;
      $("btnConfirmPhoto").disabled = false;
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  $("btnGenDemoPhoto").addEventListener("click", () => {
    if (!state.photoUploadOrder) return;
    const dataUrl = generateAtelierDemoPhoto(state.photoUploadOrder);
    state.photoDraftDataUrl = dataUrl;
    $("photoPreviewFrame").innerHTML = `<img src="${dataUrl}" alt="拍立得成品演示图" />`;
    $("btnConfirmPhoto").disabled = false;
    showToast("已按本单奶油色系与层高生成法式成品打卡图 ✨", "success");
  });
  $("btnCancelPhoto").addEventListener("click", () => $("photoUploadModal").classList.add("hidden"));
  $("btnConfirmPhoto").addEventListener("click", async () => {
    if (!state.photoUploadOrder || !state.photoDraftDataUrl) return;
    const btn = $("btnConfirmPhoto");
    btn.disabled = true;
    btn.textContent = "上传中...";
    try {
      await apiFetch(`/api/orders/${state.photoUploadOrder.id}/photo`, {
        method: "POST",
        body: JSON.stringify({
          image_data_url: state.photoDraftDataUrl,
          note: $("inputPhotoNote").value.trim() || "新鲜出炉成品拍照打卡！",
        }),
      });
      $("photoUploadModal").classList.add("hidden");
      showToast(`📸 订单 ${state.photoUploadOrder.id} 成品照打卡成功，顾客进度页已同步！`, "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "确认上传打卡";
    }
  });
  $("btnCloseLightbox").addEventListener("click", () => $("photoLightbox").classList.add("hidden"));
  $("photoLightbox").addEventListener("click", (e) => {
    if (e.target === $("photoLightbox")) $("photoLightbox").classList.add("hidden");
  });

  $("btnRefreshBrief").addEventListener("click", loadMerchantBrief);
  $("btnResetDemo").addEventListener("click", async () => {
    if (!confirm("确认重置为初始 30 天脱敏模拟数据吗？（方便录屏演示前还原）")) return;
    try {
      await apiFetch("/api/demo/reset", { method: "POST" });
      resetCustomerFormToBlank();
      showToast("已恢复初始 30 天脱敏演示数据与毛坯台！", "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  try {
    state.catalog = await apiFetch("/api/catalog");
    renderCatalogOptions();
    updateHeightVisuals();
    updateSpongeVisuals();
    updateFrostingVisuals();
    updateCakePlaqueAndHeader();
    await syncAllData(true);
    renderMyLocalOrdersBar();
  } catch (err) {
    showToast(`初始化失败：${err.message}`, "error");
  }
}

document.addEventListener("DOMContentLoaded", bootstrap);
