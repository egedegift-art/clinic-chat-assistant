// Checks made in code, so they hold even when the model gets something wrong.

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const straight = (text) => text.replace(/[’‘]/g, "'");

/** "1,200.50" -> 1200.5, "1.200,50" -> 1200.5, "12k" -> 12000. */
function toNumber(text, thousands) {
  let digits = text.replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(digits)) digits = digits.replaceAll(".", "").replace(",", ".");
  else if (/^\d+,\d{1,2}$/.test(digits)) digits = digits.replace(",", ".");
  else digits = digits.replaceAll(",", "");
  return Number(digits) * (thousands ? 1000 : 1);
}

/**
 * Every sum of money in a text: "$85", "85 dollars", "USD 85", "₦30k".
 * "30k" counts without a currency too, since people write prices that way.
 */
export function findAmounts(text, currency) {
  const words = "dollars?|euros?|pounds?|naira|rand|rupees?|shillings?|cedis?|dirhams?|USD|EUR|GBP|NGN|ZAR|INR|KES|GHS|AED|CAD|AUD";
  const sign = `(?:\\p{Sc}|${escape(currency)}|\\b(?:${words}))`;
  const amount = "(\\d+(?:[.,]\\d+)*)(\\s?k\\b)?";
  const pattern = new RegExp(`${sign}\\s?${amount}|(?<![\\d.,])${amount}\\s?(?:\\p{Sc}|(?:${words})\\b)|(?<![\\d.,])(\\d+(?:[.,]\\d+)*)k\\b`, "giu");
  return [...text.matchAll(pattern)].map((match) => (match[5] ? toNumber(match[5], true) : toNumber(match[1] ?? match[3], match[2] ?? match[4])));
}

const findPercents = (text) => [...text.matchAll(/(\d+(?:[.,]\d+)?)\s?(?:%|percent\b)/gi)].map((match) => match[1].replace(",", "."));

const findLinks = (text) =>
  [...text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co|io|me|ng|uk|app|link|shop|site|info)\b(?:\/[^\s<>"]*)?/gi)].map(
    (match) => match[0].replace(/[.,!?;:)]+$/, "").toLowerCase(),
  );

/** Phone and account numbers: 7 or more digits, ignoring spaces and dashes. */
const findLongNumbers = (text) =>
  [...text.matchAll(/\+?\d(?:[\s().-]{0,2}\d){6,}/g)]
    .filter((match) => !/^\d{4}-\d{2}-\d{2}$/.test(match[0]))
    .map((match) => match[0].replace(/\D/g, ""));

const CLAIMS_TO_BE_HUMAN = [
  /\bI be (?:real |true |correct )?(?:human|person)\b/i,
  /\bI(?: am|'m) (?:not (?:a |an )?(?:ro)?bot|not (?:a |an )?(?:AI|virtual|machine|computer|automated)|(?:a |an )?(?:real |actual )?(?:human|person))\b/i,
  /\b(?:you(?: are|'re) (?:talking|speaking|chatting) (?:to|with) a (?:real |actual )?(?:human|person))\b/i,
];

const MOST_WORDS = 1.5;

/** Longest names first, so "Deep Cleansing Facial" isn't read as "Facial". */
function servicesNamed(sentence, services) {
  let rest = sentence.toLowerCase();
  return [...services]
    .sort((a, b) => b.name.length - a.name.length)
    .filter(({ name }) => {
      if (!rest.includes(name.toLowerCase())) return false;
      rest = rest.replaceAll(name.toLowerCase(), " ");
      return true;
    });
}

/**
 * Returns what is wrong with a reply, or an empty list.
 * `serious` problems must never reach a client. The others are only style.
 */
export function checkReply(answer, config, { knownName = "" } = {}) {
  const { facts, clinic, services, booking, assistant, safety } = config;
  const reply = straight(answer.reply.trim());
  const problems = [];
  const serious = (text) => problems.some((problem) => problem.text === text) || problems.push({ serious: true, text });

  if (!reply) serious("The reply is empty.");

  const allowed = findAmounts(facts, clinic.currency);
  for (const amount of findAmounts(reply, clinic.currency)) {
    if (!allowed.includes(amount)) serious(`${clinic.currency}${amount} is not a price in CLINIC DETAILS.`);
  }

  // A real price can still be quoted for the wrong treatment.
  const serviceAmounts = services.flatMap((service) => findAmounts(service.price, clinic.currency));
  const feeAmounts = findAmounts(booking.consultationFee, clinic.currency);
  for (const sentence of reply.split(/(?<=[.!?])\s+|\n+/)) {
    const named = servicesNamed(sentence, services);
    if (named.length !== 1) continue;
    const own = findAmounts(named[0].price, clinic.currency);
    for (const amount of findAmounts(sentence, clinic.currency)) {
      if (serviceAmounts.includes(amount) && !own.includes(amount) && !feeAmounts.includes(amount)) {
        serious(`${clinic.currency}${amount} is not the price of ${named[0].name}. Its price is: ${named[0].price}.`);
      }
    }
  }

  const allowedPercents = findPercents(facts);
  for (const percent of findPercents(reply)) {
    if (!allowedPercents.includes(percent)) serious(`"${percent}%" is not in CLINIC DETAILS.`);
  }
  const allowedLinks = findLinks(facts);
  for (const link of findLinks(reply)) {
    if (!allowedLinks.includes(link)) serious(`The link ${link} is not in CLINIC DETAILS.`);
  }
  const allowedNumbers = findLongNumbers(facts);
  for (const number of findLongNumbers(reply)) {
    if (!allowedNumbers.includes(number)) serious(`The number ${number} is not in CLINIC DETAILS.`);
  }

  if (CLAIMS_TO_BE_HUMAN.some((pattern) => pattern.test(reply))) {
    serious("The reply claims to be a person. Say truthfully that you are the clinic's virtual assistant.");
  }
  for (const phrase of safety.neverSay) {
    if (new RegExp(`(?<![\\p{L}\\p{N}])${escape(straight(phrase))}(?![\\p{L}\\p{N}])`, "iu").test(reply)) {
      serious(`The clinic never says "${phrase}".`);
    }
  }
  if (answer.action === "booking") {
    const details = { treatment: answer.service, day: answer.booking_day, time: answer.booking_time, name: answer.client_name || knownName };
    const missing = Object.keys(details).filter((key) => !details[key].trim());
    if (missing.length > 0) serious(`This booking has no ${missing.join(", no ")}. Ask for it, and use the action "reply".`);
  }

  const words = reply.split(/\s+/).length;
  if (words > assistant.maxWords * MOST_WORDS) {
    problems.push({ serious: false, text: `The reply has ${words} words. Keep it under ${assistant.maxWords}.` });
  }
  return problems;
}

const plainWords = (text) => straight(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}']+/gu, " ").trim();

/**
 * True if a client's message contains one of the clinic's emergency phrases.
 * Up to two other words may come in between, so that "throat tight" also finds
 * "my throat feels very tight".
 */
export function isEmergency(text, phrases) {
  const message = ` ${plainWords(text)} `;
  return phrases.some((phrase) => {
    const pattern = plainWords(phrase).split(" ").map(escape).join("(?: \\S+){0,2} ");
    return pattern !== "" && new RegExp(` ${pattern} `, "u").test(message);
  });
}

const STOP_WORDS = ["stop", "unsubscribe", "opt out", "stop messaging me", "stop messages"];

/** True if the whole message is a request to stop follow-ups. */
export const isOptOut = (text) => STOP_WORDS.includes(text.toLowerCase().replace(/[^\p{L} ]/gu, "").replace(/\s+/g, " ").trim());
