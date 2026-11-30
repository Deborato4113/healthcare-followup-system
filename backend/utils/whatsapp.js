// Sends messages via WhatsApp Cloud API (Meta).
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages
//
// NOTE: Meta only allows free-form text inside a 24h window after the patient last
// messaged you. Business-initiated messages (reminders, follow-ups) must use an
// approved template. Set WHATSAPP_TEMPLATE_* in .env to use templates (see .env.example).

function config() {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    throw new Error("WhatsApp is not configured (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID missing)");
  }
  return {
    token,
    url: `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v20.0"}/${phoneNumberId}/messages`,
  };
}

async function post(body) {
  const { token, url } = config();

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data?.error?.message || `WhatsApp send failed (${response.status})`);
  }
  return data;
}

// Meta expects the number without the leading '+'
function toMetaNumber(phone) {
  return String(phone).replace(/^\+/, "");
}

async function sendWhatsAppText(toPhoneE164, message) {
  return post({
    messaging_product: "whatsapp",
    to: toMetaNumber(toPhoneE164),
    type: "text",
    text: { body: message },
  });
}

// params: ordered list of strings for the template body placeholders {{1}}, {{2}}, ...
async function sendWhatsAppTemplate(toPhoneE164, templateName, params = [], languageCode) {
  return post({
    messaging_product: "whatsapp",
    to: toMetaNumber(toPhoneE164),
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode || process.env.WHATSAPP_TEMPLATE_LANG || "en" },
      components: params.length
        ? [{ type: "body", parameters: params.map((p) => ({ type: "text", text: String(p) })) }]
        : [],
    },
  });
}

module.exports = { sendWhatsAppText, sendWhatsAppTemplate };
