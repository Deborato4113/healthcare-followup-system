// All patient-facing message texts, in English and Hindi, in one place.
//
// build(type, lang, vars) -> { text, emailText?, emailSubject }
//   text       plain text for WhatsApp / SMS
//   emailText  email version when it should differ (e.g. no "reply CONFIRM" in an email)
//
// vars: name (patient), doctor (already "Dr. X"), clinic, when, oldWhen, link, phone, minutes,
//       number, amount (invoice messages)

const { escapeHtml } = require("./text");
const { DEFAULT_TZ, formatDateTime, formatForClinic } = require("./time");

const LANGUAGES = ["en", "hi"];

const TEXTS = {
  en: {
    booking: (v) => ({
      text: `Hi ${v.name}, your appointment with ${v.doctor} at ${v.clinic} is booked for ${v.when}.`,
      subject: "Appointment Confirmed",
    }),
    reminder: (v) => {
      const base = `Hi ${v.name}, this is a reminder for your appointment with ${v.doctor} at ${v.clinic} on ${v.when}.`;
      return {
        text: `${base} Reply CONFIRM to confirm or CANCEL to cancel.`,
        emailText: `${base} Please contact the clinic if you need to reschedule or cancel.`,
        subject: "Appointment Reminder",
      };
    },
    rescheduled: (v) => ({
      text: `Hi ${v.name}, your appointment with ${v.doctor} at ${v.clinic} has been moved to ${v.when} (was ${v.oldWhen}).`,
      subject: "Appointment Rescheduled",
    }),
    followup: (v) => ({
      text:
        `Hi ${v.name}, following up on your recent visit with ${v.doctor} at ${v.clinic}. ` +
        `How are you feeling? Please contact the clinic if you need a refill or would like to book a follow-up visit.`,
      subject: "How are you feeling?",
    }),
    feedback: (v) => ({
      text: `Hi ${v.name}, thank you for visiting ${v.clinic}. How was your visit with ${v.doctor}? Please rate it (takes 30 seconds): ${v.link}`,
      subject: "How was your visit?",
    }),
    waitlistOffer: (v) => ({
      text:
        `Good news ${v.name}! A slot opened with ${v.doctor} at ${v.clinic} on ${v.when}. ` +
        `Reply YES to book it or NO to skip. This offer expires in ${v.minutes} minutes.`,
      emailText:
        `Good news ${v.name}! A slot opened with ${v.doctor} at ${v.clinic} on ${v.when}. ` +
        (v.link ? `Book it quickly here: ${v.link}` : "Please contact the clinic quickly to book it."),
      subject: "A slot has opened up",
    }),
    invoice: (v) => ({
      text:
        `Hi ${v.name}, your invoice ${v.number} from ${v.clinic} for ${v.amount} is ready.` +
        (v.link ? ` View it${v.balance ? " and pay online" : ""}: ${v.link}` : ""),
      subject: `Invoice ${v.number} from ${v.clinic}`,
    }),
    receipt: (v) => ({
      text: `Hi ${v.name}, we have received your payment of ${v.amount} for invoice ${v.number} at ${v.clinic}. Thank you!`,
      subject: `Payment received - invoice ${v.number}`,
    }),
    ackConfirmed: (v) => ({ text: `Thanks ${v.name}, your appointment on ${v.when} is confirmed.` }),
    ackCancelled: (v) => ({
      text: `Your appointment on ${v.when} has been cancelled. Contact ${v.clinic} to rebook.${v.link ? ` Book again: ${v.link}` : ""}`,
    }),
    optOut: (v) => ({ text: `You have been unsubscribed from messages from ${v.clinic}. Reply START to receive them again.` }),
    optIn: (v) => ({ text: `You will receive messages from ${v.clinic} again. Reply STOP at any time to unsubscribe.` }),
    help: (v) => ({
      text: `${v.clinic}: reply CONFIRM or CANCEL to answer an appointment reminder, RESCHEDULE to change your time, STOP to stop messages.`,
    }),
    reschedule: (v) => ({
      text:
        `To change your appointment please contact ${v.clinic}${v.phone ? ` on ${v.phone}` : ""}.` +
        (v.link ? ` You can also book a new time at ${v.link} and reply CANCEL for the old one.` : ""),
    }),
    offerAccepted: () => ({ text: "Done! Your slot is booked. You will get a confirmation shortly." }),
    offerDeclined: () => ({ text: "No problem, we will keep you on the waiting list." }),
    offerTaken: () => ({ text: "Sorry, that slot is no longer available. We will keep you on the waiting list." }),
    unsubscribeFooter: () => ({ text: "Stop receiving these messages" }),
  },

  hi: {
    booking: (v) => ({
      text: `नमस्ते ${v.name}, ${v.clinic} में ${v.doctor} के साथ आपकी अपॉइंटमेंट ${v.when} के लिए बुक हो गई है।`,
      subject: "अपॉइंटमेंट की पुष्टि",
    }),
    reminder: (v) => {
      const base = `नमस्ते ${v.name}, ${v.clinic} में ${v.doctor} के साथ ${v.when} को आपकी अपॉइंटमेंट है।`;
      return {
        text: `${base} पुष्टि के लिए CONFIRM या रद्द करने के लिए CANCEL लिखकर भेजें।`,
        emailText: `${base} समय बदलना या रद्द करना हो तो कृपया क्लिनिक से संपर्क करें।`,
        subject: "अपॉइंटमेंट की याद दिलाना",
      };
    },
    rescheduled: (v) => ({
      text: `नमस्ते ${v.name}, ${v.clinic} में ${v.doctor} के साथ आपकी अपॉइंटमेंट अब ${v.when} पर है (पहले ${v.oldWhen} थी)।`,
      subject: "अपॉइंटमेंट का समय बदला गया",
    }),
    followup: (v) => ({
      text:
        `नमस्ते ${v.name}, ${v.clinic} में ${v.doctor} के साथ आपकी हाल की विज़िट के बारे में पूछ रहे हैं। ` +
        `आप कैसा महसूस कर रहे हैं? दवा दोबारा चाहिए या फॉलो-अप बुक करना हो तो कृपया क्लिनिक से संपर्क करें।`,
      subject: "आप कैसा महसूस कर रहे हैं?",
    }),
    feedback: (v) => ({
      text: `नमस्ते ${v.name}, ${v.clinic} आने के लिए धन्यवाद। ${v.doctor} के साथ आपकी विज़िट कैसी रही? कृपया रेटिंग दें (30 सेकंड): ${v.link}`,
      subject: "आपकी विज़िट कैसी रही?",
    }),
    waitlistOffer: (v) => ({
      text:
        `खुशखबरी ${v.name}! ${v.clinic} में ${v.doctor} के साथ ${v.when} पर एक स्लॉट खाली हुआ है। ` +
        `बुक करने के लिए YES या छोड़ने के लिए NO लिखें। यह प्रस्ताव ${v.minutes} मिनट में समाप्त हो जाएगा।`,
      emailText:
        `खुशखबरी ${v.name}! ${v.clinic} में ${v.doctor} के साथ ${v.when} पर एक स्लॉट खाली हुआ है। ` +
        (v.link ? `जल्दी बुक करें: ${v.link}` : "कृपया बुक करने के लिए जल्दी क्लिनिक से संपर्क करें।"),
      subject: "एक स्लॉट खाली हुआ है",
    }),
    invoice: (v) => ({
      text:
        `नमस्ते ${v.name}, ${v.clinic} से ${v.amount} का आपका इनवॉइस ${v.number} तैयार है।` +
        (v.link ? ` ${v.balance ? "देखें और ऑनलाइन भुगतान करें" : "देखें"}: ${v.link}` : ""),
      subject: `${v.clinic} से इनवॉइस ${v.number}`,
    }),
    receipt: (v) => ({
      text: `नमस्ते ${v.name}, ${v.clinic} में इनवॉइस ${v.number} के लिए ${v.amount} का आपका भुगतान मिल गया है। धन्यवाद!`,
      subject: `भुगतान मिला - इनवॉइस ${v.number}`,
    }),
    ackConfirmed: (v) => ({ text: `धन्यवाद ${v.name}, ${v.when} की आपकी अपॉइंटमेंट की पुष्टि हो गई है।` }),
    ackCancelled: (v) => ({
      text: `${v.when} की आपकी अपॉइंटमेंट रद्द कर दी गई है। दोबारा बुक करने के लिए ${v.clinic} से संपर्क करें।${v.link ? ` दोबारा बुक करें: ${v.link}` : ""}`,
    }),
    optOut: (v) => ({ text: `अब आपको ${v.clinic} के संदेश नहीं मिलेंगे। दोबारा पाने के लिए START लिखें।` }),
    optIn: (v) => ({ text: `अब आपको ${v.clinic} के संदेश फिर से मिलेंगे। कभी भी रोकने के लिए STOP लिखें।` }),
    help: (v) => ({
      text: `${v.clinic}: रिमाइंडर का जवाब देने के लिए CONFIRM या CANCEL, समय बदलने के लिए RESCHEDULE, संदेश बंद करने के लिए STOP लिखें।`,
    }),
    reschedule: (v) => ({
      text:
        `अपॉइंटमेंट बदलने के लिए कृपया ${v.clinic} से${v.phone ? ` ${v.phone} पर` : ""} संपर्क करें।` +
        (v.link ? ` आप ${v.link} पर नया समय भी बुक कर सकते हैं और पुरानी के लिए CANCEL लिखें।` : ""),
    }),
    offerAccepted: () => ({ text: "हो गया! आपका स्लॉट बुक हो गया है। जल्द ही पुष्टि का संदेश मिलेगा।" }),
    offerDeclined: () => ({ text: "कोई बात नहीं, हम आपको प्रतीक्षा सूची में रखेंगे।" }),
    offerTaken: () => ({ text: "क्षमा करें, वह स्लॉट अब उपलब्ध नहीं है। हम आपको प्रतीक्षा सूची में रखेंगे।" }),
    unsubscribeFooter: () => ({ text: "ये संदेश आना बंद करें" }),
  },
};

function normalizeLang(lang) {
  return LANGUAGES.includes(lang) ? lang : "en";
}

function build(type, lang, vars) {
  const entry = TEXTS[normalizeLang(lang)][type];
  if (!entry) throw new Error(`Unknown message type: ${type}`);
  const out = entry(vars || {});
  return { text: out.text, emailText: out.emailText || out.text, emailSubject: out.subject || "Message from your clinic" };
}

// "Mon, 5 Jan 2026, 10:30 am" in the clinic's timezone, written in the patient's language.
function formatWhen(date, clinic, lang) {
  if (normalizeLang(lang) === "hi") return formatDateTime(date, clinic?.timezone || DEFAULT_TZ, "hi-IN");
  return formatForClinic(date, clinic);
}

// Everything notifyPatient needs for one message.
//   const m = compose("booking", patient, { clinic, doctor, when })
//   notifyPatient({ patient, type: "booking_confirmation", ...m.payload })
function compose(type, patient, vars) {
  const lang = patient?.language;
  const m = build(type, lang, { name: patient?.name, ...vars });
  return {
    textMessage: m.text,
    emailSubject: m.emailSubject,
    emailHtml: `<p>${escapeHtml(m.emailText)}</p>`,
    emailText: m.emailText,
  };
}

module.exports = { LANGUAGES, normalizeLang, build, compose, formatWhen };
