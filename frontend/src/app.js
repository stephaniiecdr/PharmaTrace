import { BrowserProvider, Contract, isAddress } from "ethers";
import {
  ACTIVITY_LABELS,
  EXPECTED_CHAIN_ID,
  getRoleLabel,
  getRoleName,
  getZeroHash,
  makeReadContract,
  ROLE_LABELS,
  STATUS_LABELS,
  translateContractError,
  connectWallet,
} from "./lib/chain.js";
import { hashFile } from "./lib/documents.js";

const deployments = import.meta.glob("./contract/PharmaTrace.json", {
  eager: true,
  import: "default",
});
const deployment = Object.values(deployments)[0] ?? null;

const state = {
  page: "overview",
  readProvider: null,
  readContract: null,
  walletProvider: null,
  writeContract: null,
  account: null,
  actorRole: null,
  chainId: null,
  batches: [],
  selectedBatch: null,
  history: [],
  anomalies: [],
  notice: null,
  loading: false,
  actionKind: null,
};

const ACTIONS_BY_ROLE = {
  MANUFACTURER_ROLE: ["issue", "ship"],
  DISTRIBUTOR_ROLE: ["ship", "receive"],
  WAREHOUSE_ROLE: ["receive", "handover"],
  PHARMACY_ROLE: ["receive", "anomaly"],
};

const ACTION_LABELS = {
  issue: "Terbitkan batch",
  ship: "Kirim batch",
  receive: "Konfirmasi penerimaan",
  handover: "Serah terima ke faskes",
  anomaly: "Laporkan anomali",
};

export function startApp(root) {
  if (!root) return;
  root.addEventListener("click", handleClick);
  root.addEventListener("change", handleChange);
  root.addEventListener("submit", handleSubmit);

  if (window.ethereum) {
    window.ethereum.on?.("accountsChanged", handleWalletChange);
    window.ethereum.on?.("chainChanged", handleWalletChange);
  }

  initialize();
}

async function initialize() {
  if (!deployment) {
    render();
    return;
  }
  if (!deployment.address || !deployment.abi) {
    state.notice = {
      type: "error",
      text: "File deployment PharmaTrace.json tidak valid. Deploy ulang kontrak lokal.",
    };
    render();
    return;
  }

  try {
    const { provider, contract } = makeReadContract(deployment);
    state.readProvider = provider;
    state.readContract = contract;
    const network = await provider.getNetwork();
    if (network.chainId !== EXPECTED_CHAIN_ID) {
      throw new Error(`RPC terhubung ke chainId ${network.chainId}, bukan 2026.`);
    }
    await refreshData();
  } catch (error) {
    state.notice = {
      type: "error",
      text: `Tidak dapat membaca jaringan Besu lokal (${error.message}). Pastikan jaringan berjalan, lalu tekan Muat ulang.`,
    };
    render();
  }
}

function handleClick(event) {
  const button = event.target.closest("button, a[data-page]");
  if (!button) return;

  if (button.dataset.page) {
    state.page = button.dataset.page;
    state.notice = null;
    render();
  } else if (button.dataset.action === "connect") {
    connect();
  } else if (button.dataset.action === "refresh") {
    refreshData();
  } else if (button.dataset.batch) {
    openBatch(button.dataset.batch);
  } else if (button.dataset.action === "back-to-batches") {
    state.page = "batches";
    render();
  } else if (button.dataset.action === "dismiss") {
    state.notice = null;
    render();
  }
}

function handleChange(event) {
  if (event.target.id === "activity-kind") {
    state.actionKind = event.target.value;
    render();
  }
}

function handleSubmit(event) {
  if (event.target.id === "activity-form") {
    event.preventDefault();
    submitActivity(event.target);
  } else if (event.target.id === "verify-form") {
    event.preventDefault();
    verifyDocument(event.target);
  }
}

async function connect() {
  if (!deployment) return;
  state.notice = { type: "info", text: "Menghubungkan MetaMask..." };
  render();
  try {
    const wallet = await connectWallet(deployment);
    state.walletProvider = wallet.provider;
    state.writeContract = wallet.contract;
    state.account = wallet.account;
    state.chainId = wallet.chainId;
    await loadActorRole();
    await refreshData();
    state.notice = {
      type: "success",
      text: `Wallet terhubung sebagai ${getRoleLabel(state.actorRole)}.`,
    };
    render();
  } catch (error) {
    state.notice = { type: "error", text: translateContractError(error) };
    render();
  }
}

async function handleWalletChange() {
  if (!window.ethereum) return;
  try {
    const provider = new BrowserProvider(window.ethereum);
    const accounts = await provider.send("eth_accounts", []);
    const network = await provider.getNetwork();
    state.account = accounts[0] ?? null;
    state.chainId = network.chainId;
    state.writeContract = null;
    state.actorRole = null;

    if (
      state.account &&
      network.chainId === EXPECTED_CHAIN_ID &&
      deployment
    ) {
      const signer = await provider.getSigner();
      state.walletProvider = provider;
      state.writeContract = new Contract(
        deployment.address,
        deployment.abi,
        signer,
      );
      await loadActorRole();
    }
    await refreshData();
  } catch (error) {
    state.notice = { type: "error", text: translateContractError(error) };
    render();
  }
}

async function loadActorRole() {
  if (!state.account || !state.readContract) {
    state.actorRole = null;
    return;
  }
  state.actorRole = await state.readContract.getActorRole(state.account);
}

async function refreshData() {
  if (!state.readContract) {
    render();
    return;
  }
  state.loading = true;
  render();
  try {
    const ids = await state.readContract.getAllBatchIds();
    state.batches = await Promise.all(
      ids.map(async (batchId) => ({
        ...(await state.readContract.getBatch(batchId)).toObject(),
        batchId,
      })),
    );
    if (state.selectedBatch) await loadBatchDetail(state.selectedBatch);
    state.loading = false;
    state.notice = null;
    render();
  } catch (error) {
    state.loading = false;
    state.notice = {
      type: "error",
      text: translateContractError(error, state.readContract),
    };
    render();
  }
}

async function openBatch(batchId) {
  state.selectedBatch = batchId;
  state.currentDetail = null;
  state.page = "detail";
  render();
  await loadBatchDetail(batchId);
}

async function loadBatchDetail(batchId) {
  try {
    const [batch, history, anomalies] = await Promise.all([
      state.readContract.getBatch(batchId),
      state.readContract.getBatchHistory(batchId),
      state.readContract.getAnomalies(batchId),
    ]);
    state.selectedBatch = batchId;
    state.currentDetail = batch;
    state.history = Array.from(history);
    state.anomalies = Array.from(anomalies);
    render();
  } catch (error) {
    state.notice = {
      type: "error",
      text: translateContractError(error, state.readContract),
    };
    render();
  }
}

async function submitActivity(form) {
  if (!state.writeContract || !state.account) {
    setNotice("error", "Hubungkan MetaMask di jaringan PharmaTrace untuk menulis transaksi.");
    return;
  }

  const data = new FormData(form);
  const kind = document.querySelector("#activity-kind")?.value ?? state.actionKind;
  const file = form.querySelector('[name="document"]')?.files?.[0] ?? null;
  try {
    const fileOptional = kind === "receive" || kind === "anomaly";
    if (!file && !fileOptional) {
      throw new Error("Pilih file dokumen sebelum melanjutkan.");
    }
    const documentHash = file ? await hashFile(file) : getZeroHash();
    const batchId = String(data.get("batchId") ?? "").trim();
    let transaction;

    switch (kind) {
      case "issue": {
        const productName = String(data.get("productName") ?? "").trim();
        const quantity = parsePositiveInteger(data.get("quantity"), "Jumlah");
        const expiryDate = Math.floor(
          new Date(String(data.get("expiryDate"))).getTime() / 1000,
        );
        if (!batchId || batchId.length > 64) {
          throw new Error("ID batch harus berisi 1–64 karakter.");
        }
        if (!productName || productName.length > 100) {
          throw new Error("Nama produk harus berisi 1–100 karakter.");
        }
        if (!Number.isFinite(expiryDate) || expiryDate <= Date.now() / 1000) {
          throw new Error("Tanggal kedaluwarsa harus berada di masa depan.");
        }
        setNotice("info", "Menunggu tanda tangan MetaMask...");
        transaction = await state.writeContract.issueBatch(
          batchId,
          productName,
          quantity,
          expiryDate,
          documentHash,
        );
        break;
      }
      case "ship":
      case "handover": {
        const recipient = String(data.get("recipient") ?? "").trim();
        assertAddress(recipient);
        setNotice("info", "Menunggu tanda tangan MetaMask...");
        if (kind === "ship") {
          transaction = await state.writeContract.shipBatch(
            batchId,
            recipient,
            documentHash,
          );
        } else {
          transaction = await state.writeContract.handoverBatch(
            batchId,
            recipient,
            documentHash,
          );
        }
        break;
      }
      case "receive": {
        const quantity = parsePositiveInteger(
          data.get("receivedQuantity"),
          "Jumlah diterima",
        );
        const batch = state.batches.find((item) => item.batchId === batchId);
        if (batch && quantity > BigInt(batch.pendingQuantity)) {
          throw new Error(
            `Jumlah diterima tidak boleh melebihi ${formatNumber(batch.pendingQuantity)} unit yang dikirim.`,
          );
        }
        setNotice("info", "Menunggu tanda tangan MetaMask...");
        transaction = await state.writeContract.receiveBatch(
          batchId,
          quantity,
          documentHash,
        );
        break;
      }
      case "anomaly": {
        const description = String(data.get("description") ?? "").trim();
        if (!description || description.length > 280) {
          throw new Error("Deskripsi anomali harus berisi 1–280 karakter.");
        }
        setNotice("info", "Menunggu tanda tangan MetaMask...");
        transaction = await state.writeContract.reportAnomaly(
          batchId,
          description,
          documentHash,
        );
        break;
      }
      default:
        throw new Error("Jenis aktivitas tidak dikenal.");
    }

    setNotice("info", `Transaksi terkirim (${transaction.hash}); menunggu blok final...`);
    const receipt = await transaction.wait();
    setNotice(
      "success",
      `Transaksi final pada blok ${receipt.blockNumber}. Tx: ${transaction.hash}`,
    );
    form.reset();
    await refreshData();
    if (batchId && state.readContract) await openBatch(batchId);
  } catch (error) {
    setNotice(
      "error",
      error instanceof Error && !error.code
        ? error.message
        : translateContractError(error, state.writeContract),
    );
  }
}

async function verifyDocument(form) {
  if (!state.readContract) {
    setNotice(
      "error",
      "File deployment belum tersedia atau jaringan Besu belum dapat dibaca.",
    );
    return;
  }
  const data = new FormData(form);
  const batchId = String(data.get("batchId") ?? "");
  const file = form.querySelector('[name="verifyFile"]')?.files?.[0];
  if (!batchId || !file) {
    setNotice("error", "Pilih batch dan file yang ingin diverifikasi.");
    return;
  }

  try {
    const hash = await hashFile(file);
    const [matched, history] = await Promise.all([
      state.readContract.isDocumentRecorded(batchId, hash),
      state.readContract.getBatchHistory(batchId),
    ]);
    const activities = Array.from(history).filter(
      (activity) => activity.documentHash.toLowerCase() === hash.toLowerCase(),
    );
    state.verification = { batchId, fileName: file.name, hash, matched, activities };
    state.notice = {
      type: matched ? "success" : "error",
      text: matched
        ? "Hash cocok. File ini tercatat pada riwayat batch."
        : "Hash tidak cocok dengan dokumen yang tercatat untuk batch ini.",
    };
    render();
  } catch (error) {
    setNotice("error", translateContractError(error, state.readContract));
  }
}

function setNotice(type, text) {
  state.notice = { type, text };
  render();
}

function render() {
  const root = document.querySelector("#app");
  if (!root) return;
  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand" href="#" data-page="overview" aria-label="PharmaTrace beranda">
          <span class="brand-mark">P</span>
          <span><strong>PharmaTrace</strong><small>TRACEABILITY NETWORK</small></span>
        </a>
        <nav class="main-nav" aria-label="Navigasi utama">
          ${navButton("overview", "Ringkasan")}
          ${navButton("batches", "Batch")}
          ${navButton("actions", "Aktivitas")}
          ${navButton("verify", "Verifikasi dokumen")}
        </nav>
        <div class="wallet-area">
          ${!deployment ? "" :
            state.account && state.chainId === EXPECTED_CHAIN_ID
              ? `<span class="wallet-pill"><i></i>${shortAddress(state.account)}<small>${escapeHtml(getRoleLabel(state.actorRole))}</small></span>`
              : state.account
                ? `<button class="button button-dark" data-action="connect">Ganti ke jaringan PharmaTrace</button>`
              : `<button class="button button-dark" data-action="connect">Hubungkan MetaMask</button>`
          }
        </div>
      </header>
      <main>
        ${state.notice ? noticeMarkup(state.notice) : ""}
        ${!deployment ? missingDeploymentMarkup() : pageMarkup()}
      </main>
      <footer>
        <span>PharmaTrace · Besu QBFT · Chain ID 2026</span>
        <span>Hash dokumen dihitung lokal; file tidak diunggah.</span>
      </footer>
    </div>`;
}

function pageMarkup() {
  switch (state.page) {
    case "batches":
      return batchesPage();
    case "detail":
      return detailPage();
    case "actions":
      return actionsPage();
    case "verify":
      return verifyPage();
    default:
      return overviewPage();
  }
}

function overviewPage() {
  return `
    <section class="hero">
      <div>
        <p class="eyebrow">RANTAI PASOK OBAT · LOKAL</p>
        <h1>Setiap batch,<br /><em>terlacak dan terverifikasi.</em></h1>
        <p class="hero-copy">Pantau perjalanan batch obat dari produsen hingga fasilitas kesehatan melalui catatan konsorsium yang dapat diverifikasi.</p>
        <button class="button button-dark" data-page="batches">Jelajahi batch <span aria-hidden="true">→</span></button>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="orbit orbit-one"></div><div class="orbit orbit-two"></div>
        <div class="capsule"><span></span></div>
        <span class="orbit-node node-one"></span><span class="orbit-node node-two"></span><span class="orbit-node node-three"></span>
        <span class="art-label label-one">ISSUED</span><span class="art-label label-two">VERIFIED</span>
      </div>
    </section>
    <section class="section-heading">
      <div><p class="eyebrow">AKSES CEPAT</p><h2>Jelajahi PharmaTrace</h2></div>
      <button class="button button-light" data-action="refresh">Muat ulang data</button>
    </section>
    <section class="quick-grid">
      ${quickCard("01", "Lihat batch", "Status, pemegang, jumlah, dan riwayat distribusi.", "batches")}
      ${quickCard("02", "Catat aktivitas", "Kirim, terima, atau laporkan anomali sesuai role.", "actions")}
      ${quickCard("03", "Verifikasi dokumen", "Cocokkan file lokal dengan hash di blockchain.", "verify")}
    </section>
    <p class="disclaimer">PharmaTrace tidak membuktikan keaslian fisik obat, tidak memeriksa mutu atau suhu, dan tidak menggantikan BPOM.</p>`;
}

function batchesPage() {
  return `
    <section class="page-heading">
      <div><p class="eyebrow">PENELUSURAN</p><h1>Daftar batch</h1><p>Semua batch yang tercatat pada kontrak PharmaTrace.</p></div>
      <button class="button button-light" data-action="refresh">Muat ulang</button>
    </section>
    ${
      state.loading
        ? `<div class="empty-state">Memuat batch dari jaringan lokal…</div>`
        : state.batches.length
          ? `<div class="table-wrap"><table><thead><tr><th>ID / Produk</th><th>Status</th><th>Jumlah</th><th>Pemegang saat ini</th><th>Penerima tertunda</th><th></th></tr></thead><tbody>${state.batches.map(batchRow).join("")}</tbody></table></div>`
          : `<div class="empty-state"><span class="empty-icon">◇</span><h2>Belum ada batch</h2><p>Batch yang diterbitkan akan muncul di sini.</p></div>`
    }`;
}

function batchRow(batch) {
  const status = Number(batch.status);
  return `<tr>
    <td><strong>${escapeHtml(batch.batchId)}</strong><small>${escapeHtml(batch.productName)}</small></td>
    <td><span class="status-tag status-${status}">${escapeHtml(STATUS_LABELS[status] ?? "Tidak diketahui")}</span></td>
    <td><strong>${formatNumber(batch.currentQuantity)}</strong><small>dari ${formatNumber(batch.quantity)} unit</small></td>
    <td>${addressCell(batch.currentHolder)}</td>
    <td>${isZeroAddress(batch.pendingRecipient) ? "—" : addressCell(batch.pendingRecipient)}</td>
    <td><button class="text-button" data-batch="${escapeAttribute(batch.batchId)}">Detail →</button></td>
  </tr>`;
}

function detailPage() {
  const batch = state.currentDetail;
  if (!batch) {
    return `<section class="empty-state"><p>Memuat detail batch…</p><button class="button button-light" data-action="back-to-batches">Kembali</button></section>`;
  }
  const status = Number(batch.status);
  return `
    <section class="page-heading detail-heading">
      <div><button class="back-link" data-action="back-to-batches">← Kembali ke batch</button><p class="eyebrow">DETAIL BATCH</p><h1>${escapeHtml(batch.batchId)}</h1><p>${escapeHtml(batch.productName)}</p></div>
      <span class="status-tag status-${status}">${escapeHtml(STATUS_LABELS[status] ?? "Tidak diketahui")}</span>
    </section>
    <section class="detail-grid">
      ${detailCard("Jumlah diterbitkan", `${formatNumber(batch.quantity)} unit`)}
      ${detailCard("Jumlah saat ini", `${formatNumber(batch.currentQuantity)} unit`)}
      ${detailCard("Menunggu diterima", `${formatNumber(batch.pendingQuantity)} unit`)}
      ${detailCard("Kedaluwarsa", formatDate(batch.expiryDate))}
      ${detailCard("Pemegang saat ini", addressCell(batch.currentHolder))}
      ${detailCard("Penerima tertunda", isZeroAddress(batch.pendingRecipient) ? "—" : addressCell(batch.pendingRecipient))}
    </section>
    <section class="content-panel">
      <div class="section-heading"><div><p class="eyebrow">AUDIT TRAIL</p><h2>Riwayat distribusi</h2></div></div>
      ${state.history.length ? `<ol class="timeline">${state.history.map(historyItem).join("")}</ol>` : `<p class="muted">Belum ada aktivitas.</p>`}
    </section>
    <section class="content-panel">
      <div class="section-heading"><div><p class="eyebrow">PELAPORAN</p><h2>Anomali (${state.anomalies.length})</h2></div></div>
      ${state.anomalies.length ? `<div class="anomaly-list">${state.anomalies.map(anomalyItem).join("")}</div>` : `<p class="muted">Tidak ada anomali yang tercatat.</p>`}
    </section>`;
}

function actionsPage() {
  const roleName = getRoleName(state.actorRole);
  const allowed = ACTIONS_BY_ROLE[roleName] ?? [];
  const kind = selectedAction(allowed);
  if (!state.account) {
    return `<section class="page-heading"><div><p class="eyebrow">TRANSAKSI</p><h1>Catat aktivitas</h1><p>Hubungkan MetaMask untuk menandatangani transaksi menggunakan akun Anda.</p></div></section><div class="empty-state"><button class="button button-dark" data-action="connect">Hubungkan MetaMask</button></div>`;
  }
  if (!allowed.length) {
    return `<section class="page-heading"><div><p class="eyebrow">TRANSAKSI</p><h1>Mode baca saja</h1><p>${escapeHtml(getRoleLabel(state.actorRole))} tidak memiliki izin untuk aktivitas distribusi.</p></div></section><div class="content-panel"><p>Anda tetap dapat melihat batch dan memverifikasi dokumen tanpa menulis transaksi.</p><button class="button button-light" data-page="batches">Lihat batch</button></div>`;
  }
  return `
    <section class="page-heading"><div><p class="eyebrow">TRANSAKSI ON-CHAIN</p><h1>Catat aktivitas</h1><p>Setiap perubahan perlu ditandatangani MetaMask dan divalidasi kontrak.</p></div></section>
    <section class="form-layout">
      <div class="content-panel form-panel">
        <label class="field-label" for="activity-kind">Pilih aktivitas</label>
        <select id="activity-kind" class="input">${allowed.map((action) => `<option value="${action}" ${kind === action ? "selected" : ""}>${ACTION_LABELS[action]}</option>`).join("")}</select>
        <form id="activity-form" class="activity-form">${activityFields(kind)}</form>
      </div>
      <aside class="side-note"><span class="note-icon">↗</span><h3>Transaksi aman</h3><p>Private key tidak diminta atau disimpan oleh aplikasi. MetaMask menandatangani transaksi langsung.</p><p>Validasi di tampilan membantu mencegah salah input, tetapi kontrak tetap menjadi sumber aturan dan izin.</p></aside>
    </section>`;
}

function activityFields(kind) {
  if (kind === "issue") {
    return `${textField("batchId", "ID batch", "Contoh: PT-2026-001", { maxLength: 64, required: true })}${textField("productName", "Nama produk", "Nama obat", { maxLength: 100, required: true })}${textField("quantity", "Jumlah unit", "100", { type: "number", min: 1, step: 1, required: true })}${textField("expiryDate", "Tanggal kedaluwarsa", "", { type: "date", required: true })}${fileField("document", "Dokumen penerbitan", true)}<button class="button button-dark full-width">Terbitkan batch</button>`;
  }
  if (kind === "ship" || kind === "handover") {
    const roles =
      kind === "handover"
        ? ["PHARMACY_ROLE"]
        : getRoleName(state.actorRole) === "MANUFACTURER_ROLE"
          ? ["DISTRIBUTOR_ROLE"]
          : ["WAREHOUSE_ROLE", "PHARMACY_ROLE"];
    return `${batchField(batchCandidates("send"))}${recipientField(roles)}${fileField("document", "Dokumen pengiriman / serah terima", true)}<button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
  }
  if (kind === "receive") {
    return `${batchField(batchCandidates("receive"))}${textField("receivedQuantity", "Jumlah diterima", "100", { type: "number", min: 1, step: 1, required: true })}${fileField("document", "Bukti penerimaan (opsional)", false)}<p class="field-help">Jika file tidak dipilih, hash bukti dikirim sebagai nilai kosong. Penerimaan dengan jumlah lebih kecil akan dicatat sebagai anomali otomatis.</p><button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
  }
  return `${batchField(batchCandidates("anomaly"))}${textField("description", "Deskripsi anomali", "Jelaskan temuan", { maxLength: 280, required: true })}${fileField("document", "Bukti anomali (opsional)", false)}<button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
}

function batchCandidates(action) {
  return state.batches.filter((batch) => {
    if (action === "send") {
      return (
        batch.currentHolder?.toLowerCase() === state.account?.toLowerCase() &&
        [1, 3].includes(Number(batch.status))
      );
    }
    if (action === "receive") {
      return (
        batch.pendingRecipient?.toLowerCase() === state.account?.toLowerCase() &&
        Number(batch.status) === 2
      );
    }
    return (
      Number(batch.status) !== 0 &&
      (batch.currentHolder?.toLowerCase() === state.account?.toLowerCase() ||
        batch.pendingRecipient?.toLowerCase() === state.account?.toLowerCase())
    );
  });
}

function batchField(batches) {
  return `<label class="field-label" for="batch-id">Batch</label><select class="input" id="batch-id" name="batchId" required><option value="">Pilih batch</option>${batches.map((batch) => `<option value="${escapeAttribute(batch.batchId)}">${escapeHtml(batch.batchId)} — ${escapeHtml(batch.productName)}</option>`).join("")}</select>${batches.length ? "" : `<small class="field-help">Tidak ada batch yang sesuai untuk akun ini.</small>`}`;
}

function recipientField(roleNames) {
  const candidates = Object.entries(deployment.roles ?? {})
    .filter(([name]) => roleNames.includes(name))
    .map(([name, address]) => `<option value="${escapeAttribute(address)}">${escapeHtml(ROLE_LABELS[name] ?? name)} · ${escapeHtml(address)}</option>`)
    .join("");
  return `<label class="field-label" for="recipient">Alamat penerima</label><input class="input" id="recipient" name="recipient" list="recipient-list" placeholder="0x…" autocomplete="off" required /><datalist id="recipient-list">${candidates}</datalist><small class="field-help">Pilih alamat yang tersedia atau masukkan alamat secara manual. Kontrak akan memeriksa role penerima.</small>`;
}

function verifyPage() {
  return `
    <section class="page-heading"><div><p class="eyebrow">AUDIT DOKUMEN</p><h1>Verifikasi dokumen</h1><p>File diproses di browser. Hanya hash SHA-256 yang dibandingkan dengan catatan blockchain.</p></div></section>
    <section class="form-layout">
      <form id="verify-form" class="content-panel form-panel">
        <label class="field-label" for="verify-batch">Pilih batch</label>
        <select class="input" id="verify-batch" name="batchId" required><option value="">Pilih batch</option>${state.batches.map((batch) => `<option value="${escapeAttribute(batch.batchId)}">${escapeHtml(batch.batchId)} — ${escapeHtml(batch.productName)}</option>`).join("")}</select>
        ${fileField("verifyFile", "File yang akan diperiksa", true)}
        <button class="button button-dark full-width">Hitung dan verifikasi SHA-256</button>
        ${state.verification ? verificationResult() : ""}
      </form>
      <aside class="side-note"><span class="note-icon">⌁</span><h3>Privasi dokumen</h3><p>File tidak diunggah ke server atau blockchain. Browser membaca isi file untuk menghitung SHA-256; hanya nilai hash yang digunakan untuk pencarian.</p></aside>
    </section>`;
}

function verificationResult() {
  const result = state.verification;
  return `<div class="verification-result ${result.matched ? "is-match" : "is-mismatch"}"><strong>${result.matched ? "Hash cocok" : "Tidak cocok"}</strong><p>${escapeHtml(result.fileName)}</p><code>${escapeHtml(result.hash)}</code>${result.activities.length ? `<ul>${result.activities.map((activity) => `<li>${escapeHtml(ACTIVITY_LABELS[Number(activity.activityType)] ?? "Aktivitas")} · ${formatDateTime(activity.timestamp)}</li>`).join("")}</ul>` : ""}</div>`;
}

function historyItem(activity, index) {
  const type = Number(activity.activityType);
  return `<li class="timeline-item"><span class="timeline-dot">${String(index + 1).padStart(2, "0")}</span><div class="timeline-content"><div class="timeline-title"><strong>${escapeHtml(ACTIVITY_LABELS[type] ?? "Aktivitas")}</strong><time>${formatDateTime(activity.timestamp)}</time></div><p>Aktor ${addressCell(activity.actor)}${isZeroAddress(activity.counterparty) ? "" : ` · lawan ${addressCell(activity.counterparty)}`}</p><small>${formatNumber(activity.quantity)} unit${isZeroHash(activity.documentHash) ? "" : ` · hash <code>${shortHash(activity.documentHash)}</code>`}</small></div></li>`;
}

function anomalyItem(anomaly) {
  return `<article class="anomaly-item"><div><span class="status-tag ${anomaly.automatic ? "status-auto" : "status-manual"}">${anomaly.automatic ? "Otomatis" : "Manual"}</span><time>${formatDateTime(anomaly.timestamp)}</time></div><p>${escapeHtml(anomaly.description)}</p><small>Pelapor ${addressCell(anomaly.reporter)}${isZeroHash(anomaly.evidenceHash) ? "" : ` · bukti <code>${shortHash(anomaly.evidenceHash)}</code>`}</small></article>`;
}

function missingDeploymentMarkup() {
  return `<section class="setup-block"><span class="setup-icon">!</span><p class="eyebrow">KONTRAK BELUM TERSEDIA</p><h1>Belum terhubung ke kontrak PharmaTrace</h1><p>File deployment <code>frontend/src/contract/PharmaTrace.json</code> tidak ditemukan. Jalankan <code>npm run deploy:besu</code> terlebih dahulu setelah jaringan Besu lokal siap.</p><div class="setup-steps"><span>01 · Jalankan <code>npm run network:setup</code> satu kali.</span><span>02 · Nyalakan jaringan dengan <code>npm run network:start</code>.</span><span>03 · Deploy kontrak dengan <code>npm run deploy:besu</code>.</span></div><p class="field-help">File deployment berisi alamat dan ABI khusus laptop ini, dan memang tidak disimpan di Git.</p></section>`;
}

function navButton(page, label) {
  return `<button class="nav-link ${state.page === page || (page === "batches" && state.page === "detail") ? "active" : ""}" data-page="${page}">${label}</button>`;
}

function noticeMarkup(notice) {
  return `<div class="notice notice-${notice.type}" role="status"><span>${escapeHtml(notice.text)}</span><button aria-label="Tutup notifikasi" data-action="dismiss">×</button></div>`;
}

function quickCard(number, title, caption, page) {
  return `<button class="quick-card" data-page="${page}"><span class="quick-number">${number}</span><strong>${title}</strong><small>${caption}</small><span class="quick-arrow">↗</span></button>`;
}

function detailCard(label, value) {
  return `<article class="detail-card"><span>${label}</span><strong>${value}</strong></article>`;
}

function textField(name, label, placeholder, options = {}) {
  const type = options.type ?? "text";
  const attrs = Object.entries(options)
    .filter(([key]) => key !== "type")
    .map(([key, value]) => `${key === "maxLength" ? "maxlength" : key}="${escapeAttribute(value)}"`)
    .join(" ");
  return `<label class="field-label" for="${name}">${label}</label><input class="input" id="${name}" name="${name}" type="${type}" placeholder="${escapeAttribute(placeholder)}" ${attrs} />`;
}

function fileField(name, label, required) {
  return `<label class="field-label" for="${name}">${label}${required ? " <span class=\"required-mark\">*</span>" : ""}</label><input class="input file-input" id="${name}" name="${name}" type="file" ${required ? "required" : ""} />`;
}

function selectedAction(allowed) {
  const requested =
    state.actionKind ?? new URLSearchParams(location.search).get("action");
  if (allowed.includes(requested)) return requested;
  state.actionKind = allowed[0];
  return allowed[0];
}

function parsePositiveInteger(value, label) {
  const raw = String(value ?? "").trim();
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`${label} harus berupa bilangan bulat lebih dari 0.`);
  return BigInt(raw);
}

function assertAddress(value) {
  if (!isAddress(value)) throw new Error("Masukkan alamat penerima Ethereum yang valid.");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function addressCell(address) {
  if (!address || isZeroAddress(address)) return "—";
  return `<span class="address">${escapeHtml(shortAddress(address))}<small>${escapeHtml(getRoleLabelFromDeployment(address))}</small></span>`;
}

function getRoleLabelFromDeployment(address) {
  const found = Object.entries(deployment.roles ?? {}).find(
    ([, knownAddress]) => knownAddress.toLowerCase() === address.toLowerCase(),
  );
  return found ? ROLE_LABELS[found[0]] ?? found[0] : "Alamat";
}

function isZeroAddress(address) {
  return !address || /^0x0{40}$/i.test(address);
}

function isZeroHash(hash) {
  return !hash || /^0x0{64}$/i.test(hash);
}

function formatNumber(value) {
  return BigInt(value ?? 0).toLocaleString("id-ID");
}

function formatDate(value) {
  return new Date(Number(value) * 1000).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(value) {
  return new Date(Number(value) * 1000).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shortHash(hash) {
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

