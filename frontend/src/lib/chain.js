import {
  BrowserProvider,
  Contract,
  id,
  JsonRpcProvider,
  ZeroHash,
} from "ethers";

export const RPC_URL = "http://127.0.0.1:8545";
export const EXPECTED_CHAIN_ID = 2026n;

export const ROLE_LABELS = {
  MANUFACTURER_ROLE: "Produsen",
  DISTRIBUTOR_ROLE: "Distributor",
  WAREHOUSE_ROLE: "Gudang",
  PHARMACY_ROLE: "Apotek / Rumah Sakit",
  AUDITOR_ROLE: "Auditor",
  REGULATOR_ROLE: "Regulator",
};

export const ROLE_IDS = Object.fromEntries(
  Object.keys(ROLE_LABELS).map((name) => [name, id(name)]),
);

export const STATUS_LABELS = [
  "Tidak ada",
  "Diterbitkan",
  "Dalam pengiriman",
  "Diterima",
  "Sampai di faskes",
];

export const ACTIVITY_LABELS = [
  "Penerbitan batch",
  "Pengiriman",
  "Penerimaan",
  "Serah terima",
  "Laporan anomali",
];

export function makeReadContract(deployment) {
  const provider = new JsonRpcProvider(RPC_URL, Number(EXPECTED_CHAIN_ID), {
    staticNetwork: true,
  });
  const contract = new Contract(deployment.address, deployment.abi, provider);
  return { provider, contract };
}

export async function connectWallet(deployment) {
  if (!window.ethereum) {
    throw new Error("MetaMask belum terpasang atau tidak tersedia di browser ini.");
  }

  const initialProvider = new BrowserProvider(window.ethereum);
  await initialProvider.send("eth_requestAccounts", []);
  await ensureExpectedChain(initialProvider);

  // Provider baru setelah (mungkin) pindah jaringan: ethers menyimpan chainId lama di provider sebelumnya.
  const provider = new BrowserProvider(window.ethereum);
  const signer = await provider.getSigner();
  const contract = new Contract(deployment.address, deployment.abi, signer);
  return {
    provider,
    signer,
    contract,
    account: await signer.getAddress(),
    chainId: (await provider.getNetwork()).chainId,
  };
}

async function ensureExpectedChain(provider) {
  const current = await provider.getNetwork();
  if (current.chainId === EXPECTED_CHAIN_ID) return;

  try {
    await provider.send("wallet_switchEthereumChain", [
      { chainId: "0x7ea" },
    ]);
  } catch (error) {
    // ethers v6 membungkus error MetaMask: kode EIP-1193 asli ada di error.error.code.
    const code = Number(error?.error?.code ?? error?.code);
    if (code !== 4902) throw error;
    await provider.send("wallet_addEthereumChain", [
      {
        chainId: "0x7ea",
        chainName: "PharmaTrace Local",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: [RPC_URL],
      },
    ]);
    await provider.send("wallet_switchEthereumChain", [
      { chainId: "0x7ea" },
    ]);
  }

  const switchedChainId = BigInt(await provider.send("eth_chainId", []));
  if (switchedChainId !== EXPECTED_CHAIN_ID) {
    throw new Error("Jaringan aktif bukan PharmaTrace Local (chainId 2026).");
  }
}

export function getRoleName(roleId) {
  const normalized = String(roleId).toLowerCase();
  return (
    Object.entries(ROLE_IDS).find(
      ([, expectedId]) => expectedId.toLowerCase() === normalized,
    )?.[0] ?? null
  );
}

export function getRoleLabel(roleId) {
  const name = getRoleName(roleId);
  return name ? ROLE_LABELS[name] : "Tanpa role";
}

export function getZeroHash() {
  return ZeroHash;
}

export function translateContractError(error, contract) {
  const parsed = findCustomError(error, contract);
  if (parsed) {
    const values = Array.from(parsed.args ?? []).map(String);
    const [first, second] = values;
    const roleLabel = (value) => ROLE_LABELS[roleNameForId(value)] ?? value;

    switch (parsed.name) {
      case "AccessControlUnauthorizedAccount":
        return `Akun ${first} tidak memiliki izin ${roleLabel(second)} untuk tindakan ini.`;
      case "UnauthorizedActor":
        return "Role akun ini tidak diizinkan melakukan tindakan tersebut.";
      case "InvalidInput":
        return `Input "${first}" tidak valid. Periksa kembali nilainya.`;
      case "BatchAlreadyExists":
        return `Batch "${first}" sudah pernah diterbitkan. Gunakan ID batch yang unik.`;
      case "BatchNotFound":
        return `Batch "${first}" tidak ditemukan.`;
      case "InvalidStatus":
        return `Tindakan tidak sesuai dengan status batch saat ini (${STATUS_LABELS[Number(first)] ?? first}).`;
      case "NotCurrentHolder":
        return `Akun pengirim bukan pemegang batch saat ini (${second}).`;
      case "NotPendingRecipient":
        return `Akun ini bukan penerima yang ditunjuk (${second}).`;
      case "InvalidRecipient":
        return `Alamat penerima ${first} tidak memiliki role yang sesuai.`;
      case "InvalidQuantity":
        return `Jumlah diterima (${first}) harus lebih dari 0 dan tidak melebihi jumlah dikirim (${second}).`;
      case "NotInvolvedInBatch":
        return "Akun ini tidak sedang memegang atau menunggu batch tersebut.";
      case "RoleNotManageable":
        return "Role ini tidak dapat diubah melalui proposal komite.";
      case "AccountAlreadyHasActorRole":
        return `Akun ini sudah memiliki role ${roleLabel(second)}.`;
      case "AccountDoesNotHaveRole":
        return `Akun ini tidak memiliki role ${roleLabel(second)} yang akan dicabut.`;
      case "AlreadyApproved":
        return "Akun ini sudah menyetujui proposal tersebut.";
      case "ProposalAlreadyExecuted":
        return "Proposal tersebut sudah dieksekusi.";
      case "ProposalNotFound":
        return "Proposal tidak ditemukan.";
      case "InvalidAddress":
        return "Alamat yang diberikan tidak valid.";
      case "DirectRoleManagementDisabled":
        return "Perubahan role langsung dinonaktifkan; gunakan proses persetujuan komite.";
      default:
        return `Transaksi ditolak kontrak (${parsed.name}).`;
    }
  }

  const message =
    error?.shortMessage ?? error?.reason ?? error?.message ?? "Kesalahan tidak diketahui.";
  if (/user rejected|user denied|rejected the request/i.test(message)) {
    return "Permintaan ditolak di MetaMask.";
  }
  if (/missing revert data/i.test(message)) {
    return "Transaksi ditolak kontrak. Periksa role, status batch, penerima, dan jumlah.";
  }
  if (/could not coalesce/i.test(message)) {
    return `Permintaan ke MetaMask gagal: ${error?.error?.message ?? message}`;
  }
  return `Transaksi gagal: ${message}`;
}

function roleNameForId(roleId) {
  return getRoleName(roleId);
}

function findCustomError(error, contract) {
  if (!contract?.interface) return null;
  const candidates = [
    error?.data,
    error?.error?.data,
    error?.info?.error?.data,
    error?.info?.error?.data?.data,
    error?.cause?.data,
  ];

  for (const candidate of candidates) {
    const data =
      typeof candidate === "string" ? candidate : candidate?.data;
    if (typeof data !== "string" || !data.startsWith("0x")) continue;
    try {
      const parsed = contract.interface.parseError(data);
      if (parsed) return parsed;
    } catch {
      // Try the next provider-specific error shape.
    }
  }
  return null;
}
