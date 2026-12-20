import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStatusMap,
  filterStatusRows,
  normalizeSipStatus,
  transitionExtension,
} from "../netlify/functions/_monitor-core.mjs";

test("normaliza status SIP conforme o painel", () => {
  assert.equal(normalizeSipStatus("UNAVAILABLE"), "offline");
  assert.equal(normalizeSipStatus("RINGING"), "online");
  assert.equal(normalizeSipStatus("INUSE"), "online");
  assert.equal(normalizeSipStatus("NOT_INUSE"), "online");
  assert.equal(normalizeSipStatus("mystery"), "unknown");
});

test("filtra a conta e aceita accountCode vazio como o frontend atual", () => {
  const rows = [
    { accountCode: "maximaseg", exten: "101", status: "OK" },
    { accountCode: "", exten: "102", status: "BUSY" },
    { accountCode: "outra", exten: "103", status: "OK" },
  ];
  assert.deepEqual(filterStatusRows(rows, "MaximaSeg").map((row) => row.exten), ["101", "102"]);
});

test("aplica filtro opcional de ramais e trata ramal ausente como indisponível", () => {
  const map = buildStatusMap([{ exten: "101", status: "OK" }], ["101", "102"]);
  assert.deepEqual([...map.entries()], [["101", "OK"], ["102", "UNAVAILABLE"]]);
});

test("confirma queda após duas observações e alerta na recuperação", () => {
  const baseline = transitionExtension(null, "OK", 2);
  assert.equal(baseline.alert, null);
  const firstOffline = transitionExtension(baseline.state, "UNAVAILABLE", 2);
  assert.equal(firstOffline.alert, null);
  const confirmedOffline = transitionExtension(firstOffline.state, "UNAVAILABLE", 2);
  assert.equal(confirmedOffline.alert, "offline");
  const stillOffline = transitionExtension(confirmedOffline.state, "OFFLINE", 2);
  assert.equal(stillOffline.alert, null);
  const recovered = transitionExtension(stillOffline.state, "OK", 2);
  assert.equal(recovered.alert, "online");
});

test("falha de API sem status conhecido não derruba estado salvo", () => {
  const prior = { status: "online", consecutiveOffline: 0, alertedOffline: false };
  const result = transitionExtension(prior, "", 2);
  assert.equal(result.alert, null);
  assert.equal(result.state, prior);
});
