const OFFLINE_PATTERN = /(UNAVAILABLE|OFFLINE|UNREGISTERED|UNREACHABLE|INVALID|LAGGED|DOWN)/;
const RINGING_PATTERN = /(^|[^A-Z])RING(ING)?($|[^A-Z])/;
const ONLINE_PATTERN = /(NOT[ _]?IN[ _]?USE|IDLE|ONLINE|AVAILABLE|REACHABLE|REGISTERED|OK|FREE)/;
const BUSY_PATTERN = /(IN_USE|INUSE|IN USE|BUSY|ONHOLD|ON_HOLD|INCALL|TALK|UP)/;

export function normalizeSipStatus(raw) {
  const value = String(raw ?? "").trim().toUpperCase();
  if (!value) return "unknown";
  if (OFFLINE_PATTERN.test(value)) return "offline";
  if (RINGING_PATTERN.test(value)) return "online";
  if (ONLINE_PATTERN.test(value) || BUSY_PATTERN.test(value)) return "online";
  return "unknown";
}

export function filterStatusRows(rows, accountCode) {
  if (!Array.isArray(rows)) throw new Error("A API de status retornou um formato inesperado.");
  const account = String(accountCode).trim().toLowerCase();
  return rows.filter((row) => {
    const rowAccount = String(row?.accountCode ?? "").trim().toLowerCase();
    return row && (rowAccount === account || rowAccount === "");
  });
}

export function buildStatusMap(rows, requestedExtensions = []) {
  const map = new Map();
  for (const row of rows) {
    const extension = String(row?.exten ?? "").trim();
    if (!extension) continue;
    map.set(extension, row?.status ?? "");
    const numeric = String(Number.parseInt(extension, 10));
    if (numeric !== "NaN") map.set(numeric, row?.status ?? "");
  }

  const wanted = [...new Set(requestedExtensions.map((value) => String(value).trim()).filter(Boolean))];
  if (!wanted.length) return map;
  return new Map(wanted.map((extension) => {
    const numeric = String(Number.parseInt(extension, 10));
    const key = map.has(extension) ? extension : map.has(numeric) ? numeric : null;
    return [extension, key ? map.get(key) : "UNAVAILABLE"];
  }));
}

/**
 * Computes one durable extension state. A first poll establishes a baseline and
 * intentionally does not emit an alert. Offline transitions require a configurable
 * number of consecutive polls; unknown API values never force a transition.
 */
export function transitionExtension(previous, rawStatus, offlineConfirmations = 2) {
  const status = normalizeSipStatus(rawStatus);
  const prev = previous ?? null;
  if (status === "unknown") {
    return { state: prev ?? { status: "unknown", consecutiveOffline: 0 }, alert: null };
  }

  const offlineLimit = Math.max(1, Number(offlineConfirmations) || 2);
  if (!prev) {
    return {
      state: { status, consecutiveOffline: status === "offline" ? 1 : 0, alertedOffline: false, rawStatus: String(rawStatus ?? "") },
      alert: null,
    };
  }

  if (status === "offline") {
    const consecutiveOffline = (prev.consecutiveOffline ?? 0) + 1;
    const shouldAlert = !prev.alertedOffline && consecutiveOffline >= offlineLimit;
    return {
      state: { ...prev, status: "offline", consecutiveOffline, alertedOffline: prev.alertedOffline || shouldAlert, rawStatus: String(rawStatus ?? "") },
      alert: shouldAlert ? "offline" : null,
    };
  }

  const recovered = prev.status === "offline" && prev.alertedOffline === true;
  return {
    state: { ...prev, status: "online", consecutiveOffline: 0, alertedOffline: false, rawStatus: String(rawStatus ?? "") },
    alert: recovered ? "online" : null,
  };
}
