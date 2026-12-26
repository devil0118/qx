/***
 * IP 纯净度双查 + YouTube 轻量检测（Quantumult X event-interaction）
 *
 * 结合两者：
 *   1. IPPure      my.ippure.com/v1/info，走节点出口测 fraudScore
 *   2. Scamalytics scamalytics.com/ip/<出口IP>，解析 Fraud Score
 *   3. YouTube     轻量路线：Innertube guide 接口（约 3KB），
 *                  visitorData 里编码了 YouTube 按出口 IP 判定的国家，
 *                  不再拉约 1MB 的 Premium 页面，避免超时。
 * 三个请求依次执行，不并行抢带宽。综合风险以两者中较高者为准。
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
  let lastErr = null;
  for (let i = 0; i < 2; i++) {
    try {
      const region = await checkYouTubeLight();
      if (region === "US") return "支持 ➟ ⟦🇺🇸⟧ 🎉";
      if (region === "CN") return "送中 ➟ ⟦🇨🇳⟧ 🚫";
      return "地区为 " + region;
    } catch (e) {
      lastErr = e;
    }
  }
  return "检测超时 🚦";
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

  // 3) YouTube 轻量检测
  const ytText = await checkYouTube();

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

  const content =
    '<p style="text-align: center; font-family: -apple-system; font-size: large">' +
    "------------------------------</br>" +
    lines.join("</br>") +
    "</br>------------------------------</br>" +
    '<font color=#CD5C5C><b>节点</b> ➟ ' + policy + "</font></p>";

  $done({ title: "🔷 纯净度双查 + YouTube", htmlMessage: content });
})();
