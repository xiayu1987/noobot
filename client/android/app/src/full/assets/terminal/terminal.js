/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const term = new Terminal({
  fontSize: 14,
  scrollback: 2000,
  cursorBlink: true,
  allowProposedApi: false,
  theme: { background: "#10151e", foreground: "#ebeff5", cursor: "#72ddcc" },
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
const screenNode = document.getElementById("screen");
term.open(screenNode);
let modifier = "";
term.onData((data) => {
  if (modifier && data.length === 1) {
    if (modifier === "Ctrl") data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
    else data = "\x1b" + data;
    modifier = "";
  }
  Pty.send(data);
});
function receive(base64) {
  term.write(
    Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    () => Pty.ack(),
  );
}
function copyText() {
  const buffer = term.buffer.active;
  return (
    term.getSelection() ||
    Array.from({ length: term.rows }, (_, i) =>
      buffer.getLine(buffer.viewportY + i)?.translateToString(true),
    ).join("\n")
  );
}
function key(value) {
  if (value === "Ctrl" || value === "Alt") modifier = modifier === value ? "" : value;
  else if (value === "Clear") term.clear();
  else if (value === "+" || value === "-") {
    term.options.fontSize = Math.min(
      26,
      Math.max(9, term.options.fontSize + (value === "+" ? 1 : -1)),
    );
    measure();
  } else term.input(value, true);
  term.focus();
}
function measure() {
  if (screenNode.clientWidth < 30 || screenNode.clientHeight < 30) return;
  fit.fit();
  Pty.resize(term.cols, term.rows);
}
new ResizeObserver(measure).observe(screenNode);
term.focus();
