import { getStore } from "@netlify/blobs";
import {
  buildStatusMap,
  filterStatusRows,
  normalizeSipStatus,
  transitionExtension,
} from "./_monitor-core.mjs";

const STATUS_API = "https://api.pxtalk.com.br/laquesis-api/extension-status/";
const STORE_NAME = "sentry-noc-monitor";
const STATE_KEY = "monitor-state-v1.json";

const csv = (value) => String(value ?? "").split(/[;,\n]+/).map((part) => part.trim()).filter(Boolean);

function formatTime(date = new Date()) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: process.env.SENTRY_TIME_ZONE || "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(date);
}

function makeTelegramMessages(events, accountCode) {
  const prefix = `SENTRY NOC — ${accountCode}`;
  const lines = events.map((event) => {
    const action = event.type === "offline" ? "ficou OFFLINE" : "voltou ONLINE";
    return `• Ramal ${event.extension} ${action} (${event.rawStatus || "sem status"}) · ${formatTime(new Date(event.at))}`;
  });
  const messages = [];
  let current = prefix;
  for (const line of lines) {
    if ((current + "\n" + line).length > 3600) {
      messages.push(current);
      current = prefix + "\n" + line;
    } else {
      current += "\n" + line;
    }
  }
  if (current !== prefix) messages.push(current);
  return messages;
}

async function sendTelegram(messages, botToken, chatIds) {
  for (const chatId of chatIds) {
    for (const text of messages) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok) {
          throw new Error(`Telegram (${chatId}): ${data?.description || `HTTP ${response.status}`}`);
        }
      } catch (error) {
        if (error.name === "AbortError") throw new Error(`Timeout enviando alerta ao Telegram (${chatId}).`);
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
  }
}

export default async function handler() {
  const accountCode = String(process.env.SENTRY_ACCOUNT_CODE || "").trim();
  if (!accountCode) throw new Error("Configure SENTRY_ACCOUNT_CODE nas variáveis de ambiente do Netlify.");

  const apiTimeoutMs = Math.min(20000, Math.max(3000, Number(process.env.SENTRY_API_TIMEOUT_MS) || 12000));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), apiTimeoutMs);
  let rows;
  try {
    const response = await fetch(STATUS_API + encodeURIComponent(accountCode), { signal: controller.signal });
    if (!response.ok) throw new Error(`API SIP respondeu HTTP ${response.status}.`);
    rows = await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error(`Timeout consultando a API SIP após ${apiTimeoutMs} ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  const accountRows = filterStatusRows(rows, accountCode);
  if (!accountRows.length) {
    throw new Error("A API não retornou ramais para a conta configurada; estado anterior preservado para evitar falsos alertas.");
  }

  const requestedExtensions = csv(process.env.SENTRY_EXTENSIONS);
  const statusMap = buildStatusMap(accountRows, requestedExtensions);
  if (!statusMap.size) throw new Error("Nenhum ramal encontrado na resposta da API.");

  const store = getStore(STORE_NAME);
  const saved = await store.get(STATE_KEY, { type: "json" });
  const prior = saved && typeof saved === "object" ? saved : {};
  const priorExtensions = prior.extensions && typeof prior.extensions === "object" ? prior.extensions : {};
  const offlineConfirmations = Math.max(1, Number(process.env.SENTRY_OFFLINE_CONFIRMATIONS) || 2);
  const botToken = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatIds = csv(process.env.TELEGRAM_CHAT_IDS);
  const telegramReady = Boolean(botToken && chatIds.length);
  const nextExtensions = { ...priorExtensions };
  const newAlerts = [];
  const checkedAt = new Date().toISOString();

  for (const [extension, rawStatus] of statusMap) {
    const previous = priorExtensions[extension] ?? null;
    const result = transitionExtension(previous, rawStatus, offlineConfirmations);
    nextExtensions[extension] = result.state;
    if (result.alert && telegramReady) {
      newAlerts.push({ type: result.alert, extension, rawStatus: String(rawStatus ?? ""), at: checkedAt });
    }
  }

  // Persist the current state and an outbox before contacting Telegram. If delivery
  // fails, pending alerts remain in Blobs and are retried on the next scheduled run.
  let pendingAlerts = Array.isArray(prior.pendingAlerts) ? prior.pendingAlerts : [];
  if (telegramReady) pendingAlerts = [...pendingAlerts, ...newAlerts];
  else if (newAlerts.length === 0) pendingAlerts = [];

  const nextState = {
    version: 1,
    accountCode,
    checkedAt,
    extensionCount: statusMap.size,
    extensions: nextExtensions,
    pendingAlerts,
    lastError: null,
  };
  await store.setJSON(STATE_KEY, nextState);

  if (!telegramReady && newAlerts.length) {
    console.warn("Transições detectadas sem envio: configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_IDS.");
  } else if (telegramReady && pendingAlerts.length) {
    const messages = makeTelegramMessages(pendingAlerts, accountCode);
    await sendTelegram(messages, botToken, chatIds);
    nextState.pendingAlerts = [];
    nextState.lastAlertSentAt = new Date().toISOString();
    await store.setJSON(STATE_KEY, nextState);
  }

  const online = [...statusMap.values()].filter((raw) => normalizeSipStatus(raw) === "online").length;
  const offline = [...statusMap.values()].filter((raw) => normalizeSipStatus(raw) === "offline").length;
  console.log(JSON.stringify({
    event: "sentry-monitor-completed",
    accountCode,
    checkedAt,
    extensions: statusMap.size,
    online,
    offline,
    newAlerts: newAlerts.length,
    pendingAlerts: nextState.pendingAlerts.length,
  }));
}
