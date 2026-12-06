import { LCN_MINT } from './config.js';
import { Connection, PublicKey, Transaction, VersionedTransaction } from 'https://esm.sh/@solana/web3.js@1.98.0';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const RPC = 'https://solana-rpc.publicnode.com';
const PUMPPORTAL_TRADE_API = 'https://pumpportal.fun/api/trade-local';
const PUMPPORTAL_ACTIVITY_API = 'https://pumpportal.fun/api/data/coins';
const connection = new Connection(RPC, 'confirmed');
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
  statusIcon.textContent = type === 'success' ? '✓' : '!' ;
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
      if (!response.ok) {
        const detail = (await response.text()).trim();
        throw new Error(detail || `PumpPortal no pudo construir la transacción (HTTP ${response.status}).`);
      }

      const transactionBytes = new Uint8Array(await response.arrayBuffer());
      if (!transactionBytes.length) throw new Error('PumpPortal devolvió una transacción vacía.');
      let transaction;
      try {
        transaction = VersionedTransaction.deserialize(transactionBytes);
      } catch {
        try {
          transaction = Transaction.from(transactionBytes);
        } catch {
          throw new Error('PumpPortal devolvió datos que no son una transacción Solana válida.');
        }
      }

      buttonText.textContent = 'Firma la operación en tu wallet…';
      let signature;
      if (typeof provider.signAndSendTransaction === 'function') {
        const result = await provider.signAndSendTransaction(transaction, {
          preflightCommitment: 'confirmed',
          skipPreflight: false,
          maxRetries: 3
        });
        signature = typeof result === 'string' ? result : result?.signature;
      } else {
        const signed = await provider.signTransaction(transaction);
        buttonText.textContent = 'Enviando a Solana…';
        signature = await connection.sendRawTransaction(signed.serialize(), {
          maxRetries: 3,
          skipPreflight: false,
          preflightCommitment: 'confirmed'
        });
      }
      if (!signature) throw new Error('La wallet no devolvió la firma de la transacción.');

      buttonText.textContent = 'Confirmando en Solana…';
      const confirmation = await connection.confirmTransaction(signature, 'confirmed');
      if (confirmation.value.err) throw new Error('La transacción fue rechazada por Solana: ' + JSON.stringify(confirmation.value.err));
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
    const signed = await provider.signTransaction(transaction);
    buttonText.textContent = 'Enviando a Solana…';
    const signature = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 2, skipPreflight: false });
    await connection.confirmTransaction(signature, 'confirmed');
    $('quoteMessage').textContent = 'Intercambio confirmado';
    showSuccess('La operación se confirmó en la red de Solana.', signature);
    await loadBalance();
    latestQuote = null;
    $('outputAmount').textContent = '0.00';
    amountInput.value = '';
  } catch (error) {
    showError(error?.message || 'No se pudo completar el intercambio.');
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
