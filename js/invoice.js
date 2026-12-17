/* ============================================================
   Invoice generator engine — invoice-generator.com.au
   Reads per-page defaults from window.INVOICE_CONFIG.
   ============================================================ */

(function () {
  "use strict";

  var CFG = Object.assign({
    storageKey: "invoice-generator-data",
    currency: "AUD",
    docTitle: "INVOICE",
    taxLabel: "Tax",
    taxRate: 0,
    taxInclusive: false,
    showAbn: false,
    numberPrefix: "INV-"
  }, window.INVOICE_CONFIG || {});

  var CURRENCIES = [
    ["AUD", "$", "Australian Dollar"],
    ["USD", "$", "US Dollar"],
    ["EUR", "€", "Euro"],
    ["GBP", "£", "British Pound"],
    ["NZD", "$", "New Zealand Dollar"],
    ["CAD", "$", "Canadian Dollar"],
    ["SGD", "$", "Singapore Dollar"],
    ["JPY", "¥", "Japanese Yen"],
    ["INR", "Rs ", "Indian Rupee"],
    ["ZAR", "R ", "South African Rand"],
    ["HKD", "$", "Hong Kong Dollar"],
    ["CHF", "CHF ", "Swiss Franc"],
    ["AED", "AED ", "UAE Dirham"],
    ["PHP", "PHP ", "Philippine Peso"],
    ["FJD", "$", "Fijian Dollar"]
  ];

  var ZERO_DECIMAL = { JPY: true };

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var logoDataUrl = null;
  var saveTimer = null;
  var quoteBeforeConversion = null;

  /* ---------- helpers ---------- */

  function currencySymbol(code) {
    for (var i = 0; i < CURRENCIES.length; i++) {
      if (CURRENCIES[i][0] === code) return CURRENCIES[i][1];
    }
    return code + " ";
  }

  function money(n) {
    var code = $("#currency").value;
    var decimals = ZERO_DECIMAL[code] ? 0 : 2;
    var fixed = Math.abs(n).toFixed(decimals);
    var parts = fixed.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    var out = currencySymbol(code) + parts.join(".");
    return (n < 0 ? "−" : "") + out;
  }

  function num(v) {
    var n = parseFloat(String(v).replace(/,/g, ""));
    return isFinite(n) ? n : 0;
  }

  function todayISO(offsetDays) {
    var d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function formatDate(iso) {
    if (!iso) return "";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return parseInt(parts[2], 10) + " " + months[parseInt(parts[1], 10) - 1] + " " + parts[0];
  }

  /* ---------- line items ---------- */

  function addItemRow(item) {
    item = item || { desc: "", qty: 1, rate: "" };
    var tbody = $("#items-body");
    var tr = document.createElement("tr");
    tr.innerHTML =
      '<td><input type="text" class="i-desc" placeholder="Description of service or product" aria-label="Item description"></td>' +
      '<td class="col-qty"><input type="number" class="i-qty" min="0" step="any" aria-label="Quantity"></td>' +
      '<td class="col-rate"><input type="number" class="i-rate" min="0" step="any" placeholder="0.00" aria-label="Rate"></td>' +
      '<td class="col-amount i-amount">' + money(0) + "</td>" +
      '<td class="col-del"><button type="button" class="row-del" title="Remove line" aria-label="Remove line">×</button></td>';
    tr.querySelector(".i-desc").value = item.desc;
    tr.querySelector(".i-qty").value = item.qty;
    tr.querySelector(".i-rate").value = item.rate;
    tr.querySelector(".row-del").addEventListener("click", function () {
      tr.remove();
      if (!$("#items-body").children.length) addItemRow();
      recalc();
    });
    tbody.appendChild(tr);
  }

  function getItems() {
    return $$("#items-body tr").map(function (tr) {
      return {
        desc: tr.querySelector(".i-desc").value,
        qty: tr.querySelector(".i-qty").value,
        rate: tr.querySelector(".i-rate").value
      };
    });
  }

  /* ---------- totals ---------- */

  function computeTotals() {
    var subtotal = 0;
    $$("#items-body tr").forEach(function (tr) {
      var amount = num(tr.querySelector(".i-qty").value) * num(tr.querySelector(".i-rate").value);
      tr.querySelector(".i-amount").textContent = money(amount);
      subtotal += amount;
    });

    var discountValue = num($("#discount-value").value);
    var discountType = $("#discount-type").value;
    var discount = discountType === "percent" ? subtotal * discountValue / 100 : discountValue;
    if (discount > subtotal) discount = subtotal;

    var taxable = subtotal - discount;
    var rate = num($("#tax-rate").value) / 100;
    var inclusive = $("#tax-inclusive").checked;
    var tax, total;
    var shipping = num($("#shipping").value);

    if (inclusive) {
      tax = rate > 0 ? taxable - taxable / (1 + rate) : 0;
      total = taxable + shipping;
    } else {
      tax = taxable * rate;
      total = taxable + tax + shipping;
    }

    var paid = num($("#amount-paid").value);
    var balance = total - paid;

    return {
      subtotal: subtotal, discount: discount, tax: tax, shipping: shipping,
      total: total, paid: paid, balance: balance, inclusive: inclusive,
      rate: num($("#tax-rate").value), discountType: discountType, discountValue: discountValue
    };
  }

  function recalc() {
    var t = computeTotals();
    $("#v-subtotal").textContent = money(t.subtotal);
    $("#v-discount").textContent = t.discount ? "−" + money(t.discount) : money(0);
    $("#v-tax").textContent = money(t.tax);
    $("#v-shipping").textContent = money(t.shipping);
    $("#v-total").textContent = money(t.total);
    $("#v-balance").textContent = money(t.balance);
    $("#tax-mode-note").textContent = t.inclusive ? "(included in prices)" : "";
    if (CFG.atoChecklist) updateAtoChecklist(t);
    scheduleSave();
  }

  /* ---------- ATO tax invoice compliance checklist (AU page) ---------- */

  function setCheck(id, state, note) {
    var li = document.getElementById(id);
    if (!li) return;
    li.classList.remove("ok", "todo", "na");
    li.classList.add(state);
    var noteEl = li.querySelector(".check-note");
    if (noteEl) noteEl.textContent = note || "";
  }

  function validAbn(value) {
    var digits = value.replace(/\s+/g, "");
    if (!/^\d{11}$/.test(digits)) return false;
    var weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
    var sum = 0;
    for (var i = 0; i < 11; i++) {
      sum += (Number(digits[i]) - (i === 0 ? 1 : 0)) * weights[i];
    }
    return sum % 89 === 0;
  }

  function updateAtoChecklist(t) {
    var title = ($("#doc-title").value || "").toLowerCase();
    setCheck("ck-title", title.indexOf("tax invoice") !== -1 ? "ok" : "todo");

    setCheck("ck-seller", $("#from-name").value.trim() ? "ok" : "todo");

    var abn = ($("#abn").value || "").replace(/\s+/g, "");
    setCheck("ck-abn", validAbn(abn) ? "ok" : "todo",
      abn && !validAbn(abn) ? "Enter a valid 11-digit ABN" : "");

    setCheck("ck-date", $("#issue-date").value ? "ok" : "todo");

    var hasItem = $$("#items-body tr").some(function (tr) {
      return tr.querySelector(".i-desc").value.trim() &&
        num(tr.querySelector(".i-qty").value) * num(tr.querySelector(".i-rate").value) > 0;
    });
    setCheck("ck-items", hasItem ? "ok" : "todo");

    var gstShown = t.rate === 10 && t.tax > 0;
    setCheck("ck-gst", gstShown ? "ok" : "todo",
      gstShown ? (t.inclusive ? "Included in prices" : "") : "Use 10% for taxable sales if GST-registered");

    if (t.total >= 1000) {
      setCheck("ck-buyer", $("#to-name").value.trim() ? "ok" : "todo",
        "Required — this invoice is $1,000 or more");
    } else {
      setCheck("ck-buyer", "na", "Only required for invoices of $1,000+");
    }
  }

  /* ---------- persistence ---------- */

  function collectState() {
    return {
      logo: logoDataUrl,
      docTitle: $("#doc-title").value,
      number: $("#inv-number").value,
      fromName: $("#from-name").value,
      fromDetails: $("#from-details").value,
      abn: CFG.showAbn ? $("#abn").value : "",
      toName: $("#to-name").value,
      toDetails: $("#to-details").value,
      issueDate: $("#issue-date").value,
      dueDate: $("#due-date").value,
      reference: $("#reference").value,
      items: getItems(),
      notes: $("#notes").value,
      terms: $("#terms").value,
      payDetails: $("#pay-details").value,
      discountValue: $("#discount-value").value,
      discountType: $("#discount-type").value,
      taxLabel: $("#tax-label").value,
      taxRate: $("#tax-rate").value,
      taxInclusive: $("#tax-inclusive").checked,
      shipping: $("#shipping").value,
      amountPaid: $("#amount-paid").value,
      currency: $("#currency").value
    };
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(CFG.storageKey, JSON.stringify(collectState()));
        var note = $("#autosave-note");
        if (note) note.textContent = "Saved automatically in your browser";
      } catch (e) { /* storage full or blocked — non-fatal */ }
    }, 400);
  }

  function restoreState() {
    var raw = null;
    try { raw = localStorage.getItem(CFG.storageKey); } catch (e) {}
    if (!raw) return false;
    var s;
    try { s = JSON.parse(raw); } catch (e) { return false; }

    return applyState(s);
  }

  function applyState(s) {

    if (s.logo) setLogo(s.logo);
    $("#doc-title").value = s.docTitle || CFG.docTitle;
    $("#inv-number").value = s.number || CFG.numberPrefix + "0001";
    $("#from-name").value = s.fromName || "";
    $("#from-details").value = s.fromDetails || "";
    if (CFG.showAbn) $("#abn").value = s.abn || "";
    $("#to-name").value = s.toName || "";
    $("#to-details").value = s.toDetails || "";
    $("#issue-date").value = s.issueDate || todayISO();
    $("#due-date").value = s.dueDate || "";
    $("#reference").value = s.reference || "";
    $("#notes").value = s.notes || "";
    $("#terms").value = s.terms || "";
    $("#pay-details").value = s.payDetails || "";
    $("#discount-value").value = s.discountValue || "";
    $("#discount-type").value = s.discountType || "percent";
    $("#tax-label").value = s.taxLabel || CFG.taxLabel;
    $("#tax-rate").value = (s.taxRate !== undefined && s.taxRate !== "") ? s.taxRate : CFG.taxRate;
    $("#tax-inclusive").checked = !!s.taxInclusive;
    $("#shipping").value = s.shipping || "";
    $("#amount-paid").value = s.amountPaid || "";
    if (s.currency) $("#currency").value = s.currency;

    $("#items-body").innerHTML = "";
    (s.items && s.items.length ? s.items : [null]).forEach(function (it) { addItemRow(it || undefined); });
    return true;
  }

  function nextInvoiceNumber(current) {
    var m = String(current || "").match(/^(.*?)(\d+)\s*$/);
    if (!m) return CFG.numberPrefix + "0001";
    var next = String(parseInt(m[2], 10) + 1);
    while (next.length < m[2].length) next = "0" + next;
    return m[1] + next;
  }

  function newInvoice() {
    var keepNumber = nextInvoiceNumber($("#inv-number").value);
    $("#inv-number").value = keepNumber;
    $("#to-name").value = "";
    $("#to-details").value = "";
    $("#issue-date").value = todayISO();
    $("#due-date").value = "";
    $("#reference").value = "";
    $("#discount-value").value = "";
    $("#shipping").value = "";
    $("#amount-paid").value = "";
    $("#items-body").innerHTML = "";
    addItemRow();
    recalc();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------- logo ---------- */

  function setLogo(dataUrl) {
    logoDataUrl = dataUrl;
    var drop = $("#logo-drop");
    var img = $("#logo-img");
    img.src = dataUrl;
    drop.classList.add("has-logo");
  }

  function clearLogo() {
    logoDataUrl = null;
    $("#logo-img").removeAttribute("src");
    $("#logo-drop").classList.remove("has-logo");
    scheduleSave();
  }

  function handleLogoFile(file) {
    if (!file || !/^image\//.test(file.type)) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      // downscale large images so localStorage + PDF stay small
      var image = new Image();
      image.onload = function () {
        var max = 600;
        var scale = Math.min(1, max / Math.max(image.width, image.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        setLogo(canvas.toDataURL("image/png"));
        scheduleSave();
      };
      image.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  /* ---------- PDF ---------- */

  function downloadPDF() {
    var jsPDFCtor = window.jspdf && window.jspdf.jsPDF;
    if (!jsPDFCtor) { window.print(); return; }

    var t = computeTotals();
    // helvetica has no U+2212 minus — swap for ASCII hyphen in PDF text
    var pmoney = function (v) { return money(v).replace(/−/g, "-"); };
    var doc = new jsPDFCtor({ unit: "mm", format: "a4" });
    var PW = 210, MARGIN = 16, RIGHT = PW - MARGIN;
    var y = 18;
    var accent = [16, 113, 90];
    var ink = [23, 37, 46];
    var soft = [90, 105, 115];
    var faint = [150, 162, 170];

    function checkPage(needed) {
      if (y + needed > 282) { doc.addPage(); y = 18; }
    }

    function splitText(text, width) {
      return doc.splitTextToSize(String(text || ""), width);
    }

    /* header: logo + title */
    var headerBottom = y;
    if (logoDataUrl) {
      try {
        var props = doc.getImageProperties(logoDataUrl);
        var maxW = 52, maxH = 24;
        var s = Math.min(maxW / props.width, maxH / props.height);
        var w = props.width * s, h = props.height * s;
        doc.addImage(logoDataUrl, "PNG", MARGIN, y, w, h);
        headerBottom = Math.max(headerBottom, y + h);
      } catch (e) { /* bad image data — skip logo */ }
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(26);
    doc.setTextColor(ink[0], ink[1], ink[2]);
    doc.text(($("#doc-title").value || "INVOICE").toUpperCase(), RIGHT, y + 8, { align: "right" });
    doc.setFontSize(11);
    doc.setTextColor(soft[0], soft[1], soft[2]);
    doc.setFont("helvetica", "normal");
    doc.text("# " + ($("#inv-number").value || ""), RIGHT, y + 15, { align: "right" });
    headerBottom = Math.max(headerBottom, y + 15);

    y = headerBottom + 12;

    /* from / to / meta */
    function block(label, name, details, x, width) {
      var startY = y;
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(faint[0], faint[1], faint[2]);
      doc.text(label.toUpperCase(), x, startY);
      var yy = startY + 5;
      doc.setFontSize(10.5);
      doc.setTextColor(ink[0], ink[1], ink[2]);
      if (name) {
        doc.text(splitText(name, width), x, yy);
        yy += splitText(name, width).length * 4.6 + 0.8;
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(soft[0], soft[1], soft[2]);
      if (details) {
        var lines = splitText(details, width);
        doc.text(lines, x, yy);
        yy += lines.length * 4.4;
      }
      return yy;
    }

    var colW = 58;
    var fromDetails = $("#from-details").value;
    if (CFG.showAbn && $("#abn").value.trim()) {
      fromDetails = "ABN: " + $("#abn").value.trim() + (fromDetails ? "\n" + fromDetails : "");
    }
    var y1 = block("From", $("#from-name").value, fromDetails, MARGIN, colW);
    var y2 = block("Bill To", $("#to-name").value, $("#to-details").value, MARGIN + colW + 10, colW);

    /* meta block right */
    var metaX = RIGHT - 52;
    var metaY = y;
    function metaRow(label, value) {
      if (!value) return;
      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(faint[0], faint[1], faint[2]);
      doc.text(label, metaX, metaY);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(ink[0], ink[1], ink[2]);
      doc.text(String(value), RIGHT, metaY, { align: "right" });
      metaY += 5.4;
    }
    metaRow("Issue date", formatDate($("#issue-date").value));
    metaRow(CFG.docTitle === "QUOTE" && $("#doc-title").value.trim().toUpperCase() === "QUOTE" ? "Valid until" : "Due date", formatDate($("#due-date").value));
    metaRow("Reference", $("#reference").value);

    y = Math.max(y1, y2, metaY) + 8;

    /* items table */
    var qtyX = 132, rateX = 158, amtX = RIGHT;
    var descW = qtyX - MARGIN - 8;

    function tableHead() {
      doc.setFillColor(ink[0], ink[1], ink[2]);
      doc.roundedRect(MARGIN, y, PW - MARGIN * 2, 8, 1.2, 1.2, "F");
      doc.setFontSize(8.5);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(255, 255, 255);
      doc.text("DESCRIPTION", MARGIN + 3, y + 5.4);
      doc.text("QTY", qtyX, y + 5.4, { align: "right" });
      doc.text("RATE", rateX, y + 5.4, { align: "right" });
      doc.text("AMOUNT", amtX - 3, y + 5.4, { align: "right" });
      y += 12;
    }

    tableHead();

    $$("#items-body tr").forEach(function (tr) {
      var desc = tr.querySelector(".i-desc").value;
      var qty = tr.querySelector(".i-qty").value;
      var rate = num(tr.querySelector(".i-rate").value);
      var amount = num(qty) * rate;
      if (!desc && !amount) return;
      var lines = splitText(desc || "—", descW);
      var rowH = Math.max(lines.length * 4.4, 5);
      checkPage(rowH + 6);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(ink[0], ink[1], ink[2]);
      doc.text(lines, MARGIN + 3, y);
      doc.setTextColor(soft[0], soft[1], soft[2]);
      doc.text(String(qty || 0), qtyX, y, { align: "right" });
      doc.text(pmoney(rate), rateX, y, { align: "right" });
      doc.setTextColor(ink[0], ink[1], ink[2]);
      doc.text(pmoney(amount), amtX - 3, y, { align: "right" });
      y += rowH + 2.5;
      doc.setDrawColor(232, 238, 241);
      doc.setLineWidth(0.2);
      doc.line(MARGIN, y - 1.2, RIGHT, y - 1.2);
      y += 2.5;
    });

    y += 4;
    checkPage(70);

    /* totals right, notes left */
    var totalsX = 128, totalsRight = RIGHT;
    var ty = y;

    function totalRow(label, value, opts) {
      opts = opts || {};
      doc.setFontSize(opts.big ? 11.5 : 9.5);
      doc.setFont("helvetica", opts.big ? "bold" : "normal");
      var c = opts.big ? ink : soft;
      doc.setTextColor(c[0], c[1], c[2]);
      doc.text(label, totalsX, ty);
      doc.setFont("helvetica", "bold");
      if (opts.accent) doc.setTextColor(accent[0], accent[1], accent[2]);
      else doc.setTextColor(ink[0], ink[1], ink[2]);
      doc.text(value, totalsRight, ty, { align: "right" });
      ty += opts.big ? 8 : 6;
    }

    totalRow("Subtotal", pmoney(t.subtotal));
    if (t.discount > 0) {
      totalRow("Discount" + (t.discountType === "percent" ? " (" + t.discountValue + "%)" : ""), "-" + pmoney(t.discount));
    }
    var taxLabel = ($("#tax-label").value || "Tax") + (t.rate ? " (" + t.rate + "%" + (t.inclusive ? " incl." : "") + ")" : "");
    if (t.tax > 0 || t.rate > 0) totalRow(taxLabel, pmoney(t.tax));
    if (t.shipping > 0) totalRow("Shipping", pmoney(t.shipping));

    doc.setDrawColor(ink[0], ink[1], ink[2]);
    doc.setLineWidth(0.5);
    doc.line(totalsX, ty - 2.5, totalsRight, ty - 2.5);
    ty += 2;
    totalRow("Total", pmoney(t.total), { big: true });
    if (t.paid > 0) {
      totalRow("Amount paid", "-" + pmoney(t.paid));
      totalRow("Balance due", pmoney(t.balance), { big: true, accent: true });
    }

    /* notes / terms / payment details on the left */
    var ny = y;
    function noteBlock(label, text) {
      if (!text || !text.trim()) return;
      var lines = splitText(text, 100);
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(faint[0], faint[1], faint[2]);
      doc.text(label.toUpperCase(), MARGIN, ny);
      ny += 4.6;
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(soft[0], soft[1], soft[2]);
      doc.text(lines, MARGIN, ny);
      ny += lines.length * 4.2 + 6;
    }
    noteBlock("Payment details", $("#pay-details").value);
    noteBlock("Notes", $("#notes").value);
    noteBlock("Terms", $("#terms").value);

    /* footer */
    var pages = doc.getNumberOfPages();
    for (var p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFontSize(8);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(faint[0], faint[1], faint[2]);
      doc.text("Created free with invoice-generator.com.au", MARGIN, 291);
      if (pages > 1) doc.text("Page " + p + " of " + pages, RIGHT, 291, { align: "right" });
    }

    var numPart = ($("#inv-number").value || "invoice").replace(/[^\w\-]+/g, "-");
    doc.save("Invoice-" + numPart + ".pdf");

    track("invoice_pdf_download", { page: CFG.storageKey });
    showSonicToast(t);
  }

  /* ---------- InvoiceSonic Draft Handoff & Funnel ---------- */

  var SONIC_TRY_URL = "https://invoicesonic.com/try";
  var SONIC_HANDOFF_API = "https://invoicesonic.com/api/public/handoff";
  var SONIC_IOS_URL = "https://apps.apple.com/app/id6790073334";
  var IS_IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function sonicLink(placement) {
    return SONIC_TRY_URL + "?utm_source=invoice-generator.com.au&utm_medium=referral&utm_campaign=" + encodeURIComponent(placement);
  }

  function track(name, params) {
    if (typeof window.gtag === "function") window.gtag("event", name, params || {});
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function extractEmail(text) {
    var m = String(text || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return m ? m[0].trim() : "";
  }

  function extractPhone(text) {
    var m = String(text || "").match(/(?:\+?61|0)[2-478](?:[\s\-]?\d){8}/);
    return m ? m[0].trim() : "";
  }

  function extractAbnFromText(text) {
    var m = String(text || "").match(/ABN[:\s#-]*(\d{2}\s?\d{3}\s?\d{3}\s?\d{3})/i);
    return m ? m[1].replace(/\s+/g, " ").trim() : "";
  }

  function parsePaymentDetails(raw) {
    var text = String(raw || "");
    var bsbMatch = text.match(/BSB[:\s#-]*(\d{3}[\s-]?\d{3})/i) || text.match(/\b(\d{3}-\d{3})\b/);
    var accMatch = text.match(/(?:Acc(?:ount)?(?:\s*No\.?|\s*Number|\s*#)?|Acct)[:\s#-]*(\d[\d\s-]{4,14})/i);
    var payIdMatch = text.match(/Pay\s*ID[:\s#-]*([^\n,;]+)/i);
    var accNameMatch = text.match(/Account\s*Name[:\s#-]*([^\n,;]+)/i);
    return {
      bsb: bsbMatch ? bsbMatch[1].replace(/\s+/g, "-") : "",
      accountNumber: accMatch ? accMatch[1].replace(/\s+/g, "").trim() : "",
      payid: payIdMatch ? payIdMatch[1].trim() : "",
      accountName: accNameMatch ? accNameMatch[1].trim() : ""
    };
  }

  function encodeBase64Url(obj) {
    try {
      var json = JSON.stringify(obj);
      var bytes = unescape(encodeURIComponent(json));
      return btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    } catch (e) {
      return "";
    }
  }

  function buildHandoffPayload(campaign, intent) {
    var s = collectState();
    var pay = parsePaymentDetails(s.payDetails);
    var abnVal = (s.abn || "").trim() || extractAbnFromText(s.fromDetails);
    var items = (s.items || []).map(function (it) {
      return {
        description: (it.desc || "").trim(),
        quantity: num(it.qty) || 1,
        unitPrice: num(it.rate) || 0
      };
    }).filter(function (it) { return it.description || it.unitPrice > 0; });

    return {
      source: "invoice-generator.com.au",
      sourcePage: window.location.pathname || "/",
      campaign: campaign || "draft_handoff",
      intent: intent || "draft",
      docType: docKind(),
      docTitle: (s.docTitle || "").trim(),
      invoiceNumber: (s.number || "").trim(),
      currency: s.currency || "AUD",
      businessName: (s.fromName || "").trim(),
      businessEmail: extractEmail(s.fromDetails),
      businessPhone: extractPhone(s.fromDetails),
      businessAddress: (s.fromDetails || "").trim(),
      abn: abnVal,
      clientName: (s.toName || "").trim(),
      clientEmail: extractEmail(s.toDetails),
      clientAddress: (s.toDetails || "").trim(),
      issueDate: s.issueDate || "",
      dueDate: s.dueDate || "",
      reference: (s.reference || "").trim(),
      taxLabel: (s.taxLabel || "GST").trim(),
      taxRate: num(s.taxRate),
      taxInclusive: !!s.taxInclusive,
      discountValue: num(s.discountValue),
      discountType: s.discountType === "flat" ? "flat" : "percent",
      shipping: num(s.shipping),
      amountPaid: num(s.amountPaid),
      bsb: pay.bsb,
      accountNumber: pay.accountNumber,
      accountName: pay.accountName,
      payid: pay.payid,
      payDetailsRaw: (s.payDetails || "").trim(),
      notes: (s.notes || "").trim(),
      terms: (s.terms || "").trim(),
      lineItems: items
    };
  }

  function launchSonicHandoff(campaign, intent) {
    var camp = campaign || "draft_handoff";
    var payload = buildHandoffPayload(camp, intent || "draft");
    var t = computeTotals();
    track("sonic_handoff_click", {
      campaign: camp,
      intent: intent || "draft",
      page: CFG.storageKey,
      has_business_name: !!payload.businessName,
      has_client_name: !!payload.clientName,
      item_count: payload.lineItems.length,
      total: Math.round(t.total)
    });

    var baseParams = "utm_source=invoice-generator.com.au&utm_medium=referral&utm_campaign=" + encodeURIComponent(camp);
    var encodedFallback = encodeBase64Url(payload);
    var fallbackUrl = SONIC_TRY_URL + "?" + (encodedFallback && encodedFallback.length < 1800 ? "draft=" + encodedFallback + "&" : "") + baseParams;

    // Open tab synchronously inside the click gesture so popup blockers allow it.
    var win = null;
    try { win = window.open("", "_blank"); } catch (e) {}
    if (win) {
      try {
        win.document.write(
          '<!doctype html><html><head><meta charset="utf-8"><title>Opening InvoiceSonic…</title>' +
          '<style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f2f5f7;color:#17252e;display:flex;align-items:center;justify-content:center;min-height:100vh}' +
          '.box{background:#fff;padding:28px 32px;border-radius:12px;box-shadow:0 8px 30px rgba(23,37,46,.1);text-align:center;max-width:360px}' +
          'h1{font-size:18px;margin:0 0 8px;color:#0a5843}p{margin:0;font-size:14px;color:#44545f}</style></head>' +
          '<body><div class="box"><h1>Carrying your invoice over…</h1><p>Loading ' +
          escapeHtml(payload.invoiceNumber || "your invoice") + ' in InvoiceSonic.</p></div></body></html>'
        );
        win.document.close();
      } catch (e) {}
    }

    function redirectTo(url) {
      if (win && !win.closed) {
        try { win.location.replace(url); return; } catch (e) {}
      }
      window.location.href = url;
    }

    if (typeof fetch !== "function") {
      redirectTo(fallbackUrl);
      return;
    }

    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, 2800);

    fetch(SONIC_HANDOFF_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        clearTimeout(timer);
        if (!res.ok) throw new Error("handoff status " + res.status);
        return res.json();
      })
      .then(function (data) {
        if (data && data.token) {
          track("sonic_handoff_token_ok", { campaign: camp });
          redirectTo(SONIC_TRY_URL + "?handoff=" + encodeURIComponent(data.token) + "&" + baseParams);
        } else {
          redirectTo(fallbackUrl);
        }
      })
      .catch(function () {
        clearTimeout(timer);
        track("sonic_handoff_fallback", { campaign: camp });
        redirectTo(fallbackUrl);
      });
  }

  /* Download counter shared by every tool page on this origin.
     Storage can be blocked (private mode, strict settings), so every access
     is wrapped and an in-memory count keeps working for the current visit. */
  var DOWNLOAD_COUNT_KEY = "ig-download-count";
  var memDownloadCount = 0;

  function getDownloadCount() {
    var stored = 0;
    try { stored = parseInt(localStorage.getItem(DOWNLOAD_COUNT_KEY), 10) || 0; } catch (e) {}
    return Math.max(stored, memDownloadCount);
  }

  function bumpDownloadCount() {
    var count = getDownloadCount() + 1;
    memDownloadCount = count;
    try { localStorage.setItem(DOWNLOAD_COUNT_KEY, String(count)); } catch (e) {}
    return count;
  }

  function ordinal(n) {
    var mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return n + "th";
    return n + ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
  }

  function docKind() {
    var title = ($("#doc-title").value || "").toUpperCase();
    if (title.indexOf("QUOTE") !== -1) return "quote";
    if (title.indexOf("RECEIPT") !== -1) return "receipt";
    return "invoice";
  }

  function showSonicToast(t) {
    var count = bumpDownloadCount();
    var existing = document.querySelector(".sonic-modal-backdrop");
    if (existing) existing.remove();

    var kind = docKind();
    var invNum = ($("#inv-number").value || "INV-0001").trim();
    var clientName = ($("#to-name").value || "").trim();
    var clientLabel = clientName ? escapeHtml(clientName) : "your client";
    var total = t && t.total ? t.total : 0;
    var repeat = count >= 2;
    var placement = repeat ? "post_download_repeat_handoff" : "post_download_handoff";
    var head = kind.charAt(0).toUpperCase() + kind.slice(1) + " " + escapeHtml(invNum) + " downloaded";

    var summaryParts = [escapeHtml(invNum)];
    if (clientName) summaryParts.push("for " + escapeHtml(clientName));
    if (total > 0) summaryParts.push(escapeHtml(money(total)));

    var lead;
    var cta;
    if (!repeat) {
      lead = "Skip manual emailing and chasing — carry <strong>" + escapeHtml(invNum) + "</strong> straight into <strong>InvoiceSonic</strong> (zero re-typing). We'll email it to <strong>" + clientLabel + "</strong>, show you when they open it, and auto-chase if overdue — <strong>$5 first month</strong>.";
      cta = "Email & auto-chase this invoice (already filled in) →";
    } else {
      lead = "That's your <strong>" + ordinal(count) + "</strong> " + kind + " here. Import <strong>" + escapeHtml(invNum) + "</strong> into <strong>InvoiceSonic</strong> once so your ABN, BSB &amp; clients are saved for next time — plus read receipts and automatic overdue reminders (<strong>$5 first month</strong>).";
      cta = "Import & send this " + kind + " (already filled in) →";
    }

    var backdrop = document.createElement("div");
    backdrop.className = "sonic-modal-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", head);
    var iosModalCta = IS_IOS
      ? '<a class="sm-ios-link is-ios js-modal-ios" href="' + SONIC_IOS_URL + '" target="_blank" rel="noopener">📱 Prefer an iPhone app? Download InvoiceSonic (7-day free trial) →</a>'
      : '<a class="sm-ios-link js-modal-ios" href="' + SONIC_IOS_URL + '" target="_blank" rel="noopener">Also on iPhone — Download on the App Store (7-day free trial) →</a>';

    backdrop.innerHTML =
      '<div class="sonic-modal">' +
        '<button type="button" class="sm-close" aria-label="Close">×</button>' +
        '<div class="sm-head"><span class="tick">✓</span> <span>' + head + "</span></div>" +
        '<div class="sm-summary"><strong>Ready to carry over:</strong> ' + summaryParts.join(" · ") + "</div>" +
        "<p>" + lead + "</p>" +
        '<ul class="sm-perks">' +
          "<li>Your business name, ABN, BSB/PayID &amp; line items carry over automatically</li>" +
          "<li>Email directly to " + clientLabel + " &amp; see the moment they open it</li>" +
          "<li>Automatic polite reminders at 7, 14 &amp; 30 days overdue</li>" +
        "</ul>" +
        '<button type="button" class="btn btn-primary js-modal-handoff">' + cta + "</button>" +
        iosModalCta +
        '<button type="button" class="sm-dismiss">No thanks, keep using the free PDF tool</button>' +
      "</div>";

    var eventParams = { placement: placement, count: count, doc_kind: kind };
    function closeModal() {
      backdrop.remove();
      document.removeEventListener("keydown", onEsc);
    }
    function onEsc(e) { if (e.key === "Escape") closeModal(); }
    document.addEventListener("keydown", onEsc);

    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector(".sm-close").addEventListener("click", closeModal);
    backdrop.querySelector(".sm-dismiss").addEventListener("click", closeModal);
    backdrop.querySelector(".js-modal-handoff").addEventListener("click", function () {
      track("sonic_click", eventParams);
      closeModal();
      launchSonicHandoff(placement, repeat ? "repeat" : "email");
    });
    var modalIosEl = backdrop.querySelector(".js-modal-ios");
    if (modalIosEl) {
      modalIosEl.addEventListener("click", function () {
        track("sonic_ios_click", { placement: "post_download_modal", is_ios: IS_IOS, count: count, doc_kind: kind });
      });
    }

    track("sonic_toast_shown", eventParams);
    document.body.appendChild(backdrop);
  }

  function injectFunnelUI() {
    var gen = $(".generator");
    if (!gen) return;

    // 1. Primary Draft Handoff button right next to "Download PDF" in side panel
    var btnRow = $(".side-panel .btn-row");
    var dlBtn = btnRow ? btnRow.querySelector(".js-download") : null;
    if (btnRow && dlBtn && !btnRow.querySelector(".js-handoff-primary")) {
      var handoffBtn = document.createElement("button");
      handoffBtn.type = "button";
      handoffBtn.className = "btn btn-handoff js-handoff-primary";
      handoffBtn.textContent = "✉ Email to client & track opens →";
      handoffBtn.addEventListener("click", function () {
        launchSonicHandoff("draft_handoff", "email");
      });
      dlBtn.insertAdjacentElement("afterend", handoffBtn);
    }

    // Mobile bar: add compact Email & track button beside Download PDF
    var mobileBar = $(".mobile-download");
    if (mobileBar && !mobileBar.querySelector(".js-mobile-handoff")) {
      var mBtn = document.createElement("button");
      mBtn.type = "button";
      mBtn.className = "btn btn-handoff js-mobile-handoff";
      mBtn.textContent = "✉ Email & track →";
      mBtn.addEventListener("click", function () {
        launchSonicHandoff("mobile_draft_handoff", "email");
      });
      mobileBar.appendChild(mBtn);
    }

    // 2. Interactive Ghost Utility Buttons inside the side panel actions card (A4)
    var actionsCard = btnRow ? btnRow.closest(".panel-card") : null;
    if (actionsCard && !actionsCard.querySelector(".ghost-tools")) {
      var ghostWrap = document.createElement("div");
      ghostWrap.className = "ghost-tools";
      ghostWrap.innerHTML =
        '<span class="ghost-tools-label">Client &amp; follow-up tools</span>' +
        '<div class="ghost-tools-list">' +
          '<button type="button" class="ghost-tool-btn" data-ghost="save_client" aria-expanded="false"><span>💾 Save client for next time</span><span class="gt-arrow">→</span></button>' +
          '<button type="button" class="ghost-tool-btn" data-ghost="email_client" aria-expanded="false"><span>📨 Email directly to client</span><span class="gt-arrow">→</span></button>' +
          '<button type="button" class="ghost-tool-btn" data-ghost="overdue_reminder" aria-expanded="false"><span>⏰ Set overdue reminder</span><span class="gt-arrow">→</span></button>' +
        "</div>";
      actionsCard.appendChild(ghostWrap);

      var activePop = null;
      var activeKey = null;

      function closePopover() {
        if (activePop) { activePop.remove(); activePop = null; }
        activeKey = null;
        $$(".ghost-tool-btn").forEach(function (b) { b.setAttribute("aria-expanded", "false"); });
      }

      var GHOST_COPY = {
        save_client: {
          intent: "save_client",
          title: "Save this client & your BSB/ABN once",
          desc: function (inv, cli) {
            return "Carry " + inv + " over to reuse " + cli + ", your ABN and PayID/BSB on every future invoice without re-typing.";
          },
          cta: "Carry invoice over & save client →"
        },
        email_client: {
          intent: "email",
          title: "Email directly & see when they open it",
          desc: function (inv, cli) {
            return "Send " + inv + " straight to " + cli + " with a live read receipt so you know the moment they view it.";
          },
          cta: "Carry invoice over & email →"
        },
        overdue_reminder: {
          intent: "overdue_reminder",
          title: "Auto-chase overdue invoices politely",
          desc: function (inv, cli) {
            return "Send " + inv + " to " + cli + " and let automatic reminders follow up at 7, 14 &amp; 30 days overdue if unpaid.";
          },
          cta: "Carry invoice over & set reminder →"
        }
      };

      ghostWrap.querySelectorAll(".ghost-tool-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var key = btn.getAttribute("data-ghost");
          if (activeKey === key) { closePopover(); return; }
          closePopover();
          activeKey = key;
          btn.setAttribute("aria-expanded", "true");

          var cfg = GHOST_COPY[key];
          var inv = escapeHtml(($("#inv-number").value || "INV-0001").trim());
          var cliRaw = ($("#to-name").value || "").trim();
          var cli = cliRaw ? "<strong>" + escapeHtml(cliRaw) + "</strong>" : "your client";

          var pop = document.createElement("div");
          pop.className = "ghost-popover";
          pop.setAttribute("role", "region");
          pop.setAttribute("aria-label", cfg.title);
          pop.innerHTML =
            '<button type="button" class="gp-close" aria-label="Close">×</button>' +
            '<span class="gp-badge">Powered by InvoiceSonic</span>' +
            '<div class="gp-title">' + cfg.title + "</div>" +
            "<p>" + cfg.desc(inv, cli) + " Our sister app for AU sole traders carries your invoice over in 1 click ($5 first month).</p>" +
            '<button type="button" class="btn btn-primary js-gp-go">' + cfg.cta + "</button>";
          pop.querySelector(".gp-close").addEventListener("click", closePopover);
          pop.querySelector(".js-gp-go").addEventListener("click", function () {
            track("sonic_ghost_handoff", { tool: key, page: CFG.storageKey });
            launchSonicHandoff("ghost_" + key, cfg.intent);
          });
          ghostWrap.appendChild(pop);
          activePop = pop;
          track("sonic_ghost_open", { tool: key, page: CFG.storageKey });
        });
      });
    }

    // 3. Repeat-User High-Intent Banner above generator on Invoice #2+ (A2)
    var dismissed = false;
    try { dismissed = sessionStorage.getItem("ig-repeat-banner-dismissed") === "1"; } catch (e) {}
    if (getDownloadCount() >= 1 && !dismissed && !document.querySelector(".repeat-banner")) {
      var banner = document.createElement("div");
      banner.className = "repeat-banner";
      banner.setAttribute("role", "region");
      banner.setAttribute("aria-label", "Import into InvoiceSonic");
      var repeatIosBtn = IS_IOS
        ? '<a class="btn btn-ios js-repeat-ios" href="' + SONIC_IOS_URL + '" target="_blank" rel="noopener">iPhone App →</a>'
        : "";
      banner.innerHTML =
        '<div class="repeat-banner-inner">' +
          '<div class="repeat-banner-copy"><strong>Typing your ABN, BSB &amp; client details again?</strong> Import this invoice into InvoiceSonic once — reuse clients, track opens &amp; auto-chase late payers ($5 first month).</div>' +
          '<div class="repeat-banner-actions">' +
            '<button type="button" class="btn js-repeat-handoff">Import this invoice →</button>' +
            repeatIosBtn +
            '<button type="button" class="rb-close" aria-label="Dismiss banner">×</button>' +
          "</div>" +
        "</div>";
      banner.querySelector(".js-repeat-handoff").addEventListener("click", function () {
        track("sonic_click", { placement: "repeat_user_banner", count: getDownloadCount() });
        launchSonicHandoff("repeat_user_banner", "repeat");
      });
      var repeatIosEl = banner.querySelector(".js-repeat-ios");
      if (repeatIosEl) {
        repeatIosEl.addEventListener("click", function () {
          track("sonic_ios_click", { placement: "repeat_user_banner", is_ios: true, count: getDownloadCount() });
        });
      }
      banner.querySelector(".rb-close").addEventListener("click", function () {
        banner.remove();
        try { sessionStorage.setItem("ig-repeat-banner-dismissed", "1"); } catch (e) {}
      });
      gen.parentNode.insertBefore(banner, gen);
      track("sonic_repeat_banner_shown", { count: getDownloadCount(), page: CFG.storageKey });
    }

    // 4. Add direct iOS App Store link inside side-panel .sonic-card across all tool pages
    var sonicCard = $(".side-panel .sonic-card");
    if (sonicCard && !sonicCard.querySelector(".sc-ios-note")) {
      var iosSide = document.createElement("a");
      iosSide.className = "sc-ios-note";
      iosSide.href = SONIC_IOS_URL;
      iosSide.target = "_blank";
      iosSide.rel = "noopener";
      iosSide.textContent = "Or get the iPhone app (7-day free trial) →";
      iosSide.addEventListener("click", function () {
        track("sonic_ios_click", { placement: "side_panel_ios", is_ios: IS_IOS, page: CFG.storageKey });
      });
      sonicCard.appendChild(iosSide);
    }
  }

  function wireSonicLinks() {
    $$("[data-sonic]").forEach(function (a) {
      var placement = a.getAttribute("data-sonic");
      a.href = sonicLink(placement);
      if (placement === "side_panel" || a.hasAttribute("data-sonic-handoff")) {
        a.addEventListener("click", function (e) {
          if ($("#items-body")) {
            e.preventDefault();
            track("sonic_click", { placement: placement });
            launchSonicHandoff(placement, "draft");
          } else {
            track("sonic_click", { placement: placement });
          }
        });
      } else {
        a.addEventListener("click", function () { track("sonic_click", { placement: placement }); });
      }
    });
  }

  /* ---------- init ---------- */

  function init() {
    /* currency options */
    var sel = $("#currency");
    CURRENCIES.forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c[0];
      opt.textContent = c[0] + " — " + c[2];
      sel.appendChild(opt);
    });
    sel.value = CFG.currency;

    var restored = restoreState();
    if (!restored) {
      $("#doc-title").value = CFG.docTitle;
      $("#inv-number").value = CFG.numberPrefix + "0001";
      $("#issue-date").value = todayISO();
      if (CFG.defaultDueDays) $("#due-date").value = todayISO(CFG.defaultDueDays);
      $("#tax-label").value = CFG.taxLabel;
      $("#tax-rate").value = CFG.taxRate;
      $("#tax-inclusive").checked = CFG.taxInclusive;
      if (CFG.defaultPayDetails && $("#pay-details")) $("#pay-details").value = CFG.defaultPayDetails;
      if (CFG.defaultNotes && $("#notes")) $("#notes").value = CFG.defaultNotes;
      if (CFG.defaultTerms && $("#terms")) $("#terms").value = CFG.defaultTerms;
      if (Array.isArray(CFG.defaultItems) && CFG.defaultItems.length) {
        CFG.defaultItems.forEach(function (it) { addItemRow(it); });
      } else {
        addItemRow();
      }
    }
    if (CFG.docTitle === "QUOTE" && $("#doc-title").value.trim().toUpperCase() !== "QUOTE") {
      var restoredDueLabel = $("#due-date").closest("div").querySelector(".field-label");
      if (restoredDueLabel) restoredDueLabel.textContent = "Due date";
      var restoredConvertBtn = $("#btn-convert");
      if (restoredConvertBtn) restoredConvertBtn.textContent = "Restore quote";
    }

    /* events — recalc + autosave on any input */
    document.addEventListener("input", function (e) {
      if (e.target.closest(".invoice-paper") || e.target.closest(".side-panel")) recalc();
    });
    document.addEventListener("change", function (e) {
      if (e.target.closest(".invoice-paper") || e.target.closest(".side-panel")) recalc();
    });

    $("#add-item").addEventListener("click", function () { addItemRow(); recalc(); });

    /* logo */
    var drop = $("#logo-drop");
    var fileInput = $("#logo-file");
    drop.addEventListener("click", function (e) {
      if (e.target.classList.contains("logo-remove")) return;
      fileInput.click();
    });
    fileInput.addEventListener("change", function () { handleLogoFile(fileInput.files[0]); fileInput.value = ""; });
    drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("dragover"); });
    drop.addEventListener("dragleave", function () { drop.classList.remove("dragover"); });
    drop.addEventListener("drop", function (e) {
      e.preventDefault();
      drop.classList.remove("dragover");
      if (e.dataTransfer.files.length) handleLogoFile(e.dataTransfer.files[0]);
    });
    $(".logo-remove").addEventListener("click", clearLogo);

    /* actions */
    $$(".js-download").forEach(function (b) { b.addEventListener("click", downloadPDF); });
    var printBtn = $("#btn-print");
    if (printBtn) printBtn.addEventListener("click", function () { window.print(); });
    var newBtn = $("#btn-new");
    if (newBtn) newBtn.addEventListener("click", function () {
      if (confirm("Start a new document? Your business details and settings are kept; client and line items are cleared.")) {
        newInvoice();
        if (CFG.docTitle === "QUOTE") {
          $("#doc-title").value = "QUOTE";
          $("#inv-number").value = $("#inv-number").value.replace(/^INV-/, "QUO-");
          var quoteDateLabel = $("#due-date").closest("div").querySelector(".field-label");
          if (quoteDateLabel) quoteDateLabel.textContent = "Valid until";
          var quoteConvertBtn = $("#btn-convert");
          if (quoteConvertBtn) quoteConvertBtn.textContent = "Convert to invoice";
          recalc();
        }
      }
    });

    var convertBtn = $("#btn-convert");
    if (convertBtn) convertBtn.addEventListener("click", function () {
      if ($("#doc-title").value.trim().toUpperCase() !== "QUOTE") {
        if (!quoteBeforeConversion) {
          try { quoteBeforeConversion = JSON.parse(localStorage.getItem(CFG.storageKey + "-quote-backup")); } catch (e) {}
        }
        if (quoteBeforeConversion) {
          applyState(quoteBeforeConversion);
          var validUntilLabel = $("#due-date").closest("div").querySelector(".field-label");
          if (validUntilLabel) validUntilLabel.textContent = "Valid until";
          convertBtn.textContent = "Convert to invoice";
          recalc();
        }
        return;
      }
      quoteBeforeConversion = collectState();
      try { localStorage.setItem(CFG.storageKey + "-quote-backup", JSON.stringify(quoteBeforeConversion)); } catch (e) {}
      $("#doc-title").value = num($("#tax-rate").value) > 0 ? "TAX INVOICE" : "INVOICE";
      $("#inv-number").value = $("#inv-number").value.replace(/^QUO-/, "INV-");
      $("#issue-date").value = todayISO();
      $("#due-date").value = todayISO(14);
      var dueLabel = $("#due-date").closest("div").querySelector(".field-label");
      if (dueLabel) dueLabel.textContent = "Due date";
      convertBtn.textContent = "Restore quote";
      recalc();
      $("#doc-title").focus();
    });

    injectFunnelUI();
    wireSonicLinks();
    recalc();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
