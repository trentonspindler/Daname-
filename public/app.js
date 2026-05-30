// MONIKER — client app logic
const $ = (id) => document.getElementById(id);

const screens = {
  intro: $("screen-intro"),
  form: $("screen-form"),
  loading: $("screen-loading"),
  result: $("screen-result"),
};

function show(name) {
  Object.values(screens).forEach((s) => s.classList.remove("is-active"));
  screens[name].classList.add("is-active");
  window.scrollTo({ top: 0, behavior: "instant" });
}

$("year").textContent = new Date().getFullYear();

// ---------- State ----------
let imageDataUrl = null; // resized data URL ready to send

// ---------- Intro ----------
$("start-btn").addEventListener("click", () => show("form"));

// ---------- Photo handling ----------
const photoInput = $("photo-input");
const photoEmpty = $("photo-empty");
const photoPreview = $("photo-preview");
const previewImg = $("preview-img");

photoEmpty.addEventListener("click", () => photoInput.click());
$("retake-btn").addEventListener("click", () => photoInput.click());

photoInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    imageDataUrl = await resizeImage(file, 1024, 0.82);
    previewImg.src = imageDataUrl;
    photoEmpty.hidden = true;
    photoPreview.hidden = false;
    clearError();
  } catch (err) {
    showError("We couldn't read that image. Try another one.");
  }
});

// Resize + recompress in-browser so uploads stay small and fast.
function resizeImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode failed"));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Errors ----------
const formError = $("form-error");
function showError(msg) {
  formError.textContent = msg;
  formError.hidden = false;
  formError.scrollIntoView({ behavior: "smooth", block: "center" });
}
function clearError() {
  formError.hidden = true;
}

// ---------- Submit ----------
const form = $("moniker-form");
const submitBtn = $("submit-btn");

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();

  const name = $("name").value.trim();
  const email = $("email").value.trim();
  const linkedin = $("linkedin").value.trim();
  const marketingOptIn = $("marketing").checked;

  if (!name) return showError("Please tell us your name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showError("Please enter a valid email address.");
  if (linkedin && !/linkedin\.com\//i.test(linkedin)) return showError("That doesn't look like a LinkedIn URL. Leave it blank or paste your profile link.");
  if (!imageDataUrl) return showError("Please add a photo first.");

  submitBtn.classList.add("is-busy");
  submitBtn.disabled = true;

  // Kick off the analyzing animation immediately.
  $("scan-img").src = imageDataUrl;
  show("loading");
  cycleStatus();

  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, linkedin, marketingOptIn, image: imageDataUrl }),
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || "Something went wrong.");

    renderResult(data, name);
    stopStatus();
    show("result");
  } catch (err) {
    stopStatus();
    show("form");
    showError(err.message || "We couldn't generate your moniker. Please try again.");
  } finally {
    submitBtn.classList.remove("is-busy");
    submitBtn.disabled = false;
  }
});

// ---------- Loading status cycler ----------
const STATUSES = [
  "Calibrating the vision engine",
  "Reading your energy",
  "Measuring star power",
  "Consulting the nickname archives",
  "Polishing the gold leaf",
  "Making it official",
];
let statusTimer = null;
function cycleStatus() {
  let i = 0;
  const el = $("loading-status");
  el.textContent = STATUSES[0];
  statusTimer = setInterval(() => {
    i = (i + 1) % STATUSES.length;
    el.textContent = STATUSES[i];
  }, 1400);
}
function stopStatus() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
}

// ---------- Render result ----------
function renderResult(data, name) {
  $("result-img").src = imageDataUrl;
  $("result-nickname").textContent = data.nickname || "The Natural";
  $("result-tagline").textContent = data.tagline || "";
  $("result-rationale").textContent = data.rationale || "";
  $("result-conf").textContent = `${data.confidence ?? 90}% match`;
  $("result-name").textContent = name;

  const traits = $("result-traits");
  traits.innerHTML = "";
  (data.traits || []).forEach((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    traits.appendChild(li);
  });
}

// ---------- Result actions ----------
$("again-btn").addEventListener("click", () => {
  imageDataUrl = null;
  photoEmpty.hidden = false;
  photoPreview.hidden = true;
  photoInput.value = "";
  show("form");
});

$("share-btn").addEventListener("click", async () => {
  const nickname = $("result-nickname").textContent;
  const tagline = $("result-tagline").textContent;
  const shareData = {
    title: "MONIKER",
    text: `My MONIKER is "${nickname}" — ${tagline} Get yours:`,
    url: window.location.href,
  };
  try {
    if (navigator.share) {
      await navigator.share(shareData);
    } else {
      await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
      const btn = $("share-btn");
      const old = btn.textContent;
      btn.textContent = "Copied to clipboard ✓";
      setTimeout(() => (btn.textContent = old), 1800);
    }
  } catch (_) {
    /* user cancelled share — ignore */
  }
});

// ---------- Legal modal ----------
const modal = $("modal");
const modalTitle = $("modal-title");
const modalBody = $("modal-body");

const LEGAL = {
  terms: {
    title: "Terms of Use",
    html: `
      <p><strong>Entertainment only.</strong> MONIKER is a novelty parody experience. Every result is a
      fictional, AI-generated impression created in an exaggerated comedic "nickname" speaking style. It is
      satire and is <em>not</em> a real assessment, rating, or judgment of any person.</p>
      <h4>No likeness or endorsement</h4>
      <p>MONIKER is not affiliated with, endorsed by, or associated with any public figure, political
      candidate, party, brand, or campaign. Any stylistic resemblance is parody protected as commentary and
      satire.</p>
      <h4>Eligibility</h4>
      <p>You must be at least 18 years old and may only upload a photo of yourself, or one you have explicit
      permission to use. Do not upload photos of others without consent.</p>
      <h4>Acceptable use</h4>
      <p>Do not use MONIKER to harass, defame, or generate content about non-consenting individuals. We may
      decline to produce a result for any image.</p>
      <h4>No warranty</h4>
      <p>The service is provided "as is" without warranties of any kind. To the maximum extent permitted by
      law, Vanta Interactive is not liable for any damages arising from your use of the service.</p>`,
  },
  privacy: {
    title: "Privacy Policy",
    html: `
      <p>Your privacy matters. This policy explains what we collect and why.</p>
      <h4>Your photo</h4>
      <p>Your photo is sent securely to our AI vision provider solely to generate your result and is
      <strong>not stored</strong> on our servers after processing. We do not use your photo to train models.</p>
      <h4>Your details</h4>
      <p>We collect your name and email to deliver your result and, <em>only if you opt in</em>, to send you
      product news and promotional messages. We never sell your personal information.</p>
      <h4>Marketing consent</h4>
      <p>Marketing email is strictly opt-in. You can withdraw consent at any time via the unsubscribe link in
      any message or by contacting us. Opting out does not affect your ability to use MONIKER.</p>
      <h4>Your rights</h4>
      <p>You may request access to, correction of, or deletion of your personal data by contacting
      <a href="mailto:privacy@vantainteractive.example">privacy@vantainteractive.example</a>.</p>
      <h4>Contact</h4>
      <p>Vanta Interactive · privacy@vantainteractive.example</p>`,
  },
};

function openModal(kind) {
  const entry = LEGAL[kind];
  modalTitle.textContent = entry.title;
  modalBody.innerHTML = entry.html;
  modal.hidden = false;
}
function closeModal() {
  modal.hidden = true;
}

["open-terms", "open-terms2"].forEach((id) =>
  $(id)?.addEventListener("click", (e) => { e.preventDefault(); openModal("terms"); })
);
["open-privacy", "open-privacy2", "open-privacy3"].forEach((id) =>
  $(id)?.addEventListener("click", (e) => { e.preventDefault(); openModal("privacy"); })
);
$("modal-close").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
