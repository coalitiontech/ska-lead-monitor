/* Password gate for the hosted demo.
 *
 * GitHub Pages is static hosting, so this check runs in the browser. It keeps casual visitors out,
 * but it is not real access control: the code is public. Only a salted SHA-256 hash of the password
 * is stored here, never the password itself.
 *
 * To change the password, compute the new hash and replace PASSWORD_HASH:
 *   python3 -c "import hashlib;print(hashlib.sha256(b'ska-lead-monitor:NEW_PASSWORD').hexdigest())"
 */
window.SKA = window.SKA || {};
(function () {
  const SALT = "ska-lead-monitor:";
  const PASSWORD_HASH = "e98921c55ee7ef0f405ad2508723c36900b99dc763c9c78d34224adcaca8643f";
  const SESSION_KEY = "ska.unlocked";

  // Compact SHA-256 (pure JS, so it also works when the page is opened from file://).
  function sha256(str) {
    const K = [], H = [];
    let n = 2, found = 0;
    const frac = (x) => ((x - Math.floor(x)) * 0x100000000) | 0;
    while (found < 64) {
      let prime = true;
      for (let f = 2; f * f <= n; f++) if (n % f === 0) { prime = false; break; }
      if (prime) { if (found < 8) H[found] = frac(Math.pow(n, 1 / 2)); K[found++] = frac(Math.pow(n, 1 / 3)); }
      n++;
    }
    const bytes = Array.from(new TextEncoder().encode(str));
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 0xff);
    const rotr = (x, r) => (x >>> r) | (x << (32 - r));
    const w = new Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = (bytes[off + 4 * i] << 24) | (bytes[off + 4 * i + 1] << 16) | (bytes[off + 4 * i + 2] << 8) | bytes[off + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
  }

  function unlocked() {
    try { return sessionStorage.getItem(SESSION_KEY) === PASSWORD_HASH; } catch { return false; }
  }

  /* Show the gate until the right password is entered, then call onUnlock (once). */
  function require(onUnlock) {
    const gate = document.getElementById("gate");
    if (unlocked()) { gate.remove(); document.body.classList.remove("locked"); onUnlock(); return; }
    document.body.classList.add("locked");
    const form = document.getElementById("gateForm"), input = document.getElementById("gatePass"), err = document.getElementById("gateErr");
    input.focus();
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (sha256(SALT + input.value) === PASSWORD_HASH) {
        try { sessionStorage.setItem(SESSION_KEY, PASSWORD_HASH); } catch { /* private mode: unlock for this page view only */ }
        gate.remove();
        document.body.classList.remove("locked");
        onUnlock();
      } else {
        err.textContent = "Incorrect password.";
        input.value = "";
        input.focus();
      }
    });
  }

  function lock() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
    location.reload();
  }

  SKA.gate = { require, lock, sha256 };
})();
