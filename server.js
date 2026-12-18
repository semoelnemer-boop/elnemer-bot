/* ============================================================
   ELNEMER — سيرفر البوت العام
   Node.js خالص، من غير أي مكتبات خارجية.
   المتغيرات المطلوبة: BOT_TOKEN , ADMIN_ID
   ============================================================ */

const https = require("https");
const http = require("http");
const fs = require("fs");

const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ADMIN_ID = String(process.env.ADMIN_ID || "");
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || "./data.json";

if (!BOT_TOKEN) {
  console.log("!! لازم تحط BOT_TOKEN");
  process.exit(1);
}

let db = { users: {}, devices: {} };
try { db = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch (e) {}
function save() { try { fs.writeFileSync(DATA_FILE, JSON.stringify(db)); } catch (e) {} }

/* ---------- تيليجرام ---------- */
function tg(method, payload) {
  return new Promise(function (resolve) {
    const body = payload ? JSON.stringify(payload) : "";
    const opts = {
      hostname: "api.telegram.org",
      path: "/bot" + BOT_TOKEN + "/" + method,
      method: payload ? "POST" : "GET",
      headers: payload
        ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
        : {}
    };
    const req = https.request(opts, function (res) {
      let d = "";
      res.on("data", function (c) { d += c; });
      res.on("end", function () {
        try { resolve(JSON.parse(d)); } catch (e) { resolve({ ok: false }); }
      });
    });
    req.on("error", function () { resolve({ ok: false }); });
    if (payload) req.write(body);
    req.end();
  });
}

function send(chatId, text, kb) {
  const p = { chat_id: chatId, text: text };
  if (kb) p.reply_markup = { inline_keyboard: kb };
  return tg("sendMessage", p);
}
function edit(chatId, msgId, text, kb) {
  const p = { chat_id: chatId, message_id: msgId, text: text };
  if (kb) p.reply_markup = { inline_keyboard: kb };
  return tg("editMessageText", p);
}
function ack(id) { return tg("answerCallbackQuery", { callback_query_id: id }); }

/* ---------- القوائم ---------- */
function mainMenu(chatId, isAdmin) {
  const kb = [
    [{ text: "🌾 جمع الموارد", callback_data: "task:collect" }],
    [{ text: "🔗 ربط الموبايل", callback_data: "pair" }],
    [{ text: "📊 حالة الموبايل", callback_data: "status" }]
  ];
  if (isAdmin) kb.push([{ text: "👥 المشتركين", callback_data: "admin" }]);
  return send(chatId, "اختار المهمة:", kb);
}

function adminMenu(chatId) {
  const rows = [];
  Object.keys(db.users).forEach(function (id) {
    if (id === ADMIN_ID) return;
    const u = db.users[id];
    const tag = u.status === "active" ? "✅" : u.status === "pending" ? "⏳" : "⛔";
    rows.push([{ text: tag + " " + (u.name || id), callback_data: "user:" + id }]);
  });
  rows.push([{ text: "🔄 تحديث", callback_data: "admin" }]);
  return send(chatId, "المشتركين (" + Object.keys(db.users).length + "):", rows);
}

function userCard(chatId, uid) {
  const u = db.users[uid];
  if (!u) return send(chatId, "مش موجود");
  const st = u.status === "active" ? "مفعّل" : u.status === "pending" ? "مستني" : "موقوف";
  return send(chatId, (u.name || uid) + "\nالحالة: " + st + "\nالرقم: " + uid, [
    [{ text: "✅ موافقة", callback_data: "ok:" + uid },
     { text: "⛔ إيقاف", callback_data: "no:" + uid }],
    [{ text: "🔙 رجوع", callback_data: "admin" }]
  ]);
}

/* ---------- منطق ---------- */
function newCode() {
  let c = "";
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function notifyAdmin(text, kb) {
  if (!ADMIN_ID) return;
  return send(ADMIN_ID, text, kb);
}

async function handleMessage(m) {
  const id = String(m.chat.id);
  const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || m.from.username || id;
  const text = (m.text || "").trim();

  if (!ADMIN_ID) {
    await send(id, "رقمك في تيليجرام: " + id + "\nحطه في ADMIN_ID في السيرفر.");
    return;
  }

  if (id === ADMIN_ID) {
    if (!db.users[id]) { db.users[id] = { id: id, name: name, status: "active", code: null }; save(); }
    if (text === "/admin") return adminMenu(id);
    return mainMenu(id, true);
  }

  let u = db.users[id];
  if (!u) {
    u = db.users[id] = { id: id, name: name, status: "pending", code: null };
    save();
    await send(id, "أهلاً " + name + " 👋\nطلبك وصل، مستني الموافقة.");
    await notifyAdmin("طلب اشتراك جديد:\n" + name + "\n" + id, [
      [{ text: "✅ موافقة", callback_data: "ok:" + id },
       { text: "⛔ رفض", callback_data: "no:" + id }]
    ]);
    return;
  }

  if (u.status === "pending") return send(id, "طلبك لسه مستني الموافقة.");
  if (u.status !== "active") return send(id, "اشتراكك موقوف.");

  if (text === "/start" || text === "/menu") return mainMenu(id);
  return mainMenu(id);
}

async function handleCallback(cq) {
  const id = String(cq.message.chat.id);
  const data = cq.data || "";
  const msgId = cq.message.message_id;
  await ack(cq.id);

  if (id === ADMIN_ID) {
    if (data === "admin") { await tg("deleteMessage", { chat_id: id, message_id: msgId }); return adminMenu(id); }
    if (data.indexOf("user:") === 0) return userCard(id, data.split(":")[1]);
    if (data.indexOf("ok:") === 0) {
      const uid = data.split(":")[1];
      if (db.users[uid]) { db.users[uid].status = "active"; save(); }
      await send(uid, "تم تفعيل اشتراكك ✅\nابعت /menu عشان تبدأ.");
      await edit(id, msgId, "تم تفعيل " + (db.users[uid] ? db.users[uid].name : uid), [[{ text: "🔙 رجوع", callback_data: "admin" }]]);
      return;
    }
    if (data.indexOf("no:") === 0) {
      const uid = data.split(":")[1];
      if (db.users[uid]) { db.users[uid].status = "blocked"; save(); }
      await send(uid, "تم إيقاف اشتراكك.");
      await edit(id, msgId, "تم إيقاف " + (db.users[uid] ? db.users[uid].name : uid), [[{ text: "🔙 رجوع", callback_data: "admin" }]]);
      return;
    }
    if (data === "pair" || data === "status" || data.indexOf("task:") === 0) {
      // الأدمن بيكمّل عادي تحت
    } else return;
  }

  const u = db.users[id];
  if (!u || u.status !== "active") return send(id, "مش مسموح.");

  if (data === "pair") {
    const code = newCode();
    u.code = code;
    db.devices[code] = { q: [], lastSeen: 0, userId: id };
    save();
    return send(id, "كود الربط بتاعك:\n\n" + code + "\n\nحطه في سكريبت الموصّل على موبايلك.");
  }

  if (data === "status") {
    const d = u.code ? db.devices[u.code] : null;
    if (!d) return send(id, "الموبايل مش مربوط. دوس ربط الموبايل.");
    const ago = Math.round((Date.now() - (d.lastSeen || 0)) / 1000);
    return send(id, ago < 30 ? "الموبايل متصل ✅" : "الموبايل مش متصل (آخر ظهور قبل " + ago + " ثانية)");
  }

  if (data.indexOf("task:") === 0) {
    const task = data.split(":")[1];
    const d = u.code ? db.devices[u.code] : null;
    if (!d) return send(id, "اربط موبايلك الأول من زرار ربط الموبايل.");
    d.q.push({ id: Date.now(), task: task });
    save();
    return send(id, "اتبعت للموبايل: " + task);
  }
}

/* ---------- لوب تيليجرام ---------- */
let offset = 0;
async function loop() {
  for (;;) {
    const r = await tg("getUpdates?timeout=30&offset=" + offset);
    if (r && r.ok && r.result && r.result.length) {
      for (const u of r.result) {
        offset = u.update_id + 1;
        try {
          if (u.message) await handleMessage(u.message);
          else if (u.callback_query) await handleCallback(u.callback_query);
        } catch (e) { console.log("ERR", e.message); }
      }
    } else {
      await new Promise(function (res) { setTimeout(res, 2000); });
    }
  }
}

/* ---------- سيرفر الموبايل ---------- */
const server = http.createServer(function (req, res) {
  const url = new URL(req.url, "http://x");
  const code = url.searchParams.get("code") || "";
  const d = db.devices[code];

  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (!d) { res.statusCode = 404; return res.end(JSON.stringify({ error: "كود غلط" })); }

  d.lastSeen = Date.now();
  save();

  if (url.pathname === "/poll") {
    const cmd = d.q.shift();
    save();
    return res.end(JSON.stringify(cmd ? { task: cmd.task } : {}));
  }

  if (url.pathname === "/result") {
    const text = url.searchParams.get("text") || "";
    if (text) send(d.userId, "من الموبايل: " + text);
    return res.end(JSON.stringify({ ok: true }));
  }

  res.end(JSON.stringify({ ok: true }));
});

server.listen(PORT, function () {
  console.log("السيرفر شغال على " + PORT);
  loop();
});
