const checkoutProducts = document.querySelector("#checkoutProducts");
const checkoutTotals = document.querySelector("#checkoutTotals");
const checkoutContent = document.querySelector("#checkoutContent");
const checkoutEmpty = document.querySelector("#checkoutEmpty");
const recipientForm = document.querySelector("#recipientForm");
const checkoutActionStatus = document.querySelector("#checkoutActionStatus");
const checkoutWhatsAppButton = document.querySelector("#checkoutPaymentButton");
const dokuPaymentResult = document.querySelector("#dokuPaymentResult");
const dokuPaymentTitle = document.querySelector("#dokuPaymentTitle");
const dokuPaymentMessage = document.querySelector("#dokuPaymentMessage");
const dokuPaymentDetail = document.querySelector("#dokuPaymentDetail");
const retryDokuPaymentStatusButton = document.querySelector("#retryDokuPaymentStatus");
const destinationSearchInput = document.querySelector("#shippingDestinationSearch");
const destinationSearchButton = document.querySelector("#searchShippingDestination");
const destinationResults = document.querySelector("#shippingDestinationResults");
const destinationSelectedMessage = document.querySelector("#shippingDestinationSelected");
const loadShippingRatesButton = document.querySelector("#loadShippingRates");
const shippingRateStatus = document.querySelector("#shippingRateStatus");
const shippingRateList = document.querySelector("#shippingRateList");
const checkoutTokenStorageKey = "urbann-attier-checkout-token-v1";
const checkoutFingerprintStorageKey = "urbann-attier-checkout-fingerprint-v1";
const dokuPaymentStatusTokenStorageKey = "urbann-attier-doku-status-token-v1";
const SHIPPING_WEIGHT_PER_PIECE_GRAMS = 500;
const isDokuPaymentReturn = new URLSearchParams(window.location.search).get("payment_return") === "doku";

let selectedDestination = null;
let availableShippingRates = [];
let selectedShippingRate = null;
let destinationSearchCache = new Map();
let checkoutSubtotal = 0;
let allPricesAvailable = false;
let checkoutAuthReady = false;
let checkoutMemberSession = null;
let paymentRetryAvailable = false;
let serverPaymentSummary = null;
let beginCheckoutSent = false;

function escapeCheckoutHtml(value) {
  return window.urbannEscapeHtml(String(value ?? ""));
}

function getItemsWeight(items = UrbannCart.getItems()) {
  return items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0) * SHIPPING_WEIGHT_PER_PIECE_GRAMS;
}

function getCheckoutPayloadSnapshot() {
  const items = UrbannCart.getItems();
  const recipient = recipientForm ? new FormData(recipientForm) : new FormData();
  const customer = {
    name: String(recipient.get("name") || "").trim(),
    phone: String(recipient.get("phone") || "").trim(),
    address: String(recipient.get("address") || "").trim(),
    province: String(recipient.get("province") || "").trim(),
    city: String(recipient.get("city") || "").trim(),
    district: String(recipient.get("district") || "").trim(),
    postal_code: String(recipient.get("postalCode") || "").trim(),
    note: String(recipient.get("note") || "").trim(),
  };
  const cartSnapshot = items.map((item) => ({
    product_id: Number(item.productId),
    mode: item.mode,
    color: item.color,
    size: item.size,
    quantity: Number(item.quantity),
  }));
  return { customer, items: cartSnapshot };
}

function getCheckoutFingerprint() {
  return JSON.stringify({ ...getCheckoutPayloadSnapshot(), memberId: checkoutMemberSession?.user?.id || null });
}

function hasMatchingCheckoutToken() {
  if (!checkoutAuthReady) return false;
  const token = sessionStorage.getItem(checkoutTokenStorageKey);
  const savedFingerprint = sessionStorage.getItem(checkoutFingerprintStorageKey);
  return Boolean(token && savedFingerprint && savedFingerprint === getCheckoutFingerprint());
}

function resetShippingRates(message = "") {
  availableShippingRates = [];
  selectedShippingRate = null;
  serverPaymentSummary = null;
  if (shippingRateList) shippingRateList.innerHTML = "";
  if (shippingRateStatus) shippingRateStatus.textContent = message;
  updateCheckoutSummary();
}

function updateOrderButton() {
  if (!checkoutWhatsAppButton) return;

  const items = UrbannCart.getItems();
  const stockCheck = UrbannCart.validateItems(items);
  const hasPendingCheckout = hasMatchingCheckoutToken();
  const selectedRateMatchesCart = selectedShippingRate
    && selectedShippingRate.weightGrams === getItemsWeight(items);
  const canSubmit = checkoutAuthReady
    && allPricesAvailable
    && Boolean(selectedDestination)
    && Boolean(selectedRateMatchesCart)
    && (stockCheck.ok || hasPendingCheckout);

  checkoutWhatsAppButton.disabled = !canSubmit;
  if (!checkoutAuthReady) {
    checkoutWhatsAppButton.textContent = "Memeriksa akun…";
  } else if (!allPricesAvailable) {
    checkoutWhatsAppButton.textContent = "Harga produk belum lengkap";
  } else if (!selectedDestination) {
    checkoutWhatsAppButton.textContent = "Pilih wilayah tujuan";
  } else if (!selectedRateMatchesCart) {
    checkoutWhatsAppButton.textContent = "Pilih layanan pengiriman";
  } else if (!stockCheck.ok && !hasPendingCheckout) {
    checkoutWhatsAppButton.textContent = "Periksa stok keranjang";
  } else if (paymentRetryAvailable) {
    checkoutWhatsAppButton.textContent = "Pilih metode pembayaran lain";
  } else {
    checkoutWhatsAppButton.textContent = "Bayar sekarang";
  }

  if (!stockCheck.ok) {
    checkoutActionStatus.textContent = hasPendingCheckout
      ? "Checkout sebelumnya mungkin sudah tercatat. Coba lagi dengan data, keranjang, dan pilihan pengiriman yang sama."
      : stockCheck.message;
  } else if (checkoutActionStatus.textContent === stockCheck.message) {
    checkoutActionStatus.textContent = "";
  }
}

function updateCheckoutSummary() {
  const packagingFee = BIAYA_PENGEMASAN == null ? null : Number(BIAYA_PENGEMASAN);
  const selectedFee = selectedShippingRate ? Number(selectedShippingRate.cost) : null;
  const packagingElement = document.querySelector("#checkoutPackagingFee");
  const shippingElement = document.querySelector("#checkoutShippingFee");
  const grandTotalElement = document.querySelector("#checkoutGrandTotal");
  const discountRow = document.querySelector("#checkoutDiscountRow");
  const discountTokensRow = document.querySelector("#checkoutDiscountTokensRow");
  const memberNote = document.querySelector("#checkoutMemberNote");

  if (serverPaymentSummary) {
    discountRow.hidden = !checkoutMemberSession;
    discountTokensRow.hidden = !checkoutMemberSession;
    if (checkoutMemberSession) {
      document.querySelector("#checkoutDiscountLabel").textContent = serverPaymentSummary.discountAmount > 0
        ? `Diskon member ${serverPaymentSummary.discountPercent}% (pesanan ${serverPaymentSummary.discountOrderNumber}/5)`
        : "Diskon member";
      document.querySelector("#checkoutDiscountAmount").textContent = serverPaymentSummary.discountAmount > 0
        ? `−${UrbannCart.formatRupiah(serverPaymentSummary.discountAmount)}`
        : "Tidak berlaku untuk pesanan ini";
      document.querySelector("#checkoutDiscountTokens").textContent = `${serverPaymentSummary.discountTokensRemaining ?? 0} dari 5 pesanan`;
      memberNote.textContent = "Potongan dan sisa kuota telah diverifikasi untuk pesanan ini. Kuota dihitung setelah pembayaran berhasil; pesanan yang masih menunggu pembayaran memegang kuota sementara.";
    }
  } else {
    discountRow.hidden = true;
    discountTokensRow.hidden = true;
    if (memberNote) {
      memberNote.innerHTML = checkoutMemberSession
        ? "Diskon 5% berlaku untuk maksimal lima pesanan harga ecer yang berhasil dibayar. Potongan final dihitung setelah pesanan diverifikasi server."
        : 'Diskon 5% berlaku untuk maksimal lima pesanan harga ecer yang berhasil dibayar. <a href="akun.html?mode=login&amp;return=checkout">Masuk atau daftar</a> untuk mendapatkan diskon member.';
    }
  }

  if (packagingElement) {
    packagingElement.textContent = packagingFee == null
      ? "Akan dikonfirmasi admin"
      : UrbannCart.formatRupiah(packagingFee);
  }
  if (shippingElement) {
    setCheckoutValue(shippingElement, selectedFee == null
      ? "Pilih layanan"
      : UrbannCart.formatRupiah(selectedFee));
  }
  if (grandTotalElement) {
    if (serverPaymentSummary) {
      setCheckoutValue(grandTotalElement, UrbannCart.formatRupiah(serverPaymentSummary.amount));
    } else {
      setCheckoutValue(grandTotalElement, !allPricesAvailable
        ? "Harga belum lengkap"
        : packagingFee == null
          ? "Menunggu biaya pengemasan"
          : selectedFee == null
            ? "Pilih layanan pengiriman"
            : UrbannCart.formatRupiah(checkoutSubtotal + packagingFee + selectedFee));
    }
  }

  updateOrderButton();
}

function setCheckoutValue(element, value) {
  if (element.textContent === value) return;
  element.textContent = value;
  element.classList.remove("checkout-value-updated");
  requestAnimationFrame(() => element.classList.add("checkout-value-updated"));
  element.addEventListener("animationend", () => element.classList.remove("checkout-value-updated"), { once: true });
}

function renderCheckout() {
  serverPaymentSummary = null;
  const items = UrbannCart.getItems();
  UrbannCart.updateBadges();

  if (isDokuPaymentReturn) {
    checkoutContent.hidden = true;
    checkoutEmpty.hidden = true;
    return;
  }

  if (!items.length) {
    checkoutContent.hidden = true;
    checkoutEmpty.hidden = false;
    return;
  }

  checkoutContent.hidden = false;
  checkoutEmpty.hidden = true;
  checkoutSubtotal = 0;
  allPricesAvailable = true;

  checkoutProducts.innerHTML = items.map((item) => {
    const product = UrbannCart.findProduct(item.productId);
    if (!product) {
      allPricesAvailable = false;
      return "";
    }
    const variant = product.varianWarna.find((color) => color.nama === item.color);
    const price = UrbannCart.pricing(product, item);
    const safe = escapeCheckoutHtml;
    const photo = window.urbannSafeImageUrl(variant?.foto || product.varianWarna[0]?.foto || "");
    if (price.subtotal == null) allPricesAvailable = false;
    else checkoutSubtotal += price.subtotal;

    return `
      <article class="checkout-product">
        <img src="${safe(photo)}" alt="${safe(product.nama)}, warna ${safe(item.color)}" />
        <div class="checkout-product-info">
          <h3>${safe(product.nama)}</h3>
          <p>${safe(UrbannCart.description(product, item))}</p>
          <p>${price.label} · ${UrbannCart.formatRupiah(price.unitPrice)} / pcs</p>
        </div>
        <div class="checkout-product-price"><span>${item.quantity} pcs</span><strong>${UrbannCart.formatRupiah(price.subtotal)}</strong></div>
      </article>
    `;
  }).join("");

  checkoutTotals.innerHTML = `
    <p class="checkout-total-row"><span>Jumlah produk</span><strong>${items.reduce((sum, item) => sum + item.quantity, 0)} pcs</strong></p>
    <p class="checkout-total-row"><span>Subtotal produk</span><strong>${allPricesAvailable ? UrbannCart.formatRupiah(checkoutSubtotal) : "Harga belum lengkap"}</strong></p>
  `;

  if (!beginCheckoutSent && allPricesAvailable) {
    const analyticsItems = items
      .map((item) => UrbannCart.analyticsItem(UrbannCart.findProduct(item.productId), item))
      .filter(Boolean);
    if (analyticsItems.length) {
      window.urbannTrack?.("begin_checkout", {
        currency: "IDR",
        value: analyticsItems.reduce((sum, item) => sum + item.price * item.quantity, 0),
        items: analyticsItems,
      });
      beginCheckoutSent = true;
    }
  }

  const currentWeight = getItemsWeight(items);
  document.querySelector("#shippingPackageWeight").textContent =
    `Berat perkiraan: ${currentWeight.toLocaleString("id-ID")} gram (${items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} pcs × 500 gram).`;

  if (selectedShippingRate && selectedShippingRate.weightGrams !== currentWeight) {
    resetShippingRates("Jumlah barang berubah. Periksa tarif pengiriman kembali.");
  } else {
    updateCheckoutSummary();
  }
}

window.URBANN_PRODUCTS_READY.then(renderCheckout);
window.addEventListener("urbann:catalog-updated", renderCheckout);

async function initializeCheckoutMember() {
  const client = window.urbannSupabaseClient;
  if (!client) {
    checkoutAuthReady = true;
    updateOrderButton();
    return;
  }
  try {
    const { data } = await client.auth.getSession();
    checkoutMemberSession = data?.session || null;
    client.auth.onAuthStateChange((_event, session) => {
      checkoutMemberSession = session || null;
      serverPaymentSummary = null;
      updateCheckoutSummary();
    });
  } catch {
    checkoutActionStatus.textContent = "Status akun belum dapat diperiksa. Anda masih bisa berbelanja sebagai tamu.";
    checkoutMemberSession = null;
  } finally {
    checkoutAuthReady = true;
    updateOrderButton();
  }
}
initializeCheckoutMember();

function getCheckoutToken(fingerprint) {
  let token = sessionStorage.getItem(checkoutTokenStorageKey);
  const savedFingerprint = sessionStorage.getItem(checkoutFingerprintStorageKey);
  if (!token || savedFingerprint !== fingerprint) {
    token = globalThis.crypto?.randomUUID?.()
      || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
        const random = Math.random() * 16 | 0;
        return (char === "x" ? random : (random & 0x3 | 0x8)).toString(16);
      });
    sessionStorage.setItem(checkoutTokenStorageKey, token);
    sessionStorage.setItem(checkoutFingerprintStorageKey, fingerprint);
  }
  return { key: checkoutTokenStorageKey, token };
}

async function getVerifiedCheckoutSession(client) {
  const { data, error } = await client.auth.getSession();
  if (error) throw new Error("Status akun belum dapat diperiksa. Muat ulang halaman lalu coba lagi.");
  let session = data?.session || null;
  if (!session) return null;

  const { error: userError } = await client.auth.getUser(session.access_token);
  if (!userError) return session;

  const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
  if (refreshError || !refreshed?.session) {
    throw new Error("Sesi akun sudah kedaluwarsa. Masuk kembali, lalu coba bayar lagi.");
  }
  session = refreshed.session;
  const { error: refreshedUserError } = await client.auth.getUser(session.access_token);
  if (refreshedUserError) throw new Error("Sesi akun belum valid. Keluar, masuk kembali, lalu coba bayar lagi.");
  return session;
}

async function callShippingFunction(payload) {
  const client = window.urbannSupabaseClient;
  if (!client) throw new Error("Koneksi Supabase belum siap. Muat ulang halaman lalu coba lagi.");

  const { data, error } = await client.functions.invoke("shipping-rates", { body: payload });
  if (error) {
    const responseMessage = data?.error || error.message;
    throw new Error(responseMessage || "Layanan cek ongkir belum dapat dihubungi.");
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function setSelectedDestination(location) {
  selectedDestination = location;
  destinationSelectedMessage.textContent = location.label;
  destinationSearchInput.value = location.label;
  destinationResults.hidden = true;

  recipientForm.elements.namedItem("province").value = location.province;
  recipientForm.elements.namedItem("city").value = location.city;
  recipientForm.elements.namedItem("district").value = location.district;
  recipientForm.elements.namedItem("postalCode").value = location.postalCode;
  loadShippingRatesButton.disabled = false;
  resetShippingRates("Wilayah dipilih. Klik “Cek ongkir” untuk melihat layanan yang tersedia.");
}

destinationSearchButton?.addEventListener("click", async () => {
  const query = destinationSearchInput.value.trim();
  if (query.length < 3) {
    destinationResults.hidden = true;
    shippingRateStatus.textContent = "Masukkan nama wilayah atau kode pos minimal 3 karakter.";
    return;
  }

  destinationSearchButton.disabled = true;
  destinationSearchButton.textContent = "Mencari…";
  shippingRateStatus.textContent = "Mencari wilayah tujuan…";
  destinationResults.hidden = true;

  try {
    const cacheKey = query.toLocaleLowerCase("id-ID");
    let result = destinationSearchCache.get(cacheKey);
    if (!result) {
      result = await callShippingFunction({ action: "search-destination", query });
      destinationSearchCache.set(cacheKey, result);
    }

    const locations = Array.isArray(result.locations) ? result.locations : [];
    if (!locations.length) {
      shippingRateStatus.textContent = "Wilayah tidak ditemukan. Coba nama kecamatan, kelurahan, atau kode pos.";
      return;
    }

    destinationResults.innerHTML = locations.map((location, index) => `
      <button class="checkout-location-option" type="button" role="option" aria-selected="false" data-location-index="${index}">
        <strong>${escapeCheckoutHtml(location.label || location.subdistrict)}</strong>
        <span>${escapeCheckoutHtml([location.district, location.city, location.province, location.postalCode].filter(Boolean).join(", "))}</span>
      </button>
    `).join("");
    destinationResults.hidden = false;
    shippingRateStatus.textContent = "Pilih lokasi yang sesuai dengan alamat penerima.";
    destinationResults.dataset.locations = JSON.stringify(locations);
  } catch (error) {
    shippingRateStatus.textContent = `Pencarian wilayah gagal: ${error.message}`;
  } finally {
    destinationSearchButton.disabled = false;
    destinationSearchButton.textContent = "Cari wilayah";
  }
});

destinationResults?.addEventListener("click", (event) => {
  const option = event.target.closest("[data-location-index]");
  if (!option) return;
  const locations = JSON.parse(destinationResults.dataset.locations || "[]");
  const location = locations[Number(option.dataset.locationIndex)];
  if (location) setSelectedDestination(location);
});

destinationSearchInput?.addEventListener("input", () => {
  if (selectedDestination && destinationSearchInput.value.trim() !== selectedDestination.label) {
    selectedDestination = null;
    destinationSelectedMessage.textContent = "";
    destinationResults.hidden = true;
    recipientForm.elements.namedItem("province").value = "";
    recipientForm.elements.namedItem("city").value = "";
    recipientForm.elements.namedItem("district").value = "";
    recipientForm.elements.namedItem("postalCode").value = "";
    loadShippingRatesButton.disabled = true;
    resetShippingRates("Pilih kembali wilayah tujuan untuk menghitung ongkir.");
  }
});

destinationSearchInput?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    destinationSearchButton.click();
  }
});

loadShippingRatesButton?.addEventListener("click", async () => {
  if (!selectedDestination) {
    shippingRateStatus.textContent = "Cari dan pilih wilayah tujuan terlebih dahulu.";
    return;
  }

  const weightGrams = getItemsWeight();
  loadShippingRatesButton.disabled = true;
  loadShippingRatesButton.textContent = "Menghitung tarif…";
  resetShippingRates("Meminta tarif dari RajaOngkir…");

  try {
    const result = await callShippingFunction({
      action: "rates",
      destinationId: selectedDestination.id,
      weightGrams,
    });
    availableShippingRates = Array.isArray(result.rates) ? result.rates : [];
    if (!availableShippingRates.length) {
      shippingRateStatus.textContent = "Belum ada layanan kurir untuk rute ini. Coba wilayah tujuan lain atau hubungi admin.";
      return;
    }

    shippingRateList.innerHTML = availableShippingRates.map((rate, index) => `
      <label class="checkout-rate-option">
        <input type="radio" name="shippingRate" value="${index}" />
        <span class="checkout-rate-details">
          <strong>${escapeCheckoutHtml(rate.courier)} ${escapeCheckoutHtml(rate.service)}</strong>
          <small>${escapeCheckoutHtml(rate.description)}${rate.estimate ? ` · Estimasi ${escapeCheckoutHtml(rate.estimate)}` : ""}</small>
        </span>
        <strong class="checkout-rate-cost">${UrbannCart.formatRupiah(rate.cost)}</strong>
      </label>
    `).join("");
    shippingRateStatus.textContent = `Tarif ditemukan untuk berat ${weightGrams.toLocaleString("id-ID")} gram. Pilih salah satu layanan.`;
  } catch (error) {
    shippingRateStatus.textContent = `Tarif belum dapat dimuat: ${error.message}`;
  } finally {
    loadShippingRatesButton.disabled = !selectedDestination;
    loadShippingRatesButton.textContent = "Cek ongkir lagi";
  }
});

shippingRateList?.addEventListener("change", (event) => {
  if (event.target.name !== "shippingRate") return;
  const rate = availableShippingRates[Number(event.target.value)];
  if (!rate || !Number.isFinite(Number(rate.cost))) return;

  selectedShippingRate = {
    ...rate,
    cost: Number(rate.cost),
    weightGrams: getItemsWeight(),
  };
  serverPaymentSummary = null;
  updateCheckoutSummary();
});

async function getFunctionErrorMessage(error, fallback = "Pembayaran belum dapat disiapkan.") {
  const response = error?.context;
  if (response && typeof response.clone === "function") {
    try {
      const payload = await response.clone().json();
      if (typeof payload?.error === "string" && payload.error.trim()) return payload.error;
      if (typeof payload?.message === "string" && payload.message.trim()) return payload.message;
    } catch {
      // Use the SDK message when the response is not JSON.
    }
  }
  return error?.message || fallback;
}

recipientForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  checkoutActionStatus.textContent = "";

  if (!selectedDestination || !selectedShippingRate) {
    checkoutActionStatus.textContent = "Pilih wilayah tujuan dan layanan pengiriman sebelum melanjutkan.";
    return;
  }

  const items = UrbannCart.getItems();
  const stockCheck = UrbannCart.validateItems(items);
  if (!items.length) {
    checkoutActionStatus.textContent = "Keranjang kosong. Tambahkan produk sebelum melanjutkan checkout.";
    return;
  }
  if (selectedShippingRate.weightGrams !== getItemsWeight(items)) {
    resetShippingRates("Jumlah barang berubah. Periksa tarif pengiriman kembali.");
    checkoutActionStatus.textContent = "Berat paket berubah. Silakan hitung ulang ongkir.";
    return;
  }

  const { customer, items: cartSnapshot } = getCheckoutPayloadSnapshot();
  if (!customer.province || !customer.city || !customer.district || !customer.postal_code) {
    checkoutActionStatus.textContent = "Pilih wilayah tujuan dari hasil pencarian RajaOngkir terlebih dahulu.";
    return;
  }
  const client = window.urbannSupabaseClient;
  if (!client) {
    checkoutActionStatus.textContent = "Koneksi Supabase belum siap. Muat ulang halaman lalu coba lagi.";
    return;
  }
  try {
    checkoutMemberSession = await getVerifiedCheckoutSession(client);
  } catch (error) {
    checkoutActionStatus.textContent = error.message;
    return;
  }
  const affiliateAttributionToken = await window.urbannGetAffiliateAttributionToken?.() || null;
  const fingerprint = JSON.stringify({ customer, items: cartSnapshot, memberId: checkoutMemberSession?.user?.id || null, affiliateAttributionToken });
  const hasPendingCheckout = sessionStorage.getItem(checkoutTokenStorageKey)
    && sessionStorage.getItem(checkoutFingerprintStorageKey) === fingerprint;
  if (!stockCheck.ok && !hasPendingCheckout) {
    checkoutActionStatus.textContent = stockCheck.message;
    return;
  }
  const { token } = getCheckoutToken(fingerprint);

  checkoutWhatsAppButton.disabled = true;
  paymentRetryAvailable = false;
  checkoutWhatsAppButton.textContent = "Menyiapkan pembayaran…";
  checkoutActionStatus.textContent = "Memeriksa stok, harga, dan tarif pengiriman di server.";

  try {
    try {
      const analyticsContext = await window.urbannGetAnalyticsContext?.();
      if (analyticsContext?.clientId && analyticsContext?.sessionId) {
        const { error: analyticsError } = await client.functions.invoke("capture-ga4-checkout", {
          body: { checkoutToken: token, ...analyticsContext },
        });
        if (analyticsError) console.warn("GA4 checkout context could not be saved.", analyticsError.message);
      }
    } catch (analyticsError) {
      console.warn("GA4 checkout context could not be saved.", analyticsError);
    }

    const { data, error } = await client.functions.invoke("create-doku-payment", {
      body: {
        checkoutToken: token,
        memberAccessToken: checkoutMemberSession?.access_token || null,
        affiliateAttributionToken,
        customer,
        items: cartSnapshot,
        shipping: {
          destinationId: selectedDestination.id,
          weightGrams: selectedShippingRate.weightGrams,
          code: selectedShippingRate.code,
          service: selectedShippingRate.service,
        },
      },
    });
    if (error) throw new Error(data?.error || await getFunctionErrorMessage(error));
    if (data?.error || !data?.paymentUrl || !data?.orderNumber) {
      throw new Error(data?.error || "Respons pembayaran tidak lengkap.");
    }
    sessionStorage.setItem(dokuPaymentStatusTokenStorageKey, token);

    serverPaymentSummary = {
      amount: Number(data.amount),
      discountAmount: Number(data.discountAmount || 0),
      discountPercent: Number(data.discountPercent || 0),
      discountOrderNumber: data.discountOrderNumber,
      discountTokensRemaining: data.discountTokensRemaining,
    };
    updateCheckoutSummary();

    checkoutActionStatus.textContent = `Pesanan ${data.orderNumber} dibuat dengan total ${data.formattedAmount}. Mengalihkan ke halaman pembayaran DOKU.`;
    window.location.assign(data.paymentUrl);
  } catch (error) {
    checkoutActionStatus.textContent = `Pembayaran belum dapat dibuka: ${error.message || "Terjadi kesalahan."}`;
  } finally {
    updateOrderButton();
  }
});

recipientForm?.addEventListener("input", () => {
  serverPaymentSummary = null;
  updateCheckoutSummary();
});

async function requestDokuPaymentStatus() {
  const checkoutToken = sessionStorage.getItem(dokuPaymentStatusTokenStorageKey)
    || sessionStorage.getItem(checkoutTokenStorageKey)
    || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(checkoutToken)) {
    throw new Error("Sesi pembayaran ini tidak ditemukan di browser. Jika Anda sudah membayar, hubungi admin dan sertakan nomor pesanan.");
  }

  const client = window.urbannSupabaseClient;
  if (!client) throw new Error("Koneksi status pembayaran belum tersedia. Periksa kembali beberapa saat lagi.");
  const { data, error } = await client.functions.invoke("get-doku-payment-status", {
    body: { checkoutToken },
  });
  if (error) throw new Error(data?.error || await getFunctionErrorMessage(error));
  if (data?.error || !data?.orderNumber || !data?.paymentStatus) {
    throw new Error(data?.error || "Status pesanan belum dapat dibaca.");
  }
  return data;
}

function showDokuPaymentStatus(data) {
  const orderNumber = String(data.orderNumber);
  const paymentStatus = String(data.paymentStatus);
  const orderStatus = String(data.orderStatus || "");
  retryDokuPaymentStatusButton.hidden = true;
  const amount = Number(data.amount);
  const amountLabel = Number.isSafeInteger(amount) && amount >= 0 ? ` · Total: ${UrbannCart.formatRupiah(amount)}` : "";
  dokuPaymentDetail.textContent = `Nomor pesanan: ${orderNumber}${amountLabel}`;

  if (paymentStatus === "paid" && orderStatus === "cancelled") {
    dokuPaymentTitle.textContent = "Pembayaran terkonfirmasi, pesanan dibatalkan";
    dokuPaymentMessage.textContent = "Catatan pembayaran menunjukkan dana telah diterima, tetapi pesanan ini dibatalkan. Hubungi admin sebelum membuat pesanan baru.";
    sessionStorage.removeItem(checkoutTokenStorageKey);
    sessionStorage.removeItem(checkoutFingerprintStorageKey);
    UrbannCart.clear();
    return true;
  }
  if (paymentStatus === "paid") {
    dokuPaymentTitle.textContent = "Pembayaran berhasil";
    dokuPaymentMessage.textContent = "DOKU telah mengonfirmasi pembayaran. Pesanan Anda tercatat lunas dan akan diproses oleh admin.";
    sessionStorage.removeItem(checkoutTokenStorageKey);
    sessionStorage.removeItem(checkoutFingerprintStorageKey);
    UrbannCart.clear();
    return true;
  }
  if (paymentStatus === "rejected" || paymentStatus === "refunded") {
    dokuPaymentTitle.textContent = paymentStatus === "refunded" ? "Dana telah dikembalikan" : "Pembayaran belum berhasil";
    dokuPaymentMessage.textContent = paymentStatus === "refunded"
      ? "Catatan pesanan menunjukkan dana telah dikembalikan. Hubungi admin jika Anda masih memiliki pertanyaan."
      : "DOKU melaporkan pembayaran gagal atau kedaluwarsa. Jika saldo Anda sudah terpotong, jangan membayar ulang; hubungi admin.";
    sessionStorage.removeItem(checkoutTokenStorageKey);
    sessionStorage.removeItem(checkoutFingerprintStorageKey);
    return true;
  }

  dokuPaymentTitle.textContent = "Menunggu konfirmasi pembayaran";
  dokuPaymentMessage.textContent = "Belum ada konfirmasi final dari DOKU. Status akan diperbarui setelah notifikasi pembayaran diterima. Jika Anda sudah membayar, jangan membayar ulang.";
  return false;
}

async function checkDokuPaymentStatus({ retry = false } = {}) {
  if (!isDokuPaymentReturn) return;
  dokuPaymentResult.hidden = false;
  dokuPaymentTitle.textContent = "Memeriksa pembayaran";
  dokuPaymentMessage.textContent = "Kami sedang meminta status terbaru dari server.";
  dokuPaymentDetail.textContent = "";
  retryDokuPaymentStatusButton.hidden = true;
  retryDokuPaymentStatusButton.disabled = true;

  const attempts = retry ? 1 : 8;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const data = await requestDokuPaymentStatus();
      if (showDokuPaymentStatus(data)) return;
      if (attempt < attempts - 1) await new Promise((resolve) => window.setTimeout(resolve, 3000));
    } catch (error) {
      dokuPaymentTitle.textContent = "Status belum dapat diperiksa";
      dokuPaymentMessage.textContent = error.message || "Koneksi status pembayaran bermasalah.";
      break;
    }
  }

  retryDokuPaymentStatusButton.hidden = false;
  retryDokuPaymentStatusButton.disabled = false;
}

retryDokuPaymentStatusButton?.addEventListener("click", () => checkDokuPaymentStatus({ retry: true }));
if (isDokuPaymentReturn) {
  dokuPaymentResult.hidden = false;
  checkoutContent.hidden = true;
  checkoutEmpty.hidden = true;
  checkDokuPaymentStatus();
}
