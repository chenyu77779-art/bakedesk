/**
 * 焙单助手 BakeDesk Atelier 前端交互逻辑
 * - 顾客端：3层现烤风味戚风胚 + 16款双层自由夹心塞料动画 + 6款零踩雷特调一键抄作业
 *          + ins奶油扫色调色 + 切面透视秀 + 重播仪式感制作 + 严格隐私隔离查单
 * - 商家端：排单推进 + 药丸百分比水位胶囊墙与一键补货 + 成品拍立得拍照打卡 + 每日简报
 */

const state = {
  role: "customer",
  custTab: "order",
  merchTab: "orders",
  catalog: null,
  calendar: [],
  summary: null,
  inventoryReport: null,
  showAllPills: false,
  fillingCategory: "all",
  activeFillingSlot: 0, // 0=下层夹心, 1=上层夹心
  form: {
    delivery_date: "",
    delivery_slot: "下午 14:00-17:00",
    delivery_type: "pickup",
    size_inch: 6,
    sponge_code: "original",
    fillings: ["", ""], // [第1层下层, 第2层上层] 初始纯毛坯，点选塞入！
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
let replayTimers = [];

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
    // 忽略无痕模式写入受限
  }
}

function clearMyLocalOrderIds() {
  try {
    localStorage.removeItem(MY_ORDERS_STORAGE_KEY);
  } catch {
    // 忽略
  }
}

function getSelectedFillingsList() {
  return state.form.fillings.filter(Boolean);
}

// ---------------- 灵气粒子与 DIY 三层蛋糕 SVG 动画引擎 ----------------
function spawnCakeSparkles(count = 10, palette = ["✦", "✧", "✨", "·"]) {
  const layer = $("sparkleLayer");
  if (!layer) return;
  const colors = ["#d89b48", "#e57a65", "#f3c969", "#c95736", "#d68ba0"];
  for (let i = 0; i < count; i++) {
    const el = document.createElement("span");
    el.className = "sparkle-particle";
    el.textContent = palette[i % palette.length];
    el.style.left = `${20 + Math.random() * 60}%`;
    el.style.top = `${22 + Math.random() * 48}%`;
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

  // 针对不同品类渲染辨识度极高的鲜果块、丝滑流心、麻薯或脆珠颗粒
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

  // 绵密流心 & 酱料类（荔浦芋泥 / 小山园抹茶流心 / 意式开心果酱 / 焦糖烤布蕾 / 海盐焦糖 / 金枕榴莲）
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

function playSlotFillingAnimation(slotIdx, fillingCode, fillingName, autoCoat = true) {
  const svg = $("diyCakeSvg");
  const caption = $("cakeActionCaption");

  // 暂时退出切面透视，让掀盖塞料动作清晰呈现
  state.isCutaway = false;
  svg.classList.remove("cutaway-mode");
  $("btnPeekFilling").classList.remove("peeking");
  $("btnPeekFilling").textContent = "🔪 切面透视";

  if (slotIdx === 0) {
    clearTimeout(animTimer1);
    svg.classList.remove("mid-bounce");
    svg.classList.add("mid-open");
    caption.textContent = `🥣 掀开下层戚风胚，正在塞入第 1 层「${fillingName}」...`;
    setTimeout(() => {
      $("cakeFillingLayer1").innerHTML = getFillingSvgAtY(fillingCode, 174);
      spawnCakeSparkles(9, ["✦", "✧", "✨"]);
    }, 180);
    animTimer1 = setTimeout(() => {
      svg.classList.remove("mid-open");
      svg.classList.add("mid-bounce");
      if (autoCoat && state.form.fillings[0] && state.form.fillings[1]) {
        state.form.hasCoated = true;
        updateFrostingVisuals();
      }
      caption.textContent = state.form.fillings[1]
        ? `✨ 第 1 层已换为「${fillingName}」！点「🔪 切面透视」赏双层断面`
        : `✨ 第 1 层「${fillingName}」已塞满！再选 1 款塞进第 2 层吧`;
    }, 760);
  } else {
    clearTimeout(animTimer2);
    svg.classList.remove("lid-bounce");
    svg.classList.add("lid-open");
    caption.textContent = `🥣 掀开顶层戚风胚，正在塞入第 2 层「${fillingName}」...`;
    setTimeout(() => {
      $("cakeFillingLayer2").innerHTML = getFillingSvgAtY(fillingCode, 141);
      spawnCakeSparkles(10, ["✦", "✧", "✨"]);
    }, 180);
    animTimer2 = setTimeout(() => {
      svg.classList.remove("lid-open");
      svg.classList.add("lid-bounce");
      if (autoCoat) {
        state.form.hasCoated = true;
        updateFrostingVisuals();
        spawnCakeSparkles(8, ["✨", "✧"]);
      }
      caption.textContent = `✨ 双层夹心装满并披上奶油外衣！点「🔪 切面透视」看神仙切面`;
    }, 760);
  }
}

function replayCeremonyCraft() {
  replayTimers.forEach((t) => clearTimeout(t));
  replayTimers = [];

  if (!state.form.fillings[0] && !state.form.fillings[1]) {
    // 若还是纯毛坯，友好套用第 1 款 TOP1 特调演示
    const topPreset = state.catalog?.presets?.[0];
    if (topPreset) {
      applyPresetCombo(topPreset, false);
    }
  }
  const f0 = state.form.fillings[0];
  const f1 = state.form.fillings[1];
  const f0Obj = state.catalog?.fillings.find((f) => f.code === f0);
  const f1Obj = state.catalog?.fillings.find((f) => f.code === f1);
  const savedAddons = [...state.form.addons];

  state.form.hasCoated = false;
  $("cakeFillingLayer1").innerHTML = "";
  $("cakeFillingLayer2").innerHTML = "";
  ["addonFruitLayer", "addonMacaronLayer", "addonCrownLayer", "addonCandleLayer", "addonRibbonLayer"].forEach(
    (id) => ($(id).innerHTML = "")
  );
  updateFrostingVisuals();
  updateSpongeVisuals();
  $("cakeActionCaption").textContent = "🎬 仪式感重播：三层现烤风味毛坯胚就位...";

  if (f0) {
    replayTimers.push(
      setTimeout(() => {
        playSlotFillingAnimation(0, f0, f0Obj?.name || "第1层夹心", false);
      }, 320)
    );
  }
  if (f1) {
    replayTimers.push(
      setTimeout(() => {
        playSlotFillingAnimation(1, f1, f1Obj?.name || "第2层夹心", true);
      }, 1280)
    );
  }
  replayTimers.push(
    setTimeout(() => {
      state.form.hasCoated = true;
      updateFrostingVisuals();
      triggerFrostingSwirl();
      state.form.addons = savedAddons;
      renderCakeAddonsSvg();
      spawnCakeSparkles(15, ["✨", "✦", "✧", "★"]);
      updateCakePlaqueAndHeader();
      $("cakeActionCaption").textContent = "✨ 专属三层定制蛋糕出炉！点「切面透视」更出片";
    }, 2250)
  );
}

function renderCakeAddonsSvg() {
  const addons = new Set(state.form.addons);

  $("addonFruitLayer").innerHTML = addons.has("extra_fruit")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <path d="M 118 102 Q 126 86 134 102 Q 126 109 118 102 Z" fill="#E63946"/>
        <path d="M 123 91 L 126 95 L 129 91 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:70ms">
        <path d="M 148 99 Q 158 82 168 99 Q 158 107 148 99 Z" fill="#D62828"/>
        <path d="M 155 87 L 158 92 L 161 87 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <path d="M 184 102 Q 192 86 200 102 Q 192 109 184 102 Z" fill="#E63946"/>
        <path d="M 189 91 L 192 95 L 195 91 Z" fill="#2A9D8F"/>
      </g>
      <circle class="addon-pop" style="animation-delay:180ms" cx="140" cy="104" r="5" fill="#3D405B"/>
      <circle class="addon-pop" style="animation-delay:210ms" cx="176" cy="104" r="5" fill="#3D405B"/>
    `
    : "";

  $("addonMacaronLayer").innerHTML = addons.has("macaron_ring")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <ellipse cx="102" cy="109" rx="9" ry="5.5" fill="#FFB5C2" stroke="#E891A1" stroke-width="1"/>
        <line x1="94" y1="109" x2="110" y2="109" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:80ms">
        <ellipse cx="218" cy="109" rx="9" ry="5.5" fill="#FDE49B" stroke="#E4C16B" stroke-width="1"/>
        <line x1="210" y1="109" x2="226" y2="109" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <ellipse cx="160" cy="117" rx="9" ry="5" fill="#BCE3C5" stroke="#8FBF9B" stroke-width="1"/>
        <line x1="152" y1="117" x2="168" y2="117" stroke="#FFF" stroke-width="1.6"/>
      </g>
    `
    : "";

  $("addonCrownLayer").innerHTML = addons.has("crown_topper")
    ? `
      <g class="addon-pop">
        <path d="M 138 94 L 143 70 L 154 84 L 160 65 L 166 84 L 177 70 L 182 94 Z"
              fill="#F3C969" stroke="#C89226" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="143" cy="69" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="160" cy="64" r="3.6" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="177" cy="69" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <rect x="137" y="92" width="46" height="5" rx="2.5" fill="#E3B146" stroke="#C89226" stroke-width="1"/>
      </g>
    `
    : "";

  const candleX = addons.has("crown_topper") ? 198 : 160;
  $("addonCandleLayer").innerHTML = addons.has("number_candle")
    ? `
      <g class="addon-pop">
        <rect x="${candleX - 3.5}" y="64" width="7" height="35" rx="3" fill="#F8D277" stroke="#C99228" stroke-width="1.2"/>
        <line x1="${candleX - 3}" y1="72" x2="${candleX + 3}" y2="76" stroke="#FFF4D1" stroke-width="1.4"/>
        <line x1="${candleX - 3}" y1="82" x2="${candleX + 3}" y2="86" stroke="#FFF4D1" stroke-width="1.4"/>
        <path class="candle-flame" d="M ${candleX} 49 Q ${candleX + 6} 58 ${candleX} 63 Q ${candleX - 6} 58 ${candleX} 49 Z" fill="#FF9F1C"/>
        <path class="candle-flame" d="M ${candleX} 54 Q ${candleX + 3} 59 ${candleX} 62 Q ${candleX - 3} 59 ${candleX} 54 Z" fill="#FFF3B0"/>
      </g>
    `
    : "";

  $("addonRibbonLayer").innerHTML = addons.has("ribbon_bow")
    ? `
      <g class="addon-pop">
        <path d="M 86 193 Q 160 207 234 193" fill="none" stroke="#9B2226" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M 160 199 Q 142 189 138 202 Q 144 211 160 201 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 160 199 Q 178 189 182 202 Q 176 211 160 201 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 157 202 L 146 220 L 154 218 L 160 204 Z" fill="#9B2226"/>
        <path d="M 163 202 L 174 220 L 166 218 L 160 204 Z" fill="#9B2226"/>
        <circle cx="160" cy="200" r="4" fill="#D43D42" stroke="#7A181B" stroke-width="1.2"/>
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

  const spObj = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code);
  const fList = getSelectedFillingsList().map(
    (code) => state.catalog?.fillings.find((f) => f.code === code)?.name || code
  );
  if (fList.length) {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸 ${spObj?.name || ""} · ${fList.join(" + ")}`;
  } else {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸 ${spObj?.name || "毛坯戚风胚"} · 请选双层夹心`;
  }

  const svg = $("diyCakeSvg");
  svg.classList.remove("size-4", "size-6", "size-8");
  svg.classList.add(`size-${state.form.size_inch}`);
}

// ---------------- 顾客端选项渲染（6特调 + 4胚体 + 16自由夹心 + 5色 + 5配件） ----------------
function applyPresetCombo(preset, animate = true) {
  state.form.preset_code = preset.code;
  state.form.sponge_code = preset.sponge_code;
  state.form.fillings = [preset.fillings[0] || "", preset.fillings[1] || ""];
  state.form.frosting_color = preset.frosting_color || "ivory";
  state.activeFillingSlot = 1;
  updateSpongeVisuals();
  renderCatalogOptions();
  updateCakePlaqueAndHeader();
  refreshQuoteAndGuard();
  if (animate) {
    replayCeremonyCraft();
  }
}

function renderFillingSlotsBar() {
  for (let i = 0; i < 2; i++) {
    const box = $(`slotBox${i}`);
    const label = $(`slotLabel${i}`);
    const code = state.form.fillings[i];
    const obj = state.catalog?.fillings.find((f) => f.code === code);
    box.classList.toggle("active", state.activeFillingSlot === i);
    box.classList.toggle("filled", Boolean(obj));
    if (obj) {
      const extra = Number(obj.extra_by_size?.[state.form.size_inch] || 0);
      label.innerHTML = `<span class="filling-dot" style="background:${obj.color}"></span>${escapeHtml(obj.name)}${extra > 0 ? ` (+¥${extra})` : ""}`;
    } else {
      label.textContent = i === 0 ? "点下方选第 1 层夹心" : "点下方选第 2 层夹心";
    }
  }
}

function renderCalendar() {
  const grid = $("calendarGrid");
  if (!state.calendar.length) {
    grid.innerHTML = `<div class="empty-state">暂无可预约档期</div>`;
    return;
  }
  const needed = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch)?.capacity_cost ?? 1.0;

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
      refreshQuoteAndGuard();
    });
  });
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
        <span class="opt-desc">${escapeHtml(sz.label.replace(/^\d寸/, ""))} · 占${sz.capacity_cost}点</span>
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
      $("cakeActionCaption").textContent = `📏 已切换为 ${state.form.size_inch} 寸现烤戚风胚`;
    });
  });

  // 3. 4 款现烤风味蛋糕胚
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
      spawnCakeSparkles(7, ["✦", "✧"]);
      renderCatalogOptions();
      updateCakePlaqueAndHeader();
      refreshQuoteAndGuard();
      const spObj = cat.sponges.find((s) => s.code === state.form.sponge_code);
      $("cakeActionCaption").textContent = `🍞 三层毛坯胚已切换为「${spObj?.name || ""}」`;
    });
  });

  // 4. 16 款双层自由夹心（按所选尺寸动态显示加价）
  renderFillingSlotsBar();
  const visibleFillings =
    state.fillingCategory === "all"
      ? cat.fillings
      : cat.fillings.filter((f) => f.category === state.fillingCategory);

  $("fillingGrid").innerHTML = visibleFillings
    .map((fl) => {
      const extra = Number(fl.extra_by_size?.[state.form.size_inch] || 0);
      const inSlot0 = state.form.fillings[0] === fl.code;
      const inSlot1 = state.form.fillings[1] === fl.code;
      const selected = inSlot0 || inSlot1;
      const slotBadge = inSlot0 && inSlot1 ? "双层已选" : inSlot0 ? "第1层" : inSlot1 ? "第2层" : "";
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
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;">
            ${slotBadge ? `<span class="opt-tag">${slotBadge}</span>` : ""}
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
      // 自动引导下一个空槽位
      if (targetSlot === 0 && !state.form.fillings[1]) {
        state.activeFillingSlot = 1;
      }
      renderCatalogOptions();
      updateCakePlaqueAndHeader();
      playSlotFillingAnimation(targetSlot, code, flObj?.name || "", true);
      refreshQuoteAndGuard();
    });
  });

  // 5. 奶油抹面色系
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
      triggerFrostingSwirl();
      renderCatalogOptions();
      const cObj = cat.frosting_colors.find((c) => c.code === state.form.frosting_color);
      $("cakeActionCaption").textContent = `🎨 奶油外衣已调色为「${cObj?.name || ""}」`;
    });
  });

  // 6. DIY 配件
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
      if (idx >= 0) {
        state.form.addons.splice(idx, 1);
      } else {
        state.form.addons.push(code);
        state.form.hasCoated = true;
        updateFrostingVisuals();
        spawnCakeSparkles(9, ["✨", "✦", "✧"]);
      }
      renderCatalogOptions();
      renderCakeAddonsSvg();
      refreshQuoteAndGuard();
    });
  });

  // 7. 交付时段 & 方式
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
    const startPrice = (baseSize?.base_price || 158) + (spObj?.extra_price || 0);
    $("quoteTotalPrice").textContent = `${startPrice}起`;
    $("quoteDepositTag").textContent = "请选夹心";
    $("quoteBreakdownText").textContent = "任选 1–2 层夹心，或点击热门特调一键抄作业";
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
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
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
    if (bd.sponge_extra > 0) parts.push(`风味胚 +¥${bd.sponge_extra}`);
    if (bd.fillings_extra > 0) parts.push(`特选夹心 +¥${bd.fillings_extra}`);
    if (bd.addons_total > 0) parts.push(`配件 +¥${bd.addons_total}`);
    if (bd.delivery_fee > 0) parts.push(`配送 +¥${bd.delivery_fee}`);
    $("quoteBreakdownText").textContent = parts.join(" · ");

    const pickedDay = state.calendar.find((d) => d.date === state.form.delivery_date);
    let blockMsg = quote.allergy_conflict_warning || "";
    if (!blockMsg && pickedDay && pickedDay.remaining_points + 1e-9 < quote.capacity_cost) {
      blockMsg = `防爆单提醒：${pickedDay.date} 仅剩 ${pickedDay.remaining_points} 产能点，无法承接 ${quote.size_inch} 寸蛋糕（需 ${quote.capacity_cost} 点），请改选其他日期。`;
    }

    if (blockMsg) {
      guardEl.textContent = `🚨 ${blockMsg}`;
      guardEl.classList.remove("hidden");
      stageCard.classList.add("danger-flash");
      if (quote.allergy_conflict_warning) {
        ribbonEl.classList.remove("hidden");
        ribbonEl.classList.add("conflict");
        ribbonEl.textContent = `⚠️ ${quote.allergy_conflict_warning}`;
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
    showToast("请至少选择 1 层夹心塞进蛋糕，或点上方热门特调一键抄作业 🍓", "warn");
    $("fillingSlotsBar").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (!state.form.delivery_date) {
    showToast("请选择一个有余量的取货/配送日期", "warn");
    return;
  }
  const customerName = $("inputCustomerName").value.trim();
  if (!customerName) {
    showToast("请填写你的称呼或昵称", "warn");
    $("inputCustomerName").focus();
    return;
  }
  const deliveryAddress = $("inputAddress").value.trim();
  if (state.form.delivery_type === "campus_delivery" && !deliveryAddress) {
    showToast("选择校门口配送时请填写配送地点", "warn");
    $("inputAddress").focus();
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
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
        preset_code: state.form.preset_code || null,
        frosting_color: state.form.frosting_color,
        addons: state.form.addons,
        card_text: $("inputCardText").value.trim(),
        allergies: $("inputAllergies").value.trim(),
        notes: $("inputNotes").value.trim(),
        source: "web_customer",
      }),
    });

    state.lastCreatedOrderId = created.id;
    saveMyLocalOrderId(created.id);
    $("modalOrderId").textContent = created.id;
    $("modalOrderSummary").innerHTML = `
      <div><strong>定制配方：</strong>${created.size_inch}寸 ${escapeHtml(created.flavor_name)}（${escapeHtml(created.frosting_color_name)}）</div>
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
                    ${o.size_inch}寸 ${escapeHtml(o.flavor_name)} · ${escapeHtml(o.frosting_color_name)}
                    ${o.addon_names?.length ? ` · 加${escapeHtml(o.addon_names.join("、"))}` : ""}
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
  // 浅显直观的满仓基准：取「待做订单总需 + 安全库存」与「安全库存×2.2」中的较大值作为 100%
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
              <div>🎨 外衣：${escapeHtml(o.frosting_color_name)}${o.addon_names?.length ? ` · 配件：${escapeHtml(o.addon_names.join("、"))}` : ""}</div>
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

    // 优先展示红/橙预警及未来2天有需求的重点原料药丸；可一键切换展开全部 29 项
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

    // 完整明细台账表格（每行同样附带迷你药丸百分比进度条！）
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

  ctx.fillStyle = order.frosting_hex || "#F8EFE4";
  ctx.strokeStyle = "#DCC2AB";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(222, 232);
  ctx.lineTo(222, 378);
  ctx.quadraticCurveTo(360, 416, 498, 378);
  ctx.lineTo(498, 232);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.ellipse(360, 232, 138, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 11; i++) {
    const angle = (Math.PI * i) / 10;
    const px = 360 - Math.cos(angle) * 124;
    const py = 232 - Math.sin(angle) * 20;
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#FFF9F2";
    ctx.fill();
    ctx.strokeStyle = "#E8D5C3";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  [
    [300, 222, "#E63946"],
    [340, 214, "#D62828"],
    [382, 216, "#E63946"],
    [420, 224, "#EF476F"],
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
  // 支持 ?mode=customer 纯净顾客链接（发给手机/同学模拟真实顾客点单，自动隐藏商家端切换入口）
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

  $("btnReplayCraft").addEventListener("click", replayCeremonyCraft);

  // 切面透视秀切换（小红书断面秀灵感！）
  $("btnPeekFilling").addEventListener("click", () => {
    const svg = $("diyCakeSvg");
    state.isCutaway = !state.isCutaway;
    svg.classList.toggle("cutaway-mode", state.isCutaway);
    $("btnPeekFilling").classList.toggle("peeking", state.isCutaway);
    $("btnPeekFilling").textContent = state.isCutaway ? "🎂 还原完整外观" : "🔪 切面透视";
    $("cakeActionCaption").textContent = state.isCutaway
      ? getSelectedFillingsList().length
        ? "🔪 切面透视模式：三层风味戚风胚 + 双层满满夹心一览无余！"
        : "🔪 还是纯毛坯三层戚风胚，快挑两层夹心塞进去吧！"
      : "✨ 已还原柔和奶油完整外观";
  });

  // 双层夹心槽位切换
  $("slotBox0").addEventListener("click", () => {
    state.activeFillingSlot = 0;
    renderFillingSlotsBar();
  });
  $("slotBox1").addEventListener("click", () => {
    state.activeFillingSlot = 1;
    renderFillingSlotsBar();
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

  // 快捷填充地址与双向切换忌口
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
    replayTimers.forEach((t) => clearTimeout(t));
    replayTimers = [];
    state.form = {
      delivery_date: "",
      delivery_slot: "下午 14:00-17:00",
      delivery_type: "pickup",
      size_inch: 6,
      sponge_code: "original",
      fillings: ["", ""],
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
    $("diyCakeSvg").classList.remove("lid-open", "lid-bounce", "mid-open", "mid-bounce", "cutaway-mode");
    $("cakeFillingLayer1").innerHTML = "";
    $("cakeFillingLayer2").innerHTML = "";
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
    $("btnPeekFilling").textContent = "🔪 切面透视";
    $("cakeActionCaption").textContent = "当前是松软三层毛坯戚风胚，点选右侧夹心亲手装点吧 ✨";
    syncAllergyChipStyles();
    updateSpongeVisuals();
    updateFrostingVisuals();
    updateCakePlaqueAndHeader();
    renderCatalogOptions();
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
    refreshQuoteAndGuard();
  });

  $("customerOrderForm").addEventListener("submit", handleCustomerSubmit);

  // 下单成功弹窗
  $("btnModalClose").addEventListener("click", () => $("orderSuccessModal").classList.add("hidden"));
  $("btnModalTrackNow").addEventListener("click", () => {
    $("orderSuccessModal").classList.add("hidden");
    switchCustTab("track");
    switchTrackMode("order_id");
    $("inputTrackOrderId").value = state.lastCreatedOrderId;
    trackCustomerOrder({ order_id: state.lastCreatedOrderId });
  });

  // 顾客端本人进度查询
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

  // 商家端 KPI 跳转与 Tab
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

  // 自定义补货弹窗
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

  // 成品拍照打卡弹窗 & 灯箱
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
    showToast("已按本单奶油色系与贺卡字生成法式成品打卡图 ✨", "success");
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
      showToast("已恢复初始 30 天脱敏演示数据与三层毛坯台！", "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  try {
    state.catalog = await apiFetch("/api/catalog");
    renderCatalogOptions();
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
