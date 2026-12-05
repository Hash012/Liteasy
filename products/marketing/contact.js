(() => {
  const picker = document.querySelector("[data-contact-picker]");
  const dialog = document.querySelector("[data-contact-dialog]");
  const open = document.querySelector("[data-contact-open]");
  const find = (selector) => dialog.querySelector(selector);
  const form = find("form");
  const choices = picker.querySelector(".contact-choices");
  const confirm = find(".contact-confirm");
  const result = find(".contact-result");
  const error = find(".contact-error");
  const confirmButton = find("[data-contact-confirm]");
  const submitButton = find('[type="submit"]');
  const { method, contact, intent } = form.elements;
  const methods = {
    wechat: ["微信号", "text"], qq: ["QQ 号", "text"],
    phone: ["电话号码", "tel"], email: ["电子邮箱", "email"]
  };
  let kind, pending, selectedCard, busy = false;

  // Render validation beside the field instead of using the browser's tooltip.
  form.noValidate = true;
  const fields = [...form.querySelectorAll("input, select, textarea")];

  function setFieldError(field, message = "") {
    let errorNote = field.parentElement.querySelector(".contact-field-error");
    if (message) {
      if (!errorNote) {
        errorNote = document.createElement("span");
        errorNote.className = "contact-field-error";
        errorNote.id = `contact-${field.name}-error`;
        field.after(errorNote);
      }
      errorNote.textContent = message;
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", errorNote.id);
    } else {
      errorNote?.remove();
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
  }

  function fieldError(field) {
    const value = field.value.trim();
    if (field.required && !value) {
      const labels = {
        name: "请输入姓名。",
        organization: `请填写${find("[data-contact-org]").textContent}。`,
        method: "请选择一种联系方式。",
        contact: `请输入${find("[data-contact-value]").textContent}。`,
        intent: kind === "feedback" ? "请填写您的意见或建议。" : "请填写意向说明。"
      };
      return labels[field.name];
    }
    if (value && field === contact) {
      if (method.value === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "请输入有效的电子邮箱。";
      if (method.value === "qq" && !/^\d+$/.test(value)) return "QQ 号只能填写数字。";
      if (method.value === "phone" && (!/^\+?[\d ().-]+$/.test(value) || !/\d/.test(value))) return "请检查电话号码格式。";
    }
    return "";
  }

  for (const field of fields) {
    const revalidate = () => {
      if (field.hasAttribute("aria-invalid")) setFieldError(field, fieldError(field));
    };
    field.addEventListener("input", revalidate);
    field.addEventListener("change", revalidate);
  }

  function showError(message = "") {
    error.hidden = !message;
    error.textContent = message;
  }
  function updateContact() {
    const [label, type] = methods[method.value] ?? ["联系方式账号", "text"];
    find("[data-contact-value]").textContent = label;
    contact.type = type;
    contact.disabled = contact.parentElement.hidden = kind === "feedback" && !method.value;
    contact.required = !contact.disabled;
  }
  open.addEventListener("click", () => {
    picker.showModal();
    picker.querySelector("h2").focus();
  });
  picker.querySelector("[data-contact-close]").addEventListener("click", () => picker.close());
  const restoreFocus = () => { if (!picker.open && !dialog.open) open.focus(); };
  picker.addEventListener("close", restoreFocus);
  find("[data-contact-form-close]").addEventListener("click", () => { if (!busy) dialog.close(); });
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    if (picker.open) selectedCard?.focus();
    else restoreFocus();
  });
  method.addEventListener("change", () => {
    if (kind !== "feedback" || !method.value) contact.value = "";
    setFieldError(contact);
    updateContact();
  });
  choices.addEventListener("click", (event) => {
    const button = event.target.closest("[data-contact-kind]");
    if (!button) return;
    kind = button.dataset.contactKind;
    pending = undefined;
    form.reset();
    fields.forEach((field) => setFieldError(field));
    updateContact();
    delete find("[data-contact-qr]").dataset.url;
    find("[data-contact-qr]").textContent = "二维码待补充";
    find("[data-contact-org]").textContent = kind === "business" ? "学校/企事业单位" : "学校/企业";
    const feedback = kind === "feedback";
    for (const label of dialog.querySelectorAll("[data-contact-identity]")) {
      label.hidden = feedback;
      const field = label.querySelector("input");
      field.disabled = feedback;
      field.required = !feedback;
    }
    method.required = !feedback;
    find("[data-contact-method]").textContent = feedback ? "联系方式（选填）" : "联系方式";
    method.options[0].textContent = feedback ? "不留联系方式" : "请选择";
    find("[data-contact-intent-label]").textContent = feedback ? "您的宝贵意见/建议" : "意向说明";
    find("[data-contact-note]").textContent = feedback ? "如留下联系方式，仅用于跟进本次反馈。" : "所填信息仅用于处理本次申请及后续联系。";
    find("[data-contact-intent]").hidden = intent.disabled = kind === "beta";
    intent.required = kind !== "beta";
    fields.forEach((field) => setFieldError(field));
    confirm.hidden = result.hidden = true;
    form.hidden = false;
    showError();
    const title = find("h2");
    title.textContent = button.querySelector(".contact-choice-title").textContent;
    selectedCard = button;
    dialog.showModal();
    title.focus();
  });
  find("[data-contact-back]").addEventListener("click", () => {
    confirm.hidden = true;
    form.hidden = false;
    showError();
    submitButton.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy || !kind) return;
    showError();
    let firstInvalid;
    for (const field of fields) {
      const message = field.disabled ? "" : fieldError(field);
      setFieldError(field, message);
      if (message) firstInvalid ??= field;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    const input = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    const body = { ...input, kind, ...(kind === "beta" ? { confirmed: true } : {}) };
    const fingerprint = JSON.stringify(body);
    if (fingerprint !== pending?.fingerprint) pending = { fingerprint, body: { ...body, requestId: crypto.randomUUID() } };
    if (kind === "beta") {
      form.hidden = true;
      confirm.hidden = false;
      showError();
      confirm.querySelector("p").focus();
    } else void submit();
  });
  confirmButton.addEventListener("click", () => void submit());

  async function submit() {
    if (busy || !pending) return;
    busy = true;
    submitButton.disabled = confirmButton.disabled = find("[data-contact-back]").disabled = true;
    showError();
    try {
      const response = await fetch("/api/contact-applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending.body),
        signal: AbortSignal.timeout(15000)
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok !== true) throw new Error(payload?.error || "提交失败，请稍后重试。");
      form.hidden = confirm.hidden = true;
      find("[data-contact-thanks]").hidden = kind === "beta" || kind === "feedback";
      find("[data-contact-feedback-thanks]").hidden = kind !== "feedback";
      find("[data-contact-welcome]").hidden = kind !== "beta";
      if (kind === "beta" && payload.qrUrl) {
        const img = new Image();
        img.alt = "内测群二维码";
        img.onload = () => {
          if (dialog.open && !result.hidden && kind === "beta" && find("[data-contact-qr]").dataset.url === payload.qrUrl) {
            find("[data-contact-qr]").replaceChildren(img);
          }
        };
        find("[data-contact-qr]").dataset.url = payload.qrUrl;
        img.src = payload.qrUrl;
      }
      result.hidden = false;
      result.focus();
      form.reset();
      pending = undefined;
    } catch (failure) {
      showError(failure.name === "TimeoutError" || failure instanceof TypeError ? "网络连接失败，请重试。" : failure.message);
    } finally {
      busy = false;
      submitButton.disabled = confirmButton.disabled = find("[data-contact-back]").disabled = false;
    }
  }
})();
