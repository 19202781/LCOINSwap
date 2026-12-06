import { LCN_MINT } from './config.js';
import { Connection, PublicKey, VersionedTransaction } from 'https://esm.sh/@solana/web3.js@1.98.0';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const RPC = 'https://solana-rpc.publicnode.com';
const COMMITMENT = 'confirmed';
const PUMPPORTAL_TRADE_API = 'https://pumpportal.fun/api/trade-local';
const PUMPPORTAL_ACTIVITY_API = 'https://pumpportal.fun/api/data/coins';
const connection = new Connection(RPC, COMMITMENT);
const $ = (id) => document.getElementById(id);
const amountInput = $('amount');
const walletButton = $('walletButton');
const walletLabel = $('walletLabel');
const networkLabel = $('networkLabel');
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
let swapInProgress = false;
let quoteRequestId = 0;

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
function clearError() {
  statusMessage.hidden = true;
  statusMessage.className = 'status-message';
  statusTitle.textContent = '';
  statusDetail.textContent = '';
  statusLink.hidden = true;
  statusLink.href = '#';
}
function showSuccess(message, signature) {
  showMessage('success', signature ? 'Intercambio confirmado' : 'Operación completada', message,
    signature ? 'https://solscan.io/tx/' + signature : '');
}
function formatNumber(value, digits = 6) { return Number(value).toLocaleString('es-ES', { maximumFractionDigits: digits }); }
function isConnected() { return Boolean(publicKey); }
function getProvider() { return window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null); }
function shortAddress(value) { return value.slice(0, 4) + '…' + value.slice(-4); }

function refreshButton() {
  if (!mintConfigured) return;
  const connected = isConnected();
  swapButton.disabled = swapInProgress || !(connected && latestQuote);
  buttonText.textContent = swapInProgress ? 'Procesando operación…' : connected
    ? (latestQuote ? 'Intercambiar SOL por LCN' : 'Introduce una cantidad')
    : 'Conectar wallet para intercambiar';
}

async function getPumpfunTokenStatus() {
  const url = new URL(PUMPPORTAL_ACTIVITY_API);
  url.searchParams.set('mint', LCN_MINT);
  const response = await fetch(url);
  if (!response.ok) throw new Error('No se pudo verificar el estado del token en Pump.fun. Inténtalo de nuevo.');
  const data = await response.json();
  const token = Array.isArray(data) ? data[0] : data;
  if (!token || typeof token.complete !== 'boolean') {
    throw new Error('Pump.fun no devolvió un estado de curva válido. No se inició ningún intercambio.');
  }
  return token.complete;
}

walletButton.addEventListener('click', async () => {
  clearError();
  if (swapInProgress) return;
  if (publicKey) {
    try { await provider.disconnect(); } catch {}
    publicKey = null;
    latestQuote = null;
    walletLabel.textContent = 'Conectar wallet';
    $('balance').textContent = 'Conecta tu wallet para ver saldo';
    tokenBalanceLabel.textContent = 'Saldo LCN: —';
    refreshButton();
    return;
  }
  provider = getProvider();
  if (!provider) { showError('No se detectó una wallet compatible de Solana. Instala Phantom.'); return; }
  try {
    const response = await provider.connect();
    publicKey = response.publicKey;
    walletLabel.textContent = shortAddress(publicKey.toString());
    networkLabel.textContent = 'Solana Mainnet';
    await loadBalance();
    refreshButton();
    updateQuote();
  } catch (error) { showError(error?.message || 'No se pudo conectar la wallet.'); }
});

async function loadBalance() {
  if (!publicKey) return;
  const owner = publicKey;
  try {
    const balance = await connection.getBalance(owner, COMMITMENT);
    if (!publicKey?.equals(owner)) return;
    solBalance = balance / 1e9;
    $('balance').textContent = solBalance.toFixed(4) + ' SOL';
  } catch {
    if (publicKey?.equals(owner)) {
      solBalance = 0;
      $('balance').textContent = 'Saldo no disponible';
    }
  }
  try {
    const tokenAccounts = await connection.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(LCN_MINT) }, COMMITMENT);
    if (!publicKey?.equals(owner)) return;
    const amount = tokenAccounts.value.reduce((sum, account) => sum + Number(account.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
    tokenBalanceLabel.textContent = formatNumber(amount) + ' LCN';
  } catch {
    if (publicKey?.equals(owner)) tokenBalanceLabel.textContent = 'Saldo LCN: —';
  }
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
  const account = await connection.getAccountInfo(new PublicKey(LCN_MINT), COMMITMENT);
  if (!account || account.data.length < 45) throw new Error('No se pudo verificar el mint de LCN en Solana.');
  decimals = account.data[44];
  return decimals;
}

async function updateQuote() {
  const requestId = ++quoteRequestId;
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

    // Fail closed on status-service errors. Treating an unknown state as an
    // active Pump.fun curve can route trades incorrectly after graduation.
    const graduated = await getPumpfunTokenStatus();
    if (requestId !== quoteRequestId) return;

    if (!graduated) {
      // PumpPortal builds a fresh unsigned transaction at swap time; this is a
      // route indication, not a price quote.
      latestQuote = { provider: 'pumpfun', amountLamports, requestedSol: amount };
      routeLabel.textContent = 'Ruta Pump.fun';
      $('outputAmount').textContent = 'Consulta Pump.fun';
      $('quoteMessage').textContent = 'Ruta Pump.fun disponible · precio al confirmar';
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
    if (requestId !== quoteRequestId) return;
    latestQuote = { ...quote, provider: 'jupiter', requestedSol: amount };
    $('outputAmount').textContent = (Number(quote.outAmount) / 10 ** decimalsOut).toLocaleString('es-ES', { maximumFractionDigits: 6 });
    $('quoteMessage').textContent = 'Cotización estimada · puede variar';
    refreshButton();
  } catch (error) {
    if (requestId !== quoteRequestId) return;
    latestQuote = null;
    $('quoteMessage').textContent = 'No se pudo obtener cotización';
    showError(error?.message || 'Error al consultar la ruta.');
    refreshButton();
  }
}

function hasNonZeroSignature(transaction) {
  return transaction.signatures.some((signature) => signature.some((byte) => byte !== 0));
}

async function signSendAndConfirm(transaction, expectedOwner) {
  if (hasNonZeroSignature(transaction)) {
    throw new Error('El proveedor devolvió una transacción parcialmente firmada. Por seguridad, solicita una nueva.');
  }
  const accountKeys = transaction.message.staticAccountKeys;
  if (!accountKeys?.[0]?.equals(expectedOwner)) {
    throw new Error('La transacción no corresponde a la wallet conectada. No se envió.');
  }

  // Fetch the blockhash and context slot from the exact Connection used below
  // for preflight, submission and confirmation. A refreshed blockhash is safe
  // here because the provider transaction is unsigned; the wallet signs after it.
  const latest = await connection.getLatestBlockhashAndContext(COMMITMENT);
  transaction.message.recentBlockhash = latest.value.blockhash;
  const signed = await provider.signTransaction(transaction);
  if (!publicKey?.equals(expectedOwner)) throw new Error('La wallet cambió durante la firma. No se envió la transacción.');
  if (signed.message.recentBlockhash !== latest.value.blockhash) {
    throw new Error('La wallet modificó el blockhash firmado. Solicita una nueva transacción.');
  }

  const signature = await connection.sendRawTransaction(signed.serialize(), {
    maxRetries: 3,
    skipPreflight: false,
    preflightCommitment: COMMITMENT,
    minContextSlot: latest.context.slot
  });
  const result = await connection.confirmTransaction({
    signature,
    blockhash: latest.value.blockhash,
    lastValidBlockHeight: latest.value.lastValidBlockHeight
  }, COMMITMENT);
  if (result.value.err) throw new Error('La transacción fue incluida pero falló en Solana: ' + JSON.stringify(result.value.err));
  return signature;
}

async function getTransactionErrorMessage(error) {
  let logs = null;
  if (typeof error?.getLogs === 'function') {
    try { logs = await error.getLogs(connection); } catch {}
  }
  const details = Array.isArray(logs) && logs.length ? logs.slice(-8).join('\n') : '';
  const raw = [error?.message, details].filter(Boolean).join('\n');
  if (/blockhash not found|block height exceeded|expired/i.test(raw)) {
    return 'El blockhash de la transacción expiró o el RPC no lo reconoce. No se confirmó el intercambio. Vuelve a solicitar la operación e inténtalo otra vez.';
  }
  if (/insufficient funds/i.test(raw)) return 'Saldo insuficiente para el importe y las comisiones de red.';
  return details ? 'La red rechazó la transacción:\n' + details : (error?.message || 'No se pudo completar el intercambio.');
}

async function executeSwap() {
  if (!isConnected() || !latestQuote || !mintConfigured || swapInProgress) return;
  clearError();
  const owner = publicKey;
  const quote = latestQuote;
  const solInput = Number(amountInput.value);
  if (!Number.isFinite(solInput) || solInput <= 0) throw new Error('Introduce una cantidad válida de SOL.');
  if (quote.requestedSol !== solInput) throw new Error('La cantidad cambió. Espera a que se actualice la cotización.');
  if (solInput > solBalance) throw new Error('Saldo insuficiente. Tu saldo disponible es ' + solBalance.toFixed(4) + ' SOL.');
  if (solInput > solBalance - 0.001) throw new Error('Saldo insuficiente para cubrir las comisiones de red. Deja un margen de al menos 0.001 SOL.');

  swapInProgress = true;
  refreshButton();
  try {
    let transaction;
    if (quote.provider === 'pumpfun') {
      // Check the route again immediately before building the real transaction.
      if (await getPumpfunTokenStatus()) {
        latestQuote = null;
        await updateQuote();
        throw new Error('El token cambió de ruta a Jupiter. Se actualizó la cotización; confirma de nuevo.');
      }
      buttonText.textContent = 'Preparando operación…';
      const response = await fetch(PUMPPORTAL_TRADE_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicKey: owner.toString(), action: 'buy', mint: LCN_MINT,
          denominatedInSol: 'true', amount: solInput, slippage: 1,
          priorityFee: 0.0005, pool: 'pump'
        })
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error('PumpPortal no pudo preparar el intercambio.' + (detail ? ' ' + detail.slice(0, 300) : ''));
      }
      transaction = VersionedTransaction.deserialize(new Uint8Array(await response.arrayBuffer()));
    } else if (quote.provider === 'jupiter') {
      // Re-check graduation to avoid sending a quote from a now-stale route.
      if (!(await getPumpfunTokenStatus())) {
        latestQuote = null;
        await updateQuote();
        throw new Error('La ruta del token cambió a Pump.fun. Se actualizó la cotización; confirma de nuevo.');
      }
      buttonText.textContent = 'Preparando operación…';
      const response = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quoteResponse: quote, userPublicKey: owner.toString(), wrapAndUnwrapSol: true })
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error('Jupiter no pudo preparar el intercambio.' + (detail ? ' ' + detail.slice(0, 300) : ''));
      }
      const payload = await response.json();
      if (!payload.swapTransaction) throw new Error('Jupiter no devolvió una transacción para firmar.');
      transaction = VersionedTransaction.deserialize(Uint8Array.from(atob(payload.swapTransaction), (c) => c.charCodeAt(0)));
    } else {
      throw new Error('No se reconoce la ruta de intercambio. Actualiza la cotización.');
    }

    buttonText.textContent = 'Revisa y firma en tu wallet…';
    const signature = await signSendAndConfirm(transaction, owner);
    $('quoteMessage').textContent = 'Intercambio confirmado';
    showSuccess('La operación se confirmó en Solana.', signature);
    latestQuote = null;
    $('outputAmount').textContent = '0.00';
    amountInput.value = '';
    await loadBalance();
  } catch (error) {
    showError(await getTransactionErrorMessage(error));
  } finally {
    swapInProgress = false;
    refreshButton();
  }
}

swapButton.addEventListener('click', executeSwap);

if (window.solana?.isPhantom || window.phantom?.solana) {
  provider = getProvider();
  provider.on?.('accountChanged', (key) => {
    publicKey = key || null;
    latestQuote = null;
    walletLabel.textContent = publicKey ? shortAddress(publicKey.toString()) : 'Conectar wallet';
    if (publicKey) loadBalance();
    else {
      solBalance = 0;
      $('balance').textContent = 'Conecta tu wallet para ver saldo';
      tokenBalanceLabel.textContent = 'Saldo LCN: —';
    }
    refreshButton();
  });
}
