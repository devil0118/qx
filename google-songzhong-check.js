/***
 * IP 纯净度双查 + YouTube 轻量检测（Quantumult X event-interaction）
 *
 * 结合两者：
 *   1. IPPure      my.ippure.com/v1/info，走节点出口测 fraudScore
 *   2. Scamalytics scamalytics.com/ip/<出口IP>，解析 Fraud Score
 *   3. YouTube     轻量路线：Innertube guide 接口（约 3KB），
 *                  visitorData 里编码了 YouTube 按出口 IP 判定的国家，
 *                  不再拉约 1MB 的 Premium 页面，避免超时。
 *   4. Google      google.com 跳转域名 + 条款页 Country version
 *                  + Maps Timeline 状态码。没跳转不等于判定 US，
 *                  多数地区 Google 不跳域名、只在页脚显示判定国家。
 *                  送中不只是跳香港：Google / YouTube 判定地区只要和
 *                  节点地区（节点名旗帜/国名优先，其次 IPPure 地区）
 *                  不符合，就算送中。
 * 请求依次执行，不并行抢带宽。综合风险以两者中较高者为准。
 * UI 与原版一致，只在 YouTube 行下面多一行 Google。
 *
 * [task_local]
 * event-interaction <本脚本URL>, tag=纯净度双查与YouTube, img-url=checkmark.shield.fill.system, enabled=true
 ***/

const policy = $environment.params;
const opts = { policy: policy };
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36";
const UA_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

// IPPure 分档（与 server-info-pure.js 一致）
function ippureLevel(score) {
  if (score === null || score === undefined) return null;
  if (score <= 25) return { rank: 0, text: "低风险" };
  if (score <= 50) return { rank: 1, text: "中风险" };
  if (score <= 75) return { rank: 2, text: "高风险" };
  return { rank: 3, text: "极高风险" };
}

// Scamalytics 分档
function scamalyticsLevel(score) {
  if (score === null || score === undefined) return null;
  if (score <= 19) return { rank: 0, text: "低风险" };
  if (score <= 59) return { rank: 1, text: "中风险" };
  if (score <= 89) return { rank: 2, text: "高风险" };
  return { rank: 3, text: "极高风险" };
}

const RANK_TEXT = ["低风险", "中风险", "高风险", "极高风险"];
// 低=绿，中=黄，高及以上=红（黄色在白底上用深一点的琥珀色，保证看得清）
const RANK_COLOR = ["#1FA855", "#C99300", "#D64545", "#D64545"];

function colored(text, level) {
  if (!level) return text;
  return '<font color="' + RANK_COLOR[level.rank] + '"><b>' + text + "</b></font>";
}

async function checkIPPure() {
  const resp = await $task.fetch({
    url: "https://my.ippure.com/v1/info",
    opts: opts,
    timeout: 10000,
    headers: { "User-Agent": UA_IOS, Accept: "application/json" },
  });
  const data = JSON.parse(resp.body);
  return {
    ip: data.ip || null,
    country: (data.countryCode || "").toUpperCase(),
    score:
      data.fraudScore === null || data.fraudScore === undefined
        ? null
        : data.fraudScore,
    type:
      data.isResidential === null || data.isResidential === undefined
        ? "未知"
        : data.isResidential
          ? "住宅网络 🏠"
          : "数据中心 🏢",
    location: [data.countryCode, data.region, data.city]
      .filter(Boolean)
      .join(" · "),
    isp: data.asOrganization || "N/A",
    asn: data.asn ? "AS" + data.asn : "N/A",
  };
}

async function checkScamalytics(ip) {
  const resp = await $task.fetch({
    url: "https://scamalytics.com/ip/" + ip,
    opts: opts,
    timeout: 10000,
    headers: {
      "User-Agent": UA_IOS,
      "Accept-Language": "en-US,en;q=0.9",
      "Accept-Encoding": "identity",
    },
  });
  if (resp.statusCode !== 200) throw new Error("HTTP " + resp.statusCode);
  const m = (resp.body || "").match(/Fraud Score:\s*(\d+)/);
  if (!m) throw new Error("score not found");
  return parseInt(m[1], 10);
}

function b64decode(str) {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === "=") break;
    const val = chars.indexOf(c);
    if (val === -1) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}

async function checkYouTubeLight() {
  const resp = await $task.fetch({
    url: "https://www.youtube.com/youtubei/v1/guide?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
    method: "POST",
    opts: opts,
    timeout: 10000,
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/json",
      "Accept-Encoding": "identity",
    },
    body: JSON.stringify({
      context: {
        client: { clientName: "WEB", clientVersion: "2.20240101.00.00", hl: "en" },
      },
    }),
  });
  if (resp.statusCode !== 200) throw new Error("HTTP " + resp.statusCode);
  const data = JSON.parse(resp.body);
  const vd = data && data.responseContext && data.responseContext.visitorData;
  if (!vd) throw new Error("no visitorData");
  const bin = b64decode(decodeURIComponent(vd));
  const m = bin.match(/\x0a\x02([A-Z]{2})\x12/);
  if (!m) throw new Error("no country in visitorData");
  return m[1];
}

async function checkYouTube() {
  for (let i = 0; i < 2; i++) {
    try {
      return await checkYouTubeLight();
    } catch (e) {}
  }
  return null;
}

// 节点名里的旗帜 / 国名 -> 节点应属地区
function intendedCountry(name) {
  const flag = String(name || "").match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/);
  if (flag) {
    const s = flag[0];
    return String.fromCharCode(
      65 + (s.charCodeAt(1) - 0xDDE6),
      65 + (s.charCodeAt(3) - 0xDDE6)
    );
  }
  const words = [
    ["美国", "US"], ["洛杉矶", "US"], ["圣何塞", "US"], ["硅谷", "US"], ["西雅图", "US"],
    ["日本", "JP"], ["东京", "JP"], ["大阪", "JP"],
    ["香港", "HK"], ["新加坡", "SG"], ["台湾", "TW"], ["台北", "TW"],
    ["韩国", "KR"], ["首尔", "KR"], ["英国", "GB"], ["伦敦", "GB"],
    ["德国", "DE"], ["法兰克福", "DE"], ["法国", "FR"], ["巴黎", "FR"],
    ["加拿大", "CA"], ["澳大利亚", "AU"], ["悉尼", "AU"],
    ["荷兰", "NL"], ["瑞士", "CH"], ["印度", "IN"], ["泰国", "TH"],
    ["越南", "VN"], ["菲律宾", "PH"], ["马来西亚", "MY"], ["印度尼西亚", "ID"],
    ["俄罗斯", "RU"], ["土耳其", "TR"], ["巴西", "BR"], ["墨西哥", "MX"]
  ];
  for (let i = 0; i < words.length; i++) {
    if (String(name || "").indexOf(words[i][0]) !== -1) return words[i][1];
  }
  return "";
}

function flagEmoji(cc) {
  if (!cc || cc.length !== 2) return cc || "";
  return String.fromCharCode(0xD83C, 0xDDE6 + cc.charCodeAt(0) - 65) +
         String.fromCharCode(0xD83C, 0xDDE6 + cc.charCodeAt(1) - 65);
}

// google 跳转域名 -> Google 判定地区。
// 注意：没跳转不等于判定 US。Google 现在多数地区都不跳国家域名，
// 直接在 google.com 页脚显示判定国家（如「日本」），所以无跳转时返回未知，
// 再靠下面的 Country version 确认，绝不默认 US。
function googleCountryFrom(loc) {
  if (!loc) return "";
  const host = loc.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
  if (host === "www.google.com" || host === "google.com") return "";
  const m = host.match(/google\.(?:com\.|co\.)?([a-z]{2})$/);
  if (!m) return "";
  return m[1] === "uk" ? "GB" : m[1].toUpperCase();
}

const COUNTRY_NAME = {
  "United States": "US", "Japan": "JP", "Hong Kong": "HK", "China": "CN",
  "Taiwan": "TW", "Singapore": "SG", "South Korea": "KR", "Korea": "KR",
  "United Kingdom": "GB", "Germany": "DE", "France": "FR", "Canada": "CA",
  "Australia": "AU", "Netherlands": "NL", "Switzerland": "CH", "India": "IN",
  "Thailand": "TH", "Vietnam": "VN", "Philippines": "PH", "Malaysia": "MY",
  "Indonesia": "ID", "Russia": "RU", "Turkey": "TR", "Türkiye": "TR",
  "Brazil": "BR", "Mexico": "MX", "Spain": "ES", "Italy": "IT",
  "Poland": "PL", "Sweden": "SE", "Norway": "NO", "Denmark": "DK",
  "Finland": "FI", "Ireland": "IE", "Portugal": "PT", "Greece": "GR",
  "Czech Republic": "CZ", "Czechia": "CZ", "Hungary": "HU", "Romania": "RO",
  "Ukraine": "UA", "Israel": "IL", "United Arab Emirates": "AE",
  "Saudi Arabia": "SA", "Egypt": "EG", "South Africa": "ZA", "Chile": "CL",
  "Argentina": "AR", "Colombia": "CO", "Peru": "PE", "Pakistan": "PK",
  "Bangladesh": "BD", "Sri Lanka": "LK", "Nepal": "NP", "Kazakhstan": "KZ",
  "New Zealand": "NZ", "Austria": "AT", "Belgium": "BE", "Macao": "MO",
  "Macau": "MO"
};

async function checkGoogle(nodeCountry) {
  const headers = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" };
  // 1) google.com 跳转域名（跳 .hk 等说明判定到对应地区）
  try {
    const resp = await $task.fetch({
      url: "https://www.google.com/",
      opts: { policy: policy, redirection: false },
      timeout: 10000,
      headers: headers,
    });
    let loc = "";
    const respHeaders = resp.headers || {};
    for (const k in respHeaders) {
      if (k.toLowerCase() === "location") loc = respHeaders[k] || "";
    }
    const region = googleCountryFrom(loc);
    if (region && region !== nodeCountry) return region;
  } catch (e) {}
  // 2) 条款页的 Country version：Google 按出口 IP 判定的国家，
  //    和 google.com 页脚显示的国家是同一套判定
  let region = "";
  try {
    const resp = await $task.fetch({
      url: "https://policies.google.com/terms?hl=en",
      opts: { policy: policy },
      timeout: 10000,
      headers: headers,
    });
    const body = resp.body || "";
    const m = body.match(/Country version:\s*(?:<[^>]+>\s*)*([A-Za-z][A-Za-z .'-]+)/);
    if (m && COUNTRY_NAME[m[1].trim()]) region = COUNTRY_NAME[m[1].trim()];
  } catch (e) {}
  if (region && region !== nodeCountry) return region;
  // 3) Maps Timeline：400 说明 Google 实际判成中国区
  try {
    const tl = await $task.fetch({
      url: "https://www.google.com/maps/timeline",
      opts: { policy: policy, redirection: false },
      timeout: 10000,
      headers: headers,
    });
    if (tl.statusCode === 400) return "CN";
  } catch (e) {}
  if (region) return region;
  throw new Error("no google region");
}

(async () => {
  // 1) IPPure（顺便拿到真实出口 IP）
  let pure = null;
  try {
    pure = await checkIPPure();
  } catch (e) {
    pure = null;
  }

  // 2) Scamalytics（按出口 IP 查）
  let scamScore = null;
  if (pure && pure.ip) {
    try {
      scamScore = await checkScamalytics(pure.ip);
    } catch (e) {
      scamScore = null;
    }
  }

  // 节点应属地区：节点名旗帜/国名优先，其次 IPPure 地区
  const nodeCountry = intendedCountry(policy) || (pure ? pure.country : "");

  // 3) YouTube 轻量检测：判定地区和节点不符合就是送中
  const ytRegion = await checkYouTube();
  const ytText = !ytRegion
    ? "检测超时 🚦"
    : ytRegion === nodeCountry
      ? "支持 ➟ ⟦" + flagEmoji(ytRegion) + "⟧ 🎉"
      : "送中 ➟ ⟦" + flagEmoji(ytRegion) + "⟧ 🚫";

  // 4) Google 送中检测：判定地区和节点不符合就是送中
  let googleText;
  try {
    const gRegion = await checkGoogle(nodeCountry);
    googleText = gRegion === nodeCountry
      ? "未送中 ➟ ⟦" + flagEmoji(gRegion) + "⟧ 🎉"
      : "送中 ➟ ⟦" + flagEmoji(gRegion) + "⟧ 🚫";
  } catch (e) {
    googleText = "检测超时 🚦";
  }

  const ipLevel = pure ? ippureLevel(pure.score) : null;
  const scamLevel = scamalyticsLevel(scamScore);
  const ranks = [ipLevel, scamLevel].filter(Boolean).map((l) => l.rank);
  const verdictLevel = ranks.length
    ? { rank: Math.max.apply(null, ranks) }
    : null;
  const verdict = ranks.length
    ? RANK_TEXT[verdictLevel.rank] +
      (ipLevel && scamLevel
        ? "（以两者较高为准）"
        : ipLevel
          ? "（仅 IPPure）"
          : "（IPPure 无分数，仅 Scamalytics）")
    : "未知";

  const lines = [];
  lines.push(
    "<b>IPPure：</b>" +
      (pure
        ? pure.score === null
          ? "无分数（IPv6 出口）"
          : colored(pure.score + " 分（" + ipLevel.text + "）", ipLevel)
        : "检测失败 ❗️")
  );
  lines.push(
    "<b>Scamalytics：</b>" +
      (scamScore === null
        ? "检测失败 ❗️"
        : colored(scamScore + " 分（" + scamLevel.text + "）", scamLevel))
  );
  lines.push("<b>综合风险：</b>" + colored(verdict, verdictLevel));
  if (pure) {
    lines.push("<b>出口 IP：</b>" + (pure.ip || "N/A"));
    lines.push("<b>位置：</b>" + pure.location);
    lines.push("<b>类型：</b>" + pure.type);
    lines.push("<b>ISP：</b>" + pure.isp + "（" + pure.asn + "）");
  }
  lines.push("");
  lines.push("<b>YouTube：</b>" + ytText);
  lines.push("<b>Google：</b>" + googleText);

  const content =
    '<p style="text-align: center; font-family: -apple-system; font-size: large">' +
    "------------------------------</br>" +
    lines.join("</br>") +
    "</br>------------------------------</br>" +
    '<font color=#CD5C5C><b>节点</b> ➟ ' + policy + "</font></p>";

  $done({ title: "🔷 纯净度双查 + YouTube", htmlMessage: content });
})();
