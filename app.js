import { LCN_MINT } from './config.js';
import { Connection, PublicKey, VersionedTransaction } from 'https://esm.sh/@solana/web3.js@1.98.0';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const RPC = 'https://solana-rpc.publicnode.com';
const PUMPPORTAL_TRADE_API = 'https://pumpportal.fun/api/trade-local';
const PUMPPORTAL_ACTIVITY_API = 'https://pumpportal.fun/api/data/coins';
const COMMITMENT = 'confirmed';
const connection = new Connection(RPC, COMMITMENT);
const $ = (id) => document.getElementById(id);
const amountInput = $('amount');
const walletButton = $('walletButton');
const walletLabel = $('walletLabel');
const networkPill = $('networkPill');
const networkLabel = $('networkLabel');
const routeTag = document.querySelector('.route-tag');
const routeLabel = $('routeLabel');
const tokenBalanceLabel = $('demoTokenBalance');
const swapButton = $('swapButton');
const buttonText = $('swapButtonText');
const statusMessage = $('statusMessage');
const statusIcon = $('statusIcon');
const statusTitle = $('statusTitle');
const statusDetail = $('statusDetail');
const statusLink = $('statusLink');
const mintConfigured = Boolean(LCN_MINT && LCN_MINT.length > 30);

let provider = null;
let publicKey = null;
let solBalance = 0;
let debounce;
let latestQuote = null;
let decimals = null;

if (mintConfigured) {
  buttonText.textContent = 'Conectar wallet para intercambiar';
  try { new PublicKey(LCN_MINT); } catch { showError('La dirección mint configurada no es válida.'); }
}

function showMessage(type, title, detail, explorerUrl = '') {
  statusMessage.hidden = false;
  statusMessage.className = 'status-message visible ' + type;
  statusIcon.textContent = type === 'success' ? '✓' : '!';
  statusTitle.textContent = title;
  statusDetail.textContent = detail;
  statusLink.hidden = !explorerUrl;
  statusLink.href = explorerUrl || '#';
}
function showError(message) { showMessage('error', 'No se pudo completar', message); }
function clearError() { statusMessage.hidden = true; statusMessage.className = 'status-message'; statusTitle.textContent = ''; statusDetail.textContent = ''; statusLink.hidden = true; statusLink.href = '#'; }
function showSuccess(message, signature) { showMessage('success', signature ? 'Intercambio confirmado' : 'Operación completada', message, signature ? 'https://solscan.io/tx/' + signature : ''); }
function formatNumber(value, digits = 6) { return Number(value).toLocaleString('es-ES', { maximumFractionDigits: digits }); }
function isConnected() { return Boolean(publicKey); }
function getProvider() { return window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null); }
function shortAddress(value) { return value.slice(0, 4) + '…' + value.slice(-4); }

/**
 * Refresh the transaction blockhash from the same RPC used to submit and confirm.
 * These API-built transactions are unsigned until the wallet signs them, so the
 * message can be refreshed before signing. Refuse to mutate a transaction that
 * already contains a non-zero signature, since that would invalidate it.
 */
async function refreshTransactionBlockhash(transaction) {
  const hasExistingSignature = transaction.signatures.some((signature) =>
    signature.some((byte) => byte !== 0)
  );
  if (hasExistingSignature) {
    throw new Error('La transacción ya contiene firmas; solicita una transacción nueva antes de continuar.');
  }

  const latest = await connection.getLatestBlockhash(COMMITMENT);
  transaction.message.recentBlockhash = latest.blockhash;
  return latest;
}

async function sendAndConfirmTransaction(transaction) {
  const latestBlockhash = await refreshTransactionBlockhash(transaction);
  const signed = await provider.signTransaction(transaction);
  buttonText.textContent = 'Enviando a Solana…';
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    maxRetries: 3,
    skipPreflight: false,
    preflightCommitment: COMMITMENT
  });

  const confirmation = await connection.confirmTransaction({
    signature,
    blockhash: latestBlockhash.blockhash,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight
  }, COMMITMENT);
  if (confirmation.value.err) {
    throw new Error('Solana rechazó la transacción: ' + JSON.stringify(confirmation.value.err));
  }
  return signature;
}

function getTransactionErrorMessage(error) {
  if (error?.name === 'SendTransactionError' && typeof error.getLogs === 'function') {
    return error.getLogs().then((logs) => {
      const details = Array.isArray(logs) && logs.length ? logs.join('\n') : error.message;
      return 'La red no pudo procesar la operación. ' + details;
    }).catch(() => error.message || 'No se pudo completar el intercambio.');
  }
  return Promise.resolve(error?.message || 'No se pudo completar el intercambio.');
}

async function getPumpfunTokenStatus() {
  const url = new URL(PUMPPORTAL_ACTIVITY_API);
  url.searchParams.set('mint', LCN_MINT);
  const response = await fetch(url);
  if (!response.ok) throw new Error('No se pudo consultar el estado de Pump.fun.');
  const data = await response.json();
  const token = Array.isArray(data) ? data[0] : data;
  return token ? token.complete === true : false;
}

walletButton.addEventListener('click', async () => {
  clearError();
  if (publicKey) {
    try { await provider.disconnect(); } catch {}
    publicKey = null;
    walletLabel.textContent = 'Conectar wallet';
    $('balance').textContent = 'Conecta tu wallet para ver saldo';
    tokenBalanceLabel.textContent = 'Saldo LCN: —';
    latestQuote = null;
    refreshButton();
    return;
  }
  provider = getProvider();
  if (!provider) { showError('No se detectó ninguna wallet de Solana. Instala Phantom o Solflare.'); return; }
  try {
    const response = await provider.connect();
    publicKey = response.publicKey;
    walletLabel.textContent = shortAddress(publicKey.toString());
    networkLabel.textContent = 'Solana';
    await loadBalance();
    refreshButton();
    updateQuote();
  } catch (error) { showError(error?.message || 'No se pudo conectar la wallet.'); }
});

async function loadBalance() {
  if (!publicKey) return;
  try {
    const balance = await connection.getBalance(publicKey);
    solBalance = balance / 1e9;
    $('balance').textContent = solBalance.toFixed(4) + ' SOL';
  } catch {
    solBalance = 0;
    $('balance').textContent = 'Saldo no disponible';
  }
  try {
    const tokenAccounts = await connection.getParsedTokenAccountsByOwner(publicKey, { mint: new PublicKey(LCN_MINT) });
    const amount = tokenAccounts.value.reduce((sum, account) => sum + Number(account.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
    tokenBalanceLabel.textContent = formatNumber(amount) + ' LCN';
  } catch { tokenBalanceLabel.textContent = 'Saldo LCN: —'; }
}

function refreshButton() {
  if (!mintConfigured) return;
  const connected = isConnected();
  swapButton.disabled = !(connected && latestQuote);
  buttonText.textContent = connected ? (latestQuote ? 'Intercambiar SOL por LCN' : 'Introduce una cantidad') : 'Conectar wallet para intercambiar';
}

amountInput.addEventListener('input', () => {
  clearError();
  $('outputAmount').textContent = '0.00';
  $('quoteMessage').textContent = 'Buscando la mejor ruta…';
  $('quoteTimer').textContent = '';
  latestQuote = null;
  refreshButton();
  clearTimeout(debounce);
  debounce = setTimeout(updateQuote, 350);
});

async function loadDecimals() {
  if (decimals !== null) return decimals;
  const account = await connection.getAccountInfo(new PublicKey(LCN_MINT));
  if (!account || account.data.length < 45) throw new Error('No se pudo verificar el mint de LCN en Solana.');
  decimals = account.data[44];
  return decimals;
}

async function getPumpfunQuote(amountLamports) {
  const decimalsOut = await loadDecimals();
  const response = await fetch(`https://pump.fun/coin/${LCN_MINT}`);
  if (!response.ok) throw new Error('Pump.fun no pudo verificar la curva de LCN.');

  return {
    provider: 'pumpfun',
    inputMint: SOL_MINT,
    outputMint: LCN_MINT,
    amount: String(amountLamports),
    decimalsOut
  };
}

async function updateQuote() {
  if (!mintConfigured) return;
  const amount = Number(amountInput.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    $('quoteMessage').textContent = 'La cotización aparecerá aquí';
    $('quoteTimer').textContent = '';
    latestQuote = null;
    refreshButton();
    return;
  }
  try {
    const decimalsOut = await loadDecimals();
    const amountLamports = Math.floor(amount * 1e9);
    if (!Number.isSafeInteger(amountLamports) || amountLamports < 1) throw new Error('Introduce una cantidad válida de SOL.');

    let graduated;
    try {
      graduated = await getPumpfunTokenStatus();
    } catch {
      graduated = false;
    }

    if (!graduated) {
      latestQuote = await getPumpfunQuote(amountLamports);
      routeLabel.textContent = 'Ruta Pump.fun';
      $('outputAmount').textContent = 'Consulta Pump.fun';
      $('quoteMessage').textContent = 'Ruta Pump.fun disponible';
      refreshButton();
      return;
    }

    routeLabel.textContent = 'Ruta Jupiter';
    const url = new URL('https://lite-api.jup.ag/swap/v1/quote');
    url.search = new URLSearchParams({ inputMint: SOL_MINT, outputMint: LCN_MINT, amount: String(amountLamports), slippageBps: '100' });
    const response = await fetch(url);
    if (!response.ok) throw new Error('Jupiter no pudo encontrar una ruta para esta operación.');
    const quote = await response.json();
    if (!quote.outAmount) throw new Error('No hay una ruta disponible para esta cantidad.');
    latestQuote = { ...quote, provider: 'jupiter' };
    $('outputAmount').textContent = (Number(quote.outAmount) / 10 ** decimalsOut).toLocaleString('es-ES', { maximumFractionDigits: 6 });
    $('quoteMessage').textContent = 'Cotización estimada · puede variar';
    refreshButton();
  } catch (error) {
    latestQuote = null;
    $('quoteMessage').textContent = 'No se pudo obtener cotización';
    showError(error?.message || 'Error al consultar la ruta.');
    refreshButton();
  }
}

swapButton.addEventListener('click', async () => {
  if (!isConnected() || !latestQuote || !mintConfigured) return;
  clearError();
  if (!publicKey) return;

  const solInput = Number(amountInput.value);

  if (!Number.isFinite(solInput) || solInput <= 0) { showError('Introduce una cantidad válida de SOL.'); return; }
  if (solInput > solBalance) { showError('Saldo insuficiente. Tu saldo disponible es ' + solBalance.toFixed(4) + ' SOL.'); return; }
  if (solInput > solBalance - 0.001) { showError('Saldo insuficiente para cubrir las comisiones de red. Deja un margen de al menos 0.001 SOL.'); return; }

  swapButton.disabled = true;
  buttonText.textContent = 'Preparando operación…';
  try {
    let payload;

    if (latestQuote.provider === 'pumpfun') {
      const response = await fetch(PUMPPORTAL_TRADE_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicKey: publicKey.toString(),
          action: 'buy',
          mint: LCN_MINT,
          denominatedInSol: 'true',
          amount: solInput,
          slippage: 1,
          priorityFee: 0.0005,
          pool: 'pump'
        })
      });
      if (!response.ok) throw new Error('PumpPortal no pudo preparar el intercambio.');
      payload = await response.arrayBuffer();
      const transaction = VersionedTransaction.deserialize(new Uint8Array(payload));
      const signature = await sendAndConfirmTransaction(transaction);
      $('quoteMessage').textContent = 'Intercambio confirmado';
      showSuccess('La operación por Pump.fun se confirmó en Solana.', signature);
      await loadBalance();
      latestQuote = null;
      $('outputAmount').textContent = '0.00';
      amountInput.value = '';
      return;
    }

    const response = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quoteResponse: latestQuote, userPublicKey: publicKey.toString(), wrapAndUnwrapSol: true })
    });
    if (!response.ok) throw new Error('Jupiter no pudo preparar el intercambio.');
    payload = await response.json();
    const transaction = VersionedTransaction.deserialize(Uint8Array.from(atob(payload.swapTransaction), c => c.charCodeAt(0)));
    const signature = await sendAndConfirmTransaction(transaction);
    $('quoteMessage').textContent = 'Intercambio confirmado';
    showSuccess('La operación se confirmó en la red de Solana.', signature);
    await loadBalance();
    latestQuote = null;
    $('outputAmount').textContent = '0.00';
    amountInput.value = '';
  } catch (error) {
    showError(await getTransactionErrorMessage(error));
  } finally { refreshButton(); }
});

if (window.solana?.isPhantom || window.phantom?.solana) {
  provider = getProvider();
  provider.on?.('accountChanged', (key) => {
    publicKey = key || null;
    walletLabel.textContent = publicKey ? shortAddress(publicKey.toString()) : 'Conectar wallet';
    loadBalance(); refreshButton();
  });
}
