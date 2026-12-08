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
import { emptyBoxArt, logoMark, resultIcon, supplyChainArt } from "./lib/visuals.js";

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
  tx: null,
  lastPage: null,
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

const ACTION_DESCRIPTIONS = {
  issue: "Daftarkan batch baru beserta dokumen penerbitannya.",
  ship: "Kirim batch yang Anda pegang ke penerima berikutnya.",
  receive: "Konfirmasi batch yang sedang dikirim ke akun Anda.",
  handover: "Serahkan batch dari gudang ke apotek atau rumah sakit.",
  anomaly: "Catat masalah yang ditemukan pada batch.",
};

// Panduan singkat per aktivitas (sesuai aturan di contracts/PharmaTrace.sol).
const ACTION_GUIDES = {
  issue: [
    "Batch tercatat dengan status Diterbitkan, dan akun Anda menjadi pemegangnya.",
    "Dokumen tidak diunggah. Hanya hash SHA-256 dokumen yang disimpan di blockchain.",
    "Langkah berikutnya: kirim batch ke distributor.",
  ],
  ship: [
    "Status batch menjadi Dalam pengiriman.",
    "Batch baru berpindah tangan setelah penerima mengonfirmasi penerimaan.",
    "Produsen hanya bisa mengirim ke distributor. Distributor bisa mengirim ke gudang atau apotek/RS.",
  ],
  receive: [
    "Hanya penerima yang ditunjuk pengirim yang bisa mengonfirmasi.",
    "Status menjadi Diterima, atau Sampai di faskes bila penerimanya apotek/RS.",
    "Bila jumlah yang diterima kurang, selisihnya otomatis tercatat sebagai anomali.",
  ],
  handover: [
    "Batch diserahkan dari gudang ke apotek atau rumah sakit.",
    "Status menjadi Dalam pengiriman sampai apotek/RS mengonfirmasi penerimaan.",
  ],
  anomaly: [
    "Laporan tercatat permanen di riwayat batch dan bisa dilihat auditor serta regulator.",
    "Hanya apotek/RS yang sedang memegang atau menunggu batch yang bisa melapor.",
    "Lampirkan foto atau dokumen bukti agar hash-nya ikut tercatat.",
  ],
};

const ACTION_CANDIDATES = {
  ship: "send",
  handover: "send",
  receive: "receive",
  anomaly: "anomaly",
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

  if (button.dataset.activity) {
    state.actionKind = button.dataset.activity;
    state.notice = null;
    render();
  } else if (button.dataset.page) {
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
  } else if (button.dataset.action === "dismiss-tx") {
    state.tx = null;
    render();
  }
}

function handleChange(event) {
  // Saat konfirmasi penerimaan, isi jumlah diterima dengan jumlah yang dikirim
  // (tetap bisa diubah bila barang yang datang kurang).
  if (event.target.id === "batch-id" && state.actionKind === "receive") {
    const batch = state.batches.find((item) => item.batchId === event.target.value);
    const quantityInput = document.querySelector("#receivedQuantity");
    if (batch && quantityInput) quantityInput.value = String(batch.pendingQuantity);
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
  if (state.tx && state.tx.step !== "done") return; // cegah kirim ganda saat transaksi berjalan
  state.tx = null;

  const data = new FormData(form);
  const kind = state.actionKind;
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
        setTx({ step: "sign", action: ACTION_LABELS[kind] });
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
        setTx({ step: "sign", action: ACTION_LABELS[kind] });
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
        setTx({ step: "sign", action: ACTION_LABELS[kind] });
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
        setTx({ step: "sign", action: ACTION_LABELS[kind] });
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

    setTx({ step: "confirm", hash: transaction.hash });
    const receipt = await transaction.wait();
    state.tx = { ...state.tx, step: "done", block: receipt.blockNumber };
    await refreshData();
    if (batchId && state.readContract) await openBatch(batchId);
  } catch (error) {
    state.tx = null;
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

function setTx(patch) {
  state.tx = { ...(state.tx ?? {}), ...patch };
  state.notice = null;
  render();
}

function render() {
  const root = document.querySelector("#app");
  if (!root) return;
  // Render ulang membangun DOM baru; simpan isian form agar tidak hilang saat status berubah.
  const savedFields = [...root.querySelectorAll("input[id], select[id], textarea[id]")]
    .filter((element) => element.type !== "file")
    .map((element) => [element.id, element.value]);
  const pageChanged = state.page !== state.lastPage;
  state.lastPage = state.page;
  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand" href="#" data-page="overview" aria-label="PharmaTrace beranda">
          ${logoMark(38)}
          <span class="brand-text"><strong>PharmaTrace</strong></span>
        </a>
        <nav class="main-nav" aria-label="Navigasi utama">
          ${navButton("overview", "Ringkasan")}
          ${navButton("batches", "Batch")}
          ${navButton("actions", "Catat aktivitas")}
          ${navButton("verify", "Verifikasi dokumen")}
        </nav>
        <div class="wallet-area">
          ${!deployment ? "" :
            state.account && state.chainId === EXPECTED_CHAIN_ID
              ? `<span class="wallet-pill"><span class="wallet-dot"></span><span class="mono">${shortAddress(state.account)}</span><span class="wallet-role role-tag ${roleClass(getRoleName(state.actorRole))}">${escapeHtml(getRoleLabel(state.actorRole))}</span></span>`
              : state.account
                ? `<button class="button button-dark" data-action="connect">Ganti ke jaringan PharmaTrace</button>`
              : `<button class="button button-dark" data-action="connect">Hubungkan MetaMask</button>`
          }
        </div>
      </header>
      <main>
        ${state.tx ? txCard(state.tx) : ""}
        ${state.notice ? noticeMarkup(state.notice) : ""}
        <div class="page ${pageChanged ? "page-enter" : ""}">
          ${!deployment ? missingDeploymentMarkup() : pageMarkup()}
        </div>
      </main>
      <footer>
        <span>PharmaTrace, jaringan Hyperledger Besu QBFT (Chain ID 2026)</span>
        <span>Hash dokumen dihitung di browser. File tidak diunggah.</span>
      </footer>
    </div>`;
  for (const [id, value] of savedFields) {
    const element = document.getElementById(id);
    if (element && element.type !== "file") element.value = value;
  }
}

function txCard(tx) {
  const steps = [
    ["sign", "Tanda tangan di MetaMask"],
    ["confirm", "Menunggu blok final dari validator"],
    ["done", "Tercatat di blockchain"],
  ];
  const current = steps.findIndex(([key]) => key === tx.step);
  const isDone = tx.step === "done";
  const progress = isDone ? 100 : tx.step === "confirm" ? 66 : 22;
  return `<section class="tx-card ${isDone ? "is-done" : ""}" role="status" aria-live="polite">
    <div class="tx-head">
      <div><strong>${escapeHtml(tx.action ?? "Transaksi")}</strong><span>${isDone ? "Transaksi berhasil dan sudah final." : "Jangan tutup halaman ini sampai proses selesai."}</span></div>
      ${isDone ? `<button class="notice-close" data-action="dismiss-tx">Tutup</button>` : `<span class="spinner" aria-hidden="true"></span>`}
    </div>
    <div class="tx-bar"><span style="width:${progress}%"></span></div>
    <ol class="tx-steps">
      ${steps.map(([, label], index) => `<li class="tx-step ${isDone || index < current ? "done" : index === current ? "active" : ""}"><span class="tx-dot"></span>${label}</li>`).join("")}
    </ol>
    ${tx.hash ? `<p class="tx-meta">Tx <code title="${escapeAttribute(tx.hash)}">${shortHash(tx.hash)}</code>${tx.block ? `, blok ${formatNumber(tx.block)}` : ""}</p>` : ""}
  </section>`;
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
  const countByStatus = (status) =>
    state.batches.filter((batch) => Number(batch.status) === status).length;
  return `
    <section class="hero">
      <div class="hero-text">
        <h1>Pelacakan distribusi obat per batch</h1>
        <p class="hero-copy">Setiap batch dicatat dari produsen, distributor, dan gudang sampai apotek atau rumah sakit. Catatan disepakati oleh validator konsorsium, sehingga riwayatnya tidak bisa diubah diam-diam oleh satu pihak.</p>
        <div class="hero-actions">
          <button class="button button-dark" data-page="batches">Lihat daftar batch</button>
          <button class="button button-light" data-page="verify">Verifikasi dokumen</button>
        </div>
      </div>
      <div class="hero-art">${supplyChainArt()}</div>
    </section>
    ${statusPanel(countByStatus)}
    <section class="section-heading"><h2>Menu</h2></section>
    <section class="quick-grid">
      ${quickCard("Daftar batch", "Status, pemegang, jumlah, dan riwayat distribusi setiap batch.", "batches")}
      ${quickCard("Catat aktivitas", "Terbitkan, kirim, terima, serah terima, atau laporkan anomali sesuai peran akun.", "actions")}
      ${quickCard("Verifikasi dokumen", "Cocokkan file di perangkat Anda dengan hash yang tercatat di blockchain.", "verify")}
    </section>
    <p class="disclaimer">PharmaTrace tidak membuktikan keaslian fisik obat, tidak memeriksa mutu atau suhu, dan tidak menggantikan BPOM.</p>`;
}

function batchesPage() {
  return `
    <section class="page-heading">
      <div><h1>Daftar batch</h1><p>Semua batch yang tercatat pada kontrak PharmaTrace.</p></div>
      <button class="button button-light" data-action="refresh">Muat ulang</button>
    </section>
    ${
      state.loading && !state.batches.length
        ? skeletonTable()
        : state.batches.length
          ? `<div class="table-wrap"><table><thead><tr><th>ID batch dan produk</th><th>Status</th><th>Jumlah</th><th>Pemegang saat ini</th><th>Penerima tertunda</th><th></th></tr></thead><tbody>${state.batches.map(batchRow).join("")}</tbody></table></div>`
          : `<div class="empty-state">${emptyBoxArt()}<h2>Belum ada batch</h2><p>Batch yang diterbitkan produsen akan muncul di sini.</p></div>`
    }`;
}

function batchRow(batch) {
  const status = Number(batch.status);
  return `<tr>
    <td><strong>${escapeHtml(batch.batchId)}</strong><small>${escapeHtml(batch.productName)}</small></td>
    <td>${statusTag(status)}</td>
    <td><strong>${formatNumber(batch.currentQuantity)}</strong><small>dari ${formatNumber(batch.quantity)} unit</small></td>
    <td>${addressCell(batch.currentHolder)}</td>
    <td>${isZeroAddress(batch.pendingRecipient) ? `<span class="muted">Tidak ada</span>` : addressCell(batch.pendingRecipient)}</td>
    <td class="cell-action"><button class="button button-light button-small" data-batch="${escapeAttribute(batch.batchId)}">Detail</button></td>
  </tr>`;
}

function detailPage() {
  const batch = state.currentDetail;
  if (!batch) {
    return `<button class="back-link" data-action="back-to-batches">Kembali ke daftar batch</button>
      <div class="skeleton-stack"><span class="skeleton" style="width:240px;height:34px"></span><span class="skeleton" style="width:160px"></span><span class="skeleton skeleton-block"></span><div class="detail-grid">${'<span class="skeleton skeleton-card"></span>'.repeat(3)}</div></div>`;
  }
  const status = Number(batch.status);
  return `
    <button class="back-link" data-action="back-to-batches">Kembali ke daftar batch</button>
    <section class="page-heading detail-heading">
      <div><h1>${escapeHtml(batch.batchId)}</h1><p>${escapeHtml(batch.productName)}</p></div>
      ${statusTag(status)}
    </section>
    ${journeyMarkup(batch)}
    <section class="detail-grid">
      ${detailCard("Jumlah diterbitkan", `${formatNumber(batch.quantity)} unit`)}
      ${detailCard("Jumlah saat ini", `${formatNumber(batch.currentQuantity)} unit`)}
      ${detailCard("Menunggu diterima", `${formatNumber(batch.pendingQuantity)} unit`)}
      ${detailCard("Kedaluwarsa", formatDate(batch.expiryDate))}
      ${detailCard("Pemegang saat ini", addressCell(batch.currentHolder))}
      ${detailCard("Penerima tertunda", isZeroAddress(batch.pendingRecipient) ? "Tidak ada" : addressCell(batch.pendingRecipient))}
    </section>
    <section class="content-panel">
      <h2 class="panel-title">Riwayat distribusi</h2>
      ${state.history.length ? `<ol class="timeline">${state.history.map(historyItem).join("")}</ol>` : `<p class="muted">Belum ada aktivitas.</p>`}
    </section>
    <section class="content-panel">
      <h2 class="panel-title">Anomali <span class="count">${state.anomalies.length}</span></h2>
      ${state.anomalies.length ? `<div class="anomaly-list">${state.anomalies.map(anomalyItem).join("")}</div>` : `<p class="muted">Tidak ada anomali yang tercatat.</p>`}
    </section>`;
}

function actionsPage() {
  const roleName = getRoleName(state.actorRole);
  const allowed = ACTIONS_BY_ROLE[roleName] ?? [];
  const kind = selectedAction(allowed);
  if (!state.account) {
    return `<section class="page-heading"><div><h1>Catat aktivitas</h1><p>Hubungkan MetaMask untuk menandatangani transaksi dengan akun Anda.</p></div></section><div class="empty-state"><button class="button button-dark" data-action="connect">Hubungkan MetaMask</button></div>`;
  }
  if (!allowed.length) {
    return `<section class="page-heading"><div><h1>Mode baca saja</h1><p>Akun ${escapeHtml(getRoleLabel(state.actorRole))} tidak memiliki izin untuk mencatat aktivitas distribusi.</p></div></section><div class="content-panel"><p>Anda tetap dapat melihat batch dan memverifikasi dokumen.</p><div class="button-row"><button class="button button-light" data-page="batches">Lihat batch</button><button class="button button-light" data-page="verify">Verifikasi dokumen</button></div></div>`;
  }
  return `
    <section class="page-heading"><div><h1>Catat aktivitas</h1><p>Pilih aktivitas, isi data, lalu tanda tangani transaksi di MetaMask.</p></div></section>
    <div class="activity-tabs" role="tablist" aria-label="Pilih aktivitas">
      ${allowed.map((action) => activityTab(action, kind)).join("")}
    </div>
    <section class="form-layout">
      <div class="content-panel form-panel">
        <h2 class="panel-title">${ACTION_LABELS[kind]}</h2>
        <form id="activity-form" class="activity-form">${activityFields(kind)}</form>
      </div>
      <aside class="side-note">
        <h3>Yang terjadi setelah transaksi</h3>
        <ul class="guide-list">${ACTION_GUIDES[kind].map((item) => `<li>${item}</li>`).join("")}</ul>
        <p class="guide-foot">Transaksi ditandatangani di MetaMask. Aplikasi tidak menyimpan private key, dan smart contract tetap memeriksa izin setiap aktivitas.</p>
      </aside>
    </section>`;
}

function activityTab(action, selected) {
  const candidateType = ACTION_CANDIDATES[action];
  const count = candidateType ? batchCandidates(candidateType).length : null;
  const isActive = action === selected;
  return `<button type="button" role="tab" aria-selected="${isActive}" class="activity-tab ${isActive ? "active" : ""}" data-activity="${action}">
    <span class="tab-title">${ACTION_LABELS[action]}${count === null ? "" : `<span class="tab-count">${count} batch</span>`}</span>
    <span class="tab-desc">${ACTION_DESCRIPTIONS[action]}</span>
  </button>`;
}

function activityFields(kind) {
  if (kind === "issue") {
    return `<div class="field-full">${textField("batchId", "ID batch", "Contoh: PT-2026-001", { maxLength: 64, required: true })}</div><div class="field-full">${textField("productName", "Nama produk", "Nama obat", { maxLength: 100, required: true })}</div><div>${textField("quantity", "Jumlah unit", "100", { type: "number", min: 1, step: 1, required: true })}</div><div>${textField("expiryDate", "Tanggal kedaluwarsa", "", { type: "date", required: true })}</div><div class="field-full">${fileField("document", "Dokumen penerbitan", true)}</div><button class="button button-dark full-width">Terbitkan batch</button>`;
  }
  if (kind === "ship" || kind === "handover") {
    const roles =
      kind === "handover"
        ? ["PHARMACY_ROLE"]
        : getRoleName(state.actorRole) === "MANUFACTURER_ROLE"
          ? ["DISTRIBUTOR_ROLE"]
          : ["WAREHOUSE_ROLE", "PHARMACY_ROLE"];
    return `<div class="field-full">${batchField(batchCandidates("send"))}</div><div class="field-full">${recipientField(roles)}</div><div class="field-full">${fileField("document", kind === "handover" ? "Dokumen serah terima" : "Dokumen pengiriman", true)}</div><button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
  }
  if (kind === "receive") {
    return `<div class="field-full">${batchField(batchCandidates("receive"))}</div><div class="field-full">${textField("receivedQuantity", "Jumlah diterima", "Jumlah unit yang benar-benar diterima", { type: "number", min: 1, step: 1, required: true })}<small class="field-help">Jumlah otomatis terisi sesuai jumlah yang dikirim. Ubah bila barang yang datang kurang; selisihnya akan dicatat sebagai anomali otomatis.</small></div><div class="field-full">${fileField("document", "Bukti penerimaan (opsional)", false)}</div><button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
  }
  return `<div class="field-full">${batchField(batchCandidates("anomaly"))}</div><div class="field-full"><label class="field-label" for="description">Deskripsi anomali</label><textarea class="input textarea" id="description" name="description" maxlength="280" rows="4" placeholder="Jelaskan masalah yang ditemukan" required></textarea></div><div class="field-full">${fileField("document", "Bukti anomali (opsional)", false)}</div><button class="button button-dark full-width">${ACTION_LABELS[kind]}</button>`;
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
  return `<label class="field-label" for="batch-id">Batch</label><select class="input" id="batch-id" name="batchId" required><option value="">Pilih batch</option>${batches.map((batch) => `<option value="${escapeAttribute(batch.batchId)}">${escapeHtml(batch.batchId)} (${escapeHtml(batch.productName)})</option>`).join("")}</select>${batches.length ? "" : `<small class="field-help">Belum ada batch yang bisa diproses oleh akun ini.</small>`}`;
}

function recipientField(roleNames) {
  const candidates = Object.entries(deployment.roles ?? {})
    .filter(([name]) => roleNames.includes(name))
    .map(([name, address]) => `<option value="${escapeAttribute(address)}">${escapeHtml(ROLE_LABELS[name] ?? name)} (${escapeHtml(address)})</option>`)
    .join("");
  return `<label class="field-label" for="recipient">Alamat penerima</label><input class="input mono" id="recipient" name="recipient" list="recipient-list" placeholder="0x..." autocomplete="off" required /><datalist id="recipient-list">${candidates}</datalist><small class="field-help">Pilih dari daftar atau ketik alamat secara manual. Kontrak akan memeriksa peran penerima.</small>`;
}

function verifyPage() {
  return `
    <section class="page-heading"><div><h1>Verifikasi dokumen</h1><p>File diproses di browser. Hanya hash SHA-256 yang dicocokkan dengan catatan blockchain.</p></div></section>
    <section class="form-layout">
      <form id="verify-form" class="content-panel form-panel">
        <label class="field-label" for="verify-batch">Batch</label>
        <select class="input" id="verify-batch" name="batchId" required><option value="">Pilih batch</option>${state.batches.map((batch) => `<option value="${escapeAttribute(batch.batchId)}">${escapeHtml(batch.batchId)} (${escapeHtml(batch.productName)})</option>`).join("")}</select>
        ${fileField("verifyFile", "File yang akan diperiksa", true)}
        <button class="button button-dark full-width">Periksa dokumen</button>
        ${state.verification ? verificationResult() : ""}
      </form>
      <aside class="side-note"><h3>Privasi dokumen</h3><p>File tidak diunggah ke server maupun ke blockchain. Browser membaca file untuk menghitung hash SHA-256, lalu hanya nilai hash itu yang dicocokkan.</p><p>Perubahan sekecil apa pun pada file akan menghasilkan hash yang berbeda.</p></aside>
    </section>`;
}

function verificationResult() {
  const result = state.verification;
  return `<div class="verification-result ${result.matched ? "is-match" : "is-mismatch"}">${resultIcon(result.matched)}<div class="verification-body"><strong>${result.matched ? "Dokumen cocok" : "Dokumen tidak cocok"}</strong><p>${escapeHtml(result.fileName)}</p><code>${escapeHtml(result.hash)}</code>${result.activities.length ? `<p class="result-sub">Tercatat pada aktivitas:</p><ul>${result.activities.map((activity) => `<li>${escapeHtml(ACTIVITY_LABELS[Number(activity.activityType)] ?? "Aktivitas")}, ${formatDateTime(activity.timestamp)}</li>`).join("")}</ul>` : ""}</div></div>`;
}

function historyItem(activity, index) {
  const type = Number(activity.activityType);
  const details = [
    `<span><em>Oleh</em> ${addressCell(activity.actor)}</span>`,
    isZeroAddress(activity.counterparty) ? "" : `<span><em>${type === 2 ? "Dari" : "Kepada"}</em> ${addressCell(activity.counterparty)}</span>`,
    type === 4 ? "" : `<span><em>Jumlah</em> ${formatNumber(activity.quantity)} unit</span>`,
    isZeroHash(activity.documentHash) ? "" : `<span><em>Hash dokumen</em> <code title="${escapeAttribute(activity.documentHash)}">${shortHash(activity.documentHash)}</code></span>`,
  ].join("");
  return `<li class="timeline-item"><span class="timeline-dot">${index + 1}</span><div class="timeline-content"><div class="timeline-title"><strong>${escapeHtml(ACTIVITY_LABELS[type] ?? "Aktivitas")}</strong><time>${formatDateTime(activity.timestamp)}</time></div><div class="timeline-meta">${details}</div></div></li>`;
}

function anomalyItem(anomaly) {
  return `<article class="anomaly-item"><div class="anomaly-head"><span class="status-tag ${anomaly.automatic ? "status-auto" : "status-manual"}">${anomaly.automatic ? "Otomatis" : "Manual"}</span><time>${formatDateTime(anomaly.timestamp)}</time></div><p>${escapeHtml(anomaly.description)}</p><div class="timeline-meta"><span><em>Pelapor</em> ${addressCell(anomaly.reporter)}</span>${isZeroHash(anomaly.evidenceHash) ? "" : `<span><em>Hash bukti</em> <code title="${escapeAttribute(anomaly.evidenceHash)}">${shortHash(anomaly.evidenceHash)}</code></span>`}</div></article>`;
}

function missingDeploymentMarkup() {
  return `<section class="setup-block"><h1>Belum terhubung ke kontrak PharmaTrace</h1><p>File deployment <code>frontend/src/contract/PharmaTrace.json</code> tidak ditemukan. Jalankan langkah berikut dari folder utama proyek setelah Docker Desktop berjalan:</p><ol class="setup-steps"><li>Buat konfigurasi jaringan (sekali saja): <code>npm run network:setup</code></li><li>Nyalakan jaringan: <code>npm run network:start</code></li><li>Deploy kontrak: <code>npm run deploy:besu</code></li></ol><p class="field-help">File deployment berisi alamat dan ABI khusus laptop ini, sehingga memang tidak disimpan di Git.</p></section>`;
}

function navButton(page, label) {
  return `<button class="nav-link ${state.page === page || (page === "batches" && state.page === "detail") ? "active" : ""}" data-page="${page}">${label}</button>`;
}

function noticeMarkup(notice) {
  return `<div class="notice notice-${notice.type}" role="status"><span>${escapeHtml(notice.text)}</span><button class="notice-close" data-action="dismiss">Tutup</button></div>`;
}

function quickCard(title, caption, page) {
  return `<button class="quick-card" data-page="${page}"><strong>${title}</strong><small>${caption}</small><span class="quick-link">Buka</span></button>`;
}

/** Ringkasan status: satu bar komposisi + daftar batch terbaru. */
function statusPanel(countByStatus) {
  const total = state.batches.length;
  const groups = [1, 2, 3, 4].map((status) => ({ status, count: countByStatus(status) }));
  const segments = groups
    .filter((group) => group.count > 0)
    .map((group) => `<span class="status-seg seg-${group.status}" style="flex:${group.count}" title="${escapeAttribute(STATUS_LABELS[group.status])}: ${group.count}"></span>`)
    .join("");
  const legend = groups
    .map((group) => `<li class="${group.count ? "" : "is-zero"}"><span class="legend-dot seg-${group.status}"></span>${escapeHtml(STATUS_LABELS[group.status])}<strong>${formatNumber(group.count)}</strong></li>`)
    .join("");
  const recent = [...state.batches].reverse().slice(0, 4);

  return `
    <section class="status-panel">
      <div class="status-summary">
        <div class="status-head">
          <div><h2>Status batch</h2><p><strong>${formatNumber(total)}</strong> batch tercatat di blockchain</p></div>
          <button class="button button-light button-small" data-action="refresh">Muat ulang</button>
        </div>
        <div class="status-bar">${segments || `<span class="status-seg seg-empty" style="flex:1"></span>`}</div>
        <ul class="status-legend">${legend}</ul>
      </div>
      <div class="recent">
        <h3>Batch terbaru</h3>
        ${recent.length
          ? `<ul class="recent-list">${recent.map((batch) => `<li><button class="recent-item" data-batch="${escapeAttribute(batch.batchId)}"><span><strong>${escapeHtml(batch.batchId)}</strong><small>${escapeHtml(batch.productName)}</small></span>${statusTag(Number(batch.status))}</button></li>`).join("")}</ul>`
          : `<p class="muted">Belum ada batch yang diterbitkan.</p>`}
      </div>
    </section>`;
}

function skeletonTable() {
  const row = `<div class="skeleton-row"><span class="skeleton" style="width:22%"></span><span class="skeleton" style="width:12%"></span><span class="skeleton" style="width:10%"></span><span class="skeleton" style="width:18%"></span><span class="skeleton" style="width:14%"></span></div>`;
  return `<div class="table-wrap skeleton-table" aria-label="Memuat batch">${row.repeat(4)}</div>`;
}

const JOURNEY_STEPS = ["MANUFACTURER_ROLE", "DISTRIBUTOR_ROLE", "WAREHOUSE_ROLE", "PHARMACY_ROLE"];

function roleKeyOf(address) {
  if (!address) return null;
  const found = Object.entries(deployment.roles ?? {}).find(
    ([, known]) => known.toLowerCase() === address.toLowerCase(),
  );
  return found ? found[0] : null;
}

/** Progres perjalanan batch, disusun dari riwayat penerimaan on-chain. */
function journeyMarkup(batch) {
  const status = Number(batch.status);
  const reached = ["MANUFACTURER_ROLE"];
  for (const activity of state.history) {
    if (Number(activity.activityType) !== 2) continue; // hanya aktivitas Receive
    const key = roleKeyOf(activity.actor);
    if (key && !reached.includes(key)) reached.push(key);
  }
  const transitTo = status === 2 ? roleKeyOf(batch.pendingRecipient) : null;
  const holder = status === 2 ? null : roleKeyOf(batch.currentHolder);
  const laterIndex = Math.max(
    ...reached.map((key) => JOURNEY_STEPS.indexOf(key)),
    transitTo ? JOURNEY_STEPS.indexOf(transitTo) : -1,
  );

  const stepState = (key, index) => {
    if (key === transitTo) return "transit";
    if (reached.includes(key)) return key === holder ? "current" : "done";
    if (index < laterIndex) return "skipped";
    return "todo";
  };
  const captions = {
    done: "Selesai",
    current: status === 4 ? "Tujuan akhir" : "Pemegang saat ini",
    transit: "Sedang dikirim",
    skipped: "Dilewati",
    todo: "Belum",
  };

  const steps = JOURNEY_STEPS.map((key, index) => {
    const value = stepState(key, index);
    const connector =
      index === 0
        ? ""
        : `<span aria-hidden="true" class="journey-line ${value === "transit" ? "is-moving" : value === "todo" ? "" : "is-filled"}"></span>`;
    return `${connector}<div class="journey-step is-${value} ${roleClass(key)}" role="listitem"><span class="journey-dot"></span><strong>${escapeHtml(ROLE_LABELS[key])}</strong><small>${captions[value]}</small></div>`;
  }).join("");

  return `<section class="content-panel journey-panel"><h2 class="panel-title">Perjalanan batch</h2><div class="journey" role="list">${steps}</div></section>`;
}

function statusTag(status) {
  return `<span class="status-tag status-${status}">${escapeHtml(STATUS_LABELS[status] ?? "Tidak diketahui")}</span>`;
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
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function addressCell(address) {
  if (!address || isZeroAddress(address)) return "Tidak ada";
  return `<span class="address">${escapeHtml(shortAddress(address))}<small class="role-tag ${roleClass(roleKeyOf(address))}">${escapeHtml(getRoleLabelFromDeployment(address))}</small></span>`;
}

const ROLE_CLASSES = {
  MANUFACTURER_ROLE: "role-manufacturer",
  DISTRIBUTOR_ROLE: "role-distributor",
  WAREHOUSE_ROLE: "role-warehouse",
  PHARMACY_ROLE: "role-pharmacy",
  AUDITOR_ROLE: "role-auditor",
  REGULATOR_ROLE: "role-regulator",
};

function roleClass(roleKey) {
  return ROLE_CLASSES[roleKey] ?? "";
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
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`;
}

